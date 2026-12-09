import type { Task } from "./types"

export const FORK_BRIEF_LIMIT = 18000

export const FORK_TITLE_LIMIT = 120

export const FORK_DEFAULT_INSTRUCTION =
  "Continue the original brief. Fix what failed in the previous attempt and finish the remaining work."

const TRUNCATION_MARKER = "\n… (truncated)"

export interface ForkDraft {
  title: string
  brief: string
}

type SectionKey = "header" | "brief" | "outcome" | "plan" | "followUps" | "branch" | "next"

interface Section {
  key: SectionKey
  text: string
}

const SHARED_SECTION_KEYS: ReadonlySet<SectionKey> = new Set<SectionKey>([
  "brief",
  "outcome",
  "plan",
  "followUps",
])

const FIXED_SECTION_CAPS: Record<string, number> = {
  header: 500,
  branch: 1200,
  next: 1500,
}

export function canForkTask(task: Task): boolean {
  if (!task) return false
  if (task.status !== "done" && task.status !== "failed") return false
  if (task.quickShot === true) return false
  return typeof task.startedAt === "number" && Number.isFinite(task.startedAt)
}

export function buildForkDraft(task: Task, instruction = ""): ForkDraft {
  const seq = numeric(task.seq) ?? 0
  const taskTitle = text(task.title)
  const title = clipTitle(
    taskTitle ? `Fork of #${seq}: ${taskTitle}` : `Fork of #${seq}`,
    FORK_TITLE_LIMIT,
  )
  const brief = fitSections(buildSections(task, seq, instruction), FORK_BRIEF_LIMIT)
  return { title, brief }
}

function buildSections(task: Task, seq: number, instruction: string): Section[] {
  const sections: Array<Section | null> = [
    headerSection(task, seq),
    briefSection(task),
    outcomeSection(task),
    planSection(task),
    followUpsSection(task),
    branchSection(task),
    nextSection(instruction),
  ]
  return sections.filter((section): section is Section => section !== null && section.text !== "")
}

function headerSection(task: Task, seq: number): Section {
  const taskTitle = text(task.title)
  const status = text(task.status)
  const sourceID = text(task.id)
  const lines = [
    `# Fork of job #${seq}${taskTitle ? `: ${taskTitle}` : ""}`,
    "",
    sourceID
      ? `Forked from task ${sourceID}${status ? ` (previous status: ${status})` : ""}.`
      : "This is a fork of an earlier job.",
    "This job starts with fresh OpenCode sessions and a fresh git worktree. Nothing from the previous sessions carries over, and previous changes may not be present in this worktree. Verify them before relying on them.",
  ]
  return { key: "header", text: lines.join("\n") }
}

function briefSection(task: Task): Section | null {
  const brief = text(task.brief)
  if (!brief) return null
  return { key: "brief", text: `## Original brief\n\n${brief}` }
}

function outcomeSection(task: Task): Section {
  const lines = ["## Previous outcome", "", `Status: ${text(task.status) || "unknown"}`]
  const summary = labeled("Summary", task.summary)
  if (summary) lines.push(summary)
  const error = labeled("Error", task.error)
  if (error) lines.push(error)
  const verification = task.verification
  if (verification) {
    const status = text(verification.status)
    if (status) lines.push(`Verification: ${status}`)
    const verificationSummary = labeled("Verification summary", verification.summary)
    if (verificationSummary) lines.push(verificationSummary)
    const issues = labeled("Verification issues", verification.error)
    if (issues) lines.push(issues)
  }
  return { key: "outcome", text: lines.join("\n") }
}

function planSection(task: Task): Section | null {
  const plan = task.plan
  const subtasks = Array.isArray(task.subtasks) ? task.subtasks : []
  if (!plan && subtasks.length === 0) return null
  const blocks: string[] = ["## Previous plan"]
  if (plan) {
    const goal = labeled("Goal", plan.task)
    if (goal) blocks.push(goal)
    const context = labeled("Context", plan.context)
    if (context) blocks.push(context)
  }
  for (const subtask of subtasks) {
    const id = text(subtask.id) || "?"
    const title = text(subtask.title)
    const status = text(subtask.status)
    const lines = [
      `### ${id}${title ? ` · ${title}` : ""}${status ? ` (${status})` : ""}`,
    ]
    const agentId = text(subtask.agentId)
    if (agentId) lines.push(`Agent: ${agentId}`)
    const files = Array.isArray(subtask.files) ? subtask.files.map(text).filter(Boolean) : []
    if (files.length > 0) lines.push(`Files: ${files.join(", ")}`)
    const result = labeled("Result", subtask.result)
    if (result) lines.push(result)
    const error = labeled("Error", subtask.error)
    if (error) lines.push(error)
    blocks.push(lines.join("\n"))
  }
  if (blocks.length === 1) return null
  return { key: "plan", text: blocks.join("\n\n") }
}

