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

test("a successful verified job merges over a dirty checkout and keeps local work", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "relay-engine-merge-"))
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
    state.settings.landingPolicy = 'auto'
    state.settings.verify = true
    state.settings.maxParallel = 1
    state.settings.maxSubtasks = 1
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
  const plan = {
    task: "Write the artifact",
    context: "",
    subtasks: [
      {
        id: "s1",
        title: "Write artifact.txt",
        instructions: "Write artifact.txt.",
        acceptance: "The file exists.",
        files: ["artifact.txt"],
        dependsOn: [],
      },
    ],
    verify: null,
  }
  const runtime = {
    health: async () => ({
      ok: true,
      url: "http://127.0.0.1:1",
      version: "2.4.5",
      source: "manual",
      error: null,
    }),
    interrupt: async () => undefined,
    createSession: async () => ({ id: `ses_engine_merge_${++session}` }),
    runPrompt: async (options: { text: string }) => {
      if (options.text.includes("<<<PLAN_JSON>>>")) {
        return result(
          `<<<PLAN_JSON>>>\n${JSON.stringify(plan)}\n<<<END_PLAN_JSON>>>`,
        )
      }
      if (options.text.includes("You are subagent s1")) {
        const task = engine.tasks[0]
        assert.ok(task?.worktree)
        await writeFile(join(task.worktree.workspace, "artifact.txt"), "merged\n", "utf8")
        return result("SUMMARY: wrote artifact.txt")
      }
      if (options.text.includes("<<<VERIFY_JSON>>>")) {
        return result(
          '<<<VERIFY_JSON>>>\n{"status":"pass","summary":"artifact exists","issues":[]}\n<<<END_VERIFY_JSON>>>',
        )
      }
      if (options.text.includes("<<<PREVERIFY_JSON>>>")) {
        return result(
          '<<<PREVERIFY_JSON>>>\n{"status":"pass","summary":"artifact checked","tests":"added artifact.test.txt","issues":[]}\n<<<END_PREVERIFY_JSON>>>',
        )
      }
      throw new Error(`Unexpected prompt: ${options.text.slice(0, 80)}`)
    },
  } as unknown as Runtime

  const engine = new Engine(store, runtime, projectKey(repoDir))
  try {
    await writeFile(join(repoDir, "local.txt"), "local work\n", "utf8")
    const task = await engine.createTaskNow("Merge job", "Write artifact.txt.")
    const deadline = Date.now() + 15000
    while (!["done", "failed", "cancelled"].includes(task.status)) {
      if (Date.now() > deadline) throw new Error("Job did not finish")
      await new Promise((resolve) => setTimeout(resolve, 25))
    }

    assert.equal(task.status, "done")
    assert.equal(task.error, null)
    assert.equal(task.subtasks.find((item) => item.id === "preverify")?.status, "done")
    assert.equal(task.verification.status, "passed")
    assert.equal(task.worktree?.error, null)
    assert.equal(task.worktree?.status, "merged")
    assert.equal(existsSync(task.worktree?.path ?? ""), false)
    assert.match(task.worktree?.baseCommit ?? "", /^[0-9a-f]{40}$/)
    assert.match(task.worktree?.headCommit ?? "", /^[0-9a-f]{40}$/)
    assert.ok((task.worktree?.diffFiles ?? 0) >= 1)
    assert.ok((task.worktree?.diffAdditions ?? 0) >= 1)
    assert.equal((await git(repoDir, "show", "HEAD:artifact.txt")).trim(), "merged")
    assert.match(
      (await git(repoDir, "log", "-1", "--format=%s")).trim(),
      /^Merge Relay #1: Merge job$/,
    )
    assert.equal((await git(repoDir, "status", "--porcelain")).trim(), "?? local.txt")
    assert.equal((await readFile(join(repoDir, "local.txt"), "utf8")).trim(), "local work")
    assert.equal((await git(repoDir, "stash", "list")).trim(), "")
    await assert.rejects(
      git(repoDir, "rev-parse", "--verify", `relay/${task.id}`),
    )
  } finally {
    await engine.shutdown()
    for (const task of engine.tasks) {
      if (task.worktree) await deleteWorktree(task.worktree)
    }
    await store.flush()
    await new Promise((resolve) => setTimeout(resolve, 300))
    delete process.env.RELAY_DATA_DIR
    await rm(dataDir, { recursive: true, force: true })
  }
})

