import { useEffect, useRef, useState } from "react"
import type { RunnerState, Task, TaskStatus } from "../../shared/types"
import {
  formatCost,
  formatDuration,
  formatRelative,
  formatTokens,
  statusLabel,
} from "../lib/format"
import { tokenUsageTotal } from "../../shared/usage"
import { DocsButton } from "./DocsButton"
import { Icon, type IconName } from "./Icon"
import { ScrambleText } from "./ScrambleText"

const ACTIVE: TaskStatus[] = ["queued", "planning", "running", "reviewing"]

function isActive(task: Task): boolean {
  return ACTIVE.includes(task.status)
}

function statusIcon(status: TaskStatus): IconName {
  if (status === "done") return "check"
  if (status === "failed") return "alert"
  if (status === "cancelled") return "stop"
  if (status === "planning" || status === "running" || status === "reviewing") {
    return "loader"
  }
  return "clock"
}

export function filterQueueTasks(tasks: Task[], query: string): Task[] {
  const normalized = (query ?? "").trim().toLowerCase()
  if (!normalized) return [...tasks]
  return tasks.filter((task) => {
    const seq = String(task.seq ?? "")
    const paddedSeq = seq.padStart(2, "0")
    return (
      (task.title ?? "").toLowerCase().includes(normalized) ||
      (task.brief ?? "").toLowerCase().includes(normalized) ||
      seq.includes(normalized) ||
      paddedSeq.includes(normalized)
    )
  })
}

export interface JobCardSelectionActions {
  setAppliedQuery: (value: string) => void
  setScrollTargetID: (taskID: string) => void
  onSelect: (taskID: string) => void
}

export function selectJobCard(taskID: string, actions: JobCardSelectionActions): void {
  actions.setAppliedQuery("")
  actions.setScrollTargetID(taskID)
  actions.onSelect(taskID)
}

export interface JobCardScrollTarget {
  scrollIntoView: (options: ScrollIntoViewOptions) => void
}

export function scrollJobCardIntoView(
  card: JobCardScrollTarget | null | undefined,
  clearScrollTarget: () => void,
): boolean {
  if (!card) return false
  card.scrollIntoView({ block: "nearest" })
  clearScrollTarget()
  return true
}

function statusToneClass(status: TaskStatus): string {
  if (status === "done") return "done"
  if (status === "failed") return "failed"
  if (status === "cancelled") return "cancelled"
  if (status === "planning" || status === "running" || status === "reviewing") {
    return "live"
  }
  return "queued"
}

interface QueuePanelProps {
  tasks: Task[]
  selectedID: string | null
  runner: RunnerState
  live: boolean
  hasProject: boolean
  autoRun: boolean
  pendingPermissions: number
  pendingInquiries: number
  searchOpen: boolean
  onSearchOpenChange: (open: boolean) => void
  now: number
  onSelect: (id: string) => void
  onNew: () => void
  onStart: () => void
  onPause: () => void
  onMove: (ids: string[]) => void
  onReviewPermissions: () => void
  onReviewInquiries: () => void
}

