import assert from "node:assert/strict"
import { afterEach, test } from "node:test"
import type { AppState, Task } from "../shared/types"
import { api, findTask } from "./api"

interface FetchCall {
  url: string
  init: RequestInit | undefined
}

const originalFetch = globalThis.fetch
let calls: FetchCall[] = []

function stubFetch(
  handler: (url: string, init: RequestInit | undefined) => Response | Promise<Response>,
): void {
  calls = []
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    calls.push({ url, init })
    return handler(url, init)
  }) as typeof fetch
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

function lastCall(): FetchCall {
  const call = calls[calls.length - 1]
  assert.ok(call, "expected fetch to have been called")
  return call
}

function bodyOf(call: FetchCall): unknown {
  return typeof call.init?.body === "string" ? JSON.parse(call.init.body) : call.init?.body
}

function headersOf(call: FetchCall): Record<string, string> {
  return (call.init?.headers ?? {}) as Record<string, string>
}

afterEach(() => {
  globalThis.fetch = originalFetch
  calls = []
})

test("state fetches /api/state as a GET with a JSON content type and returns parsed JSON", async () => {
  stubFetch(() => jsonResponse({ revision: 7 }))
  const result = await api.state()
  assert.deepEqual(result, { revision: 7 })
  const call = lastCall()
  assert.equal(call.url, "/api/state")
  assert.equal(call.init?.method, undefined)
  assert.equal(headersOf(call)["content-type"], "application/json")
})

test("createTask posts the JSON input to /api/tasks", async () => {
  stubFetch(() => jsonResponse({ state: {}, taskID: "t1" }))
  const input = { title: "Do it", brief: "Details", startNow: true }
  const result = await api.createTask(input)
  assert.deepEqual(result, { state: {}, taskID: "t1" })
  const call = lastCall()
  assert.equal(call.url, "/api/tasks")
  assert.equal(call.init?.method, "POST")
  assert.deepEqual(bodyOf(call), input)
  assert.equal(headersOf(call)["content-type"], "application/json")
})

test("updateSettings puts the JSON input to /api/settings", async () => {
  stubFetch(() => jsonResponse({ revision: 1 }))
  const input = { updateFeedType: "remote" as const, updateFeedUrl: "https://example.test/feed" }
  await api.updateSettings(input)
  const call = lastCall()
  assert.equal(call.url, "/api/settings")
  assert.equal(call.init?.method, "PUT")
  assert.deepEqual(bodyOf(call), input)
})

test("updateTask patches /api/tasks/<id> with the JSON input", async () => {
  stubFetch(() => jsonResponse({ revision: 2 }))
  const input = { title: "Renamed", brief: "Changed" }
  await api.updateTask("task-1", input)
  const call = lastCall()
  assert.equal(call.url, "/api/tasks/task-1")
  assert.equal(call.init?.method, "PATCH")
  assert.deepEqual(bodyOf(call), input)
})

test("deleteTask sends DELETE to /api/tasks/<id> with no body", async () => {
  stubFetch(() => jsonResponse({ revision: 3 }))
  await api.deleteTask("task-1")
  const call = lastCall()
  assert.equal(call.url, "/api/tasks/task-1")
  assert.equal(call.init?.method, "DELETE")
  assert.equal(call.init?.body, undefined)
})

test("retryTask defaults to startNow false, a new worktree, and no continued sessions", async () => {
  stubFetch(() => jsonResponse({ revision: 4 }))
  await api.retryTask("task-1")
  const call = lastCall()
  assert.equal(call.url, "/api/tasks/task-1/retry")
  assert.equal(call.init?.method, "POST")
  assert.deepEqual(bodyOf(call), {
    startNow: false,
    worktree: "new",
    continueSessions: false,
  })
})

test("retryTask sends explicit values through", async () => {
  stubFetch(() => jsonResponse({ revision: 4 }))
  await api.retryTask("task-1", true, "continue", true)
  assert.deepEqual(bodyOf(lastCall()), {
    startNow: true,
    worktree: "continue",
    continueSessions: true,
  })
})

test("followUpTask posts session, text and flags with their defaults", async () => {
  stubFetch(() => jsonResponse({ revision: 5 }))
  await api.followUpTask("task-1", "ses-1", "again please")
  const call = lastCall()
  assert.equal(call.url, "/api/tasks/task-1/follow-up")
  assert.equal(call.init?.method, "POST")
  assert.deepEqual(bodyOf(call), {
    sessionID: "ses-1",
    text: "again please",
    quickShot: false,
    createWorktree: false,
  })
})

