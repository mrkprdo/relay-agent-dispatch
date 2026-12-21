import { useEffect, useState, type FormEvent } from "react"
import { Icon } from "./Icon"
import { Sheet } from "./Sheet"

interface BulkAddSheetProps {
  open: boolean
  onClose: () => void
  onSubmit: (prompts: string[]) => Promise<void>
}

export function bulkPrompts(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
}

export function BulkAddSheet({ open, onClose, onSubmit }: BulkAddSheetProps) {
  const [text, setText] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (!open) return
    setText("")
    setError(null)
    setSubmitting(false)
  }, [open])

  const prompts = bulkPrompts(text)

  async function submit(event?: FormEvent) {
    event?.preventDefault()
    if (submitting) return
    if (prompts.length === 0) {
      setError("Add at least one prompt, one per line.")
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      await onSubmit(prompts)
      onClose()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not add the jobs")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Add several jobs"
      meta="One prompt per line. Each line becomes a queued job."
      size="md"
      variant="dialog"
      footer={
        <div className="sheet__actions">
          <button className="button button--ghost" type="button" onClick={onClose}>
            Cancel
          </button>
          <button
            className="button button--primary"
            type="button"
            disabled={submitting || prompts.length === 0}
            onClick={() => void submit()}
          >
            <Icon
              name={submitting ? "loader" : "queue"}
              size={14}
              className={submitting ? "spin" : ""}
            />
            {submitting
              ? "Adding…"
              : prompts.length === 1
                ? "Add 1 job"
                : `Add ${prompts.length} jobs`}
          </button>
        </div>
      }
    >
      <form className="form" onSubmit={(event) => void submit(event)}>
        <label className="field">
          <span className="field__label">Prompts</span>
          <textarea
            className="textarea"
            rows={10}
            value={text}
            autoFocus
            onChange={(event) => setText(event.target.value)}
            placeholder={"Fix the login redirect loop\nAdd an empty state to search results\nDocument the release process"}
          />
          <span className="field__hint">
            Jobs use Auto mode with your default settings and join the queue. Each job
            gets a provisional title until its title is generated.
          </span>
        </label>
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
