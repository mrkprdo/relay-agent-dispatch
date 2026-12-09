import { useEffect, useRef, useState } from "react"
import type { PointerEvent as ReactPointerEvent } from "react"
import type {
  TerminalCompletionCandidate,
  TerminalServerEvent,
  TerminalShellId,
  TerminalShellInfo,
} from "../../shared/types"
import { api } from "../api"
import {
  commandCandidates,
  commonPrefix,
  filterCandidates,
  mergeCompletion,
  splitCompletionToken,
} from "../lib/terminal-completion"
import { terminalKeyAction } from "../lib/terminal-keys"
import { DocsButton } from "./DocsButton"
import { Icon } from "./Icon"

const MIN_HEIGHT = 140
const DEFAULT_HEIGHT = 280
const MAX_LINE_COUNT = 2000

class TerminalBuffer {
  private lines: string[] = [""]
  private col = 0
  private escapeState = 0

  reset(text = ""): void {
    this.lines = [""]
    this.col = 0
    this.escapeState = 0
    if (text) this.write(text)
  }

  text(): string {
    return this.lines.join("\n")
  }

  write(data: string): void {
    for (const ch of data) {
      if (this.escapeState === 1) {
        if (ch === "[") this.escapeState = 2
        else if (ch === "]") this.escapeState = 3
        else if (ch === "(" || ch === ")") this.escapeState = 5
        else this.escapeState = 0
        continue
      }
      if (this.escapeState === 2) {
        const code = ch.codePointAt(0) ?? 0
        if (code >= 0x40 && code <= 0x7e) this.escapeState = 0
        continue
      }
      if (this.escapeState === 3) {
        if (ch === "\x07") this.escapeState = 0
        else if (ch === "\x1b") this.escapeState = 4
        continue
      }
      if (this.escapeState === 4 || this.escapeState === 5) {
        this.escapeState = 0
        continue
      }
      if (ch === "\x1b") {
        this.escapeState = 1
      } else if (ch === "\n") {
        this.lines.push("")
        this.col = 0
      } else if (ch === "\r") {
        this.col = 0
      } else if (ch === "\b") {
        this.col = Math.max(0, this.col - 1)
      } else if (ch === "\t") {
        this.insert("\t")
      } else if (ch.codePointAt(0)! >= 0x20) {
        this.insert(ch)
      }
    }
    if (this.lines.length > MAX_LINE_COUNT) {
      this.lines.splice(0, this.lines.length - MAX_LINE_COUNT)
    }
  }

  private insert(ch: string): void {
    const last = this.lines.length - 1
    const line = this.lines[last] ?? ""
    if (this.col < line.length) {
      this.lines[last] = line.slice(0, this.col) + ch + line.slice(this.col + 1)
    } else if (this.col > line.length) {
      this.lines[last] = line + " ".repeat(this.col - line.length) + ch
    } else {
      this.lines[last] = line + ch
    }
    this.col += 1
  }
}

interface CompletionDropdown {
  entries: TerminalCompletionCandidate[]
  start: number
  dirPart: string
  quote: string
  selectedIndex: number
}

function completionSeparator(shellId: TerminalShellId): string {
  return shellId === "powershell" || shellId === "cmd" ? "\\" : "/"
}

interface TerminalPanelProps {
  open: boolean
  projectPath: string
  height: number
  onToggle: () => void
  onHeightChange: (height: number) => void
}

export function clampTerminalHeight(height: number): number {
  const max = Math.max(MIN_HEIGHT + 60, window.innerHeight - 180)
  return Math.min(max, Math.max(MIN_HEIGHT, Math.round(height)))
}

export { DEFAULT_HEIGHT, MIN_HEIGHT }

const DEFAULT_SHELLS: TerminalShellInfo[] = [
  { id: "powershell", label: "PowerShell", available: true, detail: null },
  { id: "cmd", label: "Command Prompt", available: true, detail: null },
  { id: "gitbash", label: "Git Bash", available: true, detail: null },
  { id: "wsl", label: "WSL", available: true, detail: null },
]

function storedShellId(): TerminalShellId {
  try {
    const value = window.localStorage.getItem("relay-terminal-shell")
    if (value === "cmd" || value === "gitbash" || value === "wsl") return value
  } catch {
    return "powershell"
  }
  return "powershell"
}

