import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { existsSync, mkdtempSync } from "node:fs"
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test, { after } from "node:test"
import { promisify } from "node:util"
import type { Runtime } from "./opencode"
import type { Task, TaskWorktree } from "../shared/types"

const run = promisify(execFile)

const sweepSandbox = mkdtempSync(join(tmpdir(), "relay-engine-expiry-"))
process.env.TEMP = sweepSandbox
process.env.TMP = sweepSandbox
process.env.TMPDIR = sweepSandbox
process.env.RELAY_DATA_DIR = join(sweepSandbox, "data")

after(async () => {
  await rm(sweepSandbox, { recursive: true, force: true })
})

async function git(cwd: string, ...args: string[]): Promise<string> {
  return (await run("git", args, { cwd })).stdout
}

async function loadModules() {
  const [engineModule, gitModule, storeModule, expiryModule] = await Promise.all([
    import("./engine"),
    import("./git"),
    import("./store"),
    import("./worktree-expiry"),
  ])
  return {
    Engine: engineModule.Engine,
    Engines: engineModule.Engines,
    Store: storeModule.Store,
    DATA_DIR: storeModule.DATA_DIR,
    createTask: storeModule.createTask,
    projectKey: storeModule.projectKey,
    createWorktree: gitModule.createWorktree,
    commitWorktree: gitModule.commitWorktree,
    deleteWorktree: gitModule.deleteWorktree,
    inspectRepo: gitModule.inspectRepo,
    WORKTREE_EXPIRY_MS: expiryModule.WORKTREE_EXPIRY_MS,
  }
}

type Mods = Awaited<ReturnType<typeof loadModules>>

let modsPromise: Promise<Mods> | null = null

function loadMods(): Promise<Mods> {
  modsPromise ??= loadModules()
  return modsPromise
}

function fakeRuntime(): Runtime {
  return {
    health: async () => ({
      ok: true,
      url: "http://127.0.0.1:1",
      version: "2.4.5",
      source: "manual",
      error: null,
    }),
    interrupt: async () => undefined,
    createSession: async () => ({ id: "ses_expiry_test" }),
    runPrompt: async () => {
      throw new Error("runPrompt must not run in expiry tests")
    },
  } as unknown as Runtime
}

async function setupRepo(prefix: string) {
  const mods = await loadMods()
  await rm(mods.DATA_DIR, { recursive: true, force: true })
  const root = await mkdtemp(join(tmpdir(), prefix))
  await git(root, "init", "-b", "main")
  await git(root, "config", "user.email", "relay@example.com")
  await git(root, "config", "user.name", "Relay Test")
  await writeFile(join(root, "a.txt"), "base\n", "utf8")
  await git(root, "add", "-A")
  await git(root, "commit", "-m", "base")
  const repo = await mods.inspectRepo(root)
  assert.ok(repo)
  const store = await mods.Store.load()
  store.activateProject(root)
  store.update((state) => {
    state.settings.autoRun = false
    state.settings.landingPolicy = 'auto'
  })
  return { mods, root, repo, store, runtime: fakeRuntime() }
}

function makeTask(
  mods: Mods,
  fields: {
    id: string
    status: Task["status"]
    activityMs: number
    worktree: TaskWorktree | null
  },
): Task {
  const task = mods.createTask(1, fields.id, "brief")
  task.id = fields.id
  task.status = fields.status
  task.createdAt = fields.activityMs
  task.startedAt = fields.activityMs
  task.finishedAt = fields.activityMs
  task.worktree = fields.worktree
  task.logs = [
    {
      id: `log_${fields.id}`,
      at: fields.activityMs,
      level: "info",
      message: "activity",
    },
  ]
  return task
}

function addTask(
  store: Awaited<ReturnType<typeof setupRepo>>["store"],
  root: string,
  task: Task,
): void {
  const record = store.record(root)
  assert.ok(record)
  record.tasks.push(task)
}

