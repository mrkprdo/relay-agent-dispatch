import {
  execFile,
  execFileSync,
  spawn,
  spawnSync,
  type ChildProcess,
} from "node:child_process"
import { existsSync, type Dirent } from "node:fs"
import { readdir, stat } from "node:fs/promises"
import { homedir } from "node:os"
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path"
import { StringDecoder } from "node:string_decoder"
import type {
  TerminalCompletionCandidate,
  TerminalServerEvent,
  TerminalShellId,
  TerminalShellInfo,
} from "../shared/types"

const HISTORY_LIMIT = 200_000
const COMPLETION_LIMIT = 200
const SHELL_ORDER: TerminalShellId[] = ["powershell", "cmd", "gitbash", "wsl"]

export interface ShellCommand {
  command: string
  args: string[]
  label: string
}

function windowsRoot(): string {
  return process.env.SystemRoot || process.env.windir || "C:\\Windows"
}

function fileOnPath(name: string): string | null {
  const paths = (process.env.PATH ?? "").split(process.platform === "win32" ? ";" : ":")
  for (const dir of paths) {
    if (!dir.trim()) continue
    const candidate = join(dir, name)
    if (existsSync(candidate)) return candidate
  }
  return null
}

let gitBashCache: string | null | undefined
function findGitBash(): string | null {
  if (process.platform !== "win32") {
    if (existsSync("/bin/bash")) return "/bin/bash"
    return fileOnPath("bash")
  }
  if (gitBashCache !== undefined) return gitBashCache
  const candidates: string[] = []
  try {
    const out = execFileSync("where.exe", ["git"], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 5000,
    })
    for (const line of out.split(/\r?\n/)) {
      const gitExe = line.trim()
      if (!gitExe) continue
      const binDir = dirname(gitExe)
      candidates.push(join(binDir, "..", "bin", "bash.exe"))
      candidates.push(join(binDir, "..", "usr", "bin", "bash.exe"))
    }
  } catch {
    // Fall through to well-known install locations.
  }
  const roots = [
    process.env.ProgramFiles,
    process.env["ProgramFiles(x86)"],
    process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, "Programs") : null,
  ]
  for (const root of roots) {
    if (!root) continue
    candidates.push(join(root, "Git", "bin", "bash.exe"))
    candidates.push(join(root, "Git", "usr", "bin", "bash.exe"))
  }
  gitBashCache = candidates.find((candidate) => existsSync(candidate)) ?? null
  return gitBashCache
}

function findWslExe(): string | null {
  if (process.platform !== "win32") return null
  const candidates = [
    join(windowsRoot(), "System32", "wsl.exe"),
    process.env.ProgramFiles ? join(process.env.ProgramFiles, "WSL", "wsl.exe") : null,
  ]
  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) return candidate
  }
  return fileOnPath("wsl.exe")
}

let wslDistrosCache: Promise<string[]> | null = null
function wslDistros(): Promise<string[]> {
  if (!wslDistrosCache) {
    const exe = findWslExe()
    wslDistrosCache = exe
      ? new Promise((resolvePromise) => {
          execFile(
            exe,
            ["-l", "-q"],
            { encoding: "buffer", timeout: 6000, windowsHide: true },
            (error, stdout) => {
              if (error) {
                resolvePromise([])
                return
              }
              const text = Buffer.from(stdout).toString("utf16le")
              resolvePromise(
                text
                  .split(/\r?\n/)
                  .map((line) => line.trim())
                  .filter(Boolean),
              )
            },
          )
        })
      : Promise.resolve([])
  }
  return wslDistrosCache
}

function windowsPathToWsl(path: string): string | null {
  const match = /^([a-zA-Z]):[\\/](.*)$/.exec(path) || /^([a-zA-Z]):$/.exec(path)
  if (!match) return null
  const drive = (match[1] ?? "").toLowerCase()
  if (!drive) return null
  const rest = (match[2] ?? "").replace(/\\/g, "/").replace(/\/+$/, "")
  return rest ? `/mnt/${drive}/${rest}` : `/mnt/${drive}`
}

function shellLabel(id: TerminalShellId): string {
  switch (id) {
    case "powershell":
      return process.platform === "win32" ? "Windows PowerShell" : "PowerShell"
    case "cmd":
      return "Command Prompt"
    case "gitbash":
      return process.platform === "win32" ? "Git Bash" : "Bash"
    case "wsl":
      return "WSL"
  }
}

