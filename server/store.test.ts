import assert from "node:assert/strict"
import { mkdtemp, readFile, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import test, { after } from "node:test"
import { fileURLToPath } from "node:url"

const dataDir = await mkdtemp(join(tmpdir(), "relay-store-"))
const previousDataDir = process.env.RELAY_DATA_DIR
process.env.RELAY_DATA_DIR = dataDir
const statePath = join(dataDir, "state.json")

after(async () => {
  if (previousDataDir === undefined) delete process.env.RELAY_DATA_DIR
  else process.env.RELAY_DATA_DIR = previousDataDir
  await rm(dataDir, { recursive: true, force: true })
})

const { createTask, newID, Store } = await import("./store")

type StoreInstance = Awaited<ReturnType<typeof Store.load>>

async function resetStateFile(): Promise<void> {
  await rm(statePath, { force: true })
}

async function settle(store: StoreInstance): Promise<void> {
  await store.flush()
  await new Promise((done) => setTimeout(done, 350))
}

async function resetStore(store: StoreInstance): Promise<void> {
  store.update((state) => {
    state.projects = {}
    state.settings.projectPath = ""
    state.pendingPermissions = []
    state.pendingInquiries = []
  })
  await settle(store)
}

test("removing a project clears its history and active selection", async () => {
  await resetStateFile()
  const store = await Store.load()
  const alpha = join(dataDir, "alpha")
  const beta = join(dataDir, "beta")

  store.activateProject(alpha)
  store.activateProject(beta)
  const alphaRecord = store.record(alpha)
  assert.ok(alphaRecord)
  const task = createTask(1, "Keep me", "brief")
  alphaRecord.tasks.push(task)
  store.update((state) => {
    state.pendingPermissions.push({
      id: newID("perm"),
      sessionID: "ses_test",
      taskID: task.id,
      action: "read",
      resources: [],
      message: null,
      at: Date.now(),
    })
    state.pendingInquiries.push({
      id: newID("inq"),
      sessionID: "ses_test",
      taskID: task.id,
      source: "test",
      title: "Question",
      fields: [],
      at: Date.now(),
    })
  })

  assert.equal(store.removeProject(alpha), true)
  assert.equal(store.record(alpha), null)
  assert.equal(store.settings.projectPath, beta)
  const afterInactiveRemoval = store.toPublic()
  assert.equal(afterInactiveRemoval.projects.some((item) => item.path === alpha), false)
  assert.deepEqual(afterInactiveRemoval.pendingPermissions, [])
  assert.deepEqual(afterInactiveRemoval.pendingInquiries, [])

  assert.equal(store.removeProject(beta), true)
  assert.equal(store.settings.projectPath, "")
  assert.equal(store.removeProject(beta), false)

  await settle(store)
  await resetStore(store)
})

test("telegram settings survive an update-restart flush round-trip", async () => {
  await resetStateFile()
  const token = "123456789:AAHfakefakefakefakefakefakefakefake"
  const store = await Store.load()
  store.update((state) => {
    state.settings.telegramToken = token
    state.settings.telegramChatIDs = ["123", "456"]
    state.settings.telegramNotify = false
  })
  await store.flush()

  const raw = JSON.parse(await readFile(statePath, "utf8")) as {
    settings?: { telegramToken?: unknown; telegramChatIDs?: unknown; telegramNotify?: unknown }
  }
  assert.equal(raw.settings?.telegramToken, token)
  assert.deepEqual(raw.settings?.telegramChatIDs, ["123", "456"])
  assert.equal(raw.settings?.telegramNotify, false)

  const reloaded = await Store.load()
  try {
    assert.equal(reloaded.settings.telegramToken, token)
    assert.deepEqual(reloaded.settings.telegramChatIDs, ["123", "456"])
    assert.equal(reloaded.settings.telegramNotify, false)
  } finally {
    await resetStore(reloaded)
  }
})

test("server shutdown path flushes pending settings before exit", async () => {
  const here = dirname(fileURLToPath(import.meta.url))
  const source = await readFile(join(here, "index.ts"), "utf8")
  const shutdown = source.slice(source.indexOf("async function shutdown"))
  assert.ok(
    shutdown.includes("store.flush"),
    "shutdown() must flush the store; otherwise an update restart " +
      "drops telegram settings still sitting in the debounced save timer",
  )
})

test("state file holding tokens is owner-only", async (t) => {
  if (process.platform === "win32") {
    t.skip("POSIX file modes do not apply on Windows")
    return
  }
  await resetStateFile()
  const store = await Store.load()
  store.update((state) => {
    state.settings.telegramToken = "123456789:AAHfakefakefakefakefakefakefakefake"
  })
  await store.flush()
  try {
    const mode = (await stat(statePath)).mode & 0o777
    assert.equal(mode, 0o600)
  } finally {
    await resetStore(store)
  }
})

test("flush drains coalesced updates and recreates a missing data dir", async () => {
  await resetStateFile()
  const store = await Store.load()
  store.update((state) => {
    state.settings.telegramToken = "123456789:AAHfakefakefakefakefakefakefakefake"
    state.settings.telegramChatIDs = ["111"]
  })
  store.update((state) => {
    state.settings.telegramChatIDs = ["111", "222"]
    state.settings.telegramNotify = false
  })
  await rm(dataDir, { recursive: true, force: true })
  await store.flush()

  const raw = JSON.parse(await readFile(statePath, "utf8")) as {
    settings?: { telegramChatIDs?: unknown; telegramNotify?: unknown }
  }
  assert.deepEqual(raw.settings?.telegramChatIDs, ["111", "222"])
  assert.equal(raw.settings?.telegramNotify, false)

  const reloaded = await Store.load()
  try {
    assert.deepEqual(reloaded.settings.telegramChatIDs, ["111", "222"])
    assert.equal(reloaded.settings.telegramNotify, false)
  } finally {
    await resetStore(reloaded)
  }
})