test("expireStaleWorktrees removes an old worktree folder and branch and keeps commits", async () => {
  const { mods, root, repo, store, runtime } =
    await setupRepo("relay-engine-expiry-remove-")
  const engine = new mods.Engine(store, runtime, mods.projectKey(root))
  let worktree: TaskWorktree | null = null
  try {
    worktree = await mods.createWorktree(repo, "tsk_expiry_old")
    await writeFile(join(worktree.workspace, "a.txt"), "base\ntask\n", "utf8")
    assert.equal(await mods.commitWorktree(worktree, "task work"), true)
    const tip = (await git(root, "rev-parse", "relay/tsk_expiry_old")).trim()
    worktree.headCommit = null
    const baseCommit = worktree.baseCommit
    const now = Date.now()
    const task = makeTask(mods, {
      id: "tsk_expiry_old",
      status: "done",
      activityMs: now - 2 * mods.WORKTREE_EXPIRY_MS,
      worktree,
    })
    addTask(store, root, task)

    await engine.expireStaleWorktrees(now)

    assert.equal(task.worktree?.status, "expired")
    assert.equal(existsSync(worktree.path), false)
    await assert.rejects(git(root, "rev-parse", "--verify", "relay/tsk_expiry_old"))
    assert.equal(task.worktree?.headCommit, tip)
    assert.equal(task.worktree?.baseCommit, baseCommit)
    assert.ok(engine.tasks.includes(task))
    assert.ok(
      task.logs.some(
        (entry) =>
          entry.level === "info" &&
          entry.message.includes("Expired worktree relay/tsk_expiry_old"),
      ),
    )

    await engine.expireStaleWorktrees(now)
    assert.equal(task.worktree?.status, "expired")
  } finally {
    await engine.shutdown()
    if (worktree) await mods.deleteWorktree(worktree).catch(() => undefined)
    await store.flush()
    await rm(root, { recursive: true, force: true })
  }
})

test("expireStaleWorktrees keeps recent worktrees and merged worktrees", async () => {
  const { mods, root, repo, store, runtime } =
    await setupRepo("relay-engine-expiry-keep-")
  const engine = new mods.Engine(store, runtime, mods.projectKey(root))
  const worktrees: TaskWorktree[] = []
  try {
    const now = Date.now()
    const recent = await mods.createWorktree(repo, "tsk_expiry_recent")
    recent.status = "ready"
    worktrees.push(recent)
    const merged = await mods.createWorktree(repo, "tsk_expiry_merged_keep")
    worktrees.push(merged)
    merged.status = "merged"
    const recentTask = makeTask(mods, {
      id: "tsk_expiry_recent",
      status: "done",
      activityMs: now - 1000,
      worktree: recent,
    })
    const mergedTask = makeTask(mods, {
      id: "tsk_expiry_merged_keep",
      status: "done",
      activityMs: now - 2 * mods.WORKTREE_EXPIRY_MS,
      worktree: merged,
    })
    addTask(store, root, recentTask)
    addTask(store, root, mergedTask)

    await engine.expireStaleWorktrees(now)

    assert.equal(recentTask.worktree?.status, "ready")
    assert.equal(existsSync(recent.path), true)
    assert.equal(mergedTask.worktree?.status, "merged")
    assert.equal(existsSync(merged.path), true)
  } finally {
    await engine.shutdown()
    for (const worktree of worktrees) {
      await mods.deleteWorktree(worktree).catch(() => undefined)
    }
    await store.flush()
    await rm(root, { recursive: true, force: true })
  }
})

test("expireStaleWorktrees skips a task in the runs map", async () => {
  const { mods, root, repo, store, runtime } =
    await setupRepo("relay-engine-expiry-running-")
  const engine = new mods.Engine(store, runtime, mods.projectKey(root))
  let worktree: TaskWorktree | null = null
  try {
    worktree = await mods.createWorktree(repo, "tsk_expiry_running")
    worktree.status = "ready"
    const now = Date.now()
    const task = makeTask(mods, {
      id: "tsk_expiry_running",
      status: "done",
      activityMs: now - 2 * mods.WORKTREE_EXPIRY_MS,
      worktree,
    })
    addTask(store, root, task)
    const internals = engine as unknown as {
      runs: Map<string, { taskID: string; controller: AbortController }>
    }
    internals.runs.set(task.id, {
      taskID: task.id,
      controller: new AbortController(),
    })

    await engine.expireStaleWorktrees(now)

    assert.equal(task.worktree?.status, "ready")
    assert.equal(existsSync(worktree.path), true)
    assert.equal(
      task.logs.some((entry) => entry.message.includes("Expired worktree")),
      false,
    )

    internals.runs.delete(task.id)
    await engine.expireStaleWorktrees(now)

    assert.equal(task.worktree?.status, "expired")
    assert.equal(existsSync(worktree.path), false)
  } finally {
    await engine.shutdown()
    if (worktree) await mods.deleteWorktree(worktree).catch(() => undefined)
    await store.flush()
    await rm(root, { recursive: true, force: true })
  }
})