export function QueuePanel({
  tasks,
  selectedID,
  runner,
  live,
  hasProject,
  autoRun,
  pendingPermissions,
  pendingInquiries,
  searchOpen,
  onSearchOpenChange,
  now,
  onSelect,
  onNew,
  onStart,
  onPause,
  onMove,
  onReviewPermissions,
  onReviewInquiries,
}: QueuePanelProps) {
  const [tab, setTab] = useState<"active" | "history">("active")
  const [query, setQuery] = useState("")
  const [appliedQuery, setAppliedQuery] = useState("")
  const scrollTargetIDRef = useRef<string | null>(null)
  const cardRefs = useRef(new Map<string, HTMLDivElement | null>())
  const inputRef = useRef<HTMLInputElement>(null)
  const lastSelection = useRef("")
  const activeTasks = tasks.filter(isActive)
  const historyTasks = tasks.filter((task) => !isActive(task))
  const queued = activeTasks.filter((task) => task.status === "queued").length
  const activeRuns = tasks.filter(
    (task) =>
      task.status === "running" ||
      task.status === "planning" ||
      task.status === "reviewing",
  ).length
  const visible = filterQueueTasks(
    tab === "active" ? activeTasks : [...historyTasks].reverse(),
    appliedQuery,
  )
  const currentTask = tasks.find((task) => task.id === runner.currentTaskID) ?? null

  useEffect(() => {
    const task = tasks.find((item) => item.id === selectedID)
    if (!task) return
    const key = `${task.id}:${isActive(task)}`
    if (lastSelection.current === key) return
    lastSelection.current = key
    setTab(isActive(task) ? "active" : "history")
  }, [tasks, selectedID])

  useEffect(() => {
    const targetID = scrollTargetIDRef.current
    if (!targetID) return
    const card = cardRefs.current.get(targetID) ?? null
    scrollJobCardIntoView(card, () => {
      scrollTargetIDRef.current = null
    })
  }, [selectedID, tab, appliedQuery, visible])

  useEffect(() => {
    if (searchOpen) {
      inputRef.current?.focus()
    }
  }, [searchOpen])

  function closeSearch() {
    setQuery("")
    setAppliedQuery("")
    onSearchOpenChange(false)
  }

  const jobCardSelectionActions: JobCardSelectionActions = {
    setAppliedQuery,
    setScrollTargetID: (taskID) => {
      scrollTargetIDRef.current = taskID
    },
    onSelect,
  }

  function move(taskID: string, direction: -1 | 1) {
    const ids = activeTasks.map((task) => task.id)
    const index = ids.indexOf(taskID)
    const target = index + direction
    if (index === -1 || target < 0 || target >= ids.length) return
    const next = [...ids]
    const [item] = next.splice(index, 1)
    if (!item) return
    next.splice(target, 0, item)
    onMove([...next, ...historyTasks.map((task) => task.id)])
  }

  return (
    <aside className="queue" aria-label="Job queue">
      <header className="queue__head">
        <div className="queue__heading">
          <h1 className="queue__title">Queue</h1>
          <p className="queue__subtitle">
            {activeTasks.length === 0
              ? "Nothing waiting"
              : `${queued} queued · ${activeTasks.length - queued} in flight`}
            {autoRun ? " · Auto-run" : ""}
          </p>
        </div>
        <div className="queue__signals">
          {pendingPermissions > 0 ? (
            <button
              className="signal-chip signal-chip--warning"
              onClick={onReviewPermissions}
              title="Review pending permission requests"
            >
              <Icon name="shield" size={16} />
              {pendingPermissions}
            </button>
          ) : null}
          {pendingInquiries > 0 ? (
            <button
              className="signal-chip signal-chip--primary"
              onClick={onReviewInquiries}
              title="Review pending agent questions"
            >
              <Icon name="question" size={16} />
              {pendingInquiries}
            </button>
          ) : null}
          <button
            className="icon-button queue__new"
            onClick={onNew}
            aria-label="New job"
            title="New job (Ctrl+N) · Quick shot (Ctrl+Shift+N)"
          >
            <Icon name="plus" size={20} />
          </button>
          <DocsButton docs="new-job" />
        </div>
      </header>

      {activeTasks.length > 0 ? (
        <section
          className={`queue__runner${currentTask ? " is-active" : ""}`}
          aria-label="Queue runner"
        >
          {currentTask ? (
            <button
              className="runner__now"
              onClick={() => onSelect(currentTask.id)}
              title={currentTask.title}
            >
              <span className="runner__icon">
                <span className="equalizer" aria-hidden="true">
                  <span />
                  <span />
                  <span />
                </span>
              </span>
              <span className="runner__text">
                <span className="runner__label">
                  {!live
                    ? "Working offline"
                    : runner.running
                      ? activeRuns > 1
                        ? `${activeRuns} jobs running`
                        : "Running now"
                      : activeRuns > 1
                        ? `${activeRuns} jobs finishing`
                        : "Finishing current job"}
                </span>
                <span className="runner__title">
                  <ScrambleText text={currentTask.title} />
                </span>
              </span>
            </button>
          ) : (
            <div className="runner__now">
              <span className="runner__icon">
                <Icon name="clock" size={18} />
              </span>
              <span className="runner__text">
                <span className="runner__label">
                  {runner.paused ? "Paused" : "Ready"}
                </span>
                <span className="runner__title">
                  {queued === 0
                    ? "No jobs waiting"
                    : queued === 1
                      ? "1 job waiting"
                      : `${queued} jobs waiting`}
                </span>
              </span>
            </div>
          )}

          {runner.running ? (
            <button
              className="runner__action runner__action--icon"
              onClick={onPause}
              aria-label="Pause new jobs"
              title="Pause after the current jobs finish"
            >
              <Icon name="pause" size={18} />
            </button>
          ) : (
            <button
              className="button button--filled runner__action"
              onClick={onStart}
              disabled={queued === 0 || !hasProject}
              aria-label="Run queue"
              title={
                !hasProject
                  ? "Choose a project folder first"
                  : queued === 0
                    ? "Add a queued job first"
                    : runner.paused
                      ? "Run the queue and resume auto-run"
                      : "Run the queue"
              }
            >
              <Icon name="play" size={16} />
              Run
              {queued > 0 ? <span className="button__count">{queued}</span> : null}
            </button>
          )}
        </section>
      ) : null}

      <div className="queue__tabs">
        <div className="segmented" role="tablist" aria-label="Queue view">
          <button
            role="tab"
            aria-selected={tab === "active"}
            className={`segmented__item${tab === "active" ? " is-selected" : ""}`}
            onClick={() => setTab("active")}
          >
            Active
            <span className="segmented__count">{activeTasks.length}</span>
          </button>
          <button
            role="tab"
            aria-selected={tab === "history"}
            className={`segmented__item${tab === "history" ? " is-selected" : ""}`}
            onClick={() => setTab("history")}
          >
            History
            <span className="segmented__count">{historyTasks.length}</span>
          </button>
        </div>
        <button
          className="icon-button"
          onClick={() => onSearchOpenChange(true)}
          aria-label="Search"
          aria-expanded={searchOpen}
          title="Search jobs (Ctrl+F)"
        >
          <Icon name="search" size={20} />
        </button>
      </div>

      {searchOpen ? (
        <div className="queue__search-row">
          <input
            ref={inputRef}
            className="input queue__search-input"
            type="search"
            aria-label="Search jobs"
            placeholder="Search jobs"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setAppliedQuery(event.target.value)
            }}
            onBlur={closeSearch}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                closeSearch()
              }
            }}
          />
        </div>
      ) : null}

      <div className="queue__list" role="listbox" aria-label={`${tab} jobs`}>
        {visible.length === 0 ? (
          <div className="queue__empty">
            <span className="queue__empty-icon">
              <Icon name={tab === "active" ? "inbox" : "clock"} size={26} />
            </span>
            <p>
              {appliedQuery.trim()
                ? "No matching jobs. Try a different search."
                : tab === "active"
                  ? "No active jobs."
                  : "Finished jobs land here."}
            </p>
            {tab === "active" && !appliedQuery.trim() ? (
              <button
                className="button button--tonal button--small"
                onClick={onNew}
                title="New job (Ctrl+N) · Quick shot (Ctrl+Shift+N)"
              >
                <Icon name="plus" size={16} />
                Add a job
              </button>
            ) : null}
          </div>
        ) : null}

        {visible.map((task) => {
          const selected = task.id === selectedID
          const done = task.subtasks.filter((subtask) => subtask.status === "done").length
          const total = task.subtasks.length
          const canMove = task.status === "queued"
          const tone = statusToneClass(task.status)
          const diffFiles = task.worktree?.diffFiles ?? null
          const liveStatus =
            task.status === "running" ||
            task.status === "planning" ||
            task.status === "reviewing"
          return (
            <div
              key={task.id}
              ref={(element) => {
                if (element) {
                  cardRefs.current.set(task.id, element)
                } else {
                  cardRefs.current.delete(task.id)
                }
              }}
              data-job-id={task.id}
              role="option"
              aria-selected={selected}
              tabIndex={0}
              className={`job-card job-card--${tone}${selected ? " is-selected" : ""}`}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => selectJobCard(task.id, jobCardSelectionActions)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault()
                  selectJobCard(task.id, jobCardSelectionActions)
                }
              }}
            >
              <span className={`job-card__avatar job-card__avatar--${tone}`}>
                <Icon
                  name={statusIcon(task.status)}
                  size={18}
                  className={liveStatus ? "spin-slow" : ""}
                />
              </span>
              <span className="job-card__body">
                <span className="job-card__top">
                  <span className="job-card__seq">{String(task.seq).padStart(2, "0")}</span>
                  <span className="job-card__title">
                    <ScrambleText text={task.title} />
                  </span>
                </span>
                <span className="job-card__meta">
                  <span className={`job-card__status tone-${tone}`}>
                    {statusLabel(task.status)}
                  </span>
                  {task.quickShot ? <span>Quick shot</span> : null}
                  {total > 0 ? <span>{done}/{total}</span> : null}
                  {task.cost > 0 ? <span>{formatCost(task.cost)}</span> : null}
                  {tokenUsageTotal(task.tokens) > 0 ? (
                    <span>{formatTokens(task.tokens)} tok</span>
                  ) : null}
                  {diffFiles != null && diffFiles > 0 ? (
                    <span>
                      {diffFiles} files +{task.worktree?.diffAdditions ?? 0} −
                      {task.worktree?.diffDeletions ?? 0}
                    </span>
                  ) : null}
                  <span className="job-card__time">
                    {liveStatus
                      ? formatDuration(task.startedAt, now)
                      : task.finishedAt
                        ? formatRelative(task.finishedAt, now)
                        : formatRelative(task.createdAt, now)}
                  </span>
                </span>
                {task.status === "running" && total > 0 ? (
                  <span className="progress progress--small" aria-hidden="true">
                    <span style={{ width: `${Math.max(6, (done / total) * 100)}%` }} />
                  </span>
                ) : null}
              </span>
              {canMove ? (
                <span className="job-card__move">
                  <button
                    className="mini-button"
                    aria-label="Move job up"
                    onClick={(event) => {
                      event.stopPropagation()
                      move(task.id, -1)
                    }}
                  >
                    <Icon name="chevron-up" size={14} />
                  </button>
                  <button
                    className="mini-button"
                    aria-label="Move job down"
                    onClick={(event) => {
                      event.stopPropagation()
                      move(task.id, 1)
                    }}
                  >
                    <Icon name="chevron-down" size={14} />
                  </button>
                </span>
              ) : null}
            </div>
          )
        })}
      </div>

      {!live ? (
        <footer className="queue__foot">
          <span className="signal-dot" />
          <span>Reconnecting to the relay</span>
        </footer>
      ) : null}
    </aside>
  )
}
