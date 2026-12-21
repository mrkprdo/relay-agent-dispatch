import {
  Fragment,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react"
import type {
  AppState,
  ConnectionStatus,
  ModelChoice,
  ServerAgent,
  ServerModel,
  TelegramTestResult,
  UpdateFeedType,
  UpdateSettingsInput,
} from "../../shared/types"
import { api } from "../api"
import { APP_VERSION } from "../lib/appVersion"
import { formatBytes, formatCost, formatRelative, plural } from "../lib/format"
import {
  effortOptions,
  filterGroupedModels,
  modelKey,
  parseModelKey,
  variantsFor,
} from "../lib/models"
import { defaultSpecialtyAgents, slugifyAgentID } from "../../shared/agents"
import { isTelegramToken } from "../../shared/telegram"
import {
  formatDisplayVersion,
  shortHash,
  type UpdateHashPayload,
} from "../../shared/updates"
import { useRelayUpdates } from "../lib/useRelayUpdates"
import {
  browserManualStorage,
  manualShowOnStartup,
  setManualShowOnStartup,
} from "../lib/manual"
import {
  DEFAULT_THEME,
  SOURCE_COLORS,
  isCustomSourceColor,
  normalizeSourceColor,
  sameSourceColor,
  useTheme,
  type ThemeMode,
} from "../theme"
import { ConfirmDialog } from "./ConfirmDialog"
import { DocsButton } from "./DocsButton"
import { FolderPicker } from "./FolderPicker"
import { Icon } from "./Icon"
import { Sheet } from "./Sheet"
import { Switch } from "./Switch"

interface SettingsSheetProps {
  open: boolean
  state: AppState
  onClose: () => void
  onSaved: (state: AppState) => void
  onError: (message: string) => void
}

type UpdateCheckState =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "current"; version: string }
  | { kind: "available"; version: string }
  | { kind: "error"; message: string }

interface SpecialtyFormState {
  id: string
  name: string
  role: string
  model: string
  effort: string
  agent: string
  readOnly: boolean
}

interface FormState {
  updateFeedType: UpdateFeedType
  updateFeedDir: string
  updateFeedUrl: string
  serverUrl: string
  password: string
  projectPath: string
  maxParallel: number
  maxConcurrentJobs: number
  maxSubtasks: number
  harnessModel: string
  subagentModel: string
  harnessEffort: string
  subagentEffort: string
  harnessAgent: string
  subagentAgent: string
  verifierModel: string
  verifierEffort: string
  verifierAgent: string
  useSpecialtySubagents: boolean
  specialtyAgents: SpecialtyFormState[]
  autoApprove: boolean
  autoRun: boolean
  allowQuestions: boolean
  verify: boolean
  stopOnFailure: boolean
  landingPolicy: "review" | "auto"
  maxJobCost: string
  maxJobTokens: string
  maxJobMinutes: string
  maxDailyCost: string
  stallMinutes: string
  telegramToken: string
  telegramChatIDs: string
  telegramNotify: boolean
  telegramRemoveToken: boolean
}

function fromState(state: AppState): FormState {
  const settings = state.settings
  return {
    updateFeedType: settings.updateFeedType,
    updateFeedDir: settings.updateFeedDir,
    updateFeedUrl: settings.updateFeedUrl,
    serverUrl: settings.serverUrl ?? "",
    password: "",
    projectPath: settings.projectPath,
    maxParallel: settings.maxParallel,
    maxConcurrentJobs: settings.maxConcurrentJobs,
    maxSubtasks: settings.maxSubtasks,
    harnessModel: modelKey(settings.harnessModel),
    subagentModel: modelKey(settings.subagentModel),
    harnessEffort: settings.harnessEffort ?? settings.harnessModel?.variant ?? "",
    subagentEffort: settings.subagentEffort ?? settings.subagentModel?.variant ?? "",
    harnessAgent: settings.harnessAgent,
    subagentAgent: settings.subagentAgent,
    verifierModel: modelKey(settings.verifierModel ?? null),
    verifierEffort: settings.verifierEffort ?? settings.verifierModel?.variant ?? "",
    verifierAgent: settings.verifierAgent ?? "",
    useSpecialtySubagents: settings.useSpecialtySubagents ?? false,
    specialtyAgents: (settings.specialtyAgents ?? defaultSpecialtyAgents()).map((profile) => ({
      id: profile.id ?? "",
      name: profile.name ?? "",
      role: profile.role ?? "",
      model: modelKey(profile.model ?? null),
      effort: profile.effort ?? profile.model?.variant ?? "",
      agent: profile.agent ?? "",
      readOnly: profile.readOnly ?? false,
    })),
    autoApprove: settings.autoApprove,
    autoRun: settings.autoRun,
    allowQuestions: settings.allowQuestions,
    verify: settings.verify,
    stopOnFailure: settings.stopOnFailure,
    landingPolicy: settings.landingPolicy ?? "review",
    maxJobCost: settings.maxJobCost == null ? "" : String(settings.maxJobCost),
    maxJobTokens: settings.maxJobTokens == null ? "" : String(settings.maxJobTokens),
    maxJobMinutes: settings.maxJobMinutes == null ? "" : String(settings.maxJobMinutes),
    maxDailyCost: settings.maxDailyCost == null ? "" : String(settings.maxDailyCost),
    stallMinutes: settings.stallMinutes == null ? "" : String(settings.stallMinutes),
    telegramToken: "",
    telegramChatIDs: settings.telegramChatIDs.join(", "),
    telegramNotify: settings.telegramNotify,
    telegramRemoveToken: false,
  }
}

interface SourceColorSwatchesProps {
  source: string
  onChange: (source: string) => void
}

export function SourceColorSwatches({ source, onChange }: SourceColorSwatchesProps) {
  const customSelected = isCustomSourceColor(source)
  const normalizedSource = normalizeSourceColor(source)
  return (
    <div className="swatches" role="group" aria-label="Source color">
      {SOURCE_COLORS.map((color) => (
        <button
          key={color.value}
          className={`swatch${sameSourceColor(source, color.value) ? " is-selected" : ""}`}
          style={{ backgroundColor: color.value }}
          onClick={() => onChange(color.value)}
          aria-label={color.name}
          title={color.name}
          aria-pressed={sameSourceColor(source, color.value)}
        />
      ))}
      <label
        className={`swatch swatch--custom${customSelected ? " is-selected" : ""}`}
        style={customSelected ? { backgroundColor: normalizedSource ?? source } : undefined}
        title="Custom color"
      >
        <input
          className="swatch__input"
          type="color"
          aria-label="Custom color"
          title="Custom color"
          value={normalizedSource ?? DEFAULT_THEME.source}
          onInput={(event) => onChange(event.currentTarget.value)}
          onChange={(event) => onChange(event.target.value)}
        />
      </label>
    </div>
  )
}

