import express, { type NextFunction, type Request, type Response } from "express"
import { readdir, stat } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { homedir } from "node:os"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import {
  createApiToken,
  injectClientToken,
  isAllowedFetchSite,
  isAllowedOrigin,
  isAuthorizedToken,
  isLoopbackHostHeader,
  parseAllowedHosts,
  parseAllowedOrigins,
  relayCookie,
} from "./security"
import type {
  CreateTaskInput,
  DirectoryEntry,
  DirectoryListing,
  FollowUpTaskInput,
  ForkTaskInput,
  InquiryAnswer,
  RetryTaskInput,
  TerminalShellId,
  UpdateSettingsInput,
  UpdateTaskInput,
} from "../shared/types"
import { Engines, stableProjectPath } from "./engine"
import {
  DiffFileNotFoundError,
  DiffUnavailableError,
  ensureRepo,
  fetchProject,
  previewRepoInit,
  projectGitStatus,
  pushCurrentBranch,
  taskDiffSummary,
  taskFileDiff,
  commitInstructionFile,
} from "./git"
import { formatError, Runtime } from "./opencode"
import {
  buildPullRequestDraft,
  failedChecks,
  fetchPullRequestChecks,
  fetchPullRequestFeedback,
  githubStatus,
  mergePullRequestState,
  openDraftPullRequest,
  pullRequestFeedbackPrompt,
} from "./github"
import { provisionalTitle } from "./prompts"
import { ensureRelayInstructions, relayInstructionsStatus } from "./relay-instructions"
import { listTerminalShells, TerminalSessions } from "./terminal"
import { addLog, DATA_DIR, DEFAULT_SETTINGS, normalizeJobTemplates, projectKey, Store } from "./store"
import { TelegramBot } from "./telegram"
import { isTelegramToken } from "../shared/telegram"
import { MAX_ATTACHMENTS, MAX_TOTAL_ATTACHMENT_BYTES } from "../shared/types"
import { normalizeSpecialtyAgents } from "../shared/agents"
import { normalizeEffort } from "../shared/effort"
import { canForkTask } from "../shared/fork"
import {
  collectTaskSessions,
  formatTaskTranscript,
  taskTranscriptFilename,
  type TaskTranscriptSection,
} from "../shared/transcript"
import {
  cleanupOrphanAttachments,
  formatBytes,
  prepareAttachments,
  readAttachmentFile,
  removeAttachmentFile,
  saveAttachments,
} from "./attachments"

const PORT = Number(process.env.PORT ?? 4310)
const HOST = process.env.HOST ?? "127.0.0.1"
const ROOT = fileURLToPath(new URL("..", import.meta.url))
const API_TOKEN = createApiToken()
const ALLOWED_HOSTS = [
  ...(HOST && HOST !== "0.0.0.0" && HOST !== "::" ? [HOST] : []),
  ...parseAllowedHosts(process.env.RELAY_ALLOWED_HOSTS),
]
const DEFAULT_DEV_ORIGINS = ["http://localhost:4311", "http://127.0.0.1:4311"]
const ALLOWED_ORIGINS = [
  ...(process.env.NODE_ENV === "production" ? [] : DEFAULT_DEV_ORIGINS),
  ...parseAllowedOrigins(process.env.RELAY_ALLOWED_ORIGINS),
]

const store = await Store.load()
const runtime = new Runtime(() => store.settings)
const engines = new Engines(store, runtime)
const telegram = new TelegramBot(store, engines)
const terminals = new TerminalSessions()

try {
  writeFileSync(join(DATA_DIR, "relay-token"), `${API_TOKEN}\n`, {
    encoding: "utf8",
    mode: 0o600,
  })
} catch (error) {
  console.warn(`Could not write the local API token file: ${formatError(error)}`)
}

function terminalCwd(): string {
  return store.settings.projectPath || homedir()
}

function fail(message: string, status = 400): never {
  const error = new Error(message)
  ;(error as Error & { status?: number }).status = status
  throw error
}

function normalizeUserPath(input: string): string {
  let value = input.trim()
  if (!value) return homedir()
  if (value === "~") value = homedir()
  if (value.startsWith("~/") || value.startsWith("~\\")) {
    value = resolve(homedir(), value.slice(2))
  }
  if (process.platform === "win32" && /^[A-Za-z]:$/.test(value)) value += "\\"
  return resolve(value)
}

async function listRoots(): Promise<DirectoryEntry[]> {
  if (process.platform !== "win32") return [{ name: "/", path: "/" }]
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("")
  const checks = await Promise.all(
    letters.map(async (letter) => {
      const path = `${letter}:\\`
      try {
        const info = await stat(path)
        return info.isDirectory() ? { name: `${letter}:`, path } : null
      } catch {
        return null
      }
    }),
  )
  return checks.filter((entry): entry is DirectoryEntry => entry !== null)
}

async function listDirectories(input: string): Promise<DirectoryListing> {
  const path = normalizeUserPath(input)
  const info = await stat(path).catch(() => null)
  if (!info) fail(`Directory not found: ${path}`, 404)
  if (!info.isDirectory()) fail(`Not a directory: ${path}`, 400)
  const entries = await readdir(path, { withFileTypes: true })
  const directories = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => ({
      name: entry.name,
      path: resolve(path, entry.name),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
  const parentPath = dirname(path)
  return {
    path,
    parent: parentPath === path ? null : parentPath,
    entries: directories,
    roots: await listRoots(),
  }
}

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  const number = typeof value === "number" ? value : Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, Math.round(number)))
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : ""
}

function attachmentsInput(value: unknown) {
  try {
    return prepareAttachments(value)
  } catch (error) {
    fail(formatError(error))
  }
}

function isBusy(): boolean {
  return engines.anyBusy()
}

