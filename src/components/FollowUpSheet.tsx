import { useEffect, useRef, useState, type FormEvent } from "react"
import type { AttachmentInput as AttachmentInputData, Task } from "../../shared/types"
import { filesFromClipboard } from "../lib/clipboard-files"
import { formatTokenCount, statusLabel, statusTone } from "../lib/format"
import { pickFollowUpSession } from "../lib/followup"
import { AttachmentInput, toAttachmentInput, type AttachmentInputHandle, type StagedAttachment } from "./AttachmentInput"
import { Icon } from "./Icon"
import { Sheet } from "./Sheet"

interface FollowUpSheetProps {
  open: boolean
  task: Task | null
  verifyEnabled: boolean
  initialSessionID?: string | null
  onClose: () => void
  onSubmit: (
    sessionID: string,
    text: string,
    quickShot: boolean,
    attachments: AttachmentInputData[],
    createWorktree: boolean,
  ) => Promise<void>
}

export function followUpNeedsWorktree(task: Task | null, quickShot: boolean): boolean {
  if (!task) return false
  return !quickShot && !task.worktree
}

export function FollowUpSheet({
  open,
  task,
  verifyEnabled,
  initialSessionID,
  onClose,
  onSubmit,
}: FollowUpSheetProps) {
  const targets = task?.subtasks.filter((subtask) => subtask.sessionID) ?? []
  const [sessionID, setSessionID] = useState("")
  const [text, setText] = useState("")
  const [quickShot, setQuickShot] = useState(false)
  const [stagedAttachments, setStagedAttachments] = useState<StagedAttachment[]>([])
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [confirmWorktree, setConfirmWorktree] = useState(false)
  const [estimate, setEstimate] = useState<number | null>(null)
  const attachmentInputRef = useRef<AttachmentInputHandle>(null)
  const selected = targets.find((subtask) => subtask.sessionID === sessionID)

  useEffect(() => {
    if (!open) return
    setSessionID(pickFollowUpSession(targets, initialSessionID))
    setText("")
    setQuickShot(false)
    setStagedAttachments([])
    setError(null)
    setSubmitting(false)
    setConfirmWorktree(false)
    setEstimate(null)
  }, [open, task?.id, initialSessionID])

  useEffect(() => {
    if (!open) return
    if (!text.trim()) {
      setEstimate(null)
      return
    }
    let cancelled = false
    const timer = setTimeout(() => {
      void import("../lib/tokenizer")
        .then(({ estimateTokenCount }) => {
          if (!cancelled) setEstimate(estimateTokenCount(text, selected?.model?.id))
        })
        .catch(() => {
          if (!cancelled) setEstimate(null)
        })
    }, 250)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [open, text, selected?.model?.id])

  async function submit(createWorktree = false, event?: FormEvent) {
    event?.preventDefault()
    if (submitting) return
    if (!sessionID) {
      setError("Choose a subagent session to continue.")
      return
    }
    if (!text.trim()) {
      setError("Describe what should change.")
      return
    }
    if (followUpNeedsWorktree(task, quickShot) && !createWorktree) {
      setConfirmWorktree(true)
      return
    }
    setConfirmWorktree(false)
    setSubmitting(true)
    setError(null)
    try {
      await onSubmit(
        sessionID,
        text.trim(),
        quickShot,
        stagedAttachments.map(toAttachmentInput),
        createWorktree,
      )
      onClose()
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not send the follow-up",
      )
    } finally {
      setSubmitting(false)
    }
  }

  const needsWorktree = followUpNeedsWorktree(task, quickShot)
  const promotesQuickShot = task?.quickShot === true && !quickShot
  const isMergedWorktree = task?.worktree?.status === "merged"
  const isExpiredWorktree = task?.worktree?.status === "expired"
  const isReplacedWorktree = isMergedWorktree || isExpiredWorktree
  const replacedWorktreeCopy = isExpiredWorktree
    ? "The previous worktree expired and Relay removed the worktree."
    : "The previous worktree was merged and cleaned up."

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Follow up"
      meta={
        task
          ? `Job ${String(task.seq).padStart(2, "0")} · Steer a session`
          : "Steer a session"
      }
      size="lg"
      variant="dialog"
      footer={
        <>
          <span className="sheet__hint">
            <kbd className="kbd kbd--wide">Ctrl</kbd>
            <span>+</span>
            <kbd className="kbd">Enter</kbd>
            <span>to send</span>
          </span>
          <div className="sheet__actions">
            <button className="button button--ghost" onClick={onClose} type="button">
              Cancel
            </button>
            <button
              className="button button--primary"
              onClick={() => void submit()}
              disabled={submitting || targets.length === 0}
            >
              <Icon
                name={submitting ? "loader" : "message"}
                size={14}
                className={submitting ? "spin" : ""}
              />
              {submitting ? "Sending…" : "Send follow-up"}
            </button>
          </div>
        </>
      }
    >
      <form className="form" onSubmit={(event) => void submit(false, event)}>
        <label className="field">
          <span className="field__label">
            Session
            {selected ? (
              <span className={`field__value tone-${statusTone(selected.status)}`}>
                {statusLabel(selected.status)}
              </span>
            ) : null}
          </span>
          <span className="field__help">
            {promotesQuickShot
              ? isReplacedWorktree
                ? `Relay starts a new edit-capable session in a new worktree from the current HEAD and carries this session's quick-shot Q&A into its context. The original read-only session is not reused. ${replacedWorktreeCopy}`
                : "Relay continues in this same session in the job's worktree. Its transcript and edits stay in context."
              : "Relay reopens this subagent's existing OpenCode session. Its transcript, tool history, and edits stay in context."}
          </span>
          <select
            className="select"
            value={sessionID}
            onChange={(event) => setSessionID(event.target.value)}
            disabled={targets.length === 0}
          >
            {targets.map((subtask) => (
              <option key={subtask.id} value={subtask.sessionID ?? ""}>
                {subtask.id} · {subtask.title} ({statusLabel(subtask.status)})
              </option>
            ))}
          </select>
        </label>

        <label className="field">
          <span className="field__label">What should change?</span>
          <span className="field__help">
            {quickShot
              ? "Sent directly to the selected session for a direct answer. No verifier, commit, or merge runs."
              : promotesQuickShot
                ? isReplacedWorktree
                  ? `This is sent to a new edit-capable agent session in a new worktree from the current HEAD, not to the harness. The quick-shot Q&A is carried into its context. ${replacedWorktreeCopy}`
                  : "This is sent to the agent in the selected session, not to the harness. It keeps working in the same session and worktree."
                : isReplacedWorktree
                  ? `This is sent to the agent in the selected session, not to the harness. ${replacedWorktreeCopy} Relay will create a new worktree from the current HEAD and run the follow-up there in the selected session.`
                  : "This is sent to the agent in the selected session, not to the harness. It keeps working in the same tree."}
            {estimate !== null ? (
              <> · this message ≈ {formatTokenCount(estimate)} tokens (estimate)</>
            ) : null}
          </span>
          <textarea
            className="textarea"
            value={text}
            onChange={(event) => setText(event.target.value)}
            onPaste={(event) => {
              const files = filesFromClipboard(event.clipboardData)
              if (files.length === 0) return
              event.preventDefault()
              void attachmentInputRef.current?.addFiles(files)
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                event.preventDefault()
                void submit()
              }
            }}
            placeholder={
              "Example: Keep the new redirect logic, but preserve the existing query string. Add a regression test for both paths."
            }
            rows={8}
            maxLength={20000}
          />
        </label>

        <AttachmentInput
          ref={attachmentInputRef}
          staged={stagedAttachments}
          onStagedChange={setStagedAttachments}
          disabled={submitting}
        />

        <label className="check-row">
          <input
            type="checkbox"
            checked={quickShot}
            onChange={(event) => {
              setQuickShot(event.target.checked)
              setConfirmWorktree(false)
            }}
          />
          <span className="check-row__text">
            <span className="check-row__label">Ask only (no merge)</span>
            <span className="check-row__desc">
              Direct conversation in this session — skips the verifier, commit, and merge.
              Uncheck to run the full follow-up, verify it, and follow the landing policy.
            </span>
          </span>
        </label>

        {promotesQuickShot ? (
          <div className="inline-ok">
            <Icon name="check-circle" size={16} />
            <span>
              {isReplacedWorktree
                ? `${replacedWorktreeCopy} Relay will create a new worktree from the current HEAD and continue in a new edit-capable session carrying the quick-shot Q&A as context, then verify, commit, and merge like a full follow-up. Check Quick shot instead to send a read-only follow-up.`
                : task.worktree
                  ? "This follow-up runs in the job's worktree in the same session, then gets verified, committed, and merged like a full follow-up. Check Quick shot instead to keep chatting without verification."
                  : "This quick-shot job runs in the project folder and has no worktree yet. On confirmation, Relay will create a worktree from the current HEAD and continue in a new edit-capable session carrying the quick-shot Q&A as context, then verify, commit, and merge like a full follow-up. Check Quick shot instead to send a read-only follow-up."}
            </span>
          </div>
        ) : null}

        {quickShot ? (
          <div className="inline-ok">
            <Icon name="bolt" size={16} />
            <span>
              Quick shot: direct conversation in this session. Edits stay on the
              job&rsquo;s branch; status, verdict, and merge are left unchanged.
            </span>
          </div>
        ) : (
          <div className={verifyEnabled ? "inline-ok" : "inline-warn"}>
            <Icon name={verifyEnabled ? "check-circle" : "alert"} size={16} />
            <span>
              {verifyEnabled
                ? "A fresh verifier runs after this follow-up and replaces the previous verdict."
                : "Verification is off, so this follow-up will not be re-verified."}
            </span>
          </div>
        )}

        {targets.length === 0 ? (
          <p className="panel__empty">This job has no subagent sessions to continue.</p>
        ) : null}

        {confirmWorktree && needsWorktree ? (
          <>
            <div className="inline-warn">
              <Icon name="alert" size={16} />
              <span>
                <strong>This job has no worktree</strong>
                <br />
                {promotesQuickShot
                  ? "Relay will create a worktree from the current HEAD and continue in a new edit-capable session carrying the quick-shot Q&A as context, then verify, commit, and merge like a full follow-up."
                  : "Relay will create a temporary git worktree from the current HEAD, then run this follow-up in the selected session."}
              </span>
            </div>
            <div className="sheet__actions">
              <button
                className="button button--ghost"
                type="button"
                onClick={() => setConfirmWorktree(false)}
              >
                Cancel
              </button>
              <button
                className="button button--primary"
                type="button"
                onClick={() => void submit(true)}
                disabled={submitting}
              >
                Create worktree and continue
              </button>
            </div>
          </>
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
