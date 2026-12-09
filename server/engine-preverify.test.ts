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

const PREVERIFY_PASS =
  '<<<PREVERIFY_JSON>>>\n{"status":"pass","summary":"artifact checked","tests":"added artifact.test.txt","issues":[]}\n<<<END_PREVERIFY_JSON>>>'
const PREVERIFY_FAIL =
  '<<<PREVERIFY_JSON>>>\n{"status":"fail","summary":"artifact wrong","tests":"added artifact.test.txt","issues":["artifact.txt content mismatch"]}\n<<<END_PREVERIFY_JSON>>>'

interface Harness {
  engine: InstanceType<typeof import("./engine").Engine>
  repoDir: string
  events: string[]
  prompts: string[]
  sessions: Array<{ id: string; title: string }>
  state: { preverifyReply: string; writeTests: boolean }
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
  const state = { preverifyReply: PREVERIFY_PASS, writeTests: false }
  const events: string[] = []
  const prompts: string[] = []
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
    runPrompt: async (options: { text: string }) => {
      prompts.push(options.text)
      if (options.text.includes("<<<PLAN_JSON>>>")) {
        return result(
          `<<<PLAN_JSON>>>\n${JSON.stringify(plan)}\n<<<END_PLAN_JSON>>>`,
        )
      }
      if (options.text.includes("<<<VERIFY_JSON>>>")) {
        events.push("verify")
        return result(
          '<<<VERIFY_JSON>>>\n{"status":"pass","summary":"artifact exists","issues":[]}\n<<<END_VERIFY_JSON>>>',
        )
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
        return result(state.preverifyReply)
      }
      if (options.text.includes("This is a follow-up on JOB")) {
        const task = engine.tasks[0]
        assert.ok(task?.worktree)
        await writeFile(
          join(task.worktree.workspace, "artifact.txt"),
          "followup\n",
          "utf8",
        )
        return result("SUMMARY: revised artifact.txt")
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

test("an unstructured pre-verification reply fails the gate even when the session succeeded", async () => {
  const harness = await setup(true)
  harness.state.preverifyReply = "SUMMARY: everything is thoroughly tested, trust me"
  try {
    const task = await harness.engine.createTaskNow("Prose preverify", "Write artifact.txt.")
    await waitFor(() => task.status === "failed", "Job did not fail at the preverify gate")
    const preverify = task.subtasks.find((item) => item.id === "preverify")
    assert.ok(preverify)
    assert.equal(preverify.status, "failed")
    assert.match(preverify.error ?? "", /structured/)
    assert.equal(task.verification.status, "skipped")
    assert.deepEqual(harness.events, ["preverify"])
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
    assert.equal((await git(harness.repoDir, "show", "HEAD:artifact.txt")).trim(), "job")
    assert.equal(
      (await git(harness.repoDir, "show", `relay/${task.id}:artifact.txt`)).trim(),
      "followup",
    )
  } finally {
    await harness.cleanup()
  }
})
