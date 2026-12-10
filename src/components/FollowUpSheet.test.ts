import assert from "node:assert/strict"
import { test } from "node:test"
import type { Task, TaskWorktree } from "../../shared/types"
import { followUpNeedsWorktree } from "./FollowUpSheet"

const worktree: TaskWorktree = {
  repoRoot: "C:/repo",
  path: "C:/repo/.relay/worktrees/t1",
  workspace: "C:/repo/.relay/worktrees/t1",
  branch: "relay/t1",
  baseBranch: "main",
  status: "active",
  error: null,
  warning: null,
}

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "t1",
    seq: 1,
    title: "Job",
    brief: "Brief",
    attachments: [],
    effort: {},
    status: "done",
    createdAt: 0,
    startedAt: null,
    finishedAt: null,
    harnessSessionID: null,
    worktree: null,
    plan: null,
    subtasks: [],
    followUps: [],
    verification: {
      status: "skipped",
      sessionID: null,
      summary: null,
      error: null,
      cost: 0,
      tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
      startedAt: null,
      finishedAt: null,
    },
    summary: null,
    error: null,
    logs: [],
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
    ...overrides,
  }
}

test("a job with a worktree never needs one", () => {
  assert.equal(followUpNeedsWorktree(makeTask({ worktree }), false), false)
})

test("a merged worktree needs no confirmation because Relay creates a fresh one", () => {
  assert.equal(
    followUpNeedsWorktree(makeTask({ worktree: { ...worktree, status: "merged" } }), false),
    false,
  )
  assert.equal(followUpNeedsWorktree(makeTask(), false), true)
})

test("an expired worktree needs no confirmation because Relay creates a fresh one", () => {
  assert.equal(
    followUpNeedsWorktree(makeTask({ worktree: { ...worktree, status: "expired" } }), false),
    false,
  )
  assert.equal(followUpNeedsWorktree(makeTask(), false), true)
})

test("a merged worktree on a quick-shot job needs no confirmation for a full follow-up", () => {
  assert.equal(
    followUpNeedsWorktree(
      makeTask({ quickShot: true, worktree: { ...worktree, status: "merged" } }),
      false,
    ),
    false,
  )
})

test("a normal job without a worktree needs one", () => {
  assert.equal(followUpNeedsWorktree(makeTask(), false), true)
})

test("a quick-shot follow-up never needs a worktree", () => {
  assert.equal(followUpNeedsWorktree(makeTask(), true), false)
})

test("a quick-shot job needs a worktree for a full follow-up", () => {
  assert.equal(followUpNeedsWorktree(makeTask({ quickShot: true }), false), true)
})

test("a quick-shot follow-up on a quick-shot job needs no worktree", () => {
  assert.equal(followUpNeedsWorktree(makeTask({ quickShot: true }), true), false)
})

test("a quick-shot job with a worktree needs no new worktree", () => {
  assert.equal(followUpNeedsWorktree(makeTask({ quickShot: true, worktree }), false), false)
})

test("no selected job needs no worktree", () => {
  assert.equal(followUpNeedsWorktree(null, false), false)
})