export function SettingsSheet({
  open,
  state,
  onClose,
  onSaved,
  onError,
}: SettingsSheetProps) {
  const [form, setForm] = useState<FormState>(() => fromState(state))
  const [models, setModels] = useState<ServerModel[]>([])
  const [agents, setAgents] = useState<ServerAgent[]>([])
  const [catalogLoading, setCatalogLoading] = useState(false)
  const [catalogError, setCatalogError] = useState<string | null>(null)
  const [folderOpen, setFolderOpen] = useState(false)
  const [resetOpen, setResetOpen] = useState(false)
  const [attachmentsCleanupOpen, setAttachmentsCleanupOpen] = useState(false)
  const [attachmentsCleaning, setAttachmentsCleaning] = useState(false)
  const [attachmentCleanupResult, setAttachmentCleanupResult] = useState<{
    filesRemoved: number
    bytesRemoved: number
    dirsRemoved: number
  } | null>(null)
  const [attachmentCleanupError, setAttachmentCleanupError] = useState<string | null>(null)
  const [relayInstructions, setRelayInstructions] = useState<{
    present: boolean
    file: string
  } | null>(null)
  const [relayInstructionsError, setRelayInstructionsError] = useState<string | null>(null)
  const [relayInstructionsBusy, setRelayInstructionsBusy] = useState(false)
  const [relayInstructionsConfirm, setRelayInstructionsConfirm] = useState(false)
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [testResult, setTestResult] = useState<ConnectionStatus | null>(null)
  const [testing, setTesting] = useState(false)
  const [telegramTest, setTelegramTest] = useState<TelegramTestResult | null>(null)
  const [telegramTesting, setTelegramTesting] = useState(false)
  const [updateCheck, setUpdateCheck] = useState<UpdateCheckState>({ kind: "idle" })
  const [hashStatus, setHashStatus] = useState<UpdateHashPayload | null>(null)
  const updatesApi = useRelayUpdates()
  const theme = useTheme()
  const [showManualOnStartup, setShowManualOnStartup] = useState(() =>
    manualShowOnStartup(browserManualStorage()),
  )

  useEffect(() => {
    if (!open) return
    setShowManualOnStartup(manualShowOnStartup(browserManualStorage()))
    setForm(fromState(state))
    setFormError(null)
    setUpdateCheck({ kind: "idle" })
    setHashStatus(null)
    setTestResult(null)
    setTelegramTest(null)
    setFolderOpen(false)
    setAttachmentsCleanupOpen(false)
    setAttachmentCleanupResult(null)
    setAttachmentCleanupError(null)
    setRelayInstructions(null)
    setRelayInstructionsError(null)
    setRelayInstructionsBusy(false)
    setRelayInstructionsConfirm(false)
  }, [open])

  useEffect(() => {
    if (!open || !state.settings.projectPath) {
      setRelayInstructions(null)
      return
    }
    let cancelled = false
    setRelayInstructionsError(null)
    api
      .relayInstructionStatus()
      .then((status) => {
        if (!cancelled) setRelayInstructions(status)
      })
      .catch((caught: unknown) => {
        if (!cancelled) {
          setRelayInstructions(null)
          setRelayInstructionsError(
            caught instanceof Error ? caught.message : "Could not inspect project instructions",
          )
        }
      })
    return () => {
      cancelled = true
    }
  }, [open, state.settings.projectPath])

  useEffect(() => {
    if (!updatesApi) return
    const offAvailable = updatesApi.onUpdateAvailable((info) => {
      setUpdateCheck({ kind: "available", version: info.version })
    })
    const offNotAvailable = updatesApi.onUpdateNotAvailable((info) => {
      setUpdateCheck({ kind: "current", version: info.version })
    })
    const offError = updatesApi.onUpdateError((info) => {
      setUpdateCheck({ kind: "error", message: info.message })
    })
    const offHash = updatesApi.onUpdateHashStatus((info) => {
      setHashStatus(info)
    })
    return () => {
      offAvailable()
      offNotAvailable()
      offError()
      offHash()
    }
  }, [updatesApi])

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setCatalogLoading(true)
    setCatalogError(null)
    Promise.all([api.models(), api.agents()])
      .then(([nextModels, nextAgents]) => {
        if (cancelled) return
        setModels(nextModels)
        setAgents(nextAgents)
      })
      .catch((caught: unknown) => {
        if (cancelled) return
        setCatalogError(caught instanceof Error ? caught.message : "Could not load models")
      })
      .finally(() => {
        if (!cancelled) setCatalogLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [open, state.settings.projectPath])

  const grouped = useMemo(() => {
    const map = new Map<string, ServerModel[]>()
    for (const model of models) {
      const list = map.get(model.providerName) ?? []
      list.push(model)
      map.set(model.providerName, list)
    }
    return [...map.entries()]
  }, [models])

  function checkForUpdates(): void {
    const feedDirty =
      form.updateFeedType !== state.settings.updateFeedType ||
      form.updateFeedDir.trim() !== state.settings.updateFeedDir.trim() ||
      form.updateFeedUrl.trim().replace(/\/+$/, "") !==
        state.settings.updateFeedUrl.trim().replace(/\/+$/, "")
    if (feedDirty) {
      setUpdateCheck({
        kind: "error",
        message: "Save your feed settings first, then check again.",
      })
      return
    }
    if (!updatesApi) {
      setUpdateCheck({
        kind: "error",
        message: "Update checks are only available in the Electron app.",
      })
      return
    }
    setUpdateCheck({ kind: "checking" })
    updatesApi.checkNow()
  }

  function patch(next: Partial<FormState>) {
    setForm((current) => ({ ...current, ...next }))
  }

  function patchSpecialty(index: number, next: Partial<SpecialtyFormState>) {
    setForm((current) => ({
      ...current,
      specialtyAgents: current.specialtyAgents.map((profile, i) =>
        i === index ? { ...profile, ...next } : profile,
      ),
    }))
  }

  function addSpecialtyAgent() {
    patch({
      specialtyAgents: [
        ...form.specialtyAgents,
        {
          id: slugifyAgentID(
            "specialty",
            form.specialtyAgents.map((profile) => profile.id),
          ),
          name: "",
          role: "",
          model: "",
          effort: "",
          agent: "",
          readOnly: false,
        },
      ],
    })
  }

  async function testConnection() {
    setTesting(true)
    setTestResult(null)
    try {
      const result = await api.testConnection(
        form.serverUrl.trim() || null,
        form.password.trim() ? form.password.trim() : undefined,
      )
      setTestResult({ ...result, checkedAt: Date.now() })
    } catch (caught) {
      setTestResult({
        ok: false,
        url: form.serverUrl || null,
        version: null,
        source: form.serverUrl ? "manual" : null,
        error: caught instanceof Error ? caught.message : "Connection failed",
        checkedAt: Date.now(),
      })
    } finally {
      setTesting(false)
    }
  }

  async function save() {
    if (saving) return
    if (!form.projectPath.trim()) {
      setFormError("Choose a project folder before saving.")
      return
    }
    let chatIDs: string[]
    try {
      chatIDs = parseChatIDs(form.telegramChatIDs)
    } catch (caught) {
      setFormError(caught instanceof Error ? caught.message : "Invalid Telegram chat IDs")
      return
    }
    if (
      !form.telegramRemoveToken &&
      form.telegramToken.trim() &&
      !isTelegramToken(form.telegramToken)
    ) {
      setFormError("Bot token format looks invalid. Copy the token from @BotFather.")
      return
    }
    if (
      form.updateFeedType === "remote" &&
      form.updateFeedUrl.trim() &&
      !/^https?:\/\//i.test(form.updateFeedUrl.trim())
    ) {
      setFormError("Update feed URL must start with http:// or https://.")
      return
    }
    const limitFields: Array<[string, string, string]> = [
      [form.maxJobCost, "Max job cost", "maxJobCost"],
      [form.maxJobTokens, "Max job tokens", "maxJobTokens"],
      [form.maxJobMinutes, "Max job minutes", "maxJobMinutes"],
      [form.maxDailyCost, "Max daily cost", "maxDailyCost"],
      [form.stallMinutes, "Stall minutes", "stallMinutes"],
    ]
    const limits: Record<string, number | null> = {}
    for (const [raw, label, key] of limitFields) {
      if (!raw.trim()) {
        limits[key] = null
        continue
      }
      const value = Number(raw)
      if (!Number.isFinite(value) || value <= 0) {
        setFormError(`${label} must be a positive number, or blank for no limit.`)
        return
      }
      limits[key] = key === "maxJobTokens" ? Math.round(value) : value
    }
    if (form.useSpecialtySubagents) {
      const seenIDs = new Set<string>()
      for (const profile of form.specialtyAgents) {
        if (!profile.name.trim() || !profile.role.trim()) {
          setFormError(
            "Every specialty agent needs a name and a role. Fill both fields or remove the agent.",
          )
          return
        }
        if (seenIDs.has(profile.id)) {
          setFormError(`Specialty agent id "${profile.id}" is used more than once.`)
          return
        }
        seenIDs.add(profile.id)
      }
    }
    setSaving(true)
    setFormError(null)
    const url = form.serverUrl.trim()
    const payload: UpdateSettingsInput = {
      projectPath: form.projectPath.trim(),
      maxParallel: form.maxParallel,
      maxConcurrentJobs: form.maxConcurrentJobs,
      maxSubtasks: form.maxSubtasks,
      harnessModel: parseModelKey(form.harnessModel),
      subagentModel: parseModelKey(form.subagentModel),
      harnessEffort: form.harnessModel ? form.harnessEffort || null : null,
      subagentEffort: form.subagentModel ? form.subagentEffort || null : null,
      harnessAgent: form.harnessAgent.trim(),
      subagentAgent: form.subagentAgent.trim(),
      verifierModel: parseModelKey(form.verifierModel),
      verifierEffort: form.verifierModel ? form.verifierEffort || null : null,
      verifierAgent: form.verifierAgent.trim(),
      useSpecialtySubagents: form.useSpecialtySubagents,
      specialtyAgents: form.specialtyAgents.map((profile) => ({
        id: profile.id,
        name: profile.name.trim(),
        role: profile.role.trim(),
        model: parseModelKey(profile.model),
        effort: profile.model ? profile.effort || null : null,
        agent: profile.agent.trim(),
        readOnly: profile.readOnly,
      })),
      autoApprove: form.autoApprove,
      autoRun: form.autoRun,
      allowQuestions: form.allowQuestions,
      verify: form.verify,
      stopOnFailure: form.stopOnFailure,
      landingPolicy: form.landingPolicy,
      maxJobCost: limits.maxJobCost as number | null,
      maxJobTokens: limits.maxJobTokens as number | null,
      maxJobMinutes: limits.maxJobMinutes as number | null,
      maxDailyCost: limits.maxDailyCost as number | null,
      stallMinutes: limits.stallMinutes as number | null,
      telegramChatIDs: chatIDs,
      telegramNotify: form.telegramNotify,
      updateFeedType: form.updateFeedType,
      updateFeedDir: form.updateFeedDir.trim(),
      updateFeedUrl: form.updateFeedUrl.trim().replace(/\/+$/, ""),
    }
    if (form.telegramToken.trim()) {
      payload.telegramToken = form.telegramToken.trim()
    } else if (form.telegramRemoveToken) {
      payload.telegramToken = null
    }
    if (!url) {
      payload.serverUrl = null
      payload.serverPassword = null
    } else {
      payload.serverUrl = url
      if (form.password.trim()) payload.serverPassword = form.password.trim()
    }
    try {
      const next = await api.updateSettings(payload)
      onSaved(next)
      onClose()
    } catch (caught) {
      setFormError(caught instanceof Error ? caught.message : "Could not save settings")
    } finally {
      setSaving(false)
    }
  }

  async function testTelegram(send: boolean) {
    if (telegramTesting) return
    let chatIDs: string[]
    try {
      chatIDs = parseChatIDs(form.telegramChatIDs)
    } catch (caught) {
      setTelegramTest({
        ok: false,
        botUsername: null,
        sent: 0,
        error: caught instanceof Error ? caught.message : "Invalid Telegram chat IDs",
      })
      return
    }
    setTelegramTesting(true)
    setTelegramTest(null)
    try {
      if (form.telegramRemoveToken && !form.telegramToken.trim()) {
        setTelegramTest({
          ok: false,
          botUsername: null,
          sent: 0,
          error: "The stored token is marked for removal. Enter a new token to test it.",
        })
        return
      }
      if (!form.telegramToken.trim() && !state.settings.hasTelegramToken) {
        setTelegramTest({
          ok: false,
          botUsername: null,
          sent: 0,
          error: "Enter a bot token from @BotFather first.",
        })
        return
      }
      if (form.telegramToken.trim() && !isTelegramToken(form.telegramToken)) {
        setTelegramTest({
          ok: false,
          botUsername: null,
          sent: 0,
          error: "Bot token format looks invalid. Copy the token from @BotFather.",
        })
        return
      }
      const result = await api.testTelegram({
        token: form.telegramToken.trim() || undefined,
        chatIDs,
        send,
      })
      setTelegramTest(result)
    } catch (caught) {
      setTelegramTest({
        ok: false,
        botUsername: null,
        sent: 0,
        error: caught instanceof Error ? caught.message : "Could not reach Telegram",
      })
    } finally {
      setTelegramTesting(false)
    }
  }

  async function applyRelayInstructions() {
    if (relayInstructionsBusy) return
    setRelayInstructionsConfirm(false)
    setRelayInstructionsBusy(true)
    setRelayInstructionsError(null)
    try {
      const result = await api.acceptRelayInstructions()
      setRelayInstructions({ present: true, file: result.file })
      onError(
        result.committed || !result.created
          ? `Relay instructions saved to ${result.file}${result.committed ? " and committed" : ""}.`
          : `Relay instructions saved to ${result.file}; the commit did not finish${
              result.commitError ? `: ${result.commitError}` : ""
            }.`,
      )
    } catch (caught) {
      setRelayInstructionsError(
        caught instanceof Error ? caught.message : "Could not save Relay instructions",
      )
    } finally {
      setRelayInstructionsBusy(false)
    }
  }

  function reset() {
    setResetOpen(true)
  }

  async function confirmReset() {
    setResetOpen(false)
    try {
      const next = await api.resetSettings()
      onSaved(next)
      onClose()
    } catch (caught) {
      onError(caught instanceof Error ? caught.message : "Could not reset settings")
    }
  }

  async function confirmCleanupAttachments() {
    if (attachmentsCleaning) return
    setAttachmentsCleanupOpen(false)
    setAttachmentsCleaning(true)
    setAttachmentCleanupError(null)
    try {
      const result = await api.cleanupAttachments()
      setAttachmentCleanupResult(result)
    } catch (caught) {
      setAttachmentCleanupResult(null)
      setAttachmentCleanupError(
        caught instanceof Error ? caught.message : "Could not clear unused attachment files",
      )
    } finally {
      setAttachmentsCleaning(false)
    }
  }

  const selectedHarness = parseModelKey(form.harnessModel)
  const selectedSubagent = parseModelKey(form.subagentModel)
  const selectedVerifier = parseModelKey(form.verifierModel)
  const harnessVariants = variantsFor(models, selectedHarness)
  const subagentVariants = variantsFor(models, selectedSubagent)
  const verifierVariants = variantsFor(models, selectedVerifier)
  const harnessEffortDisabled =
    !selectedHarness || (harnessVariants.length === 0 && !form.harnessEffort)
  const subagentEffortDisabled =
    !selectedSubagent || (subagentVariants.length === 0 && !form.subagentEffort)
  const verifierEffortDisabled =
    !selectedVerifier || (verifierVariants.length === 0 && !form.verifierEffort)

  function effortHint(
    selected: ModelChoice | null,
    variants: string[],
    effort: string,
    chooseText: string,
    activeText: string,
  ): string {
    if (!selected) return chooseText
    if (catalogLoading) return "Loading effort levels…"
    if (variants.length === 0) {
      return effort
        ? "This model did not report effort levels. The saved value may fail."
        : "This model does not expose effort levels."
    }
    return activeText
  }
  const projectScanned =
    state.project && state.project.path === form.projectPath && state.project.brief
      ? state.project
      : null
  const staleProjects = state.projects.filter((project) => project.exists === false)
  const formProjectKnown = state.projects.some(
    (project) => project.path === form.projectPath.trim(),
  )
  const formProjectStale = staleProjects.some(
    (project) => project.path === form.projectPath.trim(),
  )

  return (
    <>
      <Sheet
        open={open}
        onClose={onClose}
        title="Settings"
        meta="Agent runtime and queue behavior"
        size="lg"
        disableEscape={
          folderOpen || resetOpen || attachmentsCleanupOpen || relayInstructionsConfirm
        }
        footer={
          <div className="sheet__actions sheet__actions--spread">
            <button className="text-button text-button--danger" onClick={reset} type="button">
              Reset defaults
            </button>
            <div className="sheet__actions">
              <button className="button button--ghost" onClick={onClose} type="button">
                Cancel
              </button>
              <button className="button button--primary" onClick={() => void save()} disabled={saving}>
                <Icon name={saving ? "loader" : "check"} size={14} className={saving ? "spin" : ""} />
                Save settings
              </button>
            </div>
          </div>
        }
      >
        <div className="settings">
          <section className="settings__section">
            <header className="section-head">
              <div className="sheet__actions">
                <h3>OpenCode service</h3>
                <DocsButton docs="what-why-how" className="mini-button" />
              </div>
              <StatusPill result={testResult} connection={state.connection} />
            </header>
            <p className="section-note">
              Relay talks to the local OpenCode V2 HTTP API. Leave the URL empty to discover the
              running service automatically. This is the OpenCode service URL, not an LLM
              endpoint: LM Studio, Ollama, and other OpenAI-compatible servers belong in
              OpenCode&apos;s own provider config (`opencode.json`), after which their models
              appear in the model pickers below.
            </p>
            <div className="grid grid--2">
              <label className="field">
                <span className="field__label">Server URL</span>
                <input
                  className="input"
                  value={form.serverUrl}
                  onChange={(event) => patch({ serverUrl: event.target.value })}
                  placeholder={
                    state.connection.url
                      ? `Auto → ${state.connection.url}`
                      : "Auto-discover local service"
                  }
                  spellCheck={false}
                />
              </label>
              <label className="field">
                <span className="field__label">Password</span>
                <input
                  className="input"
                  type="password"
                  value={form.password}
                  onChange={(event) => patch({ password: event.target.value })}
                  placeholder={state.settings.hasPassword ? "Stored — leave blank to keep" : "Optional"}
                  autoComplete="off"
                />
              </label>
            </div>
            <div className="settings__row">
              <button className="button button--ghost button--small" onClick={() => void testConnection()} disabled={testing}>
                <Icon name={testing ? "loader" : "link"} size={13} className={testing ? "spin" : ""} />
                Test connection
              </button>
              <button
                className="text-button"
                type="button"
                onClick={() => {
                  patch({ serverUrl: "", password: "" })
                  setTestResult(null)
                }}
              >
                Use discovered local service
              </button>
              {state.connection.url ? (
                <span className="mono-note">{state.connection.url}</span>
              ) : null}
            </div>
            {testResult?.error ? (
              <div className="inline-error" role="alert">
                <Icon name="alert" size={15} />
                {testResult.error}
              </div>
            ) : null}
            {testResult?.ok ? (
              <div className="inline-ok">
                <Icon name="check" size={15} />
                Connected{testResult.version ? ` to OpenCode ${testResult.version}` : ""}
              </div>
            ) : null}
          </section>

          <section className="settings__section">
            <header className="section-head">
              <div>
                <h3>Telegram remote control</h3>
              </div>
              <TelegramPill telegram={state.telegram} />
            </header>
            <p className="section-note">
              Relay polls Telegram directly, so no webhook, public URL, or tunnel is needed. Only the
              chat IDs listed here can control the queue.
            </p>
            <div className="grid grid--2">
              <label className="field">
                <span className="field__label">Bot token</span>
                <input
                  className="input"
                  type="password"
                  value={form.telegramToken}
                  onChange={(event) =>
                    patch(
                      event.target.value
                        ? { telegramToken: event.target.value, telegramRemoveToken: false }
                        : { telegramToken: event.target.value },
                    )
                  }
                  placeholder={
                    state.settings.hasTelegramToken
                      ? "Stored — leave blank to keep"
                      : "From @BotFather"
                  }
                  autoComplete="off"
                  spellCheck={false}
                />
                <span className="field__hint">
                  {form.telegramRemoveToken
                    ? "The stored token will be removed when you save."
                    : state.settings.hasTelegramToken
                      ? "A token is stored — leave blank to keep it. Test uses the stored token."
                      : "Create a bot with @BotFather and paste its token."}
                </span>
              </label>
              <label className="field">
                <span className="field__label">Allowed chat IDs</span>
                <input
                  className="input"
                  value={form.telegramChatIDs}
                  onChange={(event) => patch({ telegramChatIDs: event.target.value })}
                  placeholder="123456789, -1001234567890"
                  spellCheck={false}
                />
                <span className="field__hint">
                  Comma separated. Message the bot and send /id to learn a chat ID.
                </span>
              </label>
            </div>
            <div className="settings__row">
              <button
                className="button button--ghost button--small"
                onClick={() => void testTelegram(false)}
                disabled={telegramTesting}
              >
                <Icon
                  name={telegramTesting ? "loader" : "link"}
                  size={13}
                  className={telegramTesting ? "spin" : ""}
                />
                Test bot
              </button>
              <button
                className="button button--ghost button--small"
                onClick={() => void testTelegram(true)}
                disabled={telegramTesting || !form.telegramChatIDs.trim()}
              >
                <Icon name="message" size={13} />
                Send test message
              </button>
              {state.settings.hasTelegramToken ? (
                <button
                  className="text-button"
                  type="button"
                  onClick={() =>
                    patch({
                      telegramRemoveToken: !form.telegramRemoveToken,
                      telegramToken: "",
                    })
                  }
                >
                  {form.telegramRemoveToken ? "Keep stored token" : "Remove stored token"}
                </button>
              ) : null}
              {state.telegram.botUsername ? (
                <span className="mono-note">@{state.telegram.botUsername}</span>
              ) : null}
            </div>
            {state.telegram.enabled && !state.telegram.running && !state.telegram.lastError ? (
              <div className="mono-note" role="status">
                Reconnecting — polling resumes automatically after a restart or update. No need
                to re-enter the token.
              </div>
            ) : null}
            {form.telegramRemoveToken ? (
              <div className="inline-warn">
                <Icon name="alert" size={15} />
                Saving removes the bot token. Relay stops listening to Telegram until you add one
                again.
              </div>
            ) : null}
            {state.telegram.lastError && !telegramTest ? (
              <div className="inline-error" role="alert">
                <Icon name="alert" size={15} />
                {state.telegram.lastError}
              </div>
            ) : null}
            {telegramTest?.error ? (
              <div className="inline-error" role="alert">
                <Icon name="alert" size={15} />
                {telegramTest.error}
              </div>
            ) : null}
            {telegramTest?.ok ? (
              <div className="inline-ok">
                <Icon name="check" size={15} />
                Bot{telegramTest.botUsername ? ` @${telegramTest.botUsername}` : ""} verified
                {telegramTest.sent > 0
                  ? ` · test message sent to ${telegramTest.sent} chat(s)`
                  : ""}
              </div>
            ) : null}
            <div className="switch-list">
              <Switch
                label="Job notifications"
                description="Send a message when a job starts and finishes. Approval requests and agent questions are always sent."
                checked={form.telegramNotify}
                onChange={(value) => patch({ telegramNotify: value })}
              />
            </div>
          </section>

          <section className="settings__section">
            <header className="section-head">
              <div>
                <h3>App updates</h3>
              </div>
            </header>
            <p className="section-note">
              The installed desktop app checks this feed on startup and every six hours, and prompts
              before downloading. This only affects the Electron app; the web app never self-updates.
            </p>
            <div className="segmented segmented--full" role="group" aria-label="Update feed type">
              <button
                className={`segmented__item${form.updateFeedType === "local" ? " is-selected" : ""}`}
                onClick={() => patch({ updateFeedType: "local" })}
                aria-pressed={form.updateFeedType === "local"}
                type="button"
              >
                {form.updateFeedType === "local" ? <Icon name="check" size={16} /> : null}
                Local folder
              </button>
              <button
                className={`segmented__item${form.updateFeedType === "remote" ? " is-selected" : ""}`}
                onClick={() => patch({ updateFeedType: "remote" })}
                aria-pressed={form.updateFeedType === "remote"}
                type="button"
              >
                {form.updateFeedType === "remote" ? <Icon name="check" size={16} /> : null}
                Online URL
              </button>
            </div>
            {form.updateFeedType === "local" ? (
              <label className="field">
                <span className="field__label">Update folder</span>
                <input
                  className="input"
                  value={form.updateFeedDir}
                  onChange={(event) => patch({ updateFeedDir: event.target.value })}
                  placeholder="Default updates folder"
                  spellCheck={false}
                />
                <span className="field__hint">
                  Folder holding latest.yml, the installer, and its .blockmap — for example a local
                  git repo you keep published artifacts in. Leave empty for the default updates
                  folder.
                </span>
              </label>
            ) : (
              <label className="field">
                <span className="field__label">Update feed URL</span>
                <input
                  className="input"
                  value={form.updateFeedUrl}
                  onChange={(event) => patch({ updateFeedUrl: event.target.value })}
                  placeholder="https://github.com/owner/repo/releases/latest/download"
                  spellCheck={false}
                />
                <span className="field__hint">
                  Base URL serving latest.yml, the installer, and its .blockmap. For GitHub
                  releases, use https://github.com/owner/repo/releases/latest/download.
                </span>
              </label>
            )}
            <div className="update-check">
              <button
                type="button"
                className="button button--outlined"
                onClick={checkForUpdates}
                disabled={updateCheck.kind === "checking"}
              >
                <Icon
                  name="retry"
                  size={14}
                  className={updateCheck.kind === "checking" ? "spin" : ""}
                />
                {updateCheck.kind === "checking" ? "Checking…" : "Check now"}
              </button>
              {updateCheck.kind === "checking" ? (
                <span className="update-check__status" role="status">
                  Checking the update feed…
                </span>
              ) : updateCheck.kind === "current" ? (
                <span
                  className="update-check__status update-check__status--ok"
                  role="status"
                >
                  <Icon name="check-circle" size={14} />
                  You’re up to date{updateCheck.version ? ` (Relay ${formatDisplayVersion(updateCheck.version)})` : ""}.
                </span>
              ) : updateCheck.kind === "available" ? (
                <span
                  className="update-check__status update-check__status--ok"
                  role="status"
                >
                  <Icon name="check-circle" size={14} />
                  Relay {formatDisplayVersion(updateCheck.version)} is available — use the prompt to download it.
                </span>
              ) : updateCheck.kind === "error" ? (
                <span
                  className="update-check__status update-check__status--error"
                  role="alert"
                >
                  <Icon name="alert-circle" size={14} />
                  {updateCheck.message}
                </span>
              ) : null}
            </div>
            {hashStatus && (hashStatus.currentHash || hashStatus.feedHash) ? (
              <div className="update-hash" role="status">
                <span className="update-hash__label">Build hash</span>
                <code
                  className="update-hash__code"
                  title={hashStatus.currentHash ?? undefined}
                >
                  {shortHash(hashStatus.currentHash)}
                </code>
                <Icon name="arrow-right" size={14} className="update-hash__arrow" />
                <code
                  className="update-hash__code"
                  title={hashStatus.feedHash ?? undefined}
                >
                  {shortHash(hashStatus.feedHash)}
                </code>
                {hashStatus.currentHash && hashStatus.feedHash ? (
                  hashStatus.currentHash === hashStatus.feedHash ? (
                    <span className="update-hash__verdict is-same">same</span>
                  ) : (
                    <span className="update-hash__verdict is-different">different</span>
                  )
                ) : null}
              </div>
            ) : null}
          </section>

          <section className="settings__section">
            <header className="section-head">
              <div className="sheet__actions">
                <h3>Project folder</h3>
                <DocsButton docs="projects" className="mini-button" />
              </div>
            </header>
            <div className="path-field">
              <Icon name="folder" size={15} />
              <input
                className="path-field__input"
                value={form.projectPath}
                readOnly
                placeholder="No folder selected"
              />
              <button className="button button--ghost button--small" onClick={() => setFolderOpen(true)}>
                Browse…
              </button>
            </div>
            {formProjectStale ? (
              <div className="inline-warn">
                <Icon name="alert" size={15} />
                This folder is missing — it was moved, renamed, or deleted. Pick the new location
                and save; jobs from the old folder will reappear here.
              </div>
            ) : null}
            {!formProjectStale &&
            form.projectPath.trim() &&
            !formProjectKnown &&
            staleProjects.length > 0 ? (
              <div className="inline-ok">
                <Icon name="check" size={15} />
                If this is a renamed or moved folder, saving reattaches it — jobs from the old
                folder will reappear here.
              </div>
            ) : null}
            <p className="section-note">
              {projectScanned
                ? `Repository brief cached ${formatRelative(projectScanned.scannedAt)}. Rescan from the top bar after big changes.`
                : "The first job scans this repository once and reuses the brief for every job."}
              {" "}Each project keeps its own queue, history, and cached brief. Every job runs in an
              isolated worktree; successful work merges back into the checked-out branch.
            </p>
            <div className="settings__row">
              <div>
                <strong>Relay instructions</strong>
                <p className="section-note">
                  Optional. Add a generated Relay block to this project&apos;s AGENTS.md or
                  CLAUDE.md. When absent, Relay attaches the same instructions to each session
                  prompt instead.
                </p>
              </div>
              <button
                className="button button--tonal button--small"
                type="button"
                disabled={
                  !form.projectPath.trim() ||
                  relayInstructionsBusy ||
                  relayInstructions === null ||
                  relayInstructions.present
                }
                onClick={() => {
                  if (relayInstructions) setRelayInstructionsConfirm(true)
                }}
              >
                <Icon
                  name={relayInstructionsBusy ? "loader" : "book"}
                  size={14}
                  className={relayInstructionsBusy ? "spin" : ""}
                />
                {relayInstructions?.present
                  ? `${relayInstructions.file} ready`
                  : "Add instructions"}
              </button>
            </div>
            {relayInstructionsError ? (
              <div className="inline-error" role="alert">
                <Icon name="alert" size={15} />
                {relayInstructionsError}
              </div>
            ) : null}
          </section>

          <section className="settings__section">
            <header className="section-head">
              <div className="sheet__actions">
                <h3>Models and agents</h3>
                <DocsButton docs="settings" className="mini-button" />
              </div>
              <button
                className="button button--ghost button--small"
                onClick={() => {
                  setCatalogLoading(true)
                  setCatalogError(null)
                  Promise.all([api.models(), api.agents()])
                    .then(([nextModels, nextAgents]) => {
                      setModels(nextModels)
                      setAgents(nextAgents)
                    })
                    .catch((caught: unknown) =>
                      setCatalogError(
                        caught instanceof Error ? caught.message : "Could not load catalog",
                      ),
                    )
                    .finally(() => setCatalogLoading(false))
                }}
                disabled={catalogLoading}
              >
                <Icon name={catalogLoading ? "loader" : "retry"} size={13} className={catalogLoading ? "spin" : ""} />
                Refresh
              </button>
            </header>
            {catalogError ? (
              <div className="inline-error" role="alert">
                <Icon name="alert" size={15} />
                {catalogError}
              </div>
            ) : null}
            <div className="grid grid--2">
              <ModelField
                label="Planner model"
                value={form.harnessModel}
                onChange={(value) => patch({ harnessModel: value, harnessEffort: "" })}
                grouped={grouped}
                models={models}
                selected={selectedHarness}
                hint="Plans the job, read-only recommended."
              />
              <EffortField
                label="Planner effort"
                value={form.harnessEffort}
                onChange={(value) => patch({ harnessEffort: value })}
                variants={harnessVariants}
                disabled={harnessEffortDisabled}
                hint={effortHint(
                  selectedHarness,
                  harnessVariants,
                  form.harnessEffort,
                  "Choose a planner model to use effort levels.",
                  "Reasoning effort for recon and planning.",
                )}
              />
              <ModelField
                label="Subagent model"
                value={form.subagentModel}
                onChange={(value) => patch({ subagentModel: value, subagentEffort: "" })}
                grouped={grouped}
                models={models}
                selected={selectedSubagent}
                hint="Default for all subtasks and quick shots."
              />
              <EffortField
                label="Subagent effort"
                value={form.subagentEffort}
                onChange={(value) => patch({ subagentEffort: value })}
                variants={subagentVariants}
                disabled={subagentEffortDisabled}
                hint={effortHint(
                  selectedSubagent,
                  subagentVariants,
                  form.subagentEffort,
                  "Choose a subagent model to use effort levels.",
                  "Reasoning effort for subtasks and quick shots.",
                )}
              />
              <ModelField
                label="Verifier model"
                value={form.verifierModel}
                onChange={(value) => patch({ verifierModel: value, verifierEffort: "" })}
                grouped={grouped}
                models={models}
                selected={selectedVerifier}
                emptyLabel="Same as subagent model"
                hint="Checks the finished work. Empty uses the subagent model."
              />
              <EffortField
                label="Verifier effort"
                value={form.verifierEffort}
                onChange={(value) => patch({ verifierEffort: value })}
                variants={verifierVariants}
                disabled={verifierEffortDisabled}
                hint={effortHint(
                  selectedVerifier,
                  verifierVariants,
                  form.verifierEffort,
                  "Choose a verifier model, or leave empty to use the subagent effort.",
                  "Reasoning effort for verification.",
                )}
              />
              <label className="field">
                <span className="field__label">Planner agent</span>
                <input
                  className="input"
                  value={form.harnessAgent}
                  onChange={(event) => patch({ harnessAgent: event.target.value })}
                  list="agent-options"
                  placeholder="plan"
                  spellCheck={false}
                />
                <span className="field__hint">Leave as plan for read-only inspection and planning.</span>
              </label>
              <label className="field">
                <span className="field__label">Subagent agent</span>
                <input
                  className="input"
                  value={form.subagentAgent}
                  onChange={(event) => patch({ subagentAgent: event.target.value })}
                  list="agent-options"
                  placeholder="build"
                  spellCheck={false}
                />
                <span className="field__hint">Build has edit and shell access; permissions still apply.</span>
              </label>
              <label className="field">
                <span className="field__label">Verifier agent</span>
                <input
                  className="input"
                  value={form.verifierAgent}
                  onChange={(event) => patch({ verifierAgent: event.target.value })}
                  list="agent-options"
                  placeholder="Same as subagent agent"
                  spellCheck={false}
                />
                <span className="field__hint">Leave empty to use the subagent agent.</span>
              </label>
            </div>
            <datalist id="agent-options">
              {agents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.name} · {agent.mode}
                </option>
              ))}
            </datalist>
            <div className="switch-list switch-list--spaced">
              <Switch
                label="Specialty subagents"
                description="When on, the planner can assign a specialty agent (investigator, coder, QA, or your own) to each subtask. When off, every subtask uses the default subagent above."
                checked={form.useSpecialtySubagents}
                onChange={(value) => patch({ useSpecialtySubagents: value })}
              />
            </div>
            {form.useSpecialtySubagents ? (
              <div className="agent-profiles">
                {form.specialtyAgents.map((profile, index) => {
                  const selectedProfileModel = parseModelKey(profile.model)
                  const profileVariants = variantsFor(models, selectedProfileModel)
                  const profileEffortDisabled =
                    !selectedProfileModel ||
                    (profileVariants.length === 0 && !profile.effort)
                  return (
                    <div className="agent-profile" key={`${profile.id}-${index}`}>
                      <div className="agent-profile__head">
                        <label className="field agent-profile__name">
                          <span className="field__label">Name</span>
                          <input
                            className="input"
                            value={profile.name}
                            onChange={(event) =>
                              patchSpecialty(index, { name: event.target.value })
                            }
                            placeholder="e.g. Investigator"
                            spellCheck={false}
                          />
                        </label>
                        <button
                          type="button"
                          className="agent-profile__remove"
                          onClick={() =>
                            patch({
                              specialtyAgents: form.specialtyAgents.filter(
                                (_, i) => i !== index,
                              ),
                            })
                          }
                          aria-label={`Remove ${profile.name.trim() || "specialty agent"}`}
                          title="Remove specialty agent"
                        >
                          <Icon name="trash" size={15} />
                        </button>
                      </div>
                      <span className="mono-note agent-profile__id">
                        Planner id: {profile.id}
                      </span>
                      <label className="field">
                        <span className="field__label">Role</span>
                        <textarea
                          className="textarea agent-profile__role"
                          rows={3}
                          value={profile.role}
                          onChange={(event) =>
                            patchSpecialty(index, { role: event.target.value })
                          }
                          placeholder="Describe verbosely what this agent is for, when the planner should assign it, and what it must not do…"
                        />
                      </label>
                      <div className="grid grid--2 agent-profile__grid">
                        <ModelField
                          label="Model"
                          value={profile.model}
                          onChange={(value) =>
                            patchSpecialty(index, { model: value, effort: "" })
                          }
                          grouped={grouped}
                          models={models}
                          selected={selectedProfileModel}
                          emptyLabel="Inherit subagent model"
                          hint="Uses the subagent model when empty."
                        />
                        <EffortField
                          label="Effort"
                          value={profile.effort}
                          onChange={(value) =>
                            patchSpecialty(index, { effort: value })
                          }
                          variants={profileVariants}
                          disabled={profileEffortDisabled}
                          hint={
                            !selectedProfileModel
                              ? "Inherits the subagent effort"
                              : effortHint(
                                  selectedProfileModel,
                                  profileVariants,
                                  profile.effort,
                                  "Inherits the subagent effort",
                                  "Reasoning effort for this specialty agent.",
                                )
                          }
                        />
                        <label className="field">
                          <span className="field__label">Agent</span>
                          <input
                            className="input"
                            value={profile.agent}
                            onChange={(event) =>
                              patchSpecialty(index, { agent: event.target.value })
                            }
                            list="agent-options"
                            placeholder={
                              profile.readOnly
                                ? "Inherit planner agent (read-only)"
                                : "Inherit subagent agent"
                            }
                            spellCheck={false}
                          />
                        </label>
                        <Switch
                          label="Read-only (cannot edit files)"
                          checked={profile.readOnly}
                          onChange={(value) =>
                            patchSpecialty(index, { readOnly: value })
                          }
                        />
                      </div>
                    </div>
                  )
                })}
                <div className="agent-profile__add">
                  <button
                    type="button"
                    className="button button--ghost button--small"
                    onClick={addSpecialtyAgent}
                  >
                    <Icon name="plus" size={13} />
                    Add specialty agent
                  </button>
                </div>
              </div>
            ) : null}
            {agents.length === 0 && !catalogError ? (
              <p className="section-note">
                No agents were returned for this project. Relay falls back to the server default if a
                configured agent is missing.
              </p>
            ) : null}
          </section>

          <section className="settings__section">
            <header className="section-head">
              <div>
                <h3>Limits</h3>
              </div>
            </header>
            <div className="grid grid--2">
              <label className="field">
                <span className="field__label">
                  Max parallel subagents <span className="field__value">{form.maxParallel}</span>
                </span>
                <input
                  className="range"
                  type="range"
                  min={1}
                  max={8}
                  value={form.maxParallel}
                  onChange={(event) => patch({ maxParallel: Number(event.target.value) })}
                />
                <span className="field__hint">Sessions that may edit the working tree at once.</span>
              </label>
              <label className="field">
                <span className="field__label">
                  Max concurrent jobs <span className="field__value">{form.maxConcurrentJobs}</span>
                </span>
                <input
                  className="range"
                  type="range"
                  min={1}
                  max={8}
                  value={form.maxConcurrentJobs}
                  onChange={(event) => patch({ maxConcurrentJobs: Number(event.target.value) })}
                />
                <span className="field__hint">
                  Queued jobs start only when nothing else is running and wait for every job to
                  finish; Start now and Run now fill the remaining slots. Separate jobs run in
                  their own git worktrees, and verified work merges back into the checked-out
                  branch when that checkout is clean.
                </span>
              </label>
              <label className="field">
                <span className="field__label">
                  Max subtasks per job <span className="field__value">{form.maxSubtasks}</span>
                </span>
                <input
                  className="range"
                  type="range"
                  min={1}
                  max={12}
                  value={form.maxSubtasks}
                  onChange={(event) => patch({ maxSubtasks: Number(event.target.value) })}
                />
                <span className="field__hint">A hard cap on the harness plan; fewer is usually better.</span>
              </label>
              <label className="field">
                <span className="field__label">Max job cost (USD)</span>
                <input
                  className="input"
                  type="number"
                  min={0}
                  step="0.01"
                  placeholder="No limit"
                  value={form.maxJobCost}
                  onChange={(event) => patch({ maxJobCost: event.target.value })}
                />
                <span className="field__hint">Stop a job when its cost exceeds this limit. Blank disables it.</span>
              </label>
              <label className="field">
                <span className="field__label">Max job tokens</span>
                <input
                  className="input"
                  type="number"
                  min={0}
                  step="1000"
                  placeholder="No limit"
                  value={form.maxJobTokens}
                  onChange={(event) => patch({ maxJobTokens: event.target.value })}
                />
                <span className="field__hint">Stop a job when total tokens exceed this limit.</span>
              </label>
              <label className="field">
                <span className="field__label">Max job minutes</span>
                <input
                  className="input"
                  type="number"
                  min={0}
                  step="1"
                  placeholder="No limit"
                  value={form.maxJobMinutes}
                  onChange={(event) => patch({ maxJobMinutes: event.target.value })}
                />
                <span className="field__hint">Stop a job when wall time exceeds this limit.</span>
              </label>
              <label className="field">
                <span className="field__label">Max daily project cost (USD)</span>
                <input
                  className="input"
                  type="number"
                  min={0}
                  step="0.01"
                  placeholder="No limit"
                  value={form.maxDailyCost}
                  onChange={(event) => patch({ maxDailyCost: event.target.value })}
                />
                <span className="field__hint">Stop new work when today&apos;s project cost is over this limit.</span>
              </label>
              <label className="field">
                <span className="field__label">Stall timeout (minutes)</span>
                <input
                  className="input"
                  type="number"
                  min={0}
                  step="1"
                  placeholder="No timeout"
                  value={form.stallMinutes}
                  onChange={(event) => patch({ stallMinutes: event.target.value })}
                />
                <span className="field__hint">Stop a run with no activity or pending input for this long.</span>
              </label>
            </div>
            <div className="switch-list switch-list--spaced">
              <Switch
                label="Auto-run new jobs"
                description="Start the queue automatically when a job is added and OpenCode is connected. The queue waits for every running job to finish before starting its next one. Start now still dispatches a job immediately; pausing the queue holds queued jobs until you run it again."
                checked={form.autoRun}
                onChange={(value) => patch({ autoRun: value })}
              />
            </div>
          </section>

          <section className="settings__section">
            <header className="section-head">
              <div className="sheet__actions">
                <h3>Autonomy</h3>
                <DocsButton docs="permissions-questions" className="mini-button" />
              </div>
            </header>
            <div className="switch-list">
              <label className="field">
                <span className="field__label">Landing policy</span>
                <select
                  className="select"
                  value={form.landingPolicy}
                  onChange={(event) =>
                    patch({ landingPolicy: event.target.value === "auto" ? "auto" : "review" })
                  }
                >
                  <option value="review">Review before merge</option>
                  <option value="auto">Auto-merge verified jobs</option>
                </select>
                <span className="field__hint">
                  Review mode commits verified work to the job branch and waits for Approve
                  merge or Reject branch in the job workspace.
                </span>
              </label>
              <Switch
                label="Auto-approve permissions"
                description="When on, subagents can read, edit, and run shell commands without asking. When off, edits and shell commands wait for your approval."
                checked={form.autoApprove}
                onChange={(value) => patch({ autoApprove: value })}
              />
              <Switch
                label="Allow agent questions"
                description="Let subagents and the verifier raise a question when a decision only you can make blocks them. The job waits until you answer. The read-only planner never asks."
                checked={form.allowQuestions}
                onChange={(value) => patch({ allowQuestions: value })}
              />
              <Switch
                label="Verify with a fresh session"
                description="After the subtasks finish, a pre-verification subagent runs the relevant checks and adds or updates tests where applicable and must pass; then a new agent checks the working tree and fixes small gaps."
                checked={form.verify}
                onChange={(value) => patch({ verify: value })}
              />
              <Switch
                label="Stop queue on failure"
                description="Pause instead of continuing to the next queued job when a job fails."
                checked={form.stopOnFailure}
                onChange={(value) => patch({ stopOnFailure: value })}
              />
            </div>
            {form.autoApprove ? (
              <div className="inline-warn">
                <Icon name="shield" size={15} />
                Auto-approve is on. Permission prompts are answered automatically for every session.
              </div>
            ) : null}
          </section>

          <section className="settings__section">
            <header className="section-head">
              <div>
                <h3>Appearance</h3>
              </div>
            </header>
            <p className="section-note">
              Material color is generated from one source color. Changes apply immediately and
              stay on this machine; the default follows the system.
            </p>
            <div className="segmented segmented--full" role="group" aria-label="Theme mode">
              {(["system", "light", "dark"] as ThemeMode[]).map((mode) => (
                <button
                  key={mode}
                  className={`segmented__item${theme.mode === mode ? " is-selected" : ""}`}
                  onClick={() => theme.setMode(mode)}
                  aria-pressed={theme.mode === mode}
                >
                  {theme.mode === mode ? <Icon name="check" size={16} /> : null}
                  {mode === "system" ? "System" : mode === "light" ? "Light" : "Dark"}
                </button>
              ))}
            </div>
            <SourceColorSwatches source={theme.source} onChange={theme.setSource} />
            <div className="switch-list switch-list--spaced">
              <Switch
                label="Show manual on startup"
                description="Open the Relay manual automatically when the app starts. Applies immediately on this device — no need to save settings."
                checked={showManualOnStartup}
                onChange={(value) => {
                  setManualShowOnStartup(browserManualStorage(), value)
                  setShowManualOnStartup(value)
                }}
              />
            </div>
          </section>

          <section className="settings__section">
            <header className="section-head">
              <div>
                <h3>Attachment files</h3>
              </div>
            </header>
            <p className="section-note">
              Attachment files live in the app data folder under data/attachments/ (gitignored),
              with a folder per job. Deleting a job or removing an attachment deletes its files.
              This button only removes unreferenced leftover files, such as those from interrupted
              saves, and never touches files used by existing jobs. Very recent leftovers may be
              kept briefly.
            </p>
            <div className="settings__row">
              <button
                className="button button--ghost button--small"
                onClick={() => setAttachmentsCleanupOpen(true)}
                disabled={attachmentsCleaning}
                type="button"
              >
                <Icon
                  name={attachmentsCleaning ? "loader" : "trash"}
                  size={13}
                  className={attachmentsCleaning ? "spin" : ""}
                />
                {attachmentsCleaning ? "Clearing…" : "Clear unused attachment files"}
              </button>
            </div>
            {attachmentCleanupError ? (
              <div className="inline-error" role="alert">
                <Icon name="alert" size={15} />
                {attachmentCleanupError}
              </div>
            ) : null}
            {attachmentCleanupResult ? (
              <div className="inline-ok">
                <Icon name="check" size={15} />
                Cleared {plural(attachmentCleanupResult.filesRemoved, "file")} and freed{" "}
                {formatBytes(attachmentCleanupResult.bytesRemoved)}.
              </div>
            ) : null}
          </section>

          <section className="settings__section">
            <header className="section-head">
              <div>
                <h3>About</h3>
              </div>
              <span className="meta-chip">v{APP_VERSION}</span>
            </header>
            <p className="section-note">
              Created by Mark Prado. Relay is a local dispatch queue for OpenCode agents.
            </p>
            <div className="settings__row">
              <a
                className="button button--ghost button--small"
                href="https://github.com/mrkprdo"
                target="_blank"
                rel="noreferrer"
                aria-label="Mark Prado on GitHub (@mrkprdo)"
              >
                <Icon name="external" size={13} />
                @mrkprdo
              </a>
              <a
                className="button button--ghost button--small"
                href="https://www.linkedin.com/in/markanthonyprado"
                target="_blank"
                rel="noreferrer"
                aria-label="Mark Prado on LinkedIn"
              >
                <Icon name="external" size={13} />
                Mark Prado
              </a>
            </div>
          </section>

          {formError ? (
            <div className="inline-error" role="alert">
              <Icon name="alert" size={15} />
              {formError}
            </div>
          ) : null}
        </div>
      </Sheet>

      <FolderPicker
        open={folderOpen}
        initialPath={form.projectPath || state.settings.projectPath}
        onClose={() => setFolderOpen(false)}
        onSelect={(path) => patch({ projectPath: path })}
      />

      <ConfirmDialog
        open={resetOpen}
        title="Reset settings?"
        message="Every setting will return to its default and the selected project will be cleared. Each project's jobs and history are kept in the project switcher."
        confirmLabel="Reset defaults"
        tone="danger"
        onClose={() => setResetOpen(false)}
        onConfirm={() => void confirmReset()}
      />

      <ConfirmDialog
        open={attachmentsCleanupOpen}
        title="Clear unused attachment files?"
        message="Remove unreferenced leftover files from data/attachments/? Files used by existing jobs are kept, and very recent leftovers may be kept briefly."
        confirmLabel="Clear unused files"
        onClose={() => setAttachmentsCleanupOpen(false)}
        onConfirm={() => void confirmCleanupAttachments()}
      />

      <ConfirmDialog
        open={relayInstructionsConfirm}
        title="Add Relay instructions?"
        message={`Relay will append the generated Relay block to ${
          relayInstructions?.file ?? "AGENTS.md"
        } in ${form.projectPath || state.settings.projectPath} and commit only that file. Existing instructions outside the Relay markers are preserved.`}
        confirmLabel="Append & commit"
        onClose={() => setRelayInstructionsConfirm(false)}
        onConfirm={() => void applyRelayInstructions()}
      />
    </>
  )
}

