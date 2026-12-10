export type ShortcutAction =
  | "toggle-terminal"
  | "new-job"
  | "new-quick-shot"
  | "next-project"
  | "previous-project"
  | "search-jobs"

export interface ShortcutKeyEvent {
  key: string
  code: string
  ctrlKey: boolean
  altKey: boolean
  metaKey: boolean
  shiftKey: boolean
}

export function shortcutForKey(event: ShortcutKeyEvent): ShortcutAction | null {
  if (!event.ctrlKey || event.altKey || event.metaKey) return null
  if (event.code === "Tab" || event.key === "Tab") {
    return event.shiftKey ? "previous-project" : "next-project"
  }
  const key = event.key.toLowerCase()
  if (event.code === "KeyN" || key === "n") {
    return event.shiftKey ? "new-quick-shot" : "new-job"
  }
  if (event.shiftKey) return null
  if (event.code === "KeyF" || key === "f") {
    return "search-jobs"
  }
  if (
    event.code === "KeyJ" ||
    event.code === "Backquote" ||
    key === "j" ||
    event.key === "`"
  ) {
    return "toggle-terminal"
  }
  return null
}

export type NewJobEnterAction = "start-now" | "queue"

export interface NewJobEnterKeyEvent {
  key: string
  ctrlKey: boolean
  altKey: boolean
  metaKey: boolean
  shiftKey: boolean
}

export function newJobEnterAction(
  event: NewJobEnterKeyEvent,
): NewJobEnterAction | null {
  if (event.key !== "Enter") return null
  if (event.shiftKey) return null
  if (event.altKey && (event.ctrlKey || event.metaKey)) return null
  if (event.altKey) return "queue"
  if (event.ctrlKey || event.metaKey) return "start-now"
  return null
}

export interface ShortcutHelpEntry {
  keys: string
  label: string
  action: ShortcutAction | null
}

export const SHORTCUT_HELP: ShortcutHelpEntry[] = [
  { keys: "Ctrl+J", label: "Toggle the terminal panel", action: "toggle-terminal" },
  { keys: "Ctrl+`", label: "Toggle the terminal panel", action: "toggle-terminal" },
  { keys: "Ctrl+F", label: "Search jobs", action: "search-jobs" },
  { keys: "Ctrl+N", label: "New job", action: "new-job" },
  { keys: "Ctrl+Shift+N", label: "New quick shot", action: "new-quick-shot" },
  { keys: "Ctrl+Tab", label: "Next project", action: "next-project" },
  {
    keys: "Ctrl+Shift+Tab",
    label: "Previous project",
    action: "previous-project",
  },
  { keys: "n", label: "New job when not typing in a field", action: null },
]

export type ProjectCycleDirection = 1 | -1

export function cycledProjectPath(
  paths: readonly string[],
  currentPath: string,
  direction: ProjectCycleDirection,
): string | null {
  if (paths.length < 2) return null
  const index = paths.indexOf(currentPath)
  if (index === -1) {
    return direction > 0 ? (paths[0] ?? null) : (paths[paths.length - 1] ?? null)
  }
  return paths[(index + direction + paths.length) % paths.length] ?? null
}

export function sameProjectPaths(
  a: readonly string[],
  b: readonly string[],
): boolean {
  if (a.length !== b.length) return false
  const paths = new Set(b)
  return a.every((path) => paths.has(path))
}
