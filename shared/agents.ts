import { effectiveEffort } from "./effort"
import type {
  AgentCatalogEntry,
  ModelChoice,
  ResolvedAgentProfile,
  Settings,
  SpecialtyAgentProfile,
  TaskEffort,
} from "./types"

const RESERVED_AGENT_ID = "subagent"
const DEFAULT_SUBAGENT_ENTRY: AgentCatalogEntry = {
  id: "subagent",
  name: "Subagent (default)",
  role: "General-purpose coding subagent: implements, investigates, or tests using the default subagent model/agent.",
  readOnly: false,
}
const MAX_SPECIALTY_AGENTS = 12
const MAX_AGENT_NAME = 60
const MAX_AGENT_ROLE = 500
const MAX_AGENT_AGENT = 80
const MAX_AGENT_EFFORT = 40
const MAX_AGENT_ID = 40

function slugBase(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "-")
    .replace(/^-+/, "")
    .replace(/-+$/, "")
    .slice(0, MAX_AGENT_ID)
    .replace(/-+$/, "")
  return slug || "agent"
}

function textValue(value: unknown): string {
  return typeof value === "string" ? value.trim() : ""
}

function normalizeModelChoice(value: unknown): ModelChoice | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  const providerID = textValue(record.providerID)
  const id = textValue(record.id)
  if (!providerID || !id) return null
  const model: ModelChoice = { providerID, id }
  const variant = textValue(record.variant)
  if (variant) model.variant = variant
  const label = textValue(record.label)
  if (label) model.label = label
  return model
}

export function slugifyAgentID(
  value: unknown,
  taken?: ReadonlySet<string> | readonly string[] | null,
): string {
  const base = slugBase(typeof value === "string" ? value : "")
  const takenSet = new Set<string>([RESERVED_AGENT_ID])
  if (taken) {
    for (const entry of taken) {
      if (typeof entry === "string") takenSet.add(slugBase(entry))
    }
  }
  if (!takenSet.has(base)) return base
  for (let suffix = 2; ; suffix++) {
    const suffixText = `-${suffix}`
    const candidate = `${base.slice(0, Math.max(0, MAX_AGENT_ID - suffixText.length))}${suffixText}`
    if (!takenSet.has(candidate)) return candidate
  }
}

export function normalizeAgentID(value: unknown): string | null {
  if (typeof value !== "string") return null
  if (!value.trim()) return null
  return slugBase(value)
}

export function defaultSpecialtyAgents(): SpecialtyAgentProfile[] {
  return [
    {
      id: "investigator",
      name: "Investigator",
      role: "Read-only investigator: search and read code, trace behaviour, and report concrete findings with file paths; never edits files or runs mutating commands. Use before coding when facts are missing, or in parallel to gather context.",
      model: null,
      effort: null,
      agent: "",
      readOnly: true,
    },
    {
      id: "coder",
      name: "Coder",
      role: "Coder: implements the subtask in the worktree touching only its owned files and runs the relevant checks. Use for code changes once the facts are known.",
      model: null,
      effort: null,
      agent: "",
      readOnly: false,
    },
    {
      id: "qa",
      name: "QA/tester",
      role: "QA/tester (Relay pre-verifier): independently verifies a completed implementation before final verification — runs the relevant checks, adds or updates unit/e2e tests for changed behaviour where applicable, reproduces failures, and reports exact failing cases; edits only test files unless fixing a small in-scope gap its checks expose.",
      model: null,
      effort: null,
      agent: "",
      readOnly: false,
    },
  ]
}

export function normalizeSpecialtyAgents(input: unknown): SpecialtyAgentProfile[] {
  if (!Array.isArray(input)) return defaultSpecialtyAgents()
  const profiles: SpecialtyAgentProfile[] = []
  const taken = new Set<string>()
  for (const entry of input) {
    if (profiles.length >= MAX_SPECIALTY_AGENTS) break
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue
    const record = entry as Record<string, unknown>
    const name = textValue(record.name).slice(0, MAX_AGENT_NAME)
    const idSource = textValue(record.id) || name
    if (!idSource) continue
    const id = slugifyAgentID(idSource, taken)
    taken.add(id)
    const model = normalizeModelChoice(record.model)
    const effort = textValue(record.effort).slice(0, MAX_AGENT_EFFORT)
    profiles.push({
      id,
      name: name || id,
      role: textValue(record.role).slice(0, MAX_AGENT_ROLE),
      model,
      effort: model ? effort || null : null,
      agent: textValue(record.agent).slice(0, MAX_AGENT_AGENT),
      readOnly: record.readOnly === true,
    })
  }
  return profiles
}

