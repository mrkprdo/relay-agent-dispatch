import type { ModelChoice, Task, TokenUsage } from "../../shared/types"
import { addTokenUsage, tokenUsageTotal, zeroTokenUsage } from "../../shared/usage"
import { modelLabel } from "./format"

export const UNKNOWN_MODEL = "Unknown"

export interface AnalyticsTotals {
  tokens: TokenUsage
  totalTokens: number
  cost: number
  jobCount: number
  eventCount: number
  leafEventCount: number
  residualEventCount: number
}

export interface AnalyticsPerDay {
  date: string
  tokens: TokenUsage
  totalTokens: number
  cost: number
  jobCount: number
  activeJobCount: number
  eventCount: number
}

export interface AnalyticsPerJob {
  jobId: string
  taskId: string
  seq: number
  title: string
  status: Task["status"]
  createdAt: number
  tokens: TokenUsage
  totalTokens: number
  cost: number
  eventCount: number
  leafEventCount: number
  residualEventCount: number
  modelCount: number
  models: string[]
}

export interface AnalyticsPerModel {
  model: string
  modelChoice: ModelChoice | null
  providerID: string | null
  modelID: string | null
  tokens: TokenUsage
  totalTokens: number
  cost: number
  jobCount: number
  eventCount: number
  leafEventCount: number
  residualEventCount: number
}

export interface AnalyticsEvent {
  taskId: string
  jobId: string
  source: "recon" | "harness" | "subtask" | "followUp" | "verification" | "residual"
  timestamp: number
  date: string
  model: string
  modelChoice: ModelChoice | null
  tokens: TokenUsage
  totalTokens: number
  cost: number
  residual: boolean
}

export interface AnalyticsInsights {
  cacheHitRate: number
  averageTokensPerJob: number
  averageCostPerJob: number
  busiestDate: string | null
  topModel: string | null
  residualShare: number
}

export interface AnalyticsOutcomes {
  mergedJobs: number
  failedJobs: number
  cancelledJobs: number
  reviewJobs: number
  mergeRate: number
  verificationPassRate: number
  costPerMergedJob: number
  interventionsPerJob: number
  totalInterventions: number
  testFilesTouched: number
  averageTimeToLandMs: number
}

export interface Analytics {
  totals: AnalyticsTotals
  insights: AnalyticsInsights
  outcomes: AnalyticsOutcomes
  perDay: AnalyticsPerDay[]
  perJob: AnalyticsPerJob[]
  perModel: AnalyticsPerModel[]
  events: AnalyticsEvent[]
}

function count(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0
}

function cleanTokens(tokens: TokenUsage): TokenUsage {
  return {
    input: count(tokens.input),
    output: count(tokens.output),
    reasoning: count(tokens.reasoning),
    cacheRead: count(tokens.cacheRead),
    cacheWrite: count(tokens.cacheWrite),
  }
}

function dateKey(timestamp: number): string {
  const date = new Date(timestamp)
  const month = String(date.getMonth() + 1).padStart(2, "0")
  const day = String(date.getDate()).padStart(2, "0")
  return `${date.getFullYear()}-${month}-${day}`
}

function taskTimestamp(task: Task): number {
  return task.finishedAt ?? task.createdAt
}

function leafTimestamp(
  finishedAt: number | null | undefined,
  startedAt: number | null | undefined,
  task: Task,
): number {
  return finishedAt ?? startedAt ?? taskTimestamp(task)
}

function makeEvent(
  task: Task,
  source: AnalyticsEvent["source"],
  tokens: TokenUsage,
  cost: number,
  model: ModelChoice | null | undefined,
  timestamp: number,
): AnalyticsEvent | null {
  const clean = cleanTokens(tokens)
  const cleanCost = count(cost)
  if (tokenUsageTotal(clean) === 0 && cleanCost === 0) return null
  const label = modelLabel(model)
  const choice = label && model ? { ...model } : null
  return {
    taskId: task.id,
    jobId: task.id,
    source,
    timestamp,
    date: dateKey(timestamp),
    model: label || UNKNOWN_MODEL,
    modelChoice: choice,
    tokens: clean,
    totalTokens: tokenUsageTotal(clean),
    cost: cleanCost,
    residual: source === "residual",
  }
}

