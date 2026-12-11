import assert from "node:assert/strict"
import { test } from "node:test"
import type {
  FollowUp,
  ModelChoice,
  Subtask,
  Task,
  TokenUsage,
} from "../../shared/types"
import { buildAnalytics } from "./analytics"

const modelA: ModelChoice = { providerID: "openai", id: "gpt-5" }
const modelB: ModelChoice = { providerID: "anthropic", id: "claude-y" }

function dayDate(day: number, hour = 12): number {
  return new Date(2026, 0, day, hour).getTime()
}

function tokens(input: number, output = 0, extra: Partial<TokenUsage> = {}): TokenUsage {
  return { input, output, reasoning: 0, cacheRead: 0, cacheWrite: 0, ...extra }
}

function makeSubtask(overrides: Partial<Subtask> = {}): Subtask {
  return {
    id: "s1",
    title: "Subtask",
    instructions: "Do work.",
    acceptance: "Work passes.",
    files: [],
    dependsOn: [],
    status: "done",
    sessionID: "session-s1",
    result: null,
    error: null,
    cost: 0,
    tokens: tokens(0),
    startedAt: null,
    finishedAt: null,
    ...overrides,
  }
}

function makeFollowUp(overrides: Partial<FollowUp> = {}): FollowUp {
  return {
    id: "f1",
    at: dayDate(1),
    sessionID: "session-f1",
    source: "user",
    text: "Follow up.",
    status: "done",
    result: null,
    error: null,
    cost: 0,
    tokens: tokens(0),
    startedAt: dayDate(1),
    finishedAt: null,
    ...overrides,
  }
}

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "t1",
    seq: 1,
    title: "Job",
    brief: "Brief.",
    attachments: [],
    effort: {},
    status: "done",
    createdAt: dayDate(1),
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
      tokens: tokens(0),
      startedAt: null,
      finishedAt: null,
    },
    summary: null,
    error: null,
    logs: [],
    cost: 0,
    tokens: tokens(0),
    ...overrides,
  }
}

test("buildAnalytics gives zero totals and empty rows for an empty task list", () => {
  const analytics = buildAnalytics([])
  assert.deepEqual(analytics.totals, {
    tokens: tokens(0),
    totalTokens: 0,
    cost: 0,
    jobCount: 0,
    eventCount: 0,
    leafEventCount: 0,
    residualEventCount: 0,
  })
  assert.deepEqual(analytics.perDay, [])
  assert.deepEqual(analytics.perJob, [])
  assert.deepEqual(analytics.perModel, [])
  assert.deepEqual(analytics.events, [])
})

test("buildAnalytics counts only input and output tokens in token totals", () => {
  const usage = tokens(10, 5, { reasoning: 99, cacheRead: 40, cacheWrite: 8 })
  const task = makeTask({
    tokens: usage,
    cost: 2,
    subtasks: [makeSubtask({ tokens: usage, cost: 2, finishedAt: dayDate(2) })],
  })
  const analytics = buildAnalytics([task])
  assert.equal(analytics.totals.totalTokens, 15)
  assert.deepEqual(analytics.totals.tokens, usage)
  assert.equal(analytics.perJob[0]?.totalTokens, 15)
  assert.equal(analytics.perModel[0]?.totalTokens, 15)
  assert.equal(analytics.totals.residualEventCount, 0)
})

test("buildAnalytics fills zero gap rows between the first and last day", () => {
  const first = makeTask({
    id: "t1",
    seq: 1,
    createdAt: dayDate(1),
    tokens: tokens(100),
    cost: 1,
    subtasks: [
      makeSubtask({ id: "s1", tokens: tokens(100), cost: 1, finishedAt: dayDate(1) }),
    ],
  })
  const last = makeTask({
    id: "t2",
    seq: 2,
    createdAt: dayDate(4),
    finishedAt: dayDate(4),
    tokens: tokens(50),
    cost: 0.5,
    subtasks: [
      makeSubtask({ id: "s2", tokens: tokens(50), cost: 0.5, finishedAt: dayDate(4) }),
    ],
  })
  const analytics = buildAnalytics([last, first])
  assert.deepEqual(
    analytics.perDay.map((row) => row.date),
    ["2026-01-01", "2026-01-02", "2026-01-03", "2026-01-04"],
  )
  assert.deepEqual(
    analytics.perDay.map((row) => row.totalTokens),
    [100, 0, 0, 50],
  )
  assert.deepEqual(
    analytics.perDay.map((row) => row.jobCount),
    [1, 0, 0, 1],
  )
  assert.deepEqual(
    analytics.perDay.map((row) => row.activeJobCount),
    [1, 0, 0, 1],
  )
  assert.deepEqual(analytics.perDay[1]?.tokens, tokens(0))
})

