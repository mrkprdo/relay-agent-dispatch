import assert from "node:assert/strict"
import test from "node:test"
import {
  agentCatalog,
  defaultSpecialtyAgents,
  normalizeAgentID,
  normalizeSpecialtyAgents,
  resolvePlannerAgent,
  resolvePreverifyAgent,
  resolveSubagentAgent,
  resolveVerifierAgent,
  slugifyAgentID,
  specialtyAgentLabel,
  subtaskAgentsCollide,
} from "./agents"
import type { Settings, SpecialtyAgentProfile } from "./types"

function makeSettings(overrides: Partial<Settings> = {}): Settings {
  return {
    updateFeedType: "local",
    updateFeedDir: "",
    updateFeedUrl: "",
    serverUrl: null,
    serverPassword: null,
    projectPath: "",
    maxParallel: 2,
    maxConcurrentJobs: 1,
    maxSubtasks: 8,
    harnessModel: { providerID: "test", id: "planner-model" },
    subagentModel: { providerID: "test", id: "subagent-model" },
    harnessEffort: "high",
    subagentEffort: "medium",
    harnessAgent: "plan",
    subagentAgent: "build",
    autoApprove: true,
    autoRun: true,
    allowQuestions: false,
    verify: true,
    stopOnFailure: false,
    landingPolicy: "review",
    maxJobCost: 5,
    maxJobTokens: 2_000_000,
    maxJobMinutes: 60,
    maxDailyCost: 20,
    stallMinutes: 10,
    jobTemplates: [],
    telegramToken: null,
    telegramChatIDs: [],
    telegramNotify: true,
    ...overrides,
  }
}

function specialty(overrides: Partial<SpecialtyAgentProfile> = {}): SpecialtyAgentProfile {
  return {
    id: "reviewer",
    name: "Reviewer",
    role: "Reviews code carefully.",
    model: null,
    effort: null,
    agent: "",
    readOnly: true,
    ...overrides,
  }
}

test("default specialty agents are investigator, coder, and qa with null models", () => {
  const agents = defaultSpecialtyAgents()
  assert.deepEqual(
    agents.map((a) => a.id),
    ["investigator", "coder", "qa"],
  )
  assert.equal(agents[0]?.readOnly, true)
  assert.equal(agents[1]?.readOnly, false)
  assert.equal(agents[2]?.readOnly, false)
  for (const agent of agents) {
    assert.equal(agent.model, null)
    assert.equal(agent.effort, null)
    assert.equal(agent.agent, "")
  }
  assert.equal(
    agents[0]?.role,
    "Read-only investigator: search and read code, trace behaviour, and report concrete findings with file paths; never edits files or runs mutating commands. Use before coding when facts are missing, or in parallel to gather context.",
  )
  assert.equal(
    agents[1]?.role,
    "Coder: implements the subtask in the worktree touching only its owned files and runs the relevant checks. Use for code changes once the facts are known.",
  )
  assert.equal(
    agents[2]?.role,
    "QA/tester (Relay pre-verifier): independently verifies a completed implementation before final verification — runs the relevant checks, adds or updates unit/e2e tests for changed behaviour where applicable, reproduces failures, and reports exact failing cases; edits only test files unless fixing a small in-scope gap its checks expose.",
  )
  const mutated = defaultSpecialtyAgents()
  const first = mutated[0]
  assert.ok(first)
  first.name = "Mutated"
  assert.equal(defaultSpecialtyAgents()[0]?.name, "Investigator")
})

test("normalizeSpecialtyAgents handles defaults, empty, and custom profiles", () => {
  assert.deepEqual(normalizeSpecialtyAgents(undefined), defaultSpecialtyAgents())
  assert.deepEqual(normalizeSpecialtyAgents([]), [])

  const custom = specialty({
    id: "reviewer",
    name: "Reviewer",
    role: "Reviews code carefully.",
    model: { providerID: "test", id: "review-model", variant: "high", label: "Review" },
    effort: "low",
    agent: "review-agent",
    readOnly: true,
  })
  assert.deepEqual(normalizeSpecialtyAgents([custom]), [custom])

  const deduped = normalizeSpecialtyAgents([
    specialty({ id: "qa", name: "QA" }),
    specialty({ id: "qa", name: "QA again" }),
    specialty({ id: "QA", name: "QA third" }),
  ])
  assert.deepEqual(
    deduped.map((a) => a.id),
    ["qa", "qa-2", "qa-3"],
  )

  const reserved = normalizeSpecialtyAgents([specialty({ id: "subagent", name: "Default" })])
  assert.equal(reserved[0]?.id, "subagent-2")
})

