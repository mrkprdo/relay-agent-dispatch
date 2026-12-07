import test from "node:test"
import assert from "node:assert/strict"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { once } from "node:events"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

function reply(response: import("node:http").ServerResponse, value: unknown): void {
  response.writeHead(200, { "content-type": "application/json" })
  response.end(JSON.stringify({ ok: true, result: value }))
}

test("polls Telegram and replies to a status command", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "relay-telegram-"))
  process.env.RELAY_DATA_DIR = dataDir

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
    if (method === "getUpdates") {
      polls += 1
      if (polls === 1) {
        reply(response, [
          {
            update_id: 1,
            message: {
              message_id: 1,
              chat: { id: 123, type: "private" },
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
          chat: { id: 123, type: "private" },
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

  const { Store } = await import("./store")
  const { Runtime } = await import("./opencode")
  const { Engines } = await import("./engine")
  const { TelegramBot } = await import("./telegram")

  const store = await Store.load()
  store.update((state) => {
    state.settings.telegramToken = "123456789:AAHfakefakefakefakefakefakefakefake"
    state.settings.telegramChatIDs = ["123"]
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
    await new Promise((resolve) => setTimeout(resolve, 300))
    rmSync(dataDir, { recursive: true, force: true })
    delete process.env.RELAY_DATA_DIR
  }
})