test("testTelegram trims surrounding whitespace from the token", async () => {
  stubFetch(() => jsonResponse({ ok: true }))
  await api.testTelegram({ token: "  tok123  ", chatIDs: ["42"], send: true })
  const call = lastCall()
  assert.equal(call.url, "/api/telegram/test")
  assert.equal(call.init?.method, "POST")
  assert.deepEqual(bodyOf(call), { token: "tok123", chatIDs: ["42"], send: true })
})

test("testTelegram omits a blank token from the JSON body", async () => {
  stubFetch(() => jsonResponse({ ok: true }))
  await api.testTelegram({ token: "   " })
  const body = bodyOf(lastCall()) as Record<string, unknown>
  assert.equal("token" in body, false)
  assert.deepEqual(body, {})
})

test("testTelegram leaves an absent token absent", async () => {
  stubFetch(() => jsonResponse({ ok: true }))
  await api.testTelegram({ chatIDs: ["1"] })
  assert.deepEqual(bodyOf(lastCall()), { chatIDs: ["1"] })
})

test("terminalCompletions unwraps entries and URI-encodes the directory", async () => {
  const entries = [
    { name: "alpha", isDirectory: true },
    { name: "beta.txt", isDirectory: false },
  ]
  stubFetch(() => jsonResponse({ entries }))
  const dir = "C:\\my dir&more"
  const result = await api.terminalCompletions(dir)
  assert.deepEqual(result, entries)
  assert.equal(lastCall().url, `/api/terminal/completions?dir=${encodeURIComponent(dir)}`)
})

test("removeProject sends DELETE with the URI-encoded path", async () => {
  stubFetch(() => jsonResponse({ revision: 6 }))
  const path = "C:\\a b&c"
  await api.removeProject(path)
  const call = lastCall()
  assert.equal(call.url, `/api/projects?path=${encodeURIComponent(path)}`)
  assert.equal(call.init?.method, "DELETE")
})

test("listDirectories GETs /api/fs with the URI-encoded path", async () => {
  stubFetch(() => jsonResponse({ path: "C:\\", entries: [] }))
  const path = "C:\\a b&c"
  await api.listDirectories(path)
  const call = lastCall()
  assert.equal(call.url, `/api/fs?path=${encodeURIComponent(path)}`)
  assert.equal(call.init?.method, undefined)
})

test("terminalRestart omits the body without a shell and sends it with one", async () => {
  stubFetch(() => jsonResponse({ ok: true }))
  await api.terminalRestart()
  assert.equal(lastCall().url, "/api/terminal/restart")
  assert.equal(lastCall().init?.method, "POST")
  assert.equal(lastCall().init?.body, undefined)

  stubFetch(() => jsonResponse({ ok: true }))
  await api.terminalRestart("wsl")
  assert.deepEqual(bodyOf(lastCall()), { shell: "wsl" })
})

test("representative GET wrappers hit their paths", async () => {
  const cases: Array<[() => Promise<unknown>, string]> = [
    [() => api.gitStatus(), "/api/git/status"],
    [() => api.health(), "/api/opencode/health"],
    [() => api.models(), "/api/opencode/models"],
    [() => api.agents(), "/api/opencode/agents"],
    [() => api.controls("agent"), "/api/opencode/controls?kind=agent"],
    [() => api.transcript("ses-9"), "/api/sessions/ses-9/transcript"],
    [() => api.terminalShells(), "/api/terminal/shells"],
  ]
  for (const [run, url] of cases) {
    stubFetch(() => jsonResponse({}))
    await run()
    const call = lastCall()
    assert.equal(call.url, url)
    assert.equal(call.init?.method, undefined)
    assert.equal(headersOf(call)["content-type"], "application/json")
  }
})

test("controls GETs /api/opencode/controls with the kind and returns parsed JSON", async () => {
  const controls = [
    { kind: "skill", id: "impeccable", name: "impeccable", description: "Design" },
    { kind: "command", id: "init", name: "init", description: "" },
  ]
  stubFetch(() => jsonResponse(controls))
  const result = await api.controls("skill")
  assert.deepEqual(result, controls)
  const call = lastCall()
  assert.equal(call.url, "/api/opencode/controls?kind=skill")
  assert.equal(call.init?.method, undefined)
  assert.equal(headersOf(call)["content-type"], "application/json")
})

