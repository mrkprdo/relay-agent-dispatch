import { existsSync, realpathSync } from "node:fs"
import { readFile, stat } from "node:fs/promises"
import { basename, dirname, join, resolve } from "node:path"
import type {
  FormInfo,
  PermissionRequest,
  SessionInfo,
} from "@opencode/client"
import type {
  AttachmentInput,
  FollowUp,
  InquiryAnswer,
  LandingPolicy,
  ModelChoice,
  PendingPermission,
  ProjectContext,
  RunnerState,
  SessionUsage,
  Subtask,
  Task,
  TaskEffort,
  TaskMode,
  TokenUsage,
  WorktreeMode,
} from "../shared/types"
import { taskMode as resolveTaskMode } from "../shared/types"
import { withEffort } from "../shared/effort"
import {
  agentCatalog,
  resolvePlannerAgent,
  resolvePreverifyAgent,
  resolveSubagentAgent,
  resolveVerifierAgent,
  subtaskAgentsCollide,
} from "../shared/agents"
import { buildForkDraft, canForkTask, FORK_TITLE_LIMIT } from "../shared/fork"
import {
  addTokenUsage,
  diffTokenUsage,
  normalizeModelChoice,
  zeroSessionUsage,
  zeroTokenUsage,
} from "../shared/usage"
import {
  CancelledError,
  formatError,
  Runtime,
  type RunResult,
} from "./opencode"
import { budgetBreachReason } from "./budgets"
import { toPendingInquiry } from "./inquiries"
import {
  deleteTaskAttachments,
  prepareAttachments,
  readAttachmentFile,
  readPromptFiles,
  saveAttachments,
  toPromptFile,
  type PreparedAttachment,
  type PromptFileArg,
} from "./attachments"
import {
  abortMerge,
  baseBranchGap,
  cleanupMergedWorktree,
  commitWorktree,
  createWorktree,
  currentHeadCommit,
  deleteWorktree,
  ensureWorktree,
  expireWorktree,
  GIT_NOT_INSTALLED_MESSAGE,
  inspectRepo,
  isGitAvailable,
  isMerged,
  listManagedWorktreeDirs,
  mergeWorktree,
  removeManagedWorktreeDir,
  revertMergeCommit,
  taskDiffSummary,
  worktreeHeadCommit,
  type BaseMergeConflict,
  type RepoInfo,
} from "./git"
import { WORKTREE_EXPIRY_MS, selectExpiredWorktrees } from "./worktree-expiry"
import {
  buildVerificationScope,
  colocatedTestCandidates,
  parseTestScriptFiles,
  type VerificationScope,
} from "./verification-scope"
import {
  addLog,
  createTask,
  newID,
  projectKey,
  Store,
  type ProjectRecord,
} from "./store"
import {
  autoPlan,
  conflictResolutionPrompt,
  fallbackPlan,
  followUpPrompt,
  jobText,
  parseGeneratedTitle,
  parsePlan,
  parsePreverify,
  parseReconBrief,
  parseVerification,
  planPrompt,
  PREVERIFY_SUBTASK_ID,
  PROJECT_BRIEF_MAX_CHARS,
  RESULT_MAX_CHARS,
  VERIFY_SUMMARY_MAX_CHARS,
  preverifyCorrectivePrompt,
  preverifyPrompt,
  promotedFollowUpPrompt,
  quickFollowUpPrompt,
  quickShotPrompt,
  reconPrompt,
  retrySubtaskPrompt,
  summarize,
  subtaskPrompt,
  telegramChatPrompt,
  titlePrompt,
  verifyPrompt,
  withPreverifySubtask,
  type PreverifyResult,
  type VerificationResult,
} from "./prompts"

const TOOL_CALL_LIMITS = {
  planner: 30,
  subtask: 40,
  preverify: 28,
  verifier: 20,
  conflict: 16,
  followUp: 25,
  quickShot: 30,
} as const

function sleep(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms))
}

function normalizeWorktreePath(path: string): string {
  const full = resolve(path)
  let canonical = full
  try {
    canonical = realpathSync.native(full)
  } catch {
    canonical = full
  }
  return process.platform === "win32" ? canonical.toLowerCase() : canonical
}

export function stableProjectPath(path: string): string {
  const full = resolve(path)
  try {
    return realpathSync.native(full)
  } catch {
    try {
      return join(realpathSync.native(dirname(full)), basename(full))
    } catch {
      return full
    }
  }
}

async function assertDirectory(path: string): Promise<string> {
  const full = resolve(path)
  const info = await stat(full).catch(() => null)
  if (!info) {
    throw new Error(
      `Project folder not found: ${path}. It may have been renamed, moved, or deleted.`,
    )
  }
  if (!info.isDirectory()) throw new Error(`Not a directory: ${full}`)
  return full
}

function describeChoice(model: ModelChoice | null, effort: string | null): string {
  const name = model ? `${model.providerID}/${model.id}` : "server default model"
  return effort && model ? `${name} · effort ${effort}` : name
}

function sessionModel(
  session: SessionInfo | { id: string },
  fallback: ModelChoice | null,
): ModelChoice | null {
  return normalizeModelChoice((session as SessionInfo).model) ?? normalizeModelChoice(fallback)
}

interface RunContext {
  taskID: string
  controller: AbortController
  startedAt: number
  lastActivityAt: number
  watchdog: NodeJS.Timeout | null
  stopReason: string | null
}

const WATCHDOG_INTERVAL_MS = 1000

export class Engine {
  private runs = new Map<string, RunContext>()
  private currentRunID: string | null = null
  private queueRunning = false
  private connectionProbe: Promise<void> | null = null
  private scanning = false
  private shuttingDown = false
  private cancelled = new Set<string>()
  private permissionTasks = new Map<string, string>()
  private inquiryTasks = new Map<string, string>()
  private repo: RepoInfo | null | undefined

  constructor(
    private readonly store: Store,
    private readonly runtime: Runtime,
    private readonly key: string,
  ) {}

  private get record(): ProjectRecord {
    const record = this.store.state.projects[this.key]
    if (!record) throw new Error("Project not found")
    return record
  }

  get currentTaskID(): string | null {
    return this.currentRunID
  }

  get isQueueRunning(): boolean {
    return this.queueRunning
  }

  get isScanning(): boolean {
    return this.scanning
  }

  get isBusy(): boolean {
    return this.runs.size > 0 || this.queueRunning || this.scanning
  }

  get path(): string {
    return this.record.path
  }

  get tasks(): Task[] {
    return this.record.tasks
  }

  get activeCount(): number {
    return this.runs.size
  }

  private touch(mutator?: () => void): void {
    const now = Date.now()
    for (const run of this.runs.values()) {
      run.lastActivityAt = now
    }
    this.store.update(() => {
      mutator?.()
      this.record.lastActiveAt = now
    })
    for (const taskID of this.runs.keys()) this.checkRunBudgets(taskID)
  }

  private updateRunner(mutator: (runner: RunnerState) => void): void {
    this.touch(() => mutator(this.record.runner))
  }

  private async detectRepo(force = false): Promise<RepoInfo | null> {
    if (this.repo !== undefined && !force) return this.repo
    this.repo = await inspectRepo(this.record.path)
    return this.repo
  }

  invalidateRepo(): void {
    this.repo = undefined
  }

  private async requireRepo(): Promise<RepoInfo> {
    if (this.repo) return this.repo
    if (!(await isGitAvailable())) throw new Error(GIT_NOT_INSTALLED_MESSAGE)
    const repo = await inspectRepo(this.record.path)
    if (!repo) {
      throw new Error(
        "This project is not a git repository. Initialize Git for this project before running jobs.",
      )
    }
    this.repo = repo
    return repo
  }

  private async requireFolder(): Promise<string> {
    const current = this.record.path
    const info = await stat(resolve(current)).catch(() => null)
    if (!info || !info.isDirectory()) {
      throw new Error(
        `Project folder not found: ${current}. It may have been renamed, moved, or deleted.`,
      )
    }
    return resolve(current)
  }

  private capacity(): number {
    return Math.max(1, this.store.settings.maxConcurrentJobs)
  }

  private assertCapacity(): void {
    if (this.runs.size >= this.capacity()) {
      throw new Error("All job slots are busy. Wait for a run to finish.")
    }
  }

  async startQueue(): Promise<void> {
    if (this.shuttingDown || this.queueRunning) return
    this.queueRunning = true
    try {
      await this.detectRepo()
      if (!this.queueRunning) return
      this.updateRunner((runner) => {
        runner.running = true
        runner.paused = false
      })
      for (;;) {
        if (!this.queueRunning) break
        const next = this.record.tasks.find(
          (task) => task.status === "queued" && !this.runs.has(task.id),
        )
        if (!next) break
        if (this.runs.size > 0) {
          await sleep(500)
          continue
        }
        this.startTaskRun(next)
      }
    } finally {
      this.queueRunning = false
      this.updateRunner((runner) => {
        runner.running = false
        runner.currentTaskID = this.currentRunID
      })
    }
  }

  pauseQueue(): void {
    this.queueRunning = false
    this.updateRunner((runner) => {
      runner.running = false
      runner.paused = true
    })
  }

  autoStart(probeConnection = false): void {
    if (this.shuttingDown) return
    const settings = this.store.settings
    if (!settings.autoRun) return
    const runner = this.record.runner
    if (this.queueRunning || runner.paused) return
    if (!this.record.path) return
    if (!this.record.tasks.some((task) => task.status === "queued")) return
    if (!this.store.state.connection.ok) {
      if (probeConnection) this.probeConnectionThenAutoStart()
      return
    }
    void this.startQueue().catch((error: unknown) => {
      console.error(`Relay queue did not start: ${formatError(error)}`)
      this.updateRunner((runner) => {
        runner.paused = true
      })
    })
  }

  private probeConnectionThenAutoStart(): void {
    if (this.connectionProbe) return
    this.connectionProbe = this.runtime
      .health()
      .then((health) => {
        this.store.update((state) => {
          state.connection = {
            ok: health.ok,
            url: health.url,
            version: health.version,
            source: health.source,
            error: health.error,
            checkedAt: Date.now(),
          }
        })
        if (health.ok) this.autoStart()
      })
      .catch((error: unknown) => {
        console.error(`Relay connection probe did not finish: ${formatError(error)}`)
      })
      .finally(() => {
        this.connectionProbe = null
      })
  }

  private registerRun(task: Task): AbortSignal {
    if (this.runs.has(task.id)) throw new Error("This job is already running")
    const now = Date.now()
    const context: RunContext = {
      taskID: task.id,
      controller: new AbortController(),
      startedAt: now,
      lastActivityAt: now,
      watchdog: null,
      stopReason: null,
    }
    this.runs.set(task.id, context)
    this.currentRunID = task.id
    this.record.runner.currentTaskID = task.id
    context.watchdog = setInterval(() => this.checkRunBudgets(task.id), WATCHDOG_INTERVAL_MS)
    context.watchdog.unref?.()
    this.touch()
    queueMicrotask(() => this.checkRunBudgets(task.id))
    return context.controller.signal
  }

  private finishRun(task: Task): void {
    const run = this.runs.get(task.id)
    if (run?.watchdog) clearInterval(run.watchdog)
    this.runs.delete(task.id)
    this.currentRunID = this.runs.size
      ? ([...this.runs.keys()].at(-1) ?? null)
      : null
    this.record.runner.currentTaskID = this.currentRunID
    if (
      this.store.settings.stopOnFailure &&
      (task.status === "failed" || task.status === "cancelled")
    ) {
      this.record.runner.paused = true
      this.queueRunning = false
    }
    this.touch()
    if (!this.queueRunning) queueMicrotask(() => this.autoStart(true))
  }

  private taskSessionIDs(task: Task): string[] {
    return [
      task.harnessSessionID,
      ...task.subtasks.map((subtask) => subtask.sessionID),
      task.verification.sessionID,
      ...(task.followUps ?? []).map((followUp) => followUp.sessionID),
    ].filter((sessionID, index, list): sessionID is string =>
      Boolean(sessionID) && list.indexOf(sessionID) === index,
    )
  }

  private stopRunForReason(task: Task, run: RunContext, reason: string): void {
    if (run.stopReason || run.controller.signal.aborted) return
    run.stopReason = reason
    addLog(task, "error", reason)
    for (const sessionID of this.taskSessionIDs(task)) {
      void this.runtime.interrupt(sessionID)
    }
    run.controller.abort()
    this.store.update(() => {
      this.record.lastActiveAt = Date.now()
    })
  }

  private checkRunBudgets(taskID: string): void {
    const run = this.runs.get(taskID)
    if (!run || run.stopReason) return
    const task = this.record.tasks.find((item) => item.id === taskID)
    if (!task) return
    const reason = budgetBreachReason({
      task,
      allTasks: this.record.tasks,
      settings: this.store.settings,
      startedAt: run.startedAt,
      lastActivityAt: run.lastActivityAt,
      nowMs: Date.now(),
    })
    if (reason) this.stopRunForReason(task, run, reason)
  }

  private startTaskRun(task: Task): void {
    const signal = this.registerRun(task)
    void this.executeTask(task, signal)
      .catch((error) => this.failTask(task, error))
      .finally(() => this.finishRun(task))
  }

  async queueTaskNow(taskID: string): Promise<void> {
    const task = this.record.tasks.find((item) => item.id === taskID)
    if (!task) throw new Error("Job not found")
    if (this.runs.has(task.id)) throw new Error("This job is already running")
    await this.requireFolder()
    this.assertCapacity()
    if (resolveTaskMode(task) !== "ask") await this.requireRepo()
    if (this.runs.has(task.id) || task.status !== "queued") {
      throw new Error("This job is no longer queued")
    }
    this.resetTask(task, task.worktreeMode ?? "new", task.continueSessions === true)
    this.startTaskRun(task)
  }

  async createTaskNow(
    title: string,
    brief: string,
    effort: TaskEffort = {},
    quickShot = false,
    attachments: PreparedAttachment[] = [],
    mode?: TaskMode,
  ): Promise<Task> {
    const effectiveMode: TaskMode = mode ?? (quickShot ? "ask" : "planned")
    await this.requireFolder()
    this.assertCapacity()
    if (effectiveMode !== "ask") await this.requireRepo()
    const task = await this.addTask(
      title,
      brief,
      effort,
      effectiveMode === "ask"
        ? "Ask added to run now"
        : effectiveMode === "auto"
          ? "Auto job added to run now"
          : "Job added to run now",
      effectiveMode === "ask",
      attachments,
      effectiveMode,
    )
    this.startTaskRun(task)
    return task
  }

