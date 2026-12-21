import assert from "node:assert/strict"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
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

test("quick shots run a single direct prompt in a worktree with no plan or verify", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "relay-engine-quickshot-"))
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
    state.settings.verify = true
    state.settings.maxConcurrentJobs = 2
  })

  const sessions: Array<{ title: string; directory: string; readOnly?: boolean }> = []
  const prompts: string[] = []
  let sessionCount = 0
  let quickRuns = 0
  const answers = ["The loop is in auth.ts.", "Queued answer.", "Unused failing answer.", "Prompt-only answer."]
  const runtime = {
    health: async () => ({
      ok: true,
      url: "http://127.0.0.1:1",
      version: "2.4.5",
      source: "manual",
      error: null,
    }),
    interrupt: async () => undefined,
    createSession: async (options: {
      title: string
      directory: string
      readOnly?: boolean
    }) => {
      sessions.push(options)
      return { id: `ses_quick_${++sessionCount}` }
    },
    runPrompt: async (options: { text: string }) => {
      prompts.push(options.text)
      if (options.text.includes("quick follow-up")) {
        return result("Because the cookie is not set on the redirect.")
      }
      if (options.text.includes("direct question for JOB")) {
        quickRuns += 1
        if (quickRuns === 3) {
          return { ...result(""), outcome: "failed" as const, error: "model exploded" }
        }
        return result(answers[quickRuns - 1] ?? "answer")
      }
      throw new Error(`Unexpected prompt: ${options.text.slice(0, 80)}`)
    },
  } as unknown as Runtime

  const engine = new Engine(store, runtime, projectKey(repoDir))
  try {
    const first = await engine.createTaskNow(
      "Explain the loop",
      "Why does login bounce?",
      {},
      true,
    )
    await waitFor(() => first.status === "done", "Quick shot did not finish")
    assert.equal(first.quickShot, true)
    assert.equal(first.plan, null)
    assert.ok(first.worktree)
    assert.equal(first.worktree.status, "active")
    assert.equal(first.harnessSessionID, null)
    assert.equal(first.verification.status, "skipped")
    assert.equal(first.subtasks.length, 1)
    assert.equal(first.subtasks[0]?.id, "q1")
    assert.equal(first.subtasks[0]?.status, "done")
    assert.match(first.subtasks[0]?.result ?? "", /loop is in auth\.ts/)
    assert.match(first.summary ?? "", /loop is in auth\.ts/)

    const queued = await engine.createQueuedTask("Queued question", "Second?", {}, true)
    assert.equal(queued.status, "queued")
    await engine.queueTaskNow(queued.id)
    await waitFor(() => queued.status === "done", "Queued quick shot did not finish")
    assert.match(queued.summary ?? "", /Queued answer/)

    const failing = await engine.createTaskNow("Failing question", "Third?", {}, true)
    await waitFor(() => failing.status === "failed", "Failing quick shot did not fail")
    assert.equal(failing.subtasks[0]?.status, "failed")
    assert.match(failing.subtasks[0]?.error ?? "", /model exploded/)
    assert.match(failing.error ?? "", /model exploded/)

    const promptOnly = await engine.createTaskNow(
      "What does the zebra module compute?",
      "",
      {},
      true,
    )
    await waitFor(() => promptOnly.status === "done", "Prompt-only quick shot did not finish")
    assert.equal(promptOnly.quickShot, true)
    assert.equal(promptOnly.brief, "")
    assert.equal(promptOnly.subtasks[0]?.instructions, "What does the zebra module compute?")
    assert.match(promptOnly.summary ?? "", /Prompt-only answer/)
    assert.match(prompts[3] ?? "", /Question:\nWhat does the zebra module compute\?/)

    const originalResult = first.subtasks[0]?.result
    const sessionsBefore = sessions.length
    await engine.followUpTask(
      first.id,
      first.subtasks[0]!.sessionID!,
      "And why?",
      { quickShot: true },
    )
    await waitFor(
      () => first.followUps[0]?.status === "done",
      "Quick follow-up did not finish",
    )
    const followUp = first.followUps[0]!
    assert.equal(followUp.quickShot, true)
    assert.match(followUp.result ?? "", /cookie is not set/)
    assert.equal(first.status, "done")
    assert.match(first.summary ?? "", /loop is in auth\.ts/)
    assert.equal(first.subtasks[0]?.result, originalResult)
    assert.equal(first.verification.status, "skipped")
    assert.ok(first.worktree)
    assert.equal(sessions.length, sessionsBefore)

    assert.equal(quickRuns, 4)
    assert.equal(prompts.length, 5)
    assert.match(prompts.at(-1) ?? "", /And why\?/)
    assert.match(prompts.at(-1) ?? "", /edit files/)
    assert.doesNotMatch(prompts.at(-1) ?? "", /SUMMARY:/)
    for (const session of sessions) {
      assert.ok(!session.readOnly)
      assert.notEqual(session.directory, repoDir)
      assert.match(session.title, /^Quick shot ·/)
    }
  } finally {
    await engine.shutdown()
    await store.flush()
    await new Promise((resolve) => setTimeout(resolve, 300))
    delete process.env.RELAY_DATA_DIR
    await rm(dataDir, { recursive: true, force: true })
  }
})

