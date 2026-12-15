import type {
  AppState,
  InquiryAnswer,
  InquiryCondition,
  InquiryField,
  PendingInquiry,
  PendingPermission,
  ProjectSummary,
  Task,
  TaskStatus,
} from "../shared/types"
import { tokenUsageTotal } from "../shared/usage"

type InquiryValue = string | number | boolean | string[]

const STATUS_ICON: Record<TaskStatus, string> = {
  queued: "⏳",
  planning: "🧠",
  running: "⚙️",
  reviewing: "🔍",
  done: "✅",
  failed: "❌",
  cancelled: "⏹",
}

const TERMINAL: TaskStatus[] = ["done", "failed", "cancelled"]

export interface ParsedCommand {
  command: string
  args: string
}

export function parseCommand(value: string): ParsedCommand | null {
  const text = value.trim()
  if (!text.startsWith("/")) return null
  const match = /^\/([A-Za-z0-9_]+)(?:@[A-Za-z0-9_]+)?(?:\s+([\s\S]*))?$/.exec(text)
  const command = match?.[1]
  if (!command) return null
  return { command: command.toLowerCase(), args: (match?.[2] ?? "").trim() }
}

export function parseSeq(value: string): number | null {
  const token = value.trim().split(/\s+/)[0]?.replace(/^#/, "") ?? ""
  if (!/^\d+$/.test(token)) return null
  const seq = Number(token)
  return Number.isInteger(seq) && seq > 0 ? seq : null
}

export interface NewJobArgs {
  brief: string
  startNow: boolean
}

export function parseNewJobArgs(value: string): NewJobArgs {
  const input = value.trim()
  const match = /^(now|queue)[ \t]+([\s\S]+)$/i.exec(input)
  if (!match) return { brief: input, startNow: false }
  return {
    brief: (match[2] ?? "").trim(),
    startNow: (match[1] ?? "").toLowerCase() === "now",
  }
}

export const CHAT_ACTION_START = "<<<RELAY_ACTION_JSON>>>"
export const CHAT_ACTION_END = "<<<END_RELAY_ACTION_JSON>>>"

export type ChatAction =
  | { type: "job"; title: string; brief: string; startNow: boolean }
  | { type: "cancel"; seq: number }
  | { type: "retry"; seq: number }
  | { type: "delete"; seq: number }
  | { type: "followup"; seq: number; text: string }

export interface ParsedChatAction {
  action: ChatAction | null
  reply: string
}

function chatActionText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null
  const text = value.trim()
  return text.length > 0 && text.length <= max ? text : null
}

function chatActionSeq(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : null
}

function toChatAction(value: unknown): ChatAction | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  const kind =
    typeof record.type === "string"
      ? record.type
      : typeof record.action === "string"
        ? record.action
        : typeof record.kind === "string"
          ? record.kind
          : null
  if (kind === "job") {
    const title = chatActionText(record.title, 120)
    const brief = chatActionText(record.brief, 4000)
    if (!title || !brief) return null
    return { type: "job", title, brief, startNow: record.startNow === true }
  }
  if (kind === "cancel" || kind === "retry" || kind === "delete") {
    const seq = chatActionSeq(record.seq)
    return seq === null ? null : { type: kind, seq }
  }
  if (kind === "followup") {
    const seq = chatActionSeq(record.seq)
    const text = chatActionText(record.text ?? record.message, 4000)
    if (seq === null || !text) return null
    return { type: "followup", seq, text }
  }
  return null
}

function stripChatActionBlocks(value: string): string {
  let stripped = ""
  let cursor = 0
  for (;;) {
    const start = value.indexOf(CHAT_ACTION_START, cursor)
    if (start === -1) {
      stripped += value.slice(cursor)
      break
    }
    stripped += value.slice(cursor, start)
    const end = value.indexOf(CHAT_ACTION_END, start + CHAT_ACTION_START.length)
    if (end === -1) break
    cursor = end + CHAT_ACTION_END.length
  }
  return stripped
    .split(CHAT_ACTION_END)
    .join("")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

export function parseChatAction(raw: string): ParsedChatAction {
  const reply = stripChatActionBlocks(raw)
  const start = raw.indexOf(CHAT_ACTION_START)
  if (start === -1) return { action: null, reply }
  const contentStart = start + CHAT_ACTION_START.length
  const end = raw.indexOf(CHAT_ACTION_END, contentStart)
  if (end === -1) return { action: null, reply }
  let value: unknown
  try {
    value = JSON.parse(raw.slice(contentStart, end).trim())
  } catch {
    return { action: null, reply }
  }
  return { action: toChatAction(value), reply }
}

export function isTerminal(status: TaskStatus): boolean {
  return TERMINAL.includes(status)
}

export function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
}

