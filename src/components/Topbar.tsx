import type { AppState } from "../../shared/types"
import { useRelayWindow } from "../lib/useRelayWindow"
import { useTheme } from "../theme"
import { GitStatusButton } from "./GitStatus"
import { Icon } from "./Icon"

interface TopbarProps {
  state: AppState
  scanning: boolean
  onSettings: () => void
  onProjects: () => void
  onScan: () => void
  onManual: () => void
  onAnalytics: () => void
}

function projectName(path: string): string {
  if (!path) return "No project"
  const parts = path.split(/[\\/]/).filter(Boolean)
  return parts.at(-1) ?? path
}

export function Topbar({
  state,
  scanning,
  onSettings,
  onProjects,
  onScan,
  onManual,
  onAnalytics,
}: TopbarProps) {
  const connection = state.connection
  const theme = useTheme()
  const active = state.tasks.some((task) =>
    ["planning", "running", "reviewing"].includes(task.status),
  )
  const connectionLabel = connection.ok
    ? connection.version
      ? `OpenCode ${connection.version}`
      : "OpenCode connected"
    : "OpenCode offline"
  const relayWindow = useRelayWindow()

  return (
    <header
      className={`topbar${relayWindow ? " is-electron" : ""}`}
      onDoubleClick={(event) => {
        if (!relayWindow) return
        if ((event.target as HTMLElement).closest("button, a, input, select, textarea")) return
        relayWindow.controls.toggleMaximize()
      }}
    >
      <div className="topbar__brand">
        <span className="brand-mark" aria-hidden="true">
          <svg viewBox="0 0 32 32" xmlns="http://www.w3.org/2000/svg">
            <rect width="32" height="32" rx="9" fill="#006A6A" />
            <circle cx="10" cy="21" r="3" fill="#fff" />
            <circle cx="22" cy="11" r="3" fill="#fff" />
            <path
              d="M12.4 19c3-4 5.6-5.4 7.4-6"
              stroke="#fff"
              strokeWidth="2.6"
              strokeLinecap="round"
              fill="none"
            />
          </svg>
        </span>
        <div className="brand__text">
          <span className="brand__name">Relay</span>
          <span className="brand__sub">agent dispatch</span>
        </div>
      </div>

      <button
        className="project-chip"
        onClick={onProjects}
        title={
          state.settings.projectPath
            ? `${state.settings.projectPath} · Ctrl+Shift+Tab cycles projects`
            : "Choose a project folder"
        }
      >
        <Icon name="folder" size={18} />
        <span className="project-chip__name">{projectName(state.settings.projectPath)}</span>
        <Icon name="chevron-down" size={16} className="project-chip__chevron" />
      </button>

      {state.settings.projectPath ? (
        <GitStatusButton projectPath={state.settings.projectPath} active={active} />
      ) : null}

      <div className="topbar__status">
        <span
          className={`connection-chip${connection.ok ? " is-online" : " is-offline"}`}
          title={connection.error ?? connection.url ?? connectionLabel}
        >
          <span className="connection-chip__dot" />
          <span className="connection-chip__label">{connectionLabel}</span>
          <span className="connection-chip__short">{connection.ok ? "Online" : "Offline"}</span>
        </span>
      </div>

      <div className="topbar__actions">
        <button
          className="button button--tonal button--small"
          onClick={onAnalytics}
          title="Analytics"
          aria-label="Analytics"
        >
          <Icon name="chart" size={20} />
          Analytics
        </button>
        {state.settings.projectPath ? (
          <button
            className="icon-button"
            onClick={onScan}
            title="Rescan project context"
            aria-label="Rescan project context"
            disabled={scanning}
          >
            <Icon name={scanning ? "loader" : "scan"} size={20} className={scanning ? "spin" : ""} />
          </button>
        ) : null}
        <button
          className="icon-button"
          onClick={onManual}
          title="Relay manual"
          aria-label="Open Relay manual"
        >
          <Icon name="book" size={20} />
        </button>
        <button
          className="icon-button"
          onClick={theme.toggle}
          title={theme.resolved === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          aria-label={theme.resolved === "dark" ? "Switch to light theme" : "Switch to dark theme"}
        >
          <Icon name={theme.resolved === "dark" ? "sun" : "moon"} size={20} />
        </button>
        <button
          className="icon-button"
          onClick={onSettings}
          title="Settings"
          aria-label="Settings"
        >
          <Icon name="settings" size={20} />
        </button>
      </div>

      {relayWindow ? (
        <div className="window-controls">
          <button
            className="icon-button window-control"
            onClick={() => relayWindow.controls.minimize()}
            title="Minimize"
            aria-label="Minimize"
          >
            <Icon name="minimize" size={16} />
          </button>
          <button
            className="icon-button window-control"
            onClick={() => relayWindow.controls.toggleMaximize()}
            title={relayWindow.maximized ? "Restore" : "Maximize"}
            aria-label={relayWindow.maximized ? "Restore" : "Maximize"}
          >
            <Icon name={relayWindow.maximized ? "restore" : "maximize"} size={16} />
          </button>
          <button
            className="icon-button window-control window-control--close"
            onClick={() => relayWindow.controls.close()}
            title="Close"
            aria-label="Close"
          >
            <Icon name="x" size={18} />
          </button>
        </div>
      ) : null}
    </header>
  )
}
