import assert from "node:assert/strict"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test, { mock } from "node:test"
import type { ModelChoice } from "../shared/types"
import type { Runtime, RunResult } from "./opencode"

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

interface SessionRecord {
  title: string
  directory: string
  model: ModelChoice | null
  agent: string
  readOnly?: boolean
  autoApprove?: boolean
  allowQuestions?: boolean
}

type TitleBehavior = "success" | "failed" | "throw" | "hang"

async function makeHarness(behavior: TitleBehavior) {
  const dataDir = await mkdtemp(join(tmpdir(), "relay-engine-title-"))
  const repoDir = join(dataDir, "repo")
  process.env.RELAY_DATA_DIR = dataDir
  const { Store, projectKey } = await import("./store")
  const { Engine } = await import("./engine")

  await mkdir(repoDir, { recursive: true })
  await writeFile(join(repoDir, "README.md"), "relay\n", "utf8")

  const store = await Store.load()
  store.activateProject(repoDir)
  const smallModel: ModelChoice = { providerID: "test-provider", id: "small-model" }
  store.update((state) => {
    state.settings.autoRun = false
    state.settings.landingPolicy = 'auto'
    state.settings.subagentModel = smallModel
  })

  const sessions: SessionRecord[] = []
  const prompts: Array<{ sessionID: string; text: string; signal?: AbortSignal }> = []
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
    createSession: async (options: SessionRecord) => {
      sessions.push(options)
      if (behavior === "hang") return new Promise<never>(() => undefined)
      return { id: `ses_title_${++sessionCount}` }
    },
    runPrompt: async (options: { sessionID: string; text: string; signal?: AbortSignal }) => {
      prompts.push(options)
      if (behavior === "throw") throw new Error("model exploded")
      if (behavior === "failed") {
        return { ...result("Ignored title"), outcome: "failed" as const, error: "model exploded" }
      }
      return result('"Fix the login redirect"\nSecond line ignored')
    },
  } as unknown as Runtime

  const engine = new Engine(store, runtime, projectKey(repoDir))
  const cleanup = async (): Promise<void> => {
    await engine.shutdown()
    await store.flush()
    await new Promise((resolve) => setTimeout(resolve, 300))
    delete process.env.RELAY_DATA_DIR
    await rm(dataDir, { recursive: true, force: true })
  }
  return { engine, sessions, prompts, repoDir, smallModel, cleanup }
}

test("generateTitle parses the model title from a small read-only session", async () => {
  const harness = await makeHarness("success")
  try {
    const title = await harness.engine.generateTitle(
      "Fix the login redirect bug\nAdd a regression test.",
    )
    assert.equal(title, "Fix the login redirect")
    assert.equal(harness.sessions.length, 1)
    const session = harness.sessions[0]
    assert.ok(session)
    assert.equal(session.title, "Job title")
    assert.equal(session.directory, harness.repoDir)
    assert.deepEqual(session.model, harness.smallModel)
    assert.equal(session.agent, "")
    assert.equal(session.readOnly, true)
    assert.equal(session.autoApprove, false)
    assert.equal(session.allowQuestions, false)
    assert.equal(harness.prompts.length, 1)
    assert.equal(harness.prompts[0]?.sessionID, "ses_title_1")
    assert.ok(harness.prompts[0]?.signal instanceof AbortSignal)
    assert.match(harness.prompts[0]?.text ?? "", /one title line/)
    assert.match(harness.prompts[0]?.text ?? "", /120 characters/)
    assert.match(harness.prompts[0]?.text ?? "", /4000 characters/)
    assert.match(harness.prompts[0]?.text ?? "", /Fix the login redirect bug/)
  } finally {
    await harness.cleanup()
  }
})

test("fillTitle replaces the provisional title once the model answers", async () => {
  const harness = await makeHarness("success")
  try {
    const task = await harness.engine.createQueuedTask(
      "Fix the login",
      "Fix the login redirect bug\nAdd a regression test.",
    )
    await harness.engine.fillTitle(task, task.brief)
    assert.equal(task.title, "Fix the login redirect")
  } finally {
    await harness.cleanup()
  }
})

test("fillTitle keeps a title the user changed while generation ran", async () => {
  const harness = await makeHarness("success")
  try {
    const task = await harness.engine.createQueuedTask(
      "Fix the login",
      "Fix the login redirect bug\nAdd a regression test.",
    )
    const pending = harness.engine.fillTitle(task, task.brief)
    task.title = "User edit"
    await pending
    assert.equal(task.title, "User edit")
  } finally {
    await harness.cleanup()
  }
})

test("generateTitle falls back to the brief first line when the model run fails", async () => {
  const harness = await makeHarness("failed")
  try {
    const title = await harness.engine.generateTitle(
      "\n\n  Fix the login redirect bug  \nSecond paragraph",
    )
    assert.equal(title, "Fix the login redirect bug")
    assert.equal(harness.sessions[0]?.readOnly, true)
  } finally {
    await harness.cleanup()
  }
})

test("generateTitle falls back to the brief first line when the model run throws", async () => {
  const harness = await makeHarness("throw")
  try {
    const title = await harness.engine.generateTitle(
      "\n\n  Fix the login redirect bug  \nSecond paragraph",
    )
    assert.equal(title, "Fix the login redirect bug")
    assert.equal(harness.sessions[0]?.readOnly, true)
  } finally {
    await harness.cleanup()
  }
})

test("generateTitle falls back to the brief first line when session creation times out", async () => {
  const harness = await makeHarness("hang")
  try {
    mock.timers.enable({ apis: ["setTimeout"] })
    const titlePromise = harness.engine.generateTitle(
      "Fix the login redirect bug\nAdd a regression test.",
    )
    mock.timers.tick(30000)
    assert.equal(await titlePromise, "Fix the login redirect bug")
    assert.equal(harness.sessions.length, 1)
    assert.equal(harness.sessions[0]?.readOnly, true)
    assert.equal(harness.prompts.length, 0)
  } finally {
    mock.timers.reset()
    await harness.cleanup()
  }
})