  async generateTitle(brief: string): Promise<string> {
    const fallback = (): string => parseGeneratedTitle("", brief)
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const timedOut = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort()
        reject(new Error("Title generation timed out"))
      }, 30000)
    })
    const attempt = async (): Promise<string> => {
      const session = await this.runtime.createSession({
        title: "Job title",
        directory: this.path,
        model: this.store.settings.subagentModel,
        agent: "",
        readOnly: true,
        autoApprove: false,
        allowQuestions: false,
      })
      const run = await this.runtime.runPrompt({
        sessionID: session.id,
        text: titlePrompt(brief),
        signal: controller.signal,
        maxToolCalls: 1,
      })
      if (run.outcome !== "succeeded") return fallback()
      return parseGeneratedTitle(run.lastText || run.text, brief)
    }
    try {
      return await Promise.race([attempt(), timedOut])
    } catch {
      return fallback()
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }

  async fillTitle(task: Task, brief: string): Promise<void> {
    const provisional = task.title
    const title = await this.generateTitle(brief)
    if (!title || title === provisional || task.title !== provisional) return
    if (!this.record.tasks.includes(task)) return
    task.title = title
    this.touch()
  }

  async retryTask(
    taskID: string,
    startNow = false,
    worktreeMode: WorktreeMode = "new",
    continueSessions = false,
  ): Promise<void> {
    if (this.runs.has(taskID)) throw new Error("This job is still running")
    const task = this.record.tasks.find((item) => item.id === taskID)
    if (!task) throw new Error("Job not found")
    const effectiveWorktreeMode: WorktreeMode =
      (task.worktree?.status === "merged" ||
        task.worktree?.status === "expired") &&
      worktreeMode === "continue"
        ? "new"
        : worktreeMode
    if (startNow) {
      await this.requireFolder()
      this.assertCapacity()
      if (resolveTaskMode(task) !== "ask") await this.requireRepo()
      this.resetTask(task, effectiveWorktreeMode, continueSessions)
      this.startTaskRun(task)
      return
    }
    this.resetTask(task, effectiveWorktreeMode, continueSessions)
    this.autoStart()
  }

  async followUpTask(
    taskID: string,
    sessionID: string,
    text: string,
    options: {
      quickShot?: boolean
      createWorktree?: boolean
      attachments?: PreparedAttachment[]
    } = {},
  ): Promise<void> {
    const quickShot = options.quickShot === true
    const prepared = options.attachments ?? []
    const task = this.record.tasks.find((item) => item.id === taskID)
    if (!task) throw new Error("Job not found")
    if (this.runs.has(task.id)) {
      throw new Error("This job is already running. Wait for it to finish before following up.")
    }
    if (["queued", "planning", "running", "reviewing"].includes(task.status)) {
      throw new Error("Wait for this job to finish before following up")
    }
    const subtask = task.subtasks.find((item) => item.sessionID === sessionID)
    if (!subtask) throw new Error("Choose a subagent session to continue")
    const legacyQuickPromotion = task.quickShot === true && !task.worktree
    if (this.runs.size >= this.capacity()) {
      throw new Error("All job slots are busy. Wait for a run to finish.")
    }
    if (
      !quickShot &&
      (task.worktree?.status === "merged" ||
        task.worktree?.status === "expired")
    ) {
      await this.requireFolder()
      const repo = await this.requireRepo()
      const previousBranch = task.worktree.branch
      const previousStatus = task.worktree.status
      const worktree = await createWorktree(repo, task.id, "new")
      task.worktree = worktree
      task.mergedAt = null
      task.revertedAt = null
      task.revertedCommit = null
      task.reviewState = null
      addLog(
        task,
        "info",
        previousStatus === "expired"
          ? `Previous worktree ${previousBranch} expired and was removed; created a fresh worktree ${worktree.branch} at ${worktree.workspace} from HEAD for this follow-up`
          : `Previous worktree ${previousBranch} was merged and cleaned up; created a fresh worktree ${worktree.branch} at ${worktree.workspace} from HEAD for this follow-up`,
      )
      if (worktree.warning) addLog(task, "warn", worktree.warning)
      this.touch()
    }
    if (!quickShot && !task.worktree) {
      if (options.createWorktree !== true) {
        throw new Error("This job has no worktree")
      }
      await this.requireFolder()
      const repo = await this.requireRepo()
      const worktree = await createWorktree(repo, task.id, "continue")
      task.worktree = worktree
      addLog(
        task,
        "info",
        `Created worktree ${worktree.branch} at ${worktree.workspace} for this follow-up`,
      )
      if (worktree.warning) addLog(task, "warn", worktree.warning)
      this.touch()
    }
    if (task.quickShot === true && !quickShot) {
      if (!task.plan) {
        const priorFollowUps = (task.followUps ?? []).filter(
          (item) => item.status === "done",
        )
        const contextParts = [
          "Promoted from a quick shot to a full worktree follow-up.",
          `Original quick-shot question: ${jobText(task)}`,
          subtask.result?.trim()
            ? `Quick-shot answer: ${summarize(subtask.result, 4000)}`
            : "Quick-shot answer: no answer recorded.",
          ...priorFollowUps.map(
            (item) =>
              `Prior follow-up: ${summarize(item.text, 4000)}${item.result?.trim() ? `\nResult: ${summarize(item.result, 4000)}` : ""}`,
          ),
        ]
        task.plan = {
          task: task.title,
          context: contextParts.join("\n\n"),
          subtasks: [
            {
              id: "q1",
              title: "Quick shot",
              instructions: jobText(task),
              acceptance: text,
              files: [],
              dependsOn: [],
            },
          ],
          verify: text,
        }
      }
      addLog(
        task,
        "info",
        "Promoting quick-shot job to a full worktree follow-up",
      )
    }
    await saveAttachments(task.id, prepared)
    this.cancelled.delete(task.id)
    if (!Array.isArray(task.followUps)) task.followUps = []

    const followUp: FollowUp = {
      id: newID("fol"),
      at: Date.now(),
      sessionID,
      source: `Subagent ${subtask.id} · ${subtask.title}`,
      text,
      attachments: prepared.map((attachment) => attachment.meta),
      quickShot,
      status: "running",
      result: null,
      error: null,
      cost: 0,
      tokens: zeroTokenUsage(),
      model: subtask.model ?? null,
      startedAt: Date.now(),
      finishedAt: null,
    }
    task.followUps.push(followUp)

    const previousStatus = task.status
    const previousFinishedAt = task.finishedAt
    const previousError = task.error
    task.status = "running"
    task.finishedAt = null
    task.error = null
    addLog(task, "info", `Follow-up sent to subagent ${subtask.id}`, sessionID)

    const signal = this.registerRun(task)
    void this.executeFollowUp(
      task,
      subtask,
      followUp,
      previousStatus,
      previousFinishedAt,
      previousError,
      signal,
      prepared.map(toPromptFile),
      legacyQuickPromotion,
    )
      .catch((error: unknown) => {
        if (followUp.status === "running") {
          followUp.status = "failed"
          followUp.error = formatError(error)
          task.status = previousStatus
          task.finishedAt = previousFinishedAt
          task.error = previousError
          addLog(task, "error", `Follow-up failed: ${followUp.error}`, followUp.sessionID)
        }
      })
      .finally(() => this.finishRun(task))
  }

  async forkTask(
    taskID: string,
    options: {
      title?: string
      instruction?: string
      startNow?: boolean
      copyAttachments?: boolean
    } = {},
  ): Promise<Task> {
    const source = this.record.tasks.find((item) => item.id === taskID)
    if (!source) throw new Error("Job not found")
    if (this.runs.has(source.id)) throw new Error("This job is still running")
    if (!canForkTask(source)) {
      throw new Error("Only finished jobs (done or failed, not quick shots) can be forked")
    }
    if (options.startNow) {
      await this.requireFolder()
      this.assertCapacity()
      await this.requireRepo()
    }

    const draft = buildForkDraft(source, options.instruction ?? "")
    const override = options.title?.trim().slice(0, FORK_TITLE_LIMIT) ?? ""
    const title = override || draft.title

    let prepared: PreparedAttachment[] = []
    const skipped: string[] = []
    if (options.copyAttachments !== false) {
      const inputs: AttachmentInput[] = []
      for (const attachment of source.attachments) {
        const bytes = await readAttachmentFile(source.id, attachment.id)
        if (bytes === null) {
          skipped.push(attachment.name)
          continue
        }
        inputs.push({
          name: attachment.name,
          mime: attachment.mime,
          data: bytes.toString("base64"),
        })
      }
      prepared = prepareAttachments(inputs)
    }

    const task = await this.addTask(
      title,
      draft.brief,
      source.effort ?? {},
      `Forked from Job #${source.seq}: ${source.title}`,
      false,
      prepared,
    )
    task.forkedFrom = { taskID: source.id, seq: source.seq, title: source.title }
    if (skipped.length > 0) {
      addLog(
        task,
        "warn",
        `Skipped unreadable attachment(s) from Job #${source.seq}: ${skipped.join(", ")}`,
      )
    }
    this.touch()

    if (options.startNow) {
      this.startTaskRun(task)
    } else {
      this.autoStart()
    }
    return task
  }

  private async executeQuickFollowUp(
    task: Task,
    subtask: Subtask,
    followUp: FollowUp,
    previousStatus: Task["status"],
    previousFinishedAt: number | null,
    previousError: string | null,
    signal: AbortSignal,
    files: PromptFileArg[],
  ): Promise<void> {
    const restore = () => {
      task.status = previousStatus
      task.finishedAt = previousFinishedAt
      task.error = previousError
    }
    try {
      const usage = this.liveUsage((cost, tokens) => {
        followUp.cost += cost
        addTokenUsage(followUp.tokens, tokens)
        subtask.cost += cost
        addTokenUsage(subtask.tokens, tokens)
        task.cost += cost
        addTokenUsage(task.tokens, tokens)
      })
      const run = await this.runtime.runPrompt({
        sessionID: followUp.sessionID,
        text: quickFollowUpPrompt(followUp.text, followUp.attachments),
        files: files.length > 0 ? files : undefined,
        signal,
        maxToolCalls: TOOL_CALL_LIMITS.followUp,
        onPermissions: (requests) => this.handlePermissions(task, requests),
        onInquiries: (forms) =>
          this.handleInquiries(task, followUp.sessionID, forms),
        onUsage: usage.onUsage,
      })
      usage.finish(run)

      if (run.outcome !== "succeeded") {
        const stopReason = this.runs.get(task.id)?.stopReason
        followUp.status = "failed"
        followUp.error = stopReason ?? run.error ?? `Session outcome: ${run.outcome}`
        if (stopReason) {
          task.status = "failed"
          task.finishedAt = Date.now()
          task.error = stopReason
          addLog(task, "error", stopReason, followUp.sessionID)
          return
        }
        restore()
        addLog(
          task,
          "error",
          `Quick follow-up failed on subagent ${subtask.id}: ${followUp.error}`,
          followUp.sessionID,
        )
        return
      }

      followUp.status = "done"
      followUp.result = summarize(
        run.lastText || run.text || "No response was produced.",
        RESULT_MAX_CHARS,
      )
      restore()
      addLog(
        task,
        "success",
        `Quick follow-up finished on subagent ${subtask.id}`,
        followUp.sessionID,
      )
    } catch (error) {
      const stopReason = this.runs.get(task.id)?.stopReason
      followUp.status = "failed"
      const cancelled =
        error instanceof CancelledError || this.cancelled.has(task.id)
      followUp.error = stopReason ?? (cancelled ? "Cancelled" : formatError(error))
      if (stopReason) {
        task.status = "failed"
        task.finishedAt = Date.now()
        task.error = stopReason
        addLog(task, "error", stopReason, followUp.sessionID)
      } else {
        restore()
        addLog(
          task,
          cancelled ? "warn" : "error",
          cancelled
            ? `Quick follow-up cancelled on subagent ${subtask.id}`
            : `Quick follow-up failed: ${followUp.error}`,
          followUp.sessionID,
        )
      }
    } finally {
      followUp.finishedAt = Date.now()
      this.clearPermissionsForTask(task.id)
      this.clearInquiriesForTask(task.id)
      this.touch()
    }
  }

  private async executeFollowUp(
    task: Task,
    subtask: Subtask,
    followUp: FollowUp,
    previousStatus: Task["status"],
    previousFinishedAt: number | null,
    previousError: string | null,
    signal: AbortSignal,
    files: PromptFileArg[],
    legacyQuickPromotion = false,
  ): Promise<void> {
    if (followUp.quickShot) {
      await this.executeQuickFollowUp(
        task,
        subtask,
        followUp,
        previousStatus,
        previousFinishedAt,
        previousError,
        signal,
        files,
      )
      return
    }
    try {
      const settings = this.store.settings
      const isPromotion = task.quickShot === true && legacyQuickPromotion
      const workspacePath = await this.taskWorkspace(task)
      if (isPromotion) {
        const profile = resolveSubagentAgent(settings, subtask.agentId, task.effort)
        const session = await this.runtime.createSession({
          title: `Follow-up · #${task.seq} ${task.title}`.slice(0, 120),
          directory: workspacePath,
          model: withEffort(profile.model, profile.effort),
          agent: profile.agent,
          autoApprove: settings.autoApprove,
          allowQuestions: settings.allowQuestions,
        })
        subtask.sessionID = session.id
        followUp.sessionID = session.id
        subtask.model = sessionModel(session, withEffort(profile.model, profile.effort))
        followUp.model = subtask.model
        addLog(task, "info", "Follow-up session opened for promoted quick-shot job", session.id)
        this.touch()
      }
      const usage = this.liveUsage((cost, tokens) => {
        followUp.cost += cost
        addTokenUsage(followUp.tokens, tokens)
        subtask.cost += cost
        addTokenUsage(subtask.tokens, tokens)
        task.cost += cost
        addTokenUsage(task.tokens, tokens)
      })
      const priorFollowUps = isPromotion
        ? (task.followUps ?? []).filter(
            (item) => item.id !== followUp.id && item.status === "done",
          )
        : []
      const run = await this.runtime.runPrompt({
        sessionID: followUp.sessionID,
        text: isPromotion
          ? promotedFollowUpPrompt(
              task,
              subtask,
              followUp.text,
              settings.allowQuestions,
              followUp.attachments,
              priorFollowUps,
            )
          : followUpPrompt(
              task,
              subtask,
              followUp.text,
              settings.allowQuestions,
              followUp.attachments,
            ),
        files: files.length > 0 ? files : undefined,
        signal,
        maxToolCalls: TOOL_CALL_LIMITS.followUp,
        onPermissions: (requests) => this.handlePermissions(task, requests),
        onInquiries: (forms) =>
          this.handleInquiries(task, followUp.sessionID, forms),
        onUsage: usage.onUsage,
      })
      usage.finish(run)

      if (run.outcome !== "succeeded") {
        const stopReason = this.runs.get(task.id)?.stopReason
        followUp.status = "failed"
        followUp.error = stopReason ?? run.error ?? `Session outcome: ${run.outcome}`
        if (stopReason) {
          task.status = "failed"
          task.finishedAt = Date.now()
          task.error = stopReason
          addLog(task, "error", stopReason, followUp.sessionID)
          await this.commitTaskWorktree(task, true)
          return
        }
        task.status = previousStatus
        task.finishedAt = previousFinishedAt
        task.error = previousError
        addLog(
          task,
          "error",
          `Follow-up failed on subagent ${subtask.id}: ${followUp.error}`,
          followUp.sessionID,
        )
        await this.commitTaskWorktree(task, true)
        return
      }

      followUp.status = "done"
      followUp.result = summarize(
        run.lastText || run.text || "No report was produced.",
        RESULT_MAX_CHARS,
      )
      subtask.status = "done"
      subtask.error = null
      const followUpLine = `Follow-up: ${summarize(followUp.result ?? "", RESULT_MAX_CHARS - "Follow-up: ".length)}`
      const priorBudget = RESULT_MAX_CHARS - followUpLine.length - 2
      const priorResult =
        subtask.result?.trim() && priorBudget > 0
          ? summarize(subtask.result, priorBudget)
          : ""
      subtask.result = [priorResult, followUpLine].filter(Boolean).join("\n\n")
      addLog(
        task,
        "success",
        `Follow-up finished on subagent ${subtask.id}`,
        followUp.sessionID,
      )

      let project = this.record.project
      let promotionScanFailed = false
      if (task.quickShot === true && settings.verify && task.plan) {
        try {
          project = await this.ensureProject(task, this.record.path, signal)
        } catch (error) {
          if (error instanceof CancelledError || this.cancelled.has(task.id)) {
            throw error
          }
          promotionScanFailed = true
          project = null
          addLog(
            task,
            "warn",
            `Could not scan the project for verification after the promoted follow-up: ${formatError(error)}`,
          )
        }
      }
      let preverifyPassed = true
      if (this.store.settings.verify && task.plan && project?.brief) {
        await this.runPreverifyGate(
          task,
          subtask,
          followUp,
          project,
          signal,
          workspacePath,
          files,
          run.text || run.lastText,
        )
        preverifyPassed =
          task.subtasks.find((item) => item.id === PREVERIFY_SUBTASK_ID)?.status === "done"
      }
      if (this.store.settings.verify && task.plan && project?.brief && preverifyPassed) {
        task.verification = {
          status: "running",
          sessionID: null,
          summary: null,
          error: null,
          cost: 0,
          tokens: zeroTokenUsage(),
          startedAt: Date.now(),
          finishedAt: null,
        }
        this.touch()
        try {
          const verification = await this.runVerification(
            task,
            project,
            signal,
            workspacePath,
            files,
          )
          task.verification.status = verification.passed ? "passed" : "failed"
          task.verification.summary = verification.summary
          task.verification.error = verification.issues.length
            ? verification.issues.join("\n")
            : null
          task.verification.finishedAt = Date.now()
          addLog(
            task,
            verification.passed ? "success" : "warn",
            verification.passed
              ? "Verification passed after follow-up"
              : `Verification found ${verification.issues.length} issue(s) after follow-up`,
          )
        } catch (error) {
          if (error instanceof CancelledError || this.cancelled.has(task.id)) {
            throw error
          }
          task.verification.status = "failed"
          task.verification.error = formatError(error)
          task.verification.finishedAt = Date.now()
          addLog(
            task,
            "warn",
            `Verification did not finish after follow-up: ${formatError(error)}`,
          )
        }
      } else {
        task.verification = {
          status: "skipped",
          sessionID: null,
          summary: null,
          error: null,
          cost: 0,
          tokens: zeroTokenUsage(),
          startedAt: null,
          finishedAt: null,
        }
        if (this.store.settings.verify && !promotionScanFailed && preverifyPassed) {
          addLog(
            task,
            "warn",
            "Verification was skipped after the follow-up because the project context is unavailable",
          )
        }
      }

      const unfinished = task.subtasks.filter((item) => item.status !== "done").length
      if (unfinished > 0) {
        task.status = previousStatus === "cancelled" ? "cancelled" : "failed"
        task.error = `${unfinished} subtask(s) are still not done. Follow up on them or retry.`
        addLog(task, "warn", task.error)
        await this.commitTaskWorktree(task, true)
      } else {
        task.status = "done"
        task.error = null
        if (task.worktree) {
          task.status = "reviewing"
          this.touch()
          try {
            await this.commitTaskWorktree(task)
            if (
              task.verification.status !== "failed" &&
              this.landingPolicyFor(task) === "review"
            ) {
              task.status = "review"
              task.reviewState = "pending"
              task.error = null
              addLog(
                task,
                "success",
                `Ready for review after follow-up: ${task.worktree.branch} is committed and left unmerged until approved`,
              )
            } else {
              const mergeProject: ProjectContext = project ?? {
                path: task.worktree.repoRoot,
                brief: "",
                scannedAt: Date.now(),
                reconSessionID: null,
                scanning: false,
                error: null,
              }
              await this.mergeTaskWorktree(task, {
                project: mergeProject,
                signal,
                files,
              })
              if (
                task.verification.status !== "failed" &&
                task.worktree.status === "failed"
              ) {
                task.status = "failed"
                task.error = `Handoff failed: ${task.worktree.error ?? `branch was not merged into ${task.worktree.baseBranch}`}; the branch is left unmerged for review.`
                addLog(task, "error", task.error)
              } else if (
                task.verification.status !== "failed" &&
                task.worktree.status !== "merged"
              ) {
                task.status = "review"
                task.reviewState = "pending"
                task.error = null
                addLog(
                  task,
                  "warn",
                  `Ready for review after follow-up: ${task.worktree.branch} is committed and left unmerged because ${task.worktree.error ?? "the merge did not finish"}`,
                )
              } else {
                task.status = "done"
                task.error = null
              }
            }
          } catch (error) {
            if (error instanceof CancelledError || this.cancelled.has(task.id)) {
              throw error
            }
            task.status = "failed"
            task.error = `Handoff failed: ${formatError(error)}`
            addLog(task, "error", task.error)
          }
        }
      }
      if (task.status === "done") {
        task.summary =
          task.verification.summary ??
          summarize(
            task.subtasks
              .map((item) => item.result)
              .filter(Boolean)
              .join("\n\n") || followUp.result,
          )
      }
      if (task.status === "done" && task.verification.status === "failed") {
        task.status = "failed"
        task.error = "Verification failed after the follow-up; the branch is left unmerged for review."
      } else if (
        task.status === "done" &&
        task.worktree &&
        task.worktree.status !== "merged"
      ) {
        task.status = "review"
        task.reviewState = "pending"
        task.error = null
        addLog(
          task,
          "warn",
          `Ready for review after follow-up: ${task.worktree.branch} is committed and left unmerged because ${task.worktree.error ?? "the merge did not finish"}`,
        )
      }
      if (task.status === "done" && task.mergedAt == null) {
        task.mergedAt = Date.now()
      }
      if (isPromotion && (task.status === "done" || task.status === "review")) {
        task.quickShot = false
        task.mode = "planned"
      }
      task.finishedAt = Date.now()
    } catch (error) {
      if (task.verification.status === "running") {
        task.verification.status = "failed"
        task.verification.error = "Verification did not finish"
        task.verification.finishedAt = Date.now()
      }
      if (
        task.worktree &&
        task.worktree.status !== "ready" &&
        task.worktree.status !== "merged"
      ) {
        await this.commitTaskWorktree(task, true)
      }
      const earlyStopReason = this.runs.get(task.id)?.stopReason
      if (earlyStopReason) {
        followUp.status = "failed"
        followUp.error = earlyStopReason
        task.status = "failed"
        task.finishedAt = Date.now()
        task.error = earlyStopReason
        addLog(task, "error", earlyStopReason, followUp.sessionID)
      } else if (error instanceof CancelledError || this.cancelled.has(task.id)) {
        followUp.status = "failed"
        followUp.error = "Cancelled"
        task.status = "cancelled"
        task.finishedAt = Date.now()
        addLog(task, "warn", "Follow-up cancelled", followUp.sessionID)
      } else {
        followUp.status = "failed"
        followUp.error = formatError(error)
        task.status = previousStatus
        task.finishedAt = previousFinishedAt
        task.error = previousError
        addLog(task, "error", `Follow-up failed: ${followUp.error}`, followUp.sessionID)
      }
    } finally {
      followUp.finishedAt = Date.now()
      this.clearPermissionsForTask(task.id)
      this.clearInquiriesForTask(task.id)
      this.touch()
    }
  }

  private resetTask(
    task: Task,
    worktreeMode: WorktreeMode = "new",
    continueSessions = false,
  ): void {
    this.cancelled.delete(task.id)
    const activeRun = this.runs.get(task.id)
    if (activeRun) activeRun.stopReason = null
    const resume =
      continueSessions &&
      worktreeMode === "continue" &&
      Boolean(task.plan) &&
      task.subtasks.length > 0
    const droppedResume =
      continueSessions &&
      worktreeMode === "new" &&
      Boolean(task.plan) &&
      task.subtasks.length > 0
    task.status = "queued"
    task.startedAt = null
    task.finishedAt = null
    task.worktree = null
    task.worktreeMode = worktreeMode
    task.continueSessions = resume
    if (!resume) {
      task.plan = null
      task.subtasks = []
      task.harnessSessionID = null
      task.cost = 0
      task.tokens = zeroTokenUsage()
      task.harnessUsage = undefined
      task.reconUsage = undefined
    }
    task.verification = {
      status: "skipped",
      sessionID: null,
      summary: null,
      error: null,
      cost: 0,
      tokens: zeroTokenUsage(),
      startedAt: null,
      finishedAt: null,
    }
    task.summary = null
    task.error = null
    task.reviewState = null
    task.mergedAt = null
    task.revertedAt = null
    task.revertedCommit = null
    task.landingPolicy = undefined
    if (droppedResume) {
      addLog(
        task,
        "info",
        "A new worktree starts with a fresh plan and new sessions; previous subtasks do not carry over",
      )
    }
    addLog(
      task,
      "info",
      resume ? "Job queued to resume in its previous sessions" : "Job reset and queued",
    )
    this.touch()
  }

  cancelTask(taskID: string): void {
    const task = this.record.tasks.find((item) => item.id === taskID)
    if (!task) throw new Error("Job not found")
    if (task.status === "done" || task.status === "failed" || task.status === "cancelled") {
      return
    }
    const run = this.runs.get(taskID)
    if (!run) {
      task.status = "cancelled"
      task.finishedAt = Date.now()
      addLog(task, "warn", "Job cancelled before it started")
      this.touch()
      return
    }
    this.cancelled.add(taskID)
    addLog(task, "warn", "Cancellation requested")
    const sessions = [
      task.harnessSessionID,
      ...task.subtasks.map((subtask) => subtask.sessionID),
      task.verification.sessionID,
    ].filter((sessionID): sessionID is string => Boolean(sessionID))
    for (const sessionID of sessions) void this.runtime.interrupt(sessionID)
    run.controller.abort()
    this.touch()
  }

  async rescanProject(): Promise<void> {
    if (this.runs.size > 0) {
      throw new Error("Wait for the running jobs to finish before rescanning")
    }
    if (this.scanning) throw new Error("A project scan is already running")
    const path = this.record.path
    if (!path) throw new Error("Set a project directory first")
    const full = await assertDirectory(path)
    this.invalidateRepo()
    void this.scanProject(full, true).catch((error) => {
      this.store.update(() => {
        if (this.record.project) {
          this.record.project.scanning = false
          this.record.project.error = formatError(error)
        }
      })
    })
  }

  private async executeQuickTask(task: Task, signal: AbortSignal): Promise<void> {
    const settings = this.store.settings
    const profile = resolveSubagentAgent(settings, null, task.effort)
    const projectPath = await assertDirectory(this.record.path)

    task.status = "running"
    task.startedAt = Date.now()
    task.finishedAt = null
    task.error = null
    task.summary = null
    task.plan = null
    task.subtasks = []
    task.cost = 0
    task.tokens = zeroTokenUsage()
    task.harnessUsage = undefined
    task.reconUsage = undefined
    task.verification = {
      status: "skipped",
      sessionID: null,
      summary: null,
      error: null,
      cost: 0,
      tokens: zeroTokenUsage(),
      startedAt: null,
      finishedAt: null,
    }
    task.worktree = null
    task.worktreeMode = undefined
    task.continueSessions = undefined
    addLog(task, "info", `Quick shot started in ${projectPath}`)
    addLog(
      task,
      "info",
      `Direct prompt to ${describeChoice(profile.model, profile.effort)} — no scan, plan, or verify`,
    )
    this.touch()

    const health = await this.runtime.health()
    this.store.update((state) => {
      state.connection = {
        ok: health.ok,
        url: health.url,
        version: health.version,
        source: health.source,
        error: health.error,
        checkedAt: Date.now(),
      }
    })
    if (!health.ok) throw new Error(health.error ?? "OpenCode service is not reachable")
    this.throwIfCancelled(task)

    const repo = await this.requireRepo()
    const worktree = await createWorktree(repo, task.id, "new")
    task.worktree = worktree
    const workspacePath = worktree.workspace
    addLog(task, "info", `Worktree ${worktree.branch} ready at ${worktree.workspace}`)
    if (worktree.warning) addLog(task, "warn", worktree.warning)
    this.touch()

    const subtask: Subtask = {
      id: "q1",
      title: "Quick shot",
      instructions: jobText(task),
      acceptance: "",
      files: [],
      dependsOn: [],
      status: "running",
      sessionID: null,
      result: null,
      error: null,
      cost: 0,
      tokens: zeroTokenUsage(),
      startedAt: Date.now(),
      finishedAt: null,
    }
    task.subtasks = [subtask]

    try {
      this.throwIfCancelled(task)
      const session = await this.runtime.createSession({
        title: `Quick shot · #${task.seq} ${task.title}`.slice(0, 120),
        directory: workspacePath,
        model: withEffort(profile.model, profile.effort),
        agent: profile.agent,
        autoApprove: settings.autoApprove,
        allowQuestions: settings.allowQuestions,
        readOnly: profile.readOnly,
      })
      subtask.sessionID = session.id
      subtask.model = sessionModel(session, withEffort(profile.model, profile.effort))
      addLog(task, "info", "Quick shot session opened", session.id)
      this.touch()

      const files = await this.loadTaskFiles(task)
      const usage = this.liveUsage((cost, tokens) => {
        subtask.cost += cost
        addTokenUsage(subtask.tokens, tokens)
        task.cost += cost
        addTokenUsage(task.tokens, tokens)
      })
      const run = await this.runtime.runPrompt({
        sessionID: session.id,
        text: quickShotPrompt(task, workspacePath),
        files: files.length > 0 ? files : undefined,
        signal,
        maxToolCalls: TOOL_CALL_LIMITS.quickShot,
        onPermissions: (requests) => this.handlePermissions(task, requests),
        onInquiries: (forms) => this.handleInquiries(task, session.id, forms),
        onUsage: usage.onUsage,
      })
      subtask.result = summarize(run.lastText || run.text || "No response was produced.", RESULT_MAX_CHARS)
      usage.finish(run)
      subtask.finishedAt = Date.now()
      if (run.outcome !== "succeeded") {
        subtask.status = "failed"
        subtask.error = run.error ?? `Session outcome: ${run.outcome}`
        addLog(task, "error", `Quick shot failed: ${subtask.error}`, session.id)
        throw new Error(subtask.error)
      }
      subtask.status = "done"
      task.status = "done"
      task.finishedAt = Date.now()
      task.summary = subtask.result
      addLog(
        task,
        "success",
        `Quick shot finished in ${Math.round((task.finishedAt - (task.startedAt ?? task.finishedAt)) / 1000)}s`,
        session.id,
      )
    } catch (error) {
      subtask.finishedAt = subtask.finishedAt ?? Date.now()
      if (error instanceof CancelledError || this.cancelled.has(task.id)) {
        if (subtask.status === "running") {
          subtask.status = "cancelled"
          subtask.error = "Cancelled"
        }
      } else if (subtask.status === "running") {
        subtask.status = "failed"
        subtask.error = formatError(error)
      }
      throw error
    } finally {
      if (subtask.sessionID) {
        this.clearPermissionsForSession(subtask.sessionID)
        this.clearInquiriesForSession(subtask.sessionID)
      }
      this.touch()
    }
  }

  async telegramChatTurn(options: {
    sessionID?: string | null
    chatID: string | number
    text: string
    snapshot: string
  }): Promise<{ sessionID: string; text: string }> {
    const settings = this.store.settings
    const projectPath = await assertDirectory(this.record.path)

    const health = await this.runtime.health()
    this.store.update((state) => {
      state.connection = {
        ok: health.ok,
        url: health.url,
        version: health.version,
        source: health.source,
        error: health.error,
        checkedAt: Date.now(),
      }
    })
    if (!health.ok) throw new Error(health.error ?? "OpenCode service is not reachable")

    const profile = resolveSubagentAgent(settings, null, {})
    const prompt = telegramChatPrompt(options.text, options.snapshot, projectPath)

    const openSession = async (): Promise<string> => {
      const session = await this.runtime.createSession({
        title: `Telegram chat · ${options.chatID}`.slice(0, 120),
        directory: projectPath,
        model: withEffort(profile.model, profile.effort),
        agent: profile.agent,
        autoApprove: settings.autoApprove,
        readOnly: true,
      })
      return session.id
    }

    const attempt = async (sessionID: string): Promise<string> => {
      const run = await this.runtime.runPrompt({
        sessionID,
        text: prompt,
        maxToolCalls: 15,
        onPermissions: (requests) => this.handlePermissions(null, requests),
      })
      if (run.outcome !== "succeeded") throw new Error(run.error ?? run.outcome)
      return run.lastText || run.text
    }

    const passedID = options.sessionID || null
    if (!passedID) {
      const sessionID = await openSession()
      const text = await attempt(sessionID)
      return { sessionID, text }
    }
    try {
      const text = await attempt(passedID)
      return { sessionID: passedID, text }
    } catch {
      const sessionID = await openSession()
      const text = await attempt(sessionID)
      return { sessionID, text }
    }
  }

  private landingPolicyFor(task: Task): LandingPolicy {
    return task.landingPolicy ?? this.store.settings.landingPolicy
  }

  private async executeTask(task: Task, signal: AbortSignal): Promise<void> {
    const mode = resolveTaskMode(task)
    if (mode === "ask") {
      await this.executeQuickTask(task, signal)
      return
    }
    const settings = this.store.settings
    const plannerProfile = resolvePlannerAgent(settings, task.effort)
    const defaultSubagentProfile = resolveSubagentAgent(settings, null, task.effort)
    const verifierProfile = resolveVerifierAgent(settings, task.effort)
    const catalog = agentCatalog(settings)
    const projectPath = await assertDirectory(this.record.path)

    const resume =
      task.continueSessions === true && Boolean(task.plan) && task.subtasks.length > 0
    task.continueSessions = undefined
    task.status = resume || mode === "auto" ? "running" : "planning"
    task.startedAt = Date.now()
    task.finishedAt = null
    task.error = null
    task.summary = null
    if (resume) {
      for (const subtask of task.subtasks) {
        if (subtask.status === "done") continue
        subtask.status = "pending"
        subtask.startedAt = null
        subtask.finishedAt = null
      }
    } else {
      task.plan = null
      task.subtasks = []
      task.cost = 0
      task.tokens = zeroTokenUsage()
      task.harnessUsage = undefined
      task.reconUsage = undefined
    }
    task.verification = {
      status: "skipped",
      sessionID: null,
      summary: null,
      error: null,
      cost: 0,
      tokens: zeroTokenUsage(),
      startedAt: null,
      finishedAt: null,
    }
    task.worktree = null
    const worktreeMode = task.worktreeMode ?? "new"
    task.worktreeMode = undefined
    addLog(task, "info", `Job started in ${projectPath}`)
    addLog(task, "info", `Mode: ${mode === "auto" ? "Auto (direct implementation + verification)" : "Planned"}`)
    if (mode === "planned") {
      addLog(task, "info", `Planner: ${describeChoice(plannerProfile.model, plannerProfile.effort)}`)
    }
    addLog(
      task,
      "info",
      `Default Subagents: ${describeChoice(defaultSubagentProfile.model, defaultSubagentProfile.effort)}`,
    )
    addLog(task, "info", `Verifier: ${describeChoice(verifierProfile.model, verifierProfile.effort)}`)
    if (mode === "planned") {
      addLog(
        task,
        "info",
        settings.useSpecialtySubagents
          ? `Specialty subagents: on (${catalog.length - 1} profiles)`
          : "Specialty subagents: off",
      )
    }
    this.touch()

    const repo = await this.requireRepo()
    const worktree = await createWorktree(repo, task.id, worktreeMode)
    task.worktree = worktree
    const workspacePath = worktree.workspace
    addLog(task, "info", `Worktree ${worktree.branch} ready at ${worktree.workspace}`)
    if (worktree.warning) addLog(task, "warn", worktree.warning)
    if (resume) {
      const finished = task.subtasks.filter((subtask) => subtask.status === "done").length
      addLog(
        task,
        "info",
        `Resuming the previous plan in its previous sessions: ${finished} subtask(s) already done`,
      )
      if (worktreeMode === "new" && finished > 0) {
        addLog(
          task,
          "warn",
          "Retrying in a new worktree while continuing sessions: finished subtasks stay marked done, but their changes are not in the new worktree",
        )
      }
    }
    if (
      resume &&
      settings.verify &&
      mode === "planned" &&
      task.plan &&
      !task.subtasks.some((item) => item.id === PREVERIFY_SUBTASK_ID)
    ) {
      task.plan = withPreverifySubtask(task.plan)
      const canonical = task.plan.subtasks.find((item) => item.id === PREVERIFY_SUBTASK_ID)
      if (canonical) {
        task.subtasks.push({
          ...canonical,
          status: "pending",
          sessionID: null,
          result: null,
          error: null,
          cost: 0,
          tokens: zeroTokenUsage(),
          startedAt: null,
          finishedAt: null,
        })
        addLog(
          task,
          "info",
          `Pre-verification subagent ${PREVERIFY_SUBTASK_ID} appended for this resumed job`,
        )
      }
    }
    this.touch()
    this.throwIfCancelled(task)

    const files = await this.loadTaskFiles(task)
    this.touch()
    this.throwIfCancelled(task)

    const health = await this.runtime.health()
    this.store.update((state) => {
      state.connection = {
        ok: health.ok,
        url: health.url,
        version: health.version,
        source: health.source,
        error: health.error,
        checkedAt: Date.now(),
      }
    })
    if (!health.ok) throw new Error(health.error ?? "OpenCode service is not reachable")

    let project: ProjectContext
    if (mode === "auto") {
      project = {
        path: projectPath,
        brief:
          "Auto mode: inspect the repository directly in the job worktree. Do not rely on a cached project brief.",
        scannedAt: Date.now(),
        reconSessionID: null,
        scanning: false,
        error: null,
      }
      if (!resume) {
        const plan = autoPlan(task)
        task.plan = plan
        task.subtasks = plan.subtasks.map((item) => ({
          ...item,
          status: "pending",
          sessionID: null,
          result: null,
          error: null,
          cost: 0,
          tokens: zeroTokenUsage(),
          startedAt: null,
          finishedAt: null,
        }))
        task.status = "running"
        addLog(task, "info", "Auto mode ready with one direct implementation session")
        this.touch()
        this.throwIfCancelled(task)
      }
    } else {
      project = await this.ensureProject(task, projectPath, signal)
      this.throwIfCancelled(task)
    }

    if (!resume && mode === "planned") {
      const planSession = await this.runtime.createSession({
        title: `Harness · #${task.seq} ${task.title}`.slice(0, 120),
        directory: workspacePath,
        model: withEffort(plannerProfile.model, plannerProfile.effort),
        agent: plannerProfile.agent,
        autoApprove: settings.autoApprove,
        readOnly: plannerProfile.readOnly,
      })
      task.harnessSessionID = planSession.id
      ;(task.harnessUsage ??= zeroSessionUsage()).model = sessionModel(
        planSession,
        withEffort(plannerProfile.model, plannerProfile.effort),
      )
      addLog(task, "info", "Harness session opened", planSession.id)
      this.touch()

      const usage = this.liveUsage((cost, tokens) => {
        task.cost += cost
        addTokenUsage(task.tokens, tokens)
        const harness = (task.harnessUsage ??= zeroSessionUsage())
        harness.cost += cost
        addTokenUsage(harness.tokens, tokens)
      })
      const planRun = await this.runtime.runPrompt({
        sessionID: planSession.id,
        text: planPrompt(task, project, settings.maxSubtasks, workspacePath, catalog),
        files: files.length > 0 ? files : undefined,
        signal,
        maxToolCalls: TOOL_CALL_LIMITS.planner,
        onPermissions: (requests) => this.handlePermissions(task, requests),
        onUsage: usage.onUsage,
      })
      usage.finish(planRun)
      if (planRun.outcome !== "succeeded") {
        throw new Error(planRun.error ?? `Harness session ${planRun.outcome}`)
      }

      const parsedPlan = parsePlan(planRun.text || planRun.lastText, {
        maxSubtasks: settings.maxSubtasks,
        title: task.title,
        brief: task.brief,
        allowedAgents: catalog.map((entry) => entry.id),
        preVerify: settings.verify,
      })
      const plan = parsedPlan.subtasks.length > 0 ? parsedPlan : fallbackPlan({
        maxSubtasks: settings.maxSubtasks,
        title: task.title,
        brief: task.brief,
        preVerify: settings.verify,
      })
      task.plan = plan
      task.subtasks = plan.subtasks.map((item) => ({
        ...item,
        status: "pending",
        sessionID: null,
        result: null,
        error: null,
        cost: 0,
        tokens: zeroTokenUsage(),
        startedAt: null,
        finishedAt: null,
      }))
      task.status = "running"
      addLog(task, "success", `Plan ready with ${plan.subtasks.length} subtask(s)`)
      if (plan.subtasks.some((item) => item.id === PREVERIFY_SUBTASK_ID)) {
        addLog(
          task,
          "info",
          `Pre-verification subagent ${PREVERIFY_SUBTASK_ID} appended; it runs after the implementation subtasks and must pass before final verification`,
        )
      }
      this.touch()
      this.throwIfCancelled(task)
    }

    await this.dispatchSubtasks(task, project, workspacePath, signal, files)
    const runStopReason = this.runs.get(task.id)?.stopReason
    if (runStopReason) throw new Error(runStopReason)
    this.throwIfCancelled(task)

    const failed = task.subtasks.filter((subtask) => subtask.status === "failed").length
    if (settings.verify && failed === 0) {
      task.status = "reviewing"
      task.verification.status = "running"
      task.verification.startedAt = Date.now()
      this.touch()
      const verification = await this.runVerification(task, project, signal, workspacePath, files)
      task.verification.status = verification.passed ? "passed" : "failed"
      task.verification.summary = verification.summary
      task.verification.error = verification.issues.length
        ? verification.issues.join("\n")
        : null
      task.verification.finishedAt = Date.now()
      addLog(
        task,
        verification.passed ? "success" : "warn",
        verification.passed
          ? "Verification passed"
          : `Verification found ${verification.issues.length} issue(s)`,
      )
      this.touch()
    } else {
      task.verification.status = "skipped"
    }

    this.throwIfCancelled(task)

    if (failed > 0) {
      task.status = "failed"
      task.error = `${failed} subtask(s) failed`
      addLog(task, "error", task.error)
      await this.commitTaskWorktree(task, true)
      if (task.worktree) {
        addLog(
          task,
          "info",
          `Left ${task.worktree.branch} unmerged because the job failed`,
        )
      }
    } else if (task.worktree) {
      task.status = "reviewing"
      this.touch()
      await this.commitTaskWorktree(task)
      if (task.verification.status !== "failed" && this.landingPolicyFor(task) === "review") {
        task.status = "review"
        task.reviewState = "pending"
        task.error = null
        addLog(
          task,
          "success",
          `Ready for review: ${task.worktree.branch} is committed and left unmerged until approved`,
        )
      } else {
        await this.mergeTaskWorktree(task, { project, signal, files })
        if (task.verification.status === "failed") {
          task.status = "failed"
          task.reviewState = null
          task.error = "Verification failed; the branch is left unmerged for review."
        } else if (task.worktree.status === "failed") {
          task.status = "failed"
          task.reviewState = null
          task.error = `Handoff failed: ${task.worktree.error ?? `branch was not merged into ${task.worktree.baseBranch}`}; the branch is left unmerged for review.`
          addLog(task, "error", task.error)
        } else if (task.worktree.status !== "merged") {
          task.status = "review"
          task.reviewState = "pending"
          task.error = null
          addLog(
            task,
            "warn",
            `Ready for review: ${task.worktree.branch} is committed and left unmerged because ${task.worktree.error ?? "the merge did not finish"}`,
          )
        } else {
          task.status = "done"
          task.reviewState = "approved"
          task.mergedAt = Date.now()
        }
      }
    } else if (task.verification.status === "failed") {
      task.status = "failed"
      task.error = "Verification failed; the branch is left unmerged for review."
    } else {
      task.status = "done"
    }
    task.finishedAt = Date.now()
    task.summary =
      task.verification.summary ??
      summarize(
        task.subtasks
          .map((subtask) => subtask.result)
          .filter(Boolean)
          .join("\n\n") || `${task.subtasks.length} subtask(s) completed.`,
      )
    const outcomeLevel =
      task.status === "done" || task.status === "review" ? "success" : "error"
    addLog(
      task,
      outcomeLevel,
      `Job ${task.status} in ${Math.round((task.finishedAt - (task.startedAt ?? task.finishedAt)) / 1000)}s`,
    )
    this.touch()
  }

  private async failTask(task: Task, error: unknown): Promise<void> {
    const stopReason = this.runs.get(task.id)?.stopReason ?? null
    if (task.verification.status === "running") {
      task.verification.status = "failed"
      task.verification.error = "Verification did not finish"
      task.verification.finishedAt = Date.now()
    }
    if (
      task.worktree &&
      task.worktree.status !== "ready" &&
      task.worktree.status !== "merged"
    ) {
      try {
        await this.commitTaskWorktree(task, true)
      } catch (cleanupError) {
        addLog(
          task,
          "warn",
          `Cleanup after failure did not finish: ${formatError(cleanupError)}`,
        )
      }
    }
    if (stopReason) {
      task.status = "failed"
      task.finishedAt = Date.now()
      task.error = stopReason
    } else if (error instanceof CancelledError || this.cancelled.has(task.id)) {
      task.status = "cancelled"
      task.finishedAt = Date.now()
      task.error = null
      addLog(task, "warn", "Job cancelled")
    } else {
      task.status = "failed"
      task.finishedAt = Date.now()
      task.error = formatError(error)
      addLog(task, "error", `Job failed: ${formatError(error)}`)
    }
    this.touch()
  }

  private async ensureProject(
    task: Task,
    projectPath: string,
    signal: AbortSignal,
  ): Promise<ProjectContext> {
    let guard = 0
    while (this.record.project?.scanning && guard < 240) {
      if (signal.aborted) throw new CancelledError()
      await sleep(500)
      guard += 1
    }
    const existing = this.record.project
    if (existing && existing.path === projectPath && existing.brief) {
      addLog(task, "info", "Using cached project brief")
      this.touch()
      return existing
    }
    return this.scanProject(projectPath, false, signal, task)
  }

  private async scanProject(
    projectPath: string,
    force: boolean,
    signal?: AbortSignal,
    task?: Task,
  ): Promise<ProjectContext> {
    if (this.scanning) throw new Error("A project scan is already running")
    this.scanning = true
    const settings = this.store.settings
    const previous = this.record.project
    this.touch(() => {
      this.record.project = {
        path: projectPath,
        brief: force ? "" : previous?.path === projectPath ? previous.brief : "",
        scannedAt: previous?.path === projectPath ? previous.scannedAt : 0,
        reconSessionID: previous?.path === projectPath ? previous.reconSessionID : null,
        scanning: true,
        error: null,
      }
    })
    try {
      const plannerProfile = resolvePlannerAgent(settings, task?.effort)
      const session = await this.runtime.createSession({
        title: `Recon · ${projectPath.split(/[\\/]/).filter(Boolean).at(-1) ?? "project"}`,
        directory: projectPath,
        model: withEffort(plannerProfile.model, plannerProfile.effort),
        agent: plannerProfile.agent,
        autoApprove: settings.autoApprove,
        readOnly: plannerProfile.readOnly,
      })
      this.touch(() => {
        if (this.record.project) this.record.project.reconSessionID = session.id
      })
      if (task) {
        ;(task.reconUsage ??= zeroSessionUsage()).model = sessionModel(
          session,
          withEffort(plannerProfile.model, plannerProfile.effort),
        )
      }
      const usage = task
        ? this.liveUsage((cost, tokens) => {
            task.cost += cost
            addTokenUsage(task.tokens, tokens)
            const recon = (task.reconUsage ??= zeroSessionUsage())
            recon.cost += cost
            addTokenUsage(recon.tokens, tokens)
          })
        : null
      const run = await this.runtime.runPrompt({
        sessionID: session.id,
        text: reconPrompt(projectPath),
        signal,
        maxToolCalls: 35,
        onPermissions: (requests) => this.handlePermissions(task ?? null, requests),
        ...(usage ? { onUsage: usage.onUsage } : {}),
      })
      const parsed = parseReconBrief(run.text || run.lastText)
      const brief =
        parsed ??
        (run.text.trim()
          ? `Parse failed. Raw notes:\n${summarize(run.text, PROJECT_BRIEF_MAX_CHARS)}`
          : "No project brief was produced.")
      const project: ProjectContext = {
        path: projectPath,
        brief,
        scannedAt: Date.now(),
        reconSessionID: session.id,
        scanning: false,
        error: null,
      }
      this.touch(() => {
        this.record.project = project
      })
      if (task) {
        usage?.finish(run)
        addLog(
          task,
          "success",
          `Project scanned (${brief.length} chars)`,
          session.id,
        )
        this.touch()
      }
      return project
    } catch (error) {
      this.touch(() => {
        if (this.record.project) {
          this.record.project.scanning = false
          this.record.project.error = formatError(error)
        }
      })
      throw error
    } finally {
      this.scanning = false
    }
  }

  private async parsePreverifyWithCorrectiveRetry(
    task: Task,
    sessionID: string,
    text: string,
    signal: AbortSignal,
    applyUsage: (cost: number, tokens: TokenUsage) => void,
  ): Promise<{ gate: PreverifyResult; text: string; retried: boolean }> {
    const firstGate = parsePreverify(text)
    if (firstGate.passed || firstGate.structured) {
      return { gate: firstGate, text, retried: false }
    }
    if (signal.aborted || this.cancelled.has(task.id)) {
      return { gate: firstGate, text, retried: false }
    }
    addLog(
      task,
      "warn",
      "Pre-verification reply was unstructured; sent one corrective prompt",
      sessionID,
    )
    this.touch()
    const usage = this.liveUsage(applyUsage)
    try {
      const retryRun = await this.runtime.runPrompt({
        sessionID,
        text: preverifyCorrectivePrompt(),
        signal,
        maxToolCalls: 2,
        onPermissions: (requests) => this.handlePermissions(task, requests),
        onInquiries: (forms) => this.handleInquiries(task, sessionID, forms),
        onUsage: usage.onUsage,
      })
      usage.finish(retryRun)
      const retryText = retryRun.text || retryRun.lastText
      if (retryRun.outcome !== "succeeded") {
        const message = retryRun.error ?? `Session outcome: ${retryRun.outcome}`
        addLog(task, "error", `Pre-verification corrective retry failed: ${message}`, sessionID)
        return {
          gate: {
            passed: false,
            summary: summarize(message, VERIFY_SUMMARY_MAX_CHARS),
            issues: [...firstGate.issues, message],
            tests: "",
            structured: false,
          },
          text: retryText,
          retried: true,
        }
      }
      const gate = parsePreverify(retryText)
      addLog(
        task,
        gate.passed ? "success" : "error",
        gate.passed
          ? "Pre-verification corrective retry passed"
          : `Pre-verification corrective retry failed: ${summarize(gate.issues.join("\n") || gate.summary, 300)}`,
        sessionID,
      )
      return { gate, text: retryText, retried: true }
    } catch (error) {
      if (error instanceof CancelledError || this.cancelled.has(task.id)) throw error
      const message = formatError(error)
      addLog(task, "error", `Pre-verification corrective retry failed: ${message}`, sessionID)
      return {
        gate: {
          passed: false,
          summary: summarize(message, VERIFY_SUMMARY_MAX_CHARS),
          issues: [...firstGate.issues, message],
          tests: "",
          structured: false,
        },
        text,
        retried: true,
      }
    }
  }

  private async runPreverifyGate(
    task: Task,
    followed: Subtask,
    followUp: FollowUp,
    project: ProjectContext,
    signal: AbortSignal,
    workspacePath: string,
    files: PromptFileArg[],
    followUpText?: string,
  ): Promise<void> {
    if (!task.plan) return
    task.plan = withPreverifySubtask(task.plan)
    let found = task.subtasks.find((item) => item.id === PREVERIFY_SUBTASK_ID)
    if (!found) {
      const canonical = task.plan.subtasks.find((item) => item.id === PREVERIFY_SUBTASK_ID)
      if (!canonical) return
      found = {
        ...canonical,
        status: "pending",
        sessionID: null,
        result: null,
        error: null,
        cost: 0,
        tokens: zeroTokenUsage(),
        startedAt: null,
        finishedAt: null,
      }
      task.subtasks.push(found)
    }
    const preverify = found
    if (followed.id === PREVERIFY_SUBTASK_ID) {
      const { gate } = await this.parsePreverifyWithCorrectiveRetry(
        task,
        followUp.sessionID,
        followUpText ?? followUp.result ?? "",
        signal,
        (cost, tokens) => {
          preverify.cost += cost
          addTokenUsage(preverify.tokens, tokens)
          followUp.cost += cost
          addTokenUsage(followUp.tokens, tokens)
          task.cost += cost
          addTokenUsage(task.tokens, tokens)
        },
      )
      if (gate.passed) {
        preverify.status = "done"
        preverify.error = null
        addLog(task, "info", `Pre-verification tests: ${gate.tests}`, followUp.sessionID)
      } else {
        preverify.status = "failed"
        preverify.error =
          gate.issues.join("\n") || gate.summary || "Pre-verification did not pass."
        addLog(
          task,
          "error",
          `Pre-verification failed after the follow-up; the final verifier will be skipped and the branch left unmerged: ${summarize(preverify.error, 300)}`,
          followUp.sessionID,
        )
      }
      this.touch()
      return
    }
    const settings = this.store.settings
    const profile = resolvePreverifyAgent(settings, preverify.agentId ?? "qa", task.effort)
    const previousError =
      preverify.status === "failed" ? preverify.error ?? undefined : undefined
    preverify.status = "running"
    preverify.startedAt = Date.now()
    preverify.finishedAt = null
    this.touch()
    let sessionID = preverify.sessionID
    try {
      if (!sessionID) {
        const session = await this.runtime.createSession({
          title: `#${task.seq}·${preverify.id} ${preverify.title}`.slice(0, 120),
          directory: workspacePath,
          model: withEffort(profile.model, profile.effort),
          agent: profile.agent,
          autoApprove: settings.autoApprove,
          allowQuestions: settings.allowQuestions,
          readOnly: profile.readOnly,
        })
        sessionID = session.id
        preverify.sessionID = session.id
        preverify.model = sessionModel(session, withEffort(profile.model, profile.effort))
        addLog(task, "info", `Subagent ${preverify.id} session opened`, session.id)
        this.touch()
      }
      const activeSessionID = sessionID
      const applyUsage = (cost: number, tokens: TokenUsage) => {
        preverify.cost += cost
        addTokenUsage(preverify.tokens, tokens)
        task.cost += cost
        addTokenUsage(task.tokens, tokens)
      }
      const usage = this.liveUsage(applyUsage)
      const scope = await this.verificationScopeFor(task, workspacePath)
      const run = await this.runtime.runPrompt({
        sessionID: activeSessionID,
        text: preverifyPrompt(
          task,
          project,
          task.plan,
          task.subtasks.filter((item) => item.id !== preverify.id),
          settings.allowQuestions,
          workspacePath,
          previousError,
          scope,
        ),
        files: files.length > 0 ? files : undefined,
        signal,
        maxToolCalls: TOOL_CALL_LIMITS.preverify,
        onPermissions: (requests) => this.handlePermissions(task, requests),
        onInquiries: (forms) => this.handleInquiries(task, activeSessionID, forms),
        onUsage: usage.onUsage,
      })
      usage.finish(run)
      preverify.result = summarize(run.lastText || run.text || "No report was produced.", RESULT_MAX_CHARS)
      if (run.outcome !== "succeeded") {
        preverify.status = "failed"
        preverify.error = run.error ?? `Session outcome: ${run.outcome}`
        addLog(
          task,
          "error",
          `Pre-verification failed after the follow-up: ${preverify.error}`,
          activeSessionID,
        )
      } else {
        const { gate, text: gateText, retried } = await this.parsePreverifyWithCorrectiveRetry(
          task,
          activeSessionID,
          run.text || run.lastText,
          signal,
          applyUsage,
        )
        if (retried) {
          preverify.result = summarize(
            gateText || run.lastText || run.text || "No report was produced.",
            RESULT_MAX_CHARS,
          )
        }
        if (gate.passed) {
          preverify.status = "done"
          preverify.error = null
          addLog(task, "success", "Pre-verification passed after the follow-up", activeSessionID)
          addLog(task, "info", `Pre-verification tests: ${gate.tests}`, activeSessionID)
        } else {
          preverify.status = "failed"
          preverify.error =
            gate.issues.join("\n") || gate.summary || "Pre-verification did not pass."
          addLog(
            task,
            "error",
            `Pre-verification failed after the follow-up; the final verifier will be skipped and the branch left unmerged: ${summarize(preverify.error, 300)}`,
            activeSessionID,
          )
        }
      }
    } catch (error) {
      if (error instanceof CancelledError || this.cancelled.has(task.id)) throw error
      preverify.status = "failed"
      preverify.error = formatError(error)
      addLog(
        task,
        "error",
        `Pre-verification failed after the follow-up: ${preverify.error}`,
        sessionID ?? undefined,
      )
    } finally {
      preverify.finishedAt = Date.now()
      if (sessionID) {
        this.clearPermissionsForSession(sessionID)
        this.clearInquiriesForSession(sessionID)
      }
      this.touch()
    }
  }

  private async verificationScopeFor(
    task: Task,
    workspacePath: string,
  ): Promise<VerificationScope | undefined> {
    try {
      const worktree = task.worktree
      if (!worktree) return undefined
      const diff = await taskDiffSummary(worktree, task.id)
      const changedFiles = diff.files.map((file) => file.path)
      if (changedFiles.length === 0) return undefined
      let scripts: Record<string, string> = {}
      try {
        const raw = JSON.parse(
          await readFile(join(workspacePath, "package.json"), "utf8"),
        ) as { scripts?: unknown }
        if (raw.scripts && typeof raw.scripts === "object" && !Array.isArray(raw.scripts)) {
          scripts = Object.fromEntries(
            Object.entries(raw.scripts as Record<string, unknown>).filter(
              (entry): entry is [string, string] => typeof entry[1] === "string",
            ),
          )
        }
      } catch {}
      const existing = new Set<string>()
      for (const testFile of parseTestScriptFiles(scripts.test ?? "")) {
        if (existsSync(join(workspacePath, testFile))) existing.add(testFile)
      }
      for (const file of changedFiles) {
        for (const candidate of colocatedTestCandidates(file)) {
          if (existsSync(join(workspacePath, candidate))) existing.add(candidate)
        }
      }
      return buildVerificationScope({
        changedFiles,
        scripts,
        existingTests: [...existing],
        brief: jobText(task),
      })
    } catch {
      return undefined
    }
  }

  private async runVerification(
    task: Task,
    project: ProjectContext,
    signal: AbortSignal,
    workspacePath: string,
    files: PromptFileArg[] = [],
  ): Promise<VerificationResult> {
    const settings = this.store.settings
    if (!task.plan || task.subtasks.length === 0) {
      task.verification.status = "skipped"
      return { passed: true, summary: "Nothing to verify.", issues: [] }
    }
    const verifierProfile = resolveVerifierAgent(settings, task.effort)
    const session: SessionInfo = await this.runtime.createSession({
      title: `Verify · #${task.seq} ${task.title}`.slice(0, 120),
      directory: workspacePath,
      model: withEffort(verifierProfile.model, verifierProfile.effort),
      agent: verifierProfile.agent,
      autoApprove: settings.autoApprove,
      allowQuestions: settings.allowQuestions,
    })
    task.verification.sessionID = session.id
    task.verification.model = sessionModel(
      session,
      withEffort(verifierProfile.model, verifierProfile.effort),
    )
    addLog(task, "info", "Verifier session opened", session.id)
    this.touch()

    const usage = this.liveUsage((cost, tokens) => {
      task.verification.cost += cost
      addTokenUsage(task.verification.tokens, tokens)
      task.cost += cost
      addTokenUsage(task.tokens, tokens)
    })
    const scope = await this.verificationScopeFor(task, workspacePath)
    const run = await this.runtime.runPrompt({
      sessionID: session.id,
      text: verifyPrompt(
        task,
        project,
        task.plan,
        task.subtasks,
        settings.allowQuestions,
        workspacePath,
        scope,
      ),
      files: files.length > 0 ? files : undefined,
      signal,
      maxToolCalls: TOOL_CALL_LIMITS.verifier,
      onPermissions: (requests) => this.handlePermissions(task, requests),
      onInquiries: (forms) => this.handleInquiries(task, session.id, forms),
      onUsage: usage.onUsage,
    })
    usage.finish(run)
    if (run.outcome !== "succeeded") {
      return {
        passed: false,
        summary: "The verifier did not finish successfully.",
        issues: [run.error ?? `Verifier outcome: ${run.outcome}`],
      }
    }
    return parseVerification(run.text || run.lastText)
  }

  private async dispatchSubtasks(
    task: Task,
    project: ProjectContext,
    workspacePath: string,
    signal: AbortSignal,
    files: PromptFileArg[],
  ): Promise<void> {
    let active = 0
    const running = new Set<Promise<void>>()

    const isReady = (candidate: Subtask): boolean => {
      if (candidate.status !== "pending") return false
      if (
        !candidate.dependsOn.every(
          (dep) => task.subtasks.find((item) => item.id === dep)?.status === "done",
        )
      ) {
        return false
      }
      const candidateProfile = resolveSubagentAgent(
        this.store.settings,
        candidate.agentId,
        task.effort,
      )
      return !task.subtasks
        .filter((item) => item.status === "running")
        .some((item) =>
          subtaskAgentsCollide(
            { files: candidate.files, readOnly: candidateProfile.readOnly },
            {
              files: item.files,
              readOnly: resolveSubagentAgent(this.store.settings, item.agentId, task.effort)
                .readOnly,
            },
          ),
        )
    }

    for (;;) {
      if (signal.aborted || this.cancelled.has(task.id)) break
      this.markBlocked(task)
      const cap = Math.max(1, this.store.settings.maxParallel)
      while (active < cap) {
        const next = task.subtasks.find((subtask) => isReady(subtask))
        if (!next) break
        active += 1
        const promise = this.runSubtask(task, project, next, workspacePath, signal, files).finally(() => {
          active -= 1
          running.delete(promise)
        })
        running.add(promise)
      }

      const pending = task.subtasks.some(
        (subtask) => subtask.status === "pending" || subtask.status === "running",
      )
      if (!pending && active === 0) break
      if (active === 0) {
        const ready = task.subtasks.some((subtask) => isReady(subtask))
        if (!ready) {
          for (const subtask of task.subtasks) {
            if (subtask.status === "pending") {
              subtask.status = "blocked"
              subtask.error = "A dependency did not complete"
              subtask.finishedAt = Date.now()
            }
          }
          addLog(task, "warn", "Remaining subtasks blocked by failed dependencies")
          this.touch()
          break
        }
      }
      await Promise.race([...running, sleep(500)])
    }

    await Promise.allSettled([...running])
  }

  private markBlocked(task: Task): void {
    let changed = false
    for (const subtask of task.subtasks) {
      if (subtask.status !== "pending") continue
      const failedDependency = subtask.dependsOn.some((dep) => {
        const item = task.subtasks.find((entry) => entry.id === dep)
        return item && ["failed", "blocked", "cancelled"].includes(item.status)
      })
      if (failedDependency) {
        subtask.status = "blocked"
        subtask.error = "A dependency did not complete"
        subtask.finishedAt = Date.now()
        changed = true
      }
    }
    if (changed) {
      addLog(task, "warn", "Some subtasks were blocked by failed dependencies")
      this.touch()
    }
  }

  private async runSubtask(
    task: Task,
    project: ProjectContext,
    subtask: Subtask,
    workspacePath: string,
    signal: AbortSignal,
    files: PromptFileArg[],
  ): Promise<void> {
    if (signal.aborted || this.cancelled.has(task.id)) {
      subtask.status = "cancelled"
      subtask.error = "Cancelled"
      subtask.finishedAt = Date.now()
      this.touch()
      return
    }
    const settings = this.store.settings
    const profile =
      subtask.id === PREVERIFY_SUBTASK_ID
        ? resolvePreverifyAgent(settings, subtask.agentId, task.effort)
        : resolveSubagentAgent(settings, subtask.agentId, task.effort)
    subtask.status = "running"
    subtask.startedAt = Date.now()
    addLog(task, "info", `Subagent ${subtask.id} started: ${subtask.title} (agent ${profile.label})`)
    this.touch()

    try {
      const resumedSessionID = subtask.sessionID
      const session = resumedSessionID
        ? { id: resumedSessionID }
        : await this.runtime.createSession({
            title: `#${task.seq}·${subtask.id} ${subtask.title}`.slice(0, 120),
            directory: workspacePath,
            model: withEffort(profile.model, profile.effort),
            agent: profile.agent,
            autoApprove: settings.autoApprove,
            allowQuestions: settings.allowQuestions,
            readOnly: profile.readOnly,
          })
      subtask.sessionID = session.id
      if (!resumedSessionID) {
        subtask.model = sessionModel(session, withEffort(profile.model, profile.effort))
      }
      addLog(
        task,
        "info",
        resumedSessionID
          ? `Subagent ${subtask.id} session resumed`
          : `Subagent ${subtask.id} session opened`,
        session.id,
      )
      this.touch()

      const upstream = subtask.dependsOn
        .map((dep) => task.subtasks.find((item) => item.id === dep))
        .filter((item): item is Subtask => Boolean(item))
      const isPreverify = subtask.id === PREVERIFY_SUBTASK_ID
      const implementationSubtasks = task.subtasks.filter((item) => item.id !== subtask.id)
      const scope = isPreverify
        ? await this.verificationScopeFor(task, workspacePath)
        : undefined
      const text = isPreverify
        ? preverifyPrompt(
            task,
            project,
            task.plan!,
            implementationSubtasks,
            settings.allowQuestions,
            workspacePath,
            resumedSessionID ? subtask.error ?? undefined : undefined,
            scope,
          )
        : resumedSessionID
          ? retrySubtaskPrompt(task, subtask, settings.allowQuestions, profile)
          : subtaskPrompt(
              task,
              project,
              task.plan!,
              subtask,
              upstream,
              settings.allowQuestions,
              workspacePath,
              profile,
            )
      if (resumedSessionID) subtask.error = null
      const applyUsage = (cost: number, tokens: TokenUsage) => {
        subtask.cost += cost
        addTokenUsage(subtask.tokens, tokens)
        task.cost += cost
        addTokenUsage(task.tokens, tokens)
      }
      const usage = this.liveUsage(applyUsage)
      const run = await this.runtime.runPrompt({
        sessionID: session.id,
        text,
        files: !resumedSessionID && files.length > 0 ? files : undefined,
        signal,
        maxToolCalls: isPreverify
          ? TOOL_CALL_LIMITS.preverify
          : TOOL_CALL_LIMITS.subtask,
        onPermissions: (requests) => this.handlePermissions(task, requests),
        onInquiries: (forms) => this.handleInquiries(task, session.id, forms),
        onUsage: usage.onUsage,
      })
      subtask.result = summarize(run.lastText || run.text || "No report was produced.", RESULT_MAX_CHARS)
      usage.finish(run)

      if (run.outcome === "succeeded" && isPreverify) {
        const { gate, text: gateText, retried } = await this.parsePreverifyWithCorrectiveRetry(
          task,
          session.id,
          run.text || run.lastText,
          signal,
          applyUsage,
        )
        if (retried) {
          subtask.result = summarize(
            gateText || run.lastText || run.text || "No report was produced.",
            RESULT_MAX_CHARS,
          )
        }
        if (gate.passed) {
          subtask.status = "done"
          subtask.error = null
          addLog(task, "success", `Subagent ${subtask.id} finished`, session.id)
          addLog(task, "info", `Pre-verification tests: ${gate.tests}`, session.id)
        } else {
          subtask.status = "failed"
          subtask.error =
            gate.issues.join("\n") || gate.summary || "Pre-verification did not pass."
          addLog(
            task,
            "error",
            `Pre-verification failed; the final verifier will be skipped and the branch left unmerged: ${summarize(subtask.error, 300)}`,
            session.id,
          )
        }
      } else if (run.outcome === "succeeded") {
        subtask.status = "done"
        subtask.error = null
        addLog(task, "success", `Subagent ${subtask.id} finished`, session.id)
      } else {
        subtask.status = "failed"
        subtask.error = run.error ?? `Session outcome: ${run.outcome}`
        addLog(task, "error", `Subagent ${subtask.id} failed: ${subtask.error}`, session.id)
      }
    } catch (error) {
      if (error instanceof CancelledError || this.cancelled.has(task.id)) {
        subtask.status = "cancelled"
        subtask.error = "Cancelled"
        addLog(task, "warn", `Subagent ${subtask.id} cancelled`)
      } else {
        subtask.status = "failed"
        subtask.error = formatError(error)
        addLog(task, "error", `Subagent ${subtask.id} failed: ${subtask.error}`)
      }
    } finally {
      subtask.finishedAt = Date.now()
      if (subtask.sessionID) {
        this.clearPermissionsForSession(subtask.sessionID)
        this.clearInquiriesForSession(subtask.sessionID)
      }
      this.touch()
    }
  }

  private liveUsage(
    apply: (cost: number, tokens: TokenUsage) => void,
  ): { onUsage: (usage: SessionUsage) => void; finish: (run: RunResult) => void } {
    let last = zeroSessionUsage()
    const record = (usage: SessionUsage) => {
      apply(Math.max(0, usage.cost - last.cost), diffTokenUsage(usage.tokens, last.tokens))
      last = usage
    }
    return {
      onUsage: (usage) => {
        record(usage)
        this.touch()
      },
      finish: (run) => record({ cost: run.cost, tokens: run.tokens }),
    }
  }

  private async loadTaskFiles(task: Task): Promise<PromptFileArg[]> {
    if (!task.attachments || task.attachments.length === 0) return []
    const { files, missing } = await readPromptFiles(task.id, task.attachments)
    for (const name of missing) {
      addLog(task, "warn", `Attachment ${name} could not be read and was skipped`)
    }
    if (files.length > 0) {
      addLog(
        task,
        "info",
        `Attached ${files.length} file(s) to agent prompts: ${files.map((file) => file.name).join(", ")}`,
      )
    }
    return files
  }

  private async taskWorkspace(task: Task): Promise<string> {
    const worktree = task.worktree
    if (!worktree) {
      throw new Error("This job has no worktree")
    }
    if (worktree.status === "expired") {
      throw new Error(
        "This job worktree expired and was removed. Start a fresh worktree for this follow-up.",
      )
    }
    await ensureWorktree(worktree)
    worktree.status = "active"
    worktree.error = null
    this.touch()
    return worktree.workspace
  }

  private async commitTaskWorktree(
    task: Task,
    bestEffort = false,
  ): Promise<boolean> {
    const worktree = task.worktree
    if (!worktree) return false
    worktree.error = null
    this.touch()
    try {
      const committed = await commitWorktree(
        worktree,
        `Relay #${task.seq}: ${task.title}`.slice(0, 120),
      )
      try {
        worktree.headCommit = await worktreeHeadCommit(worktree)
        const summary = await taskDiffSummary(worktree, task.id)
        if (!worktree.headCommit && summary.headCommit) {
          worktree.headCommit = summary.headCommit
        }
        worktree.diffFiles = summary.fileCount
        worktree.diffAdditions = summary.additions
        worktree.diffDeletions = summary.deletions
      } catch (error) {
        addLog(
          task,
          "warn",
          `Could not capture diff info for ${worktree.branch}: ${formatError(error)}`,
        )
      }
      worktree.status = "ready"
      worktree.error = null
      addLog(
        task,
        "success",
        committed
          ? `Final gate: committed ${worktree.branch} at ${worktree.workspace}`
          : `Final gate: ${worktree.branch} already committed at ${worktree.workspace}`,
      )
      return true
    } catch (error) {
      worktree.status = "failed"
      worktree.error = formatError(error)
      addLog(task, "error", `Final gate failed: could not commit ${worktree.branch}: ${worktree.error}`)
      if (!bestEffort) throw error
      return false
    } finally {
      this.touch()
    }
  }

  private async resolveBaseConflict(
    task: Task,
    conflict: BaseMergeConflict,
    verifyContext?: {
      project: ProjectContext
      signal: AbortSignal
      files: PromptFileArg[]
    },
  ): Promise<boolean> {
    const settings = this.store.settings
    const worktree = conflict.worktree
    const workspacePath = worktree.workspace
    const source =
      [...task.subtasks]
        .reverse()
        .find((subtask) => subtask.id !== PREVERIFY_SUBTASK_ID && subtask.sessionID) ??
      [...task.subtasks].reverse().find((subtask) => subtask.sessionID)
    let sessionID = source?.sessionID ?? null
    if (!sessionID) {
      const profile = resolveSubagentAgent(settings, null, task.effort)
      const session = await this.runtime.createSession({
        title: `Conflicts · #${task.seq} ${task.title}`.slice(0, 120),
        directory: workspacePath,
        model: withEffort(profile.model, profile.effort),
        agent: profile.agent,
        autoApprove: settings.autoApprove,
        allowQuestions: settings.allowQuestions,
        readOnly: false,
      })
      sessionID = session.id
      addLog(task, "info", "Conflict resolution session opened", session.id)
    } else {
      addLog(
        task,
        "info",
        `Resuming a session to resolve merge conflicts in ${conflict.conflictFiles.join(", ")}`,
        sessionID,
      )
    }
    addLog(
      task,
      "warn",
      `Merge conflicts in ${conflict.conflictFiles.join(", ")}; asking the agent to resolve them`,
      sessionID,
    )
    this.touch()
    const usage = this.liveUsage((cost, tokens) => {
      task.cost += cost
      addTokenUsage(task.tokens, tokens)
    })
    try {
      const run = await this.runtime.runPrompt({
        sessionID,
        text: conflictResolutionPrompt(
          task,
          task.plan ?? null,
          conflict.baseBranch,
          conflict.conflictFiles,
          conflict.baseAheadBy,
          settings.allowQuestions,
        ),
        signal: verifyContext?.signal,
        maxToolCalls: TOOL_CALL_LIMITS.conflict,
        onPermissions: (requests) => this.handlePermissions(task, requests),
        onInquiries: (forms) => this.handleInquiries(task, sessionID!, forms),
        onUsage: usage.onUsage,
      })
      usage.finish(run)
      if (run.outcome !== "succeeded") {
        addLog(
          task,
          "error",
          `Conflict resolution failed: ${run.error ?? `Session outcome: ${run.outcome}`}`,
          sessionID,
        )
        return false
      }
      const unresolved: string[] = []
      for (const file of conflict.conflictFiles) {
        try {
          const content = await readFile(join(workspacePath, file), "utf8")
          if (/^(?:<{7}|={7}|>{7})(?:\s|$)/m.test(content)) unresolved.push(file)
        } catch {
          unresolved.push(file)
        }
      }
      if (unresolved.length > 0) {
        addLog(
          task,
          "error",
          `Conflict resolution left unresolved markers in: ${unresolved.join(", ")}`,
          sessionID,
        )
        return false
      }
      if (settings.verify && task.plan) {
        const project: ProjectContext = verifyContext?.project ??
          this.record.project ?? {
            path: worktree.repoRoot,
            brief: "",
            scannedAt: Date.now(),
            reconSessionID: null,
            scanning: false,
            error: null,
          }
        task.verification.status = "running"
        task.verification.startedAt = Date.now()
        task.verification.finishedAt = null
        this.touch()
        const verification = await this.runVerification(
          task,
          project,
          verifyContext?.signal ?? new AbortController().signal,
          workspacePath,
          verifyContext?.files ?? [],
        )
        task.verification.status = verification.passed ? "passed" : "failed"
        task.verification.summary = verification.summary
        task.verification.error = verification.issues.length
          ? verification.issues.join("\n")
          : null
        task.verification.finishedAt = Date.now()
        addLog(
          task,
          verification.passed ? "success" : "error",
          verification.passed
            ? "Verification passed after merge conflict resolution"
            : `Verification found ${verification.issues.length} issue(s) after merge conflict resolution`,
        )
        this.touch()
        if (!verification.passed) return false
      }
      addLog(
        task,
        "success",
        `Resolved merge conflicts in ${conflict.conflictFiles.join(", ")}`,
        sessionID,
      )
      return true
    } catch (error) {
      if (error instanceof CancelledError || this.cancelled.has(task.id)) throw error
      addLog(task, "error", `Conflict resolution failed: ${formatError(error)}`, sessionID)
      return false
    }
  }

  private async mergeTaskWorktree(
    task: Task,
    verifyContext?: {
      project: ProjectContext
      signal: AbortSignal
      files: PromptFileArg[]
    },
  ): Promise<void> {
    const worktree = task.worktree
    if (!worktree) return
    this.throwIfCancelled(task)
    if (task.verification.status === "failed") {
      worktree.status = "ready"
      worktree.error = "Verification failed; left unmerged for review"
      addLog(
        task,
        "warn",
        `Left ${worktree.branch} unmerged because verification failed`,
      )
      this.touch()
      return
    }
    let merged = false
    try {
      const result = await mergeWorktree(
        worktree,
        `Merge Relay #${task.seq}: ${task.title}`.slice(0, 120),
        {
          resolveBaseConflict: (conflict) =>
            this.resolveBaseConflict(task, conflict, verifyContext),
        },
      )
      if (!result.merged) {
        const files = result.conflictFiles.join(", ") || "unknown files"
        worktree.status = "ready"
        worktree.error = `Merge conflicts in ${files}`
        addLog(
          task,
          "warn",
          `Could not merge ${worktree.branch} into ${worktree.baseBranch}: conflicts in ${files}.${result.baseAheadBy > 0 ? ` ${worktree.baseBranch} was ${result.baseAheadBy} commit(s) ahead of ${worktree.branch}.` : ""} The branch is left for review.${result.resolutionError ? ` Automatic conflict resolution did not finish: ${result.resolutionError}` : ""}`,
        )
        if (result.localChangeError) {
          addLog(
            task,
            "error",
            `Could not restore local changes after the failed merge: ${result.localChangeError}`,
          )
        }
        return
      }
      if (!(await isMerged(worktree))) {
        throw new Error(
          `Task branch ${worktree.branch} is not merged into ${worktree.baseBranch}`,
        )
      }
      merged = true
      worktree.status = "merged"
      worktree.error = null
      worktree.mergedCommit = await currentHeadCommit(worktree.repoRoot)
      if (result.baseAheadBy > 0) {
        worktree.baseCommit = result.baseCommit
        addLog(
          task,
          "info",
          `Integrated ${worktree.baseBranch} into ${worktree.branch}: ${worktree.baseBranch} was ${result.baseAheadBy} commit(s) ahead of ${worktree.branch}`,
        )
      }
      addLog(
        task,
        "success",
        `Merged ${worktree.branch} into ${worktree.baseBranch}`,
      )
      if (result.localChangeConflicts.length > 0) {
        addLog(
          task,
          "warn",
          `Local changes conflict with the merge in ${result.localChangeConflicts.join(", ")}. Resolve them in the ${worktree.baseBranch} checkout; the autostash is kept in git stash.`,
        )
      } else if (result.localChangeError) {
        addLog(
          task,
          "error",
          `Merged, but local changes could not be restored automatically: ${result.localChangeError}. Check git stash.`,
        )
      } else if (result.stashedLocalChanges) {
        addLog(
          task,
          "info",
          `Set aside and restored uncommitted changes in the ${worktree.baseBranch} checkout during the merge`,
        )
      }
    } catch (error) {
      await abortMerge(worktree.repoRoot)
      worktree.status = "failed"
      worktree.error = formatError(error)
      addLog(
        task,
        "warn",
        `Could not merge ${worktree.branch} into ${worktree.baseBranch}: ${worktree.error}. The branch is left for review.`,
      )
    } finally {
      this.touch()
    }
    if (!merged) return
    const gap = await baseBranchGap(worktree)
    if (gap && gap.ahead > 0) {
      addLog(
        task,
        "info",
        `${worktree.baseBranch} is ${gap.ahead} commit(s) ahead of ${gap.upstream}; Relay does not push automatically.`,
      )
    }
    try {
      const headCommit = await worktreeHeadCommit(worktree)
      if (headCommit) {
        worktree.headCommit = headCommit
      } else {
        addLog(
          task,
          "warn",
          `Could not refresh head commit for ${worktree.branch} before cleanup`,
        )
      }
    } catch (error) {
      addLog(
        task,
        "warn",
        `Could not refresh head commit for ${worktree.branch}: ${formatError(error)}`,
      )
    }
    try {
      await cleanupMergedWorktree(worktree)
      addLog(
        task,
        "info",
        `Removed worktree ${worktree.path} and branch ${worktree.branch} after merge`,
      )
    } catch (error) {
      addLog(
        task,
        "warn",
        `Merged, but could not clean up ${worktree.path}: ${formatError(error)}`,
      )
    }
    this.touch()
  }

  async approveTask(taskID: string): Promise<void> {
    const task = this.findTask(taskID)
    if (!task) throw new Error("Job not found")
    if (task.status !== "review") throw new Error("This job is not waiting for review")
    if (this.runs.has(task.id)) throw new Error("This job is still running")
    if (!task.worktree) throw new Error("This job has no worktree to merge")
    if (task.verification.status === "failed") {
      throw new Error("Verification failed; retry or follow up before merging")
    }
    const worktree = task.worktree
    await ensureWorktree(worktree)
    const project: ProjectContext = this.record.project ?? {
      path: worktree.repoRoot,
      brief: "",
      scannedAt: Date.now(),
      reconSessionID: null,
      scanning: false,
      error: null,
    }
    await this.mergeTaskWorktree(task, {
      project,
      signal: new AbortController().signal,
      files: [],
    })
    if (task.worktree?.status === "merged") {
      task.status = "done"
      task.reviewState = "approved"
      task.error = null
      task.mergedAt = Date.now()
      task.finishedAt = Date.now()
      addLog(task, "success", `Approved and merged ${task.worktree.branch} into ${task.worktree.baseBranch}`)
      this.touch()
      return
    }
    const reason = task.worktree?.error ?? "Merge did not finish"
    if ((task.verification.status as string) === "failed") {
      task.status = "failed"
      task.reviewState = null
      task.error = `Verification failed; the branch is left unmerged for review.`
      task.finishedAt = Date.now()
      addLog(task, "error", task.error)
      this.touch()
      throw new Error(reason)
    }
    if (task.worktree?.status === "failed") {
      task.status = "failed"
      task.reviewState = null
      task.error = `Handoff failed: ${reason}; the branch is left unmerged for review.`
      task.finishedAt = Date.now()
      addLog(task, "error", task.error)
      this.touch()
      throw new Error(reason)
    }
    task.status = "review"
    task.reviewState = "pending"
    task.error = null
    addLog(task, "warn", `Merge did not finish: ${reason}; the job stays in review for another attempt.`)
    this.touch()
    throw new Error(reason)
  }

  async rejectTask(taskID: string, removeWorktree = false): Promise<void> {
    const task = this.findTask(taskID)
    if (!task) throw new Error("Job not found")
    if (task.status !== "review") throw new Error("This job is not waiting for review")
    if (this.runs.has(task.id)) throw new Error("This job is still running")
    if (removeWorktree && task.worktree) {
      await deleteWorktree(task.worktree)
      task.worktree.status = "expired"
      task.worktree.error = "Rejected and removed during review"
    } else if (task.worktree) {
      task.worktree.error = "Rejected during review; branch kept for inspection"
    }
    task.status = "cancelled"
    task.reviewState = "rejected"
    task.error = removeWorktree
      ? "Rejected during review; the worktree and branch were removed."
      : "Rejected during review; the branch was kept for inspection."
    task.finishedAt = Date.now()
    addLog(task, "warn", task.error)
    this.touch()
  }

  async revertTask(taskID: string): Promise<void> {
    const task = this.findTask(taskID)
    if (!task) throw new Error("Job not found")
    if (task.status !== "done" || task.worktree?.status !== "merged") {
      throw new Error("Only a merged, done job can be reverted")
    }
    if (this.runs.has(task.id)) throw new Error("Wait for this job to finish before reverting it")
    if (task.worktree.revertedCommit) throw new Error("This job merge was already reverted")
    const result = await revertMergeCommit(task.worktree)
    task.worktree.revertedCommit = result.revertedCommit
    task.worktree.revertedAt = Date.now()
    task.revertedCommit = result.revertedCommit
    task.revertedAt = Date.now()
    addLog(task, "success", result.message)
    this.touch()
  }

  async expireStaleWorktrees(nowMs: number = Date.now()): Promise<void> {
    const selected = new Set(selectExpiredWorktrees(this.record.tasks, nowMs))
    for (const task of [...this.record.tasks]) {
      const worktree = task.worktree
      if (!worktree || !selected.has(worktree)) continue
      if (this.runs.has(task.id)) continue
      const priorStatus = worktree.status
      try {
        await expireWorktree(worktree)
        worktree.status = "expired"
        addLog(
          task,
          "info",
          `Expired worktree ${worktree.branch} at ${worktree.path} after 1 day without activity`,
        )
        this.touch()
      } catch (error) {
        worktree.status = priorStatus
        addLog(
          task,
          "warn",
          `Could not expire worktree ${worktree.branch} at ${worktree.path}: ${formatError(error)}`,
        )
        this.touch()
      }
    }
  }

  private handlePermissions(task: Task | null, requests: PermissionRequest[]): void {
    if (!task) return
    if (this.store.settings.autoApprove) return
    const sessionID = requests[0]?.sessionID
    if (!sessionID) return
    this.permissionTasks.set(sessionID, task.id)
    this.store.update((state) => {
      const current = state.pendingPermissions.filter(
        (item) => item.sessionID !== sessionID,
      )
      const next: PendingPermission[] = requests.map((request) => ({
        id: request.id,
        sessionID: request.sessionID,
        taskID: task.id,
        action: request.action,
        resources: request.resources,
        message: request.message ?? null,
        at: Date.now(),
      }))
      const merged = [...current, ...next]
      const changed =
        merged.length !== state.pendingPermissions.length ||
        next.some(
          (item) =>
            !state.pendingPermissions.some(
              (existing) =>
                existing.id === item.id && existing.sessionID === item.sessionID,
            ),
        )
      if (changed) state.pendingPermissions = merged
    })
  }

  private sessionSource(task: Task, sessionID: string): string {
    if (task.verification.sessionID === sessionID) return "Verifier"
    const subtask = task.subtasks.find((item) => item.sessionID === sessionID)
    if (subtask) return `Subagent ${subtask.id}`
    if (task.harnessSessionID === sessionID) return "Harness"
    return "Agent"
  }

  private handleInquiries(task: Task, sessionID: string, forms: FormInfo[]): void {
    const existing = this.store.state.pendingInquiries.filter(
      (item) => item.sessionID === sessionID,
    )
    const unchanged =
      existing.length === forms.length &&
      forms.every((form) => existing.some((item) => item.id === form.id))
    if (unchanged) return
    if (existing.length === 0 && forms.length === 0) return

    if (forms.length > 0) {
      this.inquiryTasks.set(sessionID, task.id)
    } else {
      this.inquiryTasks.delete(sessionID)
    }

    const source = this.sessionSource(task, sessionID)
    const next = forms.map((form) => toPendingInquiry(form, task.id, source))
    for (const inquiry of next) {
      if (existing.some((item) => item.id === inquiry.id)) continue
      addLog(
        task,
        "warn",
        `${source} asked: ${summarize(inquiry.title, 120)}`,
        sessionID,
      )
    }
    this.store.update((state) => {
      state.pendingInquiries = [
        ...state.pendingInquiries.filter((item) => item.sessionID !== sessionID),
        ...next,
      ]
    })
  }

  async replyPermission(
    sessionID: string,
    requestID: string,
    decision: "once" | "always" | "reject",
  ): Promise<void> {
    await this.runtime.replyPermission(sessionID, requestID, decision)
    this.store.update((state) => {
      state.pendingPermissions = state.pendingPermissions.filter(
        (item) => !(item.id === requestID && item.sessionID === sessionID),
      )
    })
  }

  async replyInquiry(
    sessionID: string,
    inquiryID: string,
    answer: InquiryAnswer,
  ): Promise<void> {
    const inquiry = this.store.state.pendingInquiries.find(
      (item) => item.id === inquiryID && item.sessionID === sessionID,
    )
    if (!inquiry) throw new Error("This question is no longer pending")
    await this.runtime.replyInquiry(sessionID, inquiryID, answer)
    const task = this.record.tasks.find((item) => item.id === inquiry.taskID)
    if (task) {
      addLog(task, "info", `Answered ${inquiry.source.toLowerCase()} question`, sessionID)
    }
    this.store.update((state) => {
      state.pendingInquiries = state.pendingInquiries.filter(
        (item) => !(item.id === inquiryID && item.sessionID === sessionID),
      )
    })
  }

  private clearPermissionsForSession(sessionID: string): void {
    this.permissionTasks.delete(sessionID)
    this.store.update((state) => {
      state.pendingPermissions = state.pendingPermissions.filter(
        (item) => item.sessionID !== sessionID,
      )
    })
  }

  private clearPermissionsForTask(taskID: string): void {
    for (const [sessionID, id] of this.permissionTasks) {
      if (id === taskID) this.permissionTasks.delete(sessionID)
    }
    this.store.update((state) => {
      state.pendingPermissions = state.pendingPermissions.filter(
        (item) => item.taskID !== taskID,
      )
    })
  }

  private clearInquiriesForSession(sessionID: string): void {
    this.inquiryTasks.delete(sessionID)
    this.store.update((state) => {
      state.pendingInquiries = state.pendingInquiries.filter(
        (item) => item.sessionID !== sessionID,
      )
    })
  }

  private clearInquiriesForTask(taskID: string): void {
    for (const [sessionID, id] of this.inquiryTasks) {
      if (id === taskID) this.inquiryTasks.delete(sessionID)
    }
    this.store.update((state) => {
      state.pendingInquiries = state.pendingInquiries.filter(
        (item) => item.taskID !== taskID,
      )
    })
  }

  private throwIfCancelled(task: Task): void {
    if (this.cancelled.has(task.id)) throw new CancelledError()
  }

  private async addTask(
    title: string,
    brief: string,
    effort: TaskEffort,
    message: string,
    quickShot = false,
    attachments: PreparedAttachment[] = [],
    mode?: TaskMode,
  ): Promise<Task> {
    const seq = this.record.tasks.reduce((max, task) => Math.max(max, task.seq), 0) + 1
    const task = createTask(
      seq,
      title,
      brief,
      effort,
      quickShot,
      attachments.map((attachment) => attachment.meta),
      mode,
    )
    await saveAttachments(task.id, attachments)
    addLog(task, "info", message)
    this.touch(() => {
      this.record.tasks.push(task)
    })
    return task
  }

  async createQueuedTask(
    title: string,
    brief: string,
    effort: TaskEffort = {},
    quickShot = false,
    attachments: PreparedAttachment[] = [],
    mode?: TaskMode,
  ): Promise<Task> {
    const effectiveMode: TaskMode = mode ?? (quickShot ? "ask" : "planned")
    const task = await this.addTask(
      title,
      brief,
      effort,
      effectiveMode === "ask"
        ? "Ask added to the queue"
        : effectiveMode === "auto"
          ? "Auto job added to the queue"
          : "Job added to the queue",
      effectiveMode === "ask",
      attachments,
      effectiveMode,
    )
    this.autoStart()
    return task
  }

  findTask(taskID: string): Task | null {
    return this.record.tasks.find((task) => task.id === taskID) ?? null
  }

  async deleteTask(taskID: string): Promise<void> {
    const task = this.findTask(taskID)
    if (!task) throw new Error("Job not found")
    if (this.runs.has(taskID)) throw new Error("Cancel the running job before removing it")
    this.store.update((state) => {
      this.record.tasks = this.record.tasks.filter((item) => item.id !== taskID)
      state.pendingPermissions = state.pendingPermissions.filter(
        (item) => item.taskID !== taskID,
      )
      state.pendingInquiries = state.pendingInquiries.filter(
        (item) => item.taskID !== taskID,
      )
    })
    if (task.worktree) {
      await deleteWorktree(task.worktree).catch((error) => {
        console.warn(`Could not remove worktree ${task.worktree?.path}: ${formatError(error)}`)
      })
    }
    await deleteTaskAttachments(taskID).catch((error) => {
      console.warn(`Could not remove attachments for job ${taskID}: ${formatError(error)}`)
    })
  }

  reorderTasks(ids: string[]): void {
    const order = new Map(ids.map((id, index) => [id, index]))
    this.touch(() => {
      this.record.tasks = [...this.record.tasks].sort((a, b) => {
        const left = order.get(a.id)
        const right = order.get(b.id)
        if (left === undefined && right === undefined) return 0
        if (left === undefined) return 1
        if (right === undefined) return -1
        return left - right
      })
    })
  }

  async shutdown(): Promise<void> {
    this.shuttingDown = true
    this.queueRunning = false
    const sessions = new Set<string>()
    for (const run of this.runs.values()) run.controller.abort()
    for (const task of this.record.tasks) {
      if (this.runs.has(task.id)) {
        if (task.harnessSessionID) sessions.add(task.harnessSessionID)
        for (const subtask of task.subtasks) {
          if (subtask.sessionID) sessions.add(subtask.sessionID)
        }
        if (task.verification.sessionID) sessions.add(task.verification.sessionID)
      }
    }
    await Promise.allSettled([...sessions].map((sessionID) => this.runtime.interrupt(sessionID)))
  }
}