function resolveShellCommand(id: TerminalShellId, cwd: string): ShellCommand | null {
  if (process.platform === "win32") {
    switch (id) {
      case "powershell":
        return {
          command: "powershell.exe",
          args: ["-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass"],
          label: shellLabel(id),
        }
      case "cmd":
        return { command: "cmd.exe", args: [], label: shellLabel(id) }
      case "gitbash": {
        const bash = findGitBash()
        return bash ? { command: bash, args: ["-i"], label: shellLabel(id) } : null
      }
      case "wsl": {
        const exe = findWslExe()
        if (!exe) return null
        const linuxPath = windowsPathToWsl(cwd)
        return {
          command: exe,
          args: linuxPath ? ["--cd", linuxPath] : [],
          label: shellLabel(id),
        }
      }
    }
  }
  switch (id) {
    case "powershell": {
      const pwsh = fileOnPath("pwsh")
      return pwsh
        ? { command: pwsh, args: ["-NoLogo", "-NoProfile"], label: shellLabel(id) }
        : null
    }
    case "gitbash": {
      const shell = process.env.SHELL?.trim()
      const bash =
        shell && basename(shell).includes("bash") && existsSync(shell)
          ? shell
          : findGitBash()
      if (!bash) {
        const fallback = shell || "/bin/sh"
        return { command: fallback, args: ["-i"], label: shellLabel(id) }
      }
      return { command: bash, args: ["-i"], label: shellLabel(id) }
    }
    default:
      return null
  }
}

function defaultShellId(): TerminalShellId {
  if (process.platform === "win32") return "powershell"
  return fileOnPath("pwsh") ? "powershell" : "gitbash"
}

let shellsCache: Promise<TerminalShellInfo[]> | null = null
export function listTerminalShells(): Promise<TerminalShellInfo[]> {
  if (!shellsCache) {
    shellsCache = (async () => {
      if (process.platform === "win32") {
        const root = windowsRoot()
        const gitBash = findGitBash()
        const distros = findWslExe() ? await wslDistros() : []
        const info: Record<TerminalShellId, TerminalShellInfo> = {
          powershell: {
            id: "powershell",
            label: shellLabel("powershell"),
            available:
              existsSync(join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe")) ||
              Boolean(fileOnPath("powershell.exe")),
            detail: null,
          },
          cmd: {
            id: "cmd",
            label: shellLabel("cmd"),
            available:
              existsSync(join(root, "System32", "cmd.exe")) ||
              Boolean(fileOnPath("cmd.exe")),
            detail: null,
          },
          gitbash: {
            id: "gitbash",
            label: shellLabel("gitbash"),
            available: Boolean(gitBash),
            detail: gitBash,
          },
          wsl: {
            id: "wsl",
            label: shellLabel("wsl"),
            available: distros.length > 0,
            detail: distros.length > 0 ? distros.join(", ") : null,
          },
        }
        return SHELL_ORDER.map((id) => info[id])
      }
      const pwsh = fileOnPath("pwsh")
      const bash = findGitBash()
      const info: Record<TerminalShellId, TerminalShellInfo> = {
        powershell: {
          id: "powershell",
          label: shellLabel("powershell"),
          available: Boolean(pwsh),
          detail: pwsh,
        },
        cmd: { id: "cmd", label: shellLabel("cmd"), available: false, detail: null },
        gitbash: {
          id: "gitbash",
          label: shellLabel("gitbash"),
          available: Boolean(bash),
          detail: bash,
        },
        wsl: { id: "wsl", label: shellLabel("wsl"), available: false, detail: null },
      }
      return SHELL_ORDER.map((id) => info[id])
    })()
  }
  return shellsCache
}

export function terminalCwdKey(cwd: string): string {
  const resolved = resolve(cwd)
  const trimmed =
    resolved.length > 1 && resolved.endsWith(sep) ? resolved.slice(0, -1) : resolved
  return process.platform === "win32" ? trimmed.toLowerCase() : trimmed
}

function windowsChildPids(pid: number): number[] {
  try {
    const out = execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-Command",
        `(Get-CimInstance Win32_Process -Filter "ParentProcessId = ${pid}") | ForEach-Object { "$($_.ProcessId) $($_.Name)" }`,
      ],
      { encoding: "utf8", windowsHide: true, timeout: 8000 },
    )
    const pids: number[] = []
    for (const line of out.split(/\r?\n/)) {
      const match = /^\s*(\d+)\s+(\S+)\s*$/.exec(line)
      if (!match) continue
      const name = (match[2] ?? "").toLowerCase()
      if (name === "conhost.exe" || name === "openconsole.exe") continue
      const value = Number(match[1])
      if (Number.isInteger(value) && value > 0) pids.push(value)
    }
    return pids
  } catch {
    return []
  }
}

