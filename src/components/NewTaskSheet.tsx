import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react"
import type {
  AttachmentInput as AttachmentInputData,
  PublicSettings,
  ServerControl,
  ServerControlKind,
  ServerModel,
  Task,
  TaskEffort,
  TaskMode,
} from "../../shared/types"
import { taskMode } from "../../shared/types"
import { api } from "../api"
import { filesFromClipboard } from "../lib/clipboard-files"
import { effortOptions, variantsFor } from "../lib/models"
import { newJobEnterAction, shortcutForKey } from "../lib/shortcuts"
import { AttachmentInput, toAttachmentInput, type AttachmentInputHandle, type StagedAttachment } from "./AttachmentInput"
import { DocsButton } from "./DocsButton"
import { MentionField } from "./MentionField"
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
    mode: TaskMode,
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
  const [mode, setMode] = useState<TaskMode>("auto")
  const [templateID, setTemplateID] = useState("")
  const [stagedAttachments, setStagedAttachments] = useState<StagedAttachment[]>([])
  const [removedAttachmentIDs, setRemovedAttachmentIDs] = useState<string[]>([])
  const [models, setModels] = useState<ServerModel[]>([])
  const [controls, setControls] = useState<ServerControl[]>([])
  const [catalogLoading, setCatalogLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const attachmentInputRef = useRef<AttachmentInputHandle>(null)

  useEffect(() => {
    if (!open) return
    setTitle(task?.title ?? "")
    setBrief(task?.brief ?? "")
    setHarnessEffort(effortValue(task?.effort?.harness))
    setSubagentEffort(effortValue(task?.effort?.subagent))
    setVerifierEffort(effortValue(task?.effort?.verifier))
    setMode(task ? taskMode(task) : quickShotPreset === true ? "ask" : "auto")
    setTemplateID("")
    setStagedAttachments([])
    setRemovedAttachmentIDs([])
    setError(null)
    setSubmitting(false)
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

  useEffect(() => {
    if (!open) return
    let cancelled = false
    const kinds: ServerControlKind[] = ["agent", "skill", "command"]
    void Promise.all(
      kinds.map((kind) => api.controls(kind).catch(() => [] as ServerControl[])),
    ).then((groups) => {
      if (!cancelled) setControls(groups.flat())
    })
    return () => {
      cancelled = true
    }
  }, [open, settings?.projectPath])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat) return
      if (shortcutForKey(event) !== "new-quick-shot") return
      event.preventDefault()
      setMode((value) => (value === "ask" ? "auto" : "ask"))
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [open])

  async function submit(startNow: boolean, event?: FormEvent) {
    event?.preventDefault()
    if (submitting) return
    if (!brief.trim()) {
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
        mode,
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

  function handleNewJobEnterKeyDown(
    event: ReactKeyboardEvent<HTMLInputElement | HTMLTextAreaElement>,
  ): void {
    const action = newJobEnterAction(event)
    if (action === null) return
    event.preventDefault()
    if (task) {
      void submit(false)
      return
    }
    if (action === "start-now") {
      if (!canStartNow) {
        setError(startNowHint ?? "Start now is not available right now.")
        return
      }
      void submit(true)
      return
    }
    void submit(false)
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
      size="xl"
      variant="dialog"
      footer={
        <>
          <span className="sheet__hint">
            <kbd className="kbd kbd--wide">Ctrl</kbd>
            <span>+</span>
            <kbd className="kbd">Enter</kbd>
            <span>{task ? "or" : "to start now"}</span>
            {task ? null : <span>·</span>}
            <kbd className="kbd kbd--wide">Alt</kbd>
            <span>+</span>
            <kbd className="kbd">Enter</kbd>
            <span>{task ? "to save changes" : "to add to queue"}</span>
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
        <div className="new-task-form">
          <div className="new-task-form__main">
            <div className="new-task-form__top">
              <label className="field">
                <span className="field__label">Title (optional)</span>
                <MentionField
                  mode="input"
                  ariaLabel="Title"
                  className="input"
                  value={title}
                  onChange={setTitle}
                  controls={controls}
                  onKeyDown={handleNewJobEnterKeyDown}
                  placeholder="Fix the auth redirect loop"
                  maxLength={120}
                />
              </label>
              <div className="check-row check-row--compact new-task-mode">
                {!task && (settings?.jobTemplates?.length ?? 0) > 0 ? (
                  <label className="new-task-mode__field">
                    <span className="check-row__label">Template</span>
                    <select
                      className="select select--small"
                      aria-label="Job template"
                      value={templateID}
                      onChange={(event) => {
                        const nextID = event.target.value
                        setTemplateID(nextID)
                        const template = settings?.jobTemplates?.find(
                          (entry) => entry.id === nextID,
                        )
                        if (template) {
                          setBrief(template.prompt)
                          setMode(template.mode)
                        }
                      }}
                    >
                      <option value="">None</option>
                      {settings?.jobTemplates?.map((template) => (
                        <option key={template.id} value={template.id}>
                          {template.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
                <label className="new-task-mode__field">
                  <span className="check-row__label">Mode</span>
                  <select
                    className="select select--small"
                    aria-label="Job mode"
                    aria-keyshortcuts="Control+Shift+N"
                    value={mode}
                    onChange={(event) => setMode(event.target.value as TaskMode)}
                  >
                    <option value="auto">Auto</option>
                    <option value="planned">Planned</option>
                    <option value="ask">Ask</option>
                  </select>
                </label>
                <DocsButton docs="new-job" className="mini-button" />
                <span className="new-task-mode__hint">
                  {mode === "auto"
                    ? "One direct session, then verification and the landing policy."
                    : mode === "ask"
                      ? "Direct conversation; edits stay on the job branch and are not merged."
                      : "Recon, planner, subagents, pre-verification, and verifier."}
                </span>
              </div>
            </div>
            <label className="field">
              <span className="field__label">
                Prompt
                <DocsButton docs="new-job" className="mini-button" />
              </span>
              <MentionField
                mode="textarea"
                ariaLabel="Prompt"
                autoFocus
                className="textarea"
                value={brief}
                onChange={setBrief}
                controls={controls}
                onPaste={(event) => {
                  const files = filesFromClipboard(event.clipboardData)
                  if (files.length === 0) return
                  event.preventDefault()
                  void attachmentInputRef.current?.addFiles(files)
                }}
                onKeyDown={handleNewJobEnterKeyDown}
                placeholder={
                  mode === "ask"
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
          </div>
          <div className="new-task-form__efforts">
            <label className="field">
              <span className="field__label">Harness effort</span>
              <select
                className="select"
                value={harnessEffort}
                onChange={(event) => setHarnessEffort(event.target.value)}
                disabled={mode === "ask" || !settings?.harnessModel}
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
                {mode === "ask"
                  ? "Not used for Ask jobs — there is no harness step."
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
                disabled={mode === "ask" || (!settings?.verifierModel && !settings?.subagentModel)}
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
                {mode === "ask"
                  ? "Not used for Ask jobs — there is no verifier step."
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
        </div>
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
