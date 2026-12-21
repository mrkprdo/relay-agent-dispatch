export type TaskStatus =
  | "queued"
  | "planning"
  | "running"
  | "reviewing"
  | "review"
  | "done"
  | "failed"
  | "cancelled"

export type TaskMode = "auto" | "planned" | "ask"
export type LandingPolicy = "review" | "auto"

export type SubtaskStatus =
  | "pending"
  | "running"
  | "done"
  | "failed"
  | "blocked"
  | "cancelled"

export type VerificationStatus =
  | "skipped"
  | "pending"
  | "running"
  | "passed"
  | "failed"

export interface ModelChoice {
  providerID: string
  id: string
  variant?: string
  label?: string
}

export interface SpecialtyAgentProfile {
  id: string
  name: string
  role: string
  model: ModelChoice | null
  effort: string | null
  agent: string
  readOnly: boolean
}

export interface AgentCatalogEntry {
  id: string
  name: string
  role: string
  readOnly: boolean
}

export interface ResolvedAgentProfile {
  id: string
  label: string
  role: string
  model: ModelChoice | null
  effort: string | null
  agent: string
  readOnly: boolean
}

export type UpdateFeedType = "local" | "remote"

export interface JobTemplate {
  id: string
  name: string
  prompt: string
  mode: TaskMode
}

export interface Settings {
  updateFeedType: UpdateFeedType
  updateFeedDir: string
  updateFeedUrl: string
  serverUrl: string | null
  serverPassword: string | null
  projectPath: string
  maxParallel: number
  maxConcurrentJobs: number
  maxSubtasks: number
  harnessModel: ModelChoice | null
  subagentModel: ModelChoice | null
  harnessEffort: string | null
  subagentEffort: string | null
  harnessAgent: string
  subagentAgent: string
  verifierModel?: ModelChoice | null
  verifierEffort?: string | null
  verifierAgent?: string
  useSpecialtySubagents?: boolean
  specialtyAgents?: SpecialtyAgentProfile[]
  autoApprove: boolean
  autoRun: boolean
  allowQuestions: boolean
  verify: boolean
  stopOnFailure: boolean
  landingPolicy: LandingPolicy
  maxJobCost: number | null
  maxJobTokens: number | null
  maxJobMinutes: number | null
  maxDailyCost: number | null
  stallMinutes: number | null
  jobTemplates: JobTemplate[]
  telegramToken: string | null
  telegramChatIDs: string[]
  telegramNotify: boolean
}

export interface PublicSettings
  extends Omit<Settings, "serverPassword" | "telegramToken"> {
  hasPassword: boolean
  hasTelegramToken: boolean
}

export interface TelegramStatus {
  enabled: boolean
  running: boolean
  botUsername: string | null
  lastError: string | null
  updatedAt: number | null
}

export interface TelegramTestResult {
  ok: boolean
  botUsername: string | null
  sent: number
  error: string | null
}

export interface TelegramResumeAction {
  token: string
  kind: "permission" | "cancel" | "retry" | "delete" | "start"
  requestID?: string
  sessionID?: string
  taskID?: string | null
}

export interface TelegramChatSession {
  chatID: string
  sessionID: string
  projectPath: string
}

export interface TelegramResumeState {
  offset: number
  actionCounter: number
  actions: TelegramResumeAction[]
  chats?: TelegramChatSession[]
}

export interface PlanSubtask {
  id: string
  title: string
  instructions: string
  acceptance: string
  files: string[]
  dependsOn: string[]
  agentId?: string | null
}

export interface TaskPlan {
  task: string
  context: string
  subtasks: PlanSubtask[]
  verify: string | null
}

export interface TaskEffort {
  harness?: string | null
  subagent?: string | null
  verifier?: string | null
}

export interface TokenUsage {
  input: number
  output: number
  reasoning: number
  cacheRead: number
  cacheWrite: number
}

export interface SessionUsage {
  cost: number
  tokens: TokenUsage
  model?: ModelChoice | null
}

