import { existsSync, realpathSync } from "node:fs"
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises"
import { randomUUID } from "node:crypto"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import type {
  AppState,
  JobTemplate,
  LogEntry,
  LogLevel,
  ProjectContext,
  ProjectRepoIdentity,
  ProjectSummary,
  PublicSettings,
  RunnerState,
  Settings,
  Task,
  TaskAttachment,
  TaskEffort,
  TaskFork,
  TaskMode,
  TaskWorktree,
  TelegramChatSession,
  TelegramResumeAction,
  TelegramResumeState,
  TelegramStatus,
} from "../shared/types"
import { defaultSpecialtyAgents, normalizeAgentID, normalizeSpecialtyAgents } from "../shared/agents"
import { normalizeEffort } from "../shared/effort"
import {
  normalizeModelChoice,
  normalizeSessionUsage,
  normalizeTokenUsage,
  zeroTokenUsage,
} from "../shared/usage"
import { repoIdentity } from "./git"

export interface ProjectRecord {
  path: string
  tasks: Task[]
  project: ProjectContext | null
  runner: RunnerState
  lastActiveAt: number
  repo: ProjectRepoIdentity | null
}

export interface InternalState {
  settings: Settings
  projects: Record<string, ProjectRecord>
  pendingPermissions: AppState["pendingPermissions"]
  pendingInquiries: AppState["pendingInquiries"]
  connection: AppState["connection"]
  telegram: TelegramStatus
  telegramResume: TelegramResumeState
  orphanedSessionIDs: string[]
  revision: number
}

function newTelegramStatus(): TelegramStatus {
  return {
    enabled: false,
    running: false,
    botUsername: null,
    lastError: null,
    updatedAt: null,
  }
}

function newTelegramResume(): TelegramResumeState {
  return { offset: 0, actionCounter: 0, actions: [], chats: [] }
}

const TELEGRAM_RESUME_ACTION_KINDS: ReadonlySet<string> = new Set([
  "permission",
  "cancel",
  "retry",
  "delete",
  "start",
])

function normalizeTelegramResume(value: unknown): TelegramResumeState {
  if (!value || typeof value !== "object") return newTelegramResume()
  const resume = value as Partial<TelegramResumeState>
  const offset =
    typeof resume.offset === "number" && Number.isFinite(resume.offset)
      ? Math.max(0, Math.floor(resume.offset))
      : 0
  const actionCounter =
    typeof resume.actionCounter === "number" && Number.isFinite(resume.actionCounter)
      ? Math.max(0, Math.floor(resume.actionCounter))
      : 0
  const actions: TelegramResumeAction[] = []
  if (Array.isArray(resume.actions)) {
    for (const entry of resume.actions) {
      if (!entry || typeof entry !== "object") continue
      const candidate = entry as Partial<TelegramResumeAction>
      if (typeof candidate.token !== "string" || !candidate.token) continue
      if (
        typeof candidate.kind !== "string" ||
        !TELEGRAM_RESUME_ACTION_KINDS.has(candidate.kind)
      ) {
        continue
      }
      const kind = candidate.kind as TelegramResumeAction["kind"]
      actions.push({
        token: candidate.token.slice(0, 64),
        kind,
        ...(typeof candidate.requestID === "string"
          ? { requestID: candidate.requestID.slice(0, 160) }
          : {}),
        ...(typeof candidate.sessionID === "string"
          ? { sessionID: candidate.sessionID.slice(0, 160) }
          : {}),
        ...(candidate.taskID === null || typeof candidate.taskID === "string"
          ? { taskID: typeof candidate.taskID === "string" ? candidate.taskID.slice(0, 160) : null }
          : {}),
      })
      if (actions.length >= 500) break
    }
  }
  const chatsByID = new Map<string, TelegramChatSession>()
  if (Array.isArray(resume.chats)) {
    for (const entry of resume.chats) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue
      const candidate = entry as Partial<TelegramChatSession>
      if (typeof candidate.chatID !== "string" || !candidate.chatID.trim()) continue
      if (typeof candidate.sessionID !== "string" || !candidate.sessionID.trim()) continue
      if (typeof candidate.projectPath !== "string" || !candidate.projectPath.trim()) {
        continue
      }
      const chatID = candidate.chatID.slice(0, 64)
      chatsByID.set(chatID, {
        chatID,
        sessionID: candidate.sessionID.slice(0, 160),
        projectPath: candidate.projectPath.slice(0, 1000),
      })
    }
  }
  const chats = [...chatsByID.values()].slice(0, 20)
  return { offset, actionCounter, actions, chats }
}