export class Engines {
  private engines = new Map<string, Engine>()
  private expiryTimer: NodeJS.Timeout | null = null
  private sweepingExpiredWorktrees = false

  constructor(
    private readonly store: Store,
    private readonly runtime: Runtime,
  ) {}

  private pruneStale(): void {
    for (const key of this.engines.keys()) {
      if (!this.store.state.projects[key]) this.engines.delete(key)
    }
  }

  engineFor(path: string): Engine {
    if (!path) throw new Error("Project not found")
    path = stableProjectPath(path)
    const key = projectKey(path)
    this.pruneStale()
    const existing = this.engines.get(key)
    if (existing) return existing
    if (!this.store.record(path)) throw new Error("Project not found")
    const engine = new Engine(this.store, this.runtime, key)
    this.engines.set(key, engine)
    return engine
  }

  async engineForAt(path: string): Promise<Engine> {
    const record = await this.store.ensureProjectAt(path)
    this.pruneStale()
    const engine = this.engineFor(record.path)
    engine.invalidateRepo()
    return engine
  }

  get active(): Engine | null {
    const path = this.store.settings.projectPath
    return path ? this.engineFor(path) : null
  }

  requireActive(): Engine {
    const engine = this.active
    if (!engine) throw new Error("Set a project directory first")
    return engine
  }

