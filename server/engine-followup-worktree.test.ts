import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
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

function quickSubtask(sessionID: string, answer: string, brief: string): Subtask {
  return {
    id: "q1",
    title: "Quick shot",
    instructions: brief,
    acceptance: "",
    files: [],
    dependsOn: [],
    status: "done",
    sessionID,
    result: answer,
    error: null,
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
    startedAt: Date.now(),
    finishedAt: Date.now(),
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
    state.settings.landingPolicy = 'auto'
    state.settings.verify = false
    state.settings.maxConcurrentJobs = 2
  })

  const createdSessions: Array<{
    id: string
    title: string
    directory: string
    readOnly?: boolean
  }> = []
  const promptCalls: Array<{ sessionID: string; text: string }> = []
  let sessionCount = 0
  let reconRuns = 0
  let verifyRuns = 0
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
      const id = `ses_created_${++sessionCount}`
      createdSessions.push({ id, ...options })
      return { id }
    },
    runPrompt: async (options: { text: string; sessionID: string }) => {
      promptCalls.push({ sessionID: options.sessionID, text: options.text })
      const text = options.text
      if (text.includes("<<<PROJECT_JSON>>>")) {
        reconRuns += 1
        return result(
          '<<<PROJECT_JSON>>>\n{"brief":"Tiny test repository."}\n<<<END_PROJECT_JSON>>>',
        )
      }
      if (text.includes("<<<VERIFY_JSON>>>")) {
        verifyRuns += 1
        return result(
          '<<<VERIFY_JSON>>>\n{"status":"pass","summary":"verified","issues":[]}\n<<<END_VERIFY_JSON>>>',
        )
      }
      if (text.includes("<<<PREVERIFY_JSON>>>")) {
        return result(
          '<<<PREVERIFY_JSON>>>\n{"status":"pass","summary":"promoted work checked","tests":"added verified.test.txt","issues":[]}\n<<<END_PREVERIFY_JSON>>>',
        )
      }
      if (text.includes("direct question for JOB")) {
        return result("The loop is in auth.ts.")
      }
      if (text.includes("promoted from a read-only quick shot")) {
        const taskForPrompt = engine.tasks.find((item) =>
          text.includes(`JOB #${item.seq}:`),
        )
        assert.ok(taskForPrompt?.worktree)
        if (text.includes("failing-promotion.txt")) {
          return { ...result(""), outcome: "failed" as const, error: "promotion exploded" }
        }
        if (text.includes("verified.txt")) {
          await writeFile(
            join(taskForPrompt.worktree.workspace, "verified.txt"),
            "verified\n",
            "utf8",
          )
          return result("SUMMARY: wrote verified.txt")
        }
        await writeFile(
          join(taskForPrompt.worktree.workspace, "promoted.txt"),
          "promoted\n",
          "utf8",
        )
        return result("SUMMARY: wrote promoted.txt")
      }
      if (text.includes("This is a follow-up on JOB")) {
        const taskForPrompt = engine.tasks.find((item) =>
          text.includes(`JOB #${item.seq}:`),
        )
        assert.ok(taskForPrompt?.worktree)
        await writeFile(
          join(taskForPrompt.worktree.workspace, "followup.txt"),
          "follow-up\n",
          "utf8",
        )
        return result("SUMMARY: wrote followup.txt")
      }
      throw new Error(`Unexpected prompt: ${text.slice(0, 80)}`)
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
    assert.equal(createdSessions.length, 0)

    const promoted = await engine.createQueuedTask(
      "Explain the loop",
      "Why does login bounce?",
      {},
      true,
    )
    promoted.status = "done"
    promoted.finishedAt = Date.now()
    promoted.worktree = null
    promoted.plan = null
    promoted.subtasks = [
      quickSubtask("ses_quick_1", "The loop is in auth.ts.", "Why does login bounce?"),
    ]

    await assert.rejects(
      engine.followUpTask(promoted.id, "ses_quick_1", "Now write promoted.txt."),
      /This job has no worktree/,
    )
    const afterQuickShotReject = engine.findTask(promoted.id)
    assert.equal(afterQuickShotReject?.worktree, null)
    assert.equal(afterQuickShotReject?.followUps.length, 0)
    assert.equal(afterQuickShotReject?.plan, null)
    assert.equal(createdSessions.length, 0)

    await engine.followUpTask(promoted.id, "ses_quick_1", "Now write promoted.txt.", {
      createWorktree: true,
    })
    const runningPromoted = engine.findTask(promoted.id)
    assert.ok(runningPromoted?.worktree)
    assert.equal(runningPromoted.worktree.branch, `relay/${promoted.id}`)
    const promotedWorkspace = runningPromoted.worktree.workspace
    await waitFor(
      () => ["done", "failed", "cancelled"].includes(promoted.status),
      "Promoted follow-up did not finish",
    )
    const finishedPromoted = engine.findTask(promoted.id)
    assert.equal(finishedPromoted?.status, "done")
    assert.equal(finishedPromoted?.followUps[0]?.status, "done")
    assert.equal(finishedPromoted?.worktree?.status, "merged")
    assert.equal(finishedPromoted?.quickShot, false)
    assert.equal(
      (await readFile(join(repoDir, "promoted.txt"), "utf8")).trim(),
      "promoted",
    )
    assert.equal(finishedPromoted?.plan?.subtasks[0]?.id, "q1")
    assert.equal(finishedPromoted?.plan?.subtasks[0]?.title, "Quick shot")
    assert.equal(finishedPromoted?.plan?.verify, "Now write promoted.txt.")
    assert.equal(
      finishedPromoted?.plan?.subtasks[0]?.acceptance,
      "Now write promoted.txt.",
    )

    const promotionCall = promptCalls.find(
      (call) =>
        call.text.includes("promoted from a read-only quick shot") &&
        call.text.includes("promoted.txt"),
    )
    assert.ok(promotionCall)
    assert.match(promotionCall.text, /Why does login bounce\?/)
    assert.match(promotionCall.text, /The loop is in auth\.ts\./)
    assert.match(promotionCall.text, /Now write promoted\.txt\./)
    const promotionSession = createdSessions.find((session) =>
      session.title.startsWith("Follow-up ·"),
    )
    assert.ok(promotionSession)
    assert.equal(promotionSession.directory, promotedWorkspace)
    assert.ok(!promotionSession.readOnly)
    assert.equal(promotionCall.sessionID, promotionSession.id)
    assert.notEqual(promotionCall.sessionID, "ses_quick_1")
    assert.equal(finishedPromoted?.subtasks[0]?.sessionID, promotionSession.id)
    assert.equal(finishedPromoted?.followUps[0]?.sessionID, promotionSession.id)

    store.update((state) => {
      state.settings.verify = true
    })
    const verified = await engine.createQueuedTask(
      "Verify promotion",
      "What does auth do?",
      {},
      true,
    )
    verified.status = "done"
    verified.finishedAt = Date.now()
    verified.worktree = null
    verified.plan = null
    verified.subtasks = [
      quickSubtask("ses_quick_verify_1", "Auth handles login.", "What does auth do?"),
    ]
    const reconBefore = reconRuns
    const verifyBefore = verifyRuns
    await engine.followUpTask(
      verified.id,
      "ses_quick_verify_1",
      "Now write verified.txt.",
      { createWorktree: true },
    )
    await waitFor(
      () => ["done", "failed", "cancelled"].includes(verified.status),
      "Verified promoted follow-up did not finish",
    )
    const finishedVerified = engine.findTask(verified.id)
    assert.equal(finishedVerified?.status, "done")
    assert.equal(finishedVerified?.verification.status, "passed")
    assert.equal(finishedVerified?.quickShot, false)
    assert.equal(finishedVerified?.worktree?.status, "merged")
    const followupPreverify = finishedVerified?.subtasks.find(
      (item) => item.id === "preverify",
    )
    assert.ok(followupPreverify)
    assert.equal(followupPreverify.status, "done")
    assert.deepEqual(followupPreverify.dependsOn, ["q1"])
    assert.equal(
      (await readFile(join(repoDir, "verified.txt"), "utf8")).trim(),
      "verified",
    )
    assert.ok(reconRuns > reconBefore)
    assert.ok(verifyRuns > verifyBefore)

    const failing = await engine.createQueuedTask(
      "Failing promotion",
      "Where is the loop?",
      {},
      true,
    )
    failing.status = "done"
    const failingFinishedAt = Date.now()
    failing.finishedAt = failingFinishedAt
    failing.worktree = null
    failing.plan = null
    failing.subtasks = [
      quickSubtask("ses_quick_fail_1", "The loop is in auth.ts.", "Where is the loop?"),
    ]
    await engine.followUpTask(
      failing.id,
      "ses_quick_fail_1",
      "Now write failing-promotion.txt.",
      { createWorktree: true },
    )
    await waitFor(
      () => failing.followUps[0]?.status === "failed" && failing.followUps[0]?.finishedAt !== null,
      "Failing promoted follow-up did not fail",
    )
    const finishedFailing = engine.findTask(failing.id)
    assert.equal(finishedFailing?.quickShot, true)
    assert.equal(finishedFailing?.status, "done")
    assert.equal(finishedFailing?.finishedAt, failingFinishedAt)
    assert.equal(finishedFailing?.followUps[0]?.status, "failed")
    assert.match(finishedFailing?.followUps[0]?.error ?? "", /promotion exploded/)
    assert.ok(finishedFailing?.worktree)
    assert.notEqual(finishedFailing?.worktree?.status, "merged")
    await assert.rejects(readFile(join(repoDir, "failing-promotion.txt"), "utf8"))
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

test("a follow-up after a merged job automatically gets a fresh worktree without the createWorktree flag", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "relay-engine-followup-after-merge-"))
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

  const createdSessions: Array<{ id: string; title: string; directory: string }> = []
  const promptCalls: Array<{ sessionID: string; text: string }> = []
  let sessionCount = 0
  const plan = {
    task: "Write the original artifact",
    context: "",
    subtasks: [
      {
        id: "s1",
        title: "Write original.txt",
        instructions: "Write original.txt.",
        acceptance: "The file exists.",
        files: ["original.txt"],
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
    createSession: async (options: { title: string; directory: string }) => {
      const id = `ses_after_merge_${++sessionCount}`
      createdSessions.push({ id, ...options })
      return { id }
    },
    runPrompt: async (options: { text: string; sessionID: string }) => {
      promptCalls.push({ sessionID: options.sessionID, text: options.text })
      const text = options.text
      if (text.includes("<<<PLAN_JSON>>>")) {
        return result(
          `<<<PLAN_JSON>>>\n${JSON.stringify(plan)}\n<<<END_PLAN_JSON>>>`,
        )
      }
      if (text.includes("<<<VERIFY_JSON>>>")) {
        return result(
          '<<<VERIFY_JSON>>>\n{"status":"pass","summary":"verified","issues":[]}\n<<<END_VERIFY_JSON>>>',
        )
      }
      if (text.includes("<<<PREVERIFY_JSON>>>")) {
        return result(
          '<<<PREVERIFY_JSON>>>\n{"status":"pass","summary":"checked","tests":"added checked.test.txt","issues":[]}\n<<<END_PREVERIFY_JSON>>>',
        )
      }
      if (text.includes("This is a follow-up on JOB")) {
        const taskForPrompt = engine.tasks.find((item) =>
          text.includes(`JOB #${item.seq}:`),
        )
        assert.ok(taskForPrompt?.worktree)
        await writeFile(
          join(taskForPrompt.worktree.workspace, "second.txt"),
          "follow-up\n",
          "utf8",
        )
        return result("SUMMARY: wrote second.txt")
      }
      if (text.includes("You are subagent s1")) {
        const taskForPrompt = engine.tasks.find((item) =>
          text.includes(`JOB #${item.seq}:`),
        )
        assert.ok(taskForPrompt?.worktree)
        await writeFile(
          join(taskForPrompt.worktree.workspace, "original.txt"),
          "original\n",
          "utf8",
        )
        return result("SUMMARY: wrote original.txt")
      }
      throw new Error(`Unexpected prompt: ${text.slice(0, 80)}`)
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
    const task = await engine.createTaskNow(
      "Merged follow-up job",
      "Write original.txt.",
    )
    await waitFor(
      () => ["done", "failed", "cancelled"].includes(task.status),
      "Job did not finish",
    )

    assert.equal(task.status, "done")
    assert.equal(task.worktree?.status, "merged")
    assert.ok(task.worktree)
    const mergedWorktreePath = task.worktree.path
    assert.equal(existsSync(mergedWorktreePath), false)
    await assert.rejects(
      git(repoDir, "rev-parse", "--verify", `relay/${task.id}`),
    )
    const originalSessionID = task.subtasks.find((item) => item.id === "s1")?.sessionID
    assert.ok(originalSessionID)

    await engine.followUpTask(task.id, originalSessionID, "Now write second.txt.")
    assert.ok(task.worktree)
    assert.equal(task.worktree.branch, `relay/${task.id}`)
    assert.equal(task.worktree.path, mergedWorktreePath)
    assert.notEqual(task.worktree.status, "merged")

    await waitFor(
      () => task.status === "done" && task.followUps[0]?.finishedAt !== null,
      "Follow-up did not finish",
    )

    assert.equal(task.status, "done")
    assert.equal(task.followUps[0]?.status, "done")
    assert.equal(task.followUps[0]?.sessionID, originalSessionID)
    assert.equal(
      task.subtasks.find((item) => item.id === "s1")?.sessionID,
      originalSessionID,
    )
    const followUpCall = promptCalls.find((call) =>
      call.text.includes("This is a follow-up on JOB"),
    )
    assert.ok(followUpCall)
    assert.equal(followUpCall.sessionID, originalSessionID)
    assert.equal(
      createdSessions.some((session) => session.title.startsWith("Follow-up ·")),
      false,
    )
    assert.equal((await readFile(join(repoDir, "original.txt"), "utf8")).trim(), "original")
    assert.equal((await readFile(join(repoDir, "second.txt"), "utf8")).trim(), "follow-up")
    assert.equal(task.worktree?.status, "merged")
    assert.equal(existsSync(mergedWorktreePath), false)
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