export const DEFAULT_SETTINGS: Settings = {
  updateFeedType: "local",
  updateFeedDir: "",
  updateFeedUrl: "",
  serverUrl: null,
  serverPassword: null,
  projectPath: "",
  maxParallel: 3,
  maxConcurrentJobs: 3,
  maxSubtasks: 6,
  harnessModel: null,
  subagentModel: null,
  harnessEffort: null,
  subagentEffort: null,
  harnessAgent: "plan",
  subagentAgent: "build",
  verifierModel: null,
  verifierEffort: null,
  verifierAgent: "",
  useSpecialtySubagents: false,
  specialtyAgents: defaultSpecialtyAgents(),
  autoApprove: true,
  autoRun: true,
  allowQuestions: false,
  verify: true,
  stopOnFailure: false,
  landingPolicy: "review",
  maxJobCost: 5,
  maxJobTokens: 2_000_000,
  maxJobMinutes: 60,
  maxDailyCost: 20,
  stallMinutes: 10,
  jobTemplates: [],
  telegramToken: null,
  telegramChatIDs: [],
  telegramNotify: true,
}

const ROOT = fileURLToPath(new URL("..", import.meta.url))
export const DATA_DIR = resolve(process.env.RELAY_DATA_DIR ?? join(ROOT, "data"))
const STATE_FILE = join(DATA_DIR, "state.json")

export function newID(prefix: string): string {
  return `${prefix}_${randomUUID().replaceAll("-", "").slice(0, 14)}`
}

export function projectKey(path: string): string {
  if (!path) return ""
  let canonical = resolve(path)
  try {
    canonical = realpathSync.native(path)
  } catch {
    canonical = resolve(path)
  }
  return process.platform === "win32" ? canonical.toLowerCase() : canonical
}

function newRunner(): RunnerState {
  return { running: false, currentTaskID: null, paused: false }
}

function createProjectRecord(
  path: string,
  tasks: Task[] = [],
  project: ProjectContext | null = null,
  repo: ProjectRepoIdentity | null = null,
): ProjectRecord {
  return {
    path,
    tasks,
    project,
    runner: newRunner(),
    lastActiveAt: Date.now(),
    repo,
  }
}

export function sameRepoIdentity(
  a: ProjectRepoIdentity | null | undefined,
  b: ProjectRepoIdentity | null | undefined,
): boolean {
  if (!a || !b) return false
  if (a.relative !== b.relative) return false
  if (a.rootCommit && b.rootCommit) return a.rootCommit === b.rootCommit
  if (a.remoteUrl && b.remoteUrl && a.remoteUrl === b.remoteUrl) return true
  return false
}

function normalizeRepoIdentity(value: unknown): ProjectRepoIdentity | null {
  if (!value || typeof value !== "object") return null
  const repo = value as Partial<ProjectRepoIdentity>
  if (typeof repo.root !== "string" || !repo.root) return null
  return {
    root: repo.root,
    relative: typeof repo.relative === "string" ? repo.relative : "",
    remoteUrl: typeof repo.remoteUrl === "string" ? repo.remoteUrl : null,
    rootCommit: typeof repo.rootCommit === "string" ? repo.rootCommit : null,
  }
}

function rewriteWorktreeRoots(
  tasks: Task[],
  oldRoot: string,
  newRoot: string,
): void {
  if (!oldRoot || !newRoot || oldRoot === newRoot) return
  for (const task of tasks) {
    if (task.worktree && task.worktree.repoRoot === oldRoot) {
      task.worktree.repoRoot = newRoot
    }
  }
}

function bestIdentityMatch(
  projects: Record<string, ProjectRecord>,
  identity: ProjectRepoIdentity,
  excludeKey?: string,
): { key: string; record: ProjectRecord } | null {
  let best: { key: string; record: ProjectRecord } | null = null
  for (const [key, record] of Object.entries(projects)) {
    if (key === excludeKey || !record.repo) continue
    if (!sameRepoIdentity(record.repo, identity)) continue
    if (!best) {
      best = { key, record }
      continue
    }
    const bestMissing = !existsSync(best.record.path)
    const candidateMissing = !existsSync(record.path)
    if (candidateMissing && !bestMissing) {
      best = { key, record }
    } else if (
      candidateMissing === bestMissing &&
      record.lastActiveAt > best.record.lastActiveAt
    ) {
      best = { key, record }
    }
  }
  return best
}

function summarizeProject(
  record: ProjectRecord,
  pendingPermissions: AppState["pendingPermissions"],
  pendingInquiries: AppState["pendingInquiries"],
  isActive: boolean,
): ProjectSummary {
  const taskIDs = new Set(record.tasks.map((task) => task.id))
  return {
    path: record.path,
    taskCount: record.tasks.length,
    queued: record.tasks.filter((task) => task.status === "queued").length,
    active: record.tasks.filter((task) =>
      ["planning", "running", "reviewing"].includes(task.status),
    ).length,
    done: record.tasks.filter((task) => task.status === "done").length,
    failed: record.tasks.filter((task) => task.status === "failed").length,
    pendingPermissions: pendingPermissions.filter(
      (item) => item.taskID !== null && taskIDs.has(item.taskID),
    ).length,
    pendingInquiries: pendingInquiries.filter((item) => taskIDs.has(item.taskID)).length,
    paused: record.runner.paused,
    scannedAt: record.project?.brief ? record.project.scannedAt : null,
    lastActiveAt: record.lastActiveAt,
    isActive,
    exists: existsSync(record.path),
  }
}

