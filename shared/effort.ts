import type { ModelChoice, TaskEffort } from "./types"

const EFFORT_ROLES = ["harness", "subagent", "verifier"] as const

export function normalizeEffort(input: unknown): TaskEffort {
  if (!input || typeof input !== "object" || Array.isArray(input)) return {}
  const record = input as Record<string, unknown>
  const effort: TaskEffort = {}
  for (const role of EFFORT_ROLES) {
    if (!(role in record)) continue
    const value = record[role]
    if (value === null) {
      effort[role] = null
      continue
    }
    if (typeof value !== "string") continue
    effort[role] = value.trim().slice(0, 40) || null
  }
  return effort
}

export function effectiveEffort(
  override: string | null | undefined,
  fallback: string | null | undefined,
): string | null {
  return override === undefined ? (fallback ?? null) : override
}

export function withEffort(
  model: ModelChoice | null,
  effort: string | null | undefined,
): ModelChoice | null {
  if (!model) return null
  return { ...model, variant: effort || undefined }
}
