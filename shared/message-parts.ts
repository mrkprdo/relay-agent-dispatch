export interface PlanStepView {
  id: string
  title: string
  instructions: string
  acceptance: string
  files: string[]
  dependsOn: string[]
}

export interface PlanView {
  goal: string
  context: string
  steps: PlanStepView[]
  verify: string
}

export interface ProjectView {
  brief: string
}

export interface VerifyView {
  passed: boolean | null
  summary: string
  issues: string[]
}

export type MessagePart =
  | { type: "text"; text: string }
  | { type: "plan"; plan: PlanView | null; raw: string }
  | { type: "project"; project: ProjectView | null; raw: string }
  | { type: "verify"; verify: VerifyView | null; raw: string }

const BLOCK_PATTERN = /<<<(PLAN|PROJECT|VERIFY)_JSON>>>([\s\S]*?)<<<END_\1_JSON>>>/g

function record(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function text(value: unknown): string {
  if (typeof value === "string") return value.trim()
  if (typeof value === "number" || typeof value === "boolean") return String(value)
  return ""
}

function textList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(text).filter(Boolean)
  const single = text(value)
  return single ? [single] : []
}

function parseJson(raw: string): unknown {
  const trimmed = raw.trim()
  if (!trimmed) return null
  try {
    return JSON.parse(trimmed)
  } catch {
    const first = trimmed.indexOf("{")
    const last = trimmed.lastIndexOf("}")
    if (first === -1 || last <= first) return null
    try {
      return JSON.parse(trimmed.slice(first, last + 1))
    } catch {
      return null
    }
  }
}

export function readPlan(value: unknown): PlanView | null {
  const outer = record(value)
  if (!outer) return null
  const plan = record(outer.plan) ?? outer
  const rows = Array.isArray(plan.subtasks) ? plan.subtasks : []
  const steps: PlanStepView[] = []
  for (const [index, row] of rows.entries()) {
    const item = record(row)
    if (!item) continue
    steps.push({
      id: text(item.id) || `s${index + 1}`,
      title: text(item.title) || `Step ${index + 1}`,
      instructions: text(item.instructions ?? item.description ?? item.prompt),
      acceptance: text(item.acceptance ?? item.done ?? item.criteria),
      files: textList(item.files ?? item.paths),
      dependsOn: textList(item.dependsOn ?? item.depends ?? item.after),
    })
  }
  const view: PlanView = {
    goal: text(plan.task ?? plan.goal),
    context: text(plan.context ?? plan.summary),
    steps,
    verify: text(plan.verify),
  }
  return view.goal || view.context || view.steps.length > 0 ? view : null
}

export function readProject(value: unknown): ProjectView | null {
  const outer = record(value)
  if (!outer) return null
  const nested = record(outer.project)
  const brief = text(nested?.brief ?? outer.brief ?? outer.project ?? outer.summary)
  return brief ? { brief } : null
}

export function readVerification(value: unknown): VerifyView | null {
  const outer = record(value)
  if (!outer) return null
  const status = text(outer.status).toLowerCase()
  const passed =
    status === "pass" || status === "passed"
      ? true
      : status === "fail" || status === "failed" || status === "blocked"
        ? false
        : null
  const summary = text(outer.summary ?? outer.result ?? outer.report)
  const issues = textList(outer.issues)
  if (!summary && issues.length === 0 && passed === null) return null
  return { passed, summary, issues }
}

function pushText(parts: MessagePart[], value: string): void {
  const clean = value.trim()
  if (clean) parts.push({ type: "text", text: clean })
}

export function splitMessage(text: string): MessagePart[] {
  const parts: MessagePart[] = []
  let cursor = 0
  for (const match of text.matchAll(BLOCK_PATTERN)) {
    const at = match.index ?? 0
    pushText(parts, text.slice(cursor, at))
    const raw = (match[2] ?? "").trim()
    const parsed = parseJson(raw)
    const kind = match[1]
    if (kind === "PLAN") {
      parts.push({ type: "plan", plan: readPlan(parsed), raw })
    } else if (kind === "PROJECT") {
      parts.push({ type: "project", project: readProject(parsed), raw })
    } else {
      parts.push({ type: "verify", verify: readVerification(parsed), raw })
    }
    cursor = at + match[0].length
  }
  pushText(parts, text.slice(cursor))
  return parts.length > 0 ? parts : [{ type: "text", text }]
}

export function hasStructuredParts(parts: MessagePart[]): boolean {
  return parts.some((part) => part.type !== "text")
}
