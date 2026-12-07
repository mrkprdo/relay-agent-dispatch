import { useEffect, useState } from "react"
import type { RelayWindowControls } from "../../shared/window-controls"

declare global {
  interface Window {
    relayWindow?: RelayWindowControls
  }
}

export interface RelayWindowState {
  controls: RelayWindowControls
  maximized: boolean
}

export function useRelayWindow(): RelayWindowState | null {
  const [state, setState] = useState<RelayWindowState | null>(null)

  useEffect(() => {
    const controls = window.relayWindow
    if (!controls) return
    setState({ controls, maximized: false })
    void controls.isMaximized().then((maximized) => {
      setState({ controls, maximized })
    })
    return controls.onMaximizedChange((maximized) => {
      setState({ controls, maximized })
    })
  }, [])

  return state
}