test("buildAnalytics gives creation day rows for a job with no usage", () => {
  const analytics = buildAnalytics([
    makeTask({ id: "t1", createdAt: dayDate(2) }),
    makeTask({ id: "t2", seq: 2, createdAt: dayDate(5) }),
  ])
  assert.deepEqual(
    analytics.perDay.map((row) => row.date),
    ["2026-01-02", "2026-01-03", "2026-01-04", "2026-01-05"],
  )
  assert.deepEqual(
    analytics.perDay.map((row) => row.jobCount),
    [1, 0, 0, 1],
  )
  assert.deepEqual(
    analytics.perDay.map((row) => row.totalTokens),
    [0, 0, 0, 0],
  )
  assert.equal(analytics.perJob.length, 2)
  assert.equal(analytics.perJob[0]?.totalTokens, 0)
  assert.deepEqual(analytics.perModel, [])
})

test("buildAnalytics adds a residual Unknown event for tokens beyond leaf totals", () => {
  const task = makeTask({
    tokens: tokens(100, 50),
    cost: 3,
    createdAt: dayDate(1),
    finishedAt: dayDate(3),
    subtasks: [
      makeSubtask({
        tokens: tokens(60, 40),
        cost: 1,
        model: modelA,
        finishedAt: dayDate(2),
      }),
    ],
  })
  const analytics = buildAnalytics([task])
  const residual = analytics.events.find((event) => event.source === "residual")
  assert.ok(residual)
  assert.equal(residual.model, "Unknown")
  assert.equal(residual.modelChoice, null)
  assert.deepEqual(residual.tokens, tokens(40, 10))
  assert.equal(residual.totalTokens, 50)
  assert.equal(residual.cost, 2)
  assert.equal(residual.date, "2026-01-03")
  assert.equal(analytics.totals.totalTokens, 150)
  assert.equal(analytics.totals.leafEventCount, 1)
  assert.equal(analytics.totals.residualEventCount, 1)
  assert.equal(analytics.perJob[0]?.totalTokens, 150)
  assert.equal(analytics.perJob[0]?.leafEventCount, 1)
  assert.equal(analytics.perJob[0]?.residualEventCount, 1)
  const unknown = analytics.perModel.find((row) => row.model === "Unknown")
  assert.ok(unknown)
  assert.equal(unknown.totalTokens, 50)
  assert.equal(unknown.cost, 2)
  assert.equal(unknown.jobCount, 1)
  assert.equal(unknown.eventCount, 1)
  assert.equal(unknown.leafEventCount, 0)
  assert.equal(unknown.residualEventCount, 1)
  const dayThree = analytics.perDay.find((row) => row.date === "2026-01-03")
  assert.equal(dayThree?.totalTokens, 50)
  assert.equal(dayThree?.jobCount, 0)
})

