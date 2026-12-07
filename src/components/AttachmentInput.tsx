import { useRef, useState, type DragEvent } from "react"
import {
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS,
  MAX_TOTAL_ATTACHMENT_BYTES,
  type AttachmentInput as AttachmentInputData,
  type TaskAttachment,
} from "../../shared/types"
import { formatBytes } from "../lib/format"
import { Icon } from "./Icon"

export interface StagedAttachment {
  key: string
  name: string
  mime: string
  size: number
  data: string
}

export function toAttachmentInput(attachment: StagedAttachment): AttachmentInputData {
  return { name: attachment.name, mime: attachment.mime, data: attachment.data }
}

let keyCounter = 0

function readFile(file: File): Promise<StagedAttachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = String(reader.result ?? "")
      const comma = result.indexOf(",")
      resolve({
        key: `staged-${++keyCounter}-${Date.now()}`,
        name: file.name || "attachment",
        mime: file.type || "application/octet-stream",
        size: file.size,
        data: comma >= 0 ? result.slice(comma + 1) : result,
      })
    }
    reader.onerror = () => reject(reader.error ?? new Error("Could not read the file"))
    reader.readAsDataURL(file)
  })
}

interface AttachmentInputProps {
  existing?: TaskAttachment[]
  removedExistingIDs?: string[]
  onRemovedExistingChange?: (ids: string[]) => void
  staged: StagedAttachment[]
  onStagedChange: (next: StagedAttachment[]) => void
  disabled?: boolean
}

export function AttachmentInput({
  existing = [],
  removedExistingIDs = [],
  onRemovedExistingChange,
  staged,
  onStagedChange,
  disabled = false,
}: AttachmentInputProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const [problems, setProblems] = useState<string[]>([])

  const keptExisting = existing.filter((attachment) => !removedExistingIDs.includes(attachment.id))
  const visibleCount = keptExisting.length + staged.length
  const full = visibleCount >= MAX_ATTACHMENTS

  async function addFiles(files: FileList | File[]) {
    const list = [...files]
    if (list.length === 0 || disabled) return
    const issues: string[] = []
    let count = visibleCount
    let total =
      keptExisting.reduce((sum, attachment) => sum + attachment.size, 0) +
      staged.reduce((sum, attachment) => sum + attachment.size, 0)
    const accepted: StagedAttachment[] = []
    for (const file of list) {
      if (count >= MAX_ATTACHMENTS) {
        issues.push(`At most ${MAX_ATTACHMENTS} files can be attached.`)
        break
      }
      if (file.size > MAX_ATTACHMENT_BYTES) {
        issues.push(
          `${file.name} is ${formatBytes(file.size)}; the limit is ${formatBytes(MAX_ATTACHMENT_BYTES)} per file.`,
        )
        continue
      }
      if (total + file.size > MAX_TOTAL_ATTACHMENT_BYTES) {
        issues.push(
          `${file.name} would take the attachments over ${formatBytes(MAX_TOTAL_ATTACHMENT_BYTES)} total.`,
        )
        continue
      }
      try {
        accepted.push(await readFile(file))
        count += 1
        total += file.size
      } catch {
        issues.push(`Could not read ${file.name}.`)
      }
    }
    if (accepted.length > 0) onStagedChange([...staged, ...accepted])
    setProblems(issues)
  }

  function onDrop(event: DragEvent) {
    event.preventDefault()
    setDragging(false)
    void addFiles(event.dataTransfer.files)
  }

  return (
    <div className="field">
      <span className="field__label">
        Attachments
        {visibleCount > 0 ? (
          <span className="field__value">
            {visibleCount} / {MAX_ATTACHMENTS}
          </span>
        ) : null}
      </span>
      <span className="field__help">
        Screenshots, documents, logs, or reference files, sent to the agent with this request. Up
        to {MAX_ATTACHMENTS} files, {formatBytes(MAX_ATTACHMENT_BYTES)} each,{" "}
        {formatBytes(MAX_TOTAL_ATTACHMENT_BYTES)} total.
      </span>

      {visibleCount > 0 ? (
        <ul className="attachment-list">
          {keptExisting.map((attachment) => (
            <li className="attachment-item" key={attachment.id}>
              <Icon name="paperclip" size={14} />
              <span className="attachment-item__name" title={attachment.name}>
                {attachment.name}
              </span>
              <span className="attachment-item__size">{formatBytes(attachment.size)}</span>
              <button
                type="button"
                className="attachment-item__remove"
                aria-label={`Remove ${attachment.name}`}
                title="Remove attachment"
                disabled={disabled}
                onClick={() => onRemovedExistingChange?.([...removedExistingIDs, attachment.id])}
              >
                <Icon name="x" size={14} />
              </button>
            </li>
          ))}
          {staged.map((attachment) => (
            <li className="attachment-item" key={attachment.key}>
              <Icon name="paperclip" size={14} />
              <span className="attachment-item__name" title={attachment.name}>
                {attachment.name}
              </span>
              <span className="attachment-item__size">{formatBytes(attachment.size)}</span>
              <button
                type="button"
                className="attachment-item__remove"
                aria-label={`Remove ${attachment.name}`}
                title="Remove attachment"
                disabled={disabled}
                onClick={() => onStagedChange(staged.filter((item) => item.key !== attachment.key))}
              >
                <Icon name="x" size={14} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <div
        className={`attachment-drop${dragging ? " attachment-drop--active" : ""}`}
        onDragOver={(event) => {
          event.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        <button
          className="button button--outlined"
          type="button"
          disabled={disabled || full}
          title={full ? `At most ${MAX_ATTACHMENTS} files can be attached` : undefined}
          onClick={() => inputRef.current?.click()}
        >
          <Icon name="paperclip" size={14} />
          Add files
        </button>
        <span className="field__hint">
          {full ? "Attachment limit reached." : "or drop files here"}
        </span>
        <input
          ref={inputRef}
          type="file"
          multiple
          hidden
          disabled={disabled}
          onChange={(event) => {
            void addFiles(event.target.files ?? [])
            event.target.value = ""
          }}
        />
      </div>

      {problems.map((problem) => (
        <div className="inline-error" key={problem}>
          <Icon name="alert" size={15} />
          {problem}
        </div>
      ))}
    </div>
  )
}
