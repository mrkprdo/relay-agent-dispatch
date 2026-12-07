export interface RelayWindowControls {
  minimize: () => void
  toggleMaximize: () => void
  close: () => void
  isMaximized: () => Promise<boolean>
  onMaximizedChange: (callback: (maximized: boolean) => void) => () => void
}

export const WINDOW_CONTROL_CHANNELS = {
  minimize: "relay-window:minimize",
  toggleMaximize: "relay-window:toggle-maximize",
  close: "relay-window:close",
  isMaximized: "relay-window:is-maximized",
  maximizedChanged: "relay-window:maximized-changed",
} as const