test("buildAnalytics groups leaf events by model with distinct job and event counts", () => {
  const taskA = makeTask({
    id: "t1",
    seq: 1,
    tokens: tokens(180),
    cost: 1.8,
    subtasks: [
      makeSubtask({
        id: "s1",
        tokens: tokens(100),
        cost: 1,
        model: modelA,
        finishedAt: dayDate(1),
      }),
    ],
    followUps: [
      makeFollowUp({
        tokens: tokens(50),
        cost: 0.5,
        model: modelA,
        startedAt: dayDate(1),
        finishedAt: dayDate(1),
      }),
    ],
    verification: {
      status: "passed",
      sessionID: "session-v1",
      summary: null,
      error: null,
      cost: 0.3,
      tokens: tokens(30),
      model: modelB,
      startedAt: dayDate(1),
      finishedAt: dayDate(1),
    },
  })
  const taskB = makeTask({
    id: "t2",
    seq: 2,
    tokens: tokens(70),
    cost: 0.7,
    subtasks: [
      makeSubtask({
        id: "s2",
        tokens: tokens(70),
        cost: 0.7,
        model: modelA,
        finishedAt: dayDate(2),
      }),
    ],
  })
  const taskC = makeTask({
    id: "t3",
    seq: 3,
    tokens: tokens(10),
    cost: 0.1,
    subtasks: [
      makeSubtask({
        id: "s3",
        tokens: tokens(10),
        cost: 0.1,
        model: null,
        finishedAt: dayDate(2),
      }),
    ],
  })
  const analytics = buildAnalytics([taskA, taskB, taskC])
  assert.deepEqual(
    analytics.perModel.map((row) => row.model),
    ["openai/gpt-5", "anthropic/claude-y", "Unknown"],
  )
  const first = analytics.perModel[0]
  assert.ok(first)
  assert.equal(first.totalTokens, 220)
  assert.equal(first.jobCount, 2)
  assert.equal(first.eventCount, 3)
  assert.equal(first.leafEventCount, 3)
  assert.deepEqual(first.modelChoice, modelA)
  assert.equal(first.providerID, "openai")
  assert.equal(first.modelID, "gpt-5")
  const second = analytics.perModel[1]
  assert.ok(second)
  assert.equal(second.totalTokens, 30)
  assert.equal(second.jobCount, 1)
  assert.equal(second.leafEventCount, 1)
  const unknown = analytics.perModel[2]
  assert.ok(unknown)
  assert.equal(unknown.totalTokens, 10)
  assert.equal(unknown.leafEventCount, 1)
  assert.equal(unknown.residualEventCount, 0)
})

test("buildAnalytics sorts perJob and perModel rows by total tokens high to low", () => {
  const big = makeTask({
    id: "t-big",
    seq: 3,
    createdAt: dayDate(1),
    tokens: tokens(300),
    subtasks: [
      makeSubtask({
        id: "s-big",
        tokens: tokens(300),
        model: { providerID: "openai", id: "model-m" },
        finishedAt: dayDate(1),
      }),
    ],
  })
  const middleNewer = makeTask({
    id: "t-mid-new",
    seq: 2,
    createdAt: dayDate(3),
    tokens: tokens(100),
    subtasks: [
      makeSubtask({
        id: "s-mid-new",
        tokens: tokens(100),
        model: { providerID: "openai", id: "model-z" },
        finishedAt: dayDate(3),
      }),
    ],
  })
  const middleOlder = makeTask({
    id: "t-mid-old",
    seq: 1,
    createdAt: dayDate(2),
    tokens: tokens(100),
    subtasks: [
      makeSubtask({
        id: "s-mid-old",
        tokens: tokens(100),
        model: { providerID: "openai", id: "model-a" },
        finishedAt: dayDate(2),
      }),
    ],
  })
  const small = makeTask({
    id: "t-small",
    seq: 4,
    createdAt: dayDate(4),
    tokens: tokens(10),
    subtasks: [
      makeSubtask({
        id: "s-small",
        tokens: tokens(10),
        model: { providerID: "openai", id: "model-s" },
        finishedAt: dayDate(4),
      }),
    ],
  })
  const analytics = buildAnalytics([small, middleOlder, big, middleNewer])
  assert.deepEqual(
    analytics.perJob.map((row) => row.taskId),
    ["t-big", "t-mid-new", "t-mid-old", "t-small"],
  )
  assert.deepEqual(
    analytics.perModel.map((row) => row.model),
    ["openai/model-m", "openai/model-a", "openai/model-z", "openai/model-s"],
  )
})