export function TerminalPanel({
  open,
  projectPath,
  height,
  onToggle,
  onHeightChange,
}: TerminalPanelProps) {
  const bufferRef = useRef(new TerminalBuffer())
  const outputRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const stickRef = useRef(true)
  const frameRef = useRef<number | null>(null)
  const historyRef = useRef<string[]>([])
  const historyIndexRef = useRef(-1)
  const draftRef = useRef("")
  const completionRequestRef = useRef(0)
  const [renderTick, setRenderTick] = useState(0)
  const [line, setLine] = useState("")
  const [cwd, setCwd] = useState(projectPath)
  const [shell, setShell] = useState("")
  const [shells, setShells] = useState<TerminalShellInfo[]>(DEFAULT_SHELLS)
  const [shellId, setShellId] = useState<TerminalShellId>(storedShellId)
  const [status, setStatus] = useState<"connecting" | "ready" | "exited" | "error">(
    "connecting",
  )
  const [completions, setCompletions] = useState<CompletionDropdown | null>(null)

  function scheduleRender(): void {
    if (frameRef.current !== null) return
    frameRef.current = window.requestAnimationFrame(() => {
      frameRef.current = null
      setRenderTick((tick) => tick + 1)
    })
  }

  function appendNotice(message: string): void {
    bufferRef.current.write(`${message}\r\n`)
    scheduleRender()
  }

  useEffect(() => {
    try {
      window.localStorage.setItem("relay-terminal-shell", shellId)
    } catch {
      return
    }
  }, [shellId])

  useEffect(() => {
    completionRequestRef.current += 1
    setCompletions(null)
  }, [open, projectPath, shellId])

  useEffect(() => {
    if (!open) return
    let cancelled = false
    void api
      .terminalShells()
      .then(({ shells: available, current }) => {
        if (cancelled) return
        setShells(available)
        setShellId((previous) => {
          if (available.some((entry) => entry.id === previous && entry.available)) {
            return previous
          }
          const fallback =
            available.find((entry) => entry.id === current && entry.available) ??
            available.find((entry) => entry.available)
          return fallback?.id ?? previous
        })
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    setStatus("connecting")
    const source = new EventSource(`/api/terminal/events?shell=${shellId}`)
    source.onmessage = (event) => {
      let payload: TerminalServerEvent
      try {
        payload = JSON.parse(event.data) as TerminalServerEvent
      } catch {
        return
      }
      if (payload.type === "replay") {
        bufferRef.current.reset(payload.data)
        setCwd(payload.cwd)
        setShell(payload.shell)
        setShellId(payload.shellId)
        setStatus(payload.running ? "ready" : "exited")
        scheduleRender()
      } else if (payload.type === "output") {
        bufferRef.current.write(payload.data)
        scheduleRender()
      } else if (payload.type === "started") {
        setCwd(payload.cwd)
        setShell(payload.shell)
        setShellId(payload.shellId)
        setStatus("ready")
      } else if (payload.type === "exit") {
        bufferRef.current.write(
          `\r\n[Shell exited${payload.code === null ? "" : ` (${payload.code})`} — starting a new shell resets to the project folder]\r\n`,
        )
        setStatus("exited")
        scheduleRender()
      }
    }
    source.onerror = () => {
      if (source.readyState === EventSource.CLOSED) setStatus("error")
    }
    return () => source.close()
  }, [open, projectPath, shellId])

  useEffect(() => {
    if (!open) return
    const frame = window.requestAnimationFrame(() => inputRef.current?.focus())
    return () => window.cancelAnimationFrame(frame)
  }, [open])

  useEffect(() => {
    if (!stickRef.current) return
    const element = outputRef.current
    if (element) element.scrollTop = element.scrollHeight
  }, [renderTick, open])

  useEffect(
    () => () => {
      if (frameRef.current !== null) window.cancelAnimationFrame(frameRef.current)
    },
    [],
  )

  function restoreCaret(caret: number): void {
    window.requestAnimationFrame(() => {
      inputRef.current?.setSelectionRange(caret, caret)
    })
  }

  function replaceLine(nextLine: string, caret: number): void {
    setLine(nextLine)
    restoreCaret(caret)
  }

  function closeCompletions(): void {
    completionRequestRef.current += 1
    setCompletions(null)
  }

  function applyCompletion(
    entry: TerminalCompletionCandidate,
    snapshot: CompletionDropdown,
  ): void {
    const caret = inputRef.current?.selectionStart ?? line.length
    const nameStart = snapshot.start + snapshot.quote.length + snapshot.dirPart.length
    const completed =
      entry.name +
      (entry.isDirectory ? completionSeparator(shellId) : " ")
    const nextLine = line.slice(0, nameStart) + completed + line.slice(caret)
    closeCompletions()
    replaceLine(nextLine, nameStart + completed.length)
  }

  async function startCompletion(): Promise<void> {
    const caret = inputRef.current?.selectionStart ?? line.length
    const split = splitCompletionToken(line, caret)
    const separator = completionSeparator(shellId)
    const requestID = (completionRequestRef.current += 1)
    let candidates: TerminalCompletionCandidate[]
    if (split.isFirstToken) {
      candidates = commandCandidates(shellId, historyRef.current).map((name) => ({
        name,
        isDirectory: false,
      }))
    } else {
      try {
        candidates = await api.terminalCompletions(split.dirPart)
      } catch {
        candidates = []
      }
      if (requestID !== completionRequestRef.current) return
    }
    const filtered = filterCandidates(candidates, split.namePrefix)
    if (filtered.length === 0) return
    if (filtered.length === 1) {
      const entry = filtered[0]
      if (!entry) return
      const result = mergeCompletion(line, caret, entry, separator)
      replaceLine(result.line, result.caret)
      return
    }
    const prefix = commonPrefix(filtered.map((entry) => entry.name))
    if (prefix.length > split.namePrefix.length) {
      const nameStart = split.start + split.quote.length + split.dirPart.length
      replaceLine(
        line.slice(0, nameStart) + prefix + line.slice(caret),
        nameStart + prefix.length,
      )
      return
    }
    setCompletions({
      entries: filtered,
      start: split.start,
      dirPart: split.dirPart,
      quote: split.quote,
      selectedIndex: -1,
    })
  }

  async function submitLine(): Promise<void> {
    closeCompletions()
    const value = line
    setLine("")
    historyIndexRef.current = -1
    draftRef.current = ""
    if (!value.trim()) return
    historyRef.current = [...historyRef.current, value].slice(-200)
    const lowered = value.trim().toLowerCase()
    if (lowered === "clear" || lowered === "cls") {
      bufferRef.current.reset()
      scheduleRender()
      return
    }
    try {
      await api.terminalInput(`${value}\n`)
    } catch (caught) {
      appendNotice(
        `[Relay terminal] ${caught instanceof Error ? caught.message : "Could not reach the Relay server"}`,
      )
    }
  }

  async function interrupt(): Promise<void> {
    closeCompletions()
    setLine("")
    historyIndexRef.current = -1
    draftRef.current = ""
    appendNotice("^C")
    try {
      await api.terminalInterrupt()
    } catch (caught) {
      appendNotice(
        `[Relay terminal] ${caught instanceof Error ? caught.message : "Could not reach the Relay server"}`,
      )
    }
  }

  async function restart(): Promise<void> {
    appendNotice("[Relay terminal] Restarting shell…")
    try {
      await api.terminalRestart()
    } catch (caught) {
      appendNotice(
        `[Relay terminal] ${caught instanceof Error ? caught.message : "Could not restart the shell"}`,
      )
    }
  }

  async function changeShell(next: TerminalShellId): Promise<void> {
    if (next === shellId) return
    try {
      await api.terminalRestart(next)
      setShellId(next)
    } catch (caught) {
      appendNotice(
        `[Relay terminal] ${caught instanceof Error ? caught.message : "Could not restart the shell"}`,
      )
    }
  }

  function onInputKeyDown(event: React.KeyboardEvent<HTMLInputElement>): void {
    const plainKey =
      !event.ctrlKey && !event.altKey && !event.metaKey
    if (completions && plainKey) {
      if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        event.preventDefault()
        const count = completions.entries.length
        if (count > 0) {
          const selectedIndex =
            event.key === "ArrowDown"
              ? (completions.selectedIndex + 1) % count
              : completions.selectedIndex <= 0
                ? count - 1
                : completions.selectedIndex - 1
          setCompletions({ ...completions, selectedIndex })
        }
        return
      }
      if (event.key === "Enter") {
        event.preventDefault()
        const entry = completions.entries[completions.selectedIndex]
        if (entry) applyCompletion(entry, completions)
        return
      }
      if (event.key === "Escape") {
        event.preventDefault()
        closeCompletions()
        return
      }
      if (event.key === "Tab") {
        event.preventDefault()
        const count = completions.entries.length
        if (count > 0) {
          const selectedIndex = event.shiftKey
            ? completions.selectedIndex <= 0
              ? count - 1
              : completions.selectedIndex - 1
            : (completions.selectedIndex + 1) % count
          setCompletions({ ...completions, selectedIndex })
        }
        return
      }
    }
    if (event.key === "Tab" && plainKey) {
      event.preventDefault()
      void startCompletion()
      return
    }
    const input = inputRef.current
    const hasSelection =
      window.getSelection()?.isCollapsed === false ||
      (input !== null && input.selectionStart !== input.selectionEnd)
    const action = terminalKeyAction(event, { hasSelection })
    if (action) {
      if (action.type === "interrupt") {
        event.preventDefault()
        void interrupt()
        return
      }
      if (action.type === "send") {
        event.preventDefault()
        void api
          .terminalInput(action.data)
          .catch((caught: unknown) => {
            appendNotice(
              `[Relay terminal] ${caught instanceof Error ? caught.message : "Could not reach the Relay server"}`,
            )
          })
        return
      }
      if (action.type === "clear-output") {
        event.preventDefault()
        bufferRef.current.reset()
        scheduleRender()
        return
      }
      if (action.type === "submit-line") {
        event.preventDefault()
        void submitLine()
        return
      }
      event.preventDefault()
      const caret = input?.selectionStart ?? line.length
      if (action.edit === "home") {
        restoreCaret(0)
      } else if (action.edit === "end") {
        restoreCaret(line.length)
      } else if (action.edit === "kill-to-end") {
        replaceLine(line.slice(0, caret), caret)
      } else if (action.edit === "kill-line") {
        replaceLine("", 0)
      } else {
        let start = caret
        while (start > 0 && /\s/.test(line.charAt(start - 1))) start -= 1
        while (start > 0 && !/\s/.test(line.charAt(start - 1))) start -= 1
        replaceLine(line.slice(0, start) + line.slice(caret), start)
      }
      return
    }
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      const history = historyRef.current
      if (history.length === 0) return
      event.preventDefault()
      if (historyIndexRef.current === -1) draftRef.current = line
      if (event.key === "ArrowUp") {
        historyIndexRef.current =
          historyIndexRef.current === -1
            ? history.length - 1
            : Math.max(0, historyIndexRef.current - 1)
        const value = history[historyIndexRef.current]
        if (value !== undefined) setLine(value)
      } else if (historyIndexRef.current === -1) {
        return
      } else if (historyIndexRef.current < history.length - 1) {
        historyIndexRef.current += 1
        const value = history[historyIndexRef.current]
        if (value !== undefined) setLine(value)
      } else {
        historyIndexRef.current = -1
        setLine(draftRef.current)
      }
    }
  }

  function onOutputScroll(): void {
    const element = outputRef.current
    if (!element) return
    stickRef.current =
      element.scrollHeight - element.scrollTop - element.clientHeight < 48
  }

  function onResizePointerDown(event: ReactPointerEvent<HTMLDivElement>): void {
    event.preventDefault()
    const startY = event.clientY
    const startHeight = height
    const onMove = (moveEvent: PointerEvent): void => {
      onHeightChange(clampTerminalHeight(startHeight + (startY - moveEvent.clientY)))
    }
    const onUp = (): void => {
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", onUp)
    }
    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onUp)
  }

  const text = bufferRef.current.text()
  const statusLabel =
    status === "ready"
      ? "Ready"
      : status === "connecting"
        ? "Connecting…"
        : status === "exited"
          ? "Shell exited"
          : "Connection lost"
  const selectedShell = shells.find((entry) => entry.id === shellId)

  return (
    <div className="terminal-dock">
      {open ? (
        <section
          className="terminal-panel"
          style={{ height }}
          aria-label="Project terminal"
        >
          <div
            className="terminal-resize"
            role="separator"
            aria-orientation="horizontal"
            aria-label="Resize terminal"
            title="Drag to resize · double-click to reset"
            onPointerDown={onResizePointerDown}
            onDoubleClick={() => onHeightChange(DEFAULT_HEIGHT)}
          >
            <span />
          </div>
          <div className="terminal-head">
            <Icon name="terminal" size={16} />
            <span className="terminal-head__title">Terminal</span>
            <span className="terminal-head__cwd" title={cwd}>
              {cwd}
            </span>
            <select
              className="terminal-head__shell"
              value={shellId}
              onChange={(event) =>
                void changeShell(event.target.value as TerminalShellId)
              }
              aria-label="Terminal shell"
              title={
                selectedShell?.detail
                  ? `${selectedShell.label} — ${selectedShell.detail}`
                  : (selectedShell?.label ?? shell)
              }
            >
              {shells.map((entry) => (
                <option
                  key={entry.id}
                  value={entry.id}
                  disabled={!entry.available}
                  title={entry.detail ?? undefined}
                >
                  {entry.available
                    ? entry.label
                    : `${entry.label} (not available)`}
                </option>
              ))}
            </select>
            <span
              className={`terminal-head__status is-${status}`}
              title={statusLabel}
            >
              <span className="terminal-head__dot" />
              <span className="terminal-head__statuslabel">{statusLabel}</span>
            </span>
            <button
              type="button"
              className="terminal-head__button"
              onClick={() => void interrupt()}
              disabled={status !== "ready"}
              title="Interrupt running command (Ctrl+C)"
              aria-label="Interrupt running command"
            >
              <Icon name="stop" size={14} />
            </button>
            <button
              type="button"
              className="terminal-head__button"
              onClick={() => void restart()}
              title="Restart shell in the project folder"
              aria-label="Restart shell"
            >
              <Icon name="retry" size={15} />
            </button>
            <DocsButton docs="terminal" className="terminal-head__button" />
            <button
              type="button"
              className="terminal-head__button"
              onClick={onToggle}
              title="Close terminal (Ctrl+J)"
              aria-label="Close terminal"
              aria-expanded={open}
            >
              <Icon name="chevron-down" size={17} />
            </button>
          </div>
          <div
            className="terminal-output"
            ref={outputRef}
            onScroll={onOutputScroll}
            onMouseUp={() => {
              if (window.getSelection()?.isCollapsed) inputRef.current?.focus()
            }}
          >
            <pre className="terminal-output__text">
              {text || ""}
            </pre>
            {!text.trim() ? (
              <p className="terminal-output__hint">
                Commands run in your shell, in the project folder. Try{" "}
                <code>git status</code>. Press Tab to complete commands and
                paths, and Ctrl+C to interrupt a running command. Full-screen
                apps need a real terminal window.
              </p>
            ) : null}
          </div>
          <div className="terminal-inputwrap">
            {completions ? (
              <div
                className="terminal-completions"
                id="terminal-completions"
                role="listbox"
                aria-label="Terminal completions"
              >
                {completions.entries.map((entry, index) => (
                  <div
                    key={`${entry.name}-${index}`}
                    id={`terminal-completion-${index}`}
                    role="option"
                    aria-selected={index === completions.selectedIndex}
                    className={
                      index === completions.selectedIndex
                        ? "terminal-completions__option is-selected"
                        : "terminal-completions__option"
                    }
                    ref={(element) => {
                      if (index === completions.selectedIndex) {
                        element?.scrollIntoView({ block: "nearest" })
                      }
                    }}
                    onMouseDown={(mouseEvent) => {
                      mouseEvent.preventDefault()
                      applyCompletion(entry, completions)
                    }}
                  >
                    {entry.name}
                    {entry.isDirectory ? completionSeparator(shellId) : ""}
                  </div>
                ))}
              </div>
            ) : null}
            <form
              className="terminal-inputrow"
              onSubmit={(event) => {
                event.preventDefault()
                void submitLine()
              }}
            >
              <span className="terminal-inputrow__prompt" aria-hidden="true">
                ›
              </span>
              <input
                ref={inputRef}
                className="terminal-inputrow__input"
                value={line}
                onChange={(event) => setLine(event.target.value)}
                onKeyDown={onInputKeyDown}
                onBlur={() => closeCompletions()}
                placeholder={
                  projectPath
                    ? "Type a command, then Enter"
                    : "Choose a project folder to run commands there"
                }
                aria-label="Terminal command"
                role="combobox"
                aria-expanded={completions !== null}
                aria-haspopup="listbox"
                aria-controls={
                  completions ? "terminal-completions" : undefined
                }
                aria-activedescendant={
                  completions && completions.selectedIndex >= 0
                    ? `terminal-completion-${completions.selectedIndex}`
                    : undefined
                }
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
              />
            </form>
          </div>
        </section>
      ) : null}
      <div className="terminal-bar">
        <button
          type="button"
          className="terminal-bar__toggle"
          onClick={onToggle}
          aria-expanded={open}
          aria-label={open ? "Close terminal" : "Open terminal"}
          title={open ? "Close terminal (Ctrl+J)" : "Open terminal (Ctrl+J)"}
        >
          <Icon name="chevron-down" size={17} />
        </button>
      </div>
    </div>
  )
}
