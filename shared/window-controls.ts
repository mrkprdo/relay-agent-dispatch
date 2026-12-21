export interface RelayNotifyPayload {
  title: string
  body: string
  jobID?: string | null
  projectPath?: string | null
}

export interface RelayTrayState {
  active: number
  attention: number
  label: string
}

export interface RelayWindowControls {
  minimize: () => void
  toggleMaximize: () => void
  close: () => void
  isMaximized: () => Promise<boolean>
  onMaximizedChange: (callback: (maximized: boolean) => void) => () => void
  notify: (payload: RelayNotifyPayload) => void
  setTrayState: (state: RelayTrayState) => void
  onFocusTask: (callback: (payload: { jobID: string | null; projectPath: string | null }) => void) => () => void
}

export const WINDOW_CONTROL_CHANNELS = {
  minimize: "relay-window:minimize",
  toggleMaximize: "relay-window:toggle-maximize",
  close: "relay-window:close",
  isMaximized: "relay-window:is-maximized",
  maximizedChanged: "relay-window:maximized-changed",
  notify: "relay-window:notify",
  trayState: "relay-window:tray-state",
  focusTask: "relay-window:focus-task",
} as const