test("expireStaleWorktrees warns on error, keeps status, and continues the sweep", async () => {
  const { mods, root, repo, store, runtime } =
    await setupRepo("relay-engine-expiry-error-")
  const engine = new mods.Engine(store, runtime, mods.projectKey(root))
  let goodWorktree: TaskWorktree | null = null
  try {
    const now = Date.now()
    const badWorktree: TaskWorktree = {
      repoRoot: root,
      path: root,
      workspace: root,
      branch: "relay/tsk_expiry_bad",
      baseBranch: "main",
      status: "ready",
      error: null,
      warning: null,
      baseCommit: null,
      headCommit: null,
    }
    goodWorktree = await mods.createWorktree(repo, "tsk_expiry_good")
    const badTask = makeTask(mods, {
      id: "tsk_expiry_bad",
      status: "failed",
      activityMs: now - 2 * mods.WORKTREE_EXPIRY_MS,
      worktree: badWorktree,
    })
    const goodTask = makeTask(mods, {
      id: "tsk_expiry_good",
      status: "done",
      activityMs: now - 2 * mods.WORKTREE_EXPIRY_MS,
      worktree: goodWorktree,
    })
    addTask(store, root, badTask)
    addTask(store, root, goodTask)

    await engine.expireStaleWorktrees(now)

    assert.equal(badTask.worktree?.status, "ready")
    assert.equal(existsSync(root), true)
    assert.ok(
      badTask.logs.some(
        (entry) =>
          entry.level === "warn" &&
          entry.message.includes("Could not expire worktree relay/tsk_expiry_bad"),
      ),
    )
    assert.equal(goodTask.worktree?.status, "expired")
    assert.equal(existsSync(goodWorktree.path), false)
  } finally {
    await engine.shutdown()
    if (goodWorktree) {
      await mods.deleteWorktree(goodWorktree).catch(() => undefined)
    }
    await store.flush()
    await rm(root, { recursive: true, force: true })
  }
})

test("sweepExpiredWorktrees removes old unreferenced folders and keeps referenced and recent folders", async () => {
  const { mods, root, repo, store, runtime } =
    await setupRepo("relay-engine-expiry-orphan-")
  const engines = new mods.Engines(store, runtime)
  const engine = engines.engineFor(root)
  const now = Date.now()
  const day = mods.WORKTREE_EXPIRY_MS
  const oldDate = new Date(now - 2 * day)
  const digest = `expiryeng${process.pid}${Date.now()}`
  const base = join(tmpdir(), "relay-worktrees")
  const orphanOld = join(base, digest, "tsk_orphan_old")
  const orphanRecent = join(base, digest, "tsk_orphan_recent")
  let referencedWorktree: TaskWorktree | null = null
  let mergedWorktree: TaskWorktree | null = null
  try {
    referencedWorktree = await mods.createWorktree(repo, "tsk_expiry_referenced")
    referencedWorktree.status = "ready"
    assert.ok(
      referencedWorktree.path
        .toLowerCase()
        .startsWith(sweepSandbox.toLowerCase()),
    )
    await utimes(referencedWorktree.path, oldDate, oldDate)
    mergedWorktree = await mods.createWorktree(repo, "tsk_expiry_merged_orphan")
    mergedWorktree.status = "merged"
    await utimes(mergedWorktree.path, oldDate, oldDate)

    const referencedTask = makeTask(mods, {
      id: "tsk_expiry_referenced",
      status: "failed",
      activityMs: now - 1000,
      worktree: referencedWorktree,
    })
    const mergedTask = makeTask(mods, {
      id: "tsk_expiry_merged_orphan",
      status: "done",
      activityMs: now - 2 * day,
      worktree: mergedWorktree,
    })
    addTask(store, root, referencedTask)
    addTask(store, root, mergedTask)

    await mkdir(orphanOld, { recursive: true })
    await writeFile(join(orphanOld, "marker.txt"), "old\n", "utf8")
    await utimes(orphanOld, oldDate, oldDate)
    await mkdir(orphanRecent, { recursive: true })
    await writeFile(join(orphanRecent, "marker.txt"), "recent\n", "utf8")

    await engines.sweepExpiredWorktrees(now)

    assert.equal(existsSync(referencedWorktree.path), true)
    assert.equal(referencedTask.worktree?.status, "ready")
    assert.equal(existsSync(mergedWorktree.path), false)
    assert.equal(mergedTask.worktree?.status, "merged")
    assert.equal(existsSync(orphanOld), false)
    assert.equal(existsSync(orphanRecent), true)
    assert.ok(engine.tasks.includes(referencedTask))
  } finally {
    await engines.shutdown()
    if (referencedWorktree) {
      await mods.deleteWorktree(referencedWorktree).catch(() => undefined)
    }
    if (mergedWorktree) {
      await mods.deleteWorktree(mergedWorktree).catch(() => undefined)
    }
    await rm(join(base, digest), { recursive: true, force: true })
    await store.flush()
    await rm(root, { recursive: true, force: true })
  }
})

