import { useCallback, useEffect, useRef, useState } from "react"
import type { CSSProperties } from "react"
import type {
  AppState,
  AttachmentInput,
  ForkTaskInput,
  GitInitPreview,
  GithubStatus,
  InquiryAnswer,
  Task,
  TaskEffort,
  TaskMode,
  WorktreeMode,
} from "../shared/types"
import { api } from "./api"
import {
  cycledProjectPath,
  sameProjectPaths,
  shortcutForKey,
  type ProjectCycleDirection,
} from "./lib/shortcuts"
import { useNow } from "./lib/useNow"
import { attentionNotification, taskTransitionNotification } from "./lib/notifications"
import {
  browserManualStorage,
  manualShowOnStartup,
  markManualSeen,
  setManualShowOnStartup,
  shouldAutoShowManual,
} from "./lib/manual"
import { manualSectionById } from "./manual/content"
import { AnalyticsSheet } from "./components/AnalyticsSheet"
import { FollowUpSheet } from "./components/FollowUpSheet"
import { ManualSheet } from "./components/ManualSheet"
import { NewTaskSheet } from "./components/NewTaskSheet"
import { BulkAddSheet } from "./components/BulkAddSheet"
import { ConfirmDialog } from "./components/ConfirmDialog"
import { ProjectSwitcher } from "./components/ProjectSwitcher"
import { QueuePanel } from "./components/QueuePanel"
import { SettingsSheet } from "./components/SettingsSheet"
import { TaskDetail } from "./components/TaskDetail"
import {
  DEFAULT_HEIGHT as TERMINAL_DEFAULT_HEIGHT,
  TerminalPanel,
  clampTerminalHeight,
} from "./components/TerminalPanel"
import { Toasts, type ToastItem } from "./components/Toasts"
import { Topbar } from "./components/Topbar"
import { TranscriptSheet } from "./components/TranscriptSheet"
import { UpdatePrompt } from "./components/UpdatePrompt"
import { Icon } from "./components/Icon"

const ACTIVE_STATUSES = ["planning", "running", "reviewing"]
const TERMINAL_BAR_HEIGHT = 26

function storedTerminalOpen(): boolean {
  try {
    return window.localStorage.getItem("relay-terminal-open") === "1"
  } catch {
    return false
  }
}

function validatedManualTopic(topic: unknown): string | null {
  return typeof topic === "string" && manualSectionById(topic) ? topic : null
}

function storedTerminalHeight(): number {
  try {
    const value = Number(window.localStorage.getItem("relay-terminal-height"))
    return Number.isFinite(value) && value > 0
      ? clampTerminalHeight(value)
      : TERMINAL_DEFAULT_HEIGHT
  } catch {
    return TERMINAL_DEFAULT_HEIGHT
  }
}

