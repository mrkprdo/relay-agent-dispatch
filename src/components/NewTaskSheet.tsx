import { useEffect, useRef, useState, type FormEvent } from "react"
import type {
  AttachmentInput as AttachmentInputData,
  PublicSettings,
  ServerModel,
  Task,
  TaskEffort,
} from "../../shared/types"
import { api } from "../api"
import { filesFromClipboard } from "../lib/clipboard-files"
import { formatTokenCount } from "../lib/format"
import { effortOptions, variantsFor } from "../lib/models"
import { AttachmentInput, toAttachmentInput, type AttachmentInputHandle, type StagedAttachment } from "./AttachmentInput"
import { DocsButton } from "./DocsButton"
import { Icon } from "./Icon"
import { Sheet } from "./Sheet"

const INHERIT = "__inherit"
const MODEL_DEFAULT = "__default"

function effortValue(value: string | null | undefined): string {
  if (value === undefined) return INHERIT
  return value ?? MODEL_DEFAULT
}

function effortOverride(value: string): string | null | undefined {
  if (value === INHERIT) return undefined
  if (value === MODEL_DEFAULT) return null
  return value
}

function isVariant(value: string): boolean {
  return value !== INHERIT && value !== MODEL_DEFAULT
}

interface NewTaskSheetProps {
  open: boolean
  task: Task | null
  settings: PublicSettings
  canStartNow: boolean
  startNowHint?: string
  quickShotPreset?: boolean
  onClose: () => void
  onSubmit: (
    title: string,
    brief: string,
    startNow: boolean,
    effort: TaskEffort,
    quickShot: boolean,
    attachments: AttachmentInputData[],
    removedAttachmentIDs: string[],
  ) => Promise<void>
}

