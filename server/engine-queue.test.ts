import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { promisify } from "node:util"
import type { Task } from "../shared/types"
import type { Runtime, RunResult } from "./opencode"

const run = promisify(execFile)

async function git(cwd: string, ...args: string[]): Promise<void> {
  await run("git", args, { cwd })
}

function result(text: string): RunResult {
  return {
    outcome: "succeeded",
    error: null,
    text,
    lastText: text,
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
  }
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

function active(task: Task): boolean {
  return ["planning", "running", "reviewing"].includes(task.status)
}

test("queued jobs wait for every run while a queued job can be bumped", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "relay-engine-queue-"))
  const repoDir = join(dataDir, "repo")
  process.env.RELAY_DATA_DIR = dataDir
  const { Store, projectKey } = await import("./store")
  const { Engine } = await import("./engine")
  const { deleteWorktree } = await import("./git")

  await mkdir(repoDir, { recursive: true })
  await git(repoDir, "init", "-b", "main")
  await git(repoDir, "config", "user.email", "relay@example.com")
  await git(repoDir, "config", "user.name", "Relay Test")
  await writeFile(join(repoDir, "README.md"), "relay\n", "utf8")
  await git(repoDir, "add", "-A")
  await git(repoDir, "commit", "-m", "base")

  const store = await Store.load()
  store.activateProject(repoDir)
  store.update((state) => {
    state.settings.autoRun = false
    state.settings.verify = false
    state.settings.maxParallel = 1
    state.settings.maxSubtasks = 1
    state.settings.maxConcurrentJobs = 3
  })
  const record = store.record(repoDir)
  assert.ok(record)
  store.update(() => {
    record.project = {
      path: repoDir,
      brief: "Tiny test repository.",
      scannedAt: Date.now(),
      reconSessionID: null,
      scanning: false,
      error: null,
    }
  })

  const gates = new Map<string, Promise<void>>()
  const releases = new Map<string, () => void>()
  function gate(title: string): void {
    let release = (): void => undefined
    gates.set(
      title,
      new Promise<void>((resolve) => {
        release = resolve
      }),
    )
    releases.set(title, release)
  }
  gate("Manual before")
  gate("Job A")
  gate("Job B")

  const markers: Record<string, string> = {
    "Manual before": "before",
    "Job A": "a",
    "Job B": "b",
    "Job C": "c",
  }
  const startOrder: string[] = []
  const maxActive: number[] = []
  let session = 0
  const runtime = {
    health: async () => ({
      ok: true,
      url: "http://127.0.0.1:1",
      version: "2.4.5",
      source: "manual",
      error: null,
    }),
    interrupt: async () => undefined,
    createSession: async () => ({ id: `ses_queue_${++session}` }),
    runPrompt: async (options: { sessionID: string; text: string }) => {
      if (options.text.includes("<<<PLAN_JSON>>>")) {
        const task = engine.tasks.find((item) => options.text.includes(item.title))
        assert.ok(task)
        const marker = markers[task.title]
        assert.ok(marker)
        const plan = {
          task: `Write ${marker}.txt`,
          context: "",
          subtasks: [
            {
              id: "s1",
              title: `Write ${marker}.txt`,
              instructions: `Write ${marker}.txt.`,
              acceptance: "The file exists.",
              files: [`${marker}.txt`],
              dependsOn: [],
            },
          ],
          verify: null,
        }
        return result(`<<<PLAN_JSON>>>\n${JSON.stringify(plan)}\n<<<END_PLAN_JSON>>>`)
      }

      if (options.text.includes("You are subagent s1")) {
        const task = engine.tasks.find((item) =>
          item.subtasks.some((subtask) => subtask.sessionID === options.sessionID),
        )
        assert.ok(task)
        startOrder.push(task.title)
        maxActive.push(engine.tasks.filter(active).length)
        const waiting = gates.get(task.title)
        if (waiting) await waiting
        const marker = markers[task.title]
        assert.ok(marker)
        assert.ok(task.worktree)
        await writeFile(
          join(task.worktree.workspace, `${marker}.txt`),
          `${marker}\n`,
          "utf8",
        )
        return result(`SUMMARY: wrote ${marker}.txt`)
      }

      throw new Error(`Unexpected prompt: ${options.text.slice(0, 80)}`)
    },
  } as unknown as Runtime

  const engine = new Engine(store, runtime, projectKey(repoDir))
  try {
    const before = await engine.createTaskNow("Manual before", "Write before.txt.")
    await waitFor(
      () => before.subtasks.some((subtask) => subtask.status === "running"),
      "Manual before did not start",
    )

    const a = await engine.createQueuedTask("Job A", "Write a.txt.")
    const b = await engine.createQueuedTask("Job B", "Write b.txt.")
    const c = await engine.createQueuedTask("Job C", "Write c.txt.")
    void engine.startQueue()

    await new Promise((resolve) => setTimeout(resolve, 300))
    assert.equal(a.status, "queued")
    assert.equal(b.status, "queued")
    assert.equal(c.status, "queued")

    releases.get("Manual before")?.()
    await waitFor(
      () => a.subtasks.some((subtask) => subtask.status === "running"),
      "Job A did not start after the manual job finished",
    )

    await engine.queueTaskNow(b.id)
    await waitFor(
      () => b.subtasks.some((subtask) => subtask.status === "running"),
      "Bumped job did not start",
    )
    assert.equal(engine.activeCount, 2)
    assert.ok(a.subtasks.some((subtask) => subtask.status === "running"))

    releases.get("Job A")?.()
    await waitFor(() => a.status === "done", "Job A did not finish")
    assert.equal(c.status, "queued")
    assert.ok(active(b))

    releases.get("Job B")?.()
    await waitFor(
      () => b.status === "done" && c.status === "done",
      "Job C did not start after every job finished",
    )

    assert.deepEqual(startOrder, ["Manual before", "Job A", "Job B", "Job C"])
    assert.equal(Math.max(...maxActive), 2)
  } finally {
    for (const release of releases.values()) release()
    await waitFor(
      () => engine.tasks.every((task) => !active(task)),
      "Jobs did not settle before cleanup",
      5000,
    ).catch(() => undefined)
    await engine.shutdown()
    await new Promise((resolve) => setTimeout(resolve, 300))
    for (const task of engine.tasks) {
      if (task.worktree) await deleteWorktree(task.worktree)
    }
    await store.flush()
    delete process.env.RELAY_DATA_DIR
    await rm(dataDir, { recursive: true, force: true })
  }
})
