import { useEffect, useState } from "react"
import type { AppState, ProjectSummary } from "../../shared/types"
import { formatRelative, plural } from "../lib/format"
import { ConfirmDialog } from "./ConfirmDialog"
import { FolderPicker } from "./FolderPicker"
import { Icon } from "./Icon"
import { Sheet } from "./Sheet"

interface ProjectSwitcherProps {
  open: boolean
  state: AppState
  now: number
  onClose: () => void
  onSelect: (path: string) => void
  onRemove: (path: string) => void
}

function projectName(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean)
  return parts.at(-1) ?? path
}

function removeMessage(project: ProjectSummary): string {
  const jobs =
    project.taskCount > 0
      ? ` along with its ${plural(project.taskCount, "job")} and history`
      : " and its empty queue"
  const active = project.isActive
    ? " This is the current project, so the view will be cleared; other projects keep running."
    : ""
  const missing =
    project.exists === false
      ? " The folder itself is already gone, so only the Relay record is removed."
      : ""
  return `“${project.path}” will be removed from Relay${jobs}. The folder and OpenCode sessions are not deleted.${active}${missing}`
}

function ProjectRow({
  project,
  now,
  onSelect,
  onRemove,
}: {
  project: ProjectSummary
  now: number
  onSelect: (path: string) => void
  onRemove: (project: ProjectSummary) => void
}) {
  const parts = [
    plural(project.taskCount, "job"),
    `${project.queued} queued`,
    `${project.active} active`,
    `${project.done} done`,
  ]
  const name = projectName(project.path)
  const stale = project.exists === false
  return (
    <div
      className={`project-row${project.isActive ? " is-active" : ""}${stale ? " is-stale" : ""}`}
      style={stale ? { opacity: 0.62 } : undefined}
    >
      <button
        className="project-row__select"
        onClick={() => onSelect(project.path)}
        disabled={project.isActive || stale}
        title={stale ? "Folder is missing — open its new location below or remove it" : undefined}
      >
        <span className="project-row__icon">
          <Icon name="folder" size={16} />
        </span>
        <span className="project-row__main">
          <span className="project-row__name">
            {name}
            {project.active > 0 ? (
              <span className="status-chip status-chip--live">Running</span>
            ) : null}
            {project.paused && project.active === 0 ? (
              <span className="status-chip status-chip--idle">Paused</span>
            ) : null}
            {project.isActive ? (
              <span className="status-chip status-chip--live">Current</span>
            ) : null}
            {stale ? (
              <span className="status-chip status-chip--idle">Missing</span>
            ) : null}
          </span>
          <span className="project-row__path">{project.path}</span>
          <span className="project-row__meta">
            {stale ? (
              <span className="tone-bad">Folder moved, renamed, or deleted</span>
            ) : null}
            {parts.join(" · ")}
            {project.failed > 0 ? (
              <span className="tone-bad">{project.failed} failed</span>
            ) : null}
            {project.pendingPermissions > 0 ? (
              <span className="tone-bad">{project.pendingPermissions} approval</span>
            ) : null}
            {project.pendingInquiries > 0 ? (
              <span>{project.pendingInquiries} question</span>
            ) : null}
            <span>{project.scannedAt ? "context cached" : "no context cache"}</span>
            <span>worked {formatRelative(project.lastActiveAt, now)}</span>
          </span>
        </span>
        {project.isActive || stale ? null : (
          <Icon name="chevron-right" size={13} className="project-row__chevron" />
        )}
      </button>
      <button
        className="project-row__remove icon-button"
        onClick={() => onRemove(project)}
        disabled={project.active > 0}
        aria-label={`Remove ${project.path} from Relay`}
        title={
          project.active > 0
            ? "Stop this project's active jobs before removing it"
            : `Remove ${project.path} from Relay`
        }
      >
        <Icon name="trash" size={17} />
      </button>
    </div>
  )
}