export function createTask(
  seq: number,
  title: string,
  brief: string,
  effort: TaskEffort = {},
  quickShot = false,
  attachments: TaskAttachment[] = [],
  mode?: TaskMode,
): Task {
  const effectiveMode: TaskMode = mode ?? (quickShot ? "ask" : "planned")
  return {
    id: newID("tsk"),
    seq,
    title,
    brief,
    attachments,
    effort: normalizeEffort(effort),
    quickShot: effectiveMode === "ask",
    mode: effectiveMode,
    status: "queued",
    createdAt: Date.now(),
    startedAt: null,
    finishedAt: null,
    harnessSessionID: null,
    worktree: null,
    plan: null,
    subtasks: [],
    followUps: [],
    verification: {
      status: "skipped",
      sessionID: null,
      summary: null,
      error: null,
      cost: 0,
      tokens: zeroTokenUsage(),
      startedAt: null,
      finishedAt: null,
    },
    summary: null,
    error: null,
    logs: [],
    cost: 0,
    tokens: zeroTokenUsage(),
  }
}

export function addLog(
  task: Task,
  level: LogLevel,
  message: string,
  sessionID?: string,
): LogEntry {
  const entry: LogEntry = {
    id: newID("log"),
    at: Date.now(),
    level,
    message,
    ...(sessionID ? { sessionID } : {}),
  }
  task.logs.push(entry)
  if (task.logs.length > 400) task.logs.splice(0, task.logs.length - 400)
  return entry
}

function publicSettings(settings: Settings): PublicSettings {
  const { serverPassword, telegramToken, ...rest } = settings
  return {
    ...rest,
    hasPassword: Boolean(serverPassword),
    hasTelegramToken: Boolean(telegramToken),
  }
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === "number" ? value : Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.round(n)))
}

export function normalizeJobTemplates(value: unknown): JobTemplate[] {
  if (!Array.isArray(value)) return []
  const templates: JobTemplate[] = []
  const seen = new Set<string>()
  for (const entry of value.slice(0, 50)) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue
    const record = entry as Partial<JobTemplate>
    const name = typeof record.name === "string" ? record.name.trim().slice(0, 80) : ""
    const prompt = typeof record.prompt === "string" ? record.prompt.trim().slice(0, 20000) : ""
    if (!name || !prompt) continue
    const rawId = typeof record.id === "string" ? record.id.trim().toLowerCase() : ""
    let id = rawId.replace(/[^a-z0-9_-]/g, "") || `template-${templates.length + 1}`
    while (seen.has(id)) id = `${id}-${templates.length + 1}`
    seen.add(id)
    templates.push({
      id,
      name,
      prompt,
      mode:
        record.mode === "auto" || record.mode === "planned" || record.mode === "ask"
          ? record.mode
          : "auto",
    })
  }
  return templates
}

function optionalLimit(value: unknown, max: number, fallback: number | null): number | null {
  if (value === null || value === "") return null
  if (value === undefined) return fallback
  const n = typeof value === "number" ? value : Number(value)
  if (!Number.isFinite(n) || n < 0) return fallback
  return Math.min(max, n)
}

