export type ShortcutAction =
  | "toggle-terminal"
  | "new-job"
  | "new-quick-shot"
  | "next-project"
  | "previous-project"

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
