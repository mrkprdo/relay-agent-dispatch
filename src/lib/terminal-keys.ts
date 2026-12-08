export interface TerminalKeyEvent {
  key: string
  ctrlKey: boolean
  altKey: boolean
  metaKey: boolean
  shiftKey: boolean
}

export interface TerminalKeyOptions {
  hasSelection?: boolean
}

export type TerminalKeyAction =
  | { type: "interrupt" }
  | { type: "send"; data: string }
  | {
      type: "edit"
      edit: "home" | "end" | "kill-to-end" | "kill-line" | "delete-word-back"
    }
  | { type: "clear-output" }
  | { type: "submit-line" }

export function terminalKeyAction(
  event: TerminalKeyEvent,
  options: TerminalKeyOptions = {},
): TerminalKeyAction | null {
  if (!event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return null
  if (event.key.length !== 1) return null
  switch (event.key.toLowerCase()) {
    case "c":
      return options.hasSelection ? null : { type: "interrupt" }
    case "z":
      return { type: "send", data: "\x1a" }
    case "d":
      return { type: "send", data: "\x04" }
    case "\\":
      return { type: "send", data: "\x1c" }
    case "l":
      return { type: "clear-output" }
    case "m":
      return { type: "submit-line" }
    case "a":
      return { type: "edit", edit: "home" }
    case "e":
      return { type: "edit", edit: "end" }
    case "k":
      return { type: "edit", edit: "kill-to-end" }
    case "u":
      return { type: "edit", edit: "kill-line" }
    case "w":
      return { type: "edit", edit: "delete-word-back" }
    default:
      return null
  }
}