function normalizeSettings(
  raw: Partial<Settings> | undefined,
  hasSavedSettings = false,
): Settings {
  const base = { ...DEFAULT_SETTINGS, ...raw }
  const landingPolicy =
    base.landingPolicy === "auto" || base.landingPolicy === "review"
      ? base.landingPolicy
      : hasSavedSettings
        ? "auto"
        : "review"
  const harnessEffort =
    typeof base.harnessEffort === "string" && base.harnessEffort.trim()
      ? base.harnessEffort.trim().slice(0, 40)
      : (base.harnessModel?.variant ?? null)
  const subagentEffort =
    typeof base.subagentEffort === "string" && base.subagentEffort.trim()
      ? base.subagentEffort.trim().slice(0, 40)
      : (base.subagentModel?.variant ?? null)
  const verifierEffort =
    typeof base.verifierEffort === "string" && base.verifierEffort.trim()
      ? base.verifierEffort.trim().slice(0, 40)
      : (base.verifierModel?.variant ?? null)
  return {
    ...base,
    updateFeedType: base.updateFeedType === "remote" ? "remote" : "local",
    updateFeedDir:
      typeof base.updateFeedDir === "string" ? base.updateFeedDir.trim().slice(0, 1000) : "",
    updateFeedUrl:
      typeof base.updateFeedUrl === "string"
        ? base.updateFeedUrl.trim().replace(/\/+$/, "").slice(0, 1000)
        : "",
    serverUrl: base.serverUrl ? String(base.serverUrl).replace(/\/+$/, "") : null,
    serverPassword: base.serverPassword ? String(base.serverPassword) : null,
    projectPath: typeof base.projectPath === "string" ? base.projectPath : "",
    maxParallel: clampInt(base.maxParallel, 1, 8, DEFAULT_SETTINGS.maxParallel),
    maxConcurrentJobs: clampInt(
      base.maxConcurrentJobs,
      1,
      8,
      DEFAULT_SETTINGS.maxConcurrentJobs,
    ),
    maxSubtasks: clampInt(base.maxSubtasks, 1, 12, DEFAULT_SETTINGS.maxSubtasks),
    harnessAgent: String(base.harnessAgent ?? ""),
    subagentAgent: String(base.subagentAgent ?? ""),
    autoApprove: base.autoApprove !== false,
    autoRun: base.autoRun !== false,
    allowQuestions: base.allowQuestions === true,
    verify: base.verify !== false,
    stopOnFailure: base.stopOnFailure === true,
    landingPolicy,
    maxJobCost: optionalLimit(base.maxJobCost, 10_000, DEFAULT_SETTINGS.maxJobCost),
    maxJobTokens: optionalLimit(base.maxJobTokens, 1_000_000_000, DEFAULT_SETTINGS.maxJobTokens),
    maxJobMinutes: optionalLimit(base.maxJobMinutes, 7 * 24 * 60, DEFAULT_SETTINGS.maxJobMinutes),
    maxDailyCost: optionalLimit(base.maxDailyCost, 100_000, DEFAULT_SETTINGS.maxDailyCost),
    stallMinutes: optionalLimit(base.stallMinutes, 7 * 24 * 60, DEFAULT_SETTINGS.stallMinutes),
    jobTemplates: normalizeJobTemplates(base.jobTemplates),
    harnessModel: base.harnessModel ?? null,
    subagentModel: base.subagentModel ?? null,
    harnessEffort: base.harnessModel ? harnessEffort : null,
    subagentEffort: base.subagentModel ? subagentEffort : null,
    verifierModel: base.verifierModel ?? null,
    verifierEffort: base.verifierModel ? verifierEffort : null,
    verifierAgent: String(base.verifierAgent ?? ""),
    useSpecialtySubagents: base.useSpecialtySubagents === true,
    specialtyAgents: normalizeSpecialtyAgents(base.specialtyAgents),
    telegramToken: base.telegramToken ? String(base.telegramToken).trim() || null : null,
    telegramChatIDs: Array.isArray(base.telegramChatIDs)
      ? [
          ...new Set(
            base.telegramChatIDs
              .map((id) => String(id).trim())
              .filter((id) => id.length > 0),
          ),
        ].slice(0, 20)
      : [],
    telegramNotify: base.telegramNotify !== false,
  }
}

type LegacyTaskWorktree = TaskWorktree & {
  mergeStatus?: "none" | "pending" | "merging" | "merged" | "failed"
  mergeError?: string | null
  mergeSessionID?: string | null
}

function normalizeAttachments(value: unknown): TaskAttachment[] {
  if (!Array.isArray(value)) return []
  return value.filter(
    (item): item is TaskAttachment =>
      Boolean(item) &&
      typeof item === "object" &&
      typeof (item as TaskAttachment).id === "string" &&
      typeof (item as TaskAttachment).name === "string" &&
      typeof (item as TaskAttachment).mime === "string" &&
      typeof (item as TaskAttachment).size === "number",
  )
}

function normalizeTaskFork(value: unknown): TaskFork | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const record = value as Partial<TaskFork>
  if (typeof record.taskID !== "string" || !record.taskID.trim()) return null
  if (typeof record.seq !== "number" || !Number.isFinite(record.seq)) return null
  if (typeof record.title !== "string") return null
  return { taskID: record.taskID, seq: record.seq, title: record.title }
}

