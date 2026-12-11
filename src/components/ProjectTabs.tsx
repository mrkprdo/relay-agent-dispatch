import type { ProjectSummary } from "../../shared/types"

interface ProjectTabsProps {
  projects: ProjectSummary[]
  activePath: string
  onSelect: (path: string) => void
}

function projectName(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean)
  return parts.at(-1) ?? path
}

const STATUS_LABELS = {
  running: "Running",
  done: "Done",
  failed: "Failed",
  none: "No run",
} as const

function lastStatus(project: ProjectSummary): keyof typeof STATUS_LABELS {
  if (project.lastStatus) return project.lastStatus
  if (project.active > 0) return "running"
  if (project.done === 0 && project.failed === 0) return "none"
  return project.failed > project.done ? "failed" : "done"
}

export function ProjectTabs({ projects, activePath, onSelect }: ProjectTabsProps) {
  if (projects.length === 0) return null
  return (
    <div className="project-tabs" role="tablist" aria-label="Open projects">
      {projects.map((project) => {
        const isActive = project.path === activePath
        const status = lastStatus(project)
        const name = projectName(project.path)
        return (
          <button
            key={project.path}
            type="button"
            role="tab"
            aria-selected={isActive}
            className={`project-tab${isActive ? " is-active" : ""}`}
            title={`${name} — ${STATUS_LABELS[status]} · ${project.path}`}
            disabled={!project.exists}
            onClick={() => onSelect(project.path)}
          >
            <span className="project-tab__name">{name}</span>
            <span
              className={`project-tab__status project-tab__status--${status}`}
              title={`Last status: ${STATUS_LABELS[status]}`}
            >
              <span className="project-tab__dot" aria-hidden="true" />
              {STATUS_LABELS[status]}
            </span>
          </button>
        )
      })}
    </div>
  )
}
