import assert from "node:assert/strict"
import { spawn, type ChildProcess } from "node:child_process"
import { request as httpRequest } from "node:http"
import { mkdtemp, rm } from "node:fs/promises"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test, { after, before } from "node:test"
import { fileURLToPath } from "node:url"

const entryPath = fileURLToPath(new URL("./index.ts", import.meta.url))
const rootDir = fileURLToPath(new URL("..", import.meta.url))
const TEST_TOKEN = "relay-test-token"

function apiFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers)
  headers.set("x-relay-token", TEST_TOKEN)
  return fetch(input, { ...init, headers })
}

let dataDir = ""
let baseUrl = ""
let child: ChildProcess | null = null
let childExited = false
let childOutput = ""
let exitPromise: Promise<void> | null = null

function delay(ms: number): Promise<void> {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms))
}

async function freePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolvePromise, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", () => resolvePromise())
  })
  const address = server.address()
  assert.ok(address && typeof address === "object", "expected a bound TCP address")
  const port = address.port
  await new Promise<void>((resolvePromise) => {
    server.close(() => resolvePromise())
  })
  return port
}

async function stopChild(): Promise<void> {
  if (!child || childExited || !exitPromise) return
  child.kill("SIGTERM")
  const graceful = await Promise.race([
    exitPromise.then(() => true),
    delay(5000).then(() => false),
  ])
  if (!graceful) {
    child.kill("SIGKILL")
    await Promise.race([exitPromise, delay(5000)])
  }
}

async function waitForState(): Promise<void> {
  const deadline = Date.now() + 30000
  let lastError = "no response yet"
  while (Date.now() < deadline) {
    if (childExited) {
      throw new Error(`Relay server exited during startup:\n${childOutput}`)
    }
    try {
      const response = await apiFetch(`${baseUrl}/api/state`, {
        signal: AbortSignal.timeout(2000),
      })
      if (response.ok) {
        await response.body?.cancel().catch(() => undefined)
        return
      }
      lastError = `HTTP ${response.status}`
      await response.body?.cancel().catch(() => undefined)
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
    }
    await delay(200)
  }
  throw new Error(
    `Relay server did not answer /api/state within 30s (${lastError}):\n${childOutput}`,
  )
}

before(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "relay-server-"))
  const port = await freePort()
  baseUrl = `http://127.0.0.1:${port}`
  const proc = spawn(process.execPath, ["--import", "tsx", entryPath], {
    cwd: rootDir,
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: String(port),
      RELAY_CLIENT_DIR: join(dataDir, "missing-client"),
      RELAY_DATA_DIR: dataDir,
      RELAY_API_TOKEN: TEST_TOKEN,
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  })
  child = proc
  exitPromise = new Promise<void>((resolvePromise) => {
    proc.once("exit", () => {
      childExited = true
      resolvePromise()
    })
    proc.once("error", () => {
      childExited = true
      resolvePromise()
    })
  })
  const capture = (chunk: Buffer): void => {
    childOutput = (childOutput + String(chunk)).slice(-8192)
  }
  proc.stdout?.on("data", capture)
  proc.stderr?.on("data", capture)
  await waitForState()
})

after(async () => {
  await stopChild()
  child = null
  if (dataDir) {
    await rm(dataDir, { recursive: true, force: true })
  }
})

test("GET /api/state returns the fresh AppState shape with public settings", async () => {
  const response = await apiFetch(`${baseUrl}/api/state`)
  assert.equal(response.status, 200)
  assert.match(response.headers.get("content-type") ?? "", /application\/json/)
  const body = (await response.json()) as Record<string, unknown>
  const settings = body.settings as Record<string, unknown> | undefined
  assert.ok(settings && typeof settings === "object", "settings must be present")
  assert.equal(settings.projectPath, "")
  assert.equal(settings.hasTelegramToken, false)
  assert.equal(settings.hasPassword, false)
  assert.equal("telegramToken" in settings, false)
  assert.equal("serverPassword" in settings, false)
  assert.deepEqual(body.tasks, [])
  assert.deepEqual(body.projects, [])
  assert.deepEqual(body.pendingPermissions, [])
  assert.deepEqual(body.pendingInquiries, [])
  assert.equal(body.project, null)
  assert.ok(body.runner && typeof body.runner === "object")
  assert.ok(body.connection && typeof body.connection === "object")
  assert.ok(body.telegram && typeof body.telegram === "object")
  assert.equal(typeof body.revision, "number")
})

