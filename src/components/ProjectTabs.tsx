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

export function ProjectTabs({ projects, activePath, onSelect }: ProjectTabsProps) {
  if (projects.length === 0) return null
  return (
    <div className="project-tabs" role="tablist" aria-label="Open projects">
      {projects.map((project) => {
        const isActive = project.path === activePath
        const badges = [
          { value: project.active, label: "active jobs", tone: "live" },
          { value: project.failed, label: "failed jobs", tone: "bad" },
          { value: project.pendingPermissions, label: "pending approvals", tone: "bad" },
          { value: project.pendingInquiries, label: "pending questions", tone: "" },
        ].filter((badge) => badge.value > 0)
        return (
          <button
            key={project.path}
            type="button"
            role="tab"
            aria-selected={isActive}
            className={`project-tab${isActive ? " is-active" : ""}`}
            title={project.path}
            disabled={!project.exists}
            onClick={() => onSelect(project.path)}
          >
            <span className="project-tab__name">{projectName(project.path)}</span>
            {badges.map((badge) => (
              <span
                key={badge.label}
                className={`project-tab__badge${badge.tone ? ` project-tab__badge--${badge.tone}` : ""}`}
                title={`${badge.value} ${badge.label}`}
              >
                {badge.value}
              </span>
            ))}
          </button>
        )
      })}
    </div>
  )
}
