import assert from "node:assert/strict"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import type { TaskWorktree } from "../shared/types"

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

    await writeFile(
      join(dataDir, "state.json"),
      JSON.stringify({
        projects: {
          [projectKey(projectPath)]: {
            path: projectPath,
            tasks: [merged, failed, unverified, conflicted],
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
    assert.deepEqual(store.state.orphanedSessionIDs, ["ses_merge"])
  } finally {
    await rm(dataDir, { recursive: true, force: true })
  }
})