test("a merge conflict keeps the job in review and a later approval resolves it automatically", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "relay-engine-merge-conflict-"))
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
    state.settings.landingPolicy = 'auto'
    state.settings.verify = true
    state.settings.maxParallel = 1
    state.settings.maxSubtasks = 1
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
  let resolveAttempts = 0
  const conflictSessions: string[] = []
  const plan = {
    task: "Write the artifact",
    context: "",
    subtasks: [
      {
        id: "s1",
        title: "Write artifact.txt",
        instructions: "Write artifact.txt.",
        acceptance: "The file exists.",
        files: ["artifact.txt"],
        dependsOn: [],
      },
    ],
    verify: null,
  }
  const runtime = {
    health: async () => ({
      ok: true,
      url: "http://127.0.0.1:1",
      version: "2.4.5",
      source: "manual",
      error: null,
    }),
    interrupt: async () => undefined,
    createSession: async () => ({ id: `ses_engine_merge_conflict_${++session}` }),
    runPrompt: async (options: { text: string; sessionID?: string }) => {
      if (options.text.includes("<<<PLAN_JSON>>>")) {
        return result(
          `<<<PLAN_JSON>>>\n${JSON.stringify(plan)}\n<<<END_PLAN_JSON>>>`,
        )
      }
      if (options.text.includes("Resolve all conflict markers")) {
        conflictSessions.push(options.sessionID ?? "")
        resolveAttempts += 1
        if (resolveAttempts === 1) {
          return {
            outcome: "failed",
            error: "could not resolve the conflict",
            text: "",
            lastText: "",
            cost: 0,
            tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
          } as unknown as RunResult
        }
        const task = engine.tasks[0]
        assert.ok(task?.worktree)
        await writeFile(
          join(task.worktree.workspace, "artifact.txt"),
          "resolved job + main\n",
          "utf8",
        )
        return result("SUMMARY: resolved artifact.txt")
      }
      if (options.text.includes("You are subagent s1")) {
        const task = engine.tasks[0]
        assert.ok(task?.worktree)
        await writeFile(join(task.worktree.workspace, "artifact.txt"), "job version\n", "utf8")
        await writeFile(join(repoDir, "artifact.txt"), "main version\n", "utf8")
        await git(repoDir, "add", "artifact.txt")
        await git(repoDir, "commit", "-m", "main artifact")
        return result("SUMMARY: wrote artifact.txt")
      }
      if (options.text.includes("<<<VERIFY_JSON>>>")) {
        return result(
          '<<<VERIFY_JSON>>>\n{"status":"pass","summary":"artifact exists","issues":[]}\n<<<END_VERIFY_JSON>>>',
        )
      }
      if (options.text.includes("<<<PREVERIFY_JSON>>>")) {
        return result(
          '<<<PREVERIFY_JSON>>>\n{"status":"pass","summary":"artifact checked","tests":"added artifact.test.txt","issues":[]}\n<<<END_PREVERIFY_JSON>>>',
        )
      }
      throw new Error(`Unexpected prompt: ${options.text.slice(0, 80)}`)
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
    const task = await engine.createTaskNow("Conflict job", "Write artifact.txt.")
    await waitFor(
      () => task.status === "review" || task.status === "failed",
      "Job did not finish",
    )

    assert.equal(task.status, "review")
    assert.equal(task.reviewState, "pending")
    assert.equal(task.error, null)
    assert.equal(task.verification.status, "passed")
    assert.equal(task.worktree?.status, "ready")
    assert.equal(task.worktree?.error, "Merge conflicts in artifact.txt")
    assert.equal((await git(repoDir, "show", "HEAD:artifact.txt")).trim(), "main version")
    assert.equal(
      (await git(repoDir, "show", `relay/${task.id}:artifact.txt`)).trim(),
      "job version",
    )
    assert.equal(existsSync(task.worktree?.path ?? ""), true)
    assert.equal(conflictSessions.length, 1)
    assert.equal(conflictSessions[0], task.subtasks.find((item) => item.id === "s1")?.sessionID)
    assert.ok(
      task.logs.some((entry) =>
        entry.message.includes("left unmerged because Merge conflicts in artifact.txt"),
      ),
    )
    assert.ok(
      task.logs.some((entry) =>
        entry.message.includes("Automatic conflict resolution did not finish"),
      ),
    )

    await engine.approveTask(task.id)
    assert.equal(task.status, "done")
    assert.equal(task.reviewState, "approved")
    assert.equal(task.worktree?.status, "merged")
    assert.equal(task.verification.status, "passed")
    assert.equal((await git(repoDir, "show", "HEAD:artifact.txt")).trim(), "resolved job + main")
    assert.equal(conflictSessions.length, 2)
    assert.equal(conflictSessions[1], task.subtasks.find((item) => item.id === "s1")?.sessionID)
    assert.ok(
      task.logs.some((entry) =>
        entry.message.includes("Resolved merge conflicts in artifact.txt"),
      ),
    )
    assert.ok(
      task.logs.some((entry) =>
        entry.message.includes(`Integrated main into relay/${task.id}`),
      ),
    )
  } finally {
    await engine.shutdown()
    for (const task of engine.tasks) {
      if (task.worktree) await deleteWorktree(task.worktree)
    }
    await store.flush()
    await new Promise((resolve) => setTimeout(resolve, 300))
    delete process.env.RELAY_DATA_DIR
    await rm(dataDir, { recursive: true, force: true })
  }
})

