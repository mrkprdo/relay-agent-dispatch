import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { promisify } from "node:util"
import type { Runtime, RunResult } from "./opencode"

const run = promisify(execFile)

async function git(cwd: string, ...args: string[]): Promise<string> {
  return (await run("git", args, { cwd })).stdout
}

function result(text: string, cost = 0): RunResult {
  return {
    outcome: "succeeded",
    error: null,
    text,
    lastText: text,
    cost,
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

interface Harness {
  engine: InstanceType<typeof import("./engine").Engine>
  store: Awaited<ReturnType<typeof import("./store").Store.load>>
  repoDir: string
  cleanup: () => Promise<void>
}

async function setup(options: {
  landingPolicy?: "review" | "auto" | "default"
  verify?: boolean
  settings?: Partial<import("../shared/types").Settings>
  runPrompt?: (prompt: string, taskWorkspace: () => string, signal?: AbortSignal, onUsage?: (usage: { cost: number; tokens: RunResult["tokens"] }) => void) => Promise<RunResult>
}): Promise<Harness> {
  const dataDir = await mkdtemp(join(tmpdir(), "relay-engine-review-"))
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
    state.settings.verify = options.verify ?? true
    state.settings.maxParallel = 1
    state.settings.maxSubtasks = 2
    if (options.landingPolicy && options.landingPolicy !== "default") {
      state.settings.landingPolicy = options.landingPolicy
    }
    if (options.settings) Object.assign(state.settings, options.settings)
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

  let session = 0
  let engine!: InstanceType<typeof Engine>
  const runtime = {
    health: async () => ({
      ok: true,
      url: "http://127.0.0.1:1",
      version: "2.4.5",
      source: "manual",
      error: null,
    }),
    interrupt: async () => undefined,
    createSession: async () => ({ id: `ses_review_${++session}` }),
    runPrompt: async (promptOptions: {
      sessionID?: string
      text: string
      signal?: AbortSignal
      onUsage?: (usage: { cost: number; tokens: RunResult["tokens"] }) => void
    }) => {
      const { sessionID, text, signal, onUsage } = promptOptions
      const matched = engine.tasks.find((task) =>
        task.subtasks.some((subtask) => subtask.sessionID === sessionID),
      )
      const task = matched ?? engine.tasks[0]
      if (options.runPrompt) {
        return options.runPrompt(
          text,
          () => task?.worktree?.workspace ?? repoDir,
          signal,
          onUsage,
        )
      }
      if (text.includes("<<<VERIFY_JSON>>>")) {
        return result(
          '<<<VERIFY_JSON>>>\n{"status":"pass","summary":"verified","issues":[]}\n<<<END_VERIFY_JSON>>>',
        )
      }
      if (text.includes("You are subagent s1")) {
        assert.ok(task?.worktree)
        await writeFile(join(task.worktree.workspace, "artifact.txt"), "artifact\n", "utf8")
        return result("SUMMARY: wrote artifact")
      }
      throw new Error(`Unexpected prompt: ${text.slice(0, 100)}`)
    },
  } as unknown as Runtime
  engine = new Engine(store, runtime, projectKey(repoDir))

  return {
    engine,
    store,
    repoDir,
    cleanup: async () => {
      await engine.shutdown()
      await new Promise((resolve) => setTimeout(resolve, 200))
      for (const task of engine.tasks) {
        if (task.worktree) await deleteWorktree(task.worktree).catch(() => undefined)
      }
      await store.flush()
      delete process.env.RELAY_DATA_DIR
      await rm(dataDir, { recursive: true, force: true })
    },
  }
}

test("a fresh install defaults to review mode; approve merges, and revert safely removes the merge", async () => {
  const h = await setup({ landingPolicy: "default" })
  try {
    assert.equal(h.store.settings.landingPolicy, "review")
    const task = await h.engine.createTaskNow("Auto artifact", "Write artifact.txt.", {}, false, [], "auto")
    await waitFor(() => task.status === "review", `Expected review, got ${task.status}: ${task.error}`)
    assert.equal(task.mode, "auto")
    assert.equal(task.plan?.subtasks.length, 1)
    assert.equal(task.harnessSessionID, null)
    assert.equal(task.subtasks.some((item) => item.id === "preverify"), false)
    assert.equal(task.worktree?.status, "ready")
    assert.equal(existsSync(join(h.repoDir, "artifact.txt")), false)
    assert.equal((await git(h.repoDir, "rev-list", "--count", "HEAD")).trim(), "1")

    await h.engine.approveTask(task.id)
    assert.equal(task.status, "done")
    assert.equal(task.reviewState, "approved")
    assert.equal(task.worktree?.status, "merged")
    assert.ok(task.worktree?.mergedCommit)
    assert.equal(await readFile(join(h.repoDir, "artifact.txt"), "utf8"), "artifact\n")

    await h.engine.revertTask(task.id)
    assert.equal(existsSync(join(h.repoDir, "artifact.txt")), false)
    assert.ok(task.revertedCommit)
    assert.equal(task.worktree?.revertedCommit, task.revertedCommit)
    assert.equal((await git(h.repoDir, "rev-list", "--count", "HEAD")).trim(), "4")
    await assert.rejects(h.engine.revertTask(task.id), /already reverted/)
  } finally {
    await h.cleanup()
  }
})

test("review mode keeps a rejected branch, supports discard, and refuses dirty checkouts on revert", async () => {
  const h = await setup({ landingPolicy: "review", verify: false })
  try {
    const kept = await h.engine.createTaskNow("Keep branch", "Write artifact.txt.", {}, false, [], "auto")
    await waitFor(() => kept.status === "review", "First job did not reach review")
    await h.engine.rejectTask(kept.id, false)
    assert.equal(kept.status, "cancelled")
    assert.equal(kept.reviewState, "rejected")
    assert.ok(existsSync(kept.worktree?.path ?? ""))
    assert.match(kept.error ?? "", /branch was kept/)

    const discarded = await h.engine.createTaskNow("Discard branch", "Write artifact.txt.", {}, false, [], "auto")
    await waitFor(() => discarded.status === "review", "Second job did not reach review")
    await h.engine.rejectTask(discarded.id, true)
    assert.equal(discarded.status, "cancelled")
    assert.equal(existsSync(discarded.worktree?.path ?? ""), false)
    assert.equal((await git(h.repoDir, "branch", "--list", discarded.worktree?.branch ?? "missing")).trim(), "")

    const approved = await h.engine.createTaskNow("Merge then dirty", "Write artifact.txt.", {}, false, [], "auto")
    await waitFor(() => approved.status === "review", "Third job did not reach review")
    await h.engine.approveTask(approved.id)
    await writeFile(join(h.repoDir, "local.txt"), "local work\n", "utf8")
    await assert.rejects(h.engine.revertTask(approved.id), /uncommitted changes/)
    assert.equal(existsSync(join(h.repoDir, "artifact.txt")), true)
  } finally {
    await h.cleanup()
  }
})

test("auto landing policy merges directly in Auto mode", async () => {
  const h = await setup({ landingPolicy: "auto" })
  try {
    const task = await h.engine.createTaskNow("Auto merge", "Write artifact.txt.", {}, false, [], "auto")
    await waitFor(() => ["done", "failed"].includes(task.status), "Auto job did not finish")
    assert.equal(task.status, "done")
    assert.equal(task.worktree?.status, "merged")
    assert.equal(existsSync(join(h.repoDir, "artifact.txt")), true)
    assert.equal(task.subtasks.length, 1)
    assert.equal(task.verification.status, "passed")
  } finally {
    await h.cleanup()
  }
})

test("a job exceeding its cost limit fails with the budget reason", async () => {
  const h = await setup({
    landingPolicy: "auto",
    verify: false,
    settings: { maxJobCost: 0.01 },
    runPrompt: async (text, _workspace, _signal, onUsage) => {
      if (text.includes("You are subagent s1")) {
        onUsage?.({
          cost: 0.05,
          tokens: { input: 10, output: 5, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
        })
        return { ...result("", 0.05), outcome: "failed", error: "Run cancelled" }
      }
      return result("")
    },
  })
  try {
    const task = await h.engine.createTaskNow("Too expensive", "Write artifact.txt.", {}, false, [], "auto")
    await waitFor(() => ["done", "failed"].includes(task.status), "Budget job did not finish")
    assert.equal(task.status, "failed")
    assert.match(task.error ?? "", /Budget exceeded: job cost \$0\.05/)
    assert.equal(task.worktree?.status, "ready")
  } finally {
    await h.cleanup()
  }
})

test("a stalled run is stopped by the watchdog", async () => {
  const h = await setup({
    landingPolicy: "auto",
    verify: false,
    settings: { stallMinutes: 0.005 },
    runPrompt: async (_text, _workspace, signal) => {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 4000)
        signal?.addEventListener("abort", () => {
          clearTimeout(timer)
          resolve()
        })
      })
      return { ...result("", 0), outcome: "failed", error: "Run interrupted" }
    },
  })
  try {
    const task = await h.engine.createTaskNow("Stall job", "Write artifact.txt.", {}, false, [], "auto")
    await waitFor(() => ["done", "failed"].includes(task.status), "Stall job did not finish", 6000)
    assert.equal(task.status, "failed")
    assert.match(task.error ?? "", /Run stalled: no activity or pending input/)
  } finally {
    await h.cleanup()
  }
})