interface ModelOption {
  key: string
  value: string
  label: string
  group?: string
}

export function modelOptions(
  grouped: [string, ServerModel[]][],
  query: string,
  emptyLabel: string,
  savedLabel: string | null,
  savedValue: string,
): ModelOption[] {
  const options: ModelOption[] = [{ key: "empty", value: "", label: emptyLabel }]
  if (savedLabel !== null) {
    options.push({ key: "saved", value: savedValue, label: savedLabel })
  }
  for (const [provider, list] of filterGroupedModels(grouped, query)) {
    for (const model of list) {
      options.push({
        key: `${model.providerID}|${model.id}`,
        value: `${model.providerID}|${model.id}`,
        label: `${model.name}${model.free ? " · free" : ""}`,
        group: provider,
      })
    }
  }
  return options
}

interface ModelFieldProps {
  label: string
  value: string
  onChange: (value: string) => void
  grouped: [string, ServerModel[]][]
  models: ServerModel[]
  selected: ModelChoice | null
  emptyLabel?: string
  hint?: string
  disabled?: boolean
}

interface PopupPlacement {
  left: number
  width: number
  top?: number
  bottom?: number
  maxHeight: number
}

function measurePopup(trigger: HTMLButtonElement): PopupPlacement {
  const rect = trigger.getBoundingClientRect()
  const gap = 6
  const margin = 8
  const spaceBelow = window.innerHeight - rect.bottom - gap - margin
  const spaceAbove = rect.top - gap - margin
  const above = spaceBelow < 220 && spaceAbove > spaceBelow
  const width = Math.min(rect.width, window.innerWidth - margin * 2)
  return {
    left: Math.max(margin, Math.min(rect.left, window.innerWidth - width - margin)),
    width,
    top: above ? undefined : rect.bottom + gap,
    bottom: above ? window.innerHeight - rect.top + gap : undefined,
    maxHeight: Math.max(160, Math.min(420, above ? spaceAbove : spaceBelow)),
  }
}

