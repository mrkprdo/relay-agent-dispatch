import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { promisify } from "node:util"
import type { ModelChoice } from "../shared/types"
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

test("job effort overrides select the model variant for harness and subagents", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "relay-engine-effort-"))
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
    state.settings.verify = false
    state.settings.maxParallel = 1
    state.settings.maxSubtasks = 1
    state.settings.harnessModel = { providerID: "test", id: "harness-model" }
    state.settings.subagentModel = { providerID: "test", id: "worker-model" }
    state.settings.harnessEffort = "low"
    state.settings.subagentEffort = "medium"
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

  const models: Array<ModelChoice | null> = []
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
    createSession: async (options: { model: ModelChoice | null }) => {
      models.push(options.model)
      return { id: `ses_effort_${++session}` }
    },
    runPrompt: async (options: { sessionID: string; text: string }) => {
      if (options.text.includes("<<<PLAN_JSON>>>")) {
        const plan = {
          task: "Write effort.txt",
          context: "",
          subtasks: [
            {
              id: "s1",
              title: "Write effort.txt",
              instructions: "Write effort.txt.",
              acceptance: "The file exists.",
              files: ["effort.txt"],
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
        assert.ok(task?.worktree)
        await writeFile(join(task.worktree.workspace, "effort.txt"), "done\n", "utf8")
        return result("SUMMARY: wrote effort.txt")
      }
      throw new Error(`Unexpected prompt: ${options.text.slice(0, 80)}`)
    },
  } as unknown as Runtime

  const engine = new Engine(store, runtime, projectKey(repoDir))
  try {
    const task = await engine.createQueuedTask("Effort job", "Write effort.txt.", {
      harness: "high",
      subagent: null,
    })
    void engine.startQueue()

    const deadline = Date.now() + 15000
    while (!["done", "failed", "cancelled"].includes(task.status) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 25))
    }

    assert.equal(task.status, "done", task.error ?? undefined)
    assert.deepEqual(models[0], {
      providerID: "test",
      id: "harness-model",
      variant: "high",
    })
    assert.deepEqual(models[1], {
      providerID: "test",
      id: "worker-model",
      variant: undefined,
    })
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
