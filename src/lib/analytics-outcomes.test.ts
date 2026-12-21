import assert from "node:assert/strict"
import test from "node:test"
import type { Task } from "../../shared/types"
import { buildAnalytics } from "./analytics"

function task(overrides: Partial<Task> = {}): Task {
  return {
    id: "t1",
    seq: 1,
    title: "Job",
    brief: "Brief",
    attachments: [],
    effort: {},
    status: "done",
    createdAt: 1_000,
    startedAt: 2_000,
    finishedAt: 62_000,
    harnessSessionID: null,
    worktree: null,
    plan: null,
    subtasks: [],
    followUps: [],
    verification: {
      status: "passed",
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
    cost: 2,
    tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
    ...overrides,
  }
}

test("outcome analytics compute merge, verification, cost, and intervention metrics", () => {
  const merged = task({
    id: "merged",
    status: "done",
    cost: 2,
    mergedAt: 62_000,
    reviewState: "approved",
    worktree: {
      repoRoot: ".",
      path: ".",
      workspace: ".",
      branch: "relay/a",
      baseBranch: "main",
      status: "merged",
      error: null,
      warning: null,
    },
    subtasks: [
      {
        id: "s1",
        title: "Write",
        instructions: "",
        acceptance: "",
        files: ["src/app.test.ts", "src/app.ts"],
        dependsOn: [],
        status: "done",
        sessionID: null,
        result: null,
        error: null,
        cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
        startedAt: null,
        finishedAt: null,
      },
    ],
    followUps: [
      {
        id: "f1",
        at: 50_000,
        sessionID: "s",
        source: "src",
        text: "follow up",
        status: "done",
        result: null,
        error: null,
        cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
        startedAt: 50_000,
        finishedAt: 60_000,
      },
    ],
  })
  const failed = task({
    id: "failed",
    status: "failed",
    cost: 3,
    mergedAt: null,
    reviewState: null,
    verification: { ...merged.verification, status: "failed" },
  })
  const cancelled = task({
    id: "cancelled",
    status: "cancelled",
    cost: 0,
    reviewState: "rejected",
    verification: { ...merged.verification, status: "skipped" },
  })
  const review = task({
    id: "review",
    status: "review",
    cost: 1,
    reviewState: "pending",
    mergedAt: null,
    verification: { ...merged.verification, status: "passed" },
  })
  const analytics = buildAnalytics([merged, failed, cancelled, review])
  assert.equal(analytics.outcomes.mergedJobs, 1)
  assert.equal(analytics.outcomes.failedJobs, 1)
  assert.equal(analytics.outcomes.cancelledJobs, 1)
  assert.equal(analytics.outcomes.reviewJobs, 1)
  assert.equal(analytics.outcomes.mergeRate, 1 / 3)
  assert.equal(analytics.outcomes.verificationPassRate, 2 / 3)
  assert.equal(analytics.outcomes.costPerMergedJob, 2)
  assert.equal(analytics.outcomes.totalInterventions, 3)
  assert.equal(analytics.outcomes.interventionsPerJob, 0.75)
  assert.equal(analytics.outcomes.testFilesTouched, 1)
  assert.equal(analytics.outcomes.averageTimeToLandMs, 61_000)
})

test("outcome analytics return zeros when no jobs match", () => {
  const analytics = buildAnalytics([])
  assert.equal(analytics.outcomes.mergeRate, 0)
  assert.equal(analytics.outcomes.costPerMergedJob, 0)
  assert.equal(analytics.outcomes.verificationPassRate, 0)
  assert.equal(analytics.outcomes.interventionsPerJob, 0)
  assert.equal(analytics.outcomes.averageTimeToLandMs, 0)
})