test("Engines.start runs one expiry sweep", async () => {
  const { mods, root, repo, store, runtime } =
    await setupRepo("relay-engine-expiry-start-")
  const engines = new mods.Engines(store, runtime)
  engines.engineFor(root)
  let worktree: TaskWorktree | null = null
  try {
    worktree = await mods.createWorktree(repo, "tsk_expiry_start")
    const now = Date.now()
    const task = makeTask(mods, {
      id: "tsk_expiry_start",
      status: "failed",
      activityMs: now - 2 * mods.WORKTREE_EXPIRY_MS,
      worktree,
    })
    addTask(store, root, task)

    await engines.start()

    assert.equal(task.worktree?.status, "expired")
    assert.equal(existsSync(worktree.path), false)
    assert.ok(
      task.logs.some(
        (entry) =>
          entry.level === "info" &&
          entry.message.includes("Expired worktree relay/tsk_expiry_start"),
      ),
    )
  } finally {
    await engines.shutdown()
    if (worktree) await mods.deleteWorktree(worktree).catch(() => undefined)
    await store.flush()
    await rm(root, { recursive: true, force: true })
  }
})

test("Engines.start schedules one 24-hour expiry timer", async () => {
  const { mods, root, store, runtime } = await setupRepo("relay-engine-expiry-timer-")
  const engines = new mods.Engines(store, runtime)
  engines.engineFor(root)
  try {
    const internals = engines as unknown as {
      expiryTimer: (NodeJS.Timeout & { _idleTimeout: number }) | null
    }

    await engines.start()
    const firstTimer = internals.expiryTimer
    assert.ok(firstTimer)
    assert.equal(firstTimer._idleTimeout, 86400000)
    assert.equal(firstTimer._idleTimeout, mods.WORKTREE_EXPIRY_MS)
    assert.equal(firstTimer.hasRef(), false)

    await engines.start()
    assert.equal(internals.expiryTimer, firstTimer)
  } finally {
    await engines.shutdown()
    await store.flush()
    await rm(root, { recursive: true, force: true })
  }
})

test("retryTask forces a new worktree for an expired worktree", async () => {
  const { mods, root, repo, store, runtime } =
    await setupRepo("relay-engine-expiry-retry-")
  const engine = new mods.Engine(store, runtime, mods.projectKey(root))
  let worktree: TaskWorktree | null = null
  try {
    worktree = await mods.createWorktree(repo, "tsk_expiry_retry")
    const now = Date.now()
    const task = makeTask(mods, {
      id: "tsk_expiry_retry",
      status: "failed",
      activityMs: now - 2 * mods.WORKTREE_EXPIRY_MS,
      worktree,
    })
    addTask(store, root, task)

    await engine.expireStaleWorktrees(now)
    assert.equal(task.worktree?.status, "expired")
    assert.equal(existsSync(worktree.path), false)

    await engine.retryTask(task.id, false, "continue")

    assert.equal(task.status, "queued")
    assert.equal(task.worktree, null)
    assert.equal(task.worktreeMode, "new")
  } finally {
    await engine.shutdown()
    if (worktree) await mods.deleteWorktree(worktree).catch(() => undefined)
    await store.flush()
    await rm(root, { recursive: true, force: true })
  }
})

test("taskWorkspace rejects an expired worktree without recreating it", async () => {
  const { mods, root, repo, store, runtime } =
    await setupRepo("relay-engine-expiry-workspace-")
  const engine = new mods.Engine(store, runtime, mods.projectKey(root))
  let worktree: TaskWorktree | null = null
  try {
    worktree = await mods.createWorktree(repo, "tsk_expiry_workspace")
    const now = Date.now()
    const task = makeTask(mods, {
      id: "tsk_expiry_workspace",
      status: "failed",
      activityMs: now - 2 * mods.WORKTREE_EXPIRY_MS,
      worktree,
    })
    worktree.status = "expired"
    addTask(store, root, task)
    await rm(worktree.path, { recursive: true, force: true })
    assert.equal(existsSync(worktree.path), false)

    const workspace = (
      engine as unknown as {
        taskWorkspace: (item: Task) => Promise<string>
      }
    ).taskWorkspace(task)
    await assert.rejects(workspace, /expired/)

    assert.equal(task.worktree?.status, "expired")
    assert.equal(existsSync(worktree.path), false)
  } finally {
    await engine.shutdown()
    if (worktree) await mods.deleteWorktree(worktree).catch(() => undefined)
    await store.flush()
    await rm(root, { recursive: true, force: true })
  }
})