export function agentCatalog(settings: Settings): AgentCatalogEntry[] {
  const entries: AgentCatalogEntry[] = [{ ...DEFAULT_SUBAGENT_ENTRY }]
  if (!settings?.useSpecialtySubagents) return entries
  for (const profile of normalizeSpecialtyAgents(settings.specialtyAgents)) {
    entries.push({
      id: profile.id,
      name: profile.name,
      role: profile.role,
      readOnly: profile.readOnly,
    })
  }
  return entries
}

function findSpecialty(
  settings: Settings,
  agentId: string | null | undefined,
): SpecialtyAgentProfile | null {
  if (!settings?.useSpecialtySubagents) return null
  const normalized = normalizeAgentID(agentId)
  if (!normalized || normalized === RESERVED_AGENT_ID) return null
  return normalizeSpecialtyAgents(settings.specialtyAgents).find((p) => p.id === normalized) ?? null
}

function defaultSubagentProfile(
  settings: Settings,
  taskEffort?: TaskEffort | null,
): ResolvedAgentProfile {
  return {
    id: "subagent",
    label: DEFAULT_SUBAGENT_ENTRY.name,
    role: DEFAULT_SUBAGENT_ENTRY.role,
    model: settings.subagentModel ?? null,
    effort: effectiveEffort(taskEffort?.subagent, settings.subagentEffort),
    agent: settings.subagentAgent || "",
    readOnly: false,
  }
}

export function resolvePlannerAgent(
  settings: Settings,
  taskEffort?: TaskEffort | null,
): ResolvedAgentProfile {
  return {
    id: "planner",
    label: "Planner",
    role: "Planner: plans and coordinates the task using the harness model/agent.",
    model: settings.harnessModel ?? null,
    effort: effectiveEffort(taskEffort?.harness, settings.harnessEffort),
    agent: settings.harnessAgent || "plan",
    readOnly: true,
  }
}

export function resolveSubagentAgent(
  settings: Settings,
  agentId?: string | null,
  taskEffort?: TaskEffort | null,
): ResolvedAgentProfile {
  const profile = findSpecialty(settings, agentId)
  if (!profile) return defaultSubagentProfile(settings, taskEffort)
  return {
    id: profile.id,
    label: profile.name,
    role: profile.role,
    model: profile.model ?? settings.subagentModel ?? null,
    effort: profile.model
      ? profile.effort
      : effectiveEffort(taskEffort?.subagent, settings.subagentEffort),
    agent: profile.agent || (profile.readOnly ? settings.harnessAgent || "plan" : settings.subagentAgent || ""),
    readOnly: profile.readOnly,
  }
}

export function resolvePreverifyAgent(
  settings: Settings,
  agentId?: string | null,
  taskEffort?: TaskEffort | null,
): ResolvedAgentProfile {
  const profile = resolveSubagentAgent(settings, agentId, taskEffort)
  return profile.readOnly ? defaultSubagentProfile(settings, taskEffort) : profile
}

export function resolveVerifierAgent(
  settings: Settings,
  taskEffort?: TaskEffort | null,
): ResolvedAgentProfile {
  const model = settings.verifierModel ?? settings.subagentModel ?? null
  const fallbackEffort = settings.verifierModel
    ? settings.verifierEffort ?? null
    : effectiveEffort(taskEffort?.subagent, settings.subagentEffort)
  return {
    id: "verifier",
    label: "Verifier",
    role: "Verifier: independently checks the completed work against the plan and acceptance criteria.",
    model,
    effort: effectiveEffort(taskEffort?.verifier, fallbackEffort),
    agent: settings.verifierAgent || settings.subagentAgent || "",
    readOnly: false,
  }
}

export function specialtyAgentLabel(
  settings: Settings,
  agentId: string | null | undefined,
): string | null {
  const profile = findSpecialty(settings, agentId)
  return profile ? profile.name : null
}

function normalizeCollidePath(value: unknown): string {
  if (typeof value !== "string") return ""
  const parts = value
    .trim()
    .replace(/\\/g, "/")
    .toLowerCase()
    .split("/")
    .filter((part) => part && part !== ".")
  return parts.join("/")
}

function normalizedFiles(files: readonly string[] | undefined): string[] {
  if (!Array.isArray(files)) return []
  return files.map(normalizeCollidePath).filter(Boolean)
}

export function subtaskAgentsCollide(
  a: { files: readonly string[]; readOnly: boolean },
  b: { files: readonly string[]; readOnly: boolean },
): boolean {
  if (a?.readOnly || b?.readOnly) return false
  const aFiles = normalizedFiles(a?.files)
  const bFiles = normalizedFiles(b?.files)
  if (!aFiles.length || !bFiles.length) return true
  for (const left of aFiles) {
    for (const right of bFiles) {
      if (left === right || left.startsWith(`${right}/`) || right.startsWith(`${left}/`)) {
        return true
      }
    }
  }
  return false
}