test("retry can continue previous sessions or start from scratch", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "relay-engine-retry-resume-"))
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
    state.settings.landingPolicy = 'auto'
    state.settings.verify = true
    state.settings.maxParallel = 1
    state.settings.maxSubtasks = 1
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
  let s1Attempts = 0
  const prompts: { sessionID: string; text: string }[] = []
  const plan = {
    task: "Write the artifact",
    context: "",
    subtasks: [
      {
        id: "s1",
        title: "Write artifact.txt",
        instructions: "Write artifact.txt.",
        acceptance: "The file exists.",
        files: ["artifact.txt"],
        dependsOn: [],
      },
    ],
    verify: null,
  }
  const runtime = {
    health: async () => ({
      ok: true,
      url: "http://127.0.0.1:1",
      version: "2.4.5",
      source: "manual",
      error: null,
    }),
    interrupt: async () => undefined,
    createSession: async () => ({ id: `ses_engine_retry_${++session}` }),
    runPrompt: async (options: { sessionID: string; text: string }) => {
      prompts.push({ sessionID: options.sessionID, text: options.text })
      if (options.text.includes("<<<PLAN_JSON>>>")) {
        return result(
          `<<<PLAN_JSON>>>\n${JSON.stringify(plan)}\n<<<END_PLAN_JSON>>>`,
        )
      }
      if (options.text.includes("This is a retry of subtask s1")) {
        const task = engine.tasks[0]
        assert.ok(task?.worktree)
        assert.match(options.text, /boom/)
        await writeFile(join(task.worktree.workspace, "artifact.txt"), "resumed\n", "utf8")
        return result("SUMMARY: resumed artifact.txt")
      }
      if (options.text.includes("You are subagent s1")) {
        s1Attempts += 1
        if (s1Attempts === 1) {
          return {
            outcome: "failed",
            error: "boom",
            text: "",
            lastText: "",
            cost: 0,
            tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
          } as unknown as RunResult
        }
        const task = engine.tasks[0]
        assert.ok(task?.worktree)
        await writeFile(join(task.worktree.workspace, "artifact.txt"), "fresh\n", "utf8")
        return result("SUMMARY: wrote artifact.txt fresh")
      }
      if (options.text.includes("<<<VERIFY_JSON>>>")) {
        return result(
          '<<<VERIFY_JSON>>>\n{"status":"pass","summary":"artifact exists","issues":[]}\n<<<END_VERIFY_JSON>>>',
        )
      }
      if (options.text.includes("<<<PREVERIFY_JSON>>>")) {
        return result(
          '<<<PREVERIFY_JSON>>>\n{"status":"pass","summary":"artifact checked","tests":"added artifact.test.txt","issues":[]}\n<<<END_PREVERIFY_JSON>>>',
        )
      }
      throw new Error(`Unexpected prompt: ${options.text.slice(0, 80)}`)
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
  const planPrompts = () => prompts.filter((prompt) => prompt.text.includes("<<<PLAN_JSON>>>"))
  const freshSubtaskPrompts = () =>
    prompts.filter((prompt) => prompt.text.includes("You are subagent s1"))
  try {
    const task = await engine.createTaskNow("Retry job", "Write artifact.txt.")
    await waitFor(
      () => task.status === "failed" && task.finishedAt !== null,
      "First run did not fail",
    )
    const firstSessionID = task.subtasks[0]?.sessionID
    assert.ok(firstSessionID)
    assert.equal(task.subtasks[0]?.status, "failed")

    await engine.retryTask(task.id, true, "continue", true)
    await waitFor(
      () => task.status === "done" && task.finishedAt !== null,
      "Resumed retry did not finish",
    )

    assert.equal(task.worktree?.status, "merged")
    assert.equal(task.subtasks[0]?.sessionID, firstSessionID)
    assert.equal(planPrompts().length, 1)
    assert.equal(freshSubtaskPrompts().length, 1)
    const retryPrompts = prompts.filter((prompt) =>
      prompt.text.includes("This is a retry of subtask s1"),
    )
    assert.equal(retryPrompts.length, 1)
    assert.equal(retryPrompts[0]?.sessionID, firstSessionID)
    assert.equal((await git(repoDir, "show", "HEAD:artifact.txt")).trim(), "resumed")

    await engine.retryTask(task.id, true, "new", false)
    await waitFor(
      () =>
        task.status === "done" &&
        task.finishedAt !== null &&
        task.worktree?.status === "merged",
      "Fresh retry did not finish",
    )

    assert.notEqual(task.subtasks[0]?.sessionID, firstSessionID)
    assert.equal(planPrompts().length, 2)
    assert.equal(freshSubtaskPrompts().length, 2)
    assert.equal((await git(repoDir, "show", "HEAD:artifact.txt")).trim(), "fresh")
  } finally {
    await engine.shutdown()
    for (const task of engine.tasks) {
      if (task.worktree) await deleteWorktree(task.worktree)
    }
    await store.flush()
    await new Promise((resolve) => setTimeout(resolve, 300))
    delete process.env.RELAY_DATA_DIR
    await rm(dataDir, { recursive: true, force: true })
  }
})