export function buildAnalytics(tasks: readonly Task[]): Analytics {
  const events: AnalyticsEvent[] = []

  for (const task of tasks) {
    const fallback = taskTimestamp(task)
    const leaves: Array<AnalyticsEvent | null> = []

    if (task.reconUsage) {
      leaves.push(
        makeEvent(
          task,
          "recon",
          task.reconUsage.tokens,
          task.reconUsage.cost,
          task.reconUsage.model ?? null,
          fallback,
        ),
      )
    }
    if (task.harnessUsage) {
      leaves.push(
        makeEvent(
          task,
          "harness",
          task.harnessUsage.tokens,
          task.harnessUsage.cost,
          task.harnessUsage.model ?? null,
          fallback,
        ),
      )
    }
    for (const subtask of task.subtasks) {
      leaves.push(
        makeEvent(
          task,
          "subtask",
          subtask.tokens,
          subtask.cost,
          subtask.model ?? null,
          leafTimestamp(subtask.finishedAt, subtask.startedAt, task),
        ),
      )
    }
    for (const followUp of task.followUps ?? []) {
      leaves.push(
        makeEvent(
          task,
          "followUp",
          followUp.tokens,
          followUp.cost,
          followUp.model ?? null,
          leafTimestamp(followUp.finishedAt, followUp.startedAt, task),
        ),
      )
    }
    leaves.push(
      makeEvent(
        task,
        "verification",
        task.verification.tokens,
        task.verification.cost,
        task.verification.model ?? null,
        leafTimestamp(task.verification.finishedAt, task.verification.startedAt, task),
      ),
    )

    const taskLeaves = leaves.filter(
      (event): event is AnalyticsEvent => event !== null,
    )
    events.push(...taskLeaves)

    const taskTokens = cleanTokens(task.tokens)
    const leafTokens = zeroTokenUsage()
    let leafCost = 0
    for (const leaf of taskLeaves) {
      addTokenUsage(leafTokens, leaf.tokens)
      leafCost += leaf.cost
    }
    const residualTokens: TokenUsage = {
      input: Math.max(0, taskTokens.input - leafTokens.input),
      output: Math.max(0, taskTokens.output - leafTokens.output),
      reasoning: Math.max(0, taskTokens.reasoning - leafTokens.reasoning),
      cacheRead: Math.max(0, taskTokens.cacheRead - leafTokens.cacheRead),
      cacheWrite: Math.max(0, taskTokens.cacheWrite - leafTokens.cacheWrite),
    }
    const residualCost = Math.max(0, count(task.cost) - leafCost)
    if (tokenUsageTotal(residualTokens) > 0 || residualCost > 0) {
      const residual = makeEvent(task, "residual", residualTokens, residualCost, null, fallback)
      if (residual) events.push(residual)
    }
  }

  events.sort((a, b) => a.timestamp - b.timestamp)

  const totalsTokens = zeroTokenUsage()
  let totalsCost = 0
  for (const task of tasks) {
    addTokenUsage(totalsTokens, cleanTokens(task.tokens))
    totalsCost += count(task.cost)
  }
  const leafEventCount = events.filter((event) => !event.residual).length
  const totals: AnalyticsTotals = {
    tokens: totalsTokens,
    totalTokens: tokenUsageTotal(totalsTokens),
    cost: totalsCost,
    jobCount: tasks.length,
    eventCount: events.length,
    leafEventCount,
    residualEventCount: events.length - leafEventCount,
  }

  const createdByDate = new Map<string, number>()
  let startDate: string | null = null
  let endDate: string | null = null
  const considerDate = (date: string) => {
    if (startDate === null || date < startDate) startDate = date
    if (endDate === null || date > endDate) endDate = date
  }
  for (const task of tasks) {
    const date = dateKey(task.createdAt)
    considerDate(date)
    createdByDate.set(date, (createdByDate.get(date) ?? 0) + 1)
  }

  interface DayAccumulator {
    tokens: TokenUsage
    cost: number
    eventCount: number
    jobIDs: Set<string>
  }
  const byDate = new Map<string, DayAccumulator>()
  for (const event of events) {
    considerDate(event.date)
    let day = byDate.get(event.date)
    if (!day) {
      day = { tokens: zeroTokenUsage(), cost: 0, eventCount: 0, jobIDs: new Set<string>() }
      byDate.set(event.date, day)
    }
    addTokenUsage(day.tokens, event.tokens)
    day.cost += event.cost
    day.eventCount += 1
    day.jobIDs.add(event.taskId)
  }

  const perDay: AnalyticsPerDay[] = []
  if (startDate !== null && endDate !== null) {
    const first = startDate as string
    const last = endDate as string
    const year = Number(first.slice(0, 4))
    const month = Number(first.slice(5, 7))
    const dayOfMonth = Number(first.slice(8, 10))
    for (let offset = 0; ; offset += 1) {
      const date = dateKey(new Date(year, month - 1, dayOfMonth + offset).getTime())
      if (date > last) break
      const day = byDate.get(date)
      const tokens = day ? day.tokens : zeroTokenUsage()
      perDay.push({
        date,
        tokens,
        totalTokens: tokenUsageTotal(tokens),
        cost: day?.cost ?? 0,
        jobCount: createdByDate.get(date) ?? 0,
        activeJobCount: day?.jobIDs.size ?? 0,
        eventCount: day?.eventCount ?? 0,
      })
    }
  }

  interface PerJobAccumulator {
    row: AnalyticsPerJob
    models: Set<string>
  }
  const jobMap = new Map<string, PerJobAccumulator>()
  for (const task of tasks) {
    jobMap.set(task.id, {
      row: {
        jobId: task.id,
        taskId: task.id,
        seq: task.seq,
        title: task.title,
        status: task.status,
        createdAt: task.createdAt,
        tokens: zeroTokenUsage(),
        totalTokens: 0,
        cost: 0,
        eventCount: 0,
        leafEventCount: 0,
        residualEventCount: 0,
        modelCount: 0,
        models: [],
      },
      models: new Set<string>(),
    })
  }
  for (const event of events) {
    const job = jobMap.get(event.taskId)
    if (!job) continue
    addTokenUsage(job.row.tokens, event.tokens)
    job.row.cost += event.cost
    job.row.eventCount += 1
    if (event.residual) {
      job.row.residualEventCount += 1
    } else {
      job.row.leafEventCount += 1
    }
    job.models.add(event.model)
  }
  const perJob: AnalyticsPerJob[] = []
  for (const job of jobMap.values()) {
    job.row.totalTokens = tokenUsageTotal(job.row.tokens)
    job.row.models = [...job.models].sort()
    job.row.modelCount = job.row.models.length
    perJob.push(job.row)
  }
  perJob.sort((a, b) => {
    if (b.totalTokens !== a.totalTokens) return b.totalTokens - a.totalTokens
    if (b.createdAt !== a.createdAt) return b.createdAt - a.createdAt
    return b.seq - a.seq
  })

  interface PerModelAccumulator {
    row: AnalyticsPerModel
    jobIDs: Set<string>
  }
  const modelMap = new Map<string, PerModelAccumulator>()
  for (const event of events) {
    let model = modelMap.get(event.model)
    if (!model) {
      model = {
        row: {
          model: event.model,
          modelChoice: event.modelChoice ? { ...event.modelChoice } : null,
          providerID: event.modelChoice?.providerID ?? null,
          modelID: event.modelChoice?.id ?? null,
          tokens: zeroTokenUsage(),
          totalTokens: 0,
          cost: 0,
          jobCount: 0,
          eventCount: 0,
          leafEventCount: 0,
          residualEventCount: 0,
        },
        jobIDs: new Set<string>(),
      }
      modelMap.set(event.model, model)
    }
    addTokenUsage(model.row.tokens, event.tokens)
    model.row.cost += event.cost
    model.row.eventCount += 1
    model.jobIDs.add(event.taskId)
    if (event.residual) {
      model.row.residualEventCount += 1
    } else {
      model.row.leafEventCount += 1
    }
  }
  const perModel: AnalyticsPerModel[] = []
  for (const model of modelMap.values()) {
    model.row.totalTokens = tokenUsageTotal(model.row.tokens)
    model.row.jobCount = model.jobIDs.size
    perModel.push(model.row)
  }
  perModel.sort((a, b) => {
    if (b.totalTokens !== a.totalTokens) return b.totalTokens - a.totalTokens
    if (a.model < b.model) return -1
    if (a.model > b.model) return 1
    return 0
  })

  let residualTokens = 0
  for (const event of events) {
    if (event.residual) residualTokens += event.totalTokens
  }
  let busiestDate: string | null = null
  let busiestTokens = -1
  for (const [date, day] of byDate) {
    const dayTokens = tokenUsageTotal(day.tokens)
    if (dayTokens > busiestTokens) {
      busiestTokens = dayTokens
      busiestDate = date
    }
  }
  const cacheableTokens = totalsTokens.input + totalsTokens.cacheRead + totalsTokens.cacheWrite
  const insights: AnalyticsInsights = {
    cacheHitRate: cacheableTokens > 0 ? totalsTokens.cacheRead / cacheableTokens : 0,
    averageTokensPerJob:
      tasks.length > 0 ? Math.round(totals.totalTokens / tasks.length) : 0,
    averageCostPerJob: tasks.length > 0 ? totals.cost / tasks.length : 0,
    busiestDate,
    topModel: perModel[0]?.model ?? null,
    residualShare: totals.totalTokens > 0 ? residualTokens / totals.totalTokens : 0,
  }

  const mergedTasks = tasks.filter(
    (task) => task.worktree?.status === "merged" || task.mergedAt != null,
  )
  const failedCount = tasks.filter((task) => task.status === "failed").length
  const cancelledCount = tasks.filter((task) => task.status === "cancelled").length
  const reviewCount = tasks.filter((task) => task.status === "review").length
  const settledTasks = tasks.filter((task) =>
    ["done", "failed", "cancelled"].includes(task.status),
  )
  const verificationPassed = tasks.filter(
    (task) => task.verification.status === "passed",
  ).length
  const verificationDecided = tasks.filter((task) =>
    ["passed", "failed"].includes(task.verification.status),
  ).length
  const totalInterventions = tasks.reduce((sum, task) => {
    const followUps = task.followUps?.length ?? 0
    const reviewDecision =
      task.reviewState === "approved" || task.reviewState === "rejected" ? 1 : 0
    const revert = task.revertedAt || task.worktree?.revertedAt ? 1 : 0
    return sum + followUps + reviewDecision + revert
  }, 0)
  const testFilePattern =
    /(^|[/\\])(__tests__|tests?|specs?)([/\\])|\.(test|spec)\.[cm]?[jt]sx?$/i
  const testFiles = new Set<string>()
  for (const task of tasks) {
    for (const subtask of task.subtasks) {
      for (const file of subtask.files) {
        if (testFilePattern.test(file)) testFiles.add(file)
      }
    }
  }
  const landed = mergedTasks.filter(
    (task) => task.finishedAt !== null && Number.isFinite(task.finishedAt),
  )
  const totalTimeToLand = landed.reduce(
    (sum, task) => sum + Math.max(0, (task.finishedAt as number) - task.createdAt),
    0,
  )
  const outcomes: AnalyticsOutcomes = {
    mergedJobs: mergedTasks.length,
    failedJobs: failedCount,
    cancelledJobs: cancelledCount,
    reviewJobs: reviewCount,
    mergeRate: settledTasks.length > 0 ? mergedTasks.length / settledTasks.length : 0,
    verificationPassRate:
      verificationDecided > 0 ? verificationPassed / verificationDecided : 0,
    costPerMergedJob:
      mergedTasks.length > 0
        ? mergedTasks.reduce((sum, task) => sum + count(task.cost), 0) / mergedTasks.length
        : 0,
    interventionsPerJob: tasks.length > 0 ? totalInterventions / tasks.length : 0,
    totalInterventions,
    testFilesTouched: testFiles.size,
    averageTimeToLandMs: landed.length > 0 ? totalTimeToLand / landed.length : 0,
  }

  return { totals, insights, outcomes, perDay, perJob, perModel, events }
}
