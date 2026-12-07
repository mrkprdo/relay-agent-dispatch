import { useEffect, useState } from "react"
import type { RelayUpdatesApi } from "../../shared/updates"

declare global {
  interface Window {
    relayUpdates?: RelayUpdatesApi
  }
}

export function useRelayUpdates(): RelayUpdatesApi | null {
  const [api, setApi] = useState<RelayUpdatesApi | null>(null)

  useEffect(() => {
    const updates = window.relayUpdates
    if (!updates) return
    setApi(updates)
  }, [])

  return api
}