test("daily project budget stops the next job after the limit is crossed", async () => {
  let spend = 0
  const h = await setup({
    landingPolicy: "auto",
    verify: false,
    settings: { maxDailyCost: 0.03, maxJobCost: 1 },
    runPrompt: async (text, workspace, _signal, onUsage) => {
      if (text.includes("You are subagent s1")) {
        spend = 0.02
        onUsage?.({
          cost: spend,
          tokens: { input: 10, output: 5, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
        })
        if (spend > 0.03) {
          return { ...result("", spend), outcome: "failed", error: "Run cancelled" }
        }
        await writeFile(join(workspace(), "artifact.txt"), "artifact\n", "utf8")
        return result("SUMMARY: wrote artifact", spend)
      }
      return result("")
    },
  })
  try {
    const first = await h.engine.createTaskNow("First spend", "Write artifact.txt.", {}, false, [], "auto")
    await waitFor(() => first.status === "done", `First job did not finish: ${first.error}`)
    const second = await h.engine.createTaskNow("Second spend", "Write artifact again.", {}, false, [], "auto")
    await waitFor(() => ["done", "failed"].includes(second.status), "Second job did not finish")
    assert.equal(second.status, "failed")
    assert.match(second.error ?? "", /Daily budget exceeded/)
  } finally {
    await h.cleanup()
  }
})
