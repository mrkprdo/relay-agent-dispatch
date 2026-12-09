import { useEffect, useRef, useState } from "react"
import type { TaskDiff, TaskDiffFileStatus, TaskFileDiff } from "../../shared/types"
import { api } from "../api"
import { buildSplitRows, parsePatch, type DiffHunk } from "../lib/diff"
import { downloadBlob } from "../lib/download"
import { DocsButton } from "./DocsButton"
import { Icon } from "./Icon"
import { Sheet } from "./Sheet"

export interface JobDiffSheetProps {
  open: boolean
  taskID: string | null
  title: string
  onClose: () => void
}

type DiffView = "split" | "unified"

const STATUS_INFO: Record<TaskDiffFileStatus, { letter: string; label: string }> = {
  added: { letter: "A", label: "Added" },
  modified: { letter: "M", label: "Modified" },
  deleted: { letter: "D", label: "Deleted" },
  renamed: { letter: "R", label: "Renamed" },
  copied: { letter: "C", label: "Copied" },
  typechange: { letter: "T", label: "Type changed" },
  untracked: { letter: "U", label: "Untracked" },
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback
}

function checkedTime(timestamp: number): string {
  const date = new Date(timestamp)
  const pad = (value: number) => String(value).padStart(2, "0")
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

function summaryHint(summary: TaskDiff): string {
  const counts = `+${summary.additions} −${summary.deletions}`
  const checked = `checked ${checkedTime(summary.checkedAt)}`
  return summary.truncated
    ? `Showing ${summary.files.length} of ${summary.fileCount} files · ${counts} · ${checked}`
    : `${summary.fileCount} files · ${counts} · ${checked}`
}

function fileBasename(path: string): string {
  const parts = path.split(/[\\/]/)
  return parts[parts.length - 1] || path
}

function SplitHunk({ hunk }: { hunk: DiffHunk }) {
  const rows = buildSplitRows(hunk)
  return (
    <div className="job-diff-hunk">
      {rows.map((row, index) => {
        if (row.kind === "header") {
          return (
            <div key={index} className="job-diff-row job-diff-row--header">
              <span className="job-diff-gutter" />
              <span className="job-diff-gutter" />
              <span className="job-diff-line-text">{row.oldText ?? row.newText ?? ""}</span>
            </div>
          )
        }
        const oldTone =
          row.kind === "del" || row.kind === "change"
            ? " job-diff-line-del"
            : row.kind === "context"
              ? " job-diff-line-context"
              : ""
        const newTone =
          row.kind === "add" || row.kind === "change"
            ? " job-diff-line-add"
            : row.kind === "context"
              ? " job-diff-line-context"
              : ""
        return (
          <div key={index} className={`job-diff-row job-diff-row--${row.kind}`}>
            <div className={`job-diff-cell${oldTone}`}>
              <span className="job-diff-gutter">{row.oldNo ?? ""}</span>
              <span className="job-diff-line-text">{row.oldText ?? ""}</span>
            </div>
            <div className={`job-diff-cell${newTone}`}>
              <span className="job-diff-gutter">{row.newNo ?? ""}</span>
              <span className="job-diff-line-text">{row.newText ?? ""}</span>
            </div>
          </div>
        )
      })}
    </div>
  )
}

function UnifiedHunk({ hunk }: { hunk: DiffHunk }) {
  return (
    <div className="job-diff-hunk">
      {hunk.header ? (
        <div className="job-diff-row job-diff-row--header job-diff-unified-line">
          <span className="job-diff-gutter" />
          <span className="job-diff-gutter" />
          <span className="job-diff-sign" />
          <span className="job-diff-line-text">{hunk.header}</span>
        </div>
      ) : null}
      {hunk.lines.map((line, index) => {
        const prefix =
          line.type === "add" ? "+" : line.type === "del" ? "-" : line.type === "context" ? " " : ""
        return (
          <div
            key={index}
            className={`job-diff-row job-diff-unified-line job-diff-line-${line.type}`}
          >
            <span className="job-diff-gutter">{line.oldNo ?? ""}</span>
            <span className="job-diff-gutter">{line.newNo ?? ""}</span>
            <span className="job-diff-sign">{prefix}</span>
            <span className="job-diff-line-text">{line.text}</span>
          </div>
        )
      })}
    </div>
  )
}

export function JobDiffSheet({ open, taskID, title, onClose }: JobDiffSheetProps) {
  const [summary, setSummary] = useState<TaskDiff | null>(null)
  const [summaryLoading, setSummaryLoading] = useState(false)
  const [summaryError, setSummaryError] = useState<string | null>(null)
  const [selectedPath, setSelectedPath] = useState<string | null>(null)
  const [viewMode, setViewMode] = useState<DiffView>("split")
  const [fileDiff, setFileDiff] = useState<TaskFileDiff | null>(null)
  const [fileLoading, setFileLoading] = useState(false)
  const [fileError, setFileError] = useState<string | null>(null)
  const cacheRef = useRef(new Map<string, TaskFileDiff>())
  const requestRef = useRef(0)
  const fileRequestRef = useRef(0)

  async function loadSummary(id: string) {
    const seq = ++requestRef.current
    setSummaryLoading(true)
    setSummaryError(null)
    try {
      const next = await api.taskDiff(id)
      if (requestRef.current !== seq) return
      setSummary(next)
      setSelectedPath((previous) => {
        if (previous && next.files.some((file) => file.path === previous)) return previous
        return next.files[0]?.path ?? null
      })
    } catch (caught) {
      if (requestRef.current !== seq) return
      setSummaryError(errorText(caught, "Could not load the changes"))
    } finally {
      if (requestRef.current === seq) setSummaryLoading(false)
    }
  }

  useEffect(() => {
    requestRef.current += 1
    fileRequestRef.current += 1
    cacheRef.current.clear()
    setSummary(null)
    setSummaryError(null)
    setSummaryLoading(false)
    setSelectedPath(null)
    setViewMode("split")
    setFileDiff(null)
    setFileError(null)
    setFileLoading(false)
    if (!open || !taskID) return
    void loadSummary(taskID)
    return () => {
      requestRef.current += 1
      fileRequestRef.current += 1
    }
  }, [open, taskID])

  useEffect(() => {
    if (!open || !taskID || !summary || !selectedPath) return
    const file = summary.files.find((candidate) => candidate.path === selectedPath)
    if (!file) return
    if (file.binary) {
      setFileDiff(null)
      setFileError(null)
      setFileLoading(false)
      return
    }
    const cached = cacheRef.current.get(file.path)
    if (cached) {
      setFileDiff(cached)
      setFileError(null)
      setFileLoading(false)
      return
    }
    const seq = ++fileRequestRef.current
    setFileLoading(true)
    setFileError(null)
    setFileDiff(null)
    void (async () => {
      try {
        const diff = await api.taskFileDiff(taskID, file.path, file.oldPath)
        if (fileRequestRef.current !== seq) return
        cacheRef.current.set(file.path, diff)
        setFileDiff(diff)
      } catch (caught) {
        if (fileRequestRef.current !== seq) return
        setFileError(errorText(caught, "Could not load the diff"))
      } finally {
        if (fileRequestRef.current === seq) setFileLoading(false)
      }
    })()
    return () => {
      fileRequestRef.current += 1
    }
  }, [open, taskID, summary, selectedPath])

  function refresh() {
    if (!taskID || summaryLoading) return
    cacheRef.current.clear()
    void loadSummary(taskID)
  }

  const selectedFile = summary?.files.find((file) => file.path === selectedPath) ?? null
  const hunks = fileDiff?.patch ? parsePatch(fileDiff.patch) : []
  const canDownload = Boolean(fileDiff?.patch && !fileDiff.binary && !selectedFile?.binary)

  function downloadPatch() {
    if (!fileDiff?.patch || !selectedFile) return
    downloadBlob(fileDiff.patch, `${fileBasename(selectedFile.path)}.diff`)
  }

  const meta = summary ? `${summary.branch} → ${summary.baseBranch}` : title
  const hint = summary ? summaryHint(summary) : summaryError ? "" : "Loading changes…"

  const paneBody = selectedFile?.binary || fileDiff?.binary ? (
    <div className="job-diff-state">Binary file — no diff available.</div>
  ) : fileLoading ? (
    <div className="job-diff-state">
      <Icon name="loader" size={16} className="spin" />
      Loading diff…
    </div>
  ) : fileError ? (
    <div className="inline-error">
      <Icon name="alert" size={15} />
      {fileError}
    </div>
  ) : fileDiff && hunks.length > 0 ? (
    viewMode === "split" ? (
      <div className="job-diff-split">
        {hunks.map((hunk, index) => (
          <SplitHunk key={index} hunk={hunk} />
        ))}
      </div>
    ) : (
      <div className="job-diff-unified">
        {hunks.map((hunk, index) => (
          <UnifiedHunk key={index} hunk={hunk} />
        ))}
      </div>
    )
  ) : (
    <div className="job-diff-state">No diff available.</div>
  )

  const body = (
    <div className="job-diff">
      {summaryError ? (
        <div className="inline-error">
          <Icon name="alert" size={15} />
          {summaryError}
        </div>
      ) : null}
      {!summary && !summaryError ? (
        <div className="job-diff-state">
          <Icon name="loader" size={16} className="spin" />
          Loading changes…
        </div>
      ) : null}
      {summary && summary.fileCount === 0 ? (
        <div className="job-diff-state">
          <Icon name="check-circle" size={16} />
          No changes in this job yet.
        </div>
      ) : null}
      {summary && summary.fileCount > 0 ? (
        <div className="job-diff-layout">
          <div className="job-diff-file-list" aria-label="Changed files">
            {summary.files.map((file) => {
              const selected = file.path === selectedPath
              const status = STATUS_INFO[file.status]
              const pathTitle =
                file.oldPath && file.oldPath !== file.path
                  ? `${file.oldPath} → ${file.path}`
                  : file.path
              return (
                <button
                  key={file.path}
                  type="button"
                  className={`job-diff-file job-diff-file--${file.status}${selected ? " is-selected" : ""}`}
                  aria-current={selected || undefined}
                  onClick={() => setSelectedPath(file.path)}
                >
                  <span
                    className={`job-diff-file-status job-diff-file-status--${file.status}`}
                    title={status.label}
                  >
                    {status.letter}
                  </span>
                  <span className="job-diff-file-path" title={pathTitle}>
                    {file.path}
                  </span>
                  <span className="job-diff-file-meta">
                    {file.binary
                      ? "binary"
                      : `+${file.additions ?? 0} −${file.deletions ?? 0}`}
                  </span>
                </button>
              )
            })}
          </div>
          <div className="job-diff-pane">
            <div className="job-diff-pane-head">
              <span className="job-diff-pane-title" title={selectedFile?.path ?? ""}>
                {selectedFile?.path ?? ""}
              </span>
              <div className="job-diff-view-toggle segmented" role="group" aria-label="Diff view">
                <button
                  type="button"
                  className={`job-diff-view-button segmented__item${viewMode === "split" ? " is-selected" : ""}`}
                  aria-pressed={viewMode === "split"}
                  onClick={() => setViewMode("split")}
                >
                  Side by side
                </button>
                <button
                  type="button"
                  className={`job-diff-view-button segmented__item${viewMode === "unified" ? " is-selected" : ""}`}
                  aria-pressed={viewMode === "unified"}
                  onClick={() => setViewMode("unified")}
                >
                  Unified
                </button>
              </div>
            </div>
            {summary.truncated ? (
              <div className="job-diff-notice">
                Showing the first {summary.files.length} of {summary.fileCount} files.
              </div>
            ) : null}
            {fileDiff?.truncated ? (
              <div className="job-diff-notice">This diff was truncated.</div>
            ) : null}
            {paneBody}
          </div>
        </div>
      ) : null}
    </div>
  )

  const footer = (
    <>
      <span className="sheet__hint">{hint}</span>
      <div className="sheet__actions">
        <DocsButton docs="git" />
        <button
          className="button button--ghost"
          type="button"
          onClick={refresh}
          disabled={summaryLoading || !taskID}
        >
          <Icon
            name={summaryLoading ? "loader" : "retry"}
            size={14}
            className={summaryLoading ? "spin" : ""}
          />
          Refresh
        </button>
        <button
          className="button button--ghost"
          type="button"
          onClick={downloadPatch}
          disabled={!canDownload}
        >
          <Icon name="download" size={14} />
          Download patch
        </button>
      </div>
    </>
  )

  const sheet = (
    <Sheet
      open={open}
      onClose={onClose}
      title="Changes"
      meta={meta || undefined}
      variant="dialog"
      size="xl"
      footer={footer}
    >
      {body}
    </Sheet>
  )
  if (!open || typeof document !== "undefined") return sheet
  return (
    <div className="sheet-backdrop sheet-backdrop--dialog">
      <div
        className="sheet sheet--xl sheet--dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Changes"
      >
        <header className="sheet__head">
          <div className="sheet__heading">
            <h2 className="sheet__title">Changes</h2>
            {meta ? <p className="sheet__meta">{meta}</p> : null}
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Close">
            <Icon name="x" size={22} />
          </button>
        </header>
        <div className="sheet__body">{body}</div>
        <footer className="sheet__foot">{footer}</footer>
      </div>
    </div>
  )
}
