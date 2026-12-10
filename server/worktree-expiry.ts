import type { Task, TaskWorktree } from "../shared/types"

export const WORKTREE_EXPIRY_MS = 86400000

const EXPIRABLE_TASK_STATUSES: ReadonlySet<Task["status"]> = new Set([
  "done",
  "failed",
  "cancelled",
])

export function lastTaskActivityMs(task: Task): number {
  let latest = 0
  const visit = (value: number | null | undefined): void => {
    if (typeof value === "number" && Number.isFinite(value) && value > latest) {
      latest = value
    }
  }
  visit(task.createdAt)
  visit(task.startedAt)
  visit(task.finishedAt)
  for (const subtask of task.subtasks) {
    visit(subtask.startedAt)
    visit(subtask.finishedAt)
  }
  for (const followUp of task.followUps) {
    visit(followUp.at)
    visit(followUp.startedAt)
    visit(followUp.finishedAt)
  }
  for (const log of task.logs) {
    visit(log.at)
  }
  return latest
}

export function selectExpiredWorktrees(
  tasks: readonly Task[],
  nowMs: number,
): TaskWorktree[] {
  const expired: TaskWorktree[] = []
  for (const task of tasks) {
    if (!EXPIRABLE_TASK_STATUSES.has(task.status)) continue
    const worktree = task.worktree
    if (!worktree) continue
    if (worktree.status === "merged" || worktree.status === "expired") continue
    if (nowMs - lastTaskActivityMs(task) >= WORKTREE_EXPIRY_MS) {
      expired.push(worktree)
    }
  }
  return expired
}