export async function listTerminalCompletions(
  cwd: string,
  dirPart: string,
): Promise<TerminalCompletionCandidate[]> {
  const raw = dirPart
  let target: string
  if (!raw) {
    target = resolve(cwd)
  } else if (raw === "~") {
    target = homedir()
  } else if (raw.startsWith("~/") || raw.startsWith("~\\")) {
    target = resolve(homedir(), raw.slice(2))
  } else if (isAbsolute(raw) || /^[A-Za-z]:[\\/]/.test(raw) || /^[A-Za-z]:$/.test(raw)) {
    target = resolve(raw)
  } else {
    target = resolve(cwd, raw)
  }
  let info: Awaited<ReturnType<typeof stat>>
  try {
    info = await stat(target)
  } catch {
    return []
  }
  if (!info.isDirectory()) return []
  let dirents: Dirent[]
  try {
    dirents = await readdir(target, { withFileTypes: true })
  } catch {
    return []
  }
  return dirents
    .map((entry) => ({ name: entry.name, isDirectory: entry.isDirectory() }))
    .sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1
      return a.name.localeCompare(b.name, undefined, { numeric: true })
    })
    .slice(0, COMPLETION_LIMIT)
}

function killProcessTree(proc: ChildProcess): void {
  const pid = proc.pid
  if (process.platform === "win32" && pid) {
    try {
      spawnSync("taskkill.exe", ["/PID", String(pid), "/T", "/F"], {
        windowsHide: true,
        timeout: 10_000,
        stdio: "ignore",
      })
    } catch {
      // Process already gone.
    }
    return
  }
  const signalGroup = (signal: NodeJS.Signals): void => {
    if (pid) {
      try {
        process.kill(-pid, signal)
        return
      } catch {
        // Fall back to the shell process itself.
      }
    }
    try {
      proc.kill(signal)
    } catch {
      // Process already gone.
    }
  }
  signalGroup("SIGTERM")
  const timer = setTimeout(() => signalGroup("SIGKILL"), 1500)
  timer.unref()
}

export interface TerminalSessionOptions {
  shells?: Partial<Record<TerminalShellId, ShellCommand>>
  cwd?: string
}

export class TerminalSession {
  private proc: ChildProcess | null = null
  private decoder = new StringDecoder("utf8")
  private historyText = ""
  private subscribers = new Set<(event: TerminalServerEvent) => void>()
  private currentCwd: string
  private currentShellId: TerminalShellId
  private currentCommand: ShellCommand | null = null
  private readonly shellOverrides: Partial<Record<TerminalShellId, ShellCommand>>

  constructor(options: TerminalSessionOptions = {}) {
    this.shellOverrides = options.shells ?? {}
    this.currentCwd = resolve(options.cwd ?? process.cwd())
    this.currentShellId = defaultShellId()
  }

  get cwd(): string {
    return this.currentCwd
  }

  get running(): boolean {
    return this.proc !== null
  }

  get shellId(): TerminalShellId {
    return this.currentShellId
  }

  get shellLabel(): string {
    return this.currentCommand?.label ?? shellLabel(this.currentShellId)
  }

  history(): string {
    return this.historyText
  }

  subscribe(callback: (event: TerminalServerEvent) => void): () => void {
    this.subscribers.add(callback)
    return () => {
      this.subscribers.delete(callback)
    }
  }

  ensure(cwd: string, requestedId?: TerminalShellId): void {
    if (this.proc) return
    const target = resolve(cwd)
    const resolved = this.resolveTarget(requestedId, target)
    if (resolved.id !== this.currentShellId) this.historyText = ""
    this.currentShellId = resolved.id
    this.currentCommand = resolved.command
    this.spawn(target)
  }

  restart(cwd: string, requestedId?: TerminalShellId): void {
    const target = resolve(cwd)
    const resolved = this.resolveTarget(requestedId, target)
    const current = this.proc
    if (current) killProcessTree(current)
    this.historyText = ""
    this.currentShellId = resolved.id
    this.currentCommand = resolved.command
    this.spawn(target)
  }

  write(data: string): boolean {
    const proc = this.proc
    if (!proc?.stdin || proc.stdin.destroyed) return false
    try {
      proc.stdin.write(data)
      return true
    } catch {
      return false
    }
  }

  interrupt(): boolean {
    const proc = this.proc
    if (!proc) return false
    if (process.platform !== "win32") {
      try {
        proc.stdin?.write("\x03")
      } catch {}
    }
    if (process.platform === "win32") {
      const pid = proc.pid
      if (pid) {
        for (const childPid of windowsChildPids(pid)) {
          if (childPid === pid) continue
          try {
            spawnSync("taskkill.exe", ["/PID", String(childPid), "/T", "/F"], {
              windowsHide: true,
              timeout: 10_000,
              stdio: "ignore",
            })
          } catch {}
        }
      }
      return true
    }
    const pid = proc.pid
    if (pid) {
      try {
        process.kill(-pid, "SIGINT")
        return true
      } catch {}
    }
    try {
      proc.kill("SIGINT")
    } catch {}
    return true
  }

