import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { promisify } from "node:util"
import type { ProjectContext, Task } from "../shared/types"

const run = promisify(execFile)

async function git(cwd: string, ...args: string[]): Promise<void> {
  await run("git", args, { cwd })
}

async function initRepo(dir: string, content: string): Promise<void> {
  await mkdir(dir, { recursive: true })
  await git(dir, "init", "-b", "main")
  await git(dir, "config", "user.email", "relay@example.test")
  await git(dir, "config", "user.name", "Relay Test")
  await writeFile(join(dir, "file.txt"), content, "utf8")
  await git(dir, "add", "-A")
  await git(dir, "commit", "-m", "base")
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

const dataDir = await mkdtemp(join(tmpdir(), "relay-store-rename-"))
process.env.RELAY_DATA_DIR = dataDir
const { Store, createTask, projectKey, sameRepoIdentity } = await import("./store")
const { repoIdentity } = await import("./git")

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

test("rename-then-open preserves tasks and updates record path and worktree roots", async () => {
  const parent = await mkdtemp(join(tmpdir(), "relay-rename-open-"))
  const store = await Store.load()
  try {
    const before = join(parent, "proj")
    const after = join(parent, "proj-renamed")
    await initRepo(before, "v1\n")

    const opened = await store.activateProjectAt(before)
    assert.ok(opened.repo?.rootCommit)
    const oldRoot = opened.repo?.root as string
    const record = store.record(before)
    assert.ok(record)
    const task = taskWithWorktree(createTask, oldRoot, 1, "Keep me")
    store.update(() => {
      record.tasks.push(task)
      record.project = projectContext(before)
    })
    await settle(store)

    await rename(before, after)
    const freshIdentity = await repoIdentity(after)
    assert.ok(freshIdentity)
    assert.equal(freshIdentity.rootCommit, opened.repo?.rootCommit)

    const found = store.findRecordByIdentity(freshIdentity)
    assert.ok(found)
    assert.equal(found.record.path, before)

    const reopened = await store.activateProjectAt(after)
    assert.equal(reopened.tasks.length, 1)
    assert.equal(reopened.tasks[0]?.id, task.id)
    assert.equal(reopened.path, after)
    assert.equal(reopened.tasks[0]?.worktree?.repoRoot, freshIdentity.root)
    assert.equal(reopened.project?.path, after)
    assert.equal(store.record(before), null)
    assert.equal(store.settings.projectPath, after)
    const summary = store.toPublic().projects.find((item) => item.path === after)
    assert.ok(summary)
    assert.equal(summary.exists, true)
    assert.equal(summary.taskCount, 1)
  } finally {
    await resetStore(store)
    await rm(parent, { recursive: true, force: true })
  }
})

test("reopening the same path preserves every task without duplicating records", async () => {
  const parent = await mkdtemp(join(tmpdir(), "relay-rename-noop-"))
  const store = await Store.load()
  try {
    const repo = join(parent, "proj")
    await initRepo(repo, "same\n")
    await store.activateProjectAt(repo)
    const record = store.record(repo)
    assert.ok(record)
    const task = taskWithWorktree(createTask, record.repo?.root ?? repo, 1, "Steady")
    store.update(() => {
      record.tasks.push(task)
      record.project = projectContext(repo)
    })
    await settle(store)
    const keysBefore = Object.keys(store.state.projects).sort()

    const again = await store.activateProjectAt(repo)
    assert.deepEqual(
      again.tasks.map((item) => item.id),
      [task.id],
    )
    assert.equal(again.path, repo)
    assert.deepEqual(Object.keys(store.state.projects).sort(), keysBefore)
    assert.ok(again.repo?.rootCommit)
  } finally {
    await resetStore(store)
    await rm(parent, { recursive: true, force: true })
  }
})

test("distinct repos never merge", async () => {
  const parent = await mkdtemp(join(tmpdir(), "relay-rename-distinct-"))
  const store = await Store.load()
  try {
    const repoA = join(parent, "alpha")
    const repoB = join(parent, "beta")
    await initRepo(repoA, "alpha\n")
    await initRepo(repoB, "beta is different\n")

    await store.activateProjectAt(repoA)
    const recordA = store.record(repoA)
    assert.ok(recordA)
    const taskA = taskWithWorktree(createTask, recordA.repo?.root ?? repoA, 1, "Alpha job")
    await store.activateProjectAt(repoB)
    const recordB = store.record(repoB)
    assert.ok(recordB)
    const taskB = taskWithWorktree(createTask, recordB.repo?.root ?? repoB, 1, "Beta job")
    store.update(() => {
      recordA.tasks.push(taskA)
      recordB.tasks.push(taskB)
    })
    await settle(store)

    const identityA = await repoIdentity(repoA)
    const identityB = await repoIdentity(repoB)
    assert.ok(identityA?.rootCommit)
    assert.ok(identityB?.rootCommit)
    assert.equal(sameRepoIdentity(identityA, identityB), false)

    const keyA = projectKey(repoA)
    const kept = store.moveRecordToPath(keyA, repoB)
    assert.ok(kept)
    assert.equal(kept.path, repoB)
    assert.deepEqual(
      kept.tasks.map((item) => item.id),
      [taskB.id],
    )
    const untouched = store.record(repoA)
    assert.ok(untouched)
    assert.deepEqual(
      untouched.tasks.map((item) => item.id),
      [taskA.id],
    )

    const reopened = await store.activateProjectAt(repoB)
    assert.deepEqual(
      reopened.tasks.map((item) => item.id),
      [taskB.id],
    )
  } finally {
    await resetStore(store)
    await rm(parent, { recursive: true, force: true })
  }
})

test("boot repair reattaches a stale record to the live path", async () => {
  const parent = await mkdtemp(join(tmpdir(), "relay-rename-boot-"))
  const store = await Store.load()
  try {
    const orig = join(parent, "orig")
    const moved = join(parent, "moved")
    await initRepo(orig, "boot\n")
    await store.activateProjectAt(orig)
    const record = store.record(orig)
    assert.ok(record)
    const task = taskWithWorktree(createTask, record.repo?.root ?? orig, 1, "Boot job")
    store.update(() => {
      record.tasks.push(task)
      record.project = projectContext(orig)
    })
    await settle(store)

    await rename(orig, moved)
    store.update((state) => {
      state.settings.projectPath = moved
    })
    await settle(store)

    const rebooted = await Store.load()
    try {
      const live = rebooted.record(moved)
      assert.ok(live)
      assert.deepEqual(
        live.tasks.map((item) => item.id),
        [task.id],
      )
      assert.equal(live.path, moved)
      assert.equal(live.project?.path, moved)
      assert.equal(rebooted.record(orig), null)
      const fresh = await repoIdentity(moved)
      assert.ok(fresh)
      assert.equal(live.tasks[0]?.worktree?.repoRoot, fresh.root)
      assert.equal(live.repo?.rootCommit, fresh.rootCommit)
    } finally {
      await resetStore(rebooted)
    }
  } finally {
    await rm(parent, { recursive: true, force: true })
  }
})

test("boot folds a stale task record into an empty active record", async () => {
  const parent = await mkdtemp(join(tmpdir(), "relay-rename-fold-"))
  const store = await Store.load()
  try {
    const orig = join(parent, "orig")
    const moved = join(parent, "moved")
    await initRepo(orig, "fold\n")
    await store.activateProjectAt(orig)
    const record = store.record(orig)
    assert.ok(record)
    const task = taskWithWorktree(createTask, record.repo?.root ?? orig, 1, "Fold job")
    store.update(() => {
      record.tasks.push(task)
      record.project = projectContext(orig)
    })
    await settle(store)

    await rename(orig, moved)
    store.activateProject(moved)
    await settle(store)
    assert.equal(store.record(moved)?.tasks.length, 0)

    const rebooted = await Store.load()
    try {
      const live = rebooted.record(moved)
      assert.ok(live)
      assert.deepEqual(
        live.tasks.map((item) => item.id),
        [task.id],
      )
      assert.equal(rebooted.record(orig), null)
    } finally {
      await resetStore(rebooted)
    }
  } finally {
    await rm(parent, { recursive: true, force: true })
  }
})
