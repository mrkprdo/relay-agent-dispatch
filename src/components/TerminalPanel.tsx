import { useCallback, useEffect, useRef, useState } from "react"
import type { PointerEvent as ReactPointerEvent } from "react"
import { FitAddon } from "@xterm/addon-fit"
import { Terminal, type ITheme } from "@xterm/xterm"
import "@xterm/xterm/css/xterm.css"
import type {
  TerminalServerEvent,
  TerminalShellId,
  TerminalShellInfo,
} from "../../shared/types"
import { TERMINAL_ANSI_DARK, TERMINAL_ANSI_LIGHT } from "../lib/terminal-theme"
import { terminalCopyAction } from "../lib/terminal-keys"
import { api } from "../api"
import { DocsButton } from "./DocsButton"
import { Icon } from "./Icon"

const MIN_HEIGHT = 140
const DEFAULT_HEIGHT = 280
const RESIZE_DEBOUNCE_MS = 120
const INPUT_ERROR_COOLDOWN_MS = 3000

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

function monoFontFamily(): string {
  const value = getComputedStyle(document.documentElement)
    .getPropertyValue("--font-mono")
    .trim()
  return value || "Consolas, monospace"
}

function terminalTheme(): ITheme {
  const styles = getComputedStyle(document.documentElement)
  const read = (name: string, fallback: string): string =>
    styles.getPropertyValue(name).trim() || fallback
  const dark = document.documentElement.dataset.theme === "dark"
  const foreground = read(
    "--md-sys-color-on-surface",
    dark ? "#d7e5e4" : "#111e1e",
  )
  const background = read(
    dark
      ? "--md-sys-color-surface-container-lowest"
      : "--md-sys-color-surface-container-low",
    dark ? "#041010" : "#e8f7f6",
  )
  return {
    background,
    foreground,
    cursor: read("--md-sys-color-primary", dark ? "#00dddd" : "#006a6a"),
    cursorAccent: background,
    selectionBackground: read(
      "--md-sys-color-primary-container",
      dark ? "#004f4f" : "#00fbfc",
    ),
    selectionForeground: read(
      "--md-sys-color-on-primary-container",
      dark ? "#00fbfc" : "#004f4f",
    ),
    ...(dark ? TERMINAL_ANSI_DARK : TERMINAL_ANSI_LIGHT),
  }
}