test("telegram chat turns create a read-only session, reuse it, and retry stale sessions once", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "relay-engine-telegram-chat-"))
  const repoDir = join(dataDir, "repo")
  process.env.RELAY_DATA_DIR = dataDir
  const { Store, projectKey } = await import("./store")
  const { Engine } = await import("./engine")

  await mkdir(repoDir, { recursive: true })
  await writeFile(join(repoDir, "README.md"), "relay\n", "utf8")

  const store = await Store.load()
  store.activateProject(repoDir)
  store.update((state) => {
    state.settings.autoRun = false
    state.settings.landingPolicy = 'auto'
  })

  const sessions: Array<{ title: string; directory: string; readOnly?: boolean }> = []
  const runs: Array<{ sessionID: string; text: string }> = []
  const scripted: Array<RunResult | Error> = []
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
    createSession: async (options: {
      title: string
      directory: string
      readOnly?: boolean
    }) => {
      sessions.push(options)
      return { id: `ses_tg_${++sessionCount}` }
    },
    runPrompt: async (options: { sessionID: string; text: string }) => {
      runs.push(options)
      const next = scripted.shift()
      if (next instanceof Error) throw next
      if (next) return next
      return result(`answer:${options.sessionID}`)
    },
  } as unknown as Runtime

  const engine = new Engine(store, runtime, projectKey(repoDir))
  try {
    const first = await engine.telegramChatTurn({
      sessionID: null,
      chatID: "4242",
      text: "hello there",
      snapshot: "SNAP-1",
    })
    assert.equal(first.sessionID, "ses_tg_1")
    assert.equal(first.text, "answer:ses_tg_1")
    assert.equal(sessions.length, 1)
    assert.equal(sessions[0]?.readOnly, true)
    assert.equal(sessions[0]?.directory, repoDir)
    assert.match(sessions[0]?.title ?? "", /^Telegram chat · 4242$/)
    assert.match(runs[0]?.text ?? "", /Relay Telegram assistant/)
    assert.match(runs[0]?.text ?? "", /SNAP-1/)
    assert.match(runs[0]?.text ?? "", /hello there/)
    assert.ok((runs[0]?.text ?? "").includes(repoDir))
    assert.equal(engine.tasks.length, 0)
    assert.equal(engine.activeCount, 0)

    const second = await engine.telegramChatTurn({
      sessionID: first.sessionID,
      chatID: "4242",
      text: "what is the status?",
      snapshot: "SNAP-2",
    })
    assert.equal(second.sessionID, first.sessionID)
    assert.equal(second.text, `answer:${first.sessionID}`)
    assert.equal(sessions.length, 1)
    assert.equal(runs.at(-1)?.sessionID, first.sessionID)
    assert.match(runs.at(-1)?.text ?? "", /SNAP-2/)
    assert.match(runs.at(-1)?.text ?? "", /what is the status\?/)

    scripted.push(new Error("session not found"))
    const afterThrow = await engine.telegramChatTurn({
      sessionID: "ses_gone",
      chatID: "4242",
      text: "anyone there?",
      snapshot: "SNAP-3",
    })
    assert.equal(afterThrow.sessionID, "ses_tg_2")
    assert.equal(afterThrow.text, "answer:ses_tg_2")
    assert.equal(sessions.length, 2)
    assert.equal(runs.at(-2)?.sessionID, "ses_gone")
    assert.equal(runs.at(-1)?.sessionID, "ses_tg_2")

    scripted.push({ ...result(""), outcome: "failed" as const, error: "session gone" })
    const afterFailure = await engine.telegramChatTurn({
      sessionID: "ses_gone_too",
      chatID: "4242",
      text: "retry me",
      snapshot: "SNAP-4",
    })
    assert.equal(afterFailure.sessionID, "ses_tg_3")
    assert.equal(afterFailure.text, "answer:ses_tg_3")
    assert.equal(sessions.length, 3)
    assert.equal(runs.at(-2)?.sessionID, "ses_gone_too")
    assert.equal(runs.at(-1)?.sessionID, "ses_tg_3")

    scripted.push({ ...result(""), outcome: "failed" as const, error: "model exploded" })
    await assert.rejects(
      engine.telegramChatTurn({
        sessionID: null,
        chatID: "4242",
        text: "boom fresh",
        snapshot: "SNAP-5",
      }),
      /model exploded/,
    )
    assert.equal(sessions.length, 4)

    scripted.push(
      { ...result(""), outcome: "failed" as const, error: "first gone" },
      { ...result(""), outcome: "failed" as const, error: "retry exploded" },
    )
    await assert.rejects(
      engine.telegramChatTurn({
        sessionID: "ses_gone_three",
        chatID: "4242",
        text: "boom retry",
        snapshot: "SNAP-6",
      }),
      /retry exploded/,
    )
    assert.equal(sessions.length, 5)
    assert.equal(engine.tasks.length, 0)
    assert.equal(engine.activeCount, 0)
  } finally {
    await engine.shutdown()
    await store.flush()
    await new Promise((resolve) => setTimeout(resolve, 300))
    delete process.env.RELAY_DATA_DIR
    await rm(dataDir, { recursive: true, force: true })
  }
})
