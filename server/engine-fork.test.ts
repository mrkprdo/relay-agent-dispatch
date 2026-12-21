import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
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

const tokens = () => ({ input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 })

test("forkTask starts a fresh job from a finished job's context", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "relay-engine-fork-"))
  process.env.RELAY_DATA_DIR = dataDir
  const { Store, projectKey } = await import("./store")
  const { Engine } = await import("./engine")
  const { deleteWorktree } = await import("./git")
  const { prepareAttachments, readAttachmentFile } = await import("./attachments")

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

  let healthGate: Promise<void> | null = null
  let releaseHealth = (): void => undefined
  const blockHealth = (): void => {
    healthGate = new Promise<void>((resolve) => {
      releaseHealth = () => {
        healthGate = null
        resolve()
      }
    })
  }
  const runtime = {
    health: async () => {
      if (healthGate) await healthGate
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
    const sourceAttachments = prepareAttachments([
      {
        name: "notes.txt",
        mime: "text/plain",
        data: Buffer.from("source notes").toString("base64"),
      },
    ])
    const source = await engine.createQueuedTask(
      "Source job",
      "Original brief text",
      { harness: "high", subagent: "low" },
      false,
      sourceAttachments,
    )
    const now = Date.now()
    source.attachments.push({
      id: "att_missing",
      name: "missing.bin",
      mime: "application/octet-stream",
      size: 3,
    })
    source.status = "done"
    source.startedAt = now - 10000
    source.finishedAt = now
    source.summary = "Source summary text"
    source.error = "Source error text"
    source.verification = {
      status: "failed",
      sessionID: "ses_verify",
      summary: "Verification summary text",
      error: "Verification issue text",
      cost: 0,
      tokens: tokens(),
      startedAt: now - 6000,
      finishedAt: now,
    }
    source.plan = {
      task: "Plan goal text",
      context: "Plan context text",
      subtasks: [],
      verify: null,
    }
    source.subtasks = [
      {
        id: "s1",
        title: "Subtask one",
        instructions: "Do the first thing",
        acceptance: "It works",
        files: ["server/engine.ts"],
        dependsOn: [],
        status: "done",
        sessionID: "ses_sub_1",
        result: "Subtask result text",
        error: null,
        cost: 0,
        tokens: tokens(),
        startedAt: now - 8000,
        finishedAt: now - 4000,
      },
    ]
    source.followUps = [
      {
        id: "fol_1",
        at: now - 3000,
        sessionID: "ses_sub_1",
        source: "Subagent s1 · Subtask one",
        text: "Follow-up text",
        status: "done",
        result: "Follow-up result text",
        error: null,
        cost: 0,
        tokens: tokens(),
        startedAt: now - 3000,
        finishedAt: now - 2000,
      },
    ]
    source.worktree = {
      repoRoot: dataDir,
      path: join(dataDir, "unmanaged-source-worktree"),
      workspace: join(dataDir, "unmanaged-source-worktree"),
      branch: "relay/tsk_source",
      baseBranch: "main",
      status: "ready",
      error: null,
      warning: null,
    }

    const forked = await engine.forkTask(source.id, {
      instruction: "Fork instruction text",
    })
    assert.notEqual(forked.id, source.id)
    assert.equal(forked.status, "queued")
    assert.equal(forked.quickShot, false)
    assert.equal(forked.worktree, null)
    assert.equal(forked.title, "Fork of #1: Source job")
    for (const fragment of [
      "Original brief text",
      "Source summary text",
      "Source error text",
      "Verification issue text",
      "Subtask result text",
      "Follow-up result text",
      "git diff main...relay/tsk_source",
      "Fork instruction text",
    ]) {
      assert.ok(forked.brief.includes(fragment), `brief is missing ${fragment}`)
    }
    assert.deepEqual(forked.effort, source.effort)
    assert.deepEqual(forked.forkedFrom, {
      taskID: source.id,
      seq: source.seq,
      title: source.title,
    })
    assert.equal(forked.attachments.length, 1)
    const copied = forked.attachments[0]!
    assert.equal(copied.name, "notes.txt")
    assert.notEqual(copied.id, source.attachments[0]!.id)
    assert.equal(
      (await readAttachmentFile(forked.id, copied.id))?.toString(),
      "source notes",
    )
    assert.equal(
      (await readAttachmentFile(source.id, source.attachments[0]!.id))?.toString(),
      "source notes",
    )
    assert.ok(
      forked.logs.some(
        (entry) => entry.level === "warn" && entry.message.includes("missing.bin"),
      ),
    )
    assert.equal(source.status, "done")
    assert.equal(source.title, "Source job")

    const titled = await engine.forkTask(source.id, { title: "  Custom fork title  " })
    assert.equal(titled.title, "Custom fork title")

    const bare = await engine.forkTask(source.id, { copyAttachments: false })
    assert.deepEqual(bare.attachments, [])

    await assert.rejects(engine.forkTask("tsk_missing"), /Job not found/)
    const queued = await engine.createQueuedTask("Queued source", "brief")
    await assert.rejects(
      engine.forkTask(queued.id),
      /Only finished jobs \(done or failed, not quick shots\) can be forked/,
    )
    const quick = await engine.createQueuedTask("Quick source", "brief", {}, true)
    quick.status = "done"
    quick.startedAt = Date.now()
    await assert.rejects(engine.forkTask(quick.id), /Only finished jobs/)

    blockHealth()
    const running = await engine.createTaskNow("Running quick shot", "brief", {}, true)
    assert.equal(engine.activeCount, 1)
    await assert.rejects(engine.forkTask(running.id), /This job is still running/)
    releaseHealth()
    await waitFor(() => engine.activeCount === 0, "running quick shot did not finish")

    blockHealth()
    const started = await engine.forkTask(source.id, { startNow: true })
    assert.equal(engine.activeCount, 1)
    assert.equal(started.forkedFrom?.taskID, source.id)
    releaseHealth()
    await waitFor(() => engine.activeCount === 0, "started fork did not finish")
    assert.equal(started.status, "failed")
  } finally {
    await engine.shutdown()
    releaseHealth()
    await new Promise((resolve) => setTimeout(resolve, 300))
    for (const task of engine.tasks) {
      if (!task.worktree || !existsSync(task.worktree.path)) continue
      await deleteWorktree(task.worktree).catch(() => undefined)
    }
    await store.flush()
    delete process.env.RELAY_DATA_DIR
    await rm(dataDir, { recursive: true, force: true })
  }
})
