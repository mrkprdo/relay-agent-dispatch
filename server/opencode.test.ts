import { createServer, type Server } from "node:http"
import { after, before, test } from "node:test"
import assert from "node:assert/strict"
import { countToolCallsSince, Runtime } from "./opencode"
import { DEFAULT_SETTINGS } from "./store"

let fake: Server
let fakeURL = ""
let malformed: Server
let malformedURL = ""
let controls: Server
let controlsURL = ""
let controlsRequests: string[] = []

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

  controls = createServer((req, res) => {
    controlsRequests.push(req.url ?? "")
    const url = req.url ?? ""
    const data = url.includes("skill")
      ? [
          { id: "zeta", name: "zeta", description: "Zeta skill", path: "/zeta", content: "" },
          { id: "alpha", name: "alpha", path: "/alpha", content: "" },
          { name: "no-id", path: "/no-id", content: "" },
        ]
      : url.includes("command")
        ? [{ name: "init" }, { name: "help", description: "Help command" }]
        : [
            {
              id: "build",
              name: "Build",
              mode: "primary",
              hidden: false,
              description: "Build agent",
            },
            { id: "hidden", name: "Hidden", mode: "subagent", hidden: true },
          ]
    res.writeHead(200, { "content-type": "application/json" })
    res.end(JSON.stringify({ location: { directory: process.cwd() }, data }))
  })
  await new Promise<void>((resolve) => controls.listen(0, "127.0.0.1", resolve))
  const controlsAddress = controls.address()
  assert.ok(controlsAddress && typeof controlsAddress === "object")
  controlsURL = `http://127.0.0.1:${controlsAddress.port}`
})

after(async () => {
  await new Promise<void>((resolve) => fake.close(() => resolve()))
  await new Promise<void>((resolve) => malformed.close(() => resolve()))
  await new Promise<void>((resolve) => controls.close(() => resolve()))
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

test("listSkills fails with the server mismatch instead of crashing on missing data", async () => {
  await assert.rejects(runtimeFor(fakeURL).listSkills(process.cwd()), (error: unknown) => {
    assert.ok(error instanceof Error)
    assert.match(error.message, /did not respond like an OpenCode service/)
    assert.doesNotMatch(error.message, /reading 'filter'/)
    return true
  })
})

test("listCommands fails with the server mismatch instead of crashing on missing data", async () => {
  await assert.rejects(runtimeFor(fakeURL).listCommands(process.cwd()), (error: unknown) => {
    assert.ok(error instanceof Error)
    assert.match(error.message, /did not respond like an OpenCode service/)
    assert.doesNotMatch(error.message, /reading 'filter'/)
    return true
  })
})

test("listControls gives an empty array for an absent or unknown kind", async () => {
  assert.deepEqual(await runtimeFor(fakeURL).listControls(process.cwd(), ""), [])
  assert.deepEqual(await runtimeFor(fakeURL).listControls(process.cwd(), "bogus"), [])
})

test("listSkills maps skills, gives description an empty string fallback, and filters missing id", async () => {
  controlsRequests = []
  const skills = await runtimeFor(controlsURL).listSkills(process.cwd())
  assert.deepEqual(
    skills,
    [
      { kind: "skill", id: "alpha", name: "alpha", description: "" },
      { kind: "skill", id: "zeta", name: "zeta", description: "Zeta skill" },
    ],
    controlsRequests.join("\n"),
  )
})

test("listCommands maps the command name to id and gives description an empty string fallback", async () => {
  controlsRequests = []
  const commands = await runtimeFor(controlsURL).listCommands(process.cwd())
  assert.deepEqual(
    commands,
    [
      { kind: "command", id: "help", name: "help", description: "Help command" },
      { kind: "command", id: "init", name: "init", description: "" },
    ],
    controlsRequests.join("\n"),
  )
})

test("listControls maps agents and filters hidden agents", async () => {
  controlsRequests = []
  const agents = await runtimeFor(controlsURL).listControls(process.cwd(), "agent")
  assert.deepEqual(
    agents,
    [{ kind: "agent", id: "build", name: "Build", description: "Build agent" }],
    controlsRequests.join("\n"),
  )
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

test("countToolCallsSince counts tool parts in new assistant messages only", () => {
  const messages = [
    {
      id: "old",
      type: "assistant",
      time: { created: 100 },
      content: [{ type: "tool", id: "t0", name: "shell" }],
    },
    {
      id: "new",
      type: "assistant",
      time: { created: 200 },
      content: [
        { type: "text", text: "hi" },
        { type: "tool", id: "t1", name: "read" },
        { type: "tool", id: "t2", name: "shell" },
      ],
    },
    { id: "idle", type: "idle", time: { created: 300 } },
  ]
  assert.equal(countToolCallsSince(messages as never, 150), 2)
  assert.equal(countToolCallsSince(messages as never, 50), 3)
})

test("runPrompt stops and interrupts a session that exceeds its tool-call limit", async () => {
  const runtime = runtimeFor("http://127.0.0.1:1")
  const interrupts: string[] = []
  const now = Date.now()
  const assistant = {
    id: "msg_tools",
    type: "assistant",
    time: { created: now },
    content: [
      { type: "tool", id: "t1", name: "read", state: { status: "completed" } },
      { type: "tool", id: "t2", name: "shell", state: { status: "completed" } },
      { type: "tool", id: "t3", name: "shell", state: { status: "completed" } },
    ],
  }
  const client = {
    message: { list: async () => ({ data: [assistant] }) },
    permission: { list: async () => [] },
    session: {
      get: async () => ({
        id: "ses_limit",
        cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      }),
      prompt: async () => undefined,
      interrupt: async () => {
        interrupts.push("ses_limit")
      },
      form: { list: async () => [] },
    },
  }
  ;(runtime as unknown as { clientCache: unknown }).clientCache = {
    key: "http://127.0.0.1:1|",
    client,
    resolved: {
      url: "http://127.0.0.1:1",
      headers: {},
      source: "manual",
      version: null,
    },
  }
  await assert.rejects(
    runtime.runPrompt({ sessionID: "ses_limit", text: "hi", maxToolCalls: 2 }),
    /Run stopped after 3 tool calls \(limit 2\)/,
  )
  assert.deepEqual(interrupts, ["ses_limit"])
})