export interface Subtask extends PlanSubtask {
  status: SubtaskStatus
  sessionID: string | null
  result: string | null
  error: string | null
  cost: number
  tokens: TokenUsage
  model?: ModelChoice | null
  startedAt: number | null
  finishedAt: number | null
}

export interface Verification {
  status: VerificationStatus
  sessionID: string | null
  summary: string | null
  error: string | null
  cost: number
  tokens: TokenUsage
  model?: ModelChoice | null
  startedAt: number | null
  finishedAt: number | null
}

export type FollowUpStatus = "running" | "done" | "failed"

export const MAX_ATTACHMENTS = 10
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024
export const MAX_TOTAL_ATTACHMENT_BYTES = 20 * 1024 * 1024

export const PREVIEWABLE_IMAGE_MIMES = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/bmp",
  "image/svg+xml",
] as const

const PREVIEWABLE_IMAGE_MIME_SET: ReadonlySet<string> = new Set(PREVIEWABLE_IMAGE_MIMES)

export function isPreviewableImage(mime: unknown): boolean {
  if (typeof mime !== "string") return false
  const normalized = mime.trim().toLowerCase().split(";")[0]?.trim() ?? ""
  return PREVIEWABLE_IMAGE_MIME_SET.has(normalized)
}

export interface TaskAttachment {
  id: string
  name: string
  mime: string
  size: number
}

export interface AttachmentInput {
  name: string
  mime: string
  data: string
}

export interface FollowUp {
  id: string
  at: number
  sessionID: string
  source: string
  text: string
  attachments?: TaskAttachment[]
  quickShot?: boolean
  status: FollowUpStatus
  result: string | null
  error: string | null
  cost: number
  tokens: TokenUsage
  model?: ModelChoice | null
  startedAt: number
  finishedAt: number | null
}

export type LogLevel = "info" | "success" | "warn" | "error"

export interface LogEntry {
  id: string
  at: number
  level: LogLevel
  message: string
  sessionID?: string
}

export type WorktreeStatus = "active" | "ready" | "merged" | "failed" | "expired"

export type WorktreeMode = "new" | "continue"

export interface PullRequestCheck {
  name: string
  state: string
  link: string | null
}

export interface TaskPullRequest {
  number: number
  url: string
  state: string
  checks: PullRequestCheck[]
  lastSyncedAt: number | null
  lastFeedbackKey: string | null
}

export interface GithubStatus {
  available: boolean
  authenticated: boolean
  login: string | null
  error: string | null
}

export interface TaskWorktree {
  repoRoot: string
  path: string
  workspace: string
  branch: string
  baseBranch: string
  status: WorktreeStatus
  error: string | null
  warning: string | null
  baseCommit?: string | null
  headCommit?: string | null
  mergedCommit?: string | null
  revertedCommit?: string | null
  revertedAt?: number | null
  diffFiles?: number | null
  diffAdditions?: number | null
  diffDeletions?: number | null
}

export type TaskDiffFileStatus =
  | "added"
  | "modified"
  | "deleted"
  | "renamed"
  | "copied"
  | "typechange"
  | "untracked"

export interface TaskDiffFile {
  path: string
  oldPath: string | null
  status: TaskDiffFileStatus
  additions: number | null
  deletions: number | null
  binary: boolean
}

export interface TaskDiff {
  taskID: string
  branch: string
  baseBranch: string
  mode: "worktree" | "commit"
  baseCommit: string | null
  headCommit: string | null
  files: TaskDiffFile[]
  fileCount: number
  additions: number
  deletions: number
  truncated: boolean
  checkedAt: number
}

export interface TaskFileDiff {
  path: string
  oldPath: string | null
  status: TaskDiffFileStatus
  binary: boolean
  truncated: boolean
  patch: string | null
}

export interface GitChange {
  status: string
  path: string
}

