import test, { after } from "node:test"
import assert from "node:assert/strict"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { once } from "node:events"
import { mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { RunResult } from "./opencode"

const TOKEN = "123456789:AAHfakefakefakefakefakefakefakefake"
const CHAT_ID = 123

const dataDir = mkdtempSync(join(tmpdir(), "relay-telegram-bot-"))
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

const { Store } = await import("./store")
const { Runtime } = await import("./opencode")
const { Engines } = await import("./engine")
const { TelegramBot } = await import("./telegram")

type BotInternals = {
  offset: number
  actions: Map<string, unknown>
  addAction: (action: { kind: "start"; taskID?: string }) => string
}

function internals(bot: object): BotInternals {
  return bot as unknown as BotInternals
}

function reply(response: import("node:http").ServerResponse, value: unknown): void {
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

test("polls Telegram and replies to a status command", async () => {
  resetState()
  let polls = 0
  let deliverStatus!: (text: string) => void
  const statusText = new Promise<string>((resolve) => {
    deliverStatus = resolve
  })

  const server = createServer((request, response) => {
    const method = request.url?.split("/").at(-1) ?? ""
    if (method === "getMe") {
      reply(response, { id: 1, username: "relay_test_bot" })
      return
    }
    if (method === "setMyCommands") {
      reply(response, true)
      return
    }
    if (method === "deleteWebhook") {
      reply(response, true)
      return
    }
    if (method === "getUpdates") {
      polls += 1
      if (polls === 1) {
        reply(response, [
          {
            update_id: 1,
            message: {
              message_id: 1,
              chat: { id: CHAT_ID, type: "private" },
              date: 1,
              text: "/status",
            },
          },
        ])
        return
      }
      setTimeout(() => reply(response, []), 40)
      return
    }
    if (method === "sendMessage") {
      let body = ""
      request.on("data", (chunk) => {
        body += String(chunk)
      })
      request.on("end", () => {
        const payload = JSON.parse(body) as { text?: string }
        if (payload.text) deliverStatus(payload.text)
        reply(response, {
          message_id: 9,
          chat: { id: CHAT_ID, type: "private" },
          date: 1,
        })
      })
      return
    }
    reply(response, true)
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  const port = (server.address() as AddressInfo).port

  const store = await Store.load()
  store.update((state) => {
    state.settings.telegramToken = TOKEN
    state.settings.telegramChatIDs = [String(CHAT_ID)]
  })
  const engines = new Engines(store, new Runtime(() => store.settings))
  const bot = new TelegramBot(store, engines, `http://127.0.0.1:${port}`)

  try {
    bot.start()
    const text = await Promise.race([
      statusText,
      new Promise<string>((_, reject) =>
        setTimeout(() => reject(new Error("Timed out waiting for the status reply")), 5_000),
      ),
    ])
    assert.match(text, /Relay status/)
    assert.match(text, /Project: none selected/)
    assert.match(text, /@relay_test_bot/)
  } finally {
    bot.shutdown()
    await store.flush()
    server.closeAllConnections()
    server.close()
  }
})

test("update restart with the same token resumes offset and actions without re-pair", async () => {
  resetState()
  const seenOffsets: number[] = []
  let sendCount = 0
  let allowPostRestartStatus = false
  let postRestartReply!: (text: string) => void
  const postRestartText = new Promise<string>((resolve) => {
    postRestartReply = resolve
  })
  const server = createServer((request, response) => {
    const method = request.url?.split("/").at(-1) ?? ""
    if (method === "getMe") {
      reply(response, { id: 1, username: "relay_test_bot" })
      return
    }
    if (method === "deleteWebhook" || method === "setMyCommands") {
      reply(response, true)
      return
    }
    if (method === "getUpdates") {
      void readBody(request).then((body) => {
        const offset = (JSON.parse(body) as { offset?: number }).offset ?? 0
        seenOffsets.push(offset)
        if (offset === 0) {
          reply(response, [
            {
              update_id: 41,
              message: {
                message_id: 1,
                chat: { id: 999, type: "private" },
                date: 1,
                text: "/id",
              },
            },
          ])
          return
        }
        if (allowPostRestartStatus && offset >= 42) {
          allowPostRestartStatus = false
          reply(response, [
            {
              update_id: offset,
              message: {
                message_id: 2,
                chat: { id: 999, type: "private" },
                date: 1,
                text: "/status",
              },
            },
          ])
          return
        }
        setTimeout(() => reply(response, []), 40)
      })
      return
    }
    if (method === "sendMessage") {
      sendCount += 1
      void readBody(request).then((body) => {
        const payload = JSON.parse(body) as { text?: string }
        if (sendCount >= 2 && payload.text) {
          try {
            postRestartReply(payload.text)
          } catch {
            /* promise already settled */
          }
        }
        reply(response, { message_id: sendCount, chat: { id: 999, type: "private" }, date: 1 })
      })
      return
    }
    reply(response, true)
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  const port = (server.address() as AddressInfo).port
  const base = `http://127.0.0.1:${port}`

  try {
    const store = await Store.load()
    store.update((state) => {
      state.settings.telegramToken = TOKEN
      state.settings.telegramChatIDs = ["999"]
    })
    const engines = new Engines(store, new Runtime(() => store.settings))
    const before = new TelegramBot(store, engines, base)
    before.start()
    await waitFor("the first bot to consume update 41", () => internals(before).offset >= 42, 5_000)
    await waitFor("the /id reply before restart", () => sendCount >= 1, 5_000)
    const actionToken = internals(before).addAction({ kind: "start", taskID: "tsk_restart" })
    before.shutdown()
    await store.flush()

    const reloaded = await Store.load()
    assert.equal(reloaded.settings.telegramToken, TOKEN)
    assert.deepEqual(reloaded.settings.telegramChatIDs, ["999"])
    assert.ok(
      reloaded.state.telegramResume.offset >= 42,
      `offset must survive a Store.load round-trip (got ${reloaded.state.telegramResume.offset})`,
    )
    assert.ok(
      reloaded.state.telegramResume.actions.some((entry) => entry.token === actionToken),
      "pending action tokens must survive a Store.load round-trip",
    )

    const engines2 = new Engines(reloaded, new Runtime(() => reloaded.settings))
    const afterBot = new TelegramBot(reloaded, engines2, base)
    assert.ok(
      internals(afterBot).offset >= 42,
      `restarted bot must resume at its saved offset, not re-poll from 0`,
    )
    assert.ok(
      internals(afterBot).actions.has(actionToken),
      "restarted bot must keep pending action tokens without re-pairing",
    )
    const mark = seenOffsets.length
    allowPostRestartStatus = true
    afterBot.start()
    try {
      await waitFor("the restarted bot to poll", () => seenOffsets.length > mark, 5_000)
      assert.ok(
        (seenOffsets[mark] ?? 0) >= 42,
        `restarted bot must poll from its resumed offset, not 0 (got ${seenOffsets[mark] ?? 0})`,
      )
      const text = await Promise.race([
        postRestartText,
        new Promise<string>((_, reject) =>
          setTimeout(() => reject(new Error("Timed out waiting for post-restart reply")), 5_000),
        ),
      ])
      assert.match(text, /Relay status/)
    } finally {
      afterBot.shutdown()
    }
    await reloaded.flush()
  } finally {
    server.closeAllConnections()
    server.close()
  }
})

test("recovers from a 409 polling conflict and re-establishes the session", async () => {
  resetState()
  let updateCalls = 0
  let meCalls = 0
  const server = createServer((request, response) => {
    const method = request.url?.split("/").at(-1) ?? ""
    if (method === "getMe") {
      meCalls += 1
      reply(response, { id: 1, username: "relay_test_bot" })
      return
    }
    if (method === "deleteWebhook" || method === "setMyCommands") {
      reply(response, true)
      return
    }
    if (method === "getUpdates") {
      updateCalls += 1
      const call = updateCalls
      request.resume()
      request.on("end", () => {
        if (call === 1) {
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
        setTimeout(() => reply(response, []), 40)
      })
      return
    }
    reply(response, true)
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  const port = (server.address() as AddressInfo).port

  try {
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
      await waitFor("steady polling after the conflict", () => updateCalls >= 2, 25_000)
      await waitFor(
        "the bot to recover after the conflict",
        () =>
          store.state.telegram.running &&
          store.state.telegram.botUsername === "relay_test_bot" &&
          store.state.telegram.lastError === null,
        25_000,
      )
      assert.ok(meCalls >= 2, `bot must re-run getMe after a conflict (got ${meCalls})`)
    } finally {
      bot.shutdown()
    }
    await store.flush()
  } finally {
    server.closeAllConnections()
    server.close()
  }
})

test("skips stale redelivered updates without duplicate replies", async () => {
  resetState()
  let updateCalls = 0
  let sendCount = 0
  const server = createServer((request, response) => {
    const method = request.url?.split("/").at(-1) ?? ""
    if (method === "getMe") {
      reply(response, { id: 1, username: "relay_test_bot" })
      return
    }
    if (method === "deleteWebhook" || method === "setMyCommands") {
      reply(response, true)
      return
    }
    if (method === "getUpdates") {
      void readBody(request).then(() => {
        updateCalls += 1
        if (updateCalls <= 2) {
          reply(response, [
            {
              update_id: 41,
              message: {
                message_id: 41,
                chat: { id: CHAT_ID, type: "private" },
                date: 1,
                text: "/id",
              },
            },
          ])
          return
        }
        setTimeout(() => reply(response, []), 40)
      })
      return
    }
    if (method === "sendMessage") {
      sendCount += 1
      void readBody(request).then(() => {
        reply(response, { message_id: sendCount, chat: { id: CHAT_ID, type: "private" }, date: 1 })
      })
      return
    }
    reply(response, true)
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  const port = (server.address() as AddressInfo).port

  try {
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
      assert.equal(
        sendCount,
        1,
        `stale redelivery must not trigger a duplicate reply (got ${sendCount})`,
      )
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

type SentTelegramMessage = {
  chat_id?: string | number
  text?: string
  reply_markup?: { inline_keyboard?: unknown }
}

type ChatHarness = {
  store: Awaited<ReturnType<typeof Store.load>>
  engines: InstanceType<typeof Engines>
  bot: InstanceType<typeof TelegramBot>
  projectDir: string
  sent: SentTelegramMessage[]
  sessions: Array<{ title: string; directory: string; readOnly?: boolean }>
  prompts: Array<{ sessionID: string; text: string }>
  deliver: (text: string, chatType?: string) => void
  close: () => Promise<void>
}

function chatRunResult(text: string): RunResult {
  return {
    outcome: "succeeded",
    error: null,
    text,
    lastText: text,
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
  }
}

async function startChatHarness(respond: (prompt: string) => string): Promise<ChatHarness> {
  resetState()
  const projectDir = join(dataDir, "chat-project")
  mkdirSync(projectDir, { recursive: true })
  const sent: SentTelegramMessage[] = []
  const sessions: ChatHarness["sessions"] = []
  const prompts: ChatHarness["prompts"] = []
  const pending: unknown[] = []
  let nextUpdateID = 1
  let sessionCount = 0
  const runtime = {
    health: async () => ({
      ok: true,
      url: "http://127.0.0.1:1",
      version: "2.4.5",
      source: "manual",
      error: null,
    }),
    interrupt: async () => undefined,
    createSession: async (options: {
      title: string
      directory: string
      readOnly?: boolean
    }) => {
      sessions.push(options)
      sessionCount += 1
      return { id: `ses_telegram_chat_${sessionCount}` }
    },
    runPrompt: async (options: { sessionID: string; text: string }) => {
      prompts.push(options)
      return chatRunResult(respond(options.text))
    },
  } as unknown as InstanceType<typeof Runtime>

  const server = createServer((request, response) => {
    const method = request.url?.split("/").at(-1) ?? ""
    if (method === "getMe") {
      reply(response, { id: 1, username: "relay_test_bot" })
      return
    }
    if (method === "deleteWebhook" || method === "setMyCommands") {
      reply(response, true)
      return
    }
    if (method === "getUpdates") {
      void readBody(request).then(() => {
        if (pending.length > 0) {
          reply(response, pending.splice(0))
          return
        }
        setTimeout(() => reply(response, []), 40)
      })
      return
    }
    if (method === "sendMessage") {
      void readBody(request).then((body) => {
        const payload = JSON.parse(body) as SentTelegramMessage
        sent.push(payload)
        reply(response, {
          message_id: sent.length,
          chat: { id: CHAT_ID, type: "private" },
          date: 1,
        })
      })
      return
    }
    reply(response, true)
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  const port = (server.address() as AddressInfo).port

  const store = await Store.load()
  store.activateProject(projectDir)
  store.update((state) => {
    state.settings.telegramToken = TOKEN
    state.settings.telegramChatIDs = [String(CHAT_ID)]
    state.settings.autoRun = false
    state.settings.landingPolicy = 'auto'
    state.settings.telegramNotify = false
  })
  const engines = new Engines(store, runtime)
  const bot = new TelegramBot(store, engines, `http://127.0.0.1:${port}`)
  bot.start()

  const deliver = (text: string, chatType = "private") => {
    const updateID = nextUpdateID
    nextUpdateID += 1
    pending.push({
      update_id: updateID,
      message: {
        message_id: updateID,
        chat: { id: CHAT_ID, type: chatType },
        date: 1,
        text,
      },
    })
  }

  const close = async () => {
    bot.shutdown()
    await engines.shutdown()
    await store.flush()
    server.closeAllConnections()
    server.close()
  }

  return { store, engines, bot, projectDir, sent, sessions, prompts, deliver, close }
}

test("plain telegram messages reuse one chat session and snapshot jobs on later turns", async () => {
  const harness = await startChatHarness((prompt) => {
    if (prompt.includes("hello from telegram one")) return "First reply."
    if (prompt.includes("hello from telegram two")) return "Second reply."
    throw new Error(`Unexpected chat prompt: ${prompt.slice(0, 120)}`)
  })
  try {
    harness.deliver("hello from telegram one")
    await waitFor(
      "the first chat reply",
      () => harness.sent.some((message) => message.text === "First reply."),
      5_000,
    )
    const probe = await harness.engines
      .requireActive()
      .createQueuedTask("Snapshot probe job", "Probe the snapshot.")
    assert.equal(probe.status, "queued")
    harness.deliver("hello from telegram two")
    await waitFor(
      "the second chat reply",
      () => harness.sent.some((message) => message.text === "Second reply."),
      5_000,
    )
    assert.equal(harness.sessions.length, 1)
    assert.equal(harness.sessions[0]?.readOnly, true)
    assert.equal(harness.sessions[0]?.directory, harness.projectDir)
    assert.equal(harness.prompts.length, 2)
    assert.equal(harness.prompts[1]?.sessionID, harness.prompts[0]?.sessionID)
    assert.match(harness.prompts[1]?.text ?? "", /#1 queued Snapshot probe job/)
    assert.deepEqual(
      harness.sent.map((message) => message.text),
      ["First reply.", "Second reply."],
    )
  } finally {
    await harness.close()
  }
})

test("telegram chat job action queues a task and sends the queued notice plus prose", async () => {
  const harness = await startChatHarness((prompt) => {
    if (!prompt.includes("queue the login fix please")) {
      throw new Error(`Unexpected chat prompt: ${prompt.slice(0, 120)}`)
    }
    const action = JSON.stringify({
      type: "job",
      title: "Fix the login bug",
      brief: "The login page loops on redirect.",
      startNow: false,
    })
    return `I will queue that for you.\n<<<RELAY_ACTION_JSON>>>\n${action}\n<<<END_RELAY_ACTION_JSON>>>`
  })
  try {
    harness.deliver("queue the login fix please")
    await waitFor(
      "the queued notice and the chat prose",
      () => harness.sent.length >= 2,
      5_000,
    )
    assert.match(harness.sent[0]?.text ?? "", /Queued <b>#1<\/b> · Fix the login bug/)
    assert.equal(harness.sent[1]?.text, "I will queue that for you.")
    const tasks = harness.engines.requireActive().tasks
    assert.equal(tasks.length, 1)
    assert.equal(tasks[0]?.status, "queued")
    assert.equal(tasks[0]?.title, "Fix the login bug")
    assert.equal(tasks[0]?.brief, "Fix the login bug\nThe login page loops on redirect.")
    assert.equal(harness.sessions.length, 1)
  } finally {
    await harness.close()
  }
})

test("telegram chat cancel action asks for confirmation with a ca keyboard", async () => {
  const harness = await startChatHarness((prompt) => {
    if (!prompt.includes("cancel job one please")) {
      throw new Error(`Unexpected chat prompt: ${prompt.slice(0, 120)}`)
    }
    const action = JSON.stringify({ type: "cancel", seq: 1 })
    return `Asking before I cancel that.\n<<<RELAY_ACTION_JSON>>>\n${action}\n<<<END_RELAY_ACTION_JSON>>>`
  })
  try {
    await harness.engines
      .requireActive()
      .createQueuedTask("Cancellable job", "Cancel me.")
    harness.deliver("cancel job one please")
    await waitFor(
      "the cancel confirmation and the chat prose",
      () => harness.sent.length >= 2,
      5_000,
    )
    const confirm = harness.sent.find(
      (message) =>
        (message.text ?? "").includes("Cancel") &&
        JSON.stringify(message.reply_markup ?? "").includes("ca:"),
    )
    assert.ok(confirm, "cancel action must send a message carrying a ca: confirm keyboard")
    assert.match(confirm.text ?? "", /Cancel <b>#1<\/b>/)
    assert.ok(JSON.stringify(confirm.reply_markup).includes("ca:"))
    assert.ok(harness.sent.some((message) => message.text === "Asking before I cancel that."))
    assert.equal(harness.engines.requireActive().tasks[0]?.status, "queued")
  } finally {
    await harness.close()
  }
})

test("group telegram plain text makes no agent call and sends no reply", async () => {
  const harness = await startChatHarness((prompt) => {
    throw new Error(`Unexpected chat prompt: ${prompt.slice(0, 120)}`)
  })
  try {
    harness.deliver("group hello", "group")
    await waitFor(
      "the bot to consume the group update",
      () => internals(harness.bot).offset >= 2,
      5_000,
    )
    await new Promise((done) => setTimeout(done, 300))
    assert.equal(harness.sessions.length, 0)
    assert.equal(harness.prompts.length, 0)
    assert.equal(harness.sent.length, 0)
  } finally {
    await harness.close()
  }
})

test("/chat reset makes the next plain telegram message start a new session", async () => {
  const harness = await startChatHarness((prompt) => {
    if (prompt.includes("before reset hello")) return "Before reset reply."
    if (prompt.includes("after reset hello")) return "After reset reply."
    throw new Error(`Unexpected chat prompt: ${prompt.slice(0, 120)}`)
  })
  try {
    harness.deliver("before reset hello")
    await waitFor(
      "the pre-reset chat reply",
      () => harness.sent.some((message) => message.text === "Before reset reply."),
      5_000,
    )
    harness.deliver("/chat reset")
    await waitFor(
      "the chat reset confirmation",
      () =>
        harness.sent.some((message) => (message.text ?? "").includes("Chat reset.")),
      5_000,
    )
    assert.equal(harness.sessions.length, 1)
    harness.deliver("after reset hello")
    await waitFor(
      "the post-reset chat reply",
      () => harness.sent.some((message) => message.text === "After reset reply."),
      5_000,
    )
    assert.equal(harness.sessions.length, 2)
    assert.equal(harness.prompts.length, 2)
    assert.notEqual(harness.prompts[1]?.sessionID, harness.prompts[0]?.sessionID)
  } finally {
    await harness.close()
  }
})

test("telegram chat replies escape HTML tags before sending", async () => {
  const harness = await startChatHarness((prompt) => {
    if (!prompt.includes("show me a tag")) {
      throw new Error(`Unexpected chat prompt: ${prompt.slice(0, 120)}`)
    }
    return "The value is <tag> & more."
  })
  try {
    harness.deliver("show me a tag")
    await waitFor("the escaped chat reply", () => harness.sent.length >= 1, 5_000)
    assert.equal(harness.sent[0]?.text, "The value is &lt;tag&gt; &amp; more.")
    assert.ok(!(harness.sent[0]?.text ?? "").includes("<tag>"))
  } finally {
    await harness.close()
  }
})