function recoverTasks(tasks: Task[]): {
  tasks: Task[]
  orphanedSessionIDs: string[]
} {
  const orphanedSessionIDs: string[] = []
  for (const task of tasks) {
    if (!Array.isArray(task.followUps)) task.followUps = []
    task.attachments = normalizeAttachments(task.attachments)
    task.effort = normalizeEffort(task.effort)
    if (task.mode !== "auto" && task.mode !== "planned" && task.mode !== "ask") {
      task.mode = task.quickShot === true ? "ask" : "planned"
    }
    task.quickShot = task.mode === "ask"
    if (task.landingPolicy !== "auto" && task.landingPolicy !== "review") {
      delete task.landingPolicy
    }
    if (
      task.reviewState !== "pending" &&
      task.reviewState !== "approved" &&
      task.reviewState !== "rejected"
    ) {
      delete task.reviewState
    }
    const forkedFrom = normalizeTaskFork(task.forkedFrom)
    if (forkedFrom) task.forkedFrom = forkedFrom
    else delete task.forkedFrom
    task.tokens = normalizeTokenUsage(task.tokens)
    task.harnessUsage = normalizeSessionUsage(task.harnessUsage)
    task.reconUsage = normalizeSessionUsage(task.reconUsage)
    if (task.verification) {
      task.verification.tokens = normalizeTokenUsage(task.verification.tokens)
      task.verification.model = normalizeModelChoice(task.verification.model)
      task.verification.cost =
        typeof task.verification.cost === "number" &&
        Number.isFinite(task.verification.cost) &&
        task.verification.cost > 0
          ? task.verification.cost
          : 0
    }
    for (const subtask of task.subtasks ?? []) {
      subtask.tokens = normalizeTokenUsage(subtask.tokens)
      subtask.model = normalizeModelChoice(subtask.model)
      const agentId = normalizeAgentID(subtask.agentId)
      if (agentId) subtask.agentId = agentId
      else delete subtask.agentId
    }
    for (const subtask of task.plan?.subtasks ?? []) {
      const agentId = normalizeAgentID(subtask.agentId)
      if (agentId) subtask.agentId = agentId
      else delete subtask.agentId
    }
    for (const followUp of task.followUps) {
      followUp.attachments = normalizeAttachments(followUp.attachments)
      followUp.quickShot = followUp.quickShot === true
      followUp.tokens = normalizeTokenUsage(followUp.tokens)
      followUp.model = normalizeModelChoice(followUp.model)
    }
    if (task.worktree === undefined) task.worktree = null
    if (task.worktree) {
      const worktree = task.worktree as LegacyTaskWorktree
      if (worktree.mergeSessionID) {
        orphanedSessionIDs.push(worktree.mergeSessionID)
      }
      if (!worktree.status) {
        worktree.status =
          worktree.mergeStatus === "failed"
            ? "failed"
            : worktree.mergeStatus === "pending" || worktree.mergeStatus === "merging"
              ? "active"
              : "ready"
      }
      if (worktree.error === undefined) {
        worktree.error = worktree.mergeError ?? null
      }
      if (worktree.warning === undefined) {
        worktree.warning = null
      }
      delete worktree.mergeStatus
      delete worktree.mergeError
      delete worktree.mergeSessionID
    }
    for (const followUp of task.followUps) {
      if (followUp.status !== "running") continue
      followUp.status = "failed"
      followUp.error = "Interrupted by a server restart"
      followUp.finishedAt = followUp.finishedAt ?? Date.now()
      if (followUp.sessionID) orphanedSessionIDs.push(followUp.sessionID)
    }
    if (["planning", "running", "reviewing"].includes(task.status)) {
      task.status = "failed"
      task.finishedAt = task.finishedAt ?? Date.now()
      task.error = task.error ?? "Interrupted by a server restart"
      addLog(task, "warn", "Run interrupted by a server restart")
      if (task.harnessSessionID) orphanedSessionIDs.push(task.harnessSessionID)
    }
    for (const subtask of task.subtasks) {
      if (subtask.status === "running") {
        subtask.status = "failed"
        subtask.error = "Interrupted by a server restart"
        subtask.finishedAt = subtask.finishedAt ?? Date.now()
        if (subtask.sessionID) orphanedSessionIDs.push(subtask.sessionID)
      }
    }
    if (task.verification.status === "running") {
      task.verification.status = "failed"
      task.verification.error = "Interrupted by a server restart"
      task.verification.finishedAt = task.verification.finishedAt ?? Date.now()
      if (task.verification.sessionID) orphanedSessionIDs.push(task.verification.sessionID)
    }
    if (
      task.status === "done" &&
      task.verification.status === "failed" &&
      task.worktree?.status === "ready"
    ) {
      task.status = "failed"
      task.error =
        task.error ?? "Verification failed; the branch is left unmerged for review."
    } else if (task.status === "done" && task.worktree?.status === "failed") {
      task.status = "failed"
      task.error =
        task.error ??
        `Handoff failed: ${task.worktree.error ?? "the branch was not merged"}; the branch is left unmerged for review.`
    }
  }
  return { tasks, orphanedSessionIDs: [...new Set(orphanedSessionIDs)] }
}

interface LegacyState {
  tasks?: Task[]
  project?: ProjectContext | null
}

export class Store {
  state: InternalState
  private listeners = new Set<(state: AppState) => void>()
  private internalListeners = new Set<(state: InternalState) => void>()
  private saveTimer: NodeJS.Timeout | null = null
  private saving: Promise<void> | null = null
  private dirty = false

  private constructor(state: InternalState) {
    this.state = state
  }

