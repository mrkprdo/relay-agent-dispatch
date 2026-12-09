import assert from "node:assert/strict"
import { spawn, type ChildProcess } from "node:child_process"
import { mkdtemp, rm } from "node:fs/promises"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test, { after, before } from "node:test"
import { fileURLToPath } from "node:url"

const entryPath = fileURLToPath(new URL("./index.ts", import.meta.url))
const rootDir = fileURLToPath(new URL("..", import.meta.url))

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
      const response = await fetch(`${baseUrl}/api/state`, {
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
  const response = await fetch(`${baseUrl}/api/state`)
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
  const response = await fetch(`${baseUrl}/api/does-not-exist`)
  assert.equal(response.status, 404)
  const body = (await response.json()) as Record<string, unknown>
  assert.equal(typeof body.error, "string")
  assert.ok((body.error as string).length > 0)
})

test("malformed JSON body returns a JSON error envelope", async () => {
  const response = await fetch(`${baseUrl}/api/tasks/reorder`, {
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
  const response = await fetch(`${baseUrl}/api/events`, {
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