  primary(): Engine | null {
    return this.active ?? this.all()[0] ?? null
  }

  all(): Engine[] {
    this.pruneStale()
    for (const record of Object.values(this.store.state.projects)) {
      this.engineFor(record.path)
    }
    return [...this.engines.values()]
  }

  findTask(taskID: string): { engine: Engine; task: Task } | null {
    for (const engine of this.all()) {
      const task = engine.findTask(taskID)
      if (task) return { engine, task }
    }
    return null
  }

  anyBusy(): boolean {
    return this.all().some((engine) => engine.isBusy)
  }

  async reattachProject(targetPath: string, sourcePath: string): Promise<void> {
    if (!targetPath || !sourcePath) throw new Error("A project path is required")
    targetPath = stableProjectPath(targetPath)
    sourcePath = stableProjectPath(sourcePath)
    const targetKey = projectKey(targetPath)
    const sourceKey = projectKey(sourcePath)
    if (!targetKey || !sourceKey) throw new Error("A project path is required")
    if (targetKey === sourceKey) throw new Error("That project is already open")
    const source = this.store.record(sourcePath)
    if (!source) throw new Error("Project not found")
    if (source.tasks.length === 0) throw new Error("That project has no jobs to restore")
    if (existsSync(source.path)) {
      throw new Error("That project folder still exists; open it instead")
    }
    const busy = this.all().some((engine) => {
      try {
        return projectKey(engine.path) === sourceKey && engine.isBusy
      } catch {
        return false
      }
    })
    if (busy) throw new Error("Stop that project's running jobs before restoring it")
    const identity = await this.store.resolveRepoIdentity(targetPath)
    this.store.moveRecordToPath(sourceKey, targetPath, identity)
    if (!this.store.record(sourcePath)) {
      this.pruneStale()
      this.engineFor(targetPath).invalidateRepo()
      return
    }
    this.store.update((state) => {
      const current = state.projects[targetKey]
      const stale = state.projects[sourceKey]
      if (!current || !stale) return
      const newRoot = identity?.root ?? targetPath
      const oldRoot = stale.repo?.root ?? stale.path
      const seen = new Set(current.tasks.map((task) => task.id))
      for (const task of stale.tasks) {
        if (task.worktree && task.worktree.repoRoot === oldRoot && oldRoot !== newRoot) {
          task.worktree.repoRoot = newRoot
        }
        if (!seen.has(task.id)) {
          seen.add(task.id)
          current.tasks.push(task)
        }
      }
      if ((!current.project || !current.project.brief) && stale.project) {
        current.project =
          stale.project.path === stale.path
            ? { ...stale.project, path: targetPath }
            : stale.project
      }
      if (identity) current.repo = identity
      current.lastActiveAt = Date.now()
      delete state.projects[sourceKey]
    })
    this.pruneStale()
    this.engineFor(targetPath).invalidateRepo()
  }

