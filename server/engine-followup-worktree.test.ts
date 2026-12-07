import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { promisify } from "node:util"
import type { Subtask } from "../shared/types"
import type { Runtime, RunResult } from "./opencode"

const run = promisify(execFile)

async function git(cwd: string, ...args: string[]): Promise<string> {
  const result = await run("git", args, { cwd })
  return result.stdout
}

function result(text: string, lastText = text): RunResult {
  return {
    outcome: "succeeded",
    error: null,
    text,
    lastText,
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
  }
}

test("a follow-up can create the missing worktree when the user accepts", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "relay-engine-followup-worktree-"))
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
    state.settings.maxConcurrentJobs = 2
  })

  const runtime = {
    health: async () => ({
      ok: true,
      url: "http://127.0.0.1:1",
      version: "2.4.5",
      source: "manual",
      error: null,
    }),
    interrupt: async () => undefined,
    runPrompt: async (options: { text: string }) => {
      if (!options.text.includes("This is a follow-up on JOB")) {
        throw new Error(`Unexpected prompt: ${options.text.slice(0, 80)}`)
      }
      const task = engine.tasks[0]
      assert.ok(task?.worktree)
      await writeFile(join(task.worktree.workspace, "followup.txt"), "follow-up\n", "utf8")
      return result("SUMMARY: wrote followup.txt")
    },
  } as unknown as Runtime

  const engine = new Engine(store, runtime, projectKey(repoDir))
  const waitFor = async (predicate: () => boolean, message: string) => {
    const deadline = Date.now() + 15000
    while (!predicate()) {
      if (Date.now() > deadline) throw new Error(message)
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
  }
  try {
    const task = await engine.createQueuedTask("Follow-up job", "Write followup.txt.")
    task.status = "done"
    task.finishedAt = Date.now()
    task.worktree = null
    const subtask: Subtask = {
      id: "s1",
      title: "Write followup.txt",
      instructions: "Write followup.txt.",
      acceptance: "The file exists.",
      files: ["followup.txt"],
      dependsOn: [],
      status: "done",
      sessionID: "ses_followup_1",
      result: "SUMMARY: wrote followup.txt",
      error: null,
      cost: 0,
      tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
      startedAt: Date.now(),
      finishedAt: Date.now(),
    }
    task.subtasks = [subtask]

    await assert.rejects(
      engine.followUpTask(task.id, subtask.sessionID ?? "", "Revise it."),
      /This job has no worktree/,
    )
    const afterPlainReject = engine.findTask(task.id)
    assert.equal(afterPlainReject?.worktree, null)
    assert.equal(afterPlainReject?.followUps.length, 0)

    task.quickShot = true
    await assert.rejects(
      engine.followUpTask(task.id, subtask.sessionID ?? "", "Revise it.", {
        createWorktree: true,
      }),
      /This job has no worktree/,
    )
    const afterQuickShotReject = engine.findTask(task.id)
    assert.equal(afterQuickShotReject?.worktree, null)
    assert.equal(afterQuickShotReject?.followUps.length, 0)

    task.quickShot = false
    await engine.followUpTask(task.id, subtask.sessionID ?? "", "Revise it.", {
      createWorktree: true,
    })
    const running = engine.findTask(task.id)
    assert.ok(running?.worktree)
    assert.equal(running.worktree.branch, `relay/${task.id}`)
    await waitFor(
      () => ["done", "failed", "cancelled"].includes(task.status),
      "Follow-up did not finish",
    )
    const finished = engine.findTask(task.id)
    assert.equal(finished?.status, "done")
    assert.equal(finished?.followUps[0]?.status, "done")
    assert.equal(finished?.worktree?.status, "merged")
    assert.equal((await readFile(join(repoDir, "followup.txt"), "utf8")).trim(), "follow-up")
  } finally {
    for (const task of engine.tasks) {
      if (task.worktree) await deleteWorktree(task.worktree)
    }
    await engine.shutdown()
    await store.flush()
    await new Promise((resolve) => setTimeout(resolve, 300))
    delete process.env.RELAY_DATA_DIR
    await rm(dataDir, { recursive: true, force: true })
  }
})
