import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { promisify } from "node:util"
import type { Runtime } from "./opencode"

const run = promisify(execFile)

async function git(cwd: string, ...args: string[]): Promise<void> {
  await run("git", args, { cwd })
}

async function waitForWorktree(task: { worktree: unknown }): Promise<void> {
  const deadline = Date.now() + 5000
  while (!task.worktree && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  assert.ok(task.worktree)
}

async function waitFor(
  predicate: () => boolean,
  message: string,
  timeout = 15000,
): Promise<void> {
  const deadline = Date.now() + timeout
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(message)
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

test("jobs and retries can start now or join the queue", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "relay-engine-"))
  process.env.RELAY_DATA_DIR = dataDir
  const { Store, projectKey } = await import("./store")
  const { Engine } = await import("./engine")
  const { deleteWorktree } = await import("./git")

  let releaseHealth = (): void => undefined
  const healthGate = new Promise<void>((resolve) => {
    releaseHealth = resolve
  })

  await git(dataDir, "init", "-b", "main")
  await git(dataDir, "config", "user.email", "relay@example.com")
  await git(dataDir, "config", "user.name", "Relay Test")
  await writeFile(join(dataDir, "README.md"), "relay\n", "utf8")
  await git(dataDir, "add", "-A")
  await git(dataDir, "commit", "-m", "base")

  const store = await Store.load()
  store.activateProject(dataDir)
  store.update((state) => {
    state.settings.autoRun = false
    state.settings.landingPolicy = 'auto'
    state.settings.maxConcurrentJobs = 2
  })

  const runtime = {
    health: async () => {
      await healthGate
      return {
        ok: false,
        url: null,
        version: null,
        source: null,
        error: "offline",
        checkedAt: Date.now(),
      }
    },
    interrupt: async () => undefined,
  } as unknown as Runtime

  const engine = new Engine(store, runtime, projectKey(dataDir))

  try {
    const queued = await engine.createQueuedTask("Queued job", "brief")
    assert.equal(queued.status, "queued")
    assert.equal(engine.activeCount, 0)

    queued.status = "done"
    queued.finishedAt = Date.now()
    await engine.retryTask(queued.id, false)
    assert.equal(queued.status, "queued")
    assert.equal(engine.activeCount, 0)

    queued.plan = {
      task: "Queued job",
      context: "",
      subtasks: [
        {
          id: "s1",
          title: "Old work",
          instructions: "Old work.",
          acceptance: "Old work done.",
          files: [],
          dependsOn: [],
        },
      ],
      verify: null,
    }
    queued.subtasks = [
      {
        id: "s1",
        title: "Old work",
        instructions: "Old work.",
        acceptance: "Old work done.",
        files: [],
        dependsOn: [],
        agentId: null,
        status: "done",
        sessionID: "ses_old_work",
        result: "SUMMARY: old work",
        error: null,
        cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
        startedAt: Date.now(),
        finishedAt: Date.now(),
      },
    ]
    await engine.retryTask(queued.id, false, "new", true)
    assert.equal(queued.status, "queued")
    assert.equal(queued.plan, null)
    assert.equal(queued.subtasks.length, 0)
    assert.equal(queued.continueSessions, false)
    assert.equal(queued.worktreeMode, "new")
    assert.ok(
      queued.logs.some((entry) =>
        entry.message.includes("fresh plan and new sessions"),
      ),
    )

    await engine.retryTask(queued.id, true)
    assert.equal(engine.activeCount, 1)
    await waitForWorktree(queued)

    const immediate = await engine.createTaskNow("Immediate job", "brief")
    assert.equal(engine.activeCount, 2)
    await waitForWorktree(immediate)

    await assert.rejects(
      engine.createTaskNow("Blocked job", "brief"),
      /All job slots are busy/,
    )
    assert.equal(engine.tasks.length, 2)
  } finally {
    await engine.shutdown()
    releaseHealth()
    await waitFor(
      () => engine.activeCount === 0,
      "Jobs did not settle after the health gate was released",
    ).catch(() => undefined)
    for (const task of engine.tasks) {
      if (!task.worktree) continue
      assert.equal(task.worktree.status, "ready")
      assert.equal(task.worktree.error, null)
      await deleteWorktree(task.worktree)
    }
    await store.flush()
    delete process.env.RELAY_DATA_DIR
    await rm(dataDir, { recursive: true, force: true })
  }
})