  async removeProject(path: string): Promise<boolean> {
    if (!path.trim()) return false
    path = stableProjectPath(path)
    this.pruneStale()
    const key = projectKey(path)
    const engine = this.engines.get(key)
    if (!engine) return this.store.removeProject(path)
    if (engine.isBusy) return false
    const taskIDs = engine.tasks.map((task) => task.id)
    this.engines.delete(key)
    const stopping = engine.shutdown()
    const removed = this.store.removeProject(path)
    await stopping
    this.pruneStale()
    if (removed) {
      await Promise.allSettled(taskIDs.map((taskID) => deleteTaskAttachments(taskID)))
    }
    return removed
  }

  async refreshConnection(): Promise<void> {
    const health = await this.runtime.health()
    this.store.update((state) => {
      state.connection = {
        ok: health.ok,
        url: health.url,
        version: health.version,
        source: health.source,
        error: health.error,
        checkedAt: Date.now(),
      }
    })
  }

  autoStartAll(): void {
    for (const engine of this.all()) engine.autoStart()
  }

  async sweepExpiredWorktrees(nowMs: number = Date.now()): Promise<void> {
    if (this.sweepingExpiredWorktrees) return
    this.sweepingExpiredWorktrees = true
    try {
      for (const engine of this.all()) {
        try {
          await engine.expireStaleWorktrees(nowMs)
        } catch (error) {
          console.warn(`Could not expire worktrees: ${formatError(error)}`)
        }
      }
      const referenced = new Set<string>()
      for (const record of Object.values(this.store.state.projects)) {
        for (const task of record.tasks) {
          const worktree = task.worktree
          if (!worktree) continue
          if (worktree.status === "merged" || worktree.status === "expired") continue
          referenced.add(normalizeWorktreePath(worktree.path))
        }
      }
      for (const dir of await listManagedWorktreeDirs()) {
        if (referenced.has(normalizeWorktreePath(dir))) continue
        try {
          const info = await stat(dir).catch(() => null)
          if (!info?.isDirectory()) continue
          if (nowMs - info.mtimeMs < WORKTREE_EXPIRY_MS) continue
          await removeManagedWorktreeDir(dir)
        } catch (error) {
          console.warn(
            `Could not remove stale worktree folder ${dir}: ${formatError(error)}`,
          )
        }
      }
    } finally {
      this.sweepingExpiredWorktrees = false
    }
  }

