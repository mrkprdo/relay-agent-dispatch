import type {
  FollowUpStatus,
  ModelChoice,
  SubtaskStatus,
  TaskStatus,
  TokenUsage,
  VerificationStatus,
} from "../../shared/types"
import { tokenUsageTotal } from "../../shared/usage"

export function modelLabel(model: ModelChoice | null | undefined): string {
  if (!model) return ""
  const providerID = model.providerID?.trim() ?? ""
  const id = model.id?.trim() ?? ""
  if (!providerID || !id) return ""
  const base = `${providerID}/${id}`
  const variant = model.variant?.trim() ?? ""
  return variant ? `${base} · ${variant}` : base
}

export function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`
  return `${(size / (1024 * 1024)).toFixed(1)} MB`
}

export function formatClock(timestamp: number | null): string {
  if (!timestamp) return "—"
  return new Date(timestamp).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  })
}

export function formatRelative(timestamp: number | null, now = Date.now()): string {
  if (!timestamp) return "—"
  const delta = Math.max(0, now - timestamp)
  if (delta < 45_000) return "just now"
  if (delta < 3_600_000) return `${Math.round(delta / 60_000)}m ago`
  if (delta < 86_400_000) return `${Math.round(delta / 3_600_000)}h ago`
  return new Date(timestamp).toLocaleDateString([], { month: "short", day: "numeric" })
}

export function formatDuration(start: number | null, end: number | null): string {
  if (!start) return "—"
  const total = Math.max(0, (end ?? Date.now()) - start)
  const seconds = Math.round(total / 1000)
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  if (minutes < 60) return `${minutes}m ${String(rest).padStart(2, "0")}s`
  const hours = Math.floor(minutes / 60)
  return `${hours}h ${String(minutes % 60).padStart(2, "0")}m`
}

export function formatCost(cost: number): string {
  if (!cost) return "$0.00"
  if (cost < 0.01) return `$${cost.toFixed(4)}`
  return `$${cost.toFixed(2)}`
}

export function formatTokenCount(count: number): string {
  if (count < 1000) return String(count)
  if (count < 1_000_000) return `${(count / 1000).toFixed(1)}k`
  return `${(count / 1_000_000).toFixed(2)}m`
}

export function formatTokens(tokens: TokenUsage): string {
  return formatTokenCount(tokenUsageTotal(tokens))
}

export function tokenBreakdown(tokens: TokenUsage): string {
  const parts: string[] = []
  if (tokens.input > 0) {
    parts.push(
      tokens.cacheRead > 0 || tokens.cacheWrite > 0
        ? `in ${formatTokenCount(tokens.input)} (cache ${formatTokenCount(tokens.cacheRead)}/${formatTokenCount(tokens.cacheWrite)})`
        : `in ${formatTokenCount(tokens.input)}`,
    )
  } else if (tokens.cacheRead > 0 || tokens.cacheWrite > 0) {
    parts.push(
      `cache ${formatTokenCount(tokens.cacheRead)}/${formatTokenCount(tokens.cacheWrite)}`,
    )
  }
  if (tokens.output > 0) {
    parts.push(
      tokens.reasoning > 0
        ? `out ${formatTokenCount(tokens.output)} (reasoning ${formatTokenCount(tokens.reasoning)})`
        : `out ${formatTokenCount(tokens.output)}`,
    )
  } else if (tokens.reasoning > 0) {
    parts.push(`reasoning ${formatTokenCount(tokens.reasoning)}`)
  }
  return parts.join(" · ")
}

export function statusLabel(
  status: TaskStatus | SubtaskStatus | VerificationStatus | FollowUpStatus,
): string {
  switch (status) {
    case "planning":
      return "Planning"
    case "reviewing":
      return "Verifying"
    case "running":
      return "Running"
    case "queued":
      return "Queued"
    case "pending":
      return "Pending"
    case "done":
      return "Done"
    case "passed":
      return "Passed"
    case "failed":
      return "Failed"
    case "blocked":
      return "Blocked"
    case "cancelled":
      return "Cancelled"
    case "skipped":
      return "Skipped"
    default:
      return status
  }
}

export function statusTone(
  status: TaskStatus | SubtaskStatus | VerificationStatus | FollowUpStatus,
): "live" | "good" | "bad" | "warn" | "idle" {
  switch (status) {
    case "running":
    case "planning":
    case "reviewing":
    case "pending":
      return "live"
    case "done":
    case "passed":
      return "good"
    case "failed":
      return "bad"
    case "blocked":
    case "cancelled":
      return "warn"
    case "skipped":
      return "idle"
    default:
      return "idle"
  }
}

export function shortID(id: string | null): string {
  if (!id) return "—"
  return id.length > 16 ? `${id.slice(0, 12)}…` : id
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`
}