function validateSettings(input: UpdateSettingsInput): void {
  if ((input.serverUrl !== undefined || input.serverPassword !== undefined) && isBusy()) {
    fail("Wait for running jobs before changing the OpenCode connection", 409)
  }
  if (input.maxParallel !== undefined) {
    const value = Number(input.maxParallel)
    if (!Number.isFinite(value) || value < 1 || value > 8) {
      fail("Max parallel must be between 1 and 8")
    }
  }
  if (input.maxConcurrentJobs !== undefined) {
    const value = Number(input.maxConcurrentJobs)
    if (!Number.isFinite(value) || value < 1 || value > 8) {
      fail("Max concurrent jobs must be between 1 and 8")
    }
  }
  if (input.maxSubtasks !== undefined) {
    const value = Number(input.maxSubtasks)
    if (!Number.isFinite(value) || value < 1 || value > 12) {
      fail("Max subtasks must be between 1 and 12")
    }
  }
  if (
    input.telegramChatIDs !== undefined &&
    (!Array.isArray(input.telegramChatIDs) ||
      input.telegramChatIDs.some((id) => typeof id !== "string"))
  ) {
    fail("Telegram chat IDs must be an array of strings")
  }
  if (
    input.telegramToken !== undefined &&
    input.telegramToken !== null &&
    typeof input.telegramToken !== "string"
  ) {
    fail("Telegram bot token must be a string")
  }
  if (
    typeof input.telegramToken === "string" &&
    input.telegramToken.trim() &&
    !isTelegramToken(input.telegramToken)
  ) {
    fail("Telegram bot token format looks invalid. Copy the token from @BotFather.")
  }
  if (
    input.updateFeedType !== undefined &&
    input.updateFeedType !== "local" &&
    input.updateFeedType !== "remote"
  ) {
    fail("Update feed type must be local or remote")
  }
  if (input.updateFeedDir !== undefined && typeof input.updateFeedDir !== "string") {
    fail("Update feed folder must be a string")
  }
  if (input.updateFeedUrl !== undefined) {
    if (typeof input.updateFeedUrl !== "string") {
      fail("Update feed URL must be a string")
    }
    const url = input.updateFeedUrl.trim()
    if (url && !/^https?:\/\//i.test(url)) {
      fail("Update feed URL must start with http:// or https://")
    }
  }
  if (input.stopOnFailure !== undefined && typeof input.stopOnFailure !== "boolean") {
    fail("Stop on failure must be true or false")
  }
  if (
    input.landingPolicy !== undefined &&
    input.landingPolicy !== "review" &&
    input.landingPolicy !== "auto"
  ) {
    fail("Landing policy must be review or auto")
  }
  const limits: Array<[keyof UpdateSettingsInput, string, number]> = [
    ["maxJobCost", "Max job cost", 10_000],
    ["maxJobTokens", "Max job tokens", 1_000_000_000],
    ["maxJobMinutes", "Max job minutes", 7 * 24 * 60],
    ["maxDailyCost", "Max daily cost", 100_000],
    ["stallMinutes", "Stall minutes", 7 * 24 * 60],
  ]
  for (const [key, label, max] of limits) {
    const value = input[key]
    if (value === undefined || value === null) continue
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value > max) {
      fail(`${label} must be a positive number up to ${max}`)
    }
  }
  if (input.jobTemplates !== undefined) {
    if (!Array.isArray(input.jobTemplates) || input.jobTemplates.length > 50) {
      fail("Job templates must be an array of at most 50 entries")
    }
    for (const [index, entry] of input.jobTemplates.entries()) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        fail(`Job template ${index + 1} must be an object`)
      }
      if (typeof entry.name !== "string" || !entry.name.trim()) {
        fail(`Job template ${index + 1} needs a name`)
      }
      if (typeof entry.prompt !== "string" || !entry.prompt.trim()) {
        fail(`Job template ${index + 1} needs a prompt`)
      }
      if (entry.mode !== undefined && !["auto", "planned", "ask"].includes(entry.mode)) {
        fail(`Job template ${index + 1} mode must be auto, planned, or ask`)
      }
    }
  }
  if (input.verifierAgent !== undefined && typeof input.verifierAgent !== "string") {
    fail("Verifier agent must be a string")
  }
  if (
    input.verifierEffort !== undefined &&
    input.verifierEffort !== null &&
    typeof input.verifierEffort !== "string"
  ) {
    fail("Verifier effort must be a string")
  }
  if (input.specialtyAgents !== undefined) {
    if (!Array.isArray(input.specialtyAgents)) {
      fail("Specialty agents must be an array")
    }
    if (input.specialtyAgents.length > 12) {
      fail("Specialty agents must contain at most 12 agents")
    }
    for (const [index, entry] of input.specialtyAgents.entries()) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        fail(`Specialty agent ${index + 1} must be an object`)
      }
      const profile = entry as unknown as Record<string, unknown>
      if (profile.name !== undefined && typeof profile.name !== "string") {
        fail(`Specialty agent ${index + 1} name must be a string`)
      }
      if (profile.role !== undefined && typeof profile.role !== "string") {
        fail(`Specialty agent ${index + 1} role must be a string`)
      }
      if (profile.agent !== undefined && typeof profile.agent !== "string") {
        fail(`Specialty agent ${index + 1} agent must be a string`)
      }
      if (
        profile.effort !== undefined &&
        profile.effort !== null &&
        typeof profile.effort !== "string"
      ) {
        fail(`Specialty agent ${index + 1} effort must be a string`)
      }
      if (profile.model !== undefined && profile.model !== null) {
        const model = profile.model
        const record =
          model && typeof model === "object" && !Array.isArray(model)
            ? (model as Record<string, unknown>)
            : null
        if (
          !record ||
          typeof record.providerID !== "string" ||
          !record.providerID ||
          typeof record.id !== "string" ||
          !record.id ||
          (record.variant !== undefined && typeof record.variant !== "string") ||
          (record.label !== undefined && typeof record.label !== "string")
        ) {
          fail(`Specialty agent ${index + 1} model must have a providerID and id`)
        }
      }
    }
  }
}