function ModelField({
  label,
  value,
  onChange,
  grouped,
  models,
  selected,
  emptyLabel = "Server default",
  hint,
  disabled,
}: ModelFieldProps) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [active, setActive] = useState(0)
  const [placement, setPlacement] = useState<PopupPlacement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const popupRef = useRef<HTMLDivElement | null>(null)
  const searchRef = useRef<HTMLInputElement | null>(null)
  const rawID = useId()
  const listID = `${rawID.replace(/[^A-Za-z0-9_-]/g, "")}-model-listbox`
  const labelID = `${listID}-label`
  const known = models.some(
    (model) => model.providerID === selected?.providerID && model.id === selected?.id,
  )
  const options = modelOptions(
    grouped,
    query,
    emptyLabel,
    selected && !known ? `${selected.providerID} / ${selected.id} (saved)` : null,
    value,
  )
  const activeIndex = Math.min(active, options.length - 1)
  const activeOption = options[activeIndex]
  const selectedModel = selected
    ? models.find(
        (model) => model.providerID === selected.providerID && model.id === selected.id,
      )
    : undefined
  const triggerLabel = selectedModel
    ? selectedModel.name
    : selected
      ? `${selected.providerID} / ${selected.id}`
      : emptyLabel

  useEffect(() => {
    if (!open) return
    const frame = window.requestAnimationFrame(() => searchRef.current?.focus())
    return () => window.cancelAnimationFrame(frame)
  }, [open])

  useEffect(() => {
    if (!open) return
    const update = () => {
      const trigger = triggerRef.current
      if (trigger) setPlacement(measurePopup(trigger))
    }
    window.addEventListener("resize", update)
    document.addEventListener("scroll", update, true)
    return () => {
      window.removeEventListener("resize", update)
      document.removeEventListener("scroll", update, true)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (popupRef.current?.contains(target) || triggerRef.current?.contains(target)) return
      setOpen(false)
      setQuery("")
    }
    document.addEventListener("pointerdown", onPointerDown)
    return () => document.removeEventListener("pointerdown", onPointerDown)
  }, [open])

  useEffect(() => {
    if (!open || !activeOption) return
    document
      .getElementById(`${listID}-option-${activeIndex}`)
      ?.scrollIntoView({ block: "nearest" })
  }, [activeIndex, listID, open])

  function openPicker(): void {
    const trigger = triggerRef.current
    if (disabled || !trigger) return
    setQuery("")
    setActive(Math.max(0, options.findIndex((option) => option.value === value)))
    setPlacement(measurePopup(trigger))
    setOpen(true)
  }

  function closePicker(): void {
    setOpen(false)
    setQuery("")
    triggerRef.current?.focus()
  }

  function choose(option: ModelOption): void {
    onChange(option.value)
    closePicker()
  }

  function handleTriggerKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>): void {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return
    event.preventDefault()
    if (!open) openPicker()
  }

  function handleSearchKeyDown(event: ReactKeyboardEvent<HTMLInputElement>): void {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault()
      if (options.length === 0) return
      const step = event.key === "ArrowDown" ? 1 : -1
      setActive((current) => (current + step + options.length) % options.length)
      return
    }
    if (event.key === "Enter") {
      event.preventDefault()
      if (activeOption) choose(activeOption)
      return
    }
    if (event.key === "Escape") {
      event.preventDefault()
      event.stopPropagation()
      closePicker()
      return
    }
    if (event.key === "Tab") {
      setOpen(false)
      setQuery("")
    }
  }

  return (
    <div className="field">
      <span className="field__label" id={labelID}>
        {label}
      </span>
      <div className="model-picker">
        <button
          ref={triggerRef}
          type="button"
          className="model-picker__trigger"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listID : undefined}
          aria-labelledby={labelID}
          disabled={disabled}
          onClick={() => (open ? closePicker() : openPicker())}
          onKeyDown={handleTriggerKeyDown}
        >
          <span className={`model-picker__value${selected ? "" : " is-empty"}`}>
            {triggerLabel}
          </span>
          <Icon name="chevron-down" size={15} className="model-picker__chevron" />
        </button>
        {open && placement ? (
          <div
            ref={popupRef}
            className="model-picker__popup"
            style={{
              left: placement.left,
              top: placement.top,
              bottom: placement.bottom,
              width: placement.width,
              maxHeight: placement.maxHeight,
            }}
          >
            <div className="model-picker__search">
              <Icon name="search" size={15} />
              <input
                ref={searchRef}
                type="search"
                className="model-picker__search-input"
                placeholder="Search models"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value)
                  setActive(0)
                }}
                onKeyDown={handleSearchKeyDown}
                aria-label={`Search models for ${label}`}
                role="combobox"
                aria-expanded="true"
                aria-controls={listID}
                aria-autocomplete="list"
                aria-activedescendant={
                  activeOption ? `${listID}-option-${activeIndex}` : undefined
                }
              />
            </div>
            <div
              className="model-picker__list"
              role="listbox"
              id={listID}
              aria-labelledby={labelID}
            >
              {options.map((option, index) => {
                const heading =
                  option.group && option.group !== options[index - 1]?.group
                    ? option.group
                    : null
                return (
                  <Fragment key={`${option.key}-${index}`}>
                    {heading ? (
                      <div className="model-picker__group" aria-hidden="true">
                        {heading}
                      </div>
                    ) : null}
                    <div
                      id={`${listID}-option-${index}`}
                      role="option"
                      aria-selected={option.value === value}
                      className={`model-picker__option${
                        index === activeIndex ? " is-active" : ""
                      }${option.value === value ? " is-selected" : ""}`}
                      onMouseEnter={() => setActive(index)}
                      onClick={() => choose(option)}
                    >
                      <span className="model-picker__option-label">{option.label}</span>
                      {option.value === value ? <Icon name="check" size={14} /> : null}
                    </div>
                  </Fragment>
                )
              })}
              {query.trim() && filterGroupedModels(grouped, query).length === 0 ? (
                <div className="model-picker__empty">No models match</div>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
      <span className="field__hint">{describeModel(models, selected) ?? hint}</span>
    </div>
  )
}