export function stripHtml(value: string): string {
  return value
    .replace(/<[^>]+>/g, "")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&")
}

export function truncate(value: string, max: number): string {
  const text = value.trim()
  if (text.length <= max) return text
  return `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…`
}

export function projectName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path
}

export function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  if (minutes < 60) return rest ? `${minutes}m ${rest}s` : `${minutes}m`
  const hours = Math.floor(minutes / 60)
  const remaining = minutes % 60
  return remaining ? `${hours}h ${remaining}m` : `${hours}h`
}

function formatAt(at: number | null): string {
  if (!at) return "—"
  return new Date(at).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

function statusIcon(status: TaskStatus): string {
  return STATUS_ICON[status] ?? "•"
}

function summarizeCounts(projects: ProjectSummary[]): string {
  const done = projects.reduce((sum, project) => sum + project.done, 0)
  const failed = projects.reduce((sum, project) => sum + project.failed, 0)
  const queued = projects.reduce((sum, project) => sum + project.queued, 0)
  return `${projects.length} project(s) · ${queued} queued · ${done} done · ${failed} failed`
}

export function formatStatus(state: AppState): string {
  const active = state.projects.find((project) => project.isActive) ?? null
  const runner = state.runner
  const runnerState = runner.running ? "running" : runner.paused ? "paused" : "idle"
  const connection = state.connection.ok
    ? `online${state.connection.version ? ` (${escapeHtml(state.connection.version)})` : ""}`
    : "offline"
  const telegram = !state.settings.hasTelegramToken
    ? "not configured"
    : state.telegram.lastError
      ? `error: ${escapeHtml(truncate(state.telegram.lastError, 300))}`
      : state.telegram.running
        ? `online${state.telegram.botUsername ? ` as @${escapeHtml(state.telegram.botUsername)}` : ""}`
        : "starting"
  const lines = [
    "<b>Relay status</b>",
    active
      ? `Project: <b>${escapeHtml(projectName(active.path))}</b> · ${escapeHtml(active.path)}`
      : "Project: none selected",
    `Queue: ${runnerState}${active ? ` · ${active.queued} queued · ${active.active} active` : ""}`,
    `OpenCode: ${connection}`,
    `Telegram: ${telegram}`,
    `Attention: ${state.pendingPermissions.length} approval(s) · ${state.pendingInquiries.length} question(s)`,
    summarizeCounts(state.projects),
  ]
  return lines.join("\n")
}

export function formatChatSnapshot(state: AppState): string {
  const active = state.projects.find((project) => project.isActive) ?? null
  const projectPath = active?.path ?? state.project?.path ?? null
  const runnerState = state.runner.running ? "running" : state.runner.paused ? "paused" : "idle"
  const lines = [
    "Relay snapshot",
    projectPath
      ? `Project: ${projectName(projectPath)} (${projectPath})`
      : "Project: none selected",
    `Runner: ${runnerState}`,
  ]
  if (active) lines.push(`Queue: ${active.queued} queued · ${active.active} active`)
  lines.push(
    `Pending: ${state.pendingPermissions.length} approval(s) · ${state.pendingInquiries.length} question(s)`,
  )
  const recent = [...state.tasks].sort((a, b) => b.seq - a.seq).slice(0, 10)
  lines.push("Recent jobs:")
  if (recent.length === 0) {
    lines.push("(none)")
  } else {
    for (const task of recent) {
      const title = truncate(task.title.replace(/\s+/g, " "), 120)
      lines.push(title ? `#${task.seq} ${task.status} ${title}` : `#${task.seq} ${task.status}`)
    }
  }
  return truncate(lines.join("\n"), 3000)
}

export function formatProjects(projects: ProjectSummary[]): string {
  if (projects.length === 0) return "No projects yet. Open Relay and choose a folder."
  const lines = ["<b>Projects</b>"]
  projects.forEach((project, index) => {
    const marker = project.isActive ? "▶" : "•"
    const state = project.paused ? "paused" : "ready"
    lines.push(
      `${marker} <b>${index + 1}.</b> ${escapeHtml(projectName(project.path))} · ${project.queued} queued · ${project.active} active · ${project.done} done · ${project.failed} failed · ${state}`,
    )
  })
  lines.push("Switch with /project &lt;number&gt;.")
  return lines.join("\n")
}

export function formatJobs(tasks: Task[], limit: number): string {
  if (tasks.length === 0) return "No jobs in this project yet. Add one with /new."
  const sorted = [...tasks].sort((a, b) => b.seq - a.seq).slice(0, limit)
  const lines = [`<b>Jobs</b> · showing ${sorted.length} of ${tasks.length}`]
  for (const task of sorted) {
    lines.push(
      `${statusIcon(task.status)} <b>#${task.seq}</b> ${escapeHtml(truncate(task.title, 100))} · ${task.status}`,
    )
  }
  lines.push("Details: /job &lt;number&gt;")
  return lines.join("\n")
}

export function formatJob(task: Task, projectPath: string): string {
  const lines = [
    `<b>#${task.seq} · ${escapeHtml(truncate(task.title, 140))}</b>`,
    `Status: ${statusIcon(task.status)} ${task.status}`,
    `Project: ${escapeHtml(projectName(projectPath))}`,
    `Created: ${formatAt(task.createdAt)}`,
  ]
  if (task.startedAt) {
    const end = task.finishedAt ?? Date.now()
    lines.push(`Run time: ${formatDuration(end - task.startedAt)}`)
  }
  if (task.plan) {
    const counts = new Map<string, number>()
    for (const subtask of task.subtasks) {
      counts.set(subtask.status, (counts.get(subtask.status) ?? 0) + 1)
    }
    const detail = [...counts.entries()].map(([status, count]) => `${count} ${status}`).join(", ")
    lines.push(`Plan: ${task.subtasks.length} subtask(s)${detail ? ` · ${detail}` : ""}`)
  }
  const effort: string[] = []
  if (task.effort.harness !== undefined) {
    effort.push(`Harness ${task.effort.harness ?? "model default"}`)
  }
  if (task.effort.subagent !== undefined) {
    effort.push(`Subagent ${task.effort.subagent ?? "model default"}`)
  }
  if (effort.length) lines.push(`Effort: ${effort.join(" · ")}`)
  if (task.verification.status !== "skipped") {
    lines.push(`Verification: ${task.verification.status}`)
  }
  if (task.worktree) {
    const error = task.worktree.error
      ? ` · ${escapeHtml(truncate(task.worktree.error, 200))}`
      : ""
    lines.push(
      `Worktree: ${task.worktree.status} · ${escapeHtml(task.worktree.branch)}${error}`,
    )
  }
  if (task.cost > 0) {
    lines.push(`Cost: $${task.cost.toFixed(task.cost < 1 ? 3 : 2)}`)
  }
  if (tokenUsageTotal(task.tokens) > 0) {
    const usage = task.tokens
    const parts = [
      `in ${usage.input.toLocaleString()}`,
      `out ${usage.output.toLocaleString()}`,
    ]
    if (usage.reasoning > 0) parts.push(`reasoning ${usage.reasoning.toLocaleString()}`)
    if (usage.cacheRead > 0 || usage.cacheWrite > 0) {
      parts.push(
        `cache ${usage.cacheRead.toLocaleString()}/${usage.cacheWrite.toLocaleString()}`,
      )
    }
    lines.push(
      `Tokens used: ${tokenUsageTotal(usage).toLocaleString()} (${parts.join(" · ")})`,
    )
  }
  if (task.error) {
    lines.push(`Error: ${escapeHtml(truncate(task.error, 600))}`)
  }
  if (task.summary) {
    lines.push(`Summary: ${escapeHtml(truncate(task.summary, 900))}`)
  }
  if (task.status === "queued" || isTerminal(task.status)) {
    const actions = []
    if (task.status === "queued") actions.push(`/cancel ${task.seq}`)
    if (isTerminal(task.status)) {
      actions.push(`/retry ${task.seq}`)
      if (task.subtasks.some((subtask) => subtask.sessionID)) {
        actions.push(`/followup ${task.seq} &lt;message&gt;`)
      }
      actions.push(`/delete ${task.seq}`)
    }
    if (actions.length) lines.push(`Actions: ${actions.join(" · ")}`)
  }
  return lines.join("\n")
}

function taskReference(task: Task | null): string {
  return task ? `#${task.seq} ${escapeHtml(truncate(task.title, 100))}` : "unknown job"
}

export function formatPermission(
  permission: PendingPermission,
  task: Task | null,
  projectPath: string | null = null,
): string {
  const resources = permission.resources.length
    ? permission.resources.map((resource) => escapeHtml(truncate(resource, 200))).join(", ")
    : "all"
  const lines = [
    "🔐 <b>Approval needed</b>",
    `Job: ${taskReference(task)}${projectPath ? ` · ${escapeHtml(projectName(projectPath))}` : ""}`,
    `Action: <code>${escapeHtml(permission.action)}</code>`,
    `Resources: ${resources}`,
  ]
  if (permission.message) {
    lines.push(`Reason: ${escapeHtml(truncate(permission.message, 600))}`)
  }
  return lines.join("\n")
}

export function formatPermissionLine(
  permission: PendingPermission,
  task: Task | null,
  code: string,
  projectPath: string | null = null,
): string {
  const resources = permission.resources.length
    ? ` · ${escapeHtml(truncate(permission.resources.join(", "), 140))}`
    : ""
  const project = projectPath ? ` · ${escapeHtml(projectName(projectPath))}` : ""
  return `🔐 <code>${code}</code> · <code>${escapeHtml(permission.action)}</code>${resources} · ${taskReference(task)}${project}`
}

export function formatInquiry(
  inquiry: PendingInquiry,
  task: Task | null,
  code: string,
  projectPath: string | null = null,
): string {
  const lines = [
    "❓ <b>Agent question</b>",
    `Job: ${taskReference(task)}${projectPath ? ` · ${escapeHtml(projectName(projectPath))}` : ""}`,
    `From: ${escapeHtml(inquiry.source)}`,
    "",
    `<b>${escapeHtml(inquiry.title)}</b>`,
  ]
  const fields = inquiry.fields.filter((field) => !field.hidden)
  const answerable = fields.filter((field) => field.type !== "external")
  if (answerable.length === 1) {
    lines.push("Reply to this message with the answer.")
  } else if (answerable.length > 1) {
    lines.push("Reply with one <code>key = value</code> per line.")
  }
  lines.push(`Or use <code>/answer ${code} key=value …</code>`, "")
  for (const field of fields) {
    lines.push(formatField(field))
  }
  return lines.join("\n")
}

function formatField(field: InquiryField): string {
  const required = field.required ? " *" : ""
  const lines = [
    `• <b>${escapeHtml(field.title)}</b>${required} · <code>${escapeHtml(field.key)}</code> · ${field.type}`,
  ]
  if (field.description) {
    lines.push(`  ${escapeHtml(truncate(field.description, 240))}`)
  }
  if (field.options.length > 0) {
    const options = field.options
      .slice(0, 12)
      .map((option) => `${escapeHtml(option.value)}${option.label !== option.value ? ` (${escapeHtml(option.label)})` : ""}`)
      .join(", ")
    lines.push(`  Options: ${options}${field.options.length > 12 ? ", …" : ""}`)
  }
  if (field.type === "external") {
    if (field.url) lines.push(`  Link: ${escapeHtml(field.url)}`)
    return lines.join("\n")
  }
  if (field.type === "boolean") {
    lines.push("  Values: true / false")
  }
  if (field.type === "multiselect") {
    lines.push("  Values: comma separated")
  }
  if (field.defaultValue !== null) {
    const value = Array.isArray(field.defaultValue)
      ? field.defaultValue.join(", ")
      : String(field.defaultValue)
    lines.push(`  Default: ${escapeHtml(truncate(value, 160))}`)
  }
  return lines.join("\n")
}

export function formatInquiryLine(
  inquiry: PendingInquiry,
  task: Task | null,
  code: string,
  projectPath: string | null = null,
): string {
  const project = projectPath ? ` · ${escapeHtml(projectName(projectPath))}` : ""
  return `❓ <code>${code}</code> · ${taskReference(task)}${project} · ${escapeHtml(truncate(inquiry.title, 180))}`
}

export function formatHelp(): string {
  return [
    "<b>Relay remote control</b>",
    "Plain text — chat with the agent: ask a question, check status, or describe work to start a job",
    "/status — queue, connection, and project summary",
    "/jobs [n] — recent jobs in the active project",
    "/job &lt;n&gt; — job details",
    "/new [now|queue] &lt;brief&gt; — add a job; now starts it immediately",
    "/run — start the queue",
    "/pause — pause the queue",
    "/rescan — rebuild the cached project brief",
    "/retry &lt;n&gt; — reset a finished job, then choose now or queue",
    "/cancel &lt;n&gt; — cancel a running or queued job",
    "/delete &lt;n&gt; — remove a finished job and its worktree",
    "/followup &lt;n&gt; &lt;message&gt; — steer a finished job's latest subagent",
    "/pending — approvals and questions waiting for you",
    "/allow &lt;code&gt; · /always &lt;code&gt; · /deny &lt;code&gt; — answer an approval",
    "/answer &lt;code&gt; … — answer an agent question",
    "/projects · /project &lt;n&gt; — list and switch projects",
    "/notify on|off — toggle job start/finish messages",
    "/chat reset — start a fresh chat conversation",
    "/id — show this chat's id",
  ].join("\n")
}

function initialValues(fields: InquiryField[]): Record<string, InquiryValue> {
  const values: Record<string, InquiryValue> = {}
  for (const field of fields) {
    if (field.type === "boolean") {
      values[field.key] = field.defaultValue === true
      continue
    }
    if (field.type === "multiselect") {
      values[field.key] = Array.isArray(field.defaultValue) ? [...field.defaultValue] : []
      continue
    }
    if (field.type === "number" || field.type === "integer") {
      values[field.key] =
        typeof field.defaultValue === "number" ? field.defaultValue : ""
      continue
    }
    if (field.type === "string") {
      values[field.key] =
        typeof field.defaultValue === "string" ? field.defaultValue : ""
    }
  }
  return values
}

function conditionMet(
  condition: InquiryCondition,
  values: Record<string, InquiryValue>,
): boolean {
  const current = values[condition.key]
  const expected = String(condition.value)
  const equal = Array.isArray(current)
    ? current.some((item) => item === expected)
    : current !== undefined && String(current) === expected
  return condition.op === "eq" ? equal : !equal
}

function visibleFields(
  fields: InquiryField[],
  values: Record<string, InquiryValue>,
): InquiryField[] {
  return fields.filter(
    (field) =>
      !field.hidden && field.when.every((condition) => conditionMet(condition, values)),
  )
}

function missingValue(field: InquiryField, values: Record<string, InquiryValue>): boolean {
  if (!field.required || field.type === "external") return false
  if (field.type === "boolean") return false
  const value = values[field.key]
  if (field.type === "multiselect") {
    return !Array.isArray(value) || value.length < Math.max(1, field.minItems ?? 1)
  }
  if (field.type === "number" || field.type === "integer") {
    return value === "" || value === undefined || !Number.isFinite(Number(value))
  }
  return String(value ?? "").trim() === ""
}

function buildAnswer(
  fields: InquiryField[],
  values: Record<string, InquiryValue>,
): InquiryAnswer {
  const answer: InquiryAnswer = {}
  for (const field of fields) {
    const value = values[field.key]
    if (field.type === "external") continue
    if (field.type === "boolean") {
      answer[field.key] = value === true
      continue
    }
    if (field.type === "multiselect") {
      if (Array.isArray(value) && value.length > 0) answer[field.key] = value
      continue
    }
    if (field.type === "number" || field.type === "integer") {
      if (value === "" || value === undefined) continue
      const number = Number(value)
      if (Number.isFinite(number)) answer[field.key] = number
      continue
    }
    const text = String(value ?? "").trim()
    if (text) answer[field.key] = text
  }
  return answer
}

function resolveOption(field: InquiryField, token: string): string | null {
  const lower = token.toLowerCase()
  const match =
    field.options.find((option) => option.value === token) ??
    field.options.find((option) => option.value.toLowerCase() === lower) ??
    field.options.find((option) => option.label.toLowerCase() === lower)
  return match?.value ?? null
}

function parseBoolean(value: string): boolean | null {
  const lower = value.toLowerCase()
  if (["true", "yes", "1", "on"].includes(lower)) return true
  if (["false", "no", "0", "off"].includes(lower)) return false
  return null
}

function coerceField(
  field: InquiryField,
  raw: string,
): { value: InquiryValue } | { error: string } {
  const text = raw.trim()
  if (field.type === "external") {
    return { error: `"${field.title}" is answered through its link, not chat.` }
  }
  if (field.type === "boolean") {
    const parsed = parseBoolean(text)
    if (parsed === null) {
      return { error: `"${field.title}" expects true or false.` }
    }
    return { value: parsed }
  }
  if (field.type === "number" || field.type === "integer") {
    if (text === "") return { error: `"${field.title}" expects a number.` }
    const number = Number(text)
    if (!Number.isFinite(number)) return { error: `"${field.title}" expects a number.` }
    if (field.type === "integer" && !Number.isInteger(number)) {
      return { error: `"${field.title}" expects a whole number.` }
    }
    if (field.min !== null && number < field.min) {
      return { error: `"${field.title}" must be at least ${field.min}.` }
    }
    if (field.max !== null && number > field.max) {
      return { error: `"${field.title}" must be at most ${field.max}.` }
    }
    return { value: number }
  }
  if (field.type === "multiselect") {
    const tokens = text
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean)
    if (tokens.length === 0) return { value: [] }
    const values: string[] = []
    for (const token of tokens) {
      const option = resolveOption(field, token)
      if (option !== null) {
        values.push(option)
        continue
      }
      if (field.custom) {
        values.push(token)
        continue
      }
      const valid = field.options.map((item) => item.value).join(", ")
      return { error: `"${field.title}" does not allow "${token}". Options: ${valid}` }
    }
    const unique = [...new Set(values)]
    if (field.minItems !== null && unique.length < field.minItems) {
      return { error: `"${field.title}" needs at least ${field.minItems} option(s).` }
    }
    if (field.maxItems !== null && unique.length > field.maxItems) {
      return { error: `"${field.title}" allows at most ${field.maxItems} option(s).` }
    }
    return { value: unique }
  }
  let value = text
  if (field.options.length > 0) {
    const option = resolveOption(field, text)
    if (option !== null) {
      value = option
    } else if (!field.custom) {
      const valid = field.options.map((item) => item.value).join(", ")
      return { error: `"${field.title}" does not allow "${text}". Options: ${valid}` }
    }
  }
  if (field.minLength !== null && value.length < field.minLength) {
    return { error: `"${field.title}" needs at least ${field.minLength} character(s).` }
  }
  if (field.maxLength !== null && value.length > field.maxLength) {
    return { error: `"${field.title}" allows at most ${field.maxLength} character(s).` }
  }
  return { value }
}

