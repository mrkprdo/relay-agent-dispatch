import assert from "node:assert/strict"
import test from "node:test"
import type { Task, TaskWorktree } from "../shared/types"
import {
  WORKTREE_EXPIRY_MS,
  lastTaskActivityMs,
  selectExpiredWorktrees,
} from "./worktree-expiry"

function worktree(status: TaskWorktree["status"], branch: string): TaskWorktree {
  return {
    repoRoot: "C:\\repo",
    path: `C:\\worktrees\\${branch}`,
    workspace: `C:\\worktrees\\${branch}`,
    branch,
    baseBranch: "main",
    status,
    error: null,
    warning: null,
    baseCommit: "base",
    headCommit: "head",
    diffFiles: null,
    diffAdditions: null,
    diffDeletions: null,
  }
}

function task(fields: {
  id: string
  status: Task["status"]
  createdAt?: number
  startedAt?: number | null
  finishedAt?: number | null
  worktree?: TaskWorktree | null
  subtaskTimes?: Array<{ startedAt: number | null; finishedAt: number | null }>
  followUpTimes?: Array<{
    at: number
    startedAt: number
    finishedAt: number | null
  }>
  logTimes?: number[]
}): Task {
  const emptyTokens = { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 }
  return {
    id: fields.id,
    seq: 1,
    title: fields.id,
    brief: "brief",
    attachments: [],
    effort: {},
    status: fields.status,
    createdAt: fields.createdAt ?? 0,
    startedAt: fields.startedAt ?? null,
    finishedAt: fields.finishedAt ?? null,
    harnessSessionID: null,
    worktree: fields.worktree ?? null,
    plan: null,
    subtasks: (fields.subtaskTimes ?? []).map((times, index) => ({
      id: `sub_${index}`,
      title: "subtask",
      instructions: "",
      acceptance: "",
      files: [],
      dependsOn: [],
      status: "done" as const,
      sessionID: null,
      result: null,
      error: null,
      cost: 0,
      tokens: emptyTokens,
      startedAt: times.startedAt,
      finishedAt: times.finishedAt,
    })),
    followUps: (fields.followUpTimes ?? []).map((times, index) => ({
      id: `fu_${index}`,
      at: times.at,
      sessionID: "ses_1",
      source: "test",
      text: "follow up",
      status: "done" as const,
      result: null,
      error: null,
      cost: 0,
      tokens: emptyTokens,
      startedAt: times.startedAt,
      finishedAt: times.finishedAt,
    })),
    verification: {
      status: "skipped",
      sessionID: null,
      summary: null,
      error: null,
      cost: 0,
      tokens: emptyTokens,
      startedAt: null,
      finishedAt: null,
    },
    summary: null,
    error: null,
    logs: (fields.logTimes ?? []).map((at, index) => ({
      id: `log_${index}`,
      at,
      level: "info" as const,
      message: "log",
    })),
    cost: 0,
    tokens: emptyTokens,
  }
}

test("WORKTREE_EXPIRY_MS equals one day in milliseconds", () => {
  assert.equal(WORKTREE_EXPIRY_MS, 86400000)
  assert.equal(WORKTREE_EXPIRY_MS, 24 * 60 * 60 * 1000)
})

test("lastTaskActivityMs returns the max task timestamp", () => {
  const record = task({
    id: "tsk_activity_task",
    status: "done",
    createdAt: 100,
    startedAt: 200,
    finishedAt: 300,
  })
  assert.equal(lastTaskActivityMs(record), 300)
})

test("lastTaskActivityMs returns the max subtask timestamp", () => {
  const record = task({
    id: "tsk_activity_subtask",
    status: "done",
    createdAt: 100,
    finishedAt: 300,
    subtaskTimes: [{ startedAt: 250, finishedAt: 400 }],
  })
  assert.equal(lastTaskActivityMs(record), 400)
})

test("lastTaskActivityMs returns the max follow-up timestamp", () => {
  const record = task({
    id: "tsk_activity_followup",
    status: "done",
    createdAt: 100,
    finishedAt: 300,
    followUpTimes: [{ at: 500, startedAt: 450, finishedAt: 550 }],
  })
  assert.equal(lastTaskActivityMs(record), 550)
})

test("lastTaskActivityMs returns the max log timestamp", () => {
  const record = task({
    id: "tsk_activity_log",
    status: "done",
    createdAt: 100,
    finishedAt: 300,
    logTimes: [200, 700, 400],
  })
  assert.equal(lastTaskActivityMs(record), 700)
})

