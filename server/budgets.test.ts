import assert from "node:assert/strict"
import test from "node:test"
import type { Settings, Task } from "../shared/types"
import { budgetBreachReason, dailyCostTotal, startOfLocalDay } from "./budgets"

const NOW = new Date(2026, 11, 21, 12, 0, 0).getTime()

function task(overrides: Partial<Task> = {}): Task {
  return {
    id: "tsk_budget",
    seq: 1,
    title: "Budget task",
    brief: "Do work",
    attachments: [],
    effort: {},
    status: "running",
    createdAt: NOW - 60_000,
    startedAt: NOW - 60_000,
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

const LIMITS: Pick<
  Settings,
  "maxJobCost" | "maxJobTokens" | "maxJobMinutes" | "maxDailyCost" | "stallMinutes"
> = {
  maxJobCost: 5,
  maxJobTokens: 1000,
  maxJobMinutes: 30,
  maxDailyCost: 20,
  stallMinutes: 10,
}

function check(
  overrides: Partial<Parameters<typeof budgetBreachReason>[0]> = {},
  limits: Partial<typeof LIMITS> = {},
): string | null {
  return budgetBreachReason({
    task: task(),
    allTasks: [],
    settings: { ...LIMITS, ...limits },
    startedAt: NOW - 60_000,
    lastActivityAt: NOW - 10_000,
    nowMs: NOW,
    ...overrides,
  })
}

test("budget checks pass when every limit is disabled", () => {
  const reason = check(
    { task: task({ cost: 1000, tokens: { input: 9_000_000, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 } }) },
    { maxJobCost: null, maxJobTokens: null, maxJobMinutes: null, maxDailyCost: null, stallMinutes: null },
  )
  assert.equal(reason, null)
})

test("budget checks stop cost, token, wall-time, daily, and stalled runs", () => {
  assert.match(check({ task: task({ cost: 5.5 }) }) ?? "", /job cost \$5\.50 is above the \$5\.00 limit/)
  assert.match(
    check({
      task: task({ tokens: { input: 900, output: 200, reasoning: 0, cacheRead: 0, cacheWrite: 0 } }),
    }) ?? "",
    /used 1,100 tokens/,
  )
  assert.match(
    check({ startedAt: NOW - 31 * 60_000, lastActivityAt: NOW - 10_000 }) ?? "",
    /ran 31\.0 minutes/,
  )
  const earlier = task({ id: "tsk_other", cost: 16, finishedAt: NOW - 10_000 })
  assert.match(
    check({
      task: task({ cost: 5 }),
      allTasks: [earlier, task({ cost: 5 })],
    }) ?? "",
    /Daily budget exceeded/,
  )
  assert.match(
    check({ lastActivityAt: NOW - 11 * 60_000 }) ?? "",
    /Run stalled: no activity or pending input/,
  )
})

test("budget checks allow values at the limit and ignore old daily costs", () => {
  assert.equal(check({ task: task({ cost: 5 }) }), null)
  const yesterday = task({
    id: "tsk_old",
    cost: 1000,
    createdAt: startOfLocalDay(NOW) - 2 * 60 * 60 * 1000,
    startedAt: startOfLocalDay(NOW) - 2 * 60 * 60 * 1000,
    finishedAt: startOfLocalDay(NOW) - 60 * 60 * 1000,
    status: "done",
  })
  assert.equal(
    check({ task: task({ cost: 1 }), allTasks: [yesterday, task({ cost: 1 })], settings: { ...LIMITS, maxJobCost: null } }),
    null,
  )
})

test("dailyCostTotal counts tasks active or finished today and skips older ones", () => {
  const yesterday = task({
    id: "y",
    cost: 10,
    createdAt: startOfLocalDay(NOW) - 3 * 60 * 60 * 1000,
    startedAt: startOfLocalDay(NOW) - 3 * 60 * 60 * 1000,
    finishedAt: startOfLocalDay(NOW) - 60 * 60 * 1000,
    status: "done",
  })
  const runningAcrossMidnight = task({
    id: "r",
    cost: 2,
    createdAt: startOfLocalDay(NOW) - 60 * 60 * 1000,
    startedAt: startOfLocalDay(NOW) - 60 * 60 * 1000,
    finishedAt: null,
  })
  const today = task({
    id: "t",
    cost: 3,
    createdAt: NOW - 60_000,
    startedAt: NOW - 60_000,
    finishedAt: NOW,
    status: "done",
  })
  assert.equal(dailyCostTotal([yesterday, runningAcrossMidnight, today], NOW), 5)
})
