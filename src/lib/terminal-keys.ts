export interface TerminalShortcutHelpEntry {
  keys: string
  label: string
}

export interface TerminalCopyKeyEvent {
  type: string
  key: string
  ctrlKey: boolean
  altKey: boolean
  metaKey: boolean
  shiftKey: boolean
}

export type TerminalCopyAction = "copy" | "copy-keep-selection"

export function terminalCopyAction(
  event: TerminalCopyKeyEvent,
  hasSelection: boolean,
): TerminalCopyAction | null {
  if (event.type !== "keydown" || !hasSelection) return null
  if (!event.ctrlKey || event.altKey || event.metaKey) return null
  if (event.key.toLowerCase() !== "c") return null
  return event.shiftKey ? "copy-keep-selection" : "copy"
}

export const TERMINAL_SHORTCUT_HELP: TerminalShortcutHelpEntry[] = [
  {
    keys: "Ctrl+C",
    label:
      "Copy the selection, or send an interrupt to the shell when nothing is selected",
  },
  { keys: "Ctrl+V", label: "Paste into the shell" },
  { keys: "Ctrl+Shift+C", label: "Copy the selection" },
  {
    keys: "Tab",
    label: "Complete commands and file paths inside the shell itself",
  },
  { keys: "Ctrl+J / Ctrl+`", label: "Toggle the terminal panel" },
]
