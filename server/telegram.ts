import type {
  PendingInquiry,
  PendingPermission,
  Task,
  TaskStatus,
  TelegramChatSession,
  TelegramResumeAction,
  TelegramResumeState,
  TelegramStatus,
  TelegramTestResult,
} from "../shared/types"
import type { Engines } from "./engine"
import { formatError } from "./opencode"
import { addLog, Store } from "./store"
import { isTelegramToken } from "../shared/telegram"
import {
  escapeHtml,
  formatChatSnapshot,
  formatHelp,
  formatInquiry,
  formatInquiryLine,
  formatJob,
  formatJobs,
  formatDuration,
  formatPermission,
  formatPermissionLine,
  formatProjects,
  formatStatus,
  isTerminal,
  parseChatAction,
  parseCommand,
  parseInquiryAnswer,
  parseNewJobArgs,
  projectName,
  stripHtml,
  truncate,
  type ParsedCommand,
} from "./telegram-format"

const API_BASE = "https://api.telegram.org"
const POLL_TIMEOUT_SECONDS = 20
const REQUEST_TIMEOUT_MS = 30_000
const MAX_TEXT = 3_900

interface TelegramChat {
  id: number
  type: string
  title?: string
  username?: string
  first_name?: string
}

interface TelegramMessage {
  message_id: number
  chat: TelegramChat
  date: number
  text?: string
  reply_to_message?: TelegramMessage
}

interface TelegramUser {
  id: number
  is_bot?: boolean
  username?: string
  first_name?: string
}

interface TelegramCallbackQuery {
  id: string
  from: TelegramUser
  message?: TelegramMessage
  data?: string
}

interface TelegramUpdate {
  update_id: number
  message?: TelegramMessage
  callback_query?: TelegramCallbackQuery
}

interface TelegramMe {
  id: number
  username?: string
}

interface InlineKeyboardButton {
  text: string
  callback_data: string
}

type InlineKeyboard = InlineKeyboardButton[][]

interface Action {
  kind: "permission" | "cancel" | "retry" | "delete" | "start"
  requestID?: string
  sessionID?: string
  taskID?: string
}

interface PermissionRef {
  requestID: string
  sessionID: string
  taskID: string | null
}

function sleep(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms))
}

class TelegramApi {
  constructor(
    private readonly token: string,
    private readonly base = API_BASE,
  ) {}

