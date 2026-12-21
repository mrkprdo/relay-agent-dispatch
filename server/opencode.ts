import { OpenCode, type OpenCodeClient } from "@opencode/client"
import { Service } from "@opencode/client/service"
import type {
  AgentListOutput,
  CommandListOutput,
  FormAnswer,
  FormInfo,
  PermissionRequest,
  SessionInfo,
  SessionMessageAssistant,
  SessionMessageInfo,
  SkillListOutput,
} from "@opencode/client"
import type {
  ModelChoice,
  ServerAgent,
  ServerControl,
  ServerModel,
  SessionUsage,
  Settings,
  TokenUsage,
  Transcript,
  TranscriptMessage,
} from "../shared/types"
import { zeroSessionUsage } from "../shared/usage"
import { sessionRelayInstructions } from "./relay-instructions"

const POLL_MS = 1500
const SESSION_TIMEOUT_MS = 24 * 60 * 60 * 1000
const MAX_TRANSCRIPT_MESSAGES = 200
const MAX_FULL_TRANSCRIPT_MESSAGES = 10000

export class CancelledError extends Error {
  constructor() {
    super("Run cancelled")
    this.name = "CancelledError"
  }
}

class ToolCallLimitError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "ToolCallLimitError"
  }
}

export function formatError(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === "string") return error
  if (error && typeof error === "object") {
    const record = error as Record<string, unknown>
    if (typeof record.message === "string" && record.message.trim()) {
      return record.message
    }
    if (typeof record._tag === "string") return record._tag
    try {
      return JSON.stringify(error).slice(0, 600)
    } catch {
      return "Unknown error"
    }
  }
  return String(error)
}

function basicAuth(password: string): string {
  return `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}`
}

function notOpenCodeServerError(url: string, detail?: string): string {
  return (
    `The server at ${url} did not respond like an OpenCode service` +
    (detail ? `: ${detail}` : "") +
    ". Relay's Server URL must be the OpenCode service (leave it empty to auto-discover), " +
    "not an LLM endpoint. To use LM Studio or another OpenAI-compatible server, add it as a " +
    "provider in OpenCode's opencode.json instead."
  )
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null
}

export interface ResolvedConnection {
  url: string
  headers: Record<string, string>
  source: "auto" | "manual"
  version: string | null
}

const AUTO_PERMISSIONS = [
  { action: "*", resource: "*", effect: "allow" as const },
  { action: "subagent", resource: "*", effect: "deny" as const },
]

const MANUAL_PERMISSIONS = [
  { action: "read", resource: "*", effect: "allow" as const },
  { action: "read", resource: "*.env", effect: "ask" as const },
  { action: "read", resource: "*.env.*", effect: "ask" as const },
  { action: "read", resource: "*.env.example", effect: "allow" as const },
  { action: "glob", resource: "*", effect: "allow" as const },
  { action: "grep", resource: "*", effect: "allow" as const },
  { action: "shell", resource: "*", effect: "ask" as const },
  { action: "edit", resource: "*", effect: "ask" as const },
  { action: "webfetch", resource: "*", effect: "ask" as const },
  { action: "websearch", resource: "*", effect: "ask" as const },
  { action: "external_directory", resource: "*", effect: "ask" as const },
  { action: "subagent", resource: "*", effect: "deny" as const },
]

const READONLY_PERMISSIONS = [
  { action: "read", resource: "*", effect: "allow" as const },
  { action: "read", resource: "*.env", effect: "deny" as const },
  { action: "read", resource: "*.env.*", effect: "deny" as const },
  { action: "read", resource: "*.env.example", effect: "allow" as const },
  { action: "glob", resource: "*", effect: "allow" as const },
  { action: "grep", resource: "*", effect: "allow" as const },
  { action: "shell", resource: "*", effect: "deny" as const },
  { action: "edit", resource: "*", effect: "deny" as const },
  { action: "webfetch", resource: "*", effect: "deny" as const },
  { action: "websearch", resource: "*", effect: "deny" as const },
  { action: "external_directory", resource: "*", effect: "deny" as const },
  { action: "subagent", resource: "*", effect: "deny" as const },
  { action: "question", resource: "*", effect: "deny" as const },
]

