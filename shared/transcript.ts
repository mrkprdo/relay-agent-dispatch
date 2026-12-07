import type { Task, Transcript, TranscriptMessage } from "./types"

export interface TaskSessionRef {
  sessionID: string
  labels: string[]
}

export type CollectedTaskSession = TaskSessionRef

export interface TaskTranscriptSection {
  sessionID: string
  labels: string[]
  transcript: Transcript | null
  error: string | null
  truncated?: boolean
}

export type TranscriptSection = TaskTranscriptSection
export type SessionTranscriptSection = TaskTranscriptSection

export function collectTaskSessions(task: Task): TaskSessionRef[] {
  const ordered: TaskSessionRef[] = []
  const byID = new Map<string, TaskSessionRef>()

  function add(sessionID: string | null | undefined, label: string): void {
    if (!sessionID || !sessionID.trim()) return
    const existing = byID.get(sessionID)
    if (existing) {
      if (!existing.labels.includes(label)) existing.labels.push(label)
      return
    }
    const entry: TaskSessionRef = { sessionID, labels: [label] }
    byID.set(sessionID, entry)
    ordered.push(entry)
  }

  add(task?.harnessSessionID, "Harness")
  for (const subtask of task?.subtasks ?? []) {
    const label = subtask?.title
      ? `Subagent ${subtask.id} · ${subtask.title}`
      : subtask?.id
        ? `Subagent ${subtask.id}`
        : "Subagent"
    add(subtask?.sessionID, label)
  }
  add(task?.verification?.sessionID, "Verifier")
  for (const followUp of task?.followUps ?? []) {
    const label = followUp?.source ? `Follow-up · ${followUp.source}` : "Follow-up"
    add(followUp?.sessionID, label)
  }
  for (const log of task?.logs ?? []) {
    add(log?.sessionID, "Event log")
  }
  return ordered
}

function isoFromMs(value: number | null | undefined): string {
  if (value === null || value === undefined) return "-"
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? "-" : date.toISOString()
}

function exportedTimestamp(exportedAt?: Date | number | string | null): string {
  if (exportedAt instanceof Date) {
    return Number.isNaN(exportedAt.getTime()) ? new Date().toISOString() : exportedAt.toISOString()
  }
  if (typeof exportedAt === "number") return isoFromMs(exportedAt)
  if (typeof exportedAt === "string" && exportedAt) return exportedAt
  return new Date().toISOString()
}

function roleLabel(role: TranscriptMessage["role"]): string {
  if (role === "assistant") return "Agent"
  if (role === "user") return "Prompt"
  return "System"
}

function renderMessage(message: TranscriptMessage): string {
  const blocks: string[] = []
  blocks.push(`[${isoFromMs(message?.at)}] ${roleLabel(message?.role)}`)
  if (message?.text) blocks.push(message.text)
  if (message?.reasoning) blocks.push(`Reasoning:\n${message.reasoning}`)
  for (const tool of message?.tools ?? []) {
    const lines: string[] = [`Tool ${tool.name} (${tool.status})`]
    if (tool.input) lines.push(`Input: ${tool.input}`)
    if (tool.error) lines.push(`Error: ${tool.error}`)
    blocks.push(lines.join("\n"))
  }
  return blocks.join("\n\n")
}

function renderTranscriptBody(transcript: Transcript): string {
  if (!transcript?.messages?.length) return "No messages."
  return transcript.messages.map(renderMessage).join("\n\n")
}

function renderSectionBody(section: TaskTranscriptSection): string {
  const blocks: string[] = []
  if (section.error) {
    blocks.push(section.error)
  } else if (!section.transcript || !section.transcript.messages?.length) {
    blocks.push("No messages.")
  } else {
    blocks.push(renderTranscriptBody(section.transcript))
  }
  if (section.truncated) {
    blocks.push("Note: transcript capped at 200 messages by the server.")
  }
  return blocks.join("\n\n")
}

function labelsOf(section: TaskTranscriptSection): string[] {
  return section.labels?.length ? section.labels : ["Session"]
}