export interface GitStatus {
  repoRoot: string
  branch: string | null
  detached: boolean
  upstream: string | null
  ahead: number
  behind: number
  changeCount: number
  changes: GitChange[]
  remoteUrl: string | null
  error: string | null
  objectFormat: string
  remoteHashCompatible: boolean | null
  checkedAt: number
}

export interface GitInitPreview {
  needed: boolean
  files: string[]
  totalFiles: number
  truncated: boolean
  existingRepo: boolean
  branch: string | null
}

export interface GitPushResult {
  branch: string
  upstream: string
  status: GitStatus
}

export interface TaskFork {
  taskID: string
  seq: number
  title: string
}

export interface Task {
  id: string
  seq: number
  title: string
  brief: string
  attachments: TaskAttachment[]
  effort: TaskEffort
  quickShot?: boolean
  mode?: TaskMode
  forkedFrom?: TaskFork | null
  status: TaskStatus
  createdAt: number
  startedAt: number | null
  finishedAt: number | null
  harnessSessionID: string | null
  worktree: TaskWorktree | null
  worktreeMode?: WorktreeMode
  continueSessions?: boolean
  plan: TaskPlan | null
  subtasks: Subtask[]
  followUps: FollowUp[]
  verification: Verification
  summary: string | null
  error: string | null
  landingPolicy?: LandingPolicy
  reviewState?: "pending" | "approved" | "rejected" | null
  mergedAt?: number | null
  revertedAt?: number | null
  revertedCommit?: string | null
  pullRequest?: TaskPullRequest | null
  logs: LogEntry[]
  cost: number
  tokens: TokenUsage
  harnessUsage?: SessionUsage
  reconUsage?: SessionUsage
}

export function taskMode(task: Pick<Task, "mode" | "quickShot">): TaskMode {
  if (task.mode === "auto" || task.mode === "planned" || task.mode === "ask") {
    return task.mode
  }
  return task.quickShot === true ? "ask" : "planned"
}

export interface ProjectContext {
  path: string
  brief: string
  scannedAt: number
  reconSessionID: string | null
  scanning: boolean
  error: string | null
}

export interface ProjectRepoIdentity {
  root: string
  relative: string
  remoteUrl: string | null
  rootCommit: string | null
}

export interface RunnerState {
  running: boolean
  currentTaskID: string | null
  paused: boolean
}

export interface PendingPermission {
  id: string
  sessionID: string
  taskID: string | null
  action: string
  resources: string[]
  message: string | null
  at: number
}

export type InquiryFieldType =
  | "string"
  | "number"
  | "integer"
  | "boolean"
  | "multiselect"
  | "external"

export interface InquiryOption {
  value: string
  label: string
  description: string | null
}

export interface InquiryCondition {
  key: string
  op: "eq" | "neq"
  value: string | number | boolean
}

export interface InquiryField {
  key: string
  title: string
  description: string | null
  type: InquiryFieldType
  required: boolean
  hidden: boolean
  when: InquiryCondition[]
  options: InquiryOption[]
  custom: boolean
  placeholder: string | null
  format: string | null
  min: number | null
  max: number | null
  minLength: number | null
  maxLength: number | null
  minItems: number | null
  maxItems: number | null
  url: string | null
  defaultValue: string | number | boolean | string[] | null
}

export interface PendingInquiry {
  id: string
  sessionID: string
  taskID: string
  source: string
  title: string
  fields: InquiryField[]
  at: number
}

export type InquiryAnswer = Record<string, string | number | boolean | string[]>

export interface ConnectionStatus {
  ok: boolean
  url: string | null
  version: string | null
  source: "auto" | "manual" | null
  error: string | null
  checkedAt: number | null
}

export interface ProjectSummary {
  path: string
  taskCount: number
  queued: number
  active: number
  done: number
  failed: number
  pendingPermissions: number
  pendingInquiries: number
  paused: boolean
  scannedAt: number | null
  lastActiveAt: number
  isActive: boolean
  exists: boolean
}

