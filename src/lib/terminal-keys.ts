export interface TerminalShortcutHelpEntry {
  keys: string
  label: string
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