test("a job merges after the base branch advances with a clean file", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "relay-engine-merge-ahead-"))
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
    state.settings.landingPolicy = 'auto'
    state.settings.verify = true
    state.settings.maxParallel = 1
    state.settings.maxSubtasks = 1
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
  let baseAdvanceHead = ""
  const plan = {
    task: "Write the artifact",
    context: "",
    subtasks: [
      {
        id: "s1",
        title: "Write artifact.txt",
        instructions: "Write artifact.txt.",
        acceptance: "The file exists.",
        files: ["artifact.txt"],
        dependsOn: [],
      },
    ],
    verify: null,
  }
  const runtime = {
    health: async () => ({
      ok: true,
      url: "http://127.0.0.1:1",
      version: "2.4.5",
      source: "manual",
      error: null,
    }),
    interrupt: async () => undefined,
    createSession: async () => ({ id: `ses_engine_merge_ahead_${++session}` }),
    runPrompt: async (options: { text: string }) => {
      if (options.text.includes("<<<PLAN_JSON>>>")) {
        return result(
          `<<<PLAN_JSON>>>\n${JSON.stringify(plan)}\n<<<END_PLAN_JSON>>>`,
        )
      }
      if (options.text.includes("You are subagent s1")) {
        const task = engine.tasks[0]
        assert.ok(task?.worktree)
        await writeFile(join(task.worktree.workspace, "artifact.txt"), "job artifact\n", "utf8")
        await writeFile(join(repoDir, "base.txt"), "base advance\n", "utf8")
        await git(repoDir, "add", "base.txt")
        await git(repoDir, "commit", "-m", "advance base")
        baseAdvanceHead = (await git(repoDir, "rev-parse", "HEAD")).trim()
        return result("SUMMARY: wrote artifact.txt")
      }
      if (options.text.includes("<<<VERIFY_JSON>>>")) {
        return result(
          '<<<VERIFY_JSON>>>\n{"status":"pass","summary":"artifact exists","issues":[]}\n<<<END_VERIFY_JSON>>>',
        )
      }
      if (options.text.includes("<<<PREVERIFY_JSON>>>")) {
        return result(
          '<<<PREVERIFY_JSON>>>\n{"status":"pass","summary":"artifact checked","tests":"added artifact.test.txt","issues":[]}\n<<<END_PREVERIFY_JSON>>>',
        )
      }
      throw new Error(`Unexpected prompt: ${options.text.slice(0, 80)}`)
    },
  } as unknown as Runtime

  const engine = new Engine(store, runtime, projectKey(repoDir))
  try {
    const task = await engine.createTaskNow("Base ahead job", "Write artifact.txt.")
    const deadline = Date.now() + 15000
    while (!["done", "failed", "cancelled"].includes(task.status)) {
      if (Date.now() > deadline) throw new Error("Job did not finish")
      await new Promise((resolve) => setTimeout(resolve, 25))
    }

    assert.ok(baseAdvanceHead)
    assert.equal(task.status, "done")
    assert.equal(task.error, null)
    assert.equal(task.verification.status, "passed")
    assert.equal(task.worktree?.status, "merged")
    assert.equal(task.worktree?.baseCommit, baseAdvanceHead)
    assert.equal((await git(repoDir, "show", "HEAD:base.txt")).trim(), "base advance")
    assert.equal((await git(repoDir, "show", "HEAD:artifact.txt")).trim(), "job artifact")
    assert.ok(
      task.logs.some(
        (entry) =>
          entry.level === "info" &&
          entry.message ===
            `Integrated main into relay/${task.id}: main was 1 commit(s) ahead of relay/${task.id}`,
      ),
    )
  } finally {
    await engine.shutdown()
    for (const task of engine.tasks) {
      if (task.worktree) await deleteWorktree(task.worktree)
    }
    await store.flush()
    await new Promise((resolve) => setTimeout(resolve, 300))
    delete process.env.RELAY_DATA_DIR
    await rm(dataDir, { recursive: true, force: true })
  }
})