function sectionHeading(section: TaskTranscriptSection): string {
  return `=== ${labelsOf(section).join("; ")} — ${section.sessionID} ===`
}

function orderSections(
  task: Task,
  sections: TaskTranscriptSection[],
): TaskTranscriptSection[] {
  const collected = collectTaskSessions(task)
  if (collected.length !== sections.length) return sections
  const byID = new Map<string, TaskTranscriptSection>()
  for (const section of sections) {
    if (!section?.sessionID || byID.has(section.sessionID)) return sections
    byID.set(section.sessionID, section)
  }
  const ordered: TaskTranscriptSection[] = []
  for (const entry of collected) {
    const section = byID.get(entry.sessionID)
    if (!section) return sections
    ordered.push({
      ...section,
      labels: section.labels?.length ? section.labels : entry.labels,
    })
  }
  return ordered
}

export function formatTaskTranscript(
  task: Task,
  sections: TaskTranscriptSection[],
  exportedAt?: Date | number | string | null,
): string {
  const ordered = orderSections(task, sections ?? [])
  const seq = typeof task?.seq === "number" ? task.seq : 0
  const header = [
    `Relay job transcript — Job #${seq}`,
    `Title: ${task?.title ?? ""}`,
    `Task ID: ${task?.id ?? ""}`,
    `Status: ${task?.status ?? ""}`,
    `Created: ${isoFromMs(task?.createdAt)}`,
    `Started: ${isoFromMs(task?.startedAt)}`,
    `Finished: ${isoFromMs(task?.finishedAt)}`,
    `Exported: ${exportedTimestamp(exportedAt)}`,
  ].join("\n")

  const blocks: string[] = [header]
  blocks.push(`Brief:\n${task?.brief ?? ""}`)
  if (task?.summary) blocks.push(`Summary:\n${task.summary}`)
  if (task?.error) blocks.push(`Error:\n${task.error}`)

  if (ordered.length === 0) {
    blocks.push("Sessions:\n- none")
  } else {
    const index = ordered.map((section) => {
      const count = section.transcript?.messages?.length ?? 0
      const noun = count === 1 ? "message" : "messages"
      return `- ${labelsOf(section).join("; ")} — ${section.sessionID} (${count} ${noun})`
    })
    blocks.push(`Sessions:\n${index.join("\n")}`)
  }

  for (const section of ordered) {
    blocks.push(`${sectionHeading(section)}\n\n${renderSectionBody(section)}`)
  }

  return `${blocks.join("\n\n")}\n`
}

export function formatTranscript(transcript: Transcript, title?: string | null): string {
  const sessionID = transcript?.sessionID ?? ""
  const heading = title || sessionID || "Session"
  const blocks: string[] = [`=== ${heading} ===`]
  if (title && sessionID) blocks.push(`Session: ${sessionID}`)
  blocks.push(transcript ? renderTranscriptBody(transcript) : "No messages.")
  return `${blocks.join("\n\n")}\n`
}

export function slugify(value: string): string {
  const ascii = (value ?? "").normalize("NFD").replace(/\p{M}/gu, "")
  const slug = ascii
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .replace(/-+$/, "")
  return slug.slice(0, 60).replace(/-+$/, "")
}

export function taskTranscriptFilename(task: Pick<Task, "seq" | "title" | "id">): string {
  const seq = typeof task?.seq === "number" ? task.seq : 0
  const slug = slugify(task?.title ?? "") || slugify(task?.id ?? "") || String(seq)
  const safeSlug = slug.slice(0, 60).replace(/-+$/, "") || String(seq)
  return `relay-job-${seq}-${safeSlug}.txt`
}

export function sessionTranscriptFilename(sessionID: string, title?: string | null): string {
  const slug = slugify(title ?? "") || slugify(sessionID ?? "") || "session"
  const safeSlug = slug.slice(0, 60).replace(/-+$/, "") || "session"
  return `${safeSlug}.txt`
}
