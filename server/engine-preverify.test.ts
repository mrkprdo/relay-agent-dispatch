import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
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

function result(
  text: string,
  lastText?: string,
  cost = 0,
  tokens?: RunResult["tokens"],
): RunResult {
  return {
    outcome: "succeeded",
    error: null,
    text,
    lastText: lastText ?? text,
    cost,
    tokens: tokens ?? { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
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

const PREVERIFY_PASS =
  '<<<PREVERIFY_JSON>>>\n{"status":"pass","summary":"artifact checked","tests":"added artifact.test.txt","issues":[]}\n<<<END_PREVERIFY_JSON>>>'
const PREVERIFY_FAIL =
  '<<<PREVERIFY_JSON>>>\n{"status":"fail","summary":"artifact wrong","tests":"added artifact.test.txt","issues":["artifact.txt content mismatch"]}\n<<<END_PREVERIFY_JSON>>>'

interface HarnessState {
  preverifyReply: string
  writeTests: boolean
  correctiveReply: string | null
  preverifyText: string | null
  preverifyLastText: string
  followUpReply: string
  followUpText: string | null
  followUpLastText: string
  followUpCost: number
  preverifyCost: number
  correctiveCost: number
  preverifyTokens: RunResult["tokens"]
  correctiveTokens: RunResult["tokens"]
  preverifyOutcome: "succeeded" | "failed"
  correctiveOutcome: "succeeded" | "failed"
}

interface Harness {
  engine: InstanceType<typeof import("./engine").Engine>
  repoDir: string
  events: string[]
  prompts: string[]
  runSessions: string[]
  sessions: Array<{ id: string; title: string }>
  state: HarnessState
  cleanup: () => Promise<void>
}

async function setup(verify: boolean): Promise<Harness> {
  const dataDir = await mkdtemp(join(tmpdir(), "relay-engine-preverify-"))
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
    state.settings.verify = verify
    state.settings.maxParallel = 1
    state.settings.maxSubtasks = 1
    state.settings.maxConcurrentJobs = 1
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
  const zeroTokens = (): RunResult["tokens"] => ({
    input: 0,
    output: 0,
    reasoning: 0,
    cacheRead: 0,
    cacheWrite: 0,
  })
  const state: HarnessState = {
    preverifyReply: PREVERIFY_PASS,
    writeTests: false,
    correctiveReply: null,
    preverifyText: null,
    preverifyLastText: "",
    followUpReply: "SUMMARY: revised artifact.txt",
    followUpText: null,
    followUpLastText: "",
    followUpCost: 0,
    preverifyCost: 0,
    correctiveCost: 0,
    preverifyTokens: zeroTokens(),
    correctiveTokens: zeroTokens(),
    preverifyOutcome: "succeeded",
    correctiveOutcome: "succeeded",
  }
  const events: string[] = []
  const prompts: string[] = []
  const runSessions: string[] = []
  const sessions: Array<{ id: string; title: string }> = []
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
    createSession: async (options: { title: string }) => {
      const id = `ses_engine_preverify_${++session}`
      sessions.push({ id, title: options.title })
      return { id }
    },
    runPrompt: async (options: { text: string; sessionID?: string }) => {
      prompts.push(options.text)
      runSessions.push(options.sessionID ?? "")
      if (options.text.includes("<<<PLAN_JSON>>>")) {
        return result(
          `<<<PLAN_JSON>>>\n${JSON.stringify(plan)}\n<<<END_PLAN_JSON>>>`,
        )
      }
      if (options.text.includes("corrective")) {
        events.push("preverify-corrective")
        if (state.correctiveOutcome === "failed") {
          return {
            outcome: "failed",
            error: "corrective session failed",
            text: state.correctiveReply ?? state.preverifyReply,
            lastText: state.correctiveReply ?? state.preverifyReply,
            cost: state.correctiveCost,
            tokens: state.correctiveTokens,
          }
        }
        return result(
          state.correctiveReply ?? state.preverifyReply,
          undefined,
          state.correctiveCost,
          state.correctiveTokens,
        )
      }
      if (options.text.includes("<<<VERIFY_JSON>>>")) {
        events.push("verify")
        return result(
          '<<<VERIFY_JSON>>>\n{"status":"pass","summary":"artifact exists","issues":[]}\n<<<END_VERIFY_JSON>>>',
        )
      }
      if (options.text.includes("This is a follow-up on JOB")) {
        const task = engine.tasks[0]
        assert.ok(task?.worktree)
        await writeFile(
          join(task.worktree.workspace, "artifact.txt"),
          "followup\n",
          "utf8",
        )
        if (state.followUpText !== null) {
          return result(state.followUpText, state.followUpLastText, state.followUpCost)
        }
        return result(state.followUpReply, undefined, state.followUpCost)
      }
      if (options.text.includes("<<<PREVERIFY_JSON>>>")) {
        events.push("preverify")
        if (state.writeTests) {
          const task = engine.tasks.find((item) =>
            options.text.includes(`JOB #${item.seq}:`),
          )
          assert.ok(task?.worktree)
          await writeFile(
            join(task.worktree.workspace, "artifact.test.txt"),
            "tested\n",
            "utf8",
          )
        }
        if (state.preverifyOutcome === "failed") {
          return {
            outcome: "failed",
            error: "preverify session failed",
            text: state.preverifyReply,
            lastText: state.preverifyReply,
            cost: state.preverifyCost,
            tokens: state.preverifyTokens,
          }
        }
        if (state.preverifyText !== null) {
          return result(
            state.preverifyText,
            state.preverifyLastText,
            state.preverifyCost,
            state.preverifyTokens,
          )
        }
        return result(
          state.preverifyReply,
          undefined,
          state.preverifyCost,
          state.preverifyTokens,
        )
      }
      if (options.text.includes("You are subagent s1")) {
        const task = engine.tasks[0]
        assert.ok(task?.worktree)
        await writeFile(
          join(task.worktree.workspace, "artifact.txt"),
          "job\n",
          "utf8",
        )
        return result("SUMMARY: wrote artifact.txt")
      }
      throw new Error(`Unexpected prompt: ${options.text.slice(0, 80)}`)
    },
  } as unknown as Runtime

  const engine = new Engine(store, runtime, projectKey(repoDir))
  return {
    engine,
    repoDir,
    events,
    prompts,
    runSessions,
    sessions,
    state,
    cleanup: async () => {
      await engine.shutdown()
      for (const task of engine.tasks) {
        if (task.worktree) await deleteWorktree(task.worktree)
      }
      await store.flush()
      await new Promise((resolve) => setTimeout(resolve, 300))
      delete process.env.RELAY_DATA_DIR
      await rm(dataDir, { recursive: true, force: true })
    },
  }
}

test("pre-verification runs after implementation, writes tests, and gates the merge", async () => {
  const harness = await setup(true)
  harness.state.writeTests = true
  try {
    const task = await harness.engine.createTaskNow("Preverify job", "Write artifact.txt.")
    await waitFor(
      () => task.status === "done" || task.status === "failed",
      "Preverify job did not finish",
    )
    assert.equal(task.status, "done", task.error ?? undefined)
    assert.deepEqual(
      task.subtasks.map((item) => item.id),
      ["s1", "preverify"],
    )
    const preverify = task.subtasks.find((item) => item.id === "preverify")
    assert.ok(preverify)
    assert.equal(preverify.status, "done")
    assert.equal(preverify.agentId, "qa")
    assert.deepEqual(preverify.dependsOn, ["s1"])
    assert.ok(harness.sessions.some((item) => item.title.includes("·preverify ")))
    assert.deepEqual(harness.events, ["preverify", "verify"])
    assert.equal(task.verification.status, "passed")
    assert.equal(task.worktree?.status, "merged")
    assert.equal((await git(harness.repoDir, "show", "HEAD:artifact.txt")).trim(), "job")
    assert.equal(
      (await git(harness.repoDir, "show", "HEAD:artifact.test.txt")).trim(),
      "tested",
    )
  } finally {
    await harness.cleanup()
  }
})

test("a structured pre-verification failure fails the job and leaves the branch unmerged", async () => {
  const harness = await setup(true)
  harness.state.preverifyReply = PREVERIFY_FAIL
  try {
    const task = await harness.engine.createTaskNow("Failing preverify", "Write artifact.txt.")
    await waitFor(
      () => task.status === "failed" && task.worktree?.status === "ready",
      "Job did not fail at pre-verification",
    )
    const preverify = task.subtasks.find((item) => item.id === "preverify")
    assert.ok(preverify)
    assert.equal(preverify.status, "failed")
    assert.match(preverify.error ?? "", /content mismatch/)
    assert.match(task.error ?? "", /1 subtask\(s\) failed/)
    assert.equal(task.verification.status, "skipped")
    assert.equal(task.verification.sessionID, null)
    assert.deepEqual(harness.events, ["preverify"])
    assert.ok(!harness.prompts.some((text) => text.includes("corrective")))
    assert.equal(task.worktree?.status, "ready")
    assert.ok(
      task.logs.some((entry) => entry.message.startsWith("Pre-verification failed")),
    )
    await assert.rejects(git(harness.repoDir, "show", "HEAD:artifact.txt"))
    assert.equal(
      (await git(harness.repoDir, "show", `relay/${task.id}:artifact.txt`)).trim(),
      "job",
    )
  } finally {
    await harness.cleanup()
  }
})

test("two unstructured pre-verification replies fail closed after one corrective retry", async () => {
  const harness = await setup(true)
  harness.state.preverifyReply = "SUMMARY: everything is thoroughly tested, trust me"
  try {
    const task = await harness.engine.createTaskNow("Prose preverify", "Write artifact.txt.")
    await waitFor(
      () => task.status === "failed" && task.worktree?.status === "ready",
      "Job did not fail at the preverify gate",
    )
    const preverify = task.subtasks.find((item) => item.id === "preverify")
    assert.ok(preverify)
    assert.equal(preverify.status, "failed")
    assert.match(preverify.error ?? "", /structured/)
    assert.equal(task.verification.status, "skipped")
    assert.deepEqual(harness.events, ["preverify", "preverify-corrective"])
    assert.equal(harness.prompts.filter((text) => text.includes("corrective")).length, 1)
    assert.ok(
      task.logs.some((entry) => entry.message.includes("corrective retry failed")),
    )
    assert.equal(task.worktree?.status, "ready")
    await assert.rejects(git(harness.repoDir, "show", "HEAD:artifact.txt"))
  } finally {
    await harness.cleanup()
  }
})

test("with verification off there is no pre-verification subtask", async () => {
  const harness = await setup(false)
  try {
    const task = await harness.engine.createTaskNow("Unverified job", "Write artifact.txt.")
    await waitFor(
      () => task.status === "done" || task.status === "failed",
      "Unverified job did not finish",
    )
    assert.equal(task.status, "done", task.error ?? undefined)
    assert.deepEqual(
      task.subtasks.map((item) => item.id),
      ["s1"],
    )
    assert.ok(!harness.prompts.some((text) => text.includes("<<<PREVERIFY_JSON>>>")))
    assert.deepEqual(harness.events, [])
    assert.equal(task.worktree?.status, "merged")
  } finally {
    await harness.cleanup()
  }
})

test("a follow-up that fails the pre-verification re-check is not verified or merged", async () => {
  const harness = await setup(true)
  try {
    const task = await harness.engine.createTaskNow("Followup job", "Write artifact.txt.")
    await waitFor(() => task.status === "done", "First job did not finish")
    assert.equal(task.worktree?.status, "merged")

    harness.state.preverifyReply = PREVERIFY_FAIL
    await harness.engine.followUpTask(
      task.id,
      task.subtasks[0]!.sessionID!,
      "Change the artifact.",
    )
    await waitFor(
      () => task.status === "failed" && task.worktree?.status === "ready",
      "Follow-up did not fail at pre-verification",
    )
    assert.equal(task.followUps[0]?.status, "done")
    const preverify = task.subtasks.find((item) => item.id === "preverify")
    assert.ok(preverify)
    assert.equal(preverify.status, "failed")
    assert.match(preverify.error ?? "", /content mismatch/)
    assert.equal(task.verification.status, "skipped")
    assert.equal(task.worktree?.status, "ready")
    assert.ok(
      task.logs.some((entry) =>
        entry.message.startsWith("Pre-verification failed after the follow-up"),
      ),
    )
    assert.deepEqual(harness.events, ["preverify", "verify", "preverify"])
    assert.ok(!harness.prompts.some((text) => text.includes("corrective")))
    assert.equal((await git(harness.repoDir, "show", "HEAD:artifact.txt")).trim(), "job")
    assert.equal(
      (await git(harness.repoDir, "show", `relay/${task.id}:artifact.txt`)).trim(),
      "followup",
    )
  } finally {
    await harness.cleanup()
  }
})

test("a structured pass in the full run text merges even when the last text is prose", async () => {
  const harness = await setup(true)
  harness.state.preverifyText = `${PREVERIFY_PASS}\nAll checks look good.`
  harness.state.preverifyLastText = "All checks look good."
  harness.state.preverifyReply = "All checks look good."
  try {
    const task = await harness.engine.createTaskNow("Full text job", "Write artifact.txt.")
    await waitFor(
      () => task.status === "done" || task.status === "failed",
      "Full text job did not finish",
    )
    assert.equal(task.status, "done", task.error ?? undefined)
    assert.deepEqual(harness.events, ["preverify", "verify"])
    assert.ok(!harness.prompts.some((text) => text.includes("corrective")))
    assert.equal(task.verification.status, "passed")
    assert.equal(task.worktree?.status, "merged")
    assert.equal((await git(harness.repoDir, "show", "HEAD:artifact.txt")).trim(), "job")
  } finally {
    await harness.cleanup()
  }
})

test("one corrective retry rescues a prose pre-verification reply on the same session", async () => {
  const harness = await setup(true)
  harness.state.writeTests = true
  harness.state.preverifyReply = "SUMMARY: everything ran, trust me"
  harness.state.correctiveReply = PREVERIFY_PASS
  harness.state.preverifyCost = 2
  harness.state.correctiveCost = 3
  harness.state.preverifyTokens = { input: 10, output: 20, reasoning: 0, cacheRead: 0, cacheWrite: 0 }
  harness.state.correctiveTokens = { input: 1, output: 5, reasoning: 0, cacheRead: 0, cacheWrite: 0 }
  try {
    const task = await harness.engine.createTaskNow("Retry job", "Write artifact.txt.")
    await waitFor(
      () => task.status === "done" || task.status === "failed",
      "Retry job did not finish",
    )
    assert.equal(task.status, "done", task.error ?? undefined)
    const preverify = task.subtasks.find((item) => item.id === "preverify")
    assert.ok(preverify)
    assert.equal(preverify.status, "done")
    assert.equal(preverify.cost, 5)
    assert.equal(preverify.tokens.input, 11)
    assert.equal(preverify.tokens.output, 25)
    assert.deepEqual(harness.events, ["preverify", "preverify-corrective", "verify"])
    assert.equal(harness.prompts.filter((text) => text.includes("corrective")).length, 1)
    const preverifyPromptIndex = harness.prompts.findIndex((text) =>
      text.includes("You are subagent preverify"),
    )
    const correctivePromptIndex = harness.prompts.findIndex((text) =>
      text.includes("corrective"),
    )
    assert.ok(preverifyPromptIndex >= 0)
    assert.ok(correctivePromptIndex > preverifyPromptIndex)
    assert.equal(
      harness.runSessions[correctivePromptIndex],
      harness.runSessions[preverifyPromptIndex],
    )
    assert.ok(harness.runSessions[correctivePromptIndex])
    assert.ok(task.logs.some((entry) => entry.message.includes("corrective retry passed")))
    assert.ok(task.logs.some((entry) => entry.message.includes("sent one corrective prompt")))
    assert.equal(task.worktree?.status, "merged")
    assert.equal(
      (await git(harness.repoDir, "show", "HEAD:artifact.test.txt")).trim(),
      "tested",
    )
  } finally {
    await harness.cleanup()
  }
})

test("a failed pre-verification run gets no corrective retry", async () => {
  const harness = await setup(true)
  harness.state.preverifyOutcome = "failed"
  try {
    const task = await harness.engine.createTaskNow("Failed run job", "Write artifact.txt.")
    await waitFor(
      () => task.status === "failed" && task.worktree?.status === "ready",
      "Job did not fail after the failed preverify run",
    )
    const preverify = task.subtasks.find((item) => item.id === "preverify")
    assert.ok(preverify)
    assert.equal(preverify.status, "failed")
    assert.match(preverify.error ?? "", /preverify session failed/)
    assert.deepEqual(harness.events, ["preverify"])
    assert.ok(!harness.prompts.some((text) => text.includes("corrective")))
    assert.equal(task.verification.status, "skipped")
    await assert.rejects(git(harness.repoDir, "show", "HEAD:artifact.txt"))
  } finally {
    await harness.cleanup()
  }
})

test("a preverify follow-up passes from the raw full run text and merges", async () => {
  const harness = await setup(true)
  try {
    const task = await harness.engine.createTaskNow("Preverify follow-up job", "Write artifact.txt.")
    await waitFor(() => task.status === "done", "First job did not finish")
    assert.equal(task.worktree?.status, "merged")
    const preverify = task.subtasks.find((item) => item.id === "preverify")
    assert.ok(preverify?.sessionID)

    harness.state.followUpText = `${"x".repeat(7000)}\n${PREVERIFY_PASS}\nTrailing prose from the preverify follow-up.`
    harness.state.followUpLastText = "Trailing prose from the preverify follow-up."
    await harness.engine.followUpTask(task.id, preverify.sessionID, "Re-check the artifact.")
    await waitFor(
      () => task.status === "done" || task.status === "failed",
      "Preverify follow-up did not finish",
    )
    assert.equal(task.status, "done", task.error ?? undefined)
    assert.equal(preverify.status, "done")
    assert.deepEqual(harness.events, ["preverify", "verify", "verify"])
    assert.ok(!harness.prompts.some((text) => text.includes("corrective")))
    assert.equal(task.verification.status, "passed")
    assert.equal(task.worktree?.status, "merged")
    assert.equal((await git(harness.repoDir, "show", "HEAD:artifact.txt")).trim(), "followup")
  } finally {
    await harness.cleanup()
  }
})

test("a preverify follow-up gets one corrective retry on the same session", async () => {
  const harness = await setup(true)
  try {
    const task = await harness.engine.createTaskNow("Preverify retry job", "Write artifact.txt.")
    await waitFor(() => task.status === "done", "First job did not finish")
    assert.equal(task.worktree?.status, "merged")
    const preverify = task.subtasks.find((item) => item.id === "preverify")
    assert.ok(preverify?.sessionID)

    harness.state.followUpReply = "SUMMARY: rechecked, all good"
    harness.state.correctiveReply = PREVERIFY_PASS
    harness.state.correctiveCost = 4
    harness.state.correctiveTokens = { input: 2, output: 7, reasoning: 0, cacheRead: 0, cacheWrite: 0 }
    await harness.engine.followUpTask(task.id, preverify.sessionID, "Re-check the artifact.")
    await waitFor(
      () => task.status === "done" || task.status === "failed",
      "Preverify follow-up retry did not finish",
    )
    assert.equal(task.status, "done", task.error ?? undefined)
    assert.equal(preverify.status, "done")
    assert.equal(preverify.cost, 4)
    assert.equal(preverify.tokens.output, 7)
    assert.deepEqual(harness.events, ["preverify", "verify", "preverify-corrective", "verify"])
    assert.equal(harness.prompts.filter((text) => text.includes("corrective")).length, 1)
    const followUpPromptIndex = harness.prompts.findIndex(
      (text) =>
        text.includes("This is a follow-up on JOB") && text.includes("subtask preverify"),
    )
    const correctivePromptIndex = harness.prompts.findIndex((text) =>
      text.includes("corrective"),
    )
    assert.ok(followUpPromptIndex >= 0)
    assert.ok(correctivePromptIndex > followUpPromptIndex)
    assert.equal(
      harness.runSessions[correctivePromptIndex],
      harness.runSessions[followUpPromptIndex],
    )
    assert.equal(task.worktree?.status, "merged")
    assert.equal((await git(harness.repoDir, "show", "HEAD:artifact.txt")).trim(), "followup")
  } finally {
    await harness.cleanup()
  }
})

test("an ordinary follow-up gate gets one corrective retry and then merges", async () => {
  const harness = await setup(true)
  try {
    const task = await harness.engine.createTaskNow("Follow-up gate retry job", "Write artifact.txt.")
    await waitFor(() => task.status === "done", "First job did not finish")
    assert.equal(task.worktree?.status, "merged")

    harness.state.preverifyReply = "SUMMARY: checked after the follow-up, trust me"
    harness.state.correctiveReply = PREVERIFY_PASS
    await harness.engine.followUpTask(
      task.id,
      task.subtasks[0]!.sessionID!,
      "Change the artifact.",
    )
    await waitFor(
      () => task.status === "done" || task.status === "failed",
      "Follow-up gate retry did not finish",
    )
    assert.equal(task.status, "done", task.error ?? undefined)
    const preverify = task.subtasks.find((item) => item.id === "preverify")
    assert.ok(preverify)
    assert.equal(preverify.status, "done")
    assert.deepEqual(harness.events, [
      "preverify",
      "verify",
      "preverify",
      "preverify-corrective",
      "verify",
    ])
    assert.equal(task.worktree?.status, "merged")
    assert.equal((await git(harness.repoDir, "show", "HEAD:artifact.txt")).trim(), "followup")
  } finally {
    await harness.cleanup()
  }
})

test("a corrective retry that returns a structured fail fails closed with no second retry", async () => {
  const harness = await setup(true)
  harness.state.preverifyReply = "SUMMARY: everything ran, trust me"
  harness.state.correctiveReply = PREVERIFY_FAIL
  try {
    const task = await harness.engine.createTaskNow("Corrective fail job", "Write artifact.txt.")
    await waitFor(
      () => task.status === "failed" && task.worktree?.status === "ready",
      "Corrective fail job did not fail at the preverify gate",
    )
    const preverify = task.subtasks.find((item) => item.id === "preverify")
    assert.ok(preverify)
    assert.equal(preverify.status, "failed")
    assert.match(preverify.error ?? "", /artifact\.txt content mismatch/)
    assert.deepEqual(harness.events, ["preverify", "preverify-corrective"])
    assert.equal(harness.prompts.filter((text) => text.includes("corrective")).length, 1)
    assert.equal(task.verification.status, "skipped")
    assert.ok(task.logs.some((entry) => entry.message.includes("corrective retry failed")))
    await assert.rejects(git(harness.repoDir, "show", "HEAD:artifact.txt"))
  } finally {
    await harness.cleanup()
  }
})

test("a corrective retry run that fails stays failed and unmerged", async () => {
  const harness = await setup(true)
  harness.state.preverifyReply = "SUMMARY: everything ran, trust me"
  harness.state.correctiveOutcome = "failed"
  try {
    const task = await harness.engine.createTaskNow("Corrective run fail job", "Write artifact.txt.")
    await waitFor(
      () => task.status === "failed" && task.worktree?.status === "ready",
      "Corrective run fail job did not fail at the preverify gate",
    )
    const preverify = task.subtasks.find((item) => item.id === "preverify")
    assert.ok(preverify)
    assert.equal(preverify.status, "failed")
    assert.match(preverify.error ?? "", /corrective session failed/)
    assert.deepEqual(harness.events, ["preverify", "preverify-corrective"])
    assert.equal(harness.prompts.filter((text) => text.includes("corrective")).length, 1)
    assert.equal(task.verification.status, "skipped")
    assert.ok(task.logs.some((entry) => entry.message.includes("corrective retry failed")))
    await assert.rejects(git(harness.repoDir, "show", "HEAD:artifact.txt"))
  } finally {
    await harness.cleanup()
  }
})

test("a structured pass without a tests report fails closed with no corrective retry", async () => {
  const harness = await setup(true)
  harness.state.preverifyReply =
    '<<<PREVERIFY_JSON>>>\n{"status":"pass","summary":"artifact checked","issues":[]}\n<<<END_PREVERIFY_JSON>>>'
  try {
    const task = await harness.engine.createTaskNow("Missing tests job", "Write artifact.txt.")
    await waitFor(
      () => task.status === "failed" && task.worktree?.status === "ready",
      "Missing tests job did not fail at the preverify gate",
    )
    const preverify = task.subtasks.find((item) => item.id === "preverify")
    assert.ok(preverify)
    assert.equal(preverify.status, "failed")
    assert.match(preverify.error ?? "", /did not report what tests/)
    assert.deepEqual(harness.events, ["preverify"])
    assert.ok(!harness.prompts.some((text) => text.includes("corrective")))
    assert.equal(task.verification.status, "skipped")
    await assert.rejects(git(harness.repoDir, "show", "HEAD:artifact.txt"))
  } finally {
    await harness.cleanup()
  }
})