export interface AppState {
  settings: PublicSettings
  tasks: Task[]
  project: ProjectContext | null
  projects: ProjectSummary[]
  runner: RunnerState
  pendingPermissions: PendingPermission[]
  pendingInquiries: PendingInquiry[]
  connection: ConnectionStatus
  telegram: TelegramStatus
  revision: number
}

export interface ServerModel {
  id: string
  name: string
  providerID: string
  providerName: string
  context: number
  output: number
  costInput: number
  costOutput: number
  free: boolean
  status: string
  variants: string[]
}

export interface ServerAgent {
  id: string
  name: string
  mode: string
  description: string
  model: string | null
}

export type ServerControlKind = "agent" | "skill" | "command"

export interface ServerControl {
  kind: ServerControlKind
  id: string
  name: string
  description: string
}

export interface TranscriptTool {
  id: string
  name: string
  status: string
  input: string | null
  error: string | null
}

export interface TranscriptMessage {
  id: string
  role: "user" | "assistant" | "system"
  at: number
  text: string
  reasoning: string
  tools: TranscriptTool[]
}

export interface Transcript {
  sessionID: string
  messages: TranscriptMessage[]
}

export interface DirectoryEntry {
  name: string
  path: string
}

export interface DirectoryListing {
  path: string
  parent: string | null
  entries: DirectoryEntry[]
  roots: DirectoryEntry[]
}

export interface CreateTaskInput {
  title?: string
  brief?: string
  attachments?: AttachmentInput[]
  startNow?: boolean
  effort?: TaskEffort
  quickShot?: boolean
  mode?: TaskMode
}

export interface ForkTaskInput {
  title?: string
  instruction?: string
  startNow?: boolean
  copyAttachments?: boolean
}

export interface FollowUpTaskInput {
  sessionID: string
  text: string
  attachments?: AttachmentInput[]
  quickShot?: boolean
  createWorktree?: boolean
}

export interface RetryTaskInput {
  startNow?: boolean
  worktree?: WorktreeMode
  continueSessions?: boolean
}

export interface UpdateTaskInput {
  title?: string
  brief?: string
  attachments?: AttachmentInput[]
  removeAttachmentIDs?: string[]
  effort?: TaskEffort
  quickShot?: boolean
  mode?: TaskMode
}

export type TerminalShellId = "powershell" | "cmd" | "gitbash" | "wsl"

export interface TerminalShellInfo {
  id: TerminalShellId
  label: string
  available: boolean
  detail: string | null
}

export interface TerminalResizeInput {
  cols: number
  rows: number
}

export type TerminalServerEvent =
  | {
      type: "replay"
      data: string
      cwd: string
      shell: string
      shellId: TerminalShellId
      running: boolean
    }
  | { type: "output"; data: string }
  | { type: "started"; cwd: string; shell: string; shellId: TerminalShellId }
  | { type: "exit"; code: number | null }

export interface UpdateSettingsInput {
  updateFeedType?: UpdateFeedType
  updateFeedDir?: string
  updateFeedUrl?: string
  serverUrl?: string | null
  serverPassword?: string | null
  projectPath?: string
  maxParallel?: number
  maxConcurrentJobs?: number
  maxSubtasks?: number
  harnessModel?: ModelChoice | null
  subagentModel?: ModelChoice | null
  harnessEffort?: string | null
  subagentEffort?: string | null
  harnessAgent?: string
  subagentAgent?: string
  verifierModel?: ModelChoice | null
  verifierEffort?: string | null
  verifierAgent?: string
  useSpecialtySubagents?: boolean
  specialtyAgents?: SpecialtyAgentProfile[]
  autoApprove?: boolean
  autoRun?: boolean
  allowQuestions?: boolean
  verify?: boolean
  stopOnFailure?: boolean
  landingPolicy?: LandingPolicy
  maxJobCost?: number | null
  maxJobTokens?: number | null
  maxJobMinutes?: number | null
  maxDailyCost?: number | null
  stallMinutes?: number | null
  jobTemplates?: JobTemplate[]
  telegramToken?: string | null
  telegramChatIDs?: string[]
  telegramNotify?: boolean
}