export interface RunPromptOptions {
  sessionID: string
  text: string
  files?: Array<{ uri: string; name?: string }>
  signal?: AbortSignal
  maxToolCalls?: number
  onPermissions?: (requests: PermissionRequest[]) => void
  onInquiries?: (forms: FormInfo[]) => void
  onUsage?: (usage: SessionUsage) => void
}

export function countToolCallsSince(
  messages: readonly SessionMessageInfo[],
  since: number,
): number {
  let count = 0
  for (const message of messages) {
    if (message.type !== "assistant") continue
    if ((message.time?.created ?? 0) < since) continue
    for (const part of message.content ?? []) {
      if (part?.type === "tool") count += 1
    }
  }
  return count
}

export interface RunResult {
  outcome: "succeeded" | "failed" | "interrupted"
  error: string | null
  text: string
  lastText: string
  cost: number
  tokens: TokenUsage
}

interface CreateSessionOptions {
  title: string
  directory: string
  model: ModelChoice | null
  agent: string
  autoApprove: boolean
  allowQuestions?: boolean
  readOnly?: boolean
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function sessionUsage(session: SessionInfo | null): SessionUsage {
  if (!session) return zeroSessionUsage()
  return {
    cost: session.cost ?? 0,
    tokens: {
      input: session.tokens?.input ?? 0,
      output: session.tokens?.output ?? 0,
      reasoning: session.tokens?.reasoning ?? 0,
      cacheRead: session.tokens?.cache?.read ?? 0,
      cacheWrite: session.tokens?.cache?.write ?? 0,
    },
  }
}

function usageSince(current: SessionUsage, baseline: SessionUsage): SessionUsage {
  return {
    cost: Math.max(0, current.cost - baseline.cost),
    tokens: {
      input: Math.max(0, current.tokens.input - baseline.tokens.input),
      output: Math.max(0, current.tokens.output - baseline.tokens.output),
      reasoning: Math.max(0, current.tokens.reasoning - baseline.tokens.reasoning),
      cacheRead: Math.max(0, current.tokens.cacheRead - baseline.tokens.cacheRead),
      cacheWrite: Math.max(0, current.tokens.cacheWrite - baseline.tokens.cacheWrite),
    },
  }
}

function sameUsage(a: SessionUsage, b: SessionUsage): boolean {
  return (
    a.cost === b.cost &&
    a.tokens.input === b.tokens.input &&
    a.tokens.output === b.tokens.output &&
    a.tokens.reasoning === b.tokens.reasoning &&
    a.tokens.cacheRead === b.tokens.cacheRead &&
    a.tokens.cacheWrite === b.tokens.cacheWrite
  )
}

function contentParts(message: SessionMessageAssistant): SessionMessageAssistant["content"] {
  return Array.isArray(message.content) ? message.content : []
}

function assistantText(message: SessionMessageAssistant): string {
  return contentParts(message)
    .filter((part) => part?.type === "text")
    .map((part) => (part.type === "text" ? part.text : ""))
    .filter(Boolean)
    .join("\n")
}

function toTranscriptMessage(message: SessionMessageInfo): TranscriptMessage | null {
  if (message.type === "user") {
    return {
      id: message.id,
      role: "user",
      at: message.time?.created ?? 0,
      text: message.text,
      reasoning: "",
      tools: [],
    }
  }
  if (message.type === "assistant") {
    const parts = contentParts(message)
    const text = parts
      .filter((part) => part?.type === "text")
      .map((part) => (part.type === "text" ? part.text : ""))
      .filter(Boolean)
      .join("\n")
    const reasoning = parts
      .filter((part) => part?.type === "reasoning")
      .map((part) => (part.type === "reasoning" ? part.text : ""))
      .filter(Boolean)
      .join("\n")
    const tools = parts
      .filter((part) => part?.type === "tool")
      .map((part) => {
        const tool = part.type === "tool" ? part : null
        if (!tool) return null
        const state = tool.state
        let input: string | null = null
        if ("input" in state && state.input) {
          input =
            typeof state.input === "string"
              ? state.input
              : JSON.stringify(state.input).slice(0, 4000)
        }
        return {
          id: tool.id,
          name: tool.name,
          status: state.status,
          input,
          error: "error" in state ? formatError(state.error) : null,
        }
      })
      .filter((tool) => tool !== null)
    return {
      id: message.id,
      role: "assistant",
      at: message.time?.created ?? 0,
      text,
      reasoning,
      tools,
    }
  }
  if (message.type === "system") {
    return {
      id: message.id,
      role: "system",
      at: message.time?.created ?? 0,
      text: "text" in message ? String(message.text) : "System message",
      reasoning: "",
      tools: [],
    }
  }
  return null
}

export class Runtime {
  private clientCache:
    | { key: string; client: OpenCodeClient; resolved: ResolvedConnection }
    | undefined
  private discovered:
    | { at: number; value: Awaited<ReturnType<typeof Service.discover>> }
    | undefined
  private sessionDirectories = new Map<string, string>()
  private injectedSessions = new Set<string>()