test("follow-up after expiry creates a fresh worktree", async () => {
  const { mods, root, repo, store } =
    await setupRepo("relay-engine-expiry-followup-")
  store.update((state) => {
    state.settings.verify = false
  })
  let worktree: TaskWorktree | null = null
  let promptWorkspace: string | null = null
  const now = Date.now()
  const activityMs = now - 2 * mods.WORKTREE_EXPIRY_MS
  try {
    worktree = await mods.createWorktree(repo, "tsk_expiry_followup")
    const task = makeTask(mods, {
      id: "tsk_expiry_followup",
      status: "failed",
      activityMs,
      worktree,
    })
    task.plan = {
      task: task.title,
      context: "",
      subtasks: [
        {
          id: "s1",
          title: "Write expired-followup.txt",
          instructions: "Write expired-followup.txt.",
          acceptance: "The file exists.",
          files: ["expired-followup.txt"],
          dependsOn: [],
        },
      ],
      verify: null,
    }
    task.subtasks = [
      {
        id: "s1",
        title: "Write expired-followup.txt",
        instructions: "Write expired-followup.txt.",
        acceptance: "The file exists.",
        files: ["expired-followup.txt"],
        dependsOn: [],
        status: "done",
        sessionID: "ses_expired_followup",
        result: "SUMMARY: wrote expired-followup.txt",
        error: null,
        cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
        startedAt: activityMs,
        finishedAt: activityMs,
      },
    ]
    addTask(store, root, task)
    const runtime = {
      health: async () => ({
        ok: true,
        url: "http://127.0.0.1:1",
        version: "2.4.5",
        source: "manual",
        error: null,
      }),
      interrupt: async () => undefined,
      createSession: async () => ({ id: "ses_expired_followup_created" }),
      runPrompt: async (options: { text: string; sessionID: string }) => {
        assert.ok(options.text.includes("This is a follow-up on JOB"))
        assert.equal(options.sessionID, "ses_expired_followup")
        const freshWorktree = task.worktree
        assert.ok(freshWorktree)
        assert.notEqual(freshWorktree.status, "expired")
        promptWorkspace = freshWorktree.workspace
        await writeFile(
          join(freshWorktree.workspace, "expired-followup.txt"),
          "follow-up\n",
          "utf8",
        )
        return {
          outcome: "succeeded" as const,
          error: null,
          text: "SUMMARY: wrote expired-followup.txt",
          lastText: "SUMMARY: wrote expired-followup.txt",
          cost: 0,
          tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
        }
      },
    } as unknown as Runtime
    const engine = new mods.Engine(store, runtime, mods.projectKey(root))
    const waitFor = async (predicate: () => boolean, message: string) => {
      const deadline = Date.now() + 15000
      while (!predicate()) {
        if (Date.now() > deadline) throw new Error(message)
        await new Promise((resolve) => setTimeout(resolve, 25))
      }
    }
    try {
      await engine.expireStaleWorktrees(now)
      assert.equal(task.worktree?.status, "expired")
      assert.equal(existsSync(worktree.path), false)
      await assert.rejects(
        git(root, "rev-parse", "--verify", "relay/tsk_expiry_followup"),
      )

      await engine.followUpTask(
        task.id,
        "ses_expired_followup",
        "Now write expired-followup.txt.",
      )

      assert.notEqual(task.worktree?.status, "expired")
      assert.ok(
        task.logs.some(
          (entry) =>
            entry.level === "info" &&
            entry.message.includes(
              "Previous worktree relay/tsk_expiry_followup expired and was removed; created a fresh worktree relay/tsk_expiry_followup",
            ),
        ),
      )

      await waitFor(
        () => task.status === "done" && task.followUps[0]?.finishedAt !== null,
        "Expired follow-up did not finish",
      )

      assert.equal(task.status, "done")
      assert.equal(task.followUps[0]?.status, "done")
      assert.equal(task.followUps[0]?.sessionID, "ses_expired_followup")
      assert.equal(promptWorkspace, task.worktree?.workspace)
      assert.equal(
        (await readFile(join(root, "expired-followup.txt"), "utf8")).trim(),
        "follow-up",
      )
      assert.equal(task.worktree?.status, "merged")
    } finally {
      await engine.shutdown()
      if (task.worktree) {
        await mods.deleteWorktree(task.worktree).catch(() => undefined)
      }
    }
  } finally {
    if (worktree) await mods.deleteWorktree(worktree).catch(() => undefined)
    await store.flush()
    await rm(root, { recursive: true, force: true })
  }
})