interface EffortFieldProps {
  label: string
  value: string
  onChange: (value: string) => void
  variants: string[]
  disabled?: boolean
  hint?: string
  emptyLabel?: string
}

function EffortField({
  label,
  value,
  onChange,
  variants,
  disabled,
  hint,
  emptyLabel = "Model default",
}: EffortFieldProps) {
  return (
    <label className="field">
      <span className="field__label">{label}</span>
      <select
        className="select"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
      >
        <option value="">{emptyLabel}</option>
        {effortOptions(variants, value).map((variant) => (
          <option key={variant} value={variant}>
            {variant}
            {!variants.includes(variant) ? " (saved)" : ""}
          </option>
        ))}
      </select>
      <span className="field__hint">{hint}</span>
    </label>
  )
}

function parseChatIDs(value: string): string[] {
  const ids = [
    ...new Set(
      value
        .split(/[\s,;]+/)
        .map((id) => id.trim())
        .filter(Boolean),
    ),
  ]
  const invalid = ids.find((id) => !/^-?\d+$/.test(id))
  if (invalid) {
    throw new Error(`Telegram chat IDs must be numeric. Check "${invalid}".`)
  }
  return ids
}

function describeModel(models: ServerModel[], choice: ModelChoice | null): string | null {
  if (!choice) return null
  const model = models.find(
    (item) => item.providerID === choice.providerID && item.id === choice.id,
  )
  if (!model) return null
  return `${model.providerName} · ${Math.round(model.context / 1000)}k context · ${formatCost(model.costInput)}/${formatCost(model.costOutput)} per M tokens`
}