async function applySettings(input: UpdateSettingsInput): Promise<void> {
  validateSettings(input)
  let nextProject: string | undefined
  if (input.projectPath !== undefined) {
    if (!input.projectPath.trim()) {
      nextProject = ""
    } else {
      const path = normalizeUserPath(input.projectPath)
      const info = await stat(path).catch(() => null)
      if (!info || !info.isDirectory()) fail(`Project directory not found: ${path}`)
      nextProject = path
    }
  }

  const previousUrl = store.settings.serverUrl
  const previousPassword = store.settings.serverPassword

  if (nextProject !== undefined) {
    if (!nextProject) {
      store.activateProject(nextProject)
    } else {
      await store.activateProjectAt(nextProject)
      await engines.engineForAt(nextProject)
    }
  }

  store.update((state) => {
    const settings = state.settings
    if (input.serverUrl !== undefined) {
      const url = input.serverUrl?.trim().replace(/\/+$/, "")
      settings.serverUrl = url || null
    }
    if (input.serverPassword !== undefined) {
      settings.serverPassword = input.serverPassword?.trim() || null
    }
    if (input.maxParallel !== undefined) {
      settings.maxParallel = clamp(input.maxParallel, 1, 8, settings.maxParallel)
    }
    if (input.maxConcurrentJobs !== undefined) {
      settings.maxConcurrentJobs = clamp(
        input.maxConcurrentJobs,
        1,
        8,
        settings.maxConcurrentJobs,
      )
    }
    if (input.maxSubtasks !== undefined) {
      settings.maxSubtasks = clamp(input.maxSubtasks, 1, 12, settings.maxSubtasks)
    }
    if (input.harnessModel !== undefined) {
      settings.harnessModel = input.harnessModel
      if (input.harnessEffort === undefined) settings.harnessEffort = null
    }
    if (input.subagentModel !== undefined) {
      settings.subagentModel = input.subagentModel
      if (input.subagentEffort === undefined) settings.subagentEffort = null
    }
    if (input.verifierModel !== undefined) {
      settings.verifierModel = input.verifierModel
      if (input.verifierEffort === undefined) settings.verifierEffort = null
    }
    if (input.harnessEffort !== undefined) {
      settings.harnessEffort = settings.harnessModel
        ? text(input.harnessEffort, 40) || null
        : null
    }
    if (input.subagentEffort !== undefined) {
      settings.subagentEffort = settings.subagentModel
        ? text(input.subagentEffort, 40) || null
        : null
    }
    if (input.verifierEffort !== undefined) {
      settings.verifierEffort = settings.verifierModel
        ? text(input.verifierEffort, 40) || null
        : null
    }
    if (input.harnessAgent !== undefined) {
      settings.harnessAgent = text(input.harnessAgent, 80)
    }
    if (input.subagentAgent !== undefined) {
      settings.subagentAgent = text(input.subagentAgent, 80)
    }
    if (input.verifierAgent !== undefined) {
      settings.verifierAgent = text(input.verifierAgent, 80)
    }
    if (input.useSpecialtySubagents !== undefined) {
      settings.useSpecialtySubagents = input.useSpecialtySubagents === true
    }
    if (input.specialtyAgents !== undefined) {
      settings.specialtyAgents = normalizeSpecialtyAgents(input.specialtyAgents)
    }
    if (input.autoApprove !== undefined) settings.autoApprove = input.autoApprove === true
    if (input.autoRun !== undefined) settings.autoRun = input.autoRun === true
    if (input.allowQuestions !== undefined) {
      settings.allowQuestions = input.allowQuestions === true
    }
    if (input.verify !== undefined) settings.verify = input.verify === true
    if (input.stopOnFailure !== undefined) {
      settings.stopOnFailure = input.stopOnFailure === true
    }
    if (input.landingPolicy !== undefined) {
      settings.landingPolicy = input.landingPolicy === "auto" ? "auto" : "review"
    }
    if (input.maxJobCost !== undefined) settings.maxJobCost = input.maxJobCost
    if (input.maxJobTokens !== undefined) {
      settings.maxJobTokens =
        input.maxJobTokens === null ? null : Math.round(input.maxJobTokens)
    }
    if (input.maxJobMinutes !== undefined) settings.maxJobMinutes = input.maxJobMinutes
    if (input.maxDailyCost !== undefined) settings.maxDailyCost = input.maxDailyCost
    if (input.stallMinutes !== undefined) settings.stallMinutes = input.stallMinutes
    if (input.jobTemplates !== undefined) {
      settings.jobTemplates = normalizeJobTemplates(input.jobTemplates)
    }
    if (input.telegramToken !== undefined) {
      settings.telegramToken = input.telegramToken?.trim() || null
    }
    if (input.telegramChatIDs !== undefined) {
      settings.telegramChatIDs = [
        ...new Set(
          input.telegramChatIDs
            .map((id) => String(id).trim())
            .filter((id) => id.length > 0),
        ),
      ].slice(0, 20)
    }
    if (input.telegramNotify !== undefined) {
      settings.telegramNotify = input.telegramNotify === true
    }
    if (input.updateFeedType !== undefined) {
      settings.updateFeedType = input.updateFeedType === "remote" ? "remote" : "local"
    }
    if (input.updateFeedDir !== undefined) {
      settings.updateFeedDir = text(input.updateFeedDir, 1000)
    }
    if (input.updateFeedUrl !== undefined) {
      settings.updateFeedUrl = text(input.updateFeedUrl, 1000).replace(/\/+$/, "")
    }
  })

  if (
    store.settings.serverUrl !== previousUrl ||
    store.settings.serverPassword !== previousPassword
  ) {
    runtime.invalidate()
    await engines.refreshConnection()
  }
  engines.autoStartAll()
  telegram.sync()
}

const app = express()
app.disable("x-powered-by")

app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff")
  res.setHeader("X-Frame-Options", "DENY")
  res.setHeader("Referrer-Policy", "no-referrer")
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin")
  if (!req.path.startsWith("/api") && req.method === "GET") {
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob: https:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    )
  }
  next()
})

app.use((req, res, next) => {
  if (!isLoopbackHostHeader(req.headers.host, ALLOWED_HOSTS)) {
    res.status(403).json({ error: "Relay only accepts loopback Host headers" })
    return
  }
  if (!isAllowedFetchSite(req.headers["sec-fetch-site"])) {
    res.status(403).json({ error: "Cross-site requests are not allowed" })
    return
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    if (!isAllowedOrigin(req.headers.origin, req.headers.host, ALLOWED_ORIGINS)) {
      res.status(403).json({ error: "Origin is not allowed" })
      return
    }
  }
  next()
})

app.use("/api", (req, res, next) => {
  if (!isAuthorizedToken(req.headers, API_TOKEN)) {
    res.status(401).json({ error: "Missing or invalid Relay API token" })
    return
  }
  next()
})

app.use(express.json({ limit: "32mb" }))

app.get("/api/state", (_req, res) => {
  res.json(store.toPublic())
})

function activeProjectPath(): string {
  const path = store.settings.projectPath
  if (!path) fail("Choose a project first")
  return path
}

app.get("/api/git/status", async (_req, res) => {
  res.json(await projectGitStatus(activeProjectPath()))
})

app.post("/api/git/fetch", async (_req, res) => {
  const path = activeProjectPath()
  try {
    await fetchProject(path)
  } catch (error) {
    fail(formatError(error), 409)
  }
  res.json(await projectGitStatus(path))
})

app.post("/api/git/push", async (_req, res) => {
  const path = activeProjectPath()
  if (engines.active?.isBusy) {
    fail("Wait for running jobs to finish before pushing", 409)
  }
  let pushed: { branch: string; upstream: string }
  try {
    pushed = await pushCurrentBranch(path)
  } catch (error) {
    fail(formatError(error), 409)
  }
  res.json({ ...pushed, status: await projectGitStatus(path) })
})