  constructor(private readonly settings: () => Settings) {}

  invalidate(): void {
    this.clientCache = undefined
    this.discovered = undefined
  }

  async resolve(force = false): Promise<ResolvedConnection> {
    const settings = this.settings()
    const now = Date.now()
    if (!this.discovered || force || now - this.discovered.at > 4000) {
      let value: Awaited<ReturnType<typeof Service.discover>> = undefined
      try {
        value = await Service.discover()
      } catch {
        value = undefined
      }
      this.discovered = { at: now, value }
    }
    const discovered = this.discovered.value

    if (settings.serverUrl) {
      const password =
        settings.serverPassword ??
        (discovered && discovered.url === settings.serverUrl
          ? discovered.auth?.password
          : undefined)
      return {
        url: settings.serverUrl,
        headers: password ? { authorization: basicAuth(password) } : {},
        source: "manual",
        version: null,
      }
    }

    if (!discovered) {
      throw new Error(
        "No local OpenCode service found. Start OpenCode, or set a server URL in settings.",
      )
    }

    return {
      url: discovered.url,
      headers: Service.headers(discovered) ?? {},
      source: "auto",
      version: null,
    }
  }

  async client(): Promise<OpenCodeClient> {
    const resolved = await this.resolve()
    const key = `${resolved.url}|${resolved.headers.authorization ?? ""}`
    if (this.clientCache?.key === key) return this.clientCache.client
    const client = OpenCode.make({ baseUrl: resolved.url, headers: resolved.headers })
    this.clientCache = { key, client, resolved }
    return client
  }

  async health(): Promise<{
    ok: boolean
    url: string | null
    version: string | null
    source: "auto" | "manual" | null
    error: string | null
  }> {
    try {
      const resolved = await this.resolve(true)
      const client = await this.client()
      const info: unknown = await client.server.info()
      const record = recordOf(info)
      const version =
        record && typeof record.version === "string" && record.version ? record.version : null
      if (!version) {
        const detail =
          record && typeof record.error === "string" && record.error
            ? record.error
            : "no version info"
        return {
          ok: false,
          url: resolved.url,
          version: null,
          source: resolved.source,
          error: notOpenCodeServerError(resolved.url, detail),
        }
      }
      return {
        ok: true,
        url: resolved.url,
        version,
        source: resolved.source,
        error: null,
      }
    } catch (error) {
      let url: string | null = null
      let source: "auto" | "manual" | null = null
      try {
        const settings = this.settings()
        url = settings.serverUrl
        source = settings.serverUrl ? "manual" : null
      } catch {
        url = null
      }
      return { ok: false, url, version: null, source, error: formatError(error) }
    }
  }