function TelegramPill({ telegram }: { telegram: AppState["telegram"] }) {
  if (telegram.lastError) {
    return (
      <span className="pill pill--bad" title={telegram.lastError}>
        <span className="pill__dot" />
        Error
      </span>
    )
  }
  if (telegram.running) {
    return (
      <span className="pill pill--good">
        <span className="pill__dot" />
        Online
      </span>
    )
  }
  if (telegram.enabled) {
    return (
      <span
        className="pill"
        style={{
          background: "var(--md-sys-color-warning-container)",
          color: "var(--md-sys-color-on-warning-container)",
        }}
        title="The bot is reconnecting and resumes polling automatically."
      >
        <span className="pill__dot" />
        Connecting
      </span>
    )
  }
  return (
    <span className="pill pill--idle">
      <span className="pill__dot" />
      Off
    </span>
  )
}

function StatusPill({
  result,
  connection,
}: {
  result: ConnectionStatus | null
  connection: ConnectionStatus
}) {
  const active = result ?? connection
  if (!active.checkedAt) return <span className="pill pill--idle">Not checked</span>
  return (
    <span className={`pill ${active.ok ? "pill--good" : "pill--bad"}`}>
      <span className="pill__dot" />
      {active.ok ? "Online" : "Offline"}
    </span>
  )
}
