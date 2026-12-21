import { useEffect, useRef, useState } from "react"
import type {
  AppState,
  ForkTaskInput,
  GitInitPreview,
  GithubStatus,
  InquiryAnswer,
  ModelChoice,
  Settings,
  SubtaskStatus,
  Task,
  TaskStatus,
  VerificationStatus,
  WorktreeMode,
} from "../../shared/types"
import { isPreviewableImage, taskMode } from "../../shared/types"
import { canForkTask } from "../../shared/fork"
import { specialtyAgentLabel } from "../../shared/agents"
import {
  formatBytes,
  formatClock,
  formatCost,
  formatDuration,
  formatRelative,
  formatTokens,
  modelLabel,
  plural,
  shortID,
  statusLabel,
  statusTone,
  tokenBreakdown,
} from "../lib/format"
import { tokenUsageTotal } from "../../shared/usage"
import { collectTaskSessions, taskTranscriptFilename } from "../../shared/transcript"
import { api } from "../api"
import { downloadBlob } from "../lib/download"
import { DocsButton } from "./DocsButton"
import { Icon, type IconName } from "./Icon"
import { AttachmentPreview } from "./AttachmentPreview"
import { ForkSheet } from "./ForkSheet"
import { InquiryCard } from "./InquiryCard"
import { JobDiffSheet } from "./JobDiffSheet"
import { RetrySheet } from "./RetrySheet"
import { SubtaskCard } from "./SubtaskCard"
import { MarkdownText } from "./MarkdownText"
import { ScrambleText } from "./ScrambleText"

const ACTIVE: TaskStatus[] = ["planning", "running", "reviewing"]

type AnyStatus = TaskStatus | SubtaskStatus | VerificationStatus

function statusIcon(status: AnyStatus): IconName {
  if (status === "done" || status === "passed") return "check"
  if (status === "failed") return "alert"
  if (status === "review") return "git"
  if (status === "blocked" || status === "cancelled") return "stop"
  if (
    status === "running" ||
    status === "planning" ||
    status === "reviewing" ||
    status === "pending"
  ) {
    return "loader"
  }
  return "clock"
}

function effortOverrideLabel(task: Task): string | null {
  const parts: string[] = []
  if (task.effort?.harness !== undefined) {
    parts.push(`Harness ${task.effort.harness ?? "model default"}`)
  }
  if (task.effort?.subagent !== undefined) {
    parts.push(`Subagent ${task.effort.subagent ?? "model default"}`)
  }
  if (task.effort?.verifier !== undefined) {
    parts.push(`Verifier ${task.effort.verifier ?? "model default"}`)
  }
  return parts.length ? parts.join(" · ") : null
}

interface TaskDetailProps {
  state: AppState
  task: Task | null
  now: number
  onRun: () => void
  onRetry: (startNow: boolean, worktree: WorktreeMode, continueSessions: boolean) => Promise<void>
  onCancel: () => void
  onFollowUpOpen: (sessionID?: string) => void
  onFork: (input: ForkTaskInput) => Promise<void>
  onDelete: () => void
  onEdit: () => void
  onNew: () => void
  onSettings: () => void
  onProjects: () => void
  onProject: (path: string) => void
  onRescan: () => void
  onTranscript: (sessionID: string, title: string) => void
  onPermission: (
    requestID: string,
    sessionID: string,
    decision: "once" | "always" | "reject",
  ) => void
  onInquiry: (inquiryID: string, sessionID: string, answer: InquiryAnswer) => void
  gitInitPreview?: GitInitPreview | null
  onInitGit?: () => void
  onApprove?: () => void
  onReject?: () => void
  onRevert?: () => void
  githubStatus?: GithubStatus | null
  onOpenPr?: () => void
  onRefreshPr?: () => void
  onSyncPr?: () => void
  onBack?: () => void
}