  async listModels(directory: string): Promise<ServerModel[]> {
    const client = await this.client()
    const [models, providers] = await Promise.all([
      client.model.list({ location: { directory } }),
      client.provider.list({ location: { directory } }).catch(() => null),
    ])
    if (!Array.isArray(models.data)) {
      throw new Error(
        notOpenCodeServerError(this.clientCache?.resolved.url ?? "the configured server"),
      )
    }
    const providerNames = new Map<string, string>()
    for (const provider of Array.isArray(providers?.data) ? providers.data : []) {
      if (typeof provider?.id === "string") {
        providerNames.set(provider.id, provider.name)
      }
    }
    return models.data
      .filter(
        (model) =>
          typeof model?.id === "string" &&
          model.enabled !== false &&
          (model.type ?? "chat") === "chat",
      )
      .map((model) => {
        const cost = model.cost?.[0]
        const input = cost?.input ?? 0
        const output = cost?.output ?? 0
        return {
          id: model.id,
          name: model.name,
          providerID: model.providerID,
          providerName: providerNames.get(model.providerID) ?? model.providerID,
          context: model.limit?.context ?? 0,
          output: model.limit?.output ?? 0,
          costInput: input,
          costOutput: output,
          free: input === 0 && output === 0,
          status: model.status,
          variants: [
            ...new Set(
              (Array.isArray(model.variants) ? model.variants : [])
                .map((variant) => variant?.id)
                .filter((id): id is string => typeof id === "string"),
            ),
          ],
        }
      })
      .sort((a, b) => {
        if (a.providerID !== b.providerID) return a.providerID.localeCompare(b.providerID)
        return a.name.localeCompare(b.name)
      })
  }

  async listAgents(directory: string): Promise<ServerAgent[]> {
    const client = await this.client()
    const agents: AgentListOutput = await client.agent.list({
      location: { directory },
    })
    if (!Array.isArray(agents.data)) {
      throw new Error(
        notOpenCodeServerError(this.clientCache?.resolved.url ?? "the configured server"),
      )
    }
    return agents.data
      .filter((agent) => typeof agent?.id === "string" && !agent.hidden)
      .map((agent) => ({
        id: agent.id,
        name: agent.name,
        mode: agent.mode,
        description: agent.description ?? "",
        model: agent.model ? `${agent.model.providerID}/${agent.model.id}` : null,
      }))
      .sort((a, b) => a.name.localeCompare(b.name))
  }

  async listSkills(directory: string): Promise<ServerControl[]> {
    const client = await this.client()
    const skills: SkillListOutput = await client.skill.list({
      location: { directory },
    })
    if (!Array.isArray(skills.data)) {
      throw new Error(
        notOpenCodeServerError(this.clientCache?.resolved.url ?? "the configured server"),
      )
    }
    return skills.data
      .filter((skill) => typeof skill?.id === "string")
      .map((skill) => ({
        kind: "skill" as const,
        id: skill.id,
        name: skill.name,
        description: skill.description ?? "",
      }))
      .sort((a, b) => a.name.localeCompare(b.name))
  }

  async listCommands(directory: string): Promise<ServerControl[]> {
    const client = await this.client()
    const commands: CommandListOutput = await client.command.list({
      location: { directory },
    })
    if (!Array.isArray(commands.data)) {
      throw new Error(
        notOpenCodeServerError(this.clientCache?.resolved.url ?? "the configured server"),
      )
    }
    return commands.data
      .filter((command) => typeof command?.name === "string")
      .map((command) => ({
        kind: "command" as const,
        id: command.name,
        name: command.name,
        description: command.description ?? "",
      }))
      .sort((a, b) => a.name.localeCompare(b.name))
  }

  async listControls(directory: string, kind: string): Promise<ServerControl[]> {
    if (kind === "agent") {
      const agents = await this.listAgents(directory)
      return agents.map((agent) => ({
        kind: "agent" as const,
        id: agent.id,
        name: agent.name,
        description: agent.description ?? "",
      }))
    }
    if (kind === "skill") return this.listSkills(directory)
    if (kind === "command") return this.listCommands(directory)
    return []
  }

