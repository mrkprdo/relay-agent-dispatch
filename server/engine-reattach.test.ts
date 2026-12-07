import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { mkdir, mkdtemp, rename } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { promisify } from "node:util"
import type { ProjectContext, Task } from "../shared/types"
import type { Runtime } from "./opencode"

const run = promisify(execFile)

async function git(cwd: string, ...args: string[]): Promise<void> {
  await run("git", args, { cwd })
}

async function initRepo(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true })
  await git(dir, "init", "-b", "main")
  await git(dir, "config", "user.email", "relay@example.test")
  await git(dir, "config", "user.name", "Relay Test")
  await git(dir, "commit", "--allow-empty", "-m", "base")
}

function taskWithWorktree(
  createTask: (seq: number, title: string, brief: string) => Task,
  repoRoot: string,
  seq: number,
  title: string,
): Task {
  const task = createTask(seq, title, "brief")
  task.worktree = {
    repoRoot,
    path: join(tmpdir(), `relay-wt-${task.id}`),
    workspace: join(tmpdir(), `relay-wt-${task.id}`),
    branch: `relay/${task.id}`,
    baseBranch: "main",
    status: "active",
    error: null,
    warning: null,
  }
  return task
}

function projectContext(path: string): ProjectContext {
  return {
    path,
    brief: "Test project brief.",
    scannedAt: Date.now(),
    reconSessionID: null,
    scanning: false,
    error: null,
  }
}

const dataDir = await mkdtemp(join(tmpdir(), "relay-engine-reattach-"))
process.env.RELAY_DATA_DIR = dataDir
const { Store, createTask } = await import("./store")
const { Engines } = await import("./engine")

type StoreInstance = Awaited<ReturnType<typeof Store.load>>

async function settle(store: StoreInstance): Promise<void> {
  await store.flush()
  await new Promise((resolve) => setTimeout(resolve, 350))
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

function stubEngines(store: StoreInstance): InstanceType<typeof Engines> {
  return new Engines(store, {} as unknown as Runtime)
}

test("reattach restores a pre-fix orphan with no stored identity", async () => {
  const parent = await mkdtemp(join(tmpdir(), "relay-reattach-orphan-"))
  const store = await Store.load()
  try {
    const before = join(parent, "proj")
    const after = join(parent, "proj-renamed")
    await initRepo(before)

    store.activateProject(before)
    const stale = store.record(before)
    assert.ok(stale)
    assert.equal(stale.repo, null)
    const task = taskWithWorktree(createTask, before, 1, "Keep me")
    store.update(() => {
      stale.tasks.push(task)
      stale.project = projectContext(before)
    })
    await settle(store)

    await rename(before, after)
    await store.activateProjectAt(after)
    assert.equal(store.record(after)?.tasks.length, 0)

    await stubEngines(store).reattachProject(after, before)

    assert.equal(store.record(before), null)
    const restored = store.record(after)
    assert.ok(restored)
    assert.equal(restored.tasks.length, 1)
    assert.equal(restored.tasks[0]?.id, task.id)
    assert.equal(restored.tasks[0]?.worktree?.repoRoot, restored.repo?.root)
    assert.ok(restored.repo)
    await settle(store)
  } finally {
    await resetStore(store)
  }
})

test("reattach folds jobs when the current project already has some", async () => {
  const parent = await mkdtemp(join(tmpdir(), "relay-reattach-fold-"))
  const store = await Store.load()
  try {
    const before = join(parent, "proj")
    const after = join(parent, "proj-renamed")
    await initRepo(before)

    store.activateProject(before)
    const stale = store.record(before)
    assert.ok(stale)
    const oldTask = taskWithWorktree(createTask, before, 1, "Old job")
    store.update(() => {
      stale.tasks.push(oldTask)
    })
    await settle(store)

    await rename(before, after)
    const live = await store.activateProjectAt(after)
    const newTask = taskWithWorktree(
      createTask,
      live.repo?.root ?? after,
      1,
      "New job",
    )
    store.update(() => {
      live.tasks.push(newTask)
      live.project = projectContext(after)
    })
    await settle(store)

    await stubEngines(store).reattachProject(after, before)

    assert.equal(store.record(before), null)
    const restored = store.record(after)
    assert.ok(restored)
    assert.equal(restored.tasks.length, 2)
    assert.deepEqual(
      restored.tasks.map((item) => item.id).sort(),
      [oldTask.id, newTask.id].sort(),
    )
    assert.equal(restored.tasks[0]?.worktree?.repoRoot, restored.repo?.root)
    assert.equal(restored.project?.brief, "Test project brief.")
    await settle(store)
  } finally {
    await resetStore(store)
  }
})

test("reattach refuses a source folder that still exists", async () => {
  const parent = await mkdtemp(join(tmpdir(), "relay-reattach-live-"))
  const store = await Store.load()
  try {
    const current = join(parent, "current")
    const other = join(parent, "other")
    await initRepo(current)
    await initRepo(other)

    store.activateProject(current)
    store.activateProject(other)
    const otherRecord = store.record(other)
    assert.ok(otherRecord)
    store.update(() => {
      otherRecord.tasks.push(createTask(1, "Other job", "brief"))
    })
    store.activateProject(current)
    await settle(store)

    await assert.rejects(
      stubEngines(store).reattachProject(current, other),
      /still exists/,
    )
    assert.equal(store.record(other)?.tasks.length, 1)
  } finally {
    await resetStore(store)
  }
})
