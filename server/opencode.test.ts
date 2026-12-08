import { createServer, type Server } from "node:http"
import { after, before, test } from "node:test"
import assert from "node:assert/strict"
import { Runtime } from "./opencode"
import { DEFAULT_SETTINGS } from "./store"

let fake: Server
let fakeURL = ""
let malformed: Server
let malformedURL = ""

before(async () => {
  fake = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "application/json" })
    res.end(JSON.stringify({ error: "Unexpected endpoint or method." }))
  })
  await new Promise<void>((resolve) => fake.listen(0, "127.0.0.1", resolve))
  const address = fake.address()
  assert.ok(address && typeof address === "object")
  fakeURL = `http://127.0.0.1:${address.port}`

  malformed = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "application/json" })
    res.end(
      JSON.stringify({
        data: [
          { id: "msg_1", type: "assistant", time: { created: 1 } },
          { id: "msg_2", type: "user", time: { created: 2 }, text: "hi" },
        ],
      }),
    )
  })
  await new Promise<void>((resolve) => malformed.listen(0, "127.0.0.1", resolve))
  const malformedAddress = malformed.address()
  assert.ok(malformedAddress && typeof malformedAddress === "object")
  malformedURL = `http://127.0.0.1:${malformedAddress.port}`
})

after(async () => {
  await new Promise<void>((resolve) => fake.close(() => resolve()))
  await new Promise<void>((resolve) => malformed.close(() => resolve()))
})

function runtimeFor(url: string): Runtime {
  return new Runtime(() => ({ ...DEFAULT_SETTINGS, serverUrl: url, serverPassword: null }))
}

test("health reports a non-OpenCode server instead of ok", async () => {
  const health = await runtimeFor(fakeURL).health()
  assert.equal(health.ok, false)
  assert.equal(health.url, fakeURL)
  assert.equal(health.version, null)
  assert.match(health.error ?? "", /did not respond like an OpenCode service/)
  assert.match(health.error ?? "", /Unexpected endpoint/)
})

test("createSession fails with the server mismatch, not reading 'id' of undefined", async () => {
  await assert.rejects(
    runtimeFor(fakeURL).createSession({
      title: "test",
      directory: process.cwd(),
      model: null,
      agent: "build",
      autoApprove: true,
    }),
    (error: unknown) => {
      assert.ok(error instanceof Error)
      assert.match(error.message, /did not respond like an OpenCode service/)
      assert.doesNotMatch(error.message, /reading 'id'/)
      return true
    },
  )
})

test("listModels fails with the server mismatch instead of crashing on missing data", async () => {
  await assert.rejects(runtimeFor(fakeURL).listModels(process.cwd()), (error: unknown) => {
    assert.ok(error instanceof Error)
    assert.match(error.message, /did not respond like an OpenCode service/)
    assert.doesNotMatch(error.message, /reading 'filter'/)
    return true
  })
})

test("listAgents fails with the server mismatch instead of crashing on missing data", async () => {
  await assert.rejects(runtimeFor(fakeURL).listAgents(process.cwd()), (error: unknown) => {
    assert.ok(error instanceof Error)
    assert.match(error.message, /did not respond like an OpenCode service/)
    assert.doesNotMatch(error.message, /reading 'filter'/)
    return true
  })
})

test("transcript fails with the server mismatch instead of crashing on missing data", async () => {
  await assert.rejects(runtimeFor(fakeURL).transcript("ses_1"), (error: unknown) => {
    assert.ok(error instanceof Error)
    assert.match(error.message, /did not respond like an OpenCode service/)
    assert.doesNotMatch(error.message, /reading '(filter|find)'/)
    return true
  })
})

test("transcript tolerates malformed messages without content instead of crashing on filter", async () => {
  const transcript = await runtimeFor(malformedURL).transcript("ses_1")
  assert.equal(transcript.sessionID, "ses_1")
  for (const message of transcript.messages) {
    assert.equal(typeof message.text, "string")
  }
})