  async createSession(options: CreateSessionOptions): Promise<SessionInfo> {
    const client = await this.client()
    const permissions = options.readOnly
      ? READONLY_PERMISSIONS
      : [
          ...(options.autoApprove ? AUTO_PERMISSIONS : MANUAL_PERMISSIONS),
          {
            action: "question",
            resource: "*",
            effect: options.allowQuestions ? ("allow" as const) : ("deny" as const),
          },
        ]
    const base = {
      title: options.title,
      location: { directory: options.directory },
      ...(options.model
        ? {
            model: {
              id: options.model.id,
              providerID: options.model.providerID,
              ...(options.model.variant ? { variant: options.model.variant } : {}),
            },
          }
        : {}),
      permissions,
    }
    const agent = options.agent.trim()
    let created: SessionInfo | undefined
    if (agent) {
      try {
        created = await client.session.create({ ...base, agent })
      } catch (error) {
        const message = formatError(error).toLowerCase()
        if (!message.includes("agent")) throw error
      }
    }
    if (!created) {
      created = await client.session.create(base)
    }
    if (!created || typeof created.id !== "string" || !created.id) {
      throw new Error(
        notOpenCodeServerError(
          this.clientCache?.resolved.url ?? "the configured server",
          "session creation returned no session id",
        ),
      )
    }
    this.sessionDirectories.set(created.id, options.directory)
    return created
  }

  private async latestIdleID(client: OpenCodeClient, sessionID: string): Promise<string | null> {
    const messages = await client.message.list({ sessionID, order: "desc", limit: 40 })
    if (!Array.isArray(messages.data)) return null
    return messages.data.find((message) => message.type === "idle")?.id ?? null
  }

  async runPrompt(options: RunPromptOptions): Promise<RunResult> {
    const client = await this.client()
    const beforeIdle = await this.latestIdleID(client, options.sessionID)
    const baseline = sessionUsage(
      await client.session.get({ sessionID: options.sessionID }).catch(() => null),
    )
    let lastLive = zeroSessionUsage()
    const issuedAt = Date.now()
    let promptText = options.text
    const directory = this.sessionDirectories.get(options.sessionID)
    if (directory && !this.injectedSessions.has(options.sessionID)) {
      const fallback = sessionRelayInstructions(directory)
      if (fallback) promptText = `${options.text}\n\n${fallback}`
      this.injectedSessions.add(options.sessionID)
    }
    await client.session.prompt({
      sessionID: options.sessionID,
      text: promptText,
      ...(options.files && options.files.length > 0 ? { files: options.files } : {}),
    })

    let consecutiveErrors = 0
    let pollCount = 0
    for (;;) {
      if (options.signal?.aborted) {
        await this.interrupt(options.sessionID)
        throw new CancelledError()
      }
      if (Date.now() - issuedAt > SESSION_TIMEOUT_MS) {
        await this.interrupt(options.sessionID)
        throw new Error("Session timed out after 60 minutes")
      }

      await sleep(POLL_MS)
      pollCount += 1

      try {
        const permissions = await client.permission.list({ sessionID: options.sessionID })
        if (permissions.length > 0) {
          if (this.settings().autoApprove) {
            for (const request of permissions) {
              await client.permission
                .reply({
                  sessionID: options.sessionID,
                  requestID: request.id,
                  decision: "once",
                })
                .catch(() => undefined)
            }
          } else {
            options.onPermissions?.(permissions)
          }
        }
      } catch {
        consecutiveErrors += 1
      }

      try {
        const forms = await client.session.form.list({ sessionID: options.sessionID })
        options.onInquiries?.(forms)
      } catch {}

      if (options.onUsage && (pollCount === 1 || pollCount % 4 === 0)) {
        const current = await client.session
          .get({ sessionID: options.sessionID })
          .catch(() => null)
        if (current) {
          const live = usageSince(sessionUsage(current), baseline)
          if (!sameUsage(live, lastLive)) {
            lastLive = live
            options.onUsage(live)
          }
        }
      }

      try {
        const messages = await client.message.list({
          sessionID: options.sessionID,
          order: "desc",
          limit: 80,
        })
        if (!Array.isArray(messages.data)) {
          throw new Error(
            notOpenCodeServerError(
              this.clientCache?.resolved.url ?? "the configured server",
              "message list returned no data",
            ),
          )
        }
        consecutiveErrors = 0
        if (options.maxToolCalls && options.maxToolCalls > 0) {
          const toolCalls = countToolCallsSince(messages.data, issuedAt - 1500)
          if (toolCalls > options.maxToolCalls) {
            await this.interrupt(options.sessionID)
            throw new ToolCallLimitError(
              `Run stopped after ${toolCalls} tool calls (limit ${options.maxToolCalls}) to avoid runaway work. Return a short report or make a smaller change.`,
            )
          }
        }
        const idle = messages.data.find(
          (message) => message.type === "idle" && message.id !== beforeIdle,
        )
        if (idle && idle.type === "idle") {
          const session = await client.session.get({ sessionID: options.sessionID }).catch(
            () => null,
          )
          const assistant = messages.data
            .filter(
              (message): message is SessionMessageAssistant =>
                message.type === "assistant" &&
                (message.time.created ?? 0) >= issuedAt - 1500,
            )
            .sort((a, b) => (a.time.created ?? 0) - (b.time.created ?? 0))
          const texts = assistant.map(assistantText).filter(Boolean)
          const usage = session ? usageSince(sessionUsage(session), baseline) : lastLive
          return {
            outcome: idle.outcome,
            error: idle.error ? formatError(idle.error) : null,
            text: texts.join("\n\n"),
            lastText: texts.at(-1) ?? "",
            cost: usage.cost,
            tokens: usage.tokens,
          }
        }
      } catch (error) {
        if (
          error instanceof ToolCallLimitError ||
          (error instanceof Error && error.message.startsWith("The server at "))
        ) {
          throw error
        }
        consecutiveErrors += 1
      }

      if (consecutiveErrors >= 8) {
        throw new Error("Lost contact with the OpenCode server while waiting for the session")
      }
    }
  }

