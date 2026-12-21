import type { Task } from "../../shared/types"

export interface TaskNotification {
  title: string
  body: string
  jobID: string
}

export function taskTransitionNotification(
  previous: Pick<Task, "status"> | undefined,
  task: Pick<Task, "id" | "seq" | "title" | "status" | "error">,
): TaskNotification | null {
  if (!previous || previous.status === task.status) return null
  const label = `#${String(task.seq).padStart(2, "0")} ${task.title}`
  if (task.status === "review") {
    return {
      title: "Ready for review",
      body: `${label} passed verification and is waiting for approval.`,
      jobID: task.id,
    }
  }
  if (task.status === "done") {
    return {
      title: "Job merged",
      body: `${label} finished and merged into the base branch.`,
      jobID: task.id,
    }
  }
  if (task.status === "failed") {
    return {
      title: "Job failed",
      body: `${label}${task.error ? `: ${task.error}` : " needs attention."}`,
      jobID: task.id,
    }
  }
  return null
}

export function attentionNotification(
  previousPermissions: number,
  previousInquiries: number,
  permissions: number,
  inquiries: number,
): { title: string; body: string } | null {
  if (permissions > previousPermissions) {
    return {
      title: "Permission needed",
      body: "A job is waiting for approval before it can continue.",
    }
  }
  if (inquiries > previousInquiries) {
    return {
      title: "Agent question",
      body: "A job is waiting for your answer before it can continue.",
    }
  }
  return null
}