test("normalizeSpecialtyAgents validates models, caps fields, and limits count", () => {
  const malformed = normalizeSpecialtyAgents([
    specialty({
      id: "bad-model",
      name: "Bad model",
      model: { providerID: 3, id: "x" } as unknown as SpecialtyAgentProfile["model"],
      effort: "high",
    }),
    specialty({
      id: "null-model",
      name: "Null model",
      model: null,
      effort: "high",
    }),
    specialty({
      id: "string-model",
      name: "String model",
      model: "model" as unknown as SpecialtyAgentProfile["model"],
      effort: "high",
    }),
  ])
  assert.equal(malformed[0]?.model, null)
  assert.equal(malformed[0]?.effort, null)
  assert.equal(malformed[1]?.model, null)
  assert.equal(malformed[1]?.effort, null)
  assert.equal(malformed[2]?.model, null)
  assert.equal(malformed[2]?.effort, null)

  const [capped] = normalizeSpecialtyAgents([
    specialty({
      id: "capped",
      name: "n".repeat(80),
      role: "r".repeat(600),
      model: { providerID: "test", id: "m" },
      effort: "e".repeat(60),
      agent: "a".repeat(100),
      readOnly: "true" as unknown as boolean,
    }),
  ])
  assert.ok(capped)
  assert.equal(capped.name.length, 60)
  assert.equal(capped.role.length, 500)
  assert.equal(capped.agent.length, 80)
  assert.equal(capped.effort?.length, 40)
  assert.equal(capped.readOnly, false)

  const many = normalizeSpecialtyAgents(
    Array.from({ length: 15 }, (_, i) => specialty({ id: `agent-${i}`, name: `Agent ${i}` })),
  )
  assert.equal(many.length, 12)
})

test("slugifyAgentID handles reserved word, dedupe, and caps", () => {
  assert.equal(slugifyAgentID("subagent"), "subagent-2")
  assert.equal(slugifyAgentID("Subagent!"), "subagent-2")
  assert.equal(slugifyAgentID("QA Tester"), "qa-tester")
  assert.equal(slugifyAgentID(""), "agent")
  assert.equal(slugifyAgentID("!!!"), "agent")
  assert.equal(slugifyAgentID("qa", ["qa"]), "qa-2")
  assert.equal(slugifyAgentID("qa", new Set(["qa", "qa-2"])), "qa-3")
  assert.equal(slugifyAgentID("  Investigator  "), "investigator")
  assert.equal(slugifyAgentID("a".repeat(50)).length, 40)
  assert.equal(slugifyAgentID("a".repeat(50), ["a".repeat(40)]).length, 40)
})

test("normalizeAgentID returns subagent, a slug, or null", () => {
  assert.equal(normalizeAgentID("subagent"), "subagent")
  assert.equal(normalizeAgentID("SUBAGENT"), "subagent")
  assert.equal(normalizeAgentID("QA"), "qa")
  assert.equal(normalizeAgentID("  QA Tester  "), "qa-tester")
  assert.equal(normalizeAgentID(null), null)
  assert.equal(normalizeAgentID(undefined), null)
  assert.equal(normalizeAgentID(""), null)
  assert.equal(normalizeAgentID("   "), null)
  assert.equal(normalizeAgentID(42), null)
})

test("agentCatalog respects the specialty toggle", () => {
  assert.deepEqual(agentCatalog(makeSettings()), [
    {
      id: "subagent",
      name: "Subagent (default)",
      role: "General-purpose coding subagent: implements, investigates, or tests using the default subagent model/agent.",
      readOnly: false,
    },
  ])
  assert.deepEqual(
    agentCatalog(makeSettings({ useSpecialtySubagents: false, specialtyAgents: [specialty()] })).map(
      (e) => e.id,
    ),
    ["subagent"],
  )
  const on = agentCatalog(
    makeSettings({
      useSpecialtySubagents: true,
      specialtyAgents: [specialty(), specialty({ id: "coder", name: "Coder", readOnly: false })],
    }),
  )
  assert.deepEqual(
    on.map((e) => e.id),
    ["subagent", "reviewer", "coder"],
  )
  assert.deepEqual(on[1], {
    id: "reviewer",
    name: "Reviewer",
    role: "Reviews code carefully.",
    readOnly: true,
  })
})

test("resolvePlannerAgent uses the harness pair with task overrides", () => {
  const settings = makeSettings()
  const resolved = resolvePlannerAgent(settings)
  assert.equal(resolved.id, "planner")
  assert.deepEqual(resolved.model, settings.harnessModel)
  assert.equal(resolved.effort, "high")
  assert.equal(resolved.agent, "plan")
  assert.equal(resolved.readOnly, true)
  assert.equal(resolvePlannerAgent(settings, { harness: "low" }).effort, "low")
  assert.equal(resolvePlannerAgent(settings, { harness: null }).effort, null)
  assert.equal(resolvePlannerAgent(makeSettings({ harnessAgent: "" })).agent, "plan")
})

