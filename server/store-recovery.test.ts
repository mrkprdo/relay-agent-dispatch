import assert from "node:assert/strict"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import type { Task, TaskWorktree } from "../shared/types"

test("recovers legacy worktree fields and failed verifications on load", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "relay-store-recovery-"))
  try {
    process.env.RELAY_DATA_DIR = dataDir
    const { createTask, projectKey, Store } = await import("./store")
    const projectPath = join(dataDir, "repo")

    const merged = createTask(1, "Merged legacy job", "brief")
    merged.status = "done"
    merged.worktree = {
      repoRoot: projectPath,
      path: join(dataDir, "worktree-merged"),
      workspace: join(dataDir, "worktree-merged"),
      branch: "relay/tsk_merged",
      baseBranch: "main",
      mergeStatus: "merged",
      mergeError: null,
      mergeSessionID: "ses_merge",
    } as unknown as TaskWorktree

    const failed = createTask(2, "Failed legacy job", "brief")
    failed.status = "failed"
    failed.worktree = {
      repoRoot: projectPath,
      path: join(dataDir, "worktree-failed"),
      workspace: join(dataDir, "worktree-failed"),
      branch: "relay/tsk_failed",
      baseBranch: "main",
      mergeStatus: "failed",
      mergeError: "Main tree was dirty",
      mergeSessionID: null,
    } as unknown as TaskWorktree

    const conflicted = createTask(4, "Done conflicted job", "brief")
    conflicted.status = "done"
    conflicted.worktree = {
      repoRoot: projectPath,
      path: join(dataDir, "worktree-conflicted"),
      workspace: join(dataDir, "worktree-conflicted"),
      branch: "relay/tsk_conflicted",
      baseBranch: "main",
      status: "failed",
      error: "Merge conflicts in DESIGN.md",
      warning: null,
    }

    const unverified = createTask(3, "Done unverified job", "brief")
    unverified.status = "done"
    unverified.verification.status = "failed"
    unverified.verification.error = "artifact mismatch"
    unverified.worktree = {
      repoRoot: projectPath,
      path: join(dataDir, "worktree-unverified"),
      workspace: join(dataDir, "worktree-unverified"),
      branch: "relay/tsk_unverified",
      baseBranch: "main",
      status: "ready",
      error: "Verification failed; left unmerged for review",
    } as unknown as TaskWorktree

    const modelTask = createTask(5, "Model usage job", "brief")
    modelTask.status = "done"
    modelTask.harnessUsage = {
      cost: 1,
      tokens: { input: 10, output: 5, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
      model: { providerID: "  openai  ", id: "  gpt-x  ", variant: "  high  ", label: "  GPT X  " },
    }
    modelTask.reconUsage = {
      cost: 0.2,
      tokens: { input: 3, output: 1, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
      model: { providerID: "anthropic", id: "claude-y" },
    }
    modelTask.verification.model = {
      providerID: "google",
      id: "gemini-z",
      variant: "low",
      label: "Gemini Z",
    }
    modelTask.subtasks.push({
      id: "sub_model",
      title: "Model subtask",
      instructions: "Do work",
      acceptance: "Done",
      files: [],
      dependsOn: [],
      status: "done",
      sessionID: "ses_model",
      result: null,
      error: null,
      cost: 0.5,
      tokens: { input: 7, output: 2, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
      model: { providerID: "openai", id: "gpt-x", variant: "high" },
      startedAt: null,
      finishedAt: null,
    } as Task["subtasks"][number])
    modelTask.followUps.push({
      id: "fu_model",
      at: 1,
      sessionID: "ses_model",
      source: "test",
      text: "Again?",
      status: "done",
      result: null,
      error: null,
      cost: 0.1,
      tokens: { input: 2, output: 1, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
      model: { providerID: "anthropic", id: "claude-y", label: "Claude Y" },
      startedAt: 1,
      finishedAt: 2,
    } as Task["followUps"][number])

    const badModelTask = createTask(6, "Bad model job", "brief")
    badModelTask.status = "done"
    badModelTask.harnessUsage = {
      cost: 1,
      tokens: { input: 10, output: 5, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
      model: { providerID: "  ", id: "gpt-x" },
    } as unknown as Task["harnessUsage"]
    badModelTask.reconUsage = {
      cost: 0.2,
      tokens: { input: 3, output: 1, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
      model: 42,
    } as unknown as Task["reconUsage"]
    badModelTask.verification.model = ["openai", "gpt-x"] as unknown as Task["verification"]["model"]
    badModelTask.subtasks.push({
      id: "sub_bad",
      title: "Bad model subtask",
      instructions: "Do work",
      acceptance: "Done",
      files: [],
      dependsOn: [],
      status: "done",
      sessionID: "ses_bad",
      result: null,
      error: null,
      cost: 0.5,
      tokens: { input: 7, output: 2, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
      model: "gpt-x",
      startedAt: null,
      finishedAt: null,
    } as unknown as Task["subtasks"][number])
    badModelTask.followUps.push({
      id: "fu_bad",
      at: 1,
      sessionID: "ses_bad",
      source: "test",
      text: "Again?",
      status: "done",
      result: null,
      error: null,
      cost: 0.1,
      tokens: { input: 2, output: 1, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
      model: { providerID: "openai" },
      startedAt: 1,
      finishedAt: 2,
    } as unknown as Task["followUps"][number])

    const legacyTask = createTask(7, "Legacy model job", "brief")
    legacyTask.status = "done"
    legacyTask.harnessUsage = {
      cost: 1,
      tokens: { input: 10, output: 5, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
    }
    legacyTask.subtasks.push({
      id: "sub_legacy",
      title: "Legacy subtask",
      instructions: "Do work",
      acceptance: "Done",
      files: [],
      dependsOn: [],
      status: "done",
      sessionID: "ses_legacy",
      result: null,
      error: null,
      cost: 0.5,
      tokens: { input: 7, output: 2, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
      startedAt: null,
      finishedAt: null,
    } as Task["subtasks"][number])
    legacyTask.followUps.push({
      id: "fu_legacy",
      at: 1,
      sessionID: "ses_legacy",
      source: "test",
      text: "Again?",
      status: "done",
      result: null,
      error: null,
      cost: 0.1,
      tokens: { input: 2, output: 1, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
      startedAt: 1,
      finishedAt: 2,
    } as Task["followUps"][number])

    await writeFile(
      join(dataDir, "state.json"),
      JSON.stringify({
        projects: {
          [projectKey(projectPath)]: {
            path: projectPath,
            tasks: [merged, failed, unverified, conflicted, modelTask, badModelTask, legacyTask],
            project: null,
            runner: { running: false, currentTaskID: null, paused: false },
            lastActiveAt: 1,
          },
        },
      }),
      "utf8",
    )

    const store = await Store.load()
    const tasks = store.record(projectPath)?.tasks ?? []
    assert.equal(tasks[0]?.worktree?.status, "ready")
    assert.equal(tasks[0]?.worktree?.error, null)
    assert.equal(tasks[1]?.worktree?.status, "failed")
    assert.equal(tasks[1]?.worktree?.error, "Main tree was dirty")
    assert.equal(tasks[2]?.status, "failed")
    assert.equal(
      tasks[2]?.error,
      "Verification failed; the branch is left unmerged for review.",
    )
    assert.equal(tasks[3]?.status, "failed")
    assert.equal(
      tasks[3]?.error,
      "Handoff failed: Merge conflicts in DESIGN.md; the branch is left unmerged for review.",
    )
    assert.equal("mergeStatus" in (tasks[0]?.worktree ?? {}), false)
    assert.equal("mergeError" in (tasks[0]?.worktree ?? {}), false)
    assert.equal("mergeSessionID" in (tasks[0]?.worktree ?? {}), false)
    assert.deepEqual(tasks[4]?.harnessUsage?.model, {
      providerID: "openai",
      id: "gpt-x",
      variant: "high",
      label: "GPT X",
    })
    assert.deepEqual(tasks[4]?.reconUsage?.model, { providerID: "anthropic", id: "claude-y" })
    assert.deepEqual(tasks[4]?.verification.model, {
      providerID: "google",
      id: "gemini-z",
      variant: "low",
      label: "Gemini Z",
    })
    assert.deepEqual(tasks[4]?.subtasks[0]?.model, {
      providerID: "openai",
      id: "gpt-x",
      variant: "high",
    })
    assert.deepEqual(tasks[4]?.followUps[0]?.model, {
      providerID: "anthropic",
      id: "claude-y",
      label: "Claude Y",
    })
    assert.equal(tasks[5]?.harnessUsage?.model, null)
    assert.equal(tasks[5]?.reconUsage?.model, null)
    assert.equal(tasks[5]?.verification.model, null)
    assert.equal(tasks[5]?.subtasks[0]?.model, null)
    assert.equal(tasks[5]?.followUps[0]?.model, null)
    assert.equal(tasks[6]?.harnessUsage?.model, null)
    assert.equal(tasks[6]?.verification.model, null)
    assert.equal(tasks[6]?.subtasks[0]?.model, null)
    assert.equal(tasks[6]?.followUps[0]?.model, null)
    assert.deepEqual(store.state.orphanedSessionIDs, ["ses_merge"])
  } finally {
    await rm(dataDir, { recursive: true, force: true })
  }
})
