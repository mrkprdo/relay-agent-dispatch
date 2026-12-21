import { useEffect, useState } from "react"
import type { Task, WorktreeMode } from "../../shared/types"
import { Icon } from "./Icon"
import { Sheet } from "./Sheet"

export function retryContinueSessions(
  mode: WorktreeMode,
  continueSessions: boolean,
  canResumeSessions: boolean,
): boolean {
  return mode === "continue" && continueSessions && canResumeSessions
}

interface RetrySheetProps {
  open: boolean
  task: Task | null
  startNow: boolean
  onClose: () => void
  onSubmit: (mode: WorktreeMode, continueSessions: boolean) => Promise<void>
}

export function RetrySheet({
  open,
  task,
  startNow,
  onClose,
  onSubmit,
}: RetrySheetProps) {
  const [busy, setBusy] = useState<WorktreeMode | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [continueSessions, setContinueSessions] = useState(true)

  useEffect(() => {
    if (!open) return
    setBusy(null)
    setError(null)
    setContinueSessions(true)
  }, [open, task?.id])

  const worktree = task?.worktree ?? null
  const isExpiredWorktree = worktree?.status === "expired"
  const canContinue = Boolean(
    task?.startedAt && worktree?.status !== "merged" && !isExpiredWorktree,
  )
  const canResumeSessions = Boolean(
    task?.plan && task.subtasks.length > 0 && !task.quickShot,
  )

  async function choose(mode: WorktreeMode) {
    if (busy) return
    setBusy(mode)
    setError(null)
    try {
      await onSubmit(mode, retryContinueSessions(mode, continueSessions, canResumeSessions))
      onClose()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not retry the job")
      setBusy(null)
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Retry job"
      meta={
        task
          ? `Job ${String(task.seq).padStart(2, "0")} · ${
              startNow ? "Start immediately" : "Add back to the queue"
            }`
          : undefined
      }
      size="md"
      variant="dialog"
      footer={
        <div className="confirm-actions">
          <button className="button button--outlined" onClick={onClose}>
            Cancel
          </button>
        </div>
      }
    >
      <p className="confirm-copy">
        Choose how Relay should prepare this job&rsquo;s temporary worktree.
      </p>

      <div className="retry-options">
        <button
          className="retry-option"
          type="button"
          disabled={Boolean(busy)}
          onClick={() => void choose("new")}
        >
          <span className="retry-option__icon">
            <Icon
              name={busy === "new" ? "loader" : "layers"}
              size={20}
              className={busy === "new" ? "spin" : ""}
            />
          </span>
          <span className="retry-option__body">
            <span className="retry-option__title">Start a new worktree</span>
            <span className="retry-option__copy">
              Discard the old temporary worktree and branch, then start again from
              scratch from the current HEAD. This resets the plan and sessions.
              Locked files are left behind and Relay warns you.
            </span>
          </span>
        </button>

        <button
          className="retry-option"
          type="button"
          disabled={Boolean(busy) || !canContinue}
          onClick={() => void choose("continue")}
        >
          <span className="retry-option__icon">
            <Icon
              name={busy === "continue" ? "loader" : "retry"}
              size={20}
              className={busy === "continue" ? "spin" : ""}
            />
          </span>
          <span className="retry-option__body">
            <span className="retry-option__title">Continue from same worktree</span>
            <span className="retry-option__copy">
              {canContinue
                ? "Reuse the existing worktree and branch so unfinished files stay in place. Relay warns and continues if another process still has it open."
                : isExpiredWorktree
                  ? "The previous worktree expired and Relay removed the worktree. Start a new worktree instead."
                  : "This job has no reusable worktree. Start a new one instead."}
            </span>
          </span>
        </button>
      </div>

      <label className="check-row">
        <input
          type="checkbox"
          checked={continueSessions}
          disabled={Boolean(busy) || !canResumeSessions}
          onChange={(event) => setContinueSessions(event.target.checked)}
        />
        <span className="check-row__text">
          <span className="check-row__label">Continue previous sessions</span>
          <span className="check-row__desc">
            {canResumeSessions
              ? "Applies only when continuing from the same worktree. Finished subtasks stay done; unfinished ones resume in their original sessions with their full history, then the job is re-verified and merged. Starting a new worktree always resets the plan and sessions."
              : "This job has no previous plan or sessions to continue, so it starts from scratch either way."}
          </span>
        </span>
      </label>

      {error ? (
        <div className="inline-error" role="alert">
          <Icon name="alert" size={15} />
          {error}
        </div>
      ) : null}
    </Sheet>
  )
}