export function ProjectSwitcher({
  open,
  state,
  now,
  onClose,
  onSelect,
  onRemove,
}: ProjectSwitcherProps) {
  const [folderOpen, setFolderOpen] = useState(false)
  const [removeTarget, setRemoveTarget] = useState<ProjectSummary | null>(null)
  const [reattachPath, setReattachPath] = useState<string | null>(null)
  const initialPath = state.settings.projectPath || state.projects[0]?.path || ""
  const staleProjects = state.projects.filter((project) => project.exists === false)

  useEffect(() => {
    if (!open) {
      setFolderOpen(false)
      setRemoveTarget(null)
      setReattachPath(null)
    }
  }, [open])

  return (
    <>
      <Sheet
        open={open}
        onClose={onClose}
        title="Projects"
        meta="Switch the view without stopping any queue"
        size="md"
        variant="dialog"
        disableEscape={folderOpen || Boolean(removeTarget) || reattachPath !== null}
        footer={
          <div className="sheet__actions sheet__actions--spread">
            <span className="sheet__hint">
              Every project keeps its own queue. Opening a listed folder focuses it instead of
              adding a duplicate. Missing folders stay greyed until removed; opening their new
              location reattaches the jobs.
            </span>
            <button className="button button--ghost" onClick={onClose} type="button">
              Close
            </button>
          </div>
        }
      >
        <div className="projects">
          {state.projects.length === 0 ? (
            <div className="projects__empty">
              <Icon name="queue" size={20} />
              <p>No project history yet. Open a folder to start the first queue.</p>
            </div>
          ) : (
            <div className="project-list">
              {state.projects.map((project) => (
                <ProjectRow
                  key={project.path}
                  project={project}
                  now={now}
                  onSelect={onSelect}
                  onRemove={setRemoveTarget}
                />
              ))}
            </div>
          )}

          <button
            className="project-row project-row--browse"
            onClick={() => setFolderOpen(true)}
          >
            <span className="project-row__icon">
              <Icon name="plus" size={16} />
            </span>
            <span className="project-row__main">
              <span className="project-row__name">Open another folder</span>
              <span className="project-row__path">
                Pick a repository. An existing project is focused, not duplicated.
              </span>
            </span>
            <Icon name="folder" size={15} className="project-row__chevron" />
          </button>
          {staleProjects.length > 0 ? (
            <p className="section-note">
              Renamed or moved a folder? Open the new location — jobs from the old folder will
              reappear here.
            </p>
          ) : null}
        </div>
      </Sheet>

      <FolderPicker
        open={folderOpen}
        initialPath={initialPath}
        onClose={() => setFolderOpen(false)}
        onSelect={(path) => {
          setFolderOpen(false)
          const known = state.projects.some((project) => project.path === path)
          if (!known && staleProjects.length > 0) {
            setReattachPath(path)
          } else {
            onSelect(path)
          }
        }}
      />

      <ConfirmDialog
        open={reattachPath !== null}
        title={reattachPath ? `Open “${projectName(reattachPath)}”?` : "Open folder?"}
        message={
          reattachPath
            ? `“${reattachPath}” is not in the project list yet. If this is a renamed or moved folder, jobs from the old folder will reappear here instead of starting empty.`
            : ""
        }
        confirmLabel="Open folder"
        onClose={() => setReattachPath(null)}
        onConfirm={() => {
          const target = reattachPath
          setReattachPath(null)
          if (target) onSelect(target)
        }}
      />

      <ConfirmDialog
        open={Boolean(removeTarget)}
        title={
          removeTarget
            ? `Remove “${projectName(removeTarget.path)}”?`
            : "Remove project?"
        }
        message={removeTarget ? removeMessage(removeTarget) : ""}
        confirmLabel="Remove project"
        tone="danger"
        onClose={() => setRemoveTarget(null)}
        onConfirm={() => {
          const target = removeTarget
          setRemoveTarget(null)
          if (target) onRemove(target.path)
        }}
      />
    </>
  )
}
