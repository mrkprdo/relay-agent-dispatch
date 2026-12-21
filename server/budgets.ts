import type { Settings, Task } from "../shared/types"
import { tokenUsageTotal } from "../shared/usage"

function money(value: number): string {
  return `$${value.toFixed(2)}`
}

export function startOfLocalDay(nowMs: number): number {
  const date = new Date(nowMs)
  date.setHours(0, 0, 0, 0)
  return date.getTime()
}

export function dailyCostTotal(tasks: readonly Task[], nowMs: number): number {
  const dayStart = startOfLocalDay(nowMs)
  let total = 0
  for (const task of tasks) {
    const stamp = task.finishedAt ?? task.startedAt ?? task.createdAt
    const activeToday =
      stamp >= dayStart ||
      (task.startedAt !== null &&
        task.startedAt < nowMs &&
        (task.finishedAt === null || task.finishedAt >= dayStart))
    if (activeToday) total += Math.max(0, task.cost)
  }
  return total
}

export interface BudgetCheckInput {
  task: Task
  allTasks: readonly Task[]
  settings: Pick<
    Settings,
    "maxJobCost" | "maxJobTokens" | "maxJobMinutes" | "maxDailyCost" | "stallMinutes"
  >
  startedAt: number
  lastActivityAt: number
  nowMs: number
}

export function budgetBreachReason(input: BudgetCheckInput): string | null {
  const { task, allTasks, settings, startedAt, lastActivityAt, nowMs } = input
  if (settings.maxJobCost !== null && task.cost > settings.maxJobCost) {
    return `Budget exceeded: job cost ${money(task.cost)} is above the ${money(settings.maxJobCost)} limit.`
  }
  const tokens = tokenUsageTotal(task.tokens)
  if (settings.maxJobTokens !== null && tokens > settings.maxJobTokens) {
    return `Budget exceeded: job used ${tokens.toLocaleString("en-US")} tokens, above the ${settings.maxJobTokens.toLocaleString("en-US")} limit.`
  }
  if (settings.maxJobMinutes !== null) {
    const elapsedMinutes = (nowMs - startedAt) / 60_000
    if (elapsedMinutes > settings.maxJobMinutes) {
      return `Budget exceeded: job ran ${elapsedMinutes.toFixed(1)} minutes, above the ${settings.maxJobMinutes} minute limit.`
    }
  }
  if (settings.maxDailyCost !== null) {
    const total = dailyCostTotal(allTasks, nowMs)
    if (total > settings.maxDailyCost) {
      return `Daily budget exceeded: today's project cost ${money(total)} is above the ${money(settings.maxDailyCost)} limit.`
    }
  }
  if (settings.stallMinutes !== null) {
    const idleMinutes = (nowMs - lastActivityAt) / 60_000
    if (idleMinutes > settings.stallMinutes) {
      return `Run stalled: no activity or pending input for ${idleMinutes.toFixed(1)} minutes, above the ${settings.stallMinutes} minute limit.`
    }
  }
  return null
}