export function TaskDetail({
  state,
  task,
  now,
  onRun,
  onRetry,
  onCancel,
  onFollowUpOpen,
  onFork,
  onDelete,
  onEdit,
  onNew,
  onSettings,
  onProjects,
  onProject,
  onRescan,
  onTranscript,
  onPermission,
  onInquiry,
  gitInitPreview,
  onInitGit,
  onApprove,
  onReject,
  onRevert,
  githubStatus,
  onOpenPr,
  onRefreshPr,
  onSyncPr,
  onBack,
}: TaskDetailProps) {
  const [permissionBusy, setPermissionBusy] = useState<string | null>(null)
  const [inquiryBusy, setInquiryBusy] = useState<string | null>(null)
  const [forkOpen, setForkOpen] = useState(false)
  const [retryStartNow, setRetryStartNow] = useState<boolean | null>(null)
  const [contextOpen, setContextOpen] = useState(false)
  const [diffOpen, setDiffOpen] = useState(false)
  const [transcriptBusy, setTranscriptBusy] = useState(false)
  const [transcriptError, setTranscriptError] = useState<string | null>(null)
  const detailRef = useRef<HTMLElement>(null)

  useEffect(() => {
    if (detailRef.current) detailRef.current.scrollTop = 0
    setForkOpen(false)
    setRetryStartNow(null)
    setContextOpen(false)
    setDiffOpen(false)
    setTranscriptBusy(false)
    setTranscriptError(null)
  }, [task?.id])

  if (!task) {
    return (
      <section className="detail detail--empty">
        <ConnectionBanner state={state} onSettings={onSettings} />
        <GitInitBanner preview={gitInitPreview} onInitGit={onInitGit} />
        <EmptyState
          state={state}
          onNew={onNew}
          onSettings={onSettings}
          onProjects={onProjects}
          onProject={onProject}
        />
      </section>
    )
  }

  const active = ACTIVE.includes(task.status)
  const review = task.status === "review"
  const queued = task.status === "queued"
  const finished =
    task.status === "done" || task.status === "failed" || task.status === "cancelled"
  const merged = task.worktree?.status === "merged"
  const reverted = Boolean(task.worktree?.revertedCommit ?? task.revertedCommit)
  const doneSubtasks = task.subtasks.filter((subtask) => subtask.status === "done").length
  const failedSubtasks = task.subtasks.filter((subtask) => subtask.status === "failed").length
  const followUpTargets = task.subtasks.filter((subtask) => subtask.sessionID)
  const followUps = task.followUps ?? []
  const permissions = state.pendingPermissions.filter(
    (item) => item.taskID === task.id || item.taskID === null,
  )
  const inquiries = state.pendingInquiries.filter((item) => item.taskID === task.id)
  const activeJobs = state.tasks.filter((item) => ACTIVE.includes(item.status)).length
  const jobSlotsFull = activeJobs >= state.settings.maxConcurrentJobs
  const tone = statusTone(task.status)
  const projectReady = state.settings.projectPath && state.connection.ok
  const followUpDisabled = !projectReady || jobSlotsFull
  const followUpBlockedTitle = !projectReady
    ? "Connect OpenCode and choose a project first"
    : jobSlotsFull
      ? "All job slots are busy. Wait for a run to finish."
      : null
  const worktree = task.worktree
  const cached =
    state.project &&
    state.project.path === state.settings.projectPath &&
    state.project.brief &&
    state.project.scannedAt
      ? state.project
      : null
  const planContext = task.plan?.context ?? ""
  const contextLong = planContext.length > 280
  const effortOverride = effortOverrideLabel(task)
  const hasTranscriptSessions = collectTaskSessions(task).length > 0
  const showJobActions = hasTranscriptSessions || queued || active || finished || !active

  async function downloadTaskTranscript() {
    if (transcriptBusy) return
    setTranscriptBusy(true)
    setTranscriptError(null)
    try {
      const blob = await api.taskTranscript(task!.id)
      downloadBlob(blob, taskTranscriptFilename(task!))
    } catch (caught) {
      setTranscriptError(
        caught instanceof Error ? caught.message : "Could not download the transcript",
      )
    } finally {
      setTranscriptBusy(false)
    }
  }

  return (
    <section className="detail" tabIndex={0} aria-label="Job detail" ref={detailRef}>
      <div className="detail__scroll">
        {state.settings.projectPath ? (
          <ConnectionBanner state={state} onSettings={onSettings} />
        ) : (
          <ProjectBanner onSettings={onSettings} />
        )}
        <GitInitBanner preview={gitInitPreview} onInitGit={onInitGit} />

        {onBack ? (
          <button className="button button--text detail__back" onClick={onBack}>
            <Icon name="arrow-left" size={18} />
            Queue
          </button>
        ) : null}

        <header className="job-header">
          <div className="job-header__main">
            <div className="job-header__meta">
              <span>Job {String(task.seq).padStart(2, "0")}</span>
              <span aria-hidden="true">·</span>
              <span>Added {formatRelative(task.createdAt, now)}</span>
            </div>
            <h1 className="job-header__title">
              <ScrambleText text={task.title} />
            </h1>
            <div className="job-header__chips">
              <span className={`status-chip status-chip--${tone}`}>
                <Icon
                  name={statusIcon(task.status)}
                  size={16}
                  className={active ? "spin-slow" : ""}
                />
                {statusLabel(task.status)}
              </span>
              {task.startedAt ? (
                <span className="meta-chip">
                  <Icon name="clock" size={16} />
                  {formatDuration(task.startedAt, task.finishedAt ?? (active ? now : null))}
                </span>
              ) : null}
              {task.subtasks.length > 0 ? (
                <span className="meta-chip">
                  <Icon name="layers" size={16} />
                  {doneSubtasks}/{task.subtasks.length} subtasks
                </span>
              ) : null}
              {task.cost > 0 ? (
                <span className="meta-chip">
                  <Icon name="spark" size={16} />
                  {formatCost(task.cost)}
                </span>
              ) : null}
              {tokenUsageTotal(task.tokens) > 0 ? (
                <span className="meta-chip" title={tokenBreakdown(task.tokens)}>
                  {formatTokens(task.tokens)} tok
                </span>
              ) : null}
              {effortOverride ? (
                <span className="meta-chip" title="Effort overrides for this job">
                  <Icon name="bolt" size={16} />
                  {effortOverride}
                </span>
              ) : null}
              {taskMode(task) === "ask" ? (
                <span
                  className="meta-chip"
                  title="Direct conversation — no scan, plan, verify, or automatic merge"
                >
                  <Icon name="bolt" size={16} />
                  Ask
                </span>
              ) : (
                <span
                  className="meta-chip"
                  title={
                    taskMode(task) === "auto"
                      ? "Auto: one direct implementation session, then verification and landing policy"
                      : "Planned: recon, planner, subagents, pre-verification, and verifier"
                  }
                >
                  <Icon name="layers" size={16} />
                  {taskMode(task) === "auto" ? "Auto" : "Planned"}
                </span>
              )}
              {task.forkedFrom ? (
                <span
                  className="meta-chip"
                  title={`Forked from job #${task.forkedFrom.seq}: ${task.forkedFrom.title}`}
                >
                  <Icon name="fork" size={16} />
                  Forked from #{task.forkedFrom.seq}
                </span>
              ) : null}
              {worktree ? (
                <span
                  className="meta-chip"
                  title={`${worktree.workspace} · ${worktree.branch} · ${
                    worktree.status === "merged"
                      ? `merged into ${worktree.baseBranch}`
                      : worktree.status === "expired"
                        ? "expired and removed"
                        : (worktree.error ?? `not merged into ${worktree.baseBranch}`)
                  }`}
                >
                  <Icon name="layers" size={16} />
                  {worktree.status === "merged"
                    ? `Merged · ${worktree.baseBranch}`
                    : worktree.status === "expired"
                      ? "Expired worktree"
                      : worktree.status === "failed"
                        ? "Handoff failed"
                        : worktree.status === "ready"
                          ? "Worktree ready"
                          : "Worktree active"}
                </span>
              ) : null}
              {task.harnessSessionID ? (
                <button
                  className="meta-chip meta-chip--action"
                  onClick={() =>
                    onTranscript(task.harnessSessionID!, `Harness · ${task.title}`)
                  }
                >
                  Harness transcript
                  <Icon name="external" size={14} />
                </button>
              ) : null}
              <div className="context-strip">
                <Icon name="scan" size={18} />
                <span className="context-strip__text">
                  {cached
                    ? `Context cached ${formatRelative(cached.scannedAt, now)}`
                    : state.project?.scanning
                      ? "Scanning…"
                      : "Context not scanned"}
                </span>
                {state.project?.error ? (
                  <span className="context-strip__error">{state.project.error}</span>
                ) : null}
                <button
                  className="button button--text button--small"
                  onClick={onRescan}
                  disabled={!state.settings.projectPath || activeJobs > 0 || state.project?.scanning}
                  title={state.settings.projectPath ? "Rescan the repository" : "Choose a project first"}
                >
                  <Icon name="retry" size={16} />
                  Rescan
                </button>
              </div>
            </div>
          </div>
        </header>

        {showJobActions ? (
          <div className="job-header__actions job-actions">
            {hasTranscriptSessions ? (
              <button
                className="button button--outlined"
                onClick={() => void downloadTaskTranscript()}
                disabled={transcriptBusy}
              >
                <Icon
                  name={transcriptBusy ? "loader" : "download"}
                  size={18}
                  className={transcriptBusy ? "spin" : ""}
                />
                {transcriptBusy ? "Preparing…" : "Download transcript"}
              </button>
            ) : null}
            {queued ? (
              <>
                <button
                  className="button button--filled"
                  onClick={onRun}
                  disabled={!projectReady || jobSlotsFull}
                  title={
                    !projectReady
                      ? "Connect OpenCode and choose a project first"
                      : jobSlotsFull
                        ? "All job slots are busy. Wait for a run to finish."
                        : "Bump this job to start immediately in its own worktree"
                  }
                >
                  <Icon name="play" size={18} />
                  Run now
                </button>
                <button className="button button--outlined" onClick={onEdit}>
                  <Icon name="edit" size={18} />
                  Edit
                </button>
              </>
            ) : null}
            {active ? (
              <button className="button button--danger" onClick={onCancel}>
                <Icon name="stop" size={16} />
                Cancel job
              </button>
            ) : null}
            {review ? (
              <>
                <button
                  className="button button--filled"
                  onClick={onApprove}
                  title="Merge the verified branch into the checked-out base branch"
                >
                  <Icon name="check" size={18} />
                  Approve merge
                </button>
                <button
                  className="button button--tonal"
                  onClick={onReject}
                  title="Reject this job and keep its branch for inspection"
                >
                  <Icon name="stop" size={16} />
                  Reject branch
                </button>
              </>
            ) : null}
            {finished && followUpTargets.length > 0 ? (
              <button
                className="button button--tonal"
                onClick={() => onFollowUpOpen()}
                disabled={followUpDisabled}
                title={
                  followUpBlockedTitle ??
                  "Continue an existing session with a steering message"
                }
              >
                <Icon name="message" size={18} />
                Follow up
              </button>
            ) : null}
            {finished && canForkTask(task) ? (
              <button
                className="button button--tonal"
                onClick={() => setForkOpen(true)}
                title="Start a fresh job that carries the important context from this one"
              >
                <Icon name="fork" size={18} />
                Fork job
              </button>
            ) : null}
            {finished ? (
              <>
                <button
                  className="button button--tonal"
                  onClick={() => setRetryStartNow(false)}
                  title="Reset this job and add it to the queue"
                >
                  <Icon name="queue" size={18} />
                  Retry in queue
                </button>
                <button
                  className="button button--filled"
                  onClick={() => setRetryStartNow(true)}
                  disabled={!projectReady || jobSlotsFull}
                  title={
                    !projectReady
                      ? "Connect OpenCode and choose a project first"
                      : jobSlotsFull
                        ? "All job slots are busy. Retry in queue instead."
                        : "Reset and run this job again from scratch"
                  }
                >
                  <Icon name="retry" size={18} />
                  Retry now
                </button>
                <DocsButton docs="follow-up-retry-fork" />
              </>
            ) : null}
            {!active ? (
              <button
                className="icon-button"
                onClick={onDelete}
                aria-label="Delete job"
                title="Delete job"
              >
                <Icon name="trash" size={20} />
              </button>
            ) : null}
          </div>
        ) : null}

        {transcriptError ? (
          <div className="inline-error" role="alert">
            <Icon name="alert" size={15} />
            {transcriptError}
          </div>
        ) : null}

        <Track task={task} verifyEnabled={state.settings.verify} now={now} />

        {inquiries.length > 0 ? (
          <div className="banner banner--primary" role="alert">
            <div className="banner__head">
              <span className="banner__icon">
                <Icon name="question" size={22} />
              </span>
              <div>
                <strong>Agent question</strong>
                <p>A subagent is waiting for your answer before it can continue.</p>
              </div>
            </div>
            <div className="inquiry-list">
              {inquiries.map((inquiry) => (
                <InquiryCard
                  key={inquiry.id}
                  inquiry={inquiry}
                  now={now}
                  busy={inquiryBusy === inquiry.id}
                  onAnswer={(item, answer) => {
                    setInquiryBusy(item.id)
                    onInquiry(item.id, item.sessionID, answer)
                    window.setTimeout(() => setInquiryBusy(null), 800)
                  }}
                />
              ))}
            </div>
          </div>
        ) : null}

        {permissions.length > 0 ? (
          <div className="banner banner--warning" role="alert">
            <div className="banner__head">
              <span className="banner__icon">
                <Icon name="shield" size={22} />
              </span>
              <div>
                <strong>Permission needed</strong>
                <p>A subagent is waiting before it can continue.</p>
              </div>
            </div>
            <div className="permission-list">
              {permissions.map((permission) => (
                <div key={`${permission.sessionID}-${permission.id}`} className="permission">
                  <div className="permission__what">
                    <span className="action-chip">{permission.action}</span>
                    <code>{permission.resources.join(", ")}</code>
                  </div>
                  <div className="permission__actions">
                    <button
                      className="button button--filled button--small"
                      disabled={permissionBusy === permission.id}
                      onClick={() => {
                        setPermissionBusy(permission.id)
                        onPermission(permission.id, permission.sessionID, "once")
                        window.setTimeout(() => setPermissionBusy(null), 800)
                      }}
                    >
                      Allow once
                    </button>
                    <button
                      className="button button--tonal button--small"
                      disabled={permissionBusy === permission.id}
                      onClick={() => {
                        setPermissionBusy(permission.id)
                        onPermission(permission.id, permission.sessionID, "always")
                        window.setTimeout(() => setPermissionBusy(null), 800)
                      }}
                    >
                      Always
                    </button>
                    <button
                      className="button button--text button--small button--danger-text"
                      disabled={permissionBusy === permission.id}
                      onClick={() => {
                        setPermissionBusy(permission.id)
                        onPermission(permission.id, permission.sessionID, "reject")
                        window.setTimeout(() => setPermissionBusy(null), 800)
                      }}
                    >
                      Reject
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {task.error ? (
          <div className="banner banner--error" role="alert">
            <div className="banner__head">
              <span className="banner__icon">
                <Icon name="alert" size={22} />
              </span>
              <div>
                <strong>Job error</strong>
                <p>{task.error}</p>
                {task.status === "failed" ? (
                  <div className="banner__actions">
                    <button
                      className="button button--tonal button--small"
                      onClick={() => setRetryStartNow(false)}
                    >
                      <Icon name="queue" size={16} />
                      Retry in queue
                    </button>
                    <button
                      className="button button--filled button--small"
                      onClick={() => setRetryStartNow(true)}
                      disabled={!projectReady || jobSlotsFull}
                      title={
                        !projectReady
                          ? "Connect OpenCode and choose a project first"
                          : jobSlotsFull
                            ? "All job slots are busy. Retry in queue instead."
                            : "Choose a worktree and restart the job"
                      }
                    >
                      <Icon name="retry" size={16} />
                      Retry now
                    </button>
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}

        {worktree?.warning ? (
          <div className="banner banner--warning" role="status">
            <div className="banner__head">
              <span className="banner__icon">
                <Icon name="alert" size={22} />
              </span>
              <div>
                <strong>Worktree warning</strong>
                <p>{worktree.warning}</p>
              </div>
            </div>
          </div>
        ) : null}

        <div className="job-grid">
          <div className="job-grid__main">
            <section className="card">
              <header className="card__head">
                <h2 className="card__title">Brief</h2>
              </header>
              {task.brief.trim() ? (
                <MarkdownText text={task.brief} className="brief" />
              ) : (
                <div className="brief">{"No brief — this job runs on its prompt alone."}</div>
              )}
              {task.attachments && task.attachments.length > 0 ? (
                <ul className="attachment-list attachment-list--detail">
                  {task.attachments.map((attachment) => (
                    <li className="attachment-item" key={attachment.id}>
                      {isPreviewableImage(attachment.mime) ? (
                        <AttachmentPreview
                          src={`/api/tasks/${encodeURIComponent(task.id)}/attachments/${encodeURIComponent(attachment.id)}`}
                          name={attachment.name}
                          mime={attachment.mime}
                        />
                      ) : (
                        <Icon name="paperclip" size={14} />
                      )}
                      <span className="attachment-item__name" title={attachment.name}>
                        {attachment.name}
                      </span>
                      <span className="attachment-item__size">
                        {attachment.mime} · {formatBytes(attachment.size)}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>

            <section className="card">
              <header className="card__head">
                <h2 className="card__title">{task.quickShot && !task.plan ? "Response" : "Plan"}</h2>
                <span className="card__meta">
                  {task.plan
                    ? `${plural(task.subtasks.length, "subtask")}${failedSubtasks ? ` · ${failedSubtasks} failed` : ""}`
                    : task.quickShot
                      ? "Direct prompt"
                      : task.status === "planning"
                        ? "Decomposing"
                        : "Not planned"}
                </span>
              </header>

              {!task.plan && task.status === "planning" ? (
                <div className="skeleton" aria-hidden="true">
                  <span />
                  <span />
                  <span />
                </div>
              ) : null}

              {!task.plan && task.status === "queued" ? (
                <p className="card__empty">
                  {task.quickShot
                    ? "The model will answer directly when it starts."
                    : "The harness will plan this job when it starts."}
                </p>
              ) : null}

              {planContext ? (
                <div className="plan-context">
                  <p
                    className={`plan-context__text${contextLong && !contextOpen ? " is-clamped" : ""}`}
                  >
                    {planContext}
                  </p>
                  {contextLong ? (
                    <button
                      className="button button--text button--small plan-context__toggle"
                      onClick={() => setContextOpen((open) => !open)}
                    >
                      {contextOpen ? "Show less" : "Show full context"}
                      <Icon name={contextOpen ? "chevron-up" : "chevron-down"} size={16} />
                    </button>
                  ) : null}
                </div>
              ) : null}

              {task.plan && task.subtasks.length === 0 ? (
                <p className="card__empty">The harness returned an empty plan.</p>
              ) : null}

              {task.subtasks.length > 0 ? (
                <div className="subtask-list">
                  {task.subtasks.map((subtask) => (
                    <SubtaskCard
                      key={subtask.id}
                      subtask={subtask}
                      now={now}
                      onTranscript={onTranscript}
                      defaultReportOpen={task.quickShot}
                      agentLabel={specialtyAgentLabel(state.settings as unknown as Settings, subtask.agentId)}
                      onFollowUp={finished ? onFollowUpOpen : undefined}
                      followUpDisabled={followUpDisabled}
                      followUpTitle={
                        followUpBlockedTitle ??
                        "Continue this subagent session with a steering message"
                      }
                    />
                  ))}
                </div>
              ) : null}

              {!task.plan && !task.quickShot && task.status !== "planning" && task.status !== "queued" ? (
                <p className="card__empty">No plan was produced.</p>
              ) : null}
            </section>

            {followUps.length > 0 ? (
              <section className="card">
                <header className="card__head">
                  <h2 className="card__title">Follow-ups</h2>
                  <span className="card__meta">{plural(followUps.length, "turn")}</span>
                </header>
                <div className="subtask-list">
                  {followUps.map((followUp) => {
                    const followTone = statusTone(followUp.status)
                    return (
                      <article
                        key={followUp.id}
                        className={`subtask subtask--${followTone}`}
                      >
                        <div className="subtask__head">
                          <span
                            className={`subtask__avatar subtask__avatar--${followTone}`}
                          >
                            <Icon
                              name={statusIcon(followUp.status)}
                              size={18}
                              className={
                                followUp.status === "running" ? "spin-slow" : ""
                              }
                            />
                          </span>
                          <div className="subtask__title">
                            <span className="subtask__id">Follow-up</span>
                            <h3>{followUp.source}</h3>
                          </div>
                          <span
                            className={`status-chip status-chip--${followTone}`}
                          >
                            {statusLabel(followUp.status)}
                          </span>
                        </div>

                        <div className="subtask__meta">
                          <span className="subtask__deps">
                            {formatRelative(followUp.at, now)}
                          </span>
                          {followUp.quickShot ? (
                            <span className="subtask__deps">Quick shot</span>
                          ) : null}
                          {followUp.attachments && followUp.attachments.length > 0 ? (
                            <span
                              className="subtask__deps"
                              title={followUp.attachments
                                .map((attachment) => attachment.name)
                                .join(", ")}
                            >
                              <Icon name="paperclip" size={12} />{" "}
                              {followUp.attachments.length}{" "}
                              {followUp.attachments.length === 1 ? "file" : "files"}:{" "}
                              {followUp.attachments.map((attachment) => attachment.name).join(", ")}
                            </span>
                          ) : null}
                          {tokenUsageTotal(followUp.tokens) > 0 ? (
                            <span
                              className="subtask__deps"
                              title={tokenBreakdown(followUp.tokens)}
                            >
                              {formatTokens(followUp.tokens)} tokens
                            </span>
                          ) : null}
                          {followUp.cost > 0 ? (
                            <span className="subtask__deps">
                              {formatCost(followUp.cost)}
                            </span>
                          ) : null}
                        </div>

                        {followUp.attachments?.some((attachment) =>
                          isPreviewableImage(attachment.mime),
                        ) ? (
                          <div className="attachment-preview-row">
                            {(followUp.attachments ?? [])
                              .filter((attachment) => isPreviewableImage(attachment.mime))
                              .map((attachment) => (
                                <AttachmentPreview
                                  key={attachment.id}
                                  src={`/api/tasks/${encodeURIComponent(task.id)}/attachments/${encodeURIComponent(attachment.id)}`}
                                  name={attachment.name}
                                  mime={attachment.mime}
                                />
                              ))}
                          </div>
                        ) : null}

                        <MarkdownText text={followUp.text} className="subtask__instructions" />

                        {followUp.error ? (
                          <div className="inline-error" role="alert">{followUp.error}</div>
                        ) : null}

                        {followUp.result ? (
                          <details className="subtask__report">
                            <summary>
                              <Icon name="terminal" size={16} />
                              Follow-up report
                              <span className="subtask__report-hint">open</span>
                            </summary>
                            <div className="subtask__result">
                              <MarkdownText text={followUp.result} />
                            </div>
                          </details>
                        ) : null}

                        <div className="subtask__actions">
                          <button
                            className="button button--text button--small"
                            onClick={() =>
                              onTranscript(
                                followUp.sessionID,
                                `Follow-up · ${task.title}`,
                              )
                            }
                          >
                            <Icon name="external" size={16} />
                            View transcript
                          </button>
                          {finished &&
                          followUpTargets.some(
                            (target) => target.sessionID === followUp.sessionID,
                          ) ? (
                            <button
                              className="button button--text button--small"
                              onClick={() => onFollowUpOpen(followUp.sessionID)}
                              disabled={followUpDisabled}
                              title={
                                followUpBlockedTitle ??
                                "Continue this session with a steering message"
                              }
                            >
                              <Icon name="message" size={16} />
                              Follow up
                            </button>
                          ) : null}
                        </div>
                      </article>
                    )
                  })}
                </div>
              </section>
            ) : null}

            {task.verification.status !== "skipped" ? (
              <section className="card">
                <header className="card__head">
                  <h2 className="card__title">Verification</h2>
                  <span className={`status-chip status-chip--${statusTone(task.verification.status)}`}>
                    <Icon
                      name={statusIcon(task.verification.status)}
                      size={16}
                      className={
                        task.verification.status === "running" ? "spin-slow" : ""
                      }
                    />
                    {statusLabel(task.verification.status)}
                  </span>
                </header>
                {task.verification.summary ? (
                  <MarkdownText text={task.verification.summary} className="body-copy" />
                ) : task.verification.status === "running" ? (
                  <div className="skeleton" aria-hidden="true">
                    <span />
                    <span />
                  </div>
                ) : (
                  <p className="card__empty">The verifier has not reported yet.</p>
                )}
                {task.verification.error ? (
                  <ul className="issue-list">
                    {task.verification.error.split("\n").map((issue, index) => (
                      <li key={`${issue}-${index}`}>{issue}</li>
                    ))}
                  </ul>
                ) : null}
                {task.verification.sessionID ? (
                  <button
                    className="button button--text button--small"
                    onClick={() =>
                      onTranscript(task.verification.sessionID!, `Verifier · ${task.title}`)
                    }
                  >
                    <Icon name="external" size={16} />
                    Verifier transcript
                  </button>
                ) : null}
              </section>
            ) : null}
          </div>

          <aside className="job-grid__side">
            {task.summary ? (
              <section className="card">
                <header className="card__head">
                  <h2 className="card__title">Outcome</h2>
                  {task.verification.status !== "skipped" ? (
                    <span
                      className={`status-chip status-chip--${statusTone(task.verification.status)}`}
                    >
                      Verifier {statusLabel(task.verification.status)}
                    </span>
                  ) : null}
                </header>
                <MarkdownText text={task.summary} className="body-copy" />
                {finished && followUpTargets.length > 0 ? (
                  <div className="card__actions">
                    <button
                      className="button button--text button--small"
                      onClick={() => onFollowUpOpen()}
                      disabled={followUpDisabled}
                      title={
                        followUpBlockedTitle ??
                        "Continue the latest session with a steering message"
                      }
                    >
                      <Icon name="message" size={16} />
                      Follow up
                    </button>
                  </div>
                ) : null}
              </section>
            ) : null}

            {worktree ? (
              <section className="card">
                <header className="card__head">
                  <h2 className="card__title">Changes</h2>
                  <span className="card__meta">
                    {worktree.branch} → {worktree.baseBranch}
                  </span>
                </header>
                {worktree.diffFiles != null ? (
                  <p className="body-copy">
                    {plural(worktree.diffFiles, "file")} · +
                    {worktree.diffAdditions ?? 0} −{worktree.diffDeletions ?? 0}
                  </p>
                ) : null}
                <p className="body-copy">
                  {reverted
                    ? `Merge reverted in ${worktree.baseBranch}${
                        worktree.revertedCommit
                          ? ` at ${worktree.revertedCommit.slice(0, 8)}`
                          : ""
                      }`
                    : worktree.status === "merged"
                      ? `Merged into ${worktree.baseBranch}`
                      : worktree.status === "expired"
                        ? task.error ?? "Expired worktree — Relay removed the worktree"
                        : worktree.error
                          ? `Left unmerged for review — ${worktree.error}`
                          : worktree.status === "failed"
                            ? "Left unmerged for review"
                            : review
                              ? "Committed on the job branch and waiting for approval"
                              : "Worktree active"}
                </p>
                <div className="card__actions">
                  <button
                    className="button button--tonal"
                    onClick={() => setDiffOpen(true)}
                  >
                    <Icon name="git" size={18} />
                    View changes
                  </button>
                  {merged && !reverted && onRevert ? (
                    <button
                      className="button button--outlined"
                      onClick={onRevert}
                      title="Revert this job's merge commit in the checked-out base branch"
                    >
                      <Icon name="retry" size={16} />
                      Revert merge
                    </button>
                  ) : null}
                </div>
                {!merged && worktree.status !== "expired" && (onOpenPr || task.pullRequest) ? (
                  <div className="pr-panel">
                    {task.pullRequest ? (
                      <div className="pr-panel__status">
                        <a
                          className="button button--outlined button--small"
                          href={task.pullRequest.url}
                          target="_blank"
                          rel="noreferrer"
                        >
                          <Icon name="external" size={14} />
                          Pull request #{task.pullRequest.number}
                        </a>
                        <span className="pr-panel__checks">
                          {task.pullRequest.checks.length === 0
                            ? "No checks reported yet"
                            : `${task.pullRequest.checks.filter((check) => check.state === "SUCCESS").length} passed · ${
                                task.pullRequest.checks.filter((check) =>
                                  ["FAILURE", "ERROR", "TIMED_OUT", "ACTION_REQUIRED", "CANCELLED"].includes(
                                    check.state,
                                  ),
                                ).length
                              } failed · ${
                                task.pullRequest.checks.filter(
                                  (check) =>
                                    !["SUCCESS", "FAILURE", "ERROR", "TIMED_OUT", "ACTION_REQUIRED", "CANCELLED"].includes(
                                      check.state,
                                    ),
                                ).length
                              } pending`}
                        </span>
                      </div>
                    ) : null}
                    <div className="card__actions">
                      {onOpenPr && !reverted ? (
                        <button
                          className="button button--outlined button--small"
                          onClick={onOpenPr}
                          disabled={
                            !githubStatus?.available || !githubStatus?.authenticated
                          }
                          title={
                            githubStatus?.error ??
                            (task.pullRequest
                              ? "Push the job branch and refresh its draft pull request"
                              : "Push the job branch and open a draft pull request")
                          }
                        >
                          <Icon name="git" size={16} />
                          {task.pullRequest ? "Push branch" : "Open draft PR"}
                        </button>
                      ) : null}
                      {task.pullRequest && onRefreshPr ? (
                        <button
                          className="button button--text button--small"
                          onClick={onRefreshPr}
                        >
                          Refresh checks
                        </button>
                      ) : null}
                      {task.pullRequest && onSyncPr ? (
                        <button
                          className="button button--text button--small"
                          onClick={onSyncPr}
                          disabled={active || queued}
                          title="Send failing checks and new review comments to the job session"
                        >
                          Send PR feedback
                        </button>
                      ) : null}
                    </div>
                    {githubStatus && (!githubStatus.available || !githubStatus.authenticated) ? (
                      <p className="section-note">{githubStatus.error}</p>
                    ) : null}
                  </div>
                ) : null}
              </section>
            ) : null}

            <TokenUsageCard task={task} onTranscript={onTranscript} />

            <section className="card">
              <header className="card__head">
                <h2 className="card__title">Event log</h2>
                <span className="card__meta">{plural(task.logs.length, "event")}</span>
              </header>
              <div className="log-list">
                {[...task.logs].reverse().map((log) => (
                  <div key={log.id} className={`log log--${log.level}`}>
                    <span className="log__dot" />
                    <span className="log__body">
                      <span className="log__message">{log.message}</span>
                      <span className="log__meta">
                        <span className="log__time">{formatClock(log.at)}</span>
                        {log.sessionID ? (
                          <button
                            className="log__session"
                            onClick={() =>
                              onTranscript(
                                log.sessionID!,
                                `Session ${shortID(log.sessionID ?? null)}`,
                              )
                            }
                            aria-label="Open session transcript"
                            title="Open session transcript"
                          >
                            <Icon name="external" size={14} />
                            Session
                          </button>
                        ) : null}
                      </span>
                    </span>
                  </div>
                ))}
                {task.logs.length === 0 ? (
                  <div className="log log--muted">
                    <span className="log__dot" />
                    <span className="log__body">No events yet.</span>
                  </div>
                ) : null}
              </div>
            </section>
          </aside>
        </div>
      </div>

      <ForkSheet
        open={forkOpen}
        task={task}
        canStartNow={Boolean(projectReady) && !jobSlotsFull}
        startNowHint={
          !projectReady
            ? "Connect OpenCode and choose a project first"
            : jobSlotsFull
              ? "All job slots are busy. Add the fork to the queue instead."
              : undefined
        }
        onClose={() => setForkOpen(false)}
        onSubmit={onFork}
      />

      <RetrySheet
        open={retryStartNow !== null}
        task={task}
        startNow={retryStartNow ?? false}
        onClose={() => setRetryStartNow(null)}
        onSubmit={(mode, continueSessions) => onRetry(retryStartNow ?? false, mode, continueSessions)}
      />

      <JobDiffSheet
        open={diffOpen}
        taskID={task.id}
        title={task.title}
        onClose={() => setDiffOpen(false)}
      />
    </section>
  )
}

function TokenUsageCard({
  task,
  onTranscript,
}: {
  task: Task
  onTranscript: (sessionID: string, title: string) => void
}) {
  if (!task.startedAt && tokenUsageTotal(task.tokens) === 0) return null

  interface UsageRow {
    key: string
    label: string
    tokens: Task["tokens"]
    cost: number
    sessionID: string | null
    model?: ModelChoice | null
  }
  const rows: UsageRow[] = []
  if (task.reconUsage) {
    rows.push({
      key: "recon",
      label: "Project scan",
      tokens: task.reconUsage.tokens,
      cost: task.reconUsage.cost,
      sessionID: null,
      model: task.reconUsage.model ?? null,
    })
  }
  if (task.harnessUsage) {
    rows.push({
      key: "harness",
      label: "Harness",
      tokens: task.harnessUsage.tokens,
      cost: task.harnessUsage.cost,
      sessionID: task.harnessSessionID,
      model: task.harnessUsage.model ?? null,
    })
  }
  for (const subtask of task.subtasks) {
    if (tokenUsageTotal(subtask.tokens) === 0 && subtask.cost === 0) continue
    rows.push({
      key: `subtask-${subtask.id}`,
      label: `${subtask.id} · ${subtask.title}`,
      tokens: subtask.tokens,
      cost: subtask.cost,
      sessionID: subtask.sessionID,
      model: subtask.model ?? null,
    })
  }
  for (const followUp of task.followUps ?? []) {
    if (tokenUsageTotal(followUp.tokens) === 0 && followUp.cost === 0) continue
    rows.push({
      key: `follow-up-${followUp.id}`,
      label: `Follow-up · ${followUp.source}`,
      tokens: followUp.tokens,
      cost: followUp.cost,
      sessionID: followUp.sessionID,
      model: followUp.model ?? null,
    })
  }
  if (
    tokenUsageTotal(task.verification.tokens) > 0 ||
    task.verification.cost > 0 ||
    task.verification.sessionID
  ) {
    rows.push({
      key: "verification",
      label: "Verification",
      tokens: task.verification.tokens,
      cost: task.verification.cost,
      sessionID: task.verification.sessionID,
      model: task.verification.model ?? null,
    })
  }

  const total = tokenUsageTotal(task.tokens)
  const breakdown = tokenBreakdown(task.tokens)
  return (
    <section className="card">
      <header className="card__head">
        <h2 className="card__title">Token usage</h2>
        <span className="card__meta">
          {total > 0 ? `${formatTokens(task.tokens)} tokens` : "No usage yet"}
        </span>
      </header>
      {rows.length === 0 && total === 0 ? (
        <p className="card__empty">
          Token usage appears here while sessions run and is kept per session.
        </p>
      ) : (
        <>
          <div className="usage-total">
            <span className="usage-total__count">
              {formatTokens(task.tokens)} tokens
            </span>
            {task.cost > 0 ? (
              <span className="usage-total__cost">{formatCost(task.cost)}</span>
            ) : null}
          </div>
          {breakdown ? <p className="usage-total__breakdown">{breakdown}</p> : null}
          <div className="usage-list">
            {rows.map((row) => (
              <div className="usage-row" key={row.key}>
                <span className="usage-row__body">
                  <span className="usage-row__label" title={row.label}>
                    {row.label}
                  </span>
                  {modelLabel(row.model) ? (
                    <span className="usage-row__model" title={modelLabel(row.model)}>
                      {modelLabel(row.model)}
                    </span>
                  ) : null}
                  <span className="usage-row__meta">
                    {tokenUsageTotal(row.tokens) > 0
                      ? `${formatTokens(row.tokens)} tok`
                      : "0 tok"}
                    {tokenBreakdown(row.tokens)
                      ? ` · ${tokenBreakdown(row.tokens)}`
                      : ""}
                  </span>
                </span>
                <span className="usage-row__side">
                  {row.cost > 0 ? (
                    <span className="usage-row__cost">{formatCost(row.cost)}</span>
                  ) : null}
                  {row.sessionID ? (
                    <button
                      className="usage-row__session"
                      onClick={() =>
                        onTranscript(row.sessionID!, `${row.label} · ${task.title}`)
                      }
                      aria-label={`Open ${row.label} transcript`}
                      title="Open session transcript"
                    >
                      <Icon name="external" size={14} />
                      Session
                    </button>
                  ) : null}
                </span>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  )
}

function Track({
  task,
  verifyEnabled,
  now,
}: {
  task: Task
  verifyEnabled: boolean
  now: number
}) {
  const planState = task.plan
    ? "good"
    : task.quickShot
      ? task.status === "done"
        ? "good"
        : task.status === "failed" || task.status === "cancelled"
          ? "bad"
          : task.status === "running"
            ? "live"
            : "idle"
      : task.status === "planning"
        ? "live"
        : task.status === "failed"
          ? "bad"
          : "idle"
  const done = task.subtasks.filter((subtask) => subtask.status === "done").length
  const failed = task.subtasks.some((subtask) => subtask.status === "failed")
  const running = task.subtasks.some((subtask) => subtask.status === "running")
  const dispatchState =
    task.subtasks.length === 0
      ? task.status === "running"
        ? "live"
        : "idle"
      : failed
        ? "bad"
        : running
          ? "live"
          : done === task.subtasks.length
            ? "good"
            : "idle"
  const verifyState =
    task.verification.status === "running"
      ? "live"
      : task.verification.status === "passed"
        ? "good"
        : task.verification.status === "failed"
          ? "bad"
          : "idle"
  const elapsed = task.startedAt
    ? formatDuration(task.startedAt, task.finishedAt ?? (ACTIVE.includes(task.status) ? now : null))
    : null

  return (
    <section className="card track-card">
      <header className="card__head">
        <h2 className="card__title">Pipeline</h2>
        <span className="card__meta">{elapsed ?? "Not started"}</span>
      </header>
      <div className="track" aria-label="Job progress">
        <Stage
          index="1"
          label={task.quickShot ? "Quick shot" : "Inspect"}
          detail={
            task.quickShot
              ? "Direct prompt"
              : task.plan
                ? `${task.plan.subtasks.length} planned`
                : "Repo + brief"
          }
          state={
            planState === "good"
              ? "Done"
              : planState === "live"
                ? "Running"
                : planState === "bad"
                  ? "Blocked"
                  : "Waiting"
          }
          tone={planState as TrackTone}
          icon="scan"
        />
        <Stage
          index="2"
          label={task.quickShot ? "Response" : "Dispatch"}
          detail={
            task.subtasks.length
              ? `${done}/${task.subtasks.length} complete`
              : task.quickShot
                ? "Awaiting prompt"
                : "Awaiting plan"
          }
          state={
            dispatchState === "good"
              ? "Done"
              : dispatchState === "live"
                ? "Running"
                : dispatchState === "bad"
                  ? "Failed"
                  : "Waiting"
          }
          tone={dispatchState as TrackTone}
          icon="layers"
        />
        <Stage
          index="3"
          label="Verify"
          detail={
            task.quickShot && !task.plan
              ? "Skipped"
              : task.verification.status === "skipped"
                ? task.status === "failed" || task.status === "cancelled"
                  ? "Skipped"
                  : verifyEnabled
                    ? "Pending"
                    : "Disabled"
                : statusLabel(task.verification.status)
          }
          state={
            verifyState === "good"
              ? "Passed"
              : verifyState === "live"
                ? "Running"
                : verifyState === "bad"
                  ? "Failed"
                  : "Waiting"
          }
          tone={verifyState as TrackTone}
          icon="check-circle"
        />
      </div>
    </section>
  )
}

type TrackTone = "good" | "live" | "bad" | "idle"

function Stage({
  index,
  label,
  detail,
  state,
  tone,
  icon,
}: {
  index: string
  label: string
  detail: string
  state: string
  tone: TrackTone
  icon: IconName
}) {
  return (
    <div className={`stage stage--${tone}`}>
      <span className="stage__index">{index}</span>
      <span className="stage__icon">
        <Icon
          name={icon}
          size={22}
          className={tone === "live" ? "spin-slow" : ""}
        />
      </span>
      <span className="stage__text">
        <span className="stage__label">{label}</span>
        <span className="stage__detail">{detail}</span>
      </span>
      <span className={`stage__state stage__state--${tone}`}>{state}</span>
      {tone === "live" ? <span className="stage__wave" aria-hidden="true" /> : null}
    </div>
  )
}

function ConnectionBanner({
  state,
  onSettings,
}: {
  state: AppState
  onSettings: () => void
}) {
  if (state.connection.ok) return null
  return (
    <div className="banner banner--error" role="alert">
      <div className="banner__head">
        <span className="banner__icon">
          <Icon name="alert" size={22} />
        </span>
        <div className="banner__body">
          <strong>OpenCode is not reachable</strong>
          <p>{state.connection.error ?? "Check the service URL and try again."}</p>
        </div>
        <button className="button button--outlined button--small" onClick={onSettings}>
          Open settings
        </button>
      </div>
    </div>
  )
}

function GitInitBanner({
  preview,
  onInitGit,
}: {
  preview?: GitInitPreview | null
  onInitGit?: () => void
}) {
  if (!preview?.needed) return null
  return (
    <div className="banner banner--warning" role="status">
      <div className="banner__head">
        <span className="banner__icon">
          <Icon name="git" size={22} />
        </span>
        <div className="banner__body">
          <strong>This folder is not a Git repository</strong>
          <p>
            Relay needs Git before it can isolate a job or create a branch. Review the files
            that an initial commit would include before continuing.
          </p>
        </div>
        {onInitGit ? (
          <button className="button button--outlined button--small" onClick={onInitGit}>
            Initialize Git…
          </button>
        ) : null}
      </div>
    </div>
  )
}

function ProjectBanner({ onSettings }: { onSettings: () => void }) {
  return (
    <div className="banner banner--warning" role="alert">
      <div className="banner__head">
        <span className="banner__icon">
          <Icon name="folder" size={22} />
        </span>
        <div className="banner__body">
          <strong>Choose a project folder</strong>
          <p>Jobs need a repository before the harness can inspect it or dispatch agents.</p>
        </div>
        <button className="button button--outlined button--small" onClick={onSettings}>
          Choose folder
        </button>
      </div>
    </div>
  )
}

function EmptyState({
  state,
  onNew,
  onSettings,
  onProjects,
  onProject,
}: {
  state: AppState
  onNew: () => void
  onSettings: () => void
  onProjects: () => void
  onProject: (path: string) => void
}) {
  const hasProject = Boolean(state.settings.projectPath)

  return (
    <div className="empty">
      <div className="empty__copy">
        <h1 className="empty__title">
          {hasProject ? "Queue the next piece of work." : "Give Relay a project."}
        </h1>
        <p className="empty__lede">
          {hasProject
            ? "Relay inspects the repository once, decomposes each job into dependency-aware subtasks, and runs them as OpenCode sessions until the queue is empty."
            : "Relay is a local dispatch queue for OpenCode. Choose a repository and it attaches a cached project brief to every agent it launches."}
        </p>

        {!hasProject && state.projects.length > 0 ? (
          <div className="empty__recent">
            <h2 className="empty__recent-title">Continue a project</h2>
            {state.projects.slice(0, 3).map((project) => (
              <button
                key={project.path}
                className="empty__recent-row"
                onClick={() => onProject(project.path)}
              >
                <span className="empty__recent-icon">
                  <Icon name="folder" size={20} />
                </span>
                <span className="empty__recent-main">
                  <strong>
                    {project.path.split(/[\\/]/).filter(Boolean).at(-1) ?? project.path}
                  </strong>
                  <span>{project.path}</span>
                </span>
                <span className="empty__recent-meta">
                  {project.queued} queued · {project.done} done
                </span>
                <Icon name="chevron-right" size={16} />
              </button>
            ))}
          </div>
        ) : null}

        <div className="empty__actions">
          {hasProject ? (
            <>
              <button className="button button--filled" onClick={onNew}>
                <Icon name="plus" size={18} />
                New job
              </button>
              <button className="button button--outlined" onClick={onSettings}>
                <Icon name="settings" size={18} />
                Settings
              </button>
            </>
          ) : (
            <>
              <button className="button button--filled" onClick={onProjects}>
                <Icon name="folder" size={18} />
                Choose project
              </button>
              <button className="button button--outlined" onClick={onSettings}>
                <Icon name="settings" size={18} />
                Settings
              </button>
            </>
          )}
        </div>
        <p className="empty__note">
          {!state.connection.ok
            ? "OpenCode is offline. Relay keeps the queue; fix the connection before starting."
            : hasProject
              ? "Shortcut: press N to add a job from anywhere."
              : "OpenCode is connected. Choose a folder to begin."}
        </p>
      </div>

      <div className="empty__scene" aria-hidden="true">
        <div className="relay-map">
          <div className="relay-node relay-node--first">
            <span className="relay-node__icon">
              <Icon name="scan" size={24} />
            </span>
            <span className="relay-node__label">Inspect</span>
            <span className="relay-node__detail">Cached brief</span>
          </div>
          <span className="relay-link" />
          <div className="relay-node relay-node--second">
            <span className="relay-node__icon">
              <Icon name="layers" size={24} />
            </span>
            <span className="relay-node__label">Dispatch</span>
            <span className="relay-node__detail">Parallel agents</span>
          </div>
          <span className="relay-link" />
          <div className="relay-node relay-node--third">
            <span className="relay-node__icon">
              <Icon name="check-circle" size={24} />
            </span>
            <span className="relay-node__label">Verify</span>
            <span className="relay-node__detail">Fresh session</span>
          </div>
        </div>
        <div className="relay-map__caption">Repository → plan → dispatch → verified</div>
      </div>
    </div>
  )
}
