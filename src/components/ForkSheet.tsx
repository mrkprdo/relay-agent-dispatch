import { useEffect, useState, type FormEvent } from "react"
import type { ForkTaskInput, Task } from "../../shared/types"
import { buildForkDraft, FORK_TITLE_LIMIT } from "../../shared/fork"
import { plural } from "../lib/format"
import { Icon } from "./Icon"
import { Sheet } from "./Sheet"

interface ForkSheetProps {
  open: boolean
  task: Task | null
  canStartNow: boolean
  startNowHint?: string
  onClose: () => void
  onSubmit: (input: ForkTaskInput) => Promise<void>
}

export function ForkSheet({
  open,
  task,
  canStartNow,
  startNowHint,
  onClose,
  onSubmit,
}: ForkSheetProps) {
  const [title, setTitle] = useState("")
  const [instruction, setInstruction] = useState("")
  const [copyAttachments, setCopyAttachments] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (!open || !task) return
    setTitle(buildForkDraft(task).title)
    setInstruction("")
    setCopyAttachments(task.attachments.length > 0)
    setError(null)
    setSubmitting(false)
  }, [open, task?.id])

  const draft = task ? buildForkDraft(task, instruction) : null

  async function submit(startNow: boolean, event?: FormEvent) {
    event?.preventDefault()
    if (submitting || !task) return
    const cleanTitle = title.trim()
    if (!cleanTitle) {
      setError("Give the fork a short title.")
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      await onSubmit({
        title: cleanTitle,
        instruction: instruction.trim() || undefined,
        startNow,
        copyAttachments,
      })
      onClose()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not fork the job")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Fork job"
      meta={
        task
          ? `Job ${String(task.seq).padStart(2, "0")} · Fresh sessions and worktree`
          : undefined
      }
      size="lg"
      variant="dialog"
      footer={
        <>
          <span className="sheet__hint">The source job is left untouched.</span>
          <div className="sheet__actions">
            <button className="button button--ghost" onClick={onClose} type="button">
              Cancel
            </button>
            <button
              className="button button--tonal"
              type="button"
              onClick={() => void submit(false)}
              disabled={submitting}
            >
              <Icon name="queue" size={14} />
              Add to queue
            </button>
            <button
              className="button button--primary"
              type="button"
              onClick={() => void submit(true)}
              disabled={submitting || !canStartNow}
              title={startNowHint}
            >
              <Icon
                name={submitting ? "loader" : "play"}
                size={14}
                className={submitting ? "spin" : ""}
              />
              Start now
            </button>
          </div>
        </>
      }
    >
      <form className="form" onSubmit={(event) => void submit(false, event)}>
        <label className="field">
          <span className="field__label">Title</span>
          <input
            className="input"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="Fork of #12: Fix the auth redirect loop"
            autoFocus
            maxLength={FORK_TITLE_LIMIT}
          />
        </label>

        <label className="field">
          <span className="field__label">What should the fork do?</span>
          <span className="field__help">
            Optional. Adds direction to the fork brief. Leave it empty to continue
            the original brief and fix what failed.
          </span>
          <textarea
            className="textarea"
            value={instruction}
            onChange={(event) => setInstruction(event.target.value)}
            placeholder="Example: Keep the passing work, but redo the merge step and add a regression test for the failure."
            rows={6}
            maxLength={4000}
          />
        </label>

        {draft ? (
          <details className="subtask__report fork-preview">
            <summary>
              <Icon name="scan" size={16} />
              Preview brief
              <span className="subtask__report-hint">
                {plural(draft.brief.length, "character")}
              </span>
            </summary>
            <pre className="subtask__result">{draft.brief}</pre>
          </details>
        ) : null}

        {task && task.attachments.length > 0 ? (
          <label className="check-row">
            <input
              type="checkbox"
              checked={copyAttachments}
              onChange={(event) => setCopyAttachments(event.target.checked)}
            />
            <span className="check-row__text">
              <span className="check-row__label">Copy attachments</span>
              <span className="check-row__desc">
                {plural(task.attachments.length, "attachment")} from the source job
                will be copied to the fork with new ids.
              </span>
            </span>
          </label>
        ) : null}

        {error ? (
          <div className="inline-error" role="alert">
            <Icon name="alert" size={15} />
            {error}
          </div>
        ) : null}
      </form>
    </Sheet>
  )
}