test("resolveSubagentAgent precedence table", () => {
  const settings = makeSettings()

  const fallback = resolveSubagentAgent(settings, null)
  assert.equal(fallback.id, "subagent")
  assert.deepEqual(fallback.model, settings.subagentModel)
  assert.equal(fallback.effort, "medium")
  assert.equal(fallback.agent, "build")
  assert.equal(fallback.readOnly, false)
  assert.equal(resolveSubagentAgent(settings, "subagent", { subagent: "low" }).effort, "low")
  assert.equal(resolveSubagentAgent(settings, undefined, { subagent: null }).effort, null)
  assert.equal(resolveSubagentAgent(settings, "unknown-agent").id, "subagent")

  const withExplicit = makeSettings({
    useSpecialtySubagents: true,
    specialtyAgents: [
      specialty({
        id: "fast-coder",
        name: "Fast coder",
        model: { providerID: "test", id: "fast-model" },
        effort: null,
        agent: "fast-agent",
        readOnly: false,
      }),
    ],
  })
  const explicit = resolveSubagentAgent(withExplicit, "fast-coder", { subagent: "low" })
  assert.deepEqual(explicit.model, { providerID: "test", id: "fast-model" })
  assert.equal(explicit.effort, null)
  assert.equal(explicit.agent, "fast-agent")
  assert.equal(explicit.label, "Fast coder")

  const withExplicitEffort = makeSettings({
    useSpecialtySubagents: true,
    specialtyAgents: [
      specialty({
        id: "fast-coder",
        name: "Fast coder",
        model: { providerID: "test", id: "fast-model" },
        effort: "high",
        agent: "",
        readOnly: false,
      }),
    ],
  })
  assert.equal(
    resolveSubagentAgent(withExplicitEffort, "fast-coder", { subagent: "low" }).effort,
    "high",
  )

  const inheriting = makeSettings({
    useSpecialtySubagents: true,
    specialtyAgents: [
      specialty({ id: "helper", name: "Helper", model: null, effort: "high", agent: "", readOnly: false }),
    ],
  })
  const inherited = resolveSubagentAgent(inheriting, "helper", { subagent: "low" })
  assert.deepEqual(inherited.model, settings.subagentModel)
  assert.equal(inherited.effort, "low")
  assert.equal(resolveSubagentAgent(inheriting, "helper").effort, "medium")
  assert.equal(resolveSubagentAgent(inheriting, "helper", { subagent: null }).effort, null)
  assert.equal(inherited.agent, "build")

  const readOnlySettings = makeSettings({
    useSpecialtySubagents: true,
    harnessAgent: "explore",
    specialtyAgents: [specialty({ id: "looker", name: "Looker", agent: "", readOnly: true })],
  })
  assert.equal(resolveSubagentAgent(readOnlySettings, "looker").agent, "explore")
  const emptyHarness = makeSettings({
    useSpecialtySubagents: true,
    harnessAgent: "",
    specialtyAgents: [specialty({ id: "looker", name: "Looker", agent: "", readOnly: true })],
  })
  assert.equal(resolveSubagentAgent(emptyHarness, "looker").agent, "plan")

  const disabled = makeSettings({
    useSpecialtySubagents: false,
    specialtyAgents: [specialty({ id: "helper", name: "Helper" })],
  })
  assert.equal(resolveSubagentAgent(disabled, "helper").id, "subagent")
})

test("resolvePreverifyAgent falls back to the default subagent for a read-only qa profile", () => {
  const readOnlyQa = makeSettings({
    useSpecialtySubagents: true,
    specialtyAgents: [
      specialty({
        id: "qa",
        name: "QA/tester",
        model: { providerID: "test", id: "qa-model" },
        effort: "high",
        agent: "qa-agent",
        readOnly: true,
      }),
    ],
  })
  const fallback = resolvePreverifyAgent(readOnlyQa, "qa", { subagent: "low" })
  assert.equal(fallback.id, "subagent")
  assert.deepEqual(fallback.model, readOnlyQa.subagentModel)
  assert.equal(fallback.effort, "low")
  assert.equal(fallback.agent, "build")
  assert.equal(fallback.readOnly, false)

  const writableQa = makeSettings({
    useSpecialtySubagents: true,
    specialtyAgents: [
      specialty({
        id: "qa",
        name: "QA/tester",
        model: { providerID: "test", id: "qa-model" },
        effort: "high",
        agent: "qa-agent",
        readOnly: false,
      }),
    ],
  })
  const resolved = resolvePreverifyAgent(writableQa, "qa")
  assert.equal(resolved.id, "qa")
  assert.deepEqual(resolved.model, { providerID: "test", id: "qa-model" })
  assert.equal(resolved.agent, "qa-agent")
  assert.equal(resolved.readOnly, false)
})

