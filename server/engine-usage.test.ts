import assert from "node:assert/strict"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import type { SessionUsage } from "../shared/types"
import type { RunResult } from "./opencode"

function result(text: string, usage: SessionUsage): RunResult {
  return {
    outcome: "succeeded",
    error: null,
    text,
    lastText: text,
    cost: usage.cost,
    tokens: usage.tokens,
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

test("token usage is captured live and per session without double counting", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "relay-engine-usage-"))
  const repoDir = join(dataDir, "repo")
  process.env.RELAY_DATA_DIR = dataDir
  const { Store, projectKey } = await import("./store")
  const { Engine } = await import("./engine")
  const { ensureRepo } = await import("./git")

  await mkdir(repoDir, { recursive: true })
  await writeFile(join(repoDir, "README.md"), "relay\n", "utf8")
  await ensureRepo(repoDir)

  const store = await Store.load()
  store.activateProject(repoDir)
  store.update((state) => {
    state.settings.autoRun = false
    state.settings.landingPolicy = 'auto'
    state.settings.subagentModel = { providerID: "test-provider", id: "test-model" }
  })

  let sessionCount = 0
  const runtime = {
    health: async () => ({
      ok: true,
      url: "http://127.0.0.1:1",
      version: "2.4.5",
      source: "manual",
      error: null,
    }),
    interrupt: async () => undefined,
    createSession: async () => ({ id: `ses_usage_${++sessionCount}` }),
    runPrompt: async (options: { text: string; onUsage?: (usage: SessionUsage) => void }) => {
      if (options.text.includes("quick follow-up")) {
        options.onUsage?.({
          cost: 0.25,
          tokens: { input: 10, output: 5, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
        })
        return result("Follow-up answer.", {
          cost: 0.5,
          tokens: { input: 80, output: 20, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
        })
      }
      options.onUsage?.({
        cost: 0.5,
        tokens: { input: 100, output: 40, reasoning: 10, cacheRead: 20, cacheWrite: 0 },
      })
      return result("Direct answer.", {
        cost: 1.25,
        tokens: { input: 250, output: 90, reasoning: 30, cacheRead: 60, cacheWrite: 5 },
      })
    },
  } as unknown as import("./opencode").Runtime

  const engine = new Engine(store, runtime, projectKey(repoDir))
  try {
    const task = await engine.createTaskNow("Usage check", "How much did that cost?", {}, true)
    await waitFor(() => task.status === "done", "Quick shot did not finish")

    const subtask = task.subtasks[0]!
    assert.equal(task.cost, 1.25)
    assert.deepEqual(task.tokens, {
      input: 250,
      output: 90,
      reasoning: 30,
      cacheRead: 60,
      cacheWrite: 5,
    })
    assert.equal(subtask.cost, 1.25)
    assert.deepEqual(subtask.tokens, task.tokens)
    assert.deepEqual(subtask.model, { providerID: "test-provider", id: "test-model" })

    await engine.followUpTask(task.id, subtask.sessionID!, "And again?", { quickShot: true })
    await waitFor(() => task.followUps[0]?.status === "done", "Quick follow-up did not finish")

    const followUp = task.followUps[0]!
    assert.deepEqual(followUp.model, { providerID: "test-provider", id: "test-model" })
    assert.equal(followUp.cost, 0.5)
    assert.deepEqual(followUp.tokens, {
      input: 80,
      output: 20,
      reasoning: 0,
      cacheRead: 0,
      cacheWrite: 0,
    })
    assert.equal(subtask.cost, 1.75)
    assert.equal(subtask.tokens.input, 330)
    assert.equal(task.cost, 1.75)
    assert.equal(task.tokens.input, 330)
    assert.equal(task.tokens.output, 110)
  } finally {
    await engine.shutdown()
    await store.flush()
    await new Promise((resolve) => setTimeout(resolve, 300))
    delete process.env.RELAY_DATA_DIR
    await rm(dataDir, { recursive: true, force: true })
  }
})