  static async load(): Promise<Store> {
    await mkdir(DATA_DIR, { recursive: true, mode: 0o700 })
    let parsed: Partial<InternalState> & LegacyState = {}
    try {
      parsed = JSON.parse(await readFile(STATE_FILE, "utf8")) as Partial<InternalState> &
        LegacyState
    } catch {
      parsed = {}
    }
    const settings = normalizeSettings(parsed.settings, Boolean(parsed.settings))
    const projects: Record<string, ProjectRecord> = {}
    const orphaned = new Set<string>()
    const savedProjects =
      parsed.projects && typeof parsed.projects === "object" ? parsed.projects : {}

    for (const value of Object.values(savedProjects)) {
      if (!value || typeof value !== "object") continue
      const record = value as ProjectRecord
      const path = typeof record.path === "string" ? record.path.trim() : ""
      if (!path) continue
      const recovered = recoverTasks(Array.isArray(record.tasks) ? record.tasks : [])
      for (const sessionID of recovered.orphanedSessionIDs) orphaned.add(sessionID)
      const project = record.project ?? null
      if (project) project.scanning = false
      const key = projectKey(path)
      const existing = projects[key]
      const tasks = new Map<string, Task>()
      for (const task of [...(existing?.tasks ?? []), ...recovered.tasks]) {
        tasks.set(task.id, task)
      }
      projects[key] = {
        path,
        tasks: [...tasks.values()],
        project: project ?? existing?.project ?? null,
        runner: newRunner(),
        lastActiveAt:
          typeof record.lastActiveAt === "number" ? record.lastActiveAt : Date.now(),
        repo: normalizeRepoIdentity(record.repo) ?? existing?.repo ?? null,
      }
    }

    for (const record of Object.values(projects)) {
      if (record.repo || !existsSync(record.path)) continue
      try {
        record.repo = normalizeRepoIdentity(await repoIdentity(record.path))
      } catch {
        record.repo = null
      }
    }

    const activeKey = projectKey(settings.projectPath)
    if (activeKey && !projects[activeKey] && settings.projectPath) {
      const legacy = recoverTasks(Array.isArray(parsed.tasks) ? parsed.tasks : [])
      for (const sessionID of legacy.orphanedSessionIDs) orphaned.add(sessionID)
      const legacyProject = parsed.project ?? null
      if (legacyProject) legacyProject.scanning = false
      let reattached = false
      if (existsSync(settings.projectPath)) {
        let identity: ProjectRepoIdentity | null = null
        try {
          identity = normalizeRepoIdentity(await repoIdentity(settings.projectPath))
        } catch {
          identity = null
        }
        if (identity) {
          const stale = bestIdentityMatch(projects, identity, activeKey)
          if (stale && (stale.record.tasks.length > 0 || legacy.tasks.length === 0)) {
            const source = stale.record
            const oldRoot = source.repo?.root ?? source.path
            rewriteWorktreeRoots(source.tasks, oldRoot, identity.root)
            if (source.project && source.project.path === source.path) {
              source.project.path = settings.projectPath
            }
            if (source.tasks.length === 0) {
              const seen = new Set(source.tasks.map((task) => task.id))
              for (const task of legacy.tasks) {
                if (!seen.has(task.id)) {
                  seen.add(task.id)
                  source.tasks.push(task)
                }
              }
              source.project = source.project ?? legacyProject
            }
            source.path = settings.projectPath
            source.repo = identity
            delete projects[stale.key]
            projects[activeKey] = source
            reattached = true
          }
        }
      }
      if (!reattached) {
        let freshRepo: ProjectRepoIdentity | null = null
        if (existsSync(settings.projectPath)) {
          try {
            freshRepo = normalizeRepoIdentity(await repoIdentity(settings.projectPath))
          } catch {
            freshRepo = null
          }
        }
        projects[activeKey] = createProjectRecord(
          settings.projectPath,
          legacy.tasks,
          legacyProject,
          freshRepo,
        )
      }
    } else if (activeKey && projects[activeKey]) {
      const active = projects[activeKey]
      settings.projectPath = active.path
      if (!active.repo && existsSync(active.path)) {
        try {
          active.repo = normalizeRepoIdentity(await repoIdentity(active.path))
        } catch {
          active.repo = null
        }
      }
      if (active.tasks.length === 0 && existsSync(active.path)) {
        let identity: ProjectRepoIdentity | null = null
        try {
          identity = normalizeRepoIdentity(await repoIdentity(active.path))
        } catch {
          identity = null
        }
        if (identity) {
          const stale = bestIdentityMatch(projects, identity, activeKey)
          if (stale && stale.record.tasks.length > 0 && !existsSync(stale.record.path)) {
            const source = stale.record
            rewriteWorktreeRoots(source.tasks, source.repo?.root ?? source.path, identity.root)
            if (source.project && source.project.path === source.path) {
              source.project.path = active.path
            }
            active.tasks = source.tasks
            active.project = active.project ?? source.project
            active.lastActiveAt = Math.max(active.lastActiveAt, source.lastActiveAt)
            active.repo = identity
            delete projects[stale.key]
          }
        }
      }
    }

    const state: InternalState = {
      settings,
      projects,
      pendingPermissions: [],
      pendingInquiries: [],
      connection: parsed.connection ?? {
        ok: false,
        url: null,
        version: null,
        source: null,
        error: null,
        checkedAt: null,
      },
      telegram: {
        ...newTelegramStatus(),
        enabled: Boolean(settings.telegramToken),
      },
      telegramResume: normalizeTelegramResume(parsed.telegramResume),
      orphanedSessionIDs: [...orphaned],
      revision: 0,
    }
    return new Store(state)
  }