test("unknown API route returns a JSON error envelope", async () => {
  const response = await apiFetch(`${baseUrl}/api/does-not-exist`)
  assert.equal(response.status, 404)
  const body = (await response.json()) as Record<string, unknown>
  assert.equal(typeof body.error, "string")
  assert.ok((body.error as string).length > 0)
})

test("GET /api/opencode/controls gives an empty array without a kind", async () => {
  const response = await apiFetch(`${baseUrl}/api/opencode/controls`)
  assert.equal(response.status, 200)
  assert.match(response.headers.get("content-type") ?? "", /application\/json/)
  assert.deepEqual(await response.json(), [])
})

test("GET /api/opencode/controls gives an empty array for a kind with no project path", async () => {
  for (const kind of ["agent", "skill", "command"]) {
    const response = await apiFetch(`${baseUrl}/api/opencode/controls?kind=${kind}`)
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), [])
  }
})

test("GET /api/opencode/controls gives an empty array for an unknown kind", async () => {
  const response = await apiFetch(`${baseUrl}/api/opencode/controls?kind=bogus`)
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), [])
})

test("malformed JSON body returns a JSON error envelope", async () => {
  const response = await apiFetch(`${baseUrl}/api/tasks/reorder`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: `{ "ids": [`,
  })
  assert.ok(response.status >= 400, `expected an error status, got ${response.status}`)
  const body = (await response.json()) as Record<string, unknown>
  assert.equal(typeof body.error, "string")
  assert.ok((body.error as string).length > 0)
})

test("GET /api/events responds with a text/event-stream first state message", async () => {
  const response = await apiFetch(`${baseUrl}/api/events`, {
    signal: AbortSignal.timeout(5000),
  })
  assert.equal(response.status, 200)
  assert.match(response.headers.get("content-type") ?? "", /text\/event-stream/)
  assert.ok(response.body, "expected a streaming response body")
  const reader = response.body.getReader()
  try {
    const { value, done } = await reader.read()
    assert.equal(done, false)
    assert.ok(value, "expected an initial SSE data chunk")
    assert.match(new TextDecoder().decode(value), /"settings"/)
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
})

test("GET /api/state rejects missing, invalid, and cross-origin requests", async () => {
  const missing = await fetch(`${baseUrl}/api/state`)
  assert.equal(missing.status, 401)

  const wrongToken = await fetch(`${baseUrl}/api/state`, {
    headers: { "x-relay-token": "wrong-token" },
  })
  assert.equal(wrongToken.status, 401)

  const crossSite = await fetch(`${baseUrl}/api/state`, {
    headers: { "x-relay-token": TEST_TOKEN, "sec-fetch-site": "cross-site" },
  })
  assert.equal(crossSite.status, 403)

  const evilOrigin = await apiFetch(`${baseUrl}/api/runner/pause`, {
    method: "POST",
    headers: { origin: "https://evil.example" },
  })
  assert.equal(evilOrigin.status, 403)

  const foreignHostStatus = await new Promise<number>((resolvePromise, reject) => {
    const target = new URL(baseUrl)
    const req = httpRequest(
      {
        hostname: target.hostname,
        port: target.port,
        path: "/api/state",
        method: "GET",
        headers: { host: "evil.example", "x-relay-token": TEST_TOKEN },
      },
      (res) => {
        res.resume()
        resolvePromise(res.statusCode ?? 0)
      },
    )
    req.on("error", reject)
    req.end()
  })
  assert.equal(foreignHostStatus, 403)

  const sameOrigin = await apiFetch(`${baseUrl}/api/state`, {
    headers: { origin: baseUrl, "sec-fetch-site": "same-origin" },
  })
  assert.equal(sameOrigin.status, 200)
  await sameOrigin.body?.cancel().catch(() => undefined)
})

test("GET /api/state accepts the HttpOnly session cookie", async () => {
  const response = await fetch(`${baseUrl}/api/state`, {
    headers: { cookie: `relay_token=${TEST_TOKEN}` },
  })
  assert.equal(response.status, 200)
  assert.match(response.headers.get("content-type") ?? "", /application\/json/)
  await response.body?.cancel().catch(() => undefined)
})

test("GET /api/tasks/:taskID/diff returns 404 for an unknown job", async () => {
  const response = await apiFetch(`${baseUrl}/api/tasks/does-not-exist/diff`)
  assert.equal(response.status, 404)
  const body = (await response.json()) as Record<string, unknown>
  assert.equal(body.error, "Job not found")
})

test("job diff endpoints return 409 for a queued job without a worktree and 400 without a file path", async () => {
  const settingsResponse = await apiFetch(`${baseUrl}/api/settings`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ projectPath: dataDir, autoRun: false }),
  })
  assert.equal(settingsResponse.status, 200)
  await settingsResponse.body?.cancel().catch(() => undefined)

  const createResponse = await apiFetch(`${baseUrl}/api/tasks`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      title: "Diff endpoint queued job",
      brief: "Diff endpoint queued job brief",
    }),
  })
  assert.equal(createResponse.status, 201)
  const created = (await createResponse.json()) as Record<string, unknown>
  assert.equal(typeof created.taskID, "string")
  assert.ok((created.taskID as string).length > 0)
  const taskID = created.taskID as string

  const summaryResponse = await apiFetch(`${baseUrl}/api/tasks/${taskID}/diff`)
  assert.equal(summaryResponse.status, 409)
  const summaryBody = (await summaryResponse.json()) as Record<string, unknown>
  assert.equal(typeof summaryBody.error, "string")
  assert.match(summaryBody.error as string, /diff unavailable|worktree/i)

  const missingPathResponse = await apiFetch(`${baseUrl}/api/tasks/${taskID}/diff/file`)
  assert.equal(missingPathResponse.status, 400)
  const missingPathBody = (await missingPathResponse.json()) as Record<string, unknown>
  assert.equal(typeof missingPathBody.error, "string")
  assert.ok((missingPathBody.error as string).length > 0)

  const fileResponse = await apiFetch(
    `${baseUrl}/api/tasks/${taskID}/diff/file?path=${encodeURIComponent("src/x.ts")}`,
  )
  assert.equal(fileResponse.status, 409)
  const fileBody = (await fileResponse.json()) as Record<string, unknown>
  assert.equal(typeof fileBody.error, "string")
  assert.match(fileBody.error as string, /diff unavailable|worktree/i)
})

