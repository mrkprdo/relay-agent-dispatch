import assert from "node:assert/strict"
import { spawn, spawnSync } from "node:child_process"
import { mkdtemp, rm } from "node:fs/promises"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"

const cli = fileURLToPath(new URL("./relay-cli.mjs", import.meta.url))
const root = fileURLToPath(new URL("..", import.meta.url))
const serverEntry = join(root, "server", "index.ts")
const TOKEN = "relay-cli-test-token"

function runCli(args, env) {
  return spawnSync(process.execPath, [cli, ...args], {
    encoding: "utf8",
    env: { ...process.env, ...env },
  })
}

async function waitForServer(baseUrl) {
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${baseUrl}/api/state`, {
        headers: { "x-relay-token": TOKEN },
        signal: AbortSignal.timeout(1000),
      })
      if (response.ok) {
        await response.body?.cancel().catch(() => undefined)
        return
      }
    } catch {
      // Server still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  throw new Error("Relay server did not start for CLI test")
}

async function freePort() {
  const server = createServer()
  await new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", resolve)
  })
  const address = server.address()
  const port = typeof address === "object" && address ? address.port : 0
  await new Promise((resolve) => server.close(resolve))
  return port
}

test("relay CLI help lists commands and environment settings", () => {
  const result = spawnSync(process.execPath, [cli, "help"], { encoding: "utf8" })
  assert.equal(result.status, 0)
  assert.match(result.stdout, /relay add "<prompt>"/)
  assert.match(result.stdout, /relay status/)
  assert.match(result.stdout, /relay template save/)
  assert.match(result.stdout, /RELAY_API_TOKEN/)
})

test("relay CLI rejects an unknown command with a clear error", () => {
  const result = spawnSync(process.execPath, [cli, "bogus"], { encoding: "utf8" })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /Unknown command: bogus/)
})

test("relay CLI validates add and template arguments before calling the server", () => {
  const add = spawnSync(process.execPath, [cli, "add"], { encoding: "utf8" })
  assert.equal(add.status, 1)
  assert.match(add.stderr, /Usage: relay add/)
  const template = spawnSync(process.execPath, [cli, "template", "save", "name"], {
    encoding: "utf8",
  })
  assert.equal(template.status, 1)
  assert.match(template.stderr, /Usage: relay template save/)
})

test("relay CLI saves templates and adds jobs against a running server", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "relay-cli-"))
  const port = await freePort()
  const baseUrl = `http://127.0.0.1:${port}`
  const env = { RELAY_URL: baseUrl, RELAY_API_TOKEN: TOKEN, RELAY_DATA_DIR: dataDir }
  const child = spawn(process.execPath, ["--import", "tsx", serverEntry], {
    cwd: root,
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: String(port),
      RELAY_DATA_DIR: dataDir,
      RELAY_CLIENT_DIR: join(dataDir, "missing-client"),
      RELAY_API_TOKEN: TOKEN,
    },
    stdio: "ignore",
    windowsHide: true,
  })
  try {
    await waitForServer(baseUrl)
    const configure = await fetch(`${baseUrl}/api/settings`, {
      method: "PUT",
      headers: { "content-type": "application/json", "x-relay-token": TOKEN },
      body: JSON.stringify({ projectPath: dataDir, autoRun: false }),
    })
    assert.equal(configure.status, 200)
    await configure.body?.cancel().catch(() => undefined)
    const saved = runCli(
      ["template", "save", "fix-tests", "Run failing tests and fix the cause.", "--mode=planned"],
      env,
    )
    assert.equal(saved.status, 0, saved.stderr)
    assert.match(saved.stdout, /Saved template fix-tests \(planned\): fix-tests/)
    const listed = runCli(["templates"], env)
    assert.equal(listed.status, 0, listed.stderr)
    assert.match(listed.stdout, /fix-tests\s+\(planned\)\s+fix-tests/)
    const added = runCli(["add", "--template=fix-tests"], env)
    assert.equal(added.status, 0, added.stderr)
    assert.match(added.stdout, /Added #01 \[queued\]/)
    const jobs = runCli(["jobs"], env)
    assert.equal(jobs.status, 0, jobs.stderr)
    assert.match(jobs.stdout, /#01 \[queued\] \(planned\) Run failing tests and fix the cause\./)
    const status = runCli(["status"], env)
    assert.equal(status.status, 0, status.stderr)
    assert.match(status.stdout, /Jobs: 0 active, 1 queued, 0 needs review, 0 failed/)
  } finally {
    await fetch(`${baseUrl}/api/shutdown`, {
      method: "POST",
      headers: { "x-relay-token": TOKEN },
    }).catch(() => undefined)
    await new Promise((resolve) => setTimeout(resolve, 300))
    child.kill()
    await rm(dataDir, { recursive: true, force: true })
  }
})
