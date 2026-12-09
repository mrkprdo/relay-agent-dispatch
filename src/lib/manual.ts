export const MANUAL_SEEN_KEY = "relay-manual-seen"
export const MANUAL_SHOW_ON_STARTUP_KEY = "relay-manual-show-on-startup"

export interface ManualStorage {
  getItem: (key: string) => string | null
  setItem: (key: string, value: string) => void
}

export function manualShowOnStartup(storage: ManualStorage): boolean {
  return storage.getItem(MANUAL_SHOW_ON_STARTUP_KEY) === "1"
}

export function shouldAutoShowManual(storage: ManualStorage): boolean {
  const show = storage.getItem(MANUAL_SHOW_ON_STARTUP_KEY)
  if (show === "1") return true
  if (show !== null) return false
  return storage.getItem(MANUAL_SEEN_KEY) !== "1"
}

export function setManualShowOnStartup(
  storage: ManualStorage,
  value: boolean,
): void {
  storage.setItem(MANUAL_SHOW_ON_STARTUP_KEY, value ? "1" : "0")
}

export function markManualSeen(storage: ManualStorage): void {
  storage.setItem(MANUAL_SEEN_KEY, "1")
}

export function browserManualStorage(): ManualStorage {
  return {
    getItem: (key: string) => {
      try {
        return window.localStorage.getItem(key)
      } catch {
        return null
      }
    },
    setItem: (key: string, value: string) => {
      try {
        window.localStorage.setItem(key, value)
      } catch {
        return
      }
    },
  }
}