  private async call<T>(
    method: string,
    payload: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<T> {
    let retries = 2
    for (;;) {
      const response = await fetch(`${this.base}/bot${this.token}/${method}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
        signal,
      })
      const body = (await response.json().catch(() => null)) as
        | {
            ok?: boolean
            result?: T
            description?: string
            parameters?: { retry_after?: number }
          }
        | null
      if (response.ok && body?.ok) return body.result as T
      if (response.status === 429 && retries > 0) {
        retries -= 1
        await sleep(Math.max(1, body?.parameters?.retry_after ?? 2) * 1000)
        continue
      }
      throw new Error(body?.description || `Telegram ${method} failed (${response.status})`)
    }
  }

  getMe(): Promise<TelegramMe> {
    return this.call<TelegramMe>("getMe", {})
  }

  getUpdates(offset: number, signal: AbortSignal): Promise<TelegramUpdate[]> {
    return this.call<TelegramUpdate[]>(
      "getUpdates",
      {
        offset,
        timeout: POLL_TIMEOUT_SECONDS,
        limit: 100,
        allowed_updates: ["message", "callback_query"],
      },
      signal,
    )
  }

  deleteWebhook(): Promise<boolean> {
    return this.call<boolean>("deleteWebhook", { drop_pending_updates: false })
  }

  sendMessage(payload: Record<string, unknown>): Promise<TelegramMessage> {
    return this.call<TelegramMessage>("sendMessage", payload)
  }

  answerCallbackQuery(id: string, text?: string): Promise<boolean> {
    return this.call<boolean>("answerCallbackQuery", {
      callback_query_id: id,
      ...(text ? { text: truncate(text, 190) } : {}),
    })
  }

  editReplyMarkup(chatID: string, messageID: number): Promise<TelegramMessage | boolean> {
    return this.call<TelegramMessage | boolean>("editMessageReplyMarkup", {
      chat_id: chatID,
      message_id: messageID,
      reply_markup: { inline_keyboard: [] },
    })
  }

  setCommands(): Promise<boolean> {
    return this.call<boolean>("setMyCommands", {
      commands: [
        { command: "status", description: "Queue and connection status" },
        { command: "jobs", description: "Recent jobs" },
        { command: "job", description: "Job details" },
        { command: "new", description: "Add a job; now starts immediately" },
        { command: "run", description: "Start the queue" },
        { command: "pause", description: "Pause the queue" },
        { command: "pending", description: "Approvals and questions waiting" },
        { command: "projects", description: "List projects" },
        { command: "project", description: "Switch project" },
        { command: "retry", description: "Reset a job, then start now or queue" },
        { command: "cancel", description: "Cancel a job" },
        { command: "delete", description: "Remove a finished job" },
        { command: "followup", description: "Steer a finished job" },
        { command: "answer", description: "Answer an agent question" },
        { command: "allow", description: "Allow a permission once" },
        { command: "always", description: "Always allow a permission" },
        { command: "deny", description: "Reject a permission" },
        { command: "rescan", description: "Rescan the project" },
        { command: "notify", description: "Toggle job notifications" },
        { command: "chat", description: "Start a fresh chat conversation" },
        { command: "id", description: "Show this chat id" },
        { command: "help", description: "Command reference" },
      ],
    })
  }
}

export class TelegramBot {
  private api: TelegramApi | null = null
  private token: string | null = null
  private generation = 0
  private offset = 0
  private pollAbort: AbortController | null = null
  private chatQueues = new Map<string, Promise<void>>()
  private seenTasks = new Map<string, TaskStatus>()
  private seenPermissions = new Set<string>()
  private seenInquiries = new Set<string>()
  private actions = new Map<string, Action>()
  private actionCounter = 0
  private permissionCodes = new Map<string, PermissionRef>()
  private permissionCodeByKey = new Map<string, string>()
  private permissionCounter = 0
  private inquiryCodes = new Map<string, string>()
  private inquiryByCode = new Map<string, PendingInquiry>()
  private inquiryCounter = 0
  private inquiryMessages = new Map<string, string>()
  private chatSessions = new Map<string, TelegramChatSession>()
  private lastError: string | null = null

  constructor(
    private readonly store: Store,
    private readonly engines: Engines,
    private readonly apiBase = API_BASE,
  ) {
    this.store.subscribeInternal(() => this.onStateChange())
    this.restoreResume()
  }

  private restoreResume(): void {
    const resume = this.store.state.telegramResume
    this.offset =
      resume && Number.isFinite(resume.offset) ? Math.max(0, Math.floor(resume.offset)) : 0
    this.actionCounter =
      resume && Number.isFinite(resume.actionCounter)
        ? Math.max(0, Math.floor(resume.actionCounter))
        : 0
    this.actions = new Map(
      (resume?.actions ?? []).map(
        (entry): [string, Action] => [
          entry.token,
          {
            kind: entry.kind,
            ...(entry.requestID !== undefined ? { requestID: entry.requestID } : {}),
            ...(entry.sessionID !== undefined ? { sessionID: entry.sessionID } : {}),
            ...(entry.taskID !== undefined ? { taskID: entry.taskID ?? undefined } : {}),
          },
        ],
      ),
    )
    this.chatSessions = new Map(
      (resume?.chats ?? []).map(
        (entry): [string, TelegramChatSession] => [
          entry.chatID,
          { chatID: entry.chatID, sessionID: entry.sessionID, projectPath: entry.projectPath },
        ],
      ),
    )
  }

  private persistResume(): void {
    const actions: TelegramResumeAction[] = [...this.actions.entries()].map(
      ([token, action]) => ({
        token,
        kind: action.kind,
        ...(action.requestID !== undefined ? { requestID: action.requestID } : {}),
        ...(action.sessionID !== undefined ? { sessionID: action.sessionID } : {}),
        ...(action.taskID !== undefined ? { taskID: action.taskID ?? null } : {}),
      }),
    )
    const chats: TelegramChatSession[] = [...this.chatSessions.values()].map((session) => ({
      chatID: session.chatID,
      sessionID: session.sessionID,
      projectPath: session.projectPath,
    }))
    const current = this.store.state.telegramResume
    const currentChats = current.chats ?? []
    if (
      current.offset === this.offset &&
      current.actionCounter === this.actionCounter &&
      current.actions.length === actions.length &&
      current.actions.every((entry, index) => {
        const next = actions[index]
        return (
          next !== undefined &&
          entry.token === next.token &&
          entry.kind === next.kind &&
          (entry.requestID ?? null) === (next.requestID ?? null) &&
          (entry.sessionID ?? null) === (next.sessionID ?? null) &&
          (entry.taskID ?? null) === (next.taskID ?? null)
        )
      }) &&
      currentChats.length === chats.length &&
      currentChats.every((entry, index) => {
        const next = chats[index]
        return (
          next !== undefined &&
          entry.chatID === next.chatID &&
          entry.sessionID === next.sessionID &&
          entry.projectPath === next.projectPath
        )
      })
    ) {
      return
    }
    const next: TelegramResumeState = {
      offset: this.offset,
      actionCounter: this.actionCounter,
      actions,
      chats,
    }
    this.store.update((state) => {
      state.telegramResume = next
    })
  }

  private dropAction(token: string): void {
    if (!this.actions.delete(token)) return
    this.persistResume()
  }

  start(): void {
    const token = this.store.settings.telegramToken?.trim() || null
    this.generation += 1
    this.pollAbort?.abort()
    this.pollAbort = null
    this.token = token
    const api = token && isTelegramToken(token) ? new TelegramApi(token, this.apiBase) : null
    this.api = api
    this.lastError = null
    this.resetBaseline()
    if (!token) {
      this.publish({ enabled: false, running: false, botUsername: null, lastError: null })
      return
    }
    if (!api) {
      this.publish({
        enabled: true,
        running: false,
        botUsername: null,
        lastError: "Bot token format looks invalid. Copy the token from @BotFather.",
      })
      return
    }
    this.publish({
      enabled: true,
      running: true,
      botUsername: null,
      lastError: null,
    })
    void this.loop(api, this.generation).catch((error: unknown) => this.noteError(error))
    queueMicrotask(() => this.onStateChange())
  }

  sync(): void {
    const token = this.store.settings.telegramToken?.trim() || null
    if (token === this.token) {
      this.publish({ enabled: Boolean(token) })
      return
    }
    this.start()
  }

  stop(): void {
    this.generation += 1
    this.pollAbort?.abort()
    this.pollAbort = null
    this.token = null
    this.api = null
    this.publish({ enabled: false, running: false, botUsername: null, lastError: null })
  }

  shutdown(): void {
    this.persistResume()
    this.generation += 1
    this.pollAbort?.abort()
    this.pollAbort = null
    this.token = null
    this.api = null
  }

  async test(input: {
    token?: string
    chatIDs?: string[]
    send?: boolean
  }): Promise<TelegramTestResult> {
    const token = input.token?.trim() || this.store.settings.telegramToken
    if (!token) {
      return {
        ok: false,
        botUsername: null,
        sent: 0,
        error: "Enter a bot token from @BotFather first.",
      }
    }
    if (!isTelegramToken(token)) {
      return {
        ok: false,
        botUsername: null,
        sent: 0,
        error: "Bot token format looks invalid. Copy the token from @BotFather.",
      }
    }
    const api = new TelegramApi(token, this.apiBase)
    let botUsername: string | null = null
    let sent = 0
    try {
      const me = await api.getMe()
      botUsername = me.username ?? null
      if (input.send) {
        const chats = (input.chatIDs ?? this.chatIDs()).slice(0, 20)
        for (const chatID of chats) {
          await api.sendMessage({
            chat_id: chatID,
            text: "Relay is connected. This chat can control the queue.",
          })
          sent += 1
        }
      }
      return {
        ok: true,
        botUsername,
        sent,
        error: null,
      }
    } catch (error) {
      return {
        ok: false,
        botUsername,
        sent,
        error: formatError(error),
      }
    }
  }

  private isPollConflict(error: unknown): boolean {
    const message = formatError(error)
    return message.includes("409") || message.toLowerCase().includes("conflict")
  }

  private async loop(api: TelegramApi, generation: number): Promise<void> {
    let backoff = 3_000
    let known = false
    while (this.generation === generation) {
      try {
        if (!known) {
          const me = await api.getMe()
          if (this.generation !== generation) return
          this.publish({
            running: true,
            botUsername: me.username ?? null,
            lastError: null,
          })
          known = true
          await api.deleteWebhook().catch(() => undefined)
          void api.setCommands().catch(() => undefined)
        }

        const controller = new AbortController()
        this.pollAbort = controller
        const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
        let updates: TelegramUpdate[]
        try {
          updates = await api.getUpdates(this.offset, controller.signal)
        } finally {
          clearTimeout(timer)
          if (this.pollAbort === controller) this.pollAbort = null
        }
        if (this.generation !== generation) return
        if (this.lastError) {
          this.lastError = null
          this.publish({ lastError: null, running: true })
        }
        backoff = 3_000
        for (const update of updates) {
          if (this.generation !== generation) return
          if (typeof update?.update_id !== "number" || update.update_id < this.offset) {
            continue
          }
          this.offset = update.update_id + 1
          try {
            await this.handleUpdate(update)
          } catch (error) {
            this.noteError(error)
          }
        }
        this.persistResume()
      } catch (error) {
        if (this.generation !== generation) return
        if (this.isPollConflict(error)) {
          known = false
          const message =
            "Telegram polling conflict: another Relay instance may still be polling. Retrying..."
          if (message !== this.lastError) {
            this.lastError = message
            this.publish({ running: true, botUsername: null, lastError: message })
          }
        } else {
          const message = formatError(error)
          if (message !== this.lastError) {
            this.lastError = message
            this.publish({ running: true, lastError: message })
          }
        }
        await sleep(backoff)
        backoff = Math.min(backoff * 2, 30_000)
      }
    }
  }

  private resetBaseline(): void {
    this.seenTasks.clear()
    this.seenPermissions.clear()
    this.seenInquiries.clear()
    for (const record of Object.values(this.store.state.projects)) {
      for (const task of record.tasks) this.seenTasks.set(task.id, task.status)
    }
  }

  private chatIDs(): string[] {
    return [
      ...new Set(
        this.store.settings.telegramChatIDs
          .map((id) => id.trim())
          .filter((id) => id.length > 0),
      ),
    ]
  }

  private isAllowed(chatID: string): boolean {
    return this.chatIDs().includes(chatID)
  }

  private publish(patch: Partial<TelegramStatus>): void {
    const current = this.store.state.telegram
    const next: TelegramStatus = {
      ...current,
      ...patch,
      updatedAt: Date.now(),
    }
    const changed = (["enabled", "running", "botUsername", "lastError"] as const).some(
      (key) => current[key] !== next[key],
    )
    if (!changed) return
    this.store.update((state) => {
      state.telegram = next
    })
  }

  private noteError(error: unknown): void {
    if (!this.api) return
    const message = formatError(error)
    if (message === this.lastError) return
    this.lastError = message
    this.publish({ lastError: message })
  }

  private withChat<T>(chatID: string, work: () => Promise<T>): Promise<T> {
    const previous = this.chatQueues.get(chatID) ?? Promise.resolve()
    let resolveResult!: (value: T) => void
    let rejectResult!: (reason: unknown) => void
    const result = new Promise<T>((resolve, reject) => {
      resolveResult = resolve
      rejectResult = reject
    })
    const next = previous.then(async () => {
      try {
        resolveResult(await work())
      } catch (error) {
        rejectResult(error)
      }
    })
    this.chatQueues.set(chatID, next)
    void next.finally(() => {
      if (this.chatQueues.get(chatID) === next) this.chatQueues.delete(chatID)
    })
    return result
  }

  private async send(
    chatID: string,
    text: string,
    keyboard?: InlineKeyboard,
  ): Promise<TelegramMessage | null> {
    const api = this.api
    if (!api) return null
    return this.withChat(chatID, async () => {
      const payload: Record<string, unknown> = {
        chat_id: chatID,
        text: truncate(text, MAX_TEXT),
        parse_mode: "HTML",
        disable_web_page_preview: true,
        ...(keyboard ? { reply_markup: { inline_keyboard: keyboard } } : {}),
      }
      try {
        return await api.sendMessage(payload)
      } catch (error) {
        const message = formatError(error).toLowerCase()
        if (!message.includes("parse") && !message.includes("entit")) throw error
        return api.sendMessage({
          chat_id: chatID,
          text: truncate(stripHtml(text), MAX_TEXT),
          disable_web_page_preview: true,
          ...(keyboard ? { reply_markup: { inline_keyboard: keyboard } } : {}),
        })
      }
    }).catch((error: unknown) => {
      this.noteError(error)
      return null
    })
  }

  private broadcast(text: string, keyboard?: InlineKeyboard): void {
    if (!this.api) return
    for (const chatID of this.chatIDs()) void this.send(chatID, text, keyboard)
  }

  private async handleUpdate(update: TelegramUpdate): Promise<void> {
    const callback = update.callback_query
    if (callback) {
      await this.handleCallback(callback)
      return
    }
    const message = update.message
    if (!message || typeof message.text !== "string" || !message.text.trim()) return
    const chatID = String(message.chat.id)
    if (!this.isAllowed(chatID)) {
      await this.unauthorized(chatID)
      return
    }
    const parsed = parseCommand(message.text)
    if (parsed) {
      await this.dispatch(chatID, parsed)
      return
    }
    const replied = message.reply_to_message?.message_id
    const inquiry = replied ? this.inquiryForMessage(chatID, replied) : null
    if (inquiry) {
      await this.answerInquiry(chatID, inquiry, message.text)
      return
    }
    if (message.chat.type === "private") {
      await this.handleChatMessage(chatID, message.text)
    }
  }

  private async unauthorized(chatID: string): Promise<void> {
    const paired = this.chatIDs().length > 0
    const text = paired
      ? `This chat is not allowed to control Relay.\nChat ID: <code>${escapeHtml(chatID)}</code>`
      : `Relay is not paired with Telegram yet.\nChat ID: <code>${escapeHtml(chatID)}</code>\nAdd this id under Settings → Telegram, then try again.`
    await this.send(chatID, text)
  }

  private async dispatch(chatID: string, parsed: ParsedCommand): Promise<void> {
    try {
      await this.runCommand(chatID, parsed)
    } catch (error) {
      await this.send(chatID, `⚠️ ${escapeHtml(truncate(formatError(error), 1_000))}`)
    }
  }

  private async handleChatMessage(chatID: string, text: string): Promise<void> {
    try {
      const snapshot = formatChatSnapshot(this.store.toPublic())
      const projectPath = this.store.settings.projectPath
      const stored = this.chatSessions.get(chatID)
      const sessionID =
        stored && stored.projectPath === projectPath ? stored.sessionID : null
      const turn = await this.engines
        .requireActive()
        .telegramChatTurn({ sessionID, chatID, text, snapshot })
      this.chatSessions.set(chatID, {
        chatID,
        sessionID: turn.sessionID,
        projectPath,
      })
      this.persistResume()
      const { action, reply } = parseChatAction(turn.text)
      if (action) {
        if (action.type === "job") {
          await this.createJob(
            chatID,
            `${action.startNow ? "now " : "queue "}${action.title}${
              action.brief !== action.title ? `\n${action.brief}` : ""
            }`,
          )
          this.persistResume()
        } else if (action.type === "cancel") {
          await this.confirmCancel(chatID, String(action.seq))
        } else if (action.type === "retry") {
          await this.confirmRetry(chatID, String(action.seq))
        } else if (action.type === "delete") {
          await this.confirmDelete(chatID, String(action.seq))
        } else if (action.type === "followup") {
          await this.followUp(chatID, `${action.seq} ${action.text}`)
        }
      }
      if (reply) {
        await this.send(chatID, escapeHtml(reply))
      }
    } catch (error) {
      await this.send(chatID, `⚠️ ${escapeHtml(truncate(formatError(error), 1_000))}`)
    }
  }

  private async runCommand(chatID: string, parsed: ParsedCommand): Promise<void> {
    const { command, args } = parsed
    if (command === "start" || command === "help") {
      await this.send(chatID, formatHelp())
      return
    }
    if (command === "id") {
      await this.send(chatID, `Chat ID: <code>${escapeHtml(chatID)}</code>`)
      return
    }
    if (command === "status") {
      await this.send(chatID, formatStatus(this.store.toPublic()))
      return
    }
    if (command === "projects") {
      await this.send(chatID, formatProjects(this.store.toPublic().projects))
      return
    }
    if (command === "project") {
      await this.switchProject(chatID, args)
      return
    }
    if (command === "jobs") {
      const tasks = this.store.active?.tasks ?? []
      const requested = Number(args || "8")
      const limit = Number.isFinite(requested)
        ? Math.min(20, Math.max(1, Math.round(requested)))
        : 8
      await this.send(chatID, formatJobs(tasks, limit))
      return
    }
    if (command === "job") {
      const seq = this.parseSeqArg(args)
      const task = this.findTaskBySeq(seq)
      if (!task) {
        await this.send(chatID, "Job not found in the active project. See /jobs.")
        return
      }
      await this.send(chatID, formatJob(task, this.store.settings.projectPath))
      return
    }
    if (command === "new") {
      await this.createJob(chatID, args)
      return
    }
    if (command === "run") {
      await this.startQueue(chatID)
      return
    }
    if (command === "pause") {
      const engine = this.engines.requireActive()
      engine.pauseQueue()
      await this.send(chatID, "Queue paused. New jobs stay queued until /run.")
      return
    }
    if (command === "rescan") {
      const engine = this.engines.requireActive()
      await engine.rescanProject()
      await this.send(chatID, "Rescan started. The new brief is used by the next job.")
      return
    }
    if (command === "retry") {
      await this.confirmRetry(chatID, args)
      return
    }
    if (command === "cancel") {
      await this.confirmCancel(chatID, args)
      return
    }
    if (command === "delete") {
      await this.confirmDelete(chatID, args)
      return
    }
    if (command === "followup") {
      await this.followUp(chatID, args)
      return
    }
    if (command === "pending") {
      await this.listPending(chatID)
      return
    }
    if (command === "allow" || command === "always" || command === "deny") {
      const decision = command === "allow" ? "once" : command === "always" ? "always" : "reject"
      await this.decidePermission(chatID, args.trim(), decision)
      return
    }
    if (command === "answer") {
      await this.answerByCode(chatID, args)
      return
    }
    if (command === "notify") {
      await this.setNotify(chatID, args)
      return
    }
    if (command === "chat") {
      if (args.trim().toLowerCase() !== "reset") {
        await this.send(chatID, "Usage: /chat reset — start a fresh chat conversation.")
        return
      }
      this.chatSessions.delete(chatID)
      this.persistResume()
      await this.send(
        chatID,
        "Chat reset. The next plain message starts a fresh conversation.",
      )
      return
    }
    await this.send(chatID, "Unknown command. /help has the list.")
  }

  private parseSeqArg(args: string): number | null {
    const token = args.trim().split(/\s+/)[0]?.replace(/^#/, "") ?? ""
    if (!/^\d+$/.test(token)) return null
    const seq = Number(token)
    return Number.isInteger(seq) && seq > 0 ? seq : null
  }

  private findTaskBySeq(seq: number | null): Task | null {
    if (!seq) return null
    return this.store.active?.tasks.find((task) => task.seq === seq) ?? null
  }

  private findTaskLocation(taskID: string | null): { task: Task; path: string } | null {
    if (!taskID) return null
    for (const record of Object.values(this.store.state.projects)) {
      const task = record.tasks.find((item) => item.id === taskID)
      if (task) return { task, path: record.path }
    }
    return null
  }

  private async switchProject(chatID: string, args: string): Promise<void> {
    const index = Number(args.trim())
    const projects = this.store.toPublic().projects
    if (!Number.isInteger(index) || index < 1 || index > projects.length) {
      await this.send(chatID, "Use /projects, then /project &lt;number&gt;.")
      return
    }
    const project = projects[index - 1]
    if (!project) {
      await this.send(chatID, "Project not found.")
      return
    }
    this.store.activateProject(project.path)
    this.engines.engineFor(project.path)
    this.engines.autoStartAll()
    await this.send(
      chatID,
      `Active project: <b>${escapeHtml(projectName(project.path))}</b>\n${escapeHtml(project.path)}`,
    )
  }

  private async createJob(chatID: string, args: string): Promise<void> {
    const { brief, startNow } = parseNewJobArgs(args)
    if (!brief) {
      await this.send(
        chatID,
        "Usage: /new [now|queue] &lt;brief&gt;. The first line becomes the title.",
      )
      return
    }
    const engine = this.engines.requireActive()
    const title = brief.split(/\r?\n/)[0]?.slice(0, 120) ?? ""
    if (startNow) {
      const task = await engine.createTaskNow(title, brief)
      await this.send(
        chatID,
        `Started <b>#${task.seq}</b> · ${escapeHtml(truncate(task.title, 140))}`,
      )
      return
    }
    const task = await engine.createQueuedTask(title, brief)
    const token = task.status === "queued" ? this.addAction({ kind: "start", taskID: task.id }) : null
    await this.send(
      chatID,
      `Queued <b>#${task.seq}</b> · ${escapeHtml(truncate(task.title, 140))}\nStatus: ${task.status}`,
      token
        ? [[{ text: "Start now", callback_data: `st:${token}:now` }]]
        : undefined,
    )
  }

  private async startQueue(chatID: string): Promise<void> {
    const engine = this.engines.requireActive()
    const queued = engine.tasks.filter((task) => task.status === "queued").length
    if (queued === 0) {
      await this.send(chatID, "No queued jobs. Add one with /new.")
      return
    }
    void engine.startQueue().catch((error: unknown) => {
      this.broadcast(`⚠️ Queue stopped: ${escapeHtml(truncate(formatError(error), 500))}`)
    })
    await this.send(chatID, `Queue started · ${queued} job(s) queued.`)
  }

  private async confirmCancel(chatID: string, args: string): Promise<void> {
    const task = this.findTaskBySeq(this.parseSeqArg(args))
    if (!task) {
      await this.send(chatID, "Usage: /cancel &lt;number&gt;. See /jobs.")
      return
    }
    if (isTerminal(task.status)) {
      await this.send(chatID, `#${task.seq} already finished with status ${task.status}.`)
      return
    }
    const token = this.addAction({ kind: "cancel", taskID: task.id })
    await this.send(
      chatID,
      `Cancel <b>#${task.seq}</b> · ${escapeHtml(truncate(task.title, 120))}?`,
      [
        [
          { text: "Yes, cancel", callback_data: `ca:${token}:yes` },
          { text: "Keep running", callback_data: `ca:${token}:no` },
        ],
      ],
    )
  }

  private async confirmRetry(chatID: string, args: string): Promise<void> {
    const task = this.findTaskBySeq(this.parseSeqArg(args))
    if (!task) {
      await this.send(chatID, "Usage: /retry &lt;number&gt;. See /jobs.")
      return
    }
    if (!isTerminal(task.status)) {
      await this.send(chatID, `#${task.seq} is still ${task.status}. Wait for it to finish.`)
      return
    }
    const token = this.addAction({ kind: "retry", taskID: task.id })
    await this.send(
      chatID,
      `Retry <b>#${task.seq}</b> · ${escapeHtml(truncate(task.title, 120))}?\nThis resets the job and discards its worktree.`,
      [
        [
          { text: "Retry now", callback_data: `rt:${token}:now` },
          { text: "Retry in queue", callback_data: `rt:${token}:queue` },
        ],
        [{ text: "Cancel", callback_data: `rt:${token}:no` }],
      ],
    )
  }

  private async confirmDelete(chatID: string, args: string): Promise<void> {
    const task = this.findTaskBySeq(this.parseSeqArg(args))
    if (!task) {
      await this.send(chatID, "Usage: /delete &lt;number&gt;. See /jobs.")
      return
    }
    if (["planning", "running", "reviewing"].includes(task.status)) {
      await this.send(chatID, `#${task.seq} is ${task.status}. Cancel it before deleting.`)
      return
    }
    const token = this.addAction({ kind: "delete", taskID: task.id })
    await this.send(
      chatID,
      `Delete <b>#${task.seq}</b> · ${escapeHtml(truncate(task.title, 120))}?\nThis removes its history, worktree, and branch. It cannot be undone.`,
      [
        [
          { text: "Yes, delete", callback_data: `dl:${token}:yes` },
          { text: "No", callback_data: `dl:${token}:no` },
        ],
      ],
    )
  }

  private async followUp(chatID: string, args: string): Promise<void> {    const match = /^#?(\d+)(?:\s+([\s\S]+))?$/.exec(args.trim())
    const seq = match?.[1] ? Number(match[1]) : null
    let text = match?.[2]?.trim() ?? ""
    if (!seq || !text) {
      await this.send(chatID, "Usage: /followup &lt;number&gt; &lt;message&gt;.")
      return
    }
    const task = this.findTaskBySeq(seq)
    if (!task) {
      await this.send(chatID, "Job not found in the active project. See /jobs.")
      return
    }
    const subtasks = task.subtasks
      .filter((subtask) => subtask.sessionID)
      .sort(
        (a, b) =>
          (b.finishedAt ?? b.startedAt ?? 0) - (a.finishedAt ?? a.startedAt ?? 0),
      )
    if (subtasks.length === 0) {
      await this.send(chatID, "This job has no subagent session to continue.")
      return
    }
    let subtask = subtasks[0]
    const targeted = /^(\S+)\s+([\s\S]+)$/.exec(text)
    if (targeted?.[1] && targeted[2]) {
      const matchSubtask = subtasks.find((item) => item.id === targeted[1])
      if (matchSubtask) {
        subtask = matchSubtask
        text = targeted[2].trim()
      }
    }
    if (!subtask?.sessionID) {
      await this.send(chatID, "This job has no subagent session to continue.")
      return
    }
    const found = this.engines.findTask(task.id)
    if (!found) {
      await this.send(chatID, "Job not found.")
      return
    }
    await found.engine.followUpTask(task.id, subtask.sessionID, text)
    await this.send(
      chatID,
      `Follow-up sent to subagent ${escapeHtml(subtask.id)} on <b>#${task.seq}</b>.`,
    )
  }

  private async listPending(chatID: string): Promise<void> {
    const state = this.store.toPublic()
    if (state.pendingPermissions.length === 0 && state.pendingInquiries.length === 0) {
      await this.send(chatID, "Nothing is waiting for you.")
      return
    }
    const lines = ["<b>Waiting for you</b>"]
    if (state.pendingPermissions.length) {
      lines.push("Approve: /allow &lt;code&gt; · /always &lt;code&gt; · /deny &lt;code&gt;")
    }
    if (state.pendingInquiries.length) {
      lines.push("Answer: /answer &lt;code&gt; key=value …")
    }
    if (lines.length > 1) lines.push("")
    for (const permission of state.pendingPermissions) {
      const code = this.permissionCode(permission)
      const location = this.findTaskLocation(permission.taskID)
      lines.push(
        formatPermissionLine(
          permission,
          location?.task ?? null,
          code,
          location?.path ?? null,
        ),
      )
    }
    for (const inquiry of state.pendingInquiries) {
      const code = this.inquiryCode(inquiry)
      const location = this.findTaskLocation(inquiry.taskID)
      lines.push(
        formatInquiryLine(inquiry, location?.task ?? null, code, location?.path ?? null),
      )
    }
    await this.send(chatID, lines.join("\n"))
  }

  private async decidePermission(
    chatID: string,
    code: string,
    decision: "once" | "always" | "reject",
  ): Promise<void> {
    if (!code) {
      await this.send(chatID, "Include the approval code from /pending or its notification.")
      return
    }
    const ref = this.permissionCodes.get(code)
    if (!ref) {
      await this.send(chatID, "That approval is no longer pending. See /pending.")
      return
    }
    const found = this.engines.findTask(ref.taskID ?? "")
    if (!found) {
      await this.send(chatID, "The job behind that approval is gone.")
      return
    }
    await found.engine.replyPermission(ref.sessionID, ref.requestID, decision)
    addLog(
      found.task,
      "info",
      decision === "reject"
        ? "Permission rejected from Telegram"
        : `Permission allowed ${decision} from Telegram`,
    )
    this.dropPermissionCode(ref)
    await this.send(
      chatID,
      decision === "reject"
        ? "Permission rejected. The agent will adapt or stop."
        : "Permission allowed.",
    )
  }

  private async answerByCode(chatID: string, args: string): Promise<void> {
    const match = /^(\S+)(?:\s+([\s\S]*))?$/.exec(args.trim())
    const code = match?.[1] ?? ""
    const text = match?.[2] ?? ""
    if (!code) {
      await this.send(chatID, "Usage: /answer &lt;code&gt; key=value …")
      return
    }
    const inquiry = this.inquiryByCode.get(code)
    if (!inquiry) {
      await this.send(chatID, "That question is no longer pending. See /pending.")
      return
    }
    await this.answerInquiry(chatID, inquiry, text)
  }

  private async answerInquiry(
    chatID: string,
    inquiry: PendingInquiry,
    text: string,
  ): Promise<void> {
    const answer = parseInquiryAnswer(inquiry, text)
    if (!answer.answer) {
      await this.send(chatID, `⚠️ ${escapeHtml(answer.error)}`)
      return
    }
    const found = this.engines.findTask(inquiry.taskID)
    if (!found) {
      await this.send(chatID, "The job behind that question is gone.")
      return
    }
    await found.engine.replyInquiry(inquiry.sessionID, inquiry.id, answer.answer)
    addLog(found.task, "info", "Question answered from Telegram", inquiry.sessionID)
    this.dropInquiryCode(inquiry.id)
    await this.send(chatID, `Answer sent to ${escapeHtml(inquiry.source)}.`)
  }

  private async setNotify(chatID: string, args: string): Promise<void> {
    const value = args.trim().toLowerCase()
    if (value !== "on" && value !== "off") {
      await this.send(chatID, "Usage: /notify on|off")
      return
    }
    this.store.update((state) => {
      state.settings.telegramNotify = value === "on"
    })
    await this.send(chatID, `Job start/finish notifications ${value === "on" ? "on" : "off"}.`)
  }

  private async handleCallback(query: TelegramCallbackQuery): Promise<void> {
    const chatID = query.message ? String(query.message.chat.id) : String(query.from.id)
    if (!this.isAllowed(chatID)) {
      await this.api?.answerCallbackQuery(query.id, "This chat is not allowed.").catch(() => undefined)
      return
    }
    const parts = (query.data ?? "").split(":")
    const kind = parts[0] ?? ""
    const token = parts[1] ?? ""
    const decision = parts[2] ?? ""
    const action = this.actions.get(token)
    if (!action) {
      await this.api?.answerCallbackQuery(query.id, "This action expired.").catch(() => undefined)
      return
    }
    if (kind === "pr" && action.kind === "permission") {
      await this.completePermission(query, action, token, decision)
      return
    }
    if (kind === "ca" && action.kind === "cancel") {
      await this.completeCancel(query, action, token, decision)
      return
    }
    if (kind === "rt" && action.kind === "retry") {
      await this.completeRetry(query, action, token, decision)
      return
    }
    if (kind === "st" && action.kind === "start") {
      await this.completeStart(query, action, token)
      return
    }
    if (kind === "dl" && action.kind === "delete") {
      await this.completeDelete(query, action, token, decision)
      return
    }
    await this.api?.answerCallbackQuery(query.id, "Unknown action.").catch(() => undefined)
  }

  private async completePermission(
    query: TelegramCallbackQuery,
    action: Action,
    token: string,
    decision: string,
  ): Promise<void> {
    if (decision !== "once" && decision !== "always" && decision !== "reject") {
      await this.api?.answerCallbackQuery(query.id, "Unknown decision.").catch(() => undefined)
      return
    }
    const found = action.taskID ? this.engines.findTask(action.taskID) : null
    if (!found || !action.requestID || !action.sessionID) {
      await this.api?.answerCallbackQuery(query.id, "This approval expired.").catch(() => undefined)
      return
    }
    try {
      await found.engine.replyPermission(action.sessionID, action.requestID, decision)
    } catch (error) {
      await this.api
        ?.answerCallbackQuery(query.id, truncate(formatError(error), 190))
        .catch(() => undefined)
      return
    }
    addLog(
      found.task,
      "info",
      decision === "reject"
        ? "Permission rejected from Telegram"
        : `Permission allowed ${decision} from Telegram`,
    )
    this.dropAction(token)
    this.dropPermissionCode({
      requestID: action.requestID,
      sessionID: action.sessionID,
      taskID: action.taskID ?? null,
    })
    await this.api?.answerCallbackQuery(query.id, "Permission updated.").catch(() => undefined)
    await this.clearKeyboard(query)
    await this.send(
      this.callbackChatID(query),
      decision === "reject" ? "🔐 Permission rejected." : "🔐 Permission allowed.",
    )
  }

  private async completeCancel(
    query: TelegramCallbackQuery,
    action: Action,
    token: string,
    decision: string,
  ): Promise<void> {
    const found = action.taskID ? this.engines.findTask(action.taskID) : null
    if (!found) {
      await this.api?.answerCallbackQuery(query.id, "Job not found.").catch(() => undefined)
      return
    }
    if (isTerminal(found.task.status)) {
      this.dropAction(token)
      await this.api?.answerCallbackQuery(query.id, "Job already finished.").catch(() => undefined)
      await this.clearKeyboard(query)
      await this.send(
        this.callbackChatID(query),
        `#${found.task.seq} already finished with status ${found.task.status}.`,
      )
      return
    }
    if (decision === "yes") {
      found.engine.cancelTask(found.task.id)
      this.dropAction(token)
      await this.api?.answerCallbackQuery(query.id, "Cancellation requested.").catch(() => undefined)
      await this.clearKeyboard(query)
      await this.send(
        this.callbackChatID(query),
        `Cancellation requested for <b>#${found.task.seq}</b>.`,
      )
      return
    }
    this.dropAction(token)
    await this.api?.answerCallbackQuery(query.id, "Kept running.").catch(() => undefined)
    await this.clearKeyboard(query)
    await this.send(this.callbackChatID(query), `#${found.task.seq} kept running.`)
  }

  private async completeRetry(
    query: TelegramCallbackQuery,
    action: Action,
    token: string,
    decision: string,
  ): Promise<void> {
    const found = action.taskID ? this.engines.findTask(action.taskID) : null
    if (!found) {
      await this.api?.answerCallbackQuery(query.id, "Job not found.").catch(() => undefined)
      return
    }
    if (decision !== "now" && decision !== "queue") {
      this.dropAction(token)
      await this.api?.answerCallbackQuery(query.id, "Retry cancelled.").catch(() => undefined)
      await this.clearKeyboard(query)
      await this.send(this.callbackChatID(query), `#${found.task.seq} was not retried.`)
      return
    }
    const startNow = decision === "now"
    try {
      await found.engine.retryTask(found.task.id, startNow)
    } catch (error) {
      await this.api
        ?.answerCallbackQuery(query.id, truncate(formatError(error), 190))
        .catch(() => undefined)
      return
    }
    this.dropAction(token)
    await this.api
      ?.answerCallbackQuery(query.id, startNow ? "Job reset and started." : "Job reset and queued.")
      .catch(() => undefined)
    await this.clearKeyboard(query)
    await this.send(
      this.callbackChatID(query),
      `Job <b>#${found.task.seq}</b> reset and ${startNow ? "started" : "queued"}.`,
    )
  }

  private async completeStart(
    query: TelegramCallbackQuery,
    action: Action,
    token: string,
  ): Promise<void> {
    const found = action.taskID ? this.engines.findTask(action.taskID) : null
    if (!found) {
      await this.api?.answerCallbackQuery(query.id, "Job not found.").catch(() => undefined)
      return
    }
    if (found.task.status !== "queued") {
      this.dropAction(token)
      await this.api?.answerCallbackQuery(query.id, "Job already started.").catch(() => undefined)
      await this.clearKeyboard(query)
      await this.send(
        this.callbackChatID(query),
        `#${found.task.seq} is already ${found.task.status}.`,
      )
      return
    }
    try {
      await found.engine.queueTaskNow(found.task.id)
    } catch (error) {
      await this.api
        ?.answerCallbackQuery(query.id, truncate(formatError(error), 190))
        .catch(() => undefined)
      return
    }
    this.dropAction(token)
    await this.api?.answerCallbackQuery(query.id, "Job started.").catch(() => undefined)
    await this.clearKeyboard(query)
    await this.send(this.callbackChatID(query), `Started <b>#${found.task.seq}</b>.`)
  }

  private async completeDelete(
    query: TelegramCallbackQuery,
    action: Action,
    token: string,
    decision: string,
  ): Promise<void> {
    const found = action.taskID ? this.engines.findTask(action.taskID) : null
    if (!found) {
      await this.api?.answerCallbackQuery(query.id, "Job not found.").catch(() => undefined)
      return
    }
    if (decision !== "yes") {
      this.dropAction(token)
      await this.api?.answerCallbackQuery(query.id, "Delete cancelled.").catch(() => undefined)
      await this.clearKeyboard(query)
      await this.send(this.callbackChatID(query), `#${found.task.seq} was not deleted.`)
      return
    }
    try {
      await found.engine.deleteTask(found.task.id)
    } catch (error) {
      await this.api
        ?.answerCallbackQuery(query.id, truncate(formatError(error), 190))
        .catch(() => undefined)
      return
    }
    this.dropAction(token)
    await this.api?.answerCallbackQuery(query.id, "Job deleted.").catch(() => undefined)
    await this.clearKeyboard(query)
    await this.send(
      this.callbackChatID(query),
      `Job <b>#${found.task.seq}</b> deleted.`,
    )
  }

  private callbackChatID(query: TelegramCallbackQuery): string {    return query.message ? String(query.message.chat.id) : String(query.from.id)
  }

  private async clearKeyboard(query: TelegramCallbackQuery): Promise<void> {
    if (!query.message || !this.api) return
    await this.api
      .editReplyMarkup(String(query.message.chat.id), query.message.message_id)
      .catch(() => undefined)
  }

  private addAction(action: Action): string {
    this.actionCounter += 1
    const token = this.actionCounter.toString(36)
    this.actions.set(token, action)
    if (this.actions.size > 500) {
      const oldest = this.actions.keys().next().value
      if (oldest) this.actions.delete(oldest)
    }
    this.persistResume()
    return token
  }

  private permissionKey(permission: { requestID: string; sessionID: string }): string {
    return `${permission.sessionID}:${permission.requestID}`
  }

  private permissionCode(permission: PendingPermission): string {
    const key = this.permissionKey({ requestID: permission.id, sessionID: permission.sessionID })
    const existing = this.permissionCodeByKey.get(key)
    if (existing) return existing
    this.permissionCounter += 1
    const code = `a${this.permissionCounter}`
    this.permissionCodes.set(code, {
      requestID: permission.id,
      sessionID: permission.sessionID,
      taskID: permission.taskID,
    })
    this.permissionCodeByKey.set(key, code)
    return code
  }

  private dropPermissionCode(ref: PermissionRef): void {
    const key = this.permissionKey(ref)
    const code = this.permissionCodeByKey.get(key)
    if (code) this.permissionCodes.delete(code)
    this.permissionCodeByKey.delete(key)
  }

  private inquiryCode(inquiry: PendingInquiry): string {
    const existing = this.inquiryCodes.get(inquiry.id)
    if (existing) {
      this.inquiryByCode.set(existing, inquiry)
      return existing
    }
    this.inquiryCounter += 1
    const code = `q${this.inquiryCounter}`
    this.inquiryCodes.set(inquiry.id, code)
    this.inquiryByCode.set(code, inquiry)
    return code
  }

  private dropInquiryCode(inquiryID: string): void {
    const code = this.inquiryCodes.get(inquiryID)
    if (code) this.inquiryByCode.delete(code)
    this.inquiryCodes.delete(inquiryID)
    for (const [key, id] of this.inquiryMessages) {
      if (id === inquiryID) this.inquiryMessages.delete(key)
    }
  }

  private inquiryForMessage(chatID: string, messageID: number): PendingInquiry | null {
    const inquiryID = this.inquiryMessages.get(`${chatID}:${messageID}`)
    if (!inquiryID) return null
    for (const inquiry of this.store.state.pendingInquiries) {
      if (inquiry.id === inquiryID) return inquiry
    }
    this.inquiryMessages.delete(`${chatID}:${messageID}`)
    return null
  }

  private onStateChange(): void {
    if (!this.api) return
    const state = this.store.state
    const tasks = new Map<string, { task: Task; path: string }>()
    for (const record of Object.values(state.projects)) {
      for (const task of record.tasks) {
        tasks.set(task.id, { task, path: record.path })
      }
    }

    for (const [id, entry] of tasks) {
      const previous = this.seenTasks.get(id)
      if (previous === undefined) {
        this.seenTasks.set(id, entry.task.status)
        continue
      }
      if (previous === entry.task.status) continue
      this.seenTasks.set(id, entry.task.status)
      if (!this.store.settings.telegramNotify) continue
      const task = entry.task
      if (task.status === "planning" && previous !== "planning") {
        this.broadcast(
          `▶️ <b>Job #${task.seq} started</b> · ${escapeHtml(projectName(entry.path))}\n${escapeHtml(truncate(task.title, 180))}`,
        )
        continue
      }
      if (
        task.status === "running" &&
        isTerminal(previous) &&
        task.followUps.some((followUp) => followUp.status === "running")
      ) {
        this.broadcast(
          `🔁 <b>Follow-up started</b> · #${task.seq} · ${escapeHtml(projectName(entry.path))}\n${escapeHtml(truncate(task.title, 180))}`,
        )
        continue
      }
      if (isTerminal(task.status) && !isTerminal(previous)) {
        const icon =
          task.status === "done" ? "✅" : task.status === "failed" ? "❌" : "⏹"
        const duration = task.startedAt
          ? ` · ${formatDuration((task.finishedAt ?? Date.now()) - task.startedAt)}`
          : ""
        const lines = [
          `${icon} <b>Job #${task.seq} ${task.status}</b> · ${escapeHtml(projectName(entry.path))}${duration}`,
          escapeHtml(truncate(task.title, 180)),
        ]
        if (task.status === "failed" && task.error) {
          lines.push(`Error: ${escapeHtml(truncate(task.error, 600))}`)
        }
        if (task.status === "done" && task.summary) {
          lines.push(escapeHtml(truncate(task.summary, 700)))
        }
        this.broadcast(lines.join("\n"))
      }
    }
    for (const id of this.seenTasks.keys()) {
      if (!tasks.has(id)) this.seenTasks.delete(id)
    }

    const permissionKeys = new Set(
      state.pendingPermissions.map((permission) =>
        this.permissionKey({ requestID: permission.id, sessionID: permission.sessionID }),
      ),
    )
    const canNotify = this.chatIDs().length > 0
    for (const permission of state.pendingPermissions) {
      const key = this.permissionKey({
        requestID: permission.id,
        sessionID: permission.sessionID,
      })
      if (this.seenPermissions.has(key)) continue
      if (!canNotify) continue
      this.seenPermissions.add(key)
      const location = this.findTaskLocation(permission.taskID)
      this.notifyPermission(permission, location?.task ?? null, location?.path ?? null)
    }
    for (const key of this.seenPermissions) {
      if (!permissionKeys.has(key)) this.seenPermissions.delete(key)
    }
    for (const [key, code] of this.permissionCodeByKey) {
      if (!permissionKeys.has(key)) {
        this.permissionCodes.delete(code)
        this.permissionCodeByKey.delete(key)
      }
    }

    const inquiryIDs = new Set(state.pendingInquiries.map((inquiry) => inquiry.id))
    for (const inquiry of state.pendingInquiries) {
      this.inquiryCode(inquiry)
      if (this.seenInquiries.has(inquiry.id)) continue
      if (!canNotify) continue
      this.seenInquiries.add(inquiry.id)
      const location = this.findTaskLocation(inquiry.taskID)
      void this.notifyInquiry(inquiry, location?.task ?? null, location?.path ?? null).catch(
        (error: unknown) => this.noteError(error),
      )
    }
    for (const id of this.seenInquiries) {
      if (!inquiryIDs.has(id)) this.seenInquiries.delete(id)
    }
    for (const id of this.inquiryCodes.keys()) {
      if (!inquiryIDs.has(id)) this.dropInquiryCode(id)
    }
  }

  private notifyPermission(
    permission: PendingPermission,
    task: Task | null,
    projectPath: string | null,
  ): void {
    if (!this.chatIDs().length) return
    const token = this.addAction({
      kind: "permission",
      requestID: permission.id,
      sessionID: permission.sessionID,
      taskID: permission.taskID ?? undefined,
    })
    this.permissionCode(permission)
    const keyboard: InlineKeyboard = [
      [
        { text: "Allow once", callback_data: `pr:${token}:once` },
        { text: "Always", callback_data: `pr:${token}:always` },
        { text: "Reject", callback_data: `pr:${token}:reject` },
      ],
    ]
    this.broadcast(formatPermission(permission, task, projectPath), keyboard)
  }

  private async notifyInquiry(
    inquiry: PendingInquiry,
    task: Task | null,
    projectPath: string | null,
  ): Promise<void> {
    if (!this.chatIDs().length) return
    const code = this.inquiryCode(inquiry)
    const text = formatInquiry(inquiry, task, code, projectPath)
    for (const chatID of this.chatIDs()) {
      const message = await this.send(chatID, text)
      if (message) this.inquiryMessages.set(`${chatID}:${message.message_id}`, inquiry.id)
    }
  }
}