function followUpsSection(task: Task): Section | null {
  const followUps = Array.isArray(task.followUps) ? task.followUps : []
  if (followUps.length === 0) return null
  const blocks: string[] = ["## Follow-ups"]
  followUps.forEach((followUp, index) => {
    const source = text(followUp.source)
    const status = text(followUp.status)
    const lines = [
      `### Follow-up ${index + 1}${source ? ` · ${source}` : ""}${status ? ` (${status})` : ""}`,
    ]
    const body = labeled("Text", followUp.text)
    if (body) lines.push(body)
    const result = labeled("Result", followUp.result)
    if (result) lines.push(result)
    const error = labeled("Error", followUp.error)
    if (error) lines.push(error)
    blocks.push(lines.join("\n"))
  })
  return { key: "followUps", text: blocks.join("\n\n") }
}

function branchSection(task: Task): Section | null {
  const worktree = task.worktree
  if (!worktree) return null
  const branch = text(worktree.branch)
  const base = text(worktree.baseBranch) || "HEAD"
  const status = text(worktree.status)
  if (status === "merged") {
    const message = branch
      ? `Branch ${branch} was merged into ${base}. Its changes are already part of the base branch, and this fork starts from the current HEAD.`
      : `The previous worktree was merged into ${base}. This fork starts from the current HEAD.`
    return { key: "branch", text: `## Branch\n\n${message}` }
  }
  if (!branch) {
    return {
      key: "branch",
      text: `## Branch\n\nThe previous worktree was not merged${status ? ` (status: ${status})` : ""}. Its changes are not in this worktree.`,
    }
  }
  return {
    key: "branch",
    text: [
      "## Branch",
      "",
      `Previous branch: ${branch} (based on ${base})`,
      "Its changes are NOT in this worktree. Review them before redoing the work:",
      "",
      `git diff ${base}...${branch}`,
    ].join("\n"),
  }
}

function nextSection(instruction: string): Section {
  const body = text(instruction) || FORK_DEFAULT_INSTRUCTION
  return { key: "next", text: `## What to do next\n\n${body}` }
}

function fitSections(sections: Section[], limit: number): string {
  if (sections.length === 0) return ""
  const separatorCost = Math.max(0, sections.length - 1) * 2
  let fixedUsed = separatorCost
  for (const section of sections) {
    if (SHARED_SECTION_KEYS.has(section.key)) continue
    const cap = FIXED_SECTION_CAPS[section.key] ?? limit
    fixedUsed += Math.min(section.text.length, cap)
  }
  const sharedCount = sections.filter((section) => SHARED_SECTION_KEYS.has(section.key)).length
  const remaining = Math.max(0, limit - fixedUsed)
  const sharedCap = sharedCount > 0 ? Math.max(1, Math.floor(remaining / sharedCount)) : 0
  const rendered = sections.map((section) =>
    clip(
      section.text,
      SHARED_SECTION_KEYS.has(section.key)
        ? sharedCap
        : (FIXED_SECTION_CAPS[section.key] ?? limit),
    ),
  )
  return clip(rendered.join("\n\n"), limit)
}

function clip(value: string, limit: number): string {
  if (value.length <= limit) return value
  if (limit <= TRUNCATION_MARKER.length) return value.slice(0, Math.max(0, limit))
  return `${value.slice(0, limit - TRUNCATION_MARKER.length).trimEnd()}${TRUNCATION_MARKER}`
}

function clipTitle(value: string, limit: number): string {
  const title = value.trim()
  if (title.length <= limit) return title
  if (limit <= 1) return title.slice(0, Math.max(0, limit))
  return `${title.slice(0, limit - 1).trimEnd()}…`
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : ""
}

function numeric(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null
}

function labeled(label: string, value: unknown): string | null {
  const body = text(value)
  return body ? `${label}: ${body}` : null
}