const TERMINAL_SHELL_IDS: TerminalShellId[] = ["powershell", "cmd", "gitbash", "wsl"]

app.get("/api/terminal/shells", async (_req, res) => {
  res.json({
    shells: await listTerminalShells(),
    current: terminals.peek(terminalCwd())?.shellId ?? "powershell",
  })
})

app.get("/api/terminal/events", (req, res) => {
  const requested = req.query.shell
  const shellId =
    typeof requested === "string" &&
    (TERMINAL_SHELL_IDS as string[]).includes(requested)
      ? (requested as TerminalShellId)
      : undefined
  const session = terminals.sessionFor(terminalCwd(), shellId)
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  })
  const write = (text: string): void => {
    if (res.writableEnded || res.destroyed) return
    try {
      res.write(text)
    } catch {
      return
    }
  }
  const send = (event: unknown): void => {
    write(`data: ${JSON.stringify(event)}\n\n`)
  }
  send({
    type: "replay",
    data: session.history(),
    cwd: session.cwd,
    shell: session.shellLabel,
    shellId: session.shellId,
    running: session.running,
  })
  const unsubscribe = session.subscribe(send)
  const heartbeat = setInterval(() => write(": keep-alive\n\n"), 20000)
  req.on("close", () => {
    clearInterval(heartbeat)
    unsubscribe()
  })
})

app.post("/api/terminal/input", (req, res) => {
  const data = (req.body ?? {}) as { data?: unknown }
  if (typeof data.data !== "string") fail("Terminal input must be text")
  if (data.data.length > 64_000) fail("Terminal input is too large")
  const session = terminals.sessionFor(terminalCwd())
  if (!session.write(data.data)) fail("The terminal shell is not running", 409)
  res.status(202).json({ ok: true })
})

app.post("/api/terminal/resize", (req, res) => {
  const body = (req.body ?? {}) as { cols?: unknown; rows?: unknown }
  const cols = Number(body.cols)
  const rows = Number(body.rows)
  if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 2 || rows < 1) {
    fail("Terminal size must be positive whole numbers")
  }
  const session = terminals.peek(terminalCwd())
  if (!session) fail("The terminal shell is not running", 409)
  session.resize(cols, rows)
  res.json({ ok: true })
})

app.post("/api/terminal/interrupt", (_req, res) => {
  const session = terminals.peek(terminalCwd())
  if (!session) fail("The terminal shell is not running", 409)
  if (!session.interrupt()) fail("The terminal shell is not running", 409)
  res.status(202).json({ ok: true })
})

app.post("/api/terminal/restart", (req, res) => {
  const body = (req.body ?? {}) as { shell?: unknown }
  let shellId: TerminalShellId | undefined
  if (body.shell !== undefined) {
    if (
      typeof body.shell !== "string" ||
      !(TERMINAL_SHELL_IDS as string[]).includes(body.shell)
    ) {
      fail("Unknown terminal shell")
    }
    shellId = body.shell as TerminalShellId
  }
  const cwd = terminalCwd()
  const existing = terminals.peek(cwd)
  if (existing) {
    existing.restart(cwd, shellId)
  } else {
    terminals.sessionFor(cwd, shellId)
  }
  res.json({ ok: true })
})

app.get("/api/events", (req, res) => {
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  })
  const write = (text: string): void => {
    if (res.writableEnded || res.destroyed) return
    try {
      res.write(text)
    } catch {
      return
    }
  }
  const send = (state: unknown): void => {
    write(`data: ${JSON.stringify(state)}\n\n`)
  }
  send(store.toPublic())
  const unsubscribe = store.subscribe(send)
  const heartbeat = setInterval(() => write(": keep-alive\n\n"), 20000)
  req.on("close", () => {
    clearInterval(heartbeat)
    unsubscribe()
  })
})

app.put("/api/settings", async (req, res) => {
  await applySettings(req.body as UpdateSettingsInput)
  res.json(store.toPublic())
})

app.post("/api/settings/reset", async (_req, res) => {
  if (isBusy()) fail("Wait for the running job before resetting settings", 409)
  store.activateProject("")
  store.update((state) => {
    state.settings = { ...DEFAULT_SETTINGS }
  })
  runtime.invalidate()
  await engines.refreshConnection()
  engines.autoStartAll()
  telegram.start()
  res.json(store.toPublic())
})

app.post("/api/telegram/test", async (req, res) => {
  const body = (req.body ?? {}) as {
    token?: unknown
    chatIDs?: unknown
    send?: unknown
  }
  const token = typeof body.token === "string" ? body.token.trim() : undefined
  const chatIDs = Array.isArray(body.chatIDs)
    ? body.chatIDs
        .filter((id): id is string => typeof id === "string")
        .map((id) => id.trim())
        .filter(Boolean)
        .slice(0, 20)
    : undefined
  res.json(
    await telegram.test({
      token: token || undefined,
      chatIDs,
      send: body.send === true,
    }),
  )
})

app.get("/api/fs", async (req, res) => {
  const path = typeof req.query.path === "string" ? req.query.path : ""
  res.json(await listDirectories(path))
})

app.get("/api/opencode/health", async (_req, res) => {
  await engines.refreshConnection()
  engines.autoStartAll()
  res.json(store.toPublic().connection)
})

app.post("/api/opencode/test", async (req, res) => {
  const body = req.body as {
    serverUrl?: string | null
    serverPassword?: string
  }
  const serverUrl = body.serverUrl?.trim().replace(/\/+$/, "") || null
  const password =
    body.serverPassword !== undefined
      ? body.serverPassword.trim() || null
      : serverUrl === store.settings.serverUrl
        ? store.settings.serverPassword
        : null
  const probe = new Runtime(() => ({
    ...store.settings,
    serverUrl,
    serverPassword: password,
  }))
  const health = await probe.health()
  res.json({
    ok: health.ok,
    url: health.url,
    version: health.version,
    source: health.source,
    error: health.error,
    checkedAt: Date.now(),
  })
})

app.get("/api/opencode/models", async (_req, res) => {
  const path = store.settings.projectPath
  if (!path) fail("Set a project directory first")
  res.json(await runtime.listModels(path))
})

app.get("/api/opencode/agents", async (_req, res) => {
  const path = store.settings.projectPath
  if (!path) fail("Set a project directory first")
  res.json(await runtime.listAgents(path))
})