export function NewTaskSheet({
  open,
  task,
  settings,
  canStartNow,
  startNowHint,
  quickShotPreset,
  onClose,
  onSubmit,
}: NewTaskSheetProps) {
  const [title, setTitle] = useState("")
  const [brief, setBrief] = useState("")
  const [harnessEffort, setHarnessEffort] = useState(INHERIT)
  const [subagentEffort, setSubagentEffort] = useState(INHERIT)
  const [verifierEffort, setVerifierEffort] = useState(INHERIT)
  const [quickShot, setQuickShot] = useState(false)
  const [stagedAttachments, setStagedAttachments] = useState<StagedAttachment[]>([])
  const [removedAttachmentIDs, setRemovedAttachmentIDs] = useState<string[]>([])
  const [models, setModels] = useState<ServerModel[]>([])
  const [catalogLoading, setCatalogLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [estimate, setEstimate] = useState<number | null>(null)
  const attachmentInputRef = useRef<AttachmentInputHandle>(null)

  useEffect(() => {
    if (!open) return
    setTitle(task?.title ?? "")
    setBrief(task?.brief ?? "")
    setHarnessEffort(effortValue(task?.effort?.harness))
    setSubagentEffort(effortValue(task?.effort?.subagent))
    setVerifierEffort(effortValue(task?.effort?.verifier))
    setQuickShot(task ? task.quickShot === true : quickShotPreset === true)
    setStagedAttachments([])
    setRemovedAttachmentIDs([])
    setError(null)
    setSubmitting(false)
    setEstimate(null)
  }, [open, task, quickShotPreset])

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setCatalogLoading(true)
    api
      .models()
      .then((next) => {
        if (!cancelled) setModels(next)
      })
      .catch(() => {
        if (!cancelled) setModels([])
      })
      .finally(() => {
        if (!cancelled) setCatalogLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [open, settings?.projectPath])

  const estimateModelID = quickShot
    ? (settings?.subagentModel?.id ?? null)
    : (settings?.harnessModel?.id ?? null)

  useEffect(() => {
    if (!open) return
    if (!brief.trim()) {
      setEstimate(null)
      return
    }
    let cancelled = false
    const timer = setTimeout(() => {
      void import("../lib/tokenizer")
        .then(({ estimateTokenCount }) => {
          if (!cancelled) setEstimate(estimateTokenCount(brief, estimateModelID))
        })
        .catch(() => {
          if (!cancelled) setEstimate(null)
        })
    }, 250)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [open, brief, estimateModelID])

  async function submit(startNow: boolean, event?: FormEvent) {
    event?.preventDefault()
    if (submitting) return
    if (!title.trim()) {
      setError("Give the job a prompt.")
      return
    }
    setSubmitting(true)
    setError(null)
    const effort: TaskEffort = {}
    const harness = effortOverride(harnessEffort)
    const subagent = effortOverride(subagentEffort)
    const verifier = effortOverride(verifierEffort)
    if (harness !== undefined) effort.harness = harness
    if (subagent !== undefined) effort.subagent = subagent
    if (verifier !== undefined) effort.verifier = verifier
    try {
      await onSubmit(
        title.trim(),
        brief.trim(),
        task ? false : startNow,
        effort,
        quickShot,
        stagedAttachments.map(toAttachmentInput),
        removedAttachmentIDs,
      )
      onClose()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save the job")
    } finally {
      setSubmitting(false)
    }
  }

  const harnessVariants = variantsFor(models, settings?.harnessModel ?? null)
  const subagentVariants = variantsFor(models, settings?.subagentModel ?? null)
  const verifierVariants = variantsFor(
    models,
    settings?.verifierModel ?? settings?.subagentModel ?? null,
  )
  const harnessOptions = isVariant(harnessEffort)
    ? effortOptions(harnessVariants, harnessEffort)
    : harnessVariants
  const subagentOptions = isVariant(subagentEffort)
    ? effortOptions(subagentVariants, subagentEffort)
    : subagentVariants
  const verifierOptions = isVariant(verifierEffort)
    ? effortOptions(verifierVariants, verifierEffort)
    : verifierVariants
  const verifierInheritEffort = settings?.verifierModel
    ? settings?.verifierEffort
    : settings?.subagentEffort

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={task ? "Edit job" : "New job"}
      meta={task ? `Job ${String(task.seq).padStart(2, "0")}` : "Dispatch now or add to the queue"}
      size="lg"
      variant="dialog"
      footer={
        <>
          <span className="sheet__hint">
            <kbd className="kbd kbd--wide">Ctrl</kbd>
            <span>+</span>
            <kbd className="kbd">Enter</kbd>
            <span>to queue</span>
          </span>
          <div className="sheet__actions">
            <button className="button button--ghost" onClick={onClose} type="button">
              Cancel
            </button>
            {task ? (
              <button
                className="button button--primary"
                type="button"
                onClick={() => void submit(false)}
                disabled={submitting}
              >
                <Icon
                  name={submitting ? "loader" : "edit"}
                  size={14}
                  className={submitting ? "spin" : ""}
                />
                Save changes
              </button>
            ) : (
              <>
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
              </>
            )}
          </div>
        </>
      }
    >
      <form className="form" onSubmit={(event) => void submit(false, event)}>
        <label className="field">
          <span className="field__label">Prompt</span>
          <input
            className="input"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="Fix the auth redirect loop"
            autoFocus
            maxLength={120}
          />
        </label>
        <label className="field">
          <span className="field__label">
            Brief (optional)
            <DocsButton docs="new-job" className="mini-button" />
          </span>
          <span className="field__help">
            {quickShot
              ? "Sent directly as a single prompt — the prompt above, or this brief if you add one, is the question. Leave the brief empty to ask the prompt alone. The model's answer is the job result — no files are changed. Paste a screenshot with Ctrl+V to attach it."
              : "Optional — leave it empty to run the prompt alone."}
            {estimate !== null ? (
              <> ≈ {formatTokenCount(estimate)} tokens (estimate)</>
            ) : null}
          </span>
          <textarea
            className="textarea"
            value={brief}
            onChange={(event) => setBrief(event.target.value)}
            onPaste={(event) => {
              const files = filesFromClipboard(event.clipboardData)
              if (files.length === 0) return
              event.preventDefault()
              void attachmentInputRef.current?.addFiles(files)
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                event.preventDefault()
                void submit(false)
              }
            }}
            placeholder={
              quickShot
                ? "Example: Why does a fresh login bounce between /login and /dashboard? Point to the exact code path."
                : "Example: Users are bounced between /login and /dashboard after signing in.\n\n- Reproduce the loop\n- Fix the cookie/session handling\n- Add a regression test\n\nDone when a fresh login reaches the dashboard and the suite passes."
            }
            rows={12}
          />
        </label>
        <AttachmentInput
          ref={attachmentInputRef}
          taskID={task?.id}
          existing={task?.attachments ?? []}
          removedExistingIDs={removedAttachmentIDs}
          onRemovedExistingChange={setRemovedAttachmentIDs}
          staged={stagedAttachments}
          onStagedChange={setStagedAttachments}
          disabled={submitting}
        />
        <label className="check-row">
          <input
            type="checkbox"
            checked={quickShot}
            onChange={(event) => setQuickShot(event.target.checked)}
          />
          <span className="check-row__text">
            <span className="check-row__label">Quick shot</span>
          </span>
        </label>
        <div className="grid grid--2">
          <label className="field">
            <span className="field__label">Harness effort</span>
            <select
              className="select"
              value={harnessEffort}
              onChange={(event) => setHarnessEffort(event.target.value)}
              disabled={quickShot || !settings?.harnessModel}
            >
              <option value={INHERIT}>
                Use settings{settings?.harnessEffort ? ` (${settings.harnessEffort})` : ""}
              </option>
              <option value={MODEL_DEFAULT}>Model default</option>
              {harnessOptions.map((variant) => (
                <option key={variant} value={variant}>
                  {variant}
                  {!harnessVariants.includes(variant) ? " (saved)" : ""}
                </option>
              ))}
            </select>
            <span className="field__hint">
              {quickShot
                ? "Not used for quick shots — there is no harness step."
                : !settings?.harnessModel
                ? "Choose a harness model in Settings to override effort."
                : catalogLoading
                  ? "Loading effort levels…"
                  : harnessVariants.length === 0
                    ? isVariant(harnessEffort)
                      ? "This model did not report effort levels. The saved value may fail."
                      : "This model does not expose effort levels."
                    : null}
            </span>
          </label>
          <label className="field">
            <span className="field__label">Subagent effort</span>
            <select
              className="select"
              value={subagentEffort}
              onChange={(event) => setSubagentEffort(event.target.value)}
              disabled={!settings?.subagentModel}
            >
              <option value={INHERIT}>
                Use settings{settings?.subagentEffort ? ` (${settings.subagentEffort})` : ""}
              </option>
              <option value={MODEL_DEFAULT}>Model default</option>
              {subagentOptions.map((variant) => (
                <option key={variant} value={variant}>
                  {variant}
                  {!subagentVariants.includes(variant) ? " (saved)" : ""}
                </option>
              ))}
            </select>
            <span className="field__hint">
              {!settings?.subagentModel
                ? "Choose a subagent model in Settings to override effort."
                : catalogLoading
                  ? "Loading effort levels…"
                  : subagentVariants.length === 0
                    ? isVariant(subagentEffort)
                      ? "This model did not report effort levels. The saved value may fail."
                      : "This model does not expose effort levels."
                    : null}
            </span>
          </label>
          <label className="field">
            <span className="field__label">Verifier effort</span>
            <select
              className="select"
              value={verifierEffort}
              onChange={(event) => setVerifierEffort(event.target.value)}
              disabled={quickShot || (!settings?.verifierModel && !settings?.subagentModel)}
            >
              <option value={INHERIT}>
                Use settings{verifierInheritEffort ? ` (${verifierInheritEffort})` : ""}
              </option>
              <option value={MODEL_DEFAULT}>Model default</option>
              {verifierOptions.map((variant) => (
                <option key={variant} value={variant}>
                  {variant}
                  {!verifierVariants.includes(variant) ? " (saved)" : ""}
                </option>
              ))}
            </select>
            <span className="field__hint">
              {quickShot
                ? "Not used for quick shots — there is no verifier step."
                : !settings?.verifierModel && !settings?.subagentModel
                ? "Choose a verifier or subagent model in Settings to override effort."
                : catalogLoading
                  ? "Loading effort levels…"
                  : verifierVariants.length === 0
                    ? isVariant(verifierEffort)
                      ? "This model did not report effort levels. The saved value may fail."
                      : "This model does not expose effort levels."
                    : null}
            </span>
          </label>
        </div>
        {error ? (
          <div className="inline-error">
            <Icon name="alert" size={15} />
            {error}
          </div>
        ) : null}
      </form>
    </Sheet>
  )
}
