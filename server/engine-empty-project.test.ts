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

test("a normal job bootstraps an empty project folder while quick shots get a worktree and missing git stays distinct", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "relay-engine-empty-project-"))
  const emptyProject = join(dataDir, "empty-project")
  const quickProject = join(dataDir, "quick-project")
  const noGitProject = join(dataDir, "nogit-project")
  const emptyBin = join(dataDir, "empty-bin")
  process.env.RELAY_DATA_DIR = dataDir
  const { Store, projectKey } = await import("./store")
  const { Engine } = await import("./engine")
  const { deleteWorktree } = await import("./git")

  await mkdir(emptyProject, { recursive: true })
  await mkdir(quickProject, { recursive: true })
  await mkdir(noGitProject, { recursive: true })
  await mkdir(emptyBin, { recursive: true })
  await writeFile(join(emptyProject, "hello.txt"), "hello\n", "utf8")
  await writeFile(join(quickProject, "README.md"), "relay\n", "utf8")

  const store = await Store.load()
  for (const path of [emptyProject, quickProject, noGitProject]) {
    store.activateProject(path)
  }
  store.update((state) => {
    state.settings.autoRun = false
    state.settings.verify = false
    state.settings.maxConcurrentJobs = 2
  })

  let online = false
  let sessionCount = 0
  const runtime = {
    health: async () =>
      online
        ? {
            ok: true,
            url: "http://127.0.0.1:1",
            version: "2.4.5",
            source: "manual",
            error: null,
          }
        : {
            ok: false,
            url: "http://127.0.0.1:1",
            version: "2.4.5",
            source: "manual",
            error: "OpenCode service is not reachable: offline (test)",
          },
    interrupt: async () => undefined,
    createSession: async () => ({ id: `ses_empty_${++sessionCount}` }),
    runPrompt: async () => result("Quick answer."),
  } as unknown as Runtime

  const emptyEngine = new Engine(store, runtime, projectKey(emptyProject))
  const quickEngine = new Engine(store, runtime, projectKey(quickProject))
  const noGitEngine = new Engine(store, runtime, projectKey(noGitProject))
  const savedPath = process.env.PATH
  try {
    const first = await emptyEngine.createTaskNow(
      "First empty-project job",
      "Do the work.",
    )
    await waitFor(() => first.status === "failed", "First empty-project job did not fail offline")
    assert.match(first.error ?? "", /not reachable/)
    assert.equal(existsSync(join(emptyProject, ".git")), true)
    assert.equal(
      (await git(emptyProject, "rev-list", "--count", "HEAD")).trim(),
      "1",
    )
    assert.equal(
      (await git(emptyProject, "show", "HEAD:hello.txt")).trim(),
      "hello",
    )
    assert.ok(first.worktree)
    assert.equal(
      await readFile(join(first.worktree.workspace, "hello.txt"), "utf8"),
      "hello\n",
    )
    const firstLog = first.logs.map((entry) => entry.message).join("\n")
    assert.match(firstLog, /Initialized a git repository in .* with an initial commit/)

    const second = await emptyEngine.createTaskNow(
      "Second empty-project job",
      "Do more work.",
    )
    await waitFor(() => second.status === "failed", "Second empty-project job did not fail offline")
    assert.equal(
      (await git(emptyProject, "rev-list", "--count", "HEAD")).trim(),
      "1",
    )
    const secondLog = second.logs.map((entry) => entry.message).join("\n")
    assert.doesNotMatch(secondLog, /Initialized a git repository/)

    process.env.PATH = emptyBin
    try {
      await assert.rejects(
        noGitEngine.createTaskNow("No git job", "Do the work."),
        /Git is not installed or not on PATH/,
      )
    } finally {
      if (savedPath === undefined) delete process.env.PATH
      else process.env.PATH = savedPath
    }
    assert.equal(noGitEngine.tasks.length, 0)
    assert.equal(existsSync(join(noGitProject, ".git")), false)

    online = true
    const quick = await quickEngine.createTaskNow(
      "Quick question",
      "Why?",
      {},
      true,
    )
    await waitFor(() => quick.status === "done", "Quick shot did not finish")
    assert.ok(quick.worktree)
    assert.equal(existsSync(join(quickProject, ".git")), true)
  } finally {
    if (savedPath === undefined) delete process.env.PATH
    else process.env.PATH = savedPath
    await emptyEngine.shutdown()
    await quickEngine.shutdown()
    await noGitEngine.shutdown()
    await new Promise((resolve) => setTimeout(resolve, 300))
    for (const task of emptyEngine.tasks) {
      if (task.worktree) await deleteWorktree(task.worktree).catch(() => undefined)
    }
    await store.flush()
    delete process.env.RELAY_DATA_DIR
    await rm(dataDir, { recursive: true, force: true })
  }
})
