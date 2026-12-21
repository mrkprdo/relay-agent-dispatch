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

test("verification failures fail the job and leave the branch unmerged", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "relay-engine-verification-"))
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
    state.settings.maxConcurrentJobs = 1
    state.settings.harnessModel = { providerID: "test-harness", id: "harness-model" }
    state.settings.harnessEffort = null
    state.settings.subagentModel = { providerID: "test-subagent", id: "subagent-model" }
    state.settings.subagentEffort = null
    state.settings.verifierModel = { providerID: "test-verifier", id: "verifier-model" }
    state.settings.verifierEffort = null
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
  let verifyRuns = 0
  const events: string[] = []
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
    createSession: async () => ({ id: `ses_engine_verify_${++session}` }),
    runPrompt: async (options: { text: string }) => {
      if (options.text.includes("<<<PLAN_JSON>>>")) {
        return result(
          `<<<PLAN_JSON>>>\n${JSON.stringify(plan)}\n<<<END_PLAN_JSON>>>`,
        )
      }
      if (options.text.includes("This is a follow-up on JOB")) {
        const task = engine.tasks.find((item) =>
          options.text.includes(`JOB #${item.seq}:`),
        )
        assert.ok(task?.worktree)
        await writeFile(
          join(task.worktree.workspace, "artifact.txt"),
          "follow-up\n",
          "utf8",
        )
        return result("SUMMARY: changed the artifact")
      }
      if (options.text.includes("You are subagent s1")) {
        const task = engine.tasks.find((item) =>
          options.text.includes(`JOB #${item.seq}:`),
        )
        assert.ok(task?.worktree)
        await writeFile(
          join(task.worktree.workspace, "artifact.txt"),
          `job-${task.seq}\n`,
          "utf8",
        )
        return result("SUMMARY: wrote the artifact")
      }
      if (options.text.includes("<<<VERIFY_JSON>>>")) {
        events.push("verify")
        verifyRuns += 1
        return result(
          verifyRuns === 1
            ? '<<<VERIFY_JSON>>>\n{"status":"pass","summary":"artifact exists","issues":[]}\n<<<END_VERIFY_JSON>>>'
            : '<<<VERIFY_JSON>>>\n{"status":"fail","summary":"the artifact does not match","issues":["artifact mismatch"]}\n<<<END_VERIFY_JSON>>>',
        )
      }
      if (options.text.includes("<<<PREVERIFY_JSON>>>")) {
        events.push("preverify")
        return result(
          '<<<PREVERIFY_JSON>>>\n{"status":"pass","summary":"artifact checked","tests":"added artifact.test.txt","issues":[]}\n<<<END_PREVERIFY_JSON>>>',
        )
      }
      throw new Error(`Unexpected prompt: ${options.text.slice(0, 80)}`)
    },
  } as unknown as Runtime

  const engine = new Engine(store, runtime, projectKey(repoDir))
  try {
    const first = await engine.createTaskNow("First job", "Write artifact.txt.")
    await waitFor(() => first.status === "done", "First job did not finish")
    assert.equal(first.verification.status, "passed")
    assert.deepEqual(first.harnessUsage?.model, {
      providerID: "test-harness",
      id: "harness-model",
    })
    assert.deepEqual(first.subtasks.find((item) => item.id === "s1")?.model, {
      providerID: "test-subagent",
      id: "subagent-model",
    })
    assert.deepEqual(first.verification.model, {
      providerID: "test-verifier",
      id: "verifier-model",
    })
    assert.equal(first.worktree?.status, "merged")
    const preverify = first.subtasks.find((item) => item.id === "preverify")
    assert.ok(preverify)
    assert.deepEqual(preverify.model, {
      providerID: "test-subagent",
      id: "subagent-model",
    })
    assert.equal(preverify.status, "done")
    assert.equal(preverify.agentId, "qa")
    assert.deepEqual(preverify.dependsOn, ["s1"])
    assert.ok(
      events.indexOf("preverify") >= 0 &&
        events.indexOf("preverify") < events.indexOf("verify"),
      `expected preverify before verify, events: ${events.join(",")}`,
    )

    await engine.followUpTask(
      first.id,
      first.subtasks[0]!.sessionID!,
      "Make it different.",
    )
    await waitFor(() => first.status === "failed", "Follow-up did not fail the job")
    assert.equal(first.followUps[0]?.status, "done")
    assert.deepEqual(first.followUps[0]?.model, {
      providerID: "test-subagent",
      id: "subagent-model",
    })
    assert.equal(first.verification.status, "failed")
    assert.equal(first.worktree?.status, "ready")
    assert.equal(first.worktree?.error, "Verification failed; left unmerged for review")
    assert.match(first.error ?? "", /Verification failed after the follow-up/)
    assert.match(first.summary ?? "", /artifact does not match/)
    assert.equal((await git(repoDir, "show", "HEAD:artifact.txt")).trim(), "job-1")
    assert.equal(
      (await git(repoDir, "show", `relay/${first.id}:artifact.txt`)).trim(),
      "follow-up",
    )

    const second = await engine.createTaskNow("Second job", "Write artifact.txt.")
    await waitFor(
      () => second.status === "failed",
      "Verification failure did not fail the job",
    )
    assert.equal(second.verification.status, "failed")
    assert.match(second.error ?? "", /Verification failed/)
    assert.equal(second.worktree?.status, "ready")
    assert.equal(second.worktree?.error, "Verification failed; left unmerged for review")
    assert.equal((await git(repoDir, "show", "HEAD:artifact.txt")).trim(), "job-1")
    assert.equal(
      (await git(repoDir, "show", `relay/${second.id}:artifact.txt`)).trim(),
      "job-2",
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