app.get("/api/opencode/controls", async (req, res) => {
  const kind = typeof req.query.kind === "string" ? req.query.kind : ""
  const path = store.settings.projectPath
  if (!path || !kind) {
    res.json([])
    return
  }
  try {
    res.json(await runtime.listControls(path, kind))
  } catch {
    res.json([])
  }
})

app.post("/api/tasks", async (req, res) => {
  const body = req.body as CreateTaskInput
  const brief = text(body.brief, 20000)
  if (!brief) fail("A job prompt is required")
  const title = text(body.title, 120)
  const attachments = attachmentsInput(body.attachments)
  const engine = engines.requireActive()
  const provisional = title || provisionalTitle(brief)
  const effort = normalizeEffort(body.effort)
  const mode =
    body.mode === "auto" || body.mode === "planned" || body.mode === "ask"
      ? body.mode
      : body.quickShot === true
        ? "ask"
        : "auto"
  const task =
    body.startNow === true
      ? await engine.createTaskNow(
          provisional,
          brief,
          effort,
          body.quickShot === true,
          attachments,
          mode,
        )
      : await engine.createQueuedTask(
          provisional,
          brief,
          effort,
          body.quickShot === true,
          attachments,
          mode,
        )
  if (!title) void engine.fillTitle(task, brief)
  res.status(201).json({ state: store.toPublic(), taskID: task.id })
})

app.patch("/api/tasks/:taskID", async (req, res) => {
  const found = engines.findTask(req.params.taskID)
  if (!found) fail("Job not found", 404)
  const { engine, task } = found
  if (task.status !== "queued") fail("Only queued jobs can be edited", 409)
  const body = req.body as UpdateTaskInput
  const prepared = attachmentsInput(body.attachments)
  const removeIDs: string[] = []
  if (body.removeAttachmentIDs !== undefined) {
    if (
      !Array.isArray(body.removeAttachmentIDs) ||
      body.removeAttachmentIDs.some((id) => typeof id !== "string")
    ) {
      fail("removeAttachmentIDs must be an array of strings")
    }
    for (const id of body.removeAttachmentIDs as string[]) {
      if (!task.attachments.some((attachment) => attachment.id === id)) {
        fail("Attachment not found", 404)
      }
      if (!removeIDs.includes(id)) removeIDs.push(id)
    }
  }
  const kept = task.attachments.filter((attachment) => !removeIDs.includes(attachment.id))
  if (kept.length + prepared.length > MAX_ATTACHMENTS) {
    fail(`Attach at most ${MAX_ATTACHMENTS} files`)
  }
  const totalBytes =
    kept.reduce((sum, attachment) => sum + attachment.size, 0) +
    prepared.reduce((sum, attachment) => sum + attachment.meta.size, 0)
  if (totalBytes > MAX_TOTAL_ATTACHMENT_BYTES) {
    fail(`Attachments total more than ${formatBytes(MAX_TOTAL_ATTACHMENT_BYTES)}; remove some files`)
  }
  let nextTitle: string | undefined
  let regenerateTitle: string | null = null
  if (body.title !== undefined) {
    nextTitle = text(body.title, 120)
  }
  let nextBrief: string | undefined
  if (body.brief !== undefined) {
    nextBrief = text(body.brief, 20000)
    if (!nextBrief) fail("A job prompt is required")
  }
  if (body.title !== undefined && !nextTitle) {
    const briefForTitle = nextBrief ?? task.brief
    nextTitle = briefForTitle ? provisionalTitle(briefForTitle) : task.title
    regenerateTitle = briefForTitle || null
  }
  await saveAttachments(task.id, prepared)
  if (nextTitle !== undefined) task.title = nextTitle
  if (nextBrief !== undefined) task.brief = nextBrief
  if (regenerateTitle) void engine.fillTitle(task, regenerateTitle)
  if (body.attachments !== undefined || removeIDs.length > 0) {
    task.attachments = [...kept, ...prepared.map((attachment) => attachment.meta)]
  }
  if (body.effort !== undefined) {
    task.effort = normalizeEffort(body.effort)
  }
  if (body.quickShot !== undefined) {
    task.quickShot = body.quickShot === true
    task.mode = task.quickShot ? "ask" : "planned"
  }
  if (body.mode !== undefined) {
    if (body.mode !== "auto" && body.mode !== "planned" && body.mode !== "ask") {
      fail("Job mode must be auto, planned, or ask")
    }
    task.mode = body.mode
    task.quickShot = body.mode === "ask"
  }
  addLog(task, "info", "Job edited")
  store.update(() => undefined)
  await Promise.allSettled(removeIDs.map((id) => removeAttachmentFile(task.id, id)))
  res.json(store.toPublic())
})

app.delete("/api/tasks/:taskID", async (req, res) => {
  const found = engines.findTask(req.params.taskID)
  if (!found) fail("Job not found", 404)
  const { engine, task } = found
  if (task.status === "planning" || task.status === "running" || task.status === "reviewing") {
    fail("Cancel the running job before removing it", 409)
  }
  await engine.deleteTask(task.id)
  res.json(store.toPublic())
})

app.post("/api/tasks/reorder", (req, res) => {
  const ids = (req.body as { ids?: unknown }).ids
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string")) {
    fail("Expected an array of job ids")
  }
  engines.requireActive().reorderTasks(ids as string[])
  res.json(store.toPublic())
})

app.post("/api/tasks/:taskID/run", async (req, res) => {
  const found = engines.findTask(req.params.taskID)
  if (!found) fail("Job not found", 404)
  await found.engine.queueTaskNow(req.params.taskID)
  res.status(202).json(store.toPublic())
})

app.post("/api/tasks/:taskID/retry", async (req, res) => {
  const found = engines.findTask(req.params.taskID)
  if (!found) fail("Job not found", 404)
  const body = (req.body ?? {}) as RetryTaskInput
  const worktree = body.worktree === "continue" ? "continue" : "new"
  await found.engine.retryTask(
    req.params.taskID,
    body.startNow === true,
    worktree,
    body.continueSessions === true,
  )
  res.status(202).json(store.toPublic())
})

app.post("/api/tasks/:taskID/follow-up", async (req, res) => {
  const body = (req.body ?? {}) as FollowUpTaskInput
  if (typeof body.sessionID !== "string" || !body.sessionID.trim()) {
    fail("sessionID is required")
  }
  const prompt = text(body.text, 20000)
  if (!prompt) fail("A follow-up message is required")
  const found = engines.findTask(req.params.taskID)
  if (!found) fail("Job not found", 404)
  const attachments = attachmentsInput(body.attachments)
  await found.engine.followUpTask(req.params.taskID, body.sessionID.trim(), prompt, {
    quickShot: body.quickShot === true,
    attachments,
    createWorktree: body.createWorktree === true,
  })
  res.status(202).json(store.toPublic())
})

