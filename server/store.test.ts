import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

test("removing a project clears its history and active selection", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "relay-store-"))
  process.env.RELAY_DATA_DIR = dataDir
  const { createTask, newID, Store } = await import("./store")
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

  await new Promise((done) => setTimeout(done, 300))
  await store.flush()
  await rm(dataDir, { recursive: true, force: true })
})
