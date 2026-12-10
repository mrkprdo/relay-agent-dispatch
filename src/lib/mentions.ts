import type { ServerControl } from "../../shared/types"

export interface MentionToken {
  start: number
  end: number
  query: string
}

export interface InsertMentionResult {
  value: string
  cursor: number
}

const QUERY_CHAR = /[A-Za-z0-9_.\-/]/
const BEFORE_AT_BAD_CHAR = /[A-Za-z0-9_.\-]/
const TRAILING_SEPARATORS = /[.\-/]+$/

export function findMentionToken(value: string, cursor: number): MentionToken | null {
  const end = Math.max(0, Math.min(cursor, value.length))
  let start = end
  while (start > 0) {
    const char = value[start - 1] ?? ""
    if (!QUERY_CHAR.test(char)) break
    start -= 1
  }
  if (start === 0) return null
  const at = start - 1
  if (value[at] !== "@") return null
  if (at > 0 && BEFORE_AT_BAD_CHAR.test(value[at - 1] ?? "")) return null
  return { start: at, end, query: value.slice(at + 1, end) }
}

function normalizedQuery(query: string): string {
  return query.trim().replace(/^@/, "").toLowerCase().replace(TRAILING_SEPARATORS, "")
}

function controlRank(control: ServerControl, query: string): number {
  const id = control.id.toLowerCase()
  const name = control.name.toLowerCase()
  if (id.startsWith(query) || name.startsWith(query)) return 0
  if (id.includes(query) || name.includes(query)) return 1
  if (control.kind.toLowerCase().includes(query)) return 2
  if (control.description.toLowerCase().includes(query)) return 3
  return -1
}

export function filterControls(
  controls: readonly ServerControl[],
  query: string,
): ServerControl[] {
  const normalized = normalizedQuery(query)
  if (!normalized) return [...controls]
  return controls
    .map((control, index) => ({ control, index, rank: controlRank(control, normalized) }))
    .filter((entry) => entry.rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.control)
}

export function insertMention(
  value: string,
  token: MentionToken,
  id: string,
): InsertMentionResult {
  const cleanID = id.trim().replace(/^@/, "")
  const start = Math.max(0, Math.min(token.start, value.length))
  const end = Math.max(start, Math.min(token.end, value.length))
  if (!cleanID) return { value, cursor: end }
  const following = value[end] ?? ""
  const insertion = following === " " ? `@${cleanID}` : `@${cleanID} `
  const cursor = start + insertion.length + (following === " " ? 1 : 0)
  return {
    value: `${value.slice(0, start)}${insertion}${value.slice(end)}`,
    cursor,
  }
}

export function moveHighlight(current: number, delta: number, count: number): number {
  if (count <= 0) return 0
  if (current < 0) return delta < 0 ? count - 1 : 0
  const raw = current + delta
  return ((raw % count) + count) % count
}

export function nextHighlight(current: number, count: number): number {
  return moveHighlight(current, 1, count)
}

export function previousHighlight(current: number, count: number): number {
  return moveHighlight(current, -1, count)
}

export function clampHighlight(current: number, count: number): number {
  if (count <= 0) return 0
  if (current < 0) return 0
  if (current >= count) return count - 1
  return current
}