test("buildAnalytics dates leaf events from finishedAt then startedAt then task dates", () => {
  const task = makeTask({
    createdAt: dayDate(1),
    finishedAt: dayDate(10),
    tokens: tokens(150),
    cost: 1.5,
    reconUsage: { cost: 0.1, tokens: tokens(10), model: modelB },
    harnessUsage: { cost: 0.2, tokens: tokens(20), model: modelA },
    subtasks: [
      makeSubtask({
        tokens: tokens(30),
        cost: 0.3,
        startedAt: dayDate(2),
        finishedAt: dayDate(3),
      }),
    ],
    followUps: [
      makeFollowUp({
        tokens: tokens(40),
        cost: 0.4,
        startedAt: dayDate(4),
        finishedAt: null,
      }),
    ],
    verification: {
      status: "passed",
      sessionID: "session-v1",
      summary: null,
      error: null,
      cost: 0.5,
      tokens: tokens(50),
      startedAt: dayDate(5),
      finishedAt: null,
    },
  })
  const analytics = buildAnalytics([task])
  const bySource = new Map(analytics.events.map((event) => [event.source, event.date]))
  assert.equal(bySource.get("recon"), "2026-01-10")
  assert.equal(bySource.get("harness"), "2026-01-10")
  assert.equal(bySource.get("subtask"), "2026-01-03")
  assert.equal(bySource.get("followUp"), "2026-01-04")
  assert.equal(bySource.get("verification"), "2026-01-05")
  assert.equal(analytics.totals.leafEventCount, 5)
  assert.equal(analytics.totals.residualEventCount, 0)
  assert.equal(analytics.perJob[0]?.models.length, 3)
})

test("buildAnalytics adds no negative residual when leaf totals exceed task totals", () => {
  const task = makeTask({
    tokens: tokens(50),
    cost: 1,
    subtasks: [
      makeSubtask({
        tokens: tokens(80),
        cost: 2,
        model: modelA,
        finishedAt: dayDate(1),
      }),
    ],
  })
  const analytics = buildAnalytics([task])
  assert.equal(analytics.totals.totalTokens, 50)
  assert.equal(analytics.totals.cost, 1)
  assert.equal(analytics.totals.residualEventCount, 0)
  assert.equal(analytics.events.length, 1)
  assert.equal(analytics.perJob[0]?.totalTokens, 80)
  assert.equal(analytics.perJob[0]?.cost, 2)
  assert.equal(analytics.perModel[0]?.model, "openai/gpt-5")
  assert.equal(analytics.perModel[0]?.totalTokens, 80)
})