export type InquiryParseResult =
  | { answer: InquiryAnswer; error: null }
  | { answer: null; error: string }

export function parseInquiryAnswer(
  inquiry: PendingInquiry,
  input: string,
): InquiryParseResult {
  const values = initialValues(inquiry.fields)
  const visible = visibleFields(inquiry.fields, values)
  const raw = input.trim()
  const provided = new Map<string, string>()

  if (raw) {
    const lines = raw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
    const assignments = lines.filter((line) => line.includes("="))
    const single = visible.filter((field) => field.type !== "external")
    if (assignments.length === lines.length) {
      for (const line of assignments) {
        const at = line.indexOf("=")
        const key = line.slice(0, at).trim()
        const value = line.slice(at + 1).trim()
        if (!key) return { answer: null, error: "Every answer line needs a field key." }
        if (!inquiry.fields.some((field) => field.key === key)) {
          if (single.length === 1) {
            provided.clear()
            provided.set(single[0]!.key, raw)
            break
          }
          const keys = inquiry.fields.map((field) => field.key).join(", ")
          return { answer: null, error: `Unknown field "${key}". Fields: ${keys}` }
        }
        provided.set(key, value)
      }
    } else if (lines.length === 1 && single.length === 1) {
      provided.set(single[0]!.key, raw)
    } else {
      const example = visible
        .filter((field) => field.type !== "external")
        .slice(0, 3)
        .map((field) => `${field.key} = …`)
        .join("\n")
      return {
        answer: null,
        error: `Use one field per line, for example:\n${example || "answer = …"}`,
      }
    }
  }

  for (const [key, text] of provided) {
    const field = inquiry.fields.find((item) => item.key === key)
    if (!field) {
      const keys = inquiry.fields.map((item) => item.key).join(", ")
      return { answer: null, error: `Unknown field "${key}". Fields: ${keys}` }
    }
    if (field.hidden) {
      return { answer: null, error: `"${field.title}" is not available for this question.` }
    }
    const result = coerceField(field, text)
    if ("error" in result) return { answer: null, error: result.error }
    values[key] = result.value
  }

  const nowVisible = visibleFields(inquiry.fields, values)
  for (const key of provided.keys()) {
    const field = inquiry.fields.find((item) => item.key === key)
    if (!field) continue
    if (!nowVisible.some((item) => item.key === key)) {
      return { answer: null, error: `"${field.title}" is not available for this question.` }
    }
  }
  const missing = nowVisible.filter((field) => missingValue(field, values))
  if (missing.length > 0) {
    return {
      answer: null,
      error: `Answer ${missing.map((field) => `"${field.title}"`).join(", ")} before sending.`,
    }
  }

  return { answer: buildAnswer(nowVisible, values), error: null }
}