  async replyPermission(
    sessionID: string,
    requestID: string,
    decision: "once" | "always" | "reject",
  ): Promise<void> {
    const client = await this.client()
    await client.permission.reply({ sessionID, requestID, decision })
  }

  async replyInquiry(sessionID: string, formID: string, answer: FormAnswer): Promise<void> {
    const client = await this.client()
    await client.session.form.reply({ sessionID, formID, answer })
  }

  async interrupt(sessionID: string): Promise<void> {
    try {
      const client = await this.client()
      await client.session.interrupt({ sessionID })
    } catch {
      return
    }
  }

  async transcript(sessionID: string, options?: { all?: boolean }): Promise<Transcript> {
    const client = await this.client()
    const raw: SessionMessageInfo[] = []
    const seen = new Set<string>()
    let cursor: string | undefined
    for (;;) {
      const response = cursor
        ? await client.message.list({
            sessionID,
            limit: MAX_TRANSCRIPT_MESSAGES,
            cursor,
          })
        : await client.message.list({
            sessionID,
            order: "asc",
            limit: MAX_TRANSCRIPT_MESSAGES,
          })
      if (!Array.isArray(response.data)) {
        throw new Error(
          notOpenCodeServerError(
            this.clientCache?.resolved.url ?? "the configured server",
            "message list returned no data",
          ),
        )
      }
      let added = 0
      for (const message of response.data) {
        const id = (message as { id?: unknown } | null)?.id
        if (typeof id !== "string" || seen.has(id) || raw.length >= MAX_FULL_TRANSCRIPT_MESSAGES) {
          continue
        }
        seen.add(id)
        raw.push(message)
        added += 1
      }
      if (!options?.all) break
      if (
        added === 0 ||
        raw.length >= MAX_FULL_TRANSCRIPT_MESSAGES ||
        response.data.length < MAX_TRANSCRIPT_MESSAGES
      ) {
        break
      }
      const next = response.cursor?.next
      if (!next || next === cursor) break
      cursor = next
    }
    const messages: TranscriptMessage[] = []
    for (const message of raw) {
      const converted = toTranscriptMessage(message)
      if (converted) messages.push(converted)
    }
    return { sessionID, messages }
  }
}