test("buildAnalytics drops leaf events with negative or non-finite usage", () => {
  const negative = makeTask({
    id: "t-neg",
    tokens: tokens(-20),
    cost: -3,
    subtasks: [
      makeSubtask({
        tokens: { input: -20, output: Number.NaN, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
        cost: -3,
        finishedAt: dayDate(1),
      }),
    ],
  })
  const analytics = buildAnalytics([negative])
  assert.equal(analytics.totals.totalTokens, 0)
  assert.equal(analytics.totals.cost, 0)
  assert.deepEqual(analytics.events, [])
  assert.equal(analytics.perJob[0]?.totalTokens, 0)
  assert.equal(analytics.perJob[0]?.cost, 0)
  assert.deepEqual(analytics.perModel, [])
})

test("buildAnalytics keeps cost-only leaf and residual events with zero tokens", () => {
  const task = makeTask({
    tokens: tokens(0),
    cost: 2.5,
    subtasks: [
      makeSubtask({
        tokens: tokens(0),
        cost: 1.5,
        model: modelA,
        finishedAt: dayDate(1),
      }),
    ],
  })
  const analytics = buildAnalytics([task])
  assert.equal(analytics.totals.totalTokens, 0)
  assert.equal(analytics.totals.cost, 2.5)
  assert.equal(analytics.totals.leafEventCount, 1)
  assert.equal(analytics.totals.residualEventCount, 1)
  const residual = analytics.events.find((event) => event.source === "residual")
  assert.ok(residual)
  assert.equal(residual.model, "Unknown")
  assert.equal(residual.totalTokens, 0)
  assert.equal(residual.cost, 1)
  assert.equal(analytics.perModel.length, 2)
})

test("buildAnalytics uses task createdAt for a leaf event when task finishedAt is null", () => {
  const task = makeTask({
    createdAt: dayDate(2),
    finishedAt: null,
    tokens: tokens(5),
    harnessUsage: { cost: 0.1, tokens: tokens(5), model: modelA },
  })
  const analytics = buildAnalytics([task])
  assert.equal(analytics.events.length, 1)
  assert.equal(analytics.events[0]?.source, "harness")
  assert.equal(analytics.events[0]?.date, "2026-01-02")
})

test("buildAnalytics gives zero insights for an empty task list", () => {
  const analytics = buildAnalytics([])
  assert.deepEqual(analytics.insights, {
    cacheHitRate: 0,
    averageTokensPerJob: 0,
    averageCostPerJob: 0,
    busiestDate: null,
    topModel: null,
    residualShare: 0,
  })
})

test("buildAnalytics gives zero and null insights when jobs exist without usage", () => {
  const analytics = buildAnalytics([makeTask({})])
  assert.equal(analytics.insights.cacheHitRate, 0)
  assert.equal(analytics.insights.averageTokensPerJob, 0)
  assert.equal(analytics.insights.averageCostPerJob, 0)
  assert.equal(analytics.insights.busiestDate, null)
  assert.equal(analytics.insights.topModel, null)
  assert.equal(analytics.insights.residualShare, 0)
})

test("buildAnalytics computes cache hit rate, averages, busiest day and top model", () => {
  const task = makeTask({
    tokens: tokens(100, 20, { cacheRead: 300 }),
    cost: 2,
    createdAt: dayDate(1),
    subtasks: [
      makeSubtask({
        tokens: tokens(100, 20, { cacheRead: 300 }),
        cost: 2,
        model: modelA,
        finishedAt: dayDate(2),
      }),
    ],
  })
  const analytics = buildAnalytics([task])
  assert.equal(analytics.totals.totalTokens, 120)
  assert.equal(analytics.insights.cacheHitRate, 0.75)
  assert.equal(analytics.insights.averageTokensPerJob, 120)
  assert.equal(analytics.insights.averageCostPerJob, 2)
  assert.equal(analytics.insights.busiestDate, "2026-01-02")
  assert.equal(analytics.insights.topModel, "openai/gpt-5")
  assert.equal(analytics.insights.residualShare, 0)
})

test("buildAnalytics computes residual share against total tokens", () => {
  const task = makeTask({
    tokens: tokens(100, 50),
    cost: 3,
    createdAt: dayDate(1),
    finishedAt: dayDate(3),
    subtasks: [
      makeSubtask({
        tokens: tokens(60, 40),
        cost: 1,
        model: modelA,
        finishedAt: dayDate(2),
      }),
    ],
  })
  const analytics = buildAnalytics([task])
  assert.equal(analytics.totals.totalTokens, 150)
  assert.equal(analytics.insights.residualShare, 50 / 150)
  assert.equal(analytics.insights.averageTokensPerJob, 150)
  assert.equal(analytics.insights.averageCostPerJob, 3)
  assert.equal(analytics.insights.busiestDate, "2026-01-02")
  assert.equal(analytics.insights.topModel, "openai/gpt-5")
})

test("buildAnalytics attributes an all-residual job to the Unknown model with full residual share", () => {
  const task = makeTask({ tokens: tokens(40, 10), cost: 1, createdAt: dayDate(1) })
  const analytics = buildAnalytics([task])
  assert.equal(analytics.events[0]?.residual, true)
  assert.equal(analytics.insights.topModel, "Unknown")
  assert.equal(analytics.insights.residualShare, 1)
})

test("buildAnalytics keeps the earliest day on a busiest day tie", () => {
  const first = makeTask({
    id: "t1",
    tokens: tokens(100),
    subtasks: [makeSubtask({ tokens: tokens(100), finishedAt: dayDate(1) })],
  })
  const second = makeTask({
    id: "t2",
    seq: 2,
    createdAt: dayDate(2),
    tokens: tokens(100),
    subtasks: [makeSubtask({ tokens: tokens(100), finishedAt: dayDate(2) })],
  })
  const analytics = buildAnalytics([second, first])
  assert.equal(analytics.insights.busiestDate, "2026-01-01")
})