export default function App() {
  const [state, setState] = useState<AppState | null>(null)
  const [bootError, setBootError] = useState<string | null>(null)
  const [live, setLive] = useState(false)
  const [selectedID, setSelectedID] = useState<string | null>(null)
  const [newOpen, setNewOpen] = useState(false)
  const [bulkAddOpen, setBulkAddOpen] = useState(false)
  const [editingTask, setEditingTask] = useState<Task | null>(null)
  const [quickShotPreset, setQuickShotPreset] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [projectsOpen, setProjectsOpen] = useState(false)
  const [manualOpen, setManualOpen] = useState(false)
  const [analyticsOpen, setAnalyticsOpen] = useState(false)
  const [jobSearchOpen, setJobSearchOpen] = useState(false)
  const [manualTopic, setManualTopic] = useState<string | null>(null)
  const [showOnStartup, setShowOnStartup] = useState(() =>
    manualShowOnStartup(browserManualStorage()),
  )
  const [deleteTarget, setDeleteTarget] = useState<Task | null>(null)
  const [gitInitPreview, setGitInitPreview] = useState<GitInitPreview | null>(null)
  const [gitInitConfirmOpen, setGitInitConfirmOpen] = useState(false)
  const [gitInitBusy, setGitInitBusy] = useState(false)
  const [githubStatus, setGithubStatus] = useState<GithubStatus | null>(null)
  const [transcript, setTranscript] = useState<{ sessionID: string; title: string } | null>(null)
  const [followUpOpen, setFollowUpOpen] = useState(false)
  const [followUpSessionID, setFollowUpSessionID] = useState<string | null>(null)
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const [terminalOpen, setTerminalOpen] = useState(storedTerminalOpen)
  const [terminalHeight, setTerminalHeight] = useState(storedTerminalHeight)
  const seenWarnings = useRef(new Set<string>())
  const previousTasks = useRef(new Map<string, { status: Task["status"] }>())
  const previousAttention = useRef<{ permissions: number; inquiries: number } | null>(null)
  const projectCycleRef = useRef<string[] | null>(null)
  const manualAutoOpenRef = useRef(false)
  const manualOpenRef = useRef(false)
  const now = useNow(1000)

  function notify(kind: ToastItem["kind"], message: string) {
    const id = crypto.randomUUID()
    setToasts((current) => [...current, { id, kind, message }].slice(-4))
    window.setTimeout(() => {
      setToasts((current) => current.filter((toast) => toast.id !== id))
    }, kind === "error" ? 7000 : 4000)
  }

  function openManual(topic: string | null) {
    manualOpenRef.current = true
    setManualTopic(topic)
    setManualOpen(true)
  }

  function handleShowOnStartupChange(next: boolean) {
    setManualShowOnStartup(browserManualStorage(), next)
    setShowOnStartup(next)
  }

  async function load() {
    try {
      const next = await api.state()
      setState(next)
      setBootError(null)
    } catch (caught) {
      setBootError(caught instanceof Error ? caught.message : "Cannot reach the Relay server")
    }
  }

  useEffect(() => {
    void load()
  }, [])

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const sheet = params.get("sheet") ?? window.location.hash.replace(/^#/, "")
    if (sheet === "settings") setSettingsOpen(true)
    if (sheet === "projects") setProjectsOpen(true)
    if (sheet === "new") setNewOpen(true)
    if (sheet === "manual") openManual(validatedManualTopic(params.get("manual")))
    if (sheet === "analytics") setAnalyticsOpen(true)
  }, [])

  useEffect(() => {
    manualOpenRef.current = manualOpen
  }, [manualOpen])

  useEffect(() => {
    if (!state || manualAutoOpenRef.current) return
    manualAutoOpenRef.current = true
    const storage = browserManualStorage()
    if (!shouldAutoShowManual(storage)) return
    markManualSeen(storage)
    if (!manualOpenRef.current) openManual(null)
  }, [state])

  useEffect(() => {
    const onOpenManual = (event: Event) => {
      const topic = (event as CustomEvent).detail?.topic
      openManual(validatedManualTopic(topic))
    }
    window.addEventListener("relay:open-manual", onOpenManual)
    return () => window.removeEventListener("relay:open-manual", onOpenManual)
  }, [])

  useEffect(() => {
    try {
      window.localStorage.setItem(
        "relay-terminal-open",
        terminalOpen ? "1" : "0",
      )
      window.localStorage.setItem(
        "relay-terminal-height",
        String(terminalHeight),
      )
    } catch {
      return
    }
  }, [terminalOpen, terminalHeight])

  const toggleTerminal = useCallback(() => {
    setTerminalOpen((current) => !current)
  }, [])

  useEffect(() => {
    const source = new EventSource("/api/events")
    source.onopen = () => {
      setLive(true)
      setBootError(null)
    }
    source.onmessage = (event) => {
      try {
        setState(JSON.parse(event.data) as AppState)
      } catch {
        notify("error", "Received an invalid update from the server")
      }
    }
    source.onerror = () => setLive(false)
    return () => source.close()
  }, [])

  useEffect(() => {
    if (!state) return
    for (const task of state.tasks) {
      const warning = task.worktree?.warning
      if (!warning) continue
      const key = `${task.id}:${task.startedAt ?? 0}:${warning}`
      if (seenWarnings.current.has(key)) continue
      seenWarnings.current.add(key)
      notify("warning", warning)
    }
  }, [state])

  useEffect(() => {
    const timer = window.setInterval(() => {
      void api.health().catch(() => undefined)
    }, 45_000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    const controls = window.relayWindow
    if (!controls) return
    return controls.onFocusTask((payload) => {
      if (payload.projectPath && payload.projectPath !== state?.settings.projectPath) {
        void api.updateSettings({ projectPath: payload.projectPath }).then((next) => {
          setState(next)
          if (payload.jobID) setSelectedID(payload.jobID)
        }).catch(() => undefined)
        return
      }
      if (payload.jobID) setSelectedID(payload.jobID)
    })
  }, [state?.settings.projectPath])

  useEffect(() => {
    if (!state) return
    const controls = window.relayWindow
    const activeCount = state.tasks.filter((task) =>
      ["planning", "running", "reviewing"].includes(task.status),
    ).length
    const attentionCount =
      state.pendingPermissions.length +
      state.pendingInquiries.length +
      state.tasks.filter((task) => task.status === "review" || task.status === "failed").length
    const running = state.tasks.find((task) =>
      ["planning", "running", "reviewing"].includes(task.status),
    )
    const review = state.tasks.find((task) => task.status === "review")
    controls?.setTrayState({
      active: activeCount,
      attention: attentionCount,
      label: running
        ? `Running #${String(running.seq).padStart(2, "0")} ${running.title}`
        : review
          ? `#${String(review.seq).padStart(2, "0")} is ready for review`
          : "Ready",
    })

    const previous = previousTasks.current
    if (previousAttention.current === null) {
      previousAttention.current = {
        permissions: state.pendingPermissions.length,
        inquiries: state.pendingInquiries.length,
      }
    } else {
      const blocker = attentionNotification(
        previousAttention.current.permissions,
        previousAttention.current.inquiries,
        state.pendingPermissions.length,
        state.pendingInquiries.length,
      )
      if (blocker) controls?.notify({ ...blocker, projectPath: state.settings.projectPath })
      previousAttention.current = {
        permissions: state.pendingPermissions.length,
        inquiries: state.pendingInquiries.length,
      }
    }
    for (const task of state.tasks) {
      const change = taskTransitionNotification(previous.get(task.id), task)
      if (change) {
        controls?.notify({ ...change, projectPath: state.settings.projectPath })
      }
    }
    previousTasks.current = new Map(state.tasks.map((task) => [task.id, { status: task.status }]))
  }, [state])

  useEffect(() => {
    if (!state) return
    if (selectedID && state.tasks.some((task) => task.id === selectedID)) return
    const active = state.tasks.find((task) => ACTIVE_STATUSES.includes(task.status))
    setSelectedID(active?.id ?? state.tasks[0]?.id ?? null)
  }, [state, selectedID])

  const selectedTask = state?.tasks.find((task) => task.id === selectedID) ?? null

  useEffect(() => {
    setFollowUpOpen(false)
    setFollowUpSessionID(null)
  }, [selectedID])

  function openFollowUp(sessionID?: string) {
    setFollowUpSessionID(sessionID ?? null)
    setFollowUpOpen(true)
  }

  async function run<T>(work: () => Promise<T>, success?: string): Promise<T | null> {
    try {
      const result = await work()
      if (success) notify("success", success)
      return result
    } catch (caught) {
      notify("error", caught instanceof Error ? caught.message : "Request failed")
      return null
    }
  }

  async function createOrUpdateTask(
    title: string,
    brief: string,
    startNow: boolean,
    effort: TaskEffort,
    mode: TaskMode,
    attachments: AttachmentInput[],
    removedAttachmentIDs: string[],
  ) {
    if (editingTask) {
      const next = await api.updateTask(editingTask.id, {
        title,
        brief,
        attachments,
        removeAttachmentIDs: removedAttachmentIDs,
        effort,
        mode,
        quickShot: mode === "ask",
      })
      setState(next)
      notify("success", "Job updated")
      return
    }
    const result = await api.createTask({
      title,
      brief,
      startNow,
      effort,
      mode,
      quickShot: mode === "ask",
      attachments,
    })
    setState(result.state)
    setSelectedID(result.taskID)
    const created = result.state.tasks.find((task) => task.id === result.taskID)
    notify(
      "success",
      created && created.status !== "queued"
        ? "Job started"
        : "Job added to the queue",
    )
  }

  function requestDelete(task: Task) {
    setDeleteTarget(task)
  }

  async function confirmDelete() {
    const task = deleteTarget
    if (!task) return
    setDeleteTarget(null)
    const next = await run(() => api.deleteTask(task.id))
    if (next) {
      setState(next)
      setSelectedID(null)
    }
  }

  async function cancelTask(task: Task) {
    const next = await run(() => api.cancelTask(task.id), "Cancellation requested")
    if (next) setState(next)
  }

  async function followUpTask(
    task: Task,
    sessionID: string,
    text: string,
    quickShot: boolean,
    attachments: AttachmentInput[],
    createWorktree: boolean,
  ) {
    const next = await api.followUpTask(
      task.id,
      sessionID,
      text,
      quickShot,
      attachments,
      createWorktree,
    )
    setState(next)
    notify("success", "Follow-up sent")
  }

  async function addBulkJobs(prompts: string[]) {
    let nextState: AppState | null = null
    for (const prompt of prompts) {
      const result = await api.createTask({
        brief: prompt,
        mode: "auto",
        quickShot: false,
      })
      nextState = result.state
    }
    if (nextState) setState(nextState)
    notify(
      "success",
      prompts.length === 1 ? "Added 1 job to the queue" : `Added ${prompts.length} jobs to the queue`,
    )
  }

  async function forkTask(task: Task, input: ForkTaskInput) {
    const result = await api.forkTask(task.id, input)
    setState(result.state)
    setSelectedID(result.taskID)
    const created = result.state.tasks.find((item) => item.id === result.taskID)
    notify(
      "success",
      created && created.status !== "queued" ? "Fork started" : "Fork added to queue",
    )
  }

  async function replyPermission(
    requestID: string,
    sessionID: string,
    decision: "once" | "always" | "reject",
  ) {
    const next = await run(() => api.replyPermission(requestID, sessionID, decision))
    if (next) setState(next)
  }

  async function replyInquiry(
    inquiryID: string,
    sessionID: string,
    answer: InquiryAnswer,
  ) {
    const next = await run(() => api.replyInquiry(inquiryID, sessionID, answer), "Answer sent")
    if (next) setState(next)
  }

  async function rescan() {
    const next = await run(() => api.rescan(), "Project rescan started")
    if (next) setState(next)
  }

  async function selectProject(path: string) {
    const alreadyLoaded = state?.projects.some((project) => project.path === path) ?? false
    const next = await run(
      () => api.updateSettings({ projectPath: path }),
      alreadyLoaded ? undefined : "Project loaded",
    )
    if (next) {
      setState(next)
      setSelectedID(null)
      setProjectsOpen(false)
    }
  }

  async function removeProject(path: string) {
    const next = await run(() => api.removeProject(path), "Project removed")
    if (next) setState(next)
  }

  const projectPath = state?.settings.projectPath ?? ""
  useEffect(() => {
    setGitInitPreview(null)
    setGitInitConfirmOpen(false)
    if (!projectPath) return
    let cancelled = false
    void api
      .gitInitPreview()
      .then((preview) => {
        if (!cancelled) setGitInitPreview(preview)
      })
      .catch(() => {
        if (!cancelled) setGitInitPreview(null)
      })
    void api
      .githubStatus()
      .then((status) => {
        if (!cancelled) setGithubStatus(status)
      })
      .catch(() => {
        if (!cancelled) setGithubStatus(null)
      })
    return () => {
      cancelled = true
    }
  }, [projectPath])

  async function initGitRepo() {
    if (gitInitBusy) return
    setGitInitBusy(true)
    const result = await run(() => api.initGitRepo(), "Git repository initialized")
    setGitInitBusy(false)
    if (!result) return
    setGitInitConfirmOpen(false)
    setState(result.state)
    setGitInitPreview({
      needed: false,
      files: [],
      totalFiles: 0,
      truncated: false,
      existingRepo: true,
      branch: null,
    })
  }

  function cycleProject(direction: ProjectCycleDirection) {
    if (!state || state.projects.length < 2) return
    const paths = state.projects.map((project) => project.path)
    let order = projectCycleRef.current
    if (!order || !sameProjectPaths(order, paths)) {
      order = paths
      projectCycleRef.current = order
    }
    const next = cycledProjectPath(order, state.settings.projectPath, direction)
    if (next) void selectProject(next)
  }

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const action = shortcutForKey(event)
      if (action === "toggle-terminal") {
        event.preventDefault()
        toggleTerminal()
        return
      }
      const modalOpen =
        newOpen ||
        settingsOpen ||
        projectsOpen ||
        manualOpen ||
        analyticsOpen ||
        transcript !== null ||
        deleteTarget !== null ||
        document.querySelector(".sheet-backdrop") !== null
      if (action) {
        if (modalOpen) return
        if (action === "search-jobs") {
          event.preventDefault()
          setJobSearchOpen(true)
        } else if (action === "new-job" || action === "new-quick-shot") {
          event.preventDefault()
          setEditingTask(null)
          setQuickShotPreset(action === "new-quick-shot")
          setNewOpen(true)
        } else {
          if (!state || state.projects.length < 2) return
          event.preventDefault()
          cycleProject(action === "next-project" ? 1 : -1)
        }
        return
      }
      const target = event.target as HTMLElement | null
      const typing =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT" ||
        target?.isContentEditable
      if (typing || event.metaKey || event.ctrlKey || event.altKey) return
      if (event.key.toLowerCase() === "n" && !modalOpen) {
        event.preventDefault()
        setEditingTask(null)
        setQuickShotPreset(false)
        setNewOpen(true)
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [
    state,
    newOpen,
    settingsOpen,
    projectsOpen,
    manualOpen,
    analyticsOpen,
    transcript,
    deleteTarget,
    toggleTerminal,
  ])

  function selectTask(id: string) {
    setSelectedID(id)
    if (window.matchMedia("(max-width: 860px)").matches) {
      window.setTimeout(() => {
        document.querySelector(".detail")?.scrollIntoView({ behavior: "smooth", block: "start" })
      }, 0)
    }
  }

  if (!state) {
    return (
      <div className="boot">
        <div className="boot__mark">
          <span />
          <span />
          <span />
        </div>
        <h1>{bootError ? "Relay server is offline" : "Opening Relay…"}</h1>
        {bootError ? <p>{bootError}</p> : null}
        {bootError ? (
          <button className="button button--primary" onClick={() => void load()}>
            <Icon name="retry" size={14} />
            Retry
          </button>
        ) : null}
      </div>
    )
  }

  const activeTaskIDs = new Set(state.tasks.map((task) => task.id))
  const activePermissions = state.pendingPermissions.filter(
    (item) => item.taskID !== null && activeTaskIDs.has(item.taskID),
  )
  const activeInquiries = state.pendingInquiries.filter((item) =>
    activeTaskIDs.has(item.taskID),
  )
  const activeJobs = state.tasks.filter((task) =>
    ACTIVE_STATUSES.includes(task.status),
  ).length
  const jobSlotsFull = activeJobs >= state.settings.maxConcurrentJobs
  const startNowDisabledReason = !state.settings.projectPath
    ? "Choose a project folder first"
    : !state.connection.ok
      ? "Connect OpenCode first"
      : jobSlotsFull
        ? "All job slots are busy. Add it to the queue instead."
        : undefined
  const transcriptFollowUpSessionID =
    transcript &&
    selectedTask &&
    (selectedTask.status === "done" ||
      selectedTask.status === "failed" ||
      selectedTask.status === "cancelled") &&
    selectedTask.subtasks.some((subtask) => subtask.sessionID === transcript.sessionID)
      ? transcript.sessionID
      : null

  return (
    <div
      className="app"
      style={
        {
          "--terminal-dock-offset": terminalOpen
            ? `${terminalHeight + TERMINAL_BAR_HEIGHT}px`
            : `${TERMINAL_BAR_HEIGHT}px`,
        } as CSSProperties
      }
    >
      <Topbar
        state={state}
        scanning={Boolean(state.project?.scanning)}
        onSettings={() => setSettingsOpen(true)}
        onProjects={() => setProjectsOpen(true)}
        onScan={() => void rescan()}
        onManual={() => openManual(null)}
        onAnalytics={() => setAnalyticsOpen(true)}
      />

      <main className={`layout${state.tasks.length === 0 ? " layout--empty" : ""}`}>
        <QueuePanel
          tasks={state.tasks}
          selectedID={selectedID}
          runner={state.runner}
          live={live}
          hasProject={Boolean(state.settings.projectPath)}
          autoRun={state.settings.autoRun}
          pendingPermissions={activePermissions.length}
          pendingInquiries={activeInquiries.length}
          pendingPermissionTaskIDs={[
            ...new Set(
              activePermissions
                .map((item) => item.taskID)
                .filter((id): id is string => Boolean(id)),
            ),
          ]}
          pendingInquiryTaskIDs={[...new Set(activeInquiries.map((item) => item.taskID))]}
          searchOpen={jobSearchOpen}
          onSearchOpenChange={setJobSearchOpen}
          now={now}
          onSelect={selectTask}
          onReviewPermissions={() => {
            const pendingTask = state.pendingPermissions.find((item) => item.taskID)
            if (pendingTask?.taskID) selectTask(pendingTask.taskID)
          }}
          onReviewInquiries={() => {
            const pendingTask = state.pendingInquiries.find((item) => item.taskID)
            if (pendingTask?.taskID) selectTask(pendingTask.taskID)
          }}
          onBulkAdd={() => setBulkAddOpen(true)}
          onNew={() => {
            setEditingTask(null)
            setQuickShotPreset(false)
            setNewOpen(true)
          }}
          onStart={() => void run(() => api.startQueue(), "Queue started").then((next) => next && setState(next))}
          onPause={() => void run(() => api.pauseQueue(), "Queue will pause after this job").then((next) => next && setState(next))}
          onMove={(ids) => void run(() => api.reorder(ids)).then((next) => next && setState(next))}
        />

        <TaskDetail
          state={state}
          task={selectedTask}
          now={now}
          onRun={() =>
            selectedTask &&
            void run(() => api.runTask(selectedTask.id), "Job started").then(
              (next) => next && setState(next),
            )
          }
          onRetry={async (startNow, worktree: WorktreeMode, continueSessions: boolean) => {
            if (!selectedTask) throw new Error("Job not found")
            const next = await api.retryTask(selectedTask.id, startNow, worktree, continueSessions)
            setState(next)
            notify("success", startNow ? "Job started again" : "Job queued again")
          }}
          onCancel={() => selectedTask && void cancelTask(selectedTask)}
          onFollowUpOpen={openFollowUp}
          onFork={(input) =>
            selectedTask
              ? forkTask(selectedTask, input)
              : Promise.reject(new Error("Job not found"))
          }
          onDelete={() => selectedTask && requestDelete(selectedTask)}
          onEdit={() => {
            setEditingTask(selectedTask)
            setQuickShotPreset(false)
            setNewOpen(true)
          }}
          onProjects={() => setProjectsOpen(true)}
          onProject={(path) => void selectProject(path)}
          onNew={() => {
            setEditingTask(null)
            setQuickShotPreset(false)
            setNewOpen(true)
          }}
          onSettings={() => setSettingsOpen(true)}
          onRescan={() => void rescan()}
          onTranscript={(sessionID, title) => setTranscript({ sessionID, title })}
          onPermission={(requestID, sessionID, decision) =>
            void replyPermission(requestID, sessionID, decision)
          }
          onInquiry={(inquiryID, sessionID, answer) =>
            void replyInquiry(inquiryID, sessionID, answer)
          }
          gitInitPreview={gitInitPreview?.needed ? gitInitPreview : null}
          onInitGit={() => setGitInitConfirmOpen(true)}
          onApprove={() =>
            selectedTask &&
            void run(
              () => api.landTask(selectedTask.id, "approve"),
              "Job approved and merged",
            ).then((next) => next && setState(next))
          }
          onReject={() =>
            selectedTask &&
            void run(
              () => api.landTask(selectedTask.id, "reject"),
              "Job rejected; branch kept for inspection",
            ).then((next) => next && setState(next))
          }
          githubStatus={githubStatus}
          onOpenPr={() =>
            selectedTask &&
            void run(
              () => api.openPullRequest(selectedTask.id),
              "Draft pull request opened",
            ).then((next) => next && setState(next))
          }
          onRefreshPr={() =>
            selectedTask &&
            void run(() => api.refreshPullRequestChecks(selectedTask.id)).then(
              (next) => next && setState(next),
            )
          }
          onSyncPr={() =>
            selectedTask &&
            void run(() => api.syncPullRequestFeedback(selectedTask.id)).then((result) => {
              if (!result) return
              setState(result.state)
              notify(
                result.sent ? "success" : "info",
                result.sent
                  ? "Sent pull request feedback to the job"
                  : result.message ?? "No new pull request feedback",
              )
            })
          }
          onRevert={() =>
            selectedTask &&
            void run(() => api.revertTask(selectedTask.id), "Merge reverted").then(
              (next) => next && setState(next),
            )
          }
          onBack={() => window.scrollTo({ top: 0, behavior: "smooth" })}
        />
      </main>

      <TerminalPanel
        open={terminalOpen}
        projectPath={state.settings.projectPath}
        height={terminalHeight}
        onToggle={toggleTerminal}
        onHeightChange={setTerminalHeight}
      />

      {state.settings.projectPath && state.tasks.length > 0 ? (
        <button
          className="fab"
          onClick={() => {
            setEditingTask(null)
            setQuickShotPreset(false)
            setNewOpen(true)
          }}
          aria-label="New job"
          title="New job (Ctrl+N) · Quick shot (Ctrl+Shift+N)"
        >
          <Icon name="plus" size={24} />
          <span className="fab__label">New job</span>
        </button>
      ) : null}

      <BulkAddSheet
        open={bulkAddOpen}
        onClose={() => setBulkAddOpen(false)}
        onSubmit={addBulkJobs}
      />

      <NewTaskSheet
        open={newOpen}
        task={editingTask}
        settings={state.settings}
        canStartNow={!startNowDisabledReason}
        startNowHint={startNowDisabledReason}
        quickShotPreset={quickShotPreset}
        onClose={() => {
          setNewOpen(false)
          setEditingTask(null)
          setQuickShotPreset(false)
        }}
        onSubmit={createOrUpdateTask}
      />

      <SettingsSheet
        open={settingsOpen}
        state={state}
        onClose={() => setSettingsOpen(false)}
        onSaved={(next) => {
          setState(next)
          notify("success", "Settings saved")
        }}
        onError={(message) => notify("error", message)}
      />

      <ProjectSwitcher
        open={projectsOpen}
        state={state}
        now={now}
        onClose={() => setProjectsOpen(false)}
        onSelect={(path) => void selectProject(path)}
        onRemove={(path) => void removeProject(path)}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={
          deleteTarget
            ? `Delete job ${String(deleteTarget.seq).padStart(2, "0")}?`
            : "Delete job?"
        }
        message={
          deleteTarget
            ? `“${deleteTarget.title}” will be removed from local history. OpenCode sessions are not deleted.`
            : ""
        }
        confirmLabel="Delete job"
        tone="danger"
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void confirmDelete()}
      />

      <ConfirmDialog
        open={gitInitConfirmOpen}
        title="Initialize Git for this project?"
        message={
          gitInitPreview
            ? `Relay will run git init on main and create one initial commit with ${
                gitInitPreview.totalFiles === 1
                  ? "1 file"
                  : `${gitInitPreview.totalFiles} files`
              } from this folder${
                gitInitPreview.files.length > 0
                  ? `, including: ${gitInitPreview.files.slice(0, 12).join(", ")}${
                      gitInitPreview.totalFiles > 12 ? ", ..." : ""
                    }`
                  : ""
              }. Files ignored by .gitignore are excluded, but unignored secrets or large files would be committed.`
            : "Relay will initialize a Git repository in this project folder."
        }
        confirmLabel={gitInitBusy ? "Initializing…" : "Initialize Git"}
        onClose={() => setGitInitConfirmOpen(false)}
        onConfirm={() => void initGitRepo()}
      />

      <FollowUpSheet
        open={followUpOpen}
        task={selectedTask}
        verifyEnabled={state.settings.verify}
        initialSessionID={followUpSessionID}
        onClose={() => {
          setFollowUpOpen(false)
          setFollowUpSessionID(null)
        }}
        onSubmit={(sessionID, text, quickShot, attachments, createWorktree) =>
          selectedTask
            ? followUpTask(selectedTask, sessionID, text, quickShot, attachments, createWorktree)
            : Promise.reject(new Error("Job not found"))
        }
      />

      <TranscriptSheet
        sessionID={transcript?.sessionID ?? null}
        title={transcript?.title ?? "Session transcript"}
        onFollowUp={
          transcriptFollowUpSessionID
            ? (sessionID) => {
                setTranscript(null)
                openFollowUp(sessionID)
              }
            : undefined
        }
        onClose={() => setTranscript(null)}
      />

      <ManualSheet
        open={manualOpen}
        topic={manualTopic}
        showOnStartup={showOnStartup}
        onShowOnStartupChange={handleShowOnStartupChange}
        onClose={() => setManualOpen(false)}
      />

      <AnalyticsSheet
        open={analyticsOpen}
        tasks={state.tasks}
        onClose={() => setAnalyticsOpen(false)}
      />

      <UpdatePrompt />

      <Toasts
        items={toasts}
        onDismiss={(id) =>
          setToasts((current) => current.filter((toast) => toast.id !== id))
        }
      />
    </div>
  )
}