test("controls without a kind GETs /api/opencode/controls with no query", async () => {
  stubFetch(() => jsonResponse([]))
  const result = await api.controls()
  assert.deepEqual(result, [])
  const call = lastCall()
  assert.equal(call.url, "/api/opencode/controls")
  assert.equal(call.init?.method, undefined)
})

test("a non-ok response with a JSON error throws that message", async () => {
  stubFetch(() => jsonResponse({ error: "nope, broken" }, 400))
  await assert.rejects(api.state(), { name: "Error", message: "nope, broken" })
})

test("a non-ok response with a non-JSON body falls back to Request failed (<status>)", async () => {
  stubFetch(() => new Response("plain failure", { status: 503 }))
  await assert.rejects(api.state(), { name: "Error", message: "Request failed (503)" })
})

test("a non-ok response without an error field falls back to Request failed (<status>)", async () => {
  stubFetch(() => jsonResponse({ other: true }, 404))
  await assert.rejects(api.state(), { name: "Error", message: "Request failed (404)" })
})

test("taskTranscript returns the response blob on success", async () => {
  stubFetch(() => new Response("transcript text", { status: 200 }))
  const result = await api.taskTranscript("task-1")
  assert.equal(lastCall().url, "/api/tasks/task-1/transcript.txt")
  assert.ok(result instanceof Blob)
  assert.equal(await result.text(), "transcript text")
})

test("taskTranscript throws the JSON error message on failure", async () => {
  stubFetch(() => jsonResponse({ error: "no transcript" }, 404))
  await assert.rejects(api.taskTranscript("task-1"), {
    name: "Error",
    message: "no transcript",
  })
})

test("taskTranscript falls back to Request failed (<status>) on a non-JSON failure", async () => {
  stubFetch(() => new Response("gone", { status: 410 }))
  await assert.rejects(api.taskTranscript("task-1"), {
    name: "Error",
    message: "Request failed (410)",
  })
})

test("taskDiff GETs /api/tasks/<id>/diff and returns parsed JSON", async () => {
  const diff = { taskID: "task-1", branch: "relay/task-1", files: [] }
  stubFetch(() => jsonResponse(diff))
  const result = await api.taskDiff("task-1")
  assert.deepEqual(result, diff)
  const call = lastCall()
  assert.equal(call.url, "/api/tasks/task-1/diff")
  assert.equal(call.init?.method, undefined)
})

test("taskFileDiff URI-encodes a path with spaces and '&' and omits oldPath by default", async () => {
  stubFetch(() => jsonResponse({ path: "a b&c.txt", patch: "@@ -1 +1 @@" }))
  const path = "src/my file & notes.txt"
  const result = await api.taskFileDiff("task-1", path)
  assert.deepEqual(result, { path: "a b&c.txt", patch: "@@ -1 +1 @@" })
  const call = lastCall()
  assert.equal(call.url, `/api/tasks/task-1/diff/file?path=${encodeURIComponent(path)}`)
  assert.equal(call.url.includes("oldPath"), false)
})

test("taskFileDiff omits oldPath when null and includes it URI-encoded when given", async () => {
  stubFetch(() => jsonResponse({ patch: null }))
  const path = "src/new file.txt"
  await api.taskFileDiff("task-1", path, null)
  assert.equal(
    lastCall().url,
    `/api/tasks/task-1/diff/file?path=${encodeURIComponent(path)}`,
  )

  stubFetch(() => jsonResponse({ patch: null }))
  const oldPath = "src/old & draft.txt"
  await api.taskFileDiff("task-1", path, oldPath)
  assert.equal(
    lastCall().url,
    `/api/tasks/task-1/diff/file?path=${encodeURIComponent(path)}&oldPath=${encodeURIComponent(oldPath)}`,
  )
})

test("findTask returns null for a null state or id and for a miss", () => {
  const task = { id: "task-1" } as unknown as Task
  const state = { tasks: [task] } as unknown as AppState
  assert.equal(findTask(null, "task-1"), null)
  assert.equal(findTask(state, null), null)
  assert.equal(findTask(state, ""), null)
  assert.equal(findTask(state, "missing"), null)
  assert.equal(findTask({ tasks: [] } as unknown as AppState, "task-1"), null)
})

test("findTask returns the matching task on a hit", () => {
  const task = { id: "task-1" } as unknown as Task
  const other = { id: "task-2" } as unknown as Task
  const state = { tasks: [other, task] } as unknown as AppState
  assert.equal(findTask(state, "task-1"), task)
})