test("POST /api/tasks returns 400 for an empty brief value", async () => {
  const response = await apiFetch(`${baseUrl}/api/tasks`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: "Empty brief job", brief: "   " }),
  })
  assert.equal(response.status, 400)
  const body = (await response.json()) as Record<string, unknown>
  assert.equal(typeof body.error, "string")
  assert.match(body.error as string, /prompt|brief/i)
})

test("POST /api/tasks generates a title from the prompt text for a blank title value", async () => {
  const settingsResponse = await apiFetch(`${baseUrl}/api/settings`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ serverUrl: "http://127.0.0.1:1" }),
  })
  assert.equal(settingsResponse.status, 200)
  await settingsResponse.body?.cancel().catch(() => undefined)

  const response = await apiFetch(`${baseUrl}/api/tasks`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      title: "   ",
      brief: "Fix the login redirect\nAdd a regression test.",
    }),
  })
  assert.equal(response.status, 201)
  const created = (await response.json()) as Record<string, unknown>
  assert.equal(typeof created.taskID, "string")
  const state = created.state as { tasks?: Array<Record<string, unknown>> }
  const task = state.tasks?.find((item) => item.id === created.taskID)
  assert.ok(task, "created job must be present in the returned state")
  assert.equal(task.title, "Fix the login redirect")
  assert.equal(task.brief, "Fix the login redirect\nAdd a regression test.")
  assert.equal(task.status, "queued")

  const patchResponse = await apiFetch(`${baseUrl}/api/tasks/${created.taskID as string}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      title: "",
      brief: "Rename the settings page\nAdd a screenshot.",
    }),
  })
  assert.equal(patchResponse.status, 200)
  const patched = (await patchResponse.json()) as {
    tasks?: Array<Record<string, unknown>>
  }
  const updated = patched.tasks?.find((item) => item.id === created.taskID)
  assert.ok(updated, "edited job must be present in the returned state")
  assert.equal(updated.title, "Rename the settings page")
  assert.equal(updated.brief, "Rename the settings page\nAdd a screenshot.")
})