  private scheduleExpirySweep(): void {
    if (this.expiryTimer) return
    this.expiryTimer = setInterval(() => {
      void this.sweepExpiredWorktrees(Date.now()).catch((error: unknown) => {
        console.warn(`Worktree expiry sweep did not finish: ${formatError(error)}`)
      })
    }, WORKTREE_EXPIRY_MS)
    this.expiryTimer.unref()
  }

  async start(): Promise<void> {
    const activePath = this.store.settings.projectPath
    if (activePath) {
      await this.store.ensureProjectAt(activePath).catch(() => null)
    }
    this.pruneStale()
    await this.refreshConnection()
    const orphaned = [...this.store.state.orphanedSessionIDs]
    this.store.update((state) => {
      state.orphanedSessionIDs = []
    })
    if (orphaned.length > 0) {
      await Promise.allSettled(orphaned.map((sessionID) => this.runtime.interrupt(sessionID)))
    }
    for (const engine of this.engines.values()) engine.invalidateRepo()
    await this.sweepExpiredWorktrees(Date.now())
    this.scheduleExpirySweep()
    this.autoStartAll()
  }

  async shutdown(): Promise<void> {
    if (this.expiryTimer) {
      clearInterval(this.expiryTimer)
      this.expiryTimer = null
    }
    await Promise.allSettled(this.all().map((engine) => engine.shutdown()))
    await this.store.flush()
  }
}
