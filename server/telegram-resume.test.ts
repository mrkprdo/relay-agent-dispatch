import test, { after } from "node:test"
import assert from "node:assert/strict"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { once } from "node:events"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const TOKEN = "123456789:AAHfakefakefakefakefakefakefakefake"
const CHAT_ID = 999

const dataDir = mkdtempSync(join(tmpdir(), "relay-telegram-resume-"))
const previousDataDir = process.env.RELAY_DATA_DIR
process.env.RELAY_DATA_DIR = dataDir
const statePath = join(dataDir, "state.json")

after(() => {
  if (previousDataDir === undefined) delete process.env.RELAY_DATA_DIR
  else process.env.RELAY_DATA_DIR = previousDataDir
  rmSync(dataDir, { recursive: true, force: true })
})

function resetState(): void {
  rmSync(statePath, { force: true })
}

function writeState(value: unknown): void {
  writeFileSync(statePath, JSON.stringify(value), "utf8")
}

function ok(response: import("node:http").ServerResponse, value: unknown): void {
  response.writeHead(200, { "content-type": "application/json" })
  response.end(JSON.stringify({ ok: true, result: value }))
}

function readBody(request: import("node:http").IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let body = ""
    request.on("data", (chunk) => {
      body += String(chunk)
    })
    request.on("end", () => resolve(body))
  })
}

async function waitFor(label: string, check: () => boolean, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if (check()) return
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}`)
    await new Promise((done) => setTimeout(done, 25))
  }
}

interface BotInternals {
  offset: number
  actions: Map<string, unknown>
  addAction: (action: { kind: "start"; taskID?: string }) => string
}

function internals(bot: object): BotInternals {
  return bot as unknown as BotInternals
}

function statusUpdate(chatID: number, updateID: number, text: string): unknown {
  return {
    update_id: updateID,
    message: {
      message_id: updateID,
      chat: { id: chatID, type: "private" },
      date: 1,
      text,
    },
  }
}

test("restarted bot resumes polling offset and pending actions from persisted state", async () => {
  resetState()
  const seenOffsets: number[] = []
  let sendCount = 0
  const server = createServer((request, response) => {
    const method = request.url?.split("/").at(-1) ?? ""
    if (method === "getMe") {
      ok(response, { id: 1, username: "relay_test_bot" })
      return
    }
    if (method === "deleteWebhook" || method === "setMyCommands") {
      ok(response, true)
      return
    }
    if (method === "getUpdates") {
      void readBody(request).then((body) => {
        const offset = (JSON.parse(body) as { offset?: number }).offset ?? 0
        seenOffsets.push(offset)
        if (offset === 0) {
          ok(response, [statusUpdate(CHAT_ID, 41, "/id")])
          return
        }
        setTimeout(() => ok(response, []), 40)
      })
      return
    }
    if (method === "sendMessage") {
      sendCount += 1
      void readBody(request).then(() => {
        ok(response, { message_id: sendCount, chat: { id: CHAT_ID, type: "private" }, date: 1 })
      })
      return
    }
    ok(response, true)
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  const port = (server.address() as AddressInfo).port
  const base = `http://127.0.0.1:${port}`

  try {
    const { Store } = await import("./store")
    const { Runtime } = await import("./opencode")
    const { Engines } = await import("./engine")
    const { TelegramBot } = await import("./telegram")

    const store = await Store.load()
    store.update((state) => {
      state.settings.telegramToken = TOKEN
      state.settings.telegramChatIDs = [String(CHAT_ID)]
    })
    const engines = new Engines(store, new Runtime(() => store.settings))
    const before = new TelegramBot(store, engines, base)
    before.start()
    await waitFor("the first bot to consume update 41", () => internals(before).offset >= 42, 5_000)
    await waitFor("the /id reply", () => sendCount >= 1, 5_000)
    const actionToken = internals(before).addAction({ kind: "start", taskID: "tsk_restart" })
    before.shutdown()
    await store.flush()

    const reloaded = await Store.load()
    assert.ok(
      reloaded.state.telegramResume.offset >= 42,
      `offset must survive a Store.load round-trip (got ${reloaded.state.telegramResume.offset})`,
    )
    assert.ok(
      reloaded.state.telegramResume.actions.some((entry) => entry.token === actionToken),
      "pending action tokens must survive a Store.load round-trip",
    )

    const engines2 = new Engines(reloaded, new Runtime(() => reloaded.settings))
    const after = new TelegramBot(reloaded, engines2, base)
    assert.ok(
      internals(after).offset >= 42,
      `restarted bot must resume at offset ${internals(after).offset}, not re-poll from 0`,
    )
    assert.ok(
      internals(after).actions.has(actionToken),
      "restarted bot must keep pending action tokens",
    )
    const mark = seenOffsets.length
    after.start()
    await waitFor("the restarted bot to poll", () => seenOffsets.length > mark, 5_000)
    assert.ok(
      (seenOffsets[mark] ?? 0) >= 42,
      `restarted bot must poll from its resumed offset, not 0 (got ${seenOffsets[mark] ?? 0})`,
    )
    await waitFor(
      "the restarted bot status to recover",
      () =>
        reloaded.state.telegram.running &&
        reloaded.state.telegram.botUsername === "relay_test_bot" &&
        reloaded.state.telegram.lastError === null,
      5_000,
    )
    after.shutdown()
    await reloaded.flush()
  } finally {
    server.closeAllConnections()
    server.close()
  }
})