test("lastTaskActivityMs ignores null timestamps and returns a number", () => {
  const record = task({
    id: "tsk_activity_null",
    status: "done",
    createdAt: 42,
    startedAt: null,
    finishedAt: null,
    subtaskTimes: [{ startedAt: null, finishedAt: null }],
  })
  assert.equal(lastTaskActivityMs(record), 42)
})

test("selectExpiredWorktrees selects old done failed and cancelled tasks only", () => {
  const now = 10 * WORKTREE_EXPIRY_MS
  const old = now - WORKTREE_EXPIRY_MS - 1
  const doneWorktree = worktree("ready", "relay/tsk_done_old")
  const failedWorktree = worktree("failed", "relay/tsk_failed_old")
  const cancelledWorktree = worktree("active", "relay/tsk_cancelled_old")
  const runningWorktree = worktree("active", "relay/tsk_running_old")
  const queuedWorktree = worktree("active", "relay/tsk_queued_old")
  const planningWorktree = worktree("active", "relay/tsk_planning_old")
  const reviewingWorktree = worktree("active", "relay/tsk_reviewing_old")
  const recentWorktree = worktree("ready", "relay/tsk_done_recent")
  const tasks = [
    task({ id: "tsk_done_old", status: "done", createdAt: old, worktree: doneWorktree }),
    task({
      id: "tsk_failed_old",
      status: "failed",
      createdAt: old,
      worktree: failedWorktree,
    }),
    task({
      id: "tsk_cancelled_old",
      status: "cancelled",
      createdAt: old,
      worktree: cancelledWorktree,
    }),
    task({
      id: "tsk_running_old",
      status: "running",
      createdAt: old,
      worktree: runningWorktree,
    }),
    task({
      id: "tsk_queued_old",
      status: "queued",
      createdAt: old,
      worktree: queuedWorktree,
    }),
    task({
      id: "tsk_planning_old",
      status: "planning",
      createdAt: old,
      worktree: planningWorktree,
    }),
    task({
      id: "tsk_reviewing_old",
      status: "reviewing",
      createdAt: old,
      worktree: reviewingWorktree,
    }),
    task({
      id: "tsk_done_recent",
      status: "done",
      createdAt: now - 1000,
      worktree: recentWorktree,
    }),
    task({ id: "tsk_done_no_worktree", status: "done", createdAt: old, worktree: null }),
  ]
  const selected = selectExpiredWorktrees(tasks, now)
  assert.deepEqual(selected, [doneWorktree, failedWorktree, cancelledWorktree])
})

test("selectExpiredWorktrees excludes merged and expired worktrees", () => {
  const now = 10 * WORKTREE_EXPIRY_MS
  const old = now - WORKTREE_EXPIRY_MS - 1
  const merged = worktree("merged", "relay/tsk_merged_old")
  const expired = worktree("expired", "relay/tsk_expired_old")
  const tasks = [
    task({ id: "tsk_merged_old", status: "done", createdAt: old, worktree: merged }),
    task({ id: "tsk_expired_old", status: "done", createdAt: old, worktree: expired }),
  ]
  assert.deepEqual(selectExpiredWorktrees(tasks, now), [])
})

test("selectExpiredWorktrees respects the one day boundary from recent activity", () => {
  const now = 10 * WORKTREE_EXPIRY_MS
  const boundaryWorktree = worktree("ready", "relay/tsk_boundary")
  const recentLogWorktree = worktree("ready", "relay/tsk_recent_log")
  const recentSubtaskWorktree = worktree("ready", "relay/tsk_recent_subtask")
  const tasks = [
    task({
      id: "tsk_boundary",
      status: "done",
      createdAt: now - WORKTREE_EXPIRY_MS,
      worktree: boundaryWorktree,
    }),
    task({
      id: "tsk_recent_log",
      status: "done",
      createdAt: now - WORKTREE_EXPIRY_MS - 1000,
      worktree: recentLogWorktree,
      logTimes: [now - WORKTREE_EXPIRY_MS + 1],
    }),
    task({
      id: "tsk_recent_subtask",
      status: "failed",
      createdAt: now - WORKTREE_EXPIRY_MS - 1000,
      worktree: recentSubtaskWorktree,
      subtaskTimes: [{ startedAt: now - 5000, finishedAt: now - 4000 }],
    }),
  ]
  assert.deepEqual(selectExpiredWorktrees(tasks, now), [boundaryWorktree])
})

test("selectExpiredWorktrees returns an empty list for no tasks", () => {
  assert.deepEqual(selectExpiredWorktrees([], Date.now()), [])
})