  terminate(): void {
    const proc = this.proc
    this.proc = null
    if (proc) killProcessTree(proc)
  }

  dispose(): void {
    this.terminate()
    this.subscribers.clear()
  }

  private commandFor(id: TerminalShellId, cwd: string): ShellCommand | null {
    return this.shellOverrides[id] ?? resolveShellCommand(id, cwd)
  }

  private resolveTarget(
    requestedId: TerminalShellId | undefined,
    cwd: string,
  ): { id: TerminalShellId; command: ShellCommand } {
    const order: TerminalShellId[] = []
    const preferred = requestedId && this.commandFor(requestedId, cwd) ? requestedId : null
    if (preferred) order.push(preferred)
    if (!order.includes(this.currentShellId)) order.push(this.currentShellId)
    for (const id of [defaultShellId(), "powershell", "gitbash", "cmd", "wsl"] as TerminalShellId[]) {
      if (!order.includes(id)) order.push(id)
    }
    for (const id of order) {
      const command = this.commandFor(id, cwd)
      if (command) return { id, command }
    }
    return {
      id: "powershell",
      command: { command: "powershell.exe", args: [], label: shellLabel("powershell") },
    }
  }

  private spawn(cwd: string): void {
    this.currentCwd = cwd
    const shell = this.currentCommand
    if (!shell) return
    this.decoder = new StringDecoder("utf8")
    let proc: ChildProcess
    try {
      proc = spawn(shell.command, shell.args, {
        cwd,
        windowsHide: true,
        detached: process.platform !== "win32",
        stdio: ["pipe", "pipe", "pipe"],
        env: { ...process.env, TERM: "xterm-256color" },
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.emitOutput(`[Relay terminal] Could not start ${shell.label}: ${message}\r\n`)
      this.broadcast({ type: "exit", code: null })
      return
    }
    this.proc = proc
    proc.stdin?.on("error", () => undefined)
    const onData = (chunk: Buffer): void => {
      if (this.proc !== proc) return
      const text = this.decoder.write(chunk)
      if (text) this.emitOutput(text)
    }
    proc.stdout?.on("data", onData)
    proc.stderr?.on("data", onData)
    proc.on("error", (error) => {
      const wasCurrent = this.proc === proc
      if (wasCurrent) this.proc = null
      if (!wasCurrent) return
      this.emitOutput(`[Relay terminal] ${shell.label} failed to start: ${error.message}\r\n`)
      this.broadcast({ type: "exit", code: null })
    })
    proc.on("exit", (code) => {
      if (this.proc !== proc) return
      this.proc = null
      const tail = this.decoder.end()
      if (tail) this.emitOutput(tail)
      this.broadcast({ type: "exit", code })
    })
    this.broadcast({
      type: "started",
      cwd,
      shell: shell.label,
      shellId: this.currentShellId,
    })
  }

  private emitOutput(data: string): void {
    this.historyText += data
    if (this.historyText.length > HISTORY_LIMIT) {
      const trimmed = this.historyText.slice(-HISTORY_LIMIT)
      const newline = trimmed.indexOf("\n")
      this.historyText = newline >= 0 ? trimmed.slice(newline + 1) : trimmed
    }
    this.broadcast({ type: "output", data })
  }

  private broadcast(event: TerminalServerEvent): void {
    for (const callback of [...this.subscribers]) {
      try {
        callback(event)
      } catch {
        this.subscribers.delete(callback)
      }
    }
  }
}

export class TerminalSessions {
  private readonly sessions = new Map<string, TerminalSession>()
  private readonly shellOverrides: Partial<Record<TerminalShellId, ShellCommand>>

  constructor(options: TerminalSessionOptions = {}) {
    this.shellOverrides = options.shells ?? {}
  }

  sessionFor(cwd: string, requestedId?: TerminalShellId): TerminalSession {
    const key = terminalCwdKey(cwd)
    const existing = this.sessions.get(key)
    if (existing) {
      if (!existing.running) existing.ensure(cwd, requestedId)
      return existing
    }
    const session = new TerminalSession({ shells: this.shellOverrides, cwd })
    this.sessions.set(key, session)
    session.ensure(cwd, requestedId)
    return session
  }

  peek(cwd: string): TerminalSession | undefined {
    return this.sessions.get(terminalCwdKey(cwd))
  }

  remove(cwd: string): boolean {
    const key = terminalCwdKey(cwd)
    const existing = this.sessions.get(key)
    if (!existing) return false
    this.sessions.delete(key)
    existing.dispose()
    return true
  }

  disposeAll(): void {
    for (const session of this.sessions.values()) session.dispose()
    this.sessions.clear()
  }

  terminateAll(): void {
    for (const session of this.sessions.values()) session.terminate()
  }
}