test("resolveVerifierAgent inherits subagent pair and honors verifier settings", () => {
  const base = makeSettings()
  const inherited = resolveVerifierAgent(base)
  assert.equal(inherited.id, "verifier")
  assert.deepEqual(inherited.model, base.subagentModel)
  assert.equal(inherited.effort, "medium")
  assert.equal(inherited.agent, "build")
  assert.equal(resolveVerifierAgent(base, { subagent: "low" }).effort, "low")
  assert.equal(resolveVerifierAgent(base, { verifier: "xhigh" }).effort, "xhigh")
  assert.equal(resolveVerifierAgent(base, { verifier: null, subagent: "low" }).effort, null)

  const own = makeSettings({
    verifierModel: { providerID: "test", id: "verifier-model" },
    verifierEffort: "high",
    verifierAgent: "verifier-agent",
  })
  const resolved = resolveVerifierAgent(own, { subagent: "low" })
  assert.deepEqual(resolved.model, { providerID: "test", id: "verifier-model" })
  assert.equal(resolved.effort, "high")
  assert.equal(resolved.agent, "verifier-agent")
  assert.equal(resolveVerifierAgent(own, { verifier: "low" }).effort, "low")
  assert.equal(resolveVerifierAgent(own, { verifier: null }).effort, null)

  const ownNullEffort = makeSettings({
    verifierModel: { providerID: "test", id: "verifier-model" },
    verifierEffort: null,
    verifierAgent: "",
  })
  assert.equal(resolveVerifierAgent(ownNullEffort).effort, null)
  assert.equal(resolveVerifierAgent(ownNullEffort).agent, "build")
})

test("specialtyAgentLabel returns the profile name or null", () => {
  const settings = makeSettings({
    useSpecialtySubagents: true,
    specialtyAgents: [specialty({ id: "reviewer", name: "Reviewer" })],
  })
  assert.equal(specialtyAgentLabel(settings, "reviewer"), "Reviewer")
  assert.equal(specialtyAgentLabel(settings, "subagent"), null)
  assert.equal(specialtyAgentLabel(settings, "unknown"), null)
  assert.equal(specialtyAgentLabel(settings, null), null)
  assert.equal(specialtyAgentLabel(settings, undefined), null)
  assert.equal(
    specialtyAgentLabel(makeSettings({ useSpecialtySubagents: false, specialtyAgents: [specialty()] }), "reviewer"),
    null,
  )
})

test("subtaskAgentsCollide handles read-only, empty, disjoint, and overlapping files", () => {
  assert.equal(
    subtaskAgentsCollide(
      { files: ["src/a.ts"], readOnly: true },
      { files: ["src/a.ts"], readOnly: false },
    ),
    false,
  )
  assert.equal(
    subtaskAgentsCollide(
      { files: ["src/a.ts"], readOnly: true },
      { files: ["src/a.ts"], readOnly: true },
    ),
    false,
  )
  assert.equal(
    subtaskAgentsCollide({ files: [], readOnly: true }, { files: [], readOnly: false }),
    false,
  )
  assert.equal(
    subtaskAgentsCollide({ files: [], readOnly: false }, { files: ["src/a.ts"], readOnly: false }),
    true,
  )
  assert.equal(
    subtaskAgentsCollide({ files: [], readOnly: false }, { files: [], readOnly: false }),
    true,
  )
  assert.equal(
    subtaskAgentsCollide(
      { files: ["src/a.ts", "README.md"], readOnly: false },
      { files: ["src/b.ts"], readOnly: false },
    ),
    false,
  )
  assert.equal(
    subtaskAgentsCollide(
      { files: ["src"], readOnly: false },
      { files: ["src/a.ts"], readOnly: false },
    ),
    true,
  )
  assert.equal(
    subtaskAgentsCollide(
      { files: ["src/"], readOnly: false },
      { files: ["src"], readOnly: false },
    ),
    true,
  )
  assert.equal(
    subtaskAgentsCollide(
      { files: ["src"], readOnly: false },
      { files: ["src2/a.ts"], readOnly: false },
    ),
    false,
  )
  assert.equal(
    subtaskAgentsCollide(
      { files: ["SRC\\A.TS"], readOnly: false },
      { files: ["src/a.ts"], readOnly: false },
    ),
    true,
  )
  assert.equal(
    subtaskAgentsCollide(
      { files: ["Src\\Sub"], readOnly: false },
      { files: ["src/sub/file.ts"], readOnly: false },
    ),
    true,
  )
})