  get settings(): Settings {
    return this.state.settings
  }

  get activeKey(): string {
    return projectKey(this.state.settings.projectPath)
  }

  get active(): ProjectRecord | null {
    const key = this.activeKey
    return key ? (this.state.projects[key] ?? null) : null
  }

  record(path: string): ProjectRecord | null {
    const key = projectKey(path)
    return key ? (this.state.projects[key] ?? null) : null
  }

  attachmentReferences(): Set<string> {
    const references = new Set<string>()
    for (const record of Object.values(this.state.projects)) {
      for (const task of record.tasks) {
        for (const attachment of task.attachments ?? []) {
          references.add(`${task.id}/${attachment.id}`)
        }
        for (const followUp of task.followUps ?? []) {
          for (const attachment of followUp.attachments ?? []) {
            references.add(`${task.id}/${attachment.id}`)
          }
        }
      }
    }
    return references
  }

  ensureProject(path: string): ProjectRecord {
    const existing = this.record(path)
    if (existing) return existing
    const key = projectKey(path)
    if (!key) throw new Error("A project path is required")
    const record = createProjectRecord(path)
    this.update((state) => {
      state.projects[key] = record
    })
    return record
  }

  findRecordByIdentity(
    identity: ProjectRepoIdentity | null | undefined,
    excludeKey?: string,
  ): { key: string; record: ProjectRecord } | null {
    if (!identity) return null
    return bestIdentityMatch(this.state.projects, identity, excludeKey)
  }

  moveRecordToPath(
    fromKey: string,
    toPath: string,
    toIdentity?: ProjectRepoIdentity | null,
  ): ProjectRecord | null {
    const source = this.state.projects[fromKey]
    if (!source) return null
    const toKey = projectKey(toPath)
    if (!toKey) return null
    if (fromKey === toKey) {
      this.update((state) => {
        const record = state.projects[fromKey]
        if (!record) return
        record.path = toPath
        if (toIdentity !== undefined) record.repo = toIdentity
        record.lastActiveAt = Date.now()
      })
      return this.state.projects[fromKey] ?? null
    }
    const target = this.state.projects[toKey]
    if (target && target.tasks.length > 0 && source.tasks.length > 0) {
      return target
    }
    this.update((state) => {
      const moving = state.projects[fromKey]
      if (!moving) return
      const occupied = state.projects[toKey]
      if (occupied && occupied.tasks.length > 0 && moving.tasks.length > 0) return
      const oldRoot = moving.repo?.root ?? moving.path
      const newRoot = toIdentity?.root ?? toPath
      rewriteWorktreeRoots(moving.tasks, oldRoot, newRoot)
      if (moving.project && moving.project.path === moving.path) {
        moving.project.path = toPath
      }
      moving.path = toPath
      if (toIdentity !== undefined) moving.repo = toIdentity
      else if (moving.repo && moving.repo.root === oldRoot && oldRoot !== toPath) {
        moving.repo = { ...moving.repo, root: toPath }
      }
      delete state.projects[fromKey]
      state.projects[toKey] = moving
    })
    return this.state.projects[toKey] ?? null
  }

  async resolveRepoIdentity(path: string): Promise<ProjectRepoIdentity | null> {
    try {
      return normalizeRepoIdentity(await repoIdentity(path))
    } catch {
      return null
    }
  }

  async ensureProjectAt(path: string): Promise<ProjectRecord> {
    const key = projectKey(path)
    if (!key) throw new Error("A project path is required")
    const identity = await this.resolveRepoIdentity(path)
    const existing = this.state.projects[key]
    if (existing) {
      if (identity && !sameRepoIdentity(existing.repo, identity)) {
        this.update((state) => {
          const record = state.projects[key]
          if (record) record.repo = identity
        })
      }
      return this.state.projects[key] as ProjectRecord
    }
    if (identity) {
      const stale = this.findRecordByIdentity(identity, key)
      if (
        stale &&
        (!existsSync(stale.record.path) || stale.record.tasks.length === 0)
      ) {
        return this.moveRecordToPath(stale.key, path, identity) as ProjectRecord
      }
    }
    const record = createProjectRecord(path, [], null, identity)
    this.update((state) => {
      state.projects[key] = record
    })
    return this.state.projects[key] as ProjectRecord
  }