test("bot recovers from a 409 polling conflict and re-establishes the session", async () => {
  resetState()
  let updateCalls = 0
  let meCalls = 0
  let webhookCalls = 0
  let commandsCalls = 0
  const server = createServer((request, response) => {
    const method = request.url?.split("/").at(-1) ?? ""
    if (method === "getMe") {
      meCalls += 1
      ok(response, { id: 1, username: "relay_test_bot" })
      return
    }
    if (method === "deleteWebhook") {
      webhookCalls += 1
      ok(response, true)
      return
    }
    if (method === "setMyCommands") {
      commandsCalls += 1
      ok(response, true)
      return
    }
    if (method === "getUpdates") {
      updateCalls += 1
      const call = updateCalls
      request.resume()
      request.on("end", () => {
        if (call <= 2) {
          response.writeHead(409, { "content-type": "application/json" })
          response.end(
            JSON.stringify({
              ok: false,
              error_code: 409,
              description: "Conflict: terminated by other getUpdates request",
            }),
          )
          return
        }
        setTimeout(() => ok(response, []), 40)
      })
      return
    }
    ok(response, true)
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  const port = (server.address() as AddressInfo).port

  try {
    const { Store } = await import("./store")
    const { Runtime } = await import("./opencode")
    const { Engines } = await import("./engine")
    const { TelegramBot } = await import("./telegram")

    const store = await Store.load()
    store.update((state) => {
      state.settings.telegramToken = TOKEN
      state.settings.telegramChatIDs = [String(CHAT_ID)]
    })
    const engines = new Engines(store, new Runtime(() => store.settings))
    const bot = new TelegramBot(store, engines, `http://127.0.0.1:${port}`)
    try {
      bot.start()
      await waitFor(
        "the conflict to surface in status",
        () => (store.state.telegram.lastError ?? "").toLowerCase().includes("conflict"),
        5_000,
      )
      assert.equal(store.state.telegram.running, true)
      // Wait for steady-state polling past both conflicts: the third getUpdates
      // is only sent after the third handshake, so this implies deleteWebhook
      // and setMyCommands were re-issued twice and could not be in flight.
      await waitFor("steady polling after both conflicts", () => updateCalls >= 3, 25_000)
      await waitFor(
        "the bot to recover after the conflicts",
        () =>
          store.state.telegram.running &&
          store.state.telegram.botUsername === "relay_test_bot" &&
          store.state.telegram.lastError === null,
        25_000,
      )
      assert.ok(meCalls >= 3, `bot must re-run getMe after conflicts (got ${meCalls})`)
      assert.ok(
        webhookCalls >= 3,
        `bot must re-issue deleteWebhook after conflicts (got ${webhookCalls})`,
      )
      await waitFor("setMyCommands to be re-issued", () => commandsCalls >= 3, 5_000)
    } finally {
      bot.shutdown()
    }
    await store.flush()
  } finally {
    server.closeAllConnections()
    server.close()
  }
})

test("redelivered stale updates are skipped without duplicate replies", async () => {
  resetState()
  let updateCalls = 0
  let sendCount = 0
  const server = createServer((request, response) => {
    const method = request.url?.split("/").at(-1) ?? ""
    if (method === "getMe") {
      ok(response, { id: 1, username: "relay_test_bot" })
      return
    }
    if (method === "deleteWebhook" || method === "setMyCommands") {
      ok(response, true)
      return
    }
    if (method === "getUpdates") {
      void readBody(request).then((body) => {
        const offset = (JSON.parse(body) as { offset?: number }).offset ?? 0
        updateCalls += 1
        if (offset === 0 || updateCalls === 2) {
          ok(response, [statusUpdate(CHAT_ID, 41, "/id")])
          return
        }
        setTimeout(() => ok(response, []), 40)
      })
      return
    }
    if (method === "sendMessage") {
      sendCount += 1
      void readBody(request).then(() => {
        ok(response, { message_id: sendCount, chat: { id: CHAT_ID, type: "private" }, date: 1 })
      })
      return
    }
    ok(response, true)
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  const port = (server.address() as AddressInfo).port

  try {
    const { Store } = await import("./store")
    const { Runtime } = await import("./opencode")
    const { Engines } = await import("./engine")
    const { TelegramBot } = await import("./telegram")

    const store = await Store.load()
    store.update((state) => {
      state.settings.telegramToken = TOKEN
      state.settings.telegramChatIDs = [String(CHAT_ID)]
    })
    const engines = new Engines(store, new Runtime(() => store.settings))
    const bot = new TelegramBot(store, engines, `http://127.0.0.1:${port}`)
    try {
      bot.start()
      await waitFor("the bot to consume update 41", () => internals(bot).offset >= 42, 5_000)
      await waitFor("the stale redelivery round-trip", () => updateCalls >= 3, 5_000)
      await new Promise((done) => setTimeout(done, 300))
      assert.equal(sendCount, 1, `stale redelivery must not trigger a duplicate reply (got ${sendCount})`)
      assert.equal(internals(bot).offset, 42, "offset must not move backwards on stale updates")
    } finally {
      bot.shutdown()
    }
    await store.flush()
  } finally {
    server.closeAllConnections()
    server.close()
  }
})

test("telegram chat sessions survive a Store flush/load round-trip", async () => {
  resetState()
  const { Store } = await import("./store")
  const chats = [
    { chatID: "999", sessionID: "ses_abc", projectPath: "C:\\project" },
    { chatID: "1000", sessionID: "ses_def", projectPath: "C:\\other" },
  ]
  const store = await Store.load()
  assert.deepEqual(store.state.telegramResume.chats, [])
  store.update((state) => {
    state.telegramResume.chats = chats
  })
  await store.flush()

  const reloaded = await Store.load()
  assert.deepEqual(reloaded.state.telegramResume.chats, chats)
})

test("legacy telegram resume state without chats loads empty chats", async () => {
  resetState()
  writeState({
    telegramResume: { offset: 7, actionCounter: 2, actions: [] },
  })
  const { Store } = await import("./store")
  const store = await Store.load()
  assert.deepEqual(store.state.telegramResume.chats, [])
  assert.equal(store.state.telegramResume.offset, 7)
  assert.equal(store.state.telegramResume.actionCounter, 2)

  writeState({
    telegramResume: { offset: 0, actionCounter: 0, actions: [], chats: "nope" },
  })
  const reloaded = await Store.load()
  assert.deepEqual(reloaded.state.telegramResume.chats, [])
})

test("malformed telegram chat session entries are dropped on load", async () => {
  resetState()
  writeState({
    telegramResume: {
      offset: 0,
      actionCounter: 0,
      actions: [],
      chats: [
        null,
        "nope",
        42,
        [],
        {},
        { chatID: "", sessionID: "ses_a", projectPath: "C:\\a" },
        { chatID: "1", sessionID: "", projectPath: "C:\\a" },
        { chatID: "1", sessionID: "ses_a", projectPath: "" },
        { chatID: "1", sessionID: "ses_a" },
        { chatID: 123, sessionID: "ses_a", projectPath: "C:\\a" },
        { chatID: "   ", sessionID: "ses_ws", projectPath: "C:\\ws" },
        { chatID: "1", sessionID: "ses_old", projectPath: "C:\\old" },
        { chatID: "2", sessionID: "ses_two", projectPath: "C:\\two" },
        { chatID: "1", sessionID: "ses_new", projectPath: "C:\\new" },
      ],
    },
  })
  const { Store } = await import("./store")
  const store = await Store.load()
  assert.deepEqual(store.state.telegramResume.chats, [
    { chatID: "1", sessionID: "ses_new", projectPath: "C:\\new" },
    { chatID: "2", sessionID: "ses_two", projectPath: "C:\\two" },
  ])
})

test("telegram chat sessions are truncated and capped on load", async () => {
  resetState()
  writeState({
    telegramResume: {
      offset: 0,
      actionCounter: 0,
      actions: [],
      chats: [
        {
          chatID: "c".repeat(100),
          sessionID: "s".repeat(200),
          projectPath: "p".repeat(1100),
        },
        ...Array.from({ length: 25 }, (_, index) => ({
          chatID: `chat-${index}`,
          sessionID: `ses_${index}`,
          projectPath: `C:\\p${index}`,
        })),
      ],
    },
  })
  const { Store } = await import("./store")
  const store = await Store.load()
  const chats = store.state.telegramResume.chats ?? []
  assert.equal(chats.length, 20)
  assert.equal(chats[0]?.chatID, "c".repeat(64))
  assert.equal(chats[0]?.sessionID, "s".repeat(160))
  assert.equal(chats[0]?.projectPath, "p".repeat(1000))
})