app.post("/api/tasks/:taskID/fork", async (req, res) => {
  const found = engines.findTask(req.params.taskID)
  if (!found) fail("Job not found", 404)
  const { task } = found
  if (!canForkTask(task)) {
    fail("Only finished jobs (done or failed, not quick shots) can be forked", 409)
  }
  const body = (req.body ?? {}) as ForkTaskInput
  let title: string | undefined
  if (body.title !== undefined) {
    title = text(body.title, 120)
    if (!title) fail("A job title is required")
  }
  if (
    body.startNow === true &&
    found.engine.activeCount >= store.settings.maxConcurrentJobs
  ) {
    fail("All job slots are busy. Wait for a run to finish.", 409)
  }
  const forked = await found.engine.forkTask(task.id, {
    title,
    instruction: text(body.instruction, 20000),
    startNow: body.startNow === true,
    copyAttachments: body.copyAttachments !== false,
  })
  res.status(201).json({ state: store.toPublic(), taskID: forked.id })
})

app.post("/api/tasks/:taskID/cancel", (req, res) => {
  const found = engines.findTask(req.params.taskID)
  if (!found) fail("Job not found", 404)
  found.engine.cancelTask(req.params.taskID)
  res.json(store.toPublic())
})

app.post("/api/tasks/:taskID/land", async (req, res) => {
  const found = engines.findTask(req.params.taskID)
  if (!found) fail("Job not found", 404)
  const body = (req.body ?? {}) as { action?: unknown; removeWorktree?: unknown }
  if (body.action === "approve") {
    await found.engine.approveTask(req.params.taskID)
  } else if (body.action === "reject") {
    await found.engine.rejectTask(req.params.taskID, body.removeWorktree === true)
  } else {
    fail("Landing action must be approve or reject")
  }
  res.json(store.toPublic())
})

app.post("/api/tasks/:taskID/revert", async (req, res) => {
  const found = engines.findTask(req.params.taskID)
  if (!found) fail("Job not found", 404)
  await found.engine.revertTask(req.params.taskID)
  res.json(store.toPublic())
})

app.get("/api/github/status", async (_req, res) => {
  res.json(await githubStatus(activeProjectPath()))
})

app.post("/api/tasks/:taskID/pr", async (req, res) => {
  const found = engines.findTask(req.params.taskID)
  if (!found) fail("Job not found", 404)
  const { task } = found
  if (["planning", "running", "reviewing"].includes(task.status)) {
    fail("Wait for this job to finish before opening a pull request", 409)
  }
  const worktree = task.worktree
  if (!worktree) fail("This job has no worktree branch", 409)
  if (worktree.status === "merged" || worktree.status === "expired") {
    fail("This job branch is no longer available", 409)
  }
  const draft = buildPullRequestDraft(task)
  const pr = await openDraftPullRequest({
    repoRoot: worktree.repoRoot,
    branch: worktree.branch,
    baseBranch: worktree.baseBranch,
    title: draft.title,
    body: draft.body,
  })
  const checks = await fetchPullRequestChecks(worktree.repoRoot, pr.number)
  task.pullRequest = mergePullRequestState(task.pullRequest, { ...pr, checks })
  addLog(task, "success", `Draft pull request #${pr.number} ready: ${pr.url}`)
  store.update(() => undefined)
  res.status(201).json(store.toPublic())
})

app.post("/api/tasks/:taskID/pr/checks", async (req, res) => {
  const found = engines.findTask(req.params.taskID)
  if (!found) fail("Job not found", 404)
  const { task } = found
  if (!task.pullRequest || !task.worktree) fail("This job has no pull request yet", 409)
  const checks = await fetchPullRequestChecks(task.worktree.repoRoot, task.pullRequest.number)
  task.pullRequest = mergePullRequestState(task.pullRequest, {
    number: task.pullRequest.number,
    url: task.pullRequest.url,
    state: task.pullRequest.state,
    checks,
  })
  store.update(() => undefined)
  res.json(store.toPublic())
})

app.post("/api/tasks/:taskID/pr/sync", async (req, res) => {
  const found = engines.findTask(req.params.taskID)
  if (!found) fail("Job not found", 404)
  const { task } = found
  if (!task.pullRequest || !task.worktree) fail("This job has no pull request yet", 409)
  if (["planning", "running", "reviewing"].includes(task.status)) {
    fail("Wait for this job to finish before syncing pull request feedback", 409)
  }
  const checks = await fetchPullRequestChecks(task.worktree.repoRoot, task.pullRequest.number)
  const failed = failedChecks(checks)
  const feedback = await fetchPullRequestFeedback(task.worktree.repoRoot, task.pullRequest.number)
  const syncKey = `${feedback.key}:${failed.map((check) => `${check.name}:${check.state}`).join(",")}`
  task.pullRequest = mergePullRequestState(task.pullRequest, {
    number: task.pullRequest.number,
    url: task.pullRequest.url,
    state: task.pullRequest.state,
    checks,
  })
  const newComments = feedback.items.length > 0 && feedback.key !== task.pullRequest.lastFeedbackKey
  if (failed.length === 0 && !newComments) {
    store.update(() => undefined)
    res.json({
      state: store.toPublic(),
      sent: false,
      message: "No new failing checks or review comments.",
    })
    return
  }
  if (task.pullRequest.lastFeedbackKey === syncKey) {
    store.update(() => undefined)
    res.json({
      state: store.toPublic(),
      sent: false,
      message: "This pull request feedback was already sent to the job.",
    })
    return
  }
  const target = [...task.subtasks].reverse().find((subtask) => subtask.sessionID)
  if (!target?.sessionID) fail("This job has no session to continue", 409)
  const prompt = pullRequestFeedbackPrompt(
    newComments ? feedback.items : [],
    failed,
  )
  await found.engine.followUpTask(task.id, target.sessionID, prompt, {})
  task.pullRequest.lastFeedbackKey = syncKey
  addLog(task, "info", "Sent pull request checks and comments to the job session")
  store.update(() => undefined)
  res.status(202).json(store.toPublic())
})