  async activateProjectAt(path: string): Promise<ProjectRecord> {
    const key = projectKey(path)
    if (!key) throw new Error("A project path is required")
    const identity = await this.resolveRepoIdentity(path)
    const existing = this.state.projects[key]
    if (existing) {
      this.update((state) => {
        const record = state.projects[key]
        if (!record) return
        state.settings.projectPath = path
        record.path = path
        if (identity) record.repo = identity
        record.lastActiveAt = Date.now()
      })
      return this.state.projects[key] as ProjectRecord
    }
    if (identity) {
      const stale = this.findRecordByIdentity(identity, key)
      if (
        stale &&
        (!existsSync(stale.record.path) || stale.record.tasks.length === 0)
      ) {
        const moved = this.moveRecordToPath(stale.key, path, identity)
        if (moved) {
          this.update((state) => {
            state.settings.projectPath = path
            const record = state.projects[key]
            if (record) record.lastActiveAt = Date.now()
          })
          return this.state.projects[key] as ProjectRecord
        }
      }
    }
    const record = createProjectRecord(path, [], null, identity)
    this.update((state) => {
      state.settings.projectPath = path
      state.projects[key] = record
    })
    return this.state.projects[key] as ProjectRecord
  }

  toPublic(): AppState {
    const activeKey = this.activeKey
    const active = this.active
    const projects = Object.entries(this.state.projects)
      .map(([key, record]) =>
        summarizeProject(
          record,
          this.state.pendingPermissions,
          this.state.pendingInquiries,
          key === activeKey,
        ),
      )
      .sort((a, b) => {
        if (a.isActive !== b.isActive) return a.isActive ? -1 : 1
        return b.lastActiveAt - a.lastActiveAt
      })
    return {
      settings: publicSettings(this.state.settings),
      tasks: active?.tasks ?? [],
      project: active?.project ?? null,
      projects,
      runner: active?.runner ?? newRunner(),
      pendingPermissions: this.state.pendingPermissions,
      pendingInquiries: this.state.pendingInquiries,
      connection: this.state.connection,
      telegram: this.state.telegram,
      revision: this.state.revision,
    }
  }

  update(mutator: (state: InternalState) => void): void {
    mutator(this.state)
    this.state.revision += 1
    this.scheduleSave()
    const snapshot = this.toPublic()
    for (const listener of this.listeners) listener(snapshot)
    for (const listener of this.internalListeners) listener(this.state)
  }

  activateProject(path: string): void {
    this.update((state) => {
      state.settings.projectPath = path
      const key = projectKey(path)
      if (!key) return
      const record = state.projects[key]
      if (record) {
        record.path = path
        record.lastActiveAt = Date.now()
        return
      }
      state.projects[key] = createProjectRecord(path)
    })
  }

  removeProject(path: string): boolean {
    const key = projectKey(path)
    const record = this.state.projects[key]
    if (!record) return false
    const taskIDs = new Set(record.tasks.map((task) => task.id))
    const reconSessionID = record.project?.reconSessionID ?? null
    const wasActive = key === this.activeKey
    this.update((state) => {
      delete state.projects[key]
      state.pendingPermissions = state.pendingPermissions.filter(
        (item) =>
          item.sessionID !== reconSessionID &&
          (item.taskID === null || !taskIDs.has(item.taskID)),
      )
      state.pendingInquiries = state.pendingInquiries.filter(
        (item) => !taskIDs.has(item.taskID),
      )
      if (wasActive) state.settings.projectPath = ""
    })
    return true
  }

  subscribe(listener: (state: AppState) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  subscribeInternal(listener: (state: InternalState) => void): () => void {
    this.internalListeners.add(listener)
    return () => this.internalListeners.delete(listener)
  }

  private scheduleSave(): void {
    this.dirty = true
    if (this.saveTimer) return
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      void this.flush().catch((error: unknown) => {
        this.dirty = true
        console.error(
          `Failed to save Relay state: ${error instanceof Error ? error.message : String(error)}`,
        )
      })
    }, 250)
  }

  async flush(): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer)
      this.saveTimer = null
    }
    if (this.saving) {
      await this.saving
      if (!this.dirty) return
    } else if (!this.dirty) {
      return
    }
    while (this.dirty) {
      this.dirty = false
      const payload = JSON.stringify(
        {
          settings: this.state.settings,
          projects: this.state.projects,
          connection: this.state.connection,
          telegramResume: this.state.telegramResume,
          revision: this.state.revision,
        },
        null,
        2,
      )
      this.saving = (async () => {
        await mkdir(DATA_DIR, { recursive: true, mode: 0o700 })
        const tmp = `${STATE_FILE}.tmp`
        await writeFile(tmp, payload, { encoding: "utf8", mode: 0o600 })
        await rename(tmp, STATE_FILE)
        try {
          await chmod(STATE_FILE, 0o600)
        } catch {
          // Best effort: Windows ACLs do not honor POSIX modes.
        }
      })().finally(() => {
        this.saving = null
      })
      await this.saving
    }
    if (this.saveTimer) {
      clearTimeout(this.saveTimer)
      this.saveTimer = null
    }
  }
}
