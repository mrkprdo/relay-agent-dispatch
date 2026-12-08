import type { TerminalCompletionCandidate, TerminalShellId } from "../../shared/types"

export type { TerminalCompletionCandidate }

export interface SplitCompletionToken {
  start: number
  token: string
  isFirstToken: boolean
  dirPart: string
  namePrefix: string
  quote: string
}

export interface MergeCompletionResult {
  line: string
  caret: number
}

const SHELL_COMMANDS: Record<TerminalShellId, readonly string[]> = {
  powershell: [
    "cd",
    "pwd",
    "echo",
    "clear",
    "cls",
    "ls",
    "dir",
    "cat",
    "git",
    "npm",
    "npx",
    "node",
    "code",
  ],
  cmd: ["cd", "pwd", "echo", "cls", "dir", "type", "git", "npm", "npx", "node", "code"],
  gitbash: ["cd", "pwd", "echo", "clear", "ls", "cat", "git", "npm", "npx", "node", "code"],
  wsl: ["cd", "pwd", "echo", "clear", "ls", "cat", "git", "npm", "npx", "node", "code"],
}

function isSeparator(ch: string): boolean {
  return ch === " " || ch === "\t"
}

function clampCaret(line: string, caret: number): number {
  return Math.max(0, Math.min(caret, line.length))
}

export function splitCompletionToken(line: string, caret: number): SplitCompletionToken {
  const end = clampCaret(line, caret)
  let start = end
  while (start > 0 && !isSeparator(line.charAt(start - 1))) {
    start -= 1
  }
  const token = line.slice(start, end)
  const firstChar = token.charAt(0)
  const quote = firstChar === "'" || firstChar === '"' ? firstChar : ""
  const rest = token.slice(quote.length)
  const separatorIndex = Math.max(rest.lastIndexOf("/"), rest.lastIndexOf("\\"))
  const dirPart = separatorIndex === -1 ? "" : rest.slice(0, separatorIndex + 1)
  const namePrefix = rest.slice(dirPart.length)
  return {
    start,
    token,
    isFirstToken: line.slice(0, start).trim() === "",
    dirPart,
    namePrefix,
    quote,
  }
}

export function filterCandidates(
  entries: readonly TerminalCompletionCandidate[],
  namePrefix: string,
): TerminalCompletionCandidate[] {
  const prefix = namePrefix.toLowerCase()
  return entries.filter((entry) => entry.name.toLowerCase().startsWith(prefix))
}

export function commonPrefix(names: readonly string[]): string {
  const first = names[0] ?? ""
  let length = first.length
  for (const name of names) {
    length = Math.min(length, name.length)
    let index = 0
    while (
      index < length &&
      name.charAt(index).toLowerCase() === first.charAt(index).toLowerCase()
    ) {
      index += 1
    }
    length = index
    if (length === 0) return ""
  }
  return first.slice(0, length)
}

export function mergeCompletion(
  line: string,
  caret: number,
  entry: TerminalCompletionCandidate,
  separator: string,
): MergeCompletionResult {
  const end = clampCaret(line, caret)
  const split = splitCompletionToken(line, end)
  const nameStart = split.start + split.quote.length + split.dirPart.length
  const completed = entry.name + (entry.isDirectory ? separator : " ")
  return {
    line: line.slice(0, nameStart) + completed + line.slice(end),
    caret: nameStart + completed.length,
  }
}

export function commandCandidates(
  shellId: TerminalShellId,
  history: readonly string[],
): string[] {
  const seen = new Set<string>()
  const candidates: string[] = []
  const add = (command: string): void => {
    const key = command.toLowerCase()
    if (!command || seen.has(key)) return
    seen.add(key)
    candidates.push(command)
  }
  for (const command of SHELL_COMMANDS[shellId]) add(command)
  for (const entry of history) {
    const trimmed = entry.trim()
    if (!trimmed) continue
    add(trimmed.split(/\s+/)[0] ?? "")
  }
  return candidates
}