app.get("/api/tasks/:taskID/transcript.txt", async (req, res) => {
  const found = engines.findTask(req.params.taskID)
  if (!found) fail("Job not found", 404)
  const { task } = found
  const sessions = collectTaskSessions(task)
  if (sessions.length === 0) fail("This job has no session transcripts yet", 404)
  const results = await Promise.allSettled(
    sessions.map((session) => runtime.transcript(session.sessionID, { all: true })),
  )
  const sections: TaskTranscriptSection[] = sessions.map((session, index) => {
    const result = results[index]
    if (result && result.status === "fulfilled") {
      return {
        sessionID: session.sessionID,
        labels: session.labels,
        transcript: result.value,
        error: null,
      }
    }
    return {
      sessionID: session.sessionID,
      labels: session.labels,
      transcript: null,
      error:
        result && result.status === "rejected"
          ? formatError(result.reason)
          : "Failed to load transcript",
    }
  })
  res.setHeader("Content-Type", "text/plain; charset=utf-8")
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="${taskTranscriptFilename(task)}"`,
  )
  res.send(formatTaskTranscript(task, sections))
})

app.get("/api/tasks/:taskID/diff", async (req, res) => {
  const found = engines.findTask(req.params.taskID)
  if (!found) fail("Job not found", 404)
  const { task } = found
  if (!task.worktree) fail("Diff unavailable for this job: no worktree", 409)
  try {
    res.json(await taskDiffSummary(task.worktree, task.id))
  } catch (error) {
    if (error instanceof DiffUnavailableError) fail(error.message, 409)
    throw error
  }
})

app.get("/api/tasks/:taskID/diff/file", async (req, res) => {
  const path = req.query.path
  if (typeof path !== "string" || !path) fail("path is required")
  const found = engines.findTask(req.params.taskID)
  if (!found) fail("Job not found", 404)
  const { task } = found
  if (!task.worktree) fail("Diff unavailable for this job: no worktree", 409)
  const oldPath =
    typeof req.query.oldPath === "string" && req.query.oldPath ? req.query.oldPath : undefined
  try {
    const diff =
      oldPath === undefined
        ? await taskFileDiff(task.worktree, path)
        : await taskFileDiff(task.worktree, path, oldPath)
    res.json(diff)
  } catch (error) {
    if (error instanceof DiffUnavailableError) fail(error.message, 409)
    if (error instanceof DiffFileNotFoundError) fail(error.message, 404)
    throw error
  }
})

app.get("/api/tasks/:taskID/attachments/:attachmentID", async (req, res) => {
  const found = engines.findTask(req.params.taskID)
  if (!found) fail("Attachment not found", 404)
  const { task } = found
  const attachmentID = req.params.attachmentID
  const meta = [
    ...task.attachments,
    ...(task.followUps ?? []).flatMap((followUp) => followUp.attachments ?? []),
  ].find((attachment) => attachment.id === attachmentID)
  if (!meta) fail("Attachment not found", 404)
  const bytes = await readAttachmentFile(task.id, attachmentID)
  if (bytes === null) fail("Attachment not found", 404)
  res.setHeader("Content-Type", meta.mime)
  res.setHeader("Content-Length", bytes.length)
  res.setHeader("X-Content-Type-Options", "nosniff")
  res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox")
  res.setHeader("Cache-Control", "private, max-age=31536000, immutable")
  res.send(bytes)
})

app.post("/api/attachments/cleanup", async (_req, res) => {
  if (isBusy()) fail("Wait for running jobs before clearing unused attachment files", 409)
  res.json(await cleanupOrphanAttachments(store.attachmentReferences()))
})

app.post("/api/runner/start", (_req, res) => {
  const engine = engines.requireActive()
  void engine.startQueue().catch((error: unknown) => {
    console.error(`Relay queue did not start: ${formatError(error)}`)
  })
  res.status(202).json(store.toPublic())
})

app.post("/api/runner/pause", (_req, res) => {
  const engine = engines.active
  if (!engine) fail("Set a project directory first")
  engine.pauseQueue()
  res.json(store.toPublic())
})

app.get("/api/project/relay-instructions", (_req, res) => {
  const target = store.settings.projectPath
  if (!target) fail("Choose a project first")
  if (!existsSync(target)) fail(`Current project folder not found: ${target}`, 404)
  const status = relayInstructionsStatus(target)
  res.json({ present: status.present, file: status.path.split(/[\\/]/).pop() ?? "AGENTS.md" })
})

app.post("/api/project/relay-instructions", async (_req, res) => {
  const target = store.settings.projectPath
  if (!target) fail("Choose a project first")
  if (!existsSync(target)) fail(`Current project folder not found: ${target}`, 404)
  const ensured = ensureRelayInstructions(target)
  const file = ensured.path.split(/[\\/]/).pop() ?? "AGENTS.md"
  let committed = false
  let commitError: string | null = null
  if (ensured.changed) {
    try {
      committed = await commitInstructionFile(target, file, "Add Relay Agent Dispatch instructions")
    } catch (error) {
      commitError = formatError(error)
    }
  }
  res.json({ file, created: ensured.created, committed, commitError })
})

app.post("/api/project/rescan", async (_req, res) => {
  await engines.requireActive().rescanProject()
  res.status(202).json(store.toPublic())
})

app.get("/api/project/git-init", async (_req, res) => {
  const target = activeProjectPath()
  res.json(await previewRepoInit(target))
})

app.post("/api/project/git-init", async (_req, res) => {
  const target = activeProjectPath()
  if (isBusy()) fail("Wait for running jobs before initializing Git", 409)
  const ensured = await ensureRepo(target)
  await store.ensureProjectAt(target)
  engines.active?.invalidateRepo()
  res.json({ state: store.toPublic(), initialized: ensured.initialized })
})

app.post("/api/projects/reattach", async (req, res) => {
  const target = store.settings.projectPath
  if (!target) fail("Choose a project first")
  if (!existsSync(target)) fail(`Current project folder not found: ${target}`, 404)
  await store.ensureProjectAt(target)
  const targetKey = projectKey(target)

  const body = (req.body ?? {}) as { from?: unknown }
  const from = typeof body.from === "string" ? body.from.trim() : ""
  let sourcePath: string
  if (from) {
    const candidate = store.record(stableProjectPath(from))
    if (!candidate) fail("Project not found", 404)
    if (projectKey(candidate.path) === targetKey) fail("That project is already open")
    sourcePath = candidate.path
  } else {
    const identity = await store.resolveRepoIdentity(target)
    const match = store.findRecordByIdentity(identity, targetKey)
    const options = new Map<string, string>()
    if (match && match.record.tasks.length > 0 && !existsSync(match.record.path)) {
      options.set(
        projectKey(stableProjectPath(match.record.path)),
        match.record.path,
      )
    }
    for (const record of Object.values(store.state.projects)) {
      if (projectKey(record.path) === targetKey) continue
      if (record.tasks.length === 0 || existsSync(record.path)) continue
      const optionKey = projectKey(stableProjectPath(record.path))
      if (!options.has(optionKey)) {
        options.set(optionKey, record.path)
      }
    }
    const paths = [...options.values()]
    if (paths.length === 0) fail("No missing projects with jobs to restore", 404)
    if (paths.length > 1) {
      fail(
        `More than one missing project has jobs: ${paths.join("; ")}. Restore one with { "from": "<path>" }.`,
        409,
      )
    }
    const only = paths[0]
    if (!only) fail("No missing projects with jobs to restore", 404)
    sourcePath = only
  }

  await engines.reattachProject(target, sourcePath)
  engines.autoStartAll()
  telegram.sync()
  res.json(store.toPublic())
})

app.delete("/api/projects", async (req, res) => {
  const path = typeof req.query.path === "string" ? req.query.path.trim() : ""
  if (!path) fail("Project path is required")
  const existing = store.record(stableProjectPath(path))
  if (!existing) fail("Project not found", 404)
  const removed = await engines.removeProject(existing.path)
  if (!removed) fail("Stop this project's running jobs before removing it", 409)
  terminals.remove(existing.path)
  res.json(store.toPublic())
})

app.get("/api/sessions/:sessionID/transcript", async (req, res) => {
  res.json(await runtime.transcript(req.params.sessionID))
})

app.post("/api/permissions/:requestID/reply", async (req, res) => {
  const body = req.body as {
    sessionID?: string
    decision?: "once" | "always" | "reject"
  }
  if (!body.sessionID) fail("sessionID is required")
  if (!body.decision || !["once", "always", "reject"].includes(body.decision)) {
    fail("decision must be once, always, or reject")
  }
  const engine = engines.primary()
  if (!engine) fail("Set a project directory first")
  await engine.replyPermission(body.sessionID, req.params.requestID, body.decision)
  res.json(store.toPublic())
})

app.post("/api/inquiries/:inquiryID/reply", async (req, res) => {
  const body = req.body as {
    sessionID?: string
    answer?: Record<string, unknown>
  }
  if (!body.sessionID) fail("sessionID is required")
  if (!body.answer || typeof body.answer !== "object" || Array.isArray(body.answer)) {
    fail("answer must be an object keyed by field")
  }
  const answer: InquiryAnswer = {}
  for (const [key, value] of Object.entries(body.answer)) {
    if (
      typeof value === "string" ||
      typeof value === "boolean" ||
      (typeof value === "number" && Number.isFinite(value))
    ) {
      answer[key] = value
      continue
    }
    if (Array.isArray(value) && value.every((item) => typeof item === "string")) {
      answer[key] = value
      continue
    }
    fail(`Invalid answer for field "${key}"`)
  }
  const inquiry = store.state.pendingInquiries.find(
    (item) => item.id === req.params.inquiryID && item.sessionID === body.sessionID,
  )
  const found = inquiry ? engines.findTask(inquiry.taskID) : null
  if (!found) fail("This question is no longer pending", 404)
  await found.engine.replyInquiry(body.sessionID, req.params.inquiryID, answer)
  res.json(store.toPublic())
})

app.post("/api/shutdown", (req, res) => {
  const ip = req.ip ?? ""
  const loopback = ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1"
  if (!loopback) {
    res.status(403).json({ error: "Shutdown is only available from this machine" })
    return
  }
  res.status(202).json({ ok: true })
  setTimeout(() => void shutdown("shutdown"), 25)
})

app.use("/api", (_req, res) => {
  res.status(404).json({ error: "API route not found" })
})

const defaultUpdatesDir = process.env.RELAY_UPDATE_DIR
  ? resolve(process.env.RELAY_UPDATE_DIR)
  : join(DATA_DIR, "updates")
app.use("/updates", (req, res, next) => {
  const configured = store.settings.updateFeedDir.trim()
  const dir = configured ? resolve(configured) : defaultUpdatesDir
  express.static(dir, { fallthrough: false })(req, res, next)
})

const clientDist = process.env.RELAY_CLIENT_DIR
  ? resolve(process.env.RELAY_CLIENT_DIR)
  : join(ROOT, "dist", "client")
if (existsSync(clientDist)) {
  const clientIndex = join(clientDist, "index.html")
  app.use(express.static(clientDist, { index: false }))
  app.use((req, res, next) => {
    if (req.method !== "GET") return next()
    if (!existsSync(clientIndex)) return next()
    try {
      const html = injectClientToken(readFileSync(clientIndex, "utf8"), API_TOKEN)
      res.setHeader("Set-Cookie", relayCookie(API_TOKEN))
      res.setHeader("Content-Type", "text/html; charset=utf-8")
      res.setHeader("Cache-Control", "no-store")
      res.send(html)
    } catch (error) {
      next(error)
    }
  })
}

app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const status =
    error && typeof error === "object" && "status" in error
      ? Number((error as { status?: number }).status) || 500
      : 500
  const message = formatError(error)
  if (status >= 500) console.error(error)
  res.status(status).json({ error: message })
})

telegram.start()
await engines.start()

const server = app.listen(PORT, HOST, () => {
  console.log(`Relay server listening on http://${HOST}:${PORT}`)
  console.log(
    store.settings.projectPath
      ? `Project: ${store.settings.projectPath}`
      : "No project selected yet",
  )
})

server.on("error", (error) => {
  console.error(`Could not start Relay on ${HOST}:${PORT}: ${formatError(error)}`)
  process.exit(1)
})

let shuttingDown = false

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return
  shuttingDown = true
  console.log(`\n${signal} received, shutting down`)
  terminals.disposeAll()
  telegram.shutdown()
  server.close()
  await engines.shutdown()
  try {
    await store.flush()
  } catch (error) {
    console.error(`Failed to save state on shutdown: ${formatError(error)}`)
  }
  process.exit(0)
}

process.on("exit", () => terminals.terminateAll())

process.on("SIGINT", () => void shutdown("SIGINT"))
process.on("SIGTERM", () => void shutdown("SIGTERM"))

process.on("unhandledRejection", (error) => {
  console.error("Unhandled rejection in Relay server (staying up):", error)
})

process.on("uncaughtException", (error) => {
  console.error("Uncaught exception in Relay server, shutting down:", error)
  setTimeout(() => process.exit(1), 5000).unref()
  void shutdown("uncaughtException")
})