export function TerminalPanel({
  open,
  projectPath,
  height,
  onToggle,
  onHeightChange,
}: TerminalPanelProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const termRef = useRef<Terminal | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const sizeRef = useRef({ cols: 0, rows: 0 })
  const resizeTimerRef = useRef<number | null>(null)
  const outputSeenRef = useRef(false)
  const lastInputErrorRef = useRef(0)
  const [hasOutput, setHasOutput] = useState(false)
  const [cwd, setCwd] = useState(projectPath)
  const [shell, setShell] = useState("")
  const [shells, setShells] = useState<TerminalShellInfo[]>(DEFAULT_SHELLS)
  const [shellId, setShellId] = useState<TerminalShellId>(storedShellId)
  const [status, setStatus] = useState<"connecting" | "ready" | "exited" | "error">(
    "connecting",
  )
  const [resizing, setResizing] = useState(false)

  const sendResize = useCallback(() => {
    const term = termRef.current
    const fit = fitRef.current
    if (!term || !fit) return
    try {
      fit.fit()
    } catch {
      return
    }
    const cols = term.cols
    const rows = term.rows
    if (cols === sizeRef.current.cols && rows === sizeRef.current.rows) return
    sizeRef.current = { cols, rows }
    void api.terminalResize({ cols, rows }).catch(() => undefined)
  }, [])

  useEffect(() => {
    try {
      window.localStorage.setItem("relay-terminal-shell", shellId)
    } catch {
      return
    }
  }, [shellId])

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
    const host = hostRef.current
    if (!host) return
    const term = new Terminal({
      cursorBlink: true,
      fontFamily: monoFontFamily(),
      fontSize: 13,
      lineHeight: 1.2,
      minimumContrastRatio: 4.5,
      scrollback: 5000,
      theme: terminalTheme(),
      windowsPty: navigator.userAgent.includes("Windows")
        ? { backend: "conpty" }
        : undefined,
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(host)
    term.textarea?.setAttribute("aria-label", "Terminal input")
    termRef.current = term
    fitRef.current = fit
    sizeRef.current = { cols: 0, rows: 0 }

    const inputSubscription = term.onData((data) => {
      void api.terminalInput(data).catch((caught: unknown) => {
        const now = Date.now()
        if (now - lastInputErrorRef.current < INPUT_ERROR_COOLDOWN_MS) return
        lastInputErrorRef.current = now
        const message =
          caught instanceof Error ? caught.message : "Could not reach the Relay server"
        term.write(`\r\n[Relay terminal] ${message}\r\n`)
      })
    })

    const copySelection = (): void => {
      const selection = term.getSelection()
      if (!selection) return
      void navigator.clipboard.writeText(selection).catch(() => undefined)
    }

    term.attachCustomKeyEventHandler((event) => {
      if (event.type !== "keydown") return true
      const plainCtrl = event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey
      if (plainCtrl && (event.key === "j" || event.key === "`")) return false
      const copy = terminalCopyAction(event, term.hasSelection())
      if (copy) {
        event.preventDefault()
        event.stopPropagation()
        copySelection()
        if (copy === "copy") term.clearSelection()
        return false
      }
      return true
    })

    const frame = window.requestAnimationFrame(() => {
      sendResize()
      term.focus()
    })

    const resizeObserver = new ResizeObserver(() => {
      if (resizeTimerRef.current !== null) window.clearTimeout(resizeTimerRef.current)
      resizeTimerRef.current = window.setTimeout(() => {
        resizeTimerRef.current = null
        sendResize()
      }, RESIZE_DEBOUNCE_MS)
    })
    resizeObserver.observe(host)

    const themeObserver = new MutationObserver(() => {
      term.options.theme = terminalTheme()
    })
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    })

    return () => {
      window.cancelAnimationFrame(frame)
      resizeObserver.disconnect()
      themeObserver.disconnect()
      if (resizeTimerRef.current !== null) {
        window.clearTimeout(resizeTimerRef.current)
        resizeTimerRef.current = null
      }
      inputSubscription.dispose()
      term.dispose()
      termRef.current = null
      fitRef.current = null
    }
  }, [open, sendResize])

  useEffect(() => {
    if (!open) return
    setStatus("connecting")
    const source = new EventSource(`/api/terminal/events?shell=${shellId}`)
    source.onopen = () => {
      sizeRef.current = { cols: 0, rows: 0 }
      sendResize()
    }
    source.onmessage = (event) => {
      let payload: TerminalServerEvent
      try {
        payload = JSON.parse(event.data) as TerminalServerEvent
      } catch {
        return
      }
      const term = termRef.current
      if (payload.type === "replay") {
        setCwd(payload.cwd)
        setShell(payload.shell)
        setShellId(payload.shellId)
        setStatus(payload.running ? "ready" : "exited")
        if (term) {
          term.reset()
          if (payload.data) term.write(payload.data)
        }
        outputSeenRef.current = payload.data.length > 0
        setHasOutput(outputSeenRef.current)
      } else if (payload.type === "output") {
        term?.write(payload.data)
        if (!outputSeenRef.current) {
          outputSeenRef.current = true
          setHasOutput(true)
        }
      } else if (payload.type === "started") {
        setCwd(payload.cwd)
        setShell(payload.shell)
        setShellId(payload.shellId)
        setStatus("ready")
      } else if (payload.type === "exit") {
        term?.write(
          `\r\n[Shell exited${payload.code === null ? "" : ` (${payload.code})`} — starting a new shell resets to the project folder]\r\n`,
        )
        setStatus("exited")
      }
    }
    source.onerror = () => {
      if (source.readyState === EventSource.CLOSED) setStatus("error")
    }
    return () => source.close()
  }, [open, projectPath, shellId, sendResize])

  async function interrupt(): Promise<void> {
    try {
      await api.terminalInterrupt()
    } catch (caught) {
      termRef.current?.write(
        `\r\n[Relay terminal] ${caught instanceof Error ? caught.message : "Could not reach the Relay server"}\r\n`,
      )
    }
  }

  async function restart(): Promise<void> {
    termRef.current?.write("\r\n[Relay terminal] Restarting shell…\r\n")
    try {
      await api.terminalRestart()
    } catch (caught) {
      termRef.current?.write(
        `\r\n[Relay terminal] ${caught instanceof Error ? caught.message : "Could not restart the shell"}\r\n`,
      )
    }
  }

  async function changeShell(next: TerminalShellId): Promise<void> {
    if (next === shellId) return
    try {
      await api.terminalRestart(next)
      setShellId(next)
    } catch (caught) {
      termRef.current?.write(
        `\r\n[Relay terminal] ${caught instanceof Error ? caught.message : "Could not restart the shell"}\r\n`,
      )
    }
  }

  function onBorderPointerDown(event: ReactPointerEvent<HTMLElement>): void {
    if (event.button !== 0 || event.target !== event.currentTarget) return
    const rect = event.currentTarget.getBoundingClientRect()
    if (event.clientY - rect.top > 8) return
    event.preventDefault()
    const startY = event.clientY
    const startHeight = height
    const previousCursor = document.body.style.cursor
    const previousSelect = document.body.style.userSelect
    document.body.style.cursor = "ns-resize"
    document.body.style.userSelect = "none"
    setResizing(true)
    const onMove = (moveEvent: PointerEvent): void => {
      onHeightChange(clampTerminalHeight(startHeight + (startY - moveEvent.clientY)))
    }
    const onEnd = (): void => {
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", onEnd)
      window.removeEventListener("pointercancel", onEnd)
      document.body.style.cursor = previousCursor
      document.body.style.userSelect = previousSelect
      setResizing(false)
    }
    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onEnd)
    window.addEventListener("pointercancel", onEnd)
  }

  function onBorderDoubleClick(event: React.MouseEvent<HTMLElement>): void {
    if (event.target !== event.currentTarget) return
    const rect = event.currentTarget.getBoundingClientRect()
    if (event.clientY - rect.top > 8) return
    onHeightChange(DEFAULT_HEIGHT)
  }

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
          className={`terminal-panel${resizing ? " is-resizing" : ""}`}
          style={{ height }}
          aria-label="Project terminal"
          onPointerDown={onBorderPointerDown}
          onDoubleClick={onBorderDoubleClick}
        >
          <div className="terminal-head">
            <Icon name="terminal" size={14} />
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
          <div className="terminal-host" ref={hostRef}>
            {!hasOutput ? (
              <p className="terminal-hint">
                {projectPath
                  ? "Your shell runs in the project folder. Try git status. Tab completes, Ctrl+C interrupts, and full-screen apps like vim work here."
                  : "Choose a project folder to run commands there."}
              </p>
            ) : null}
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
