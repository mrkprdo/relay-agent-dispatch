import assert from "node:assert/strict"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test, { after } from "node:test"
import { defaultSpecialtyAgents } from "../shared/agents"

const dataDir = await mkdtemp(join(tmpdir(), "relay-store-agents-"))
const previousDataDir = process.env.RELAY_DATA_DIR
process.env.RELAY_DATA_DIR = dataDir
const statePath = join(dataDir, "state.json")

after(async () => {
  if (previousDataDir === undefined) delete process.env.RELAY_DATA_DIR
  else process.env.RELAY_DATA_DIR = previousDataDir
  await rm(dataDir, { recursive: true, force: true })
})

const { createTask, Store } = await import("./store")

type StoreInstance = Awaited<ReturnType<typeof Store.load>>

async function resetStateFile(): Promise<void> {
  await rm(statePath, { force: true })
}

async function settle(store: StoreInstance): Promise<void> {
  await store.flush()
  await new Promise((done) => setTimeout(done, 350))
}

test("legacy state without agent fields loads verifier defaults and builtin specialties", async () => {
  await resetStateFile()
  await writeFile(
    statePath,
    JSON.stringify({
      settings: {
        projectPath: "",
        maxParallel: 4,
        harnessModel: { providerID: "test", id: "planner-model" },
        subagentModel: { providerID: "test", id: "subagent-model" },
        harnessEffort: "high",
        subagentEffort: "medium",
        harnessAgent: "plan",
        subagentAgent: "build",
      },
      projects: {},
    }),
    "utf8",
  )

  const store = await Store.load()
  try {
    assert.equal(store.settings.verifierModel ?? null, null)
    assert.equal(store.settings.verifierEffort ?? null, null)
    assert.equal(store.settings.verifierAgent, "")
    assert.equal(store.settings.useSpecialtySubagents, false)
    assert.deepEqual(store.settings.specialtyAgents, defaultSpecialtyAgents())
    assert.deepEqual(
      (store.settings.specialtyAgents ?? []).map((agent) => agent.id),
      ["investigator", "coder", "qa"],
    )
    assert.equal(store.settings.maxParallel, 4)
    assert.deepEqual(store.settings.harnessModel, { providerID: "test", id: "planner-model" })
    assert.deepEqual(store.settings.subagentModel, {
      providerID: "test",
      id: "subagent-model",
    })
    assert.equal(store.settings.harnessEffort, "high")
    assert.equal(store.settings.subagentEffort, "medium")
    assert.equal(store.settings.harnessAgent, "plan")
    assert.equal(store.settings.subagentAgent, "build")
  } finally {
    await settle(store)
  }
})

test("verifier and custom specialty settings survive a flush and reload round-trip", async () => {
  await resetStateFile()
  const store = await Store.load()
  const custom = {
    id: "reviewer",
    name: "Reviewer",
    role: "Reviews code carefully and reports concrete findings.",
    model: { providerID: "test", id: "review-model", variant: "medium", label: "Review" },
    effort: "low",
    agent: "review-agent",
    readOnly: true,
  }
  store.update((state) => {
    state.settings.verifierModel = { providerID: "test", id: "verifier-model" }
    state.settings.verifierEffort = "low"
    state.settings.verifierAgent = "verify-agent"
    state.settings.useSpecialtySubagents = true
    state.settings.specialtyAgents = [custom]
  })
  await store.flush()

  const raw = JSON.parse(await readFile(statePath, "utf8")) as {
    settings?: { specialtyAgents?: unknown }
  }
  assert.deepEqual(raw.settings?.specialtyAgents, [custom])

  const reloaded = await Store.load()
  try {
    assert.deepEqual(reloaded.settings.verifierModel, {
      providerID: "test",
      id: "verifier-model",
    })
    assert.equal(reloaded.settings.verifierEffort, "low")
    assert.equal(reloaded.settings.verifierAgent, "verify-agent")
    assert.equal(reloaded.settings.useSpecialtySubagents, true)
    assert.deepEqual(reloaded.settings.specialtyAgents, [custom])
  } finally {
    await settle(reloaded)
  }
})

test("an empty specialtyAgents array survives a flush and reload round-trip", async () => {
  await resetStateFile()
  const store = await Store.load()
  store.update((state) => {
    state.settings.useSpecialtySubagents = true
    state.settings.specialtyAgents = []
  })
  await store.flush()

  const reloaded = await Store.load()
  try {
    assert.equal(reloaded.settings.useSpecialtySubagents, true)
    assert.deepEqual(reloaded.settings.specialtyAgents, [])
  } finally {
    await settle(reloaded)
  }
})

test("malformed specialty entries in state are normalized on load", async () => {
  await resetStateFile()
  await writeFile(
    statePath,
    JSON.stringify({
      settings: {
        projectPath: "",
        verifierModel: { providerID: "test", id: "v-model", variant: "high" },
        specialtyAgents: [
          {
            id: "bad-model",
            name: "Bad model",
            role: "Bad role",
            model: { providerID: 42, id: "x" },
            effort: "high",
            agent: "",
            readOnly: false,
          },
          {
            id: "qa",
            name: "QA",
            role: "Tests",
            model: null,
            effort: "high",
            agent: "",
            readOnly: false,
          },
          {
            id: "qa",
            name: "QA again",
            role: "Tests again",
            model: null,
            effort: null,
            agent: "",
            readOnly: false,
          },
          "junk",
          null,
        ],
      },
      projects: {},
    }),
    "utf8",
  )

  const store = await Store.load()
  try {
    assert.equal(store.settings.verifierEffort, "high")
    assert.equal(store.settings.specialtyAgents?.length, 3)
    assert.equal(store.settings.specialtyAgents?.[0]?.model, null)
    assert.equal(store.settings.specialtyAgents?.[0]?.effort, null)
    assert.equal(store.settings.specialtyAgents?.[1]?.id, "qa")
    assert.equal(store.settings.specialtyAgents?.[1]?.effort, null)
    assert.equal(store.settings.specialtyAgents?.[2]?.id, "qa-2")
  } finally {
    await settle(store)
  }
})

test("subtask agentId values are normalized when tasks are recovered", async () => {
  await resetStateFile()
  const store = await Store.load()
  const projectPath = join(dataDir, "repo")
  store.activateProject(projectPath)
  const record = store.record(projectPath)
  assert.ok(record)
  const tokens = { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 }
  const task = createTask(1, "Agent ids", "brief")
  task.plan = {
    task: "Agent ids",
    context: "",
    subtasks: [
      {
        id: "plan-1",
        title: "Plan one",
        instructions: "one",
        acceptance: "one done",
        files: [],
        dependsOn: [],
        agentId: "Coder",
      },
      {
        id: "plan-2",
        title: "Plan two",
        instructions: "two",
        acceptance: "two done",
        files: [],
        dependsOn: [],
      },
    ],
    verify: null,
  }
  task.subtasks = [
    {
      id: "sub-1",
      title: "One",
      instructions: "one",
      acceptance: "one done",
      files: [],
      dependsOn: [],
      agentId: "QA Tester",
      status: "pending",
      sessionID: null,
      result: null,
      error: null,
      cost: 0,
      tokens,
      startedAt: null,
      finishedAt: null,
    },
    {
      id: "sub-2",
      title: "Two",
      instructions: "two",
      acceptance: "two done",
      files: [],
      dependsOn: [],
      agentId: "subagent",
      status: "pending",
      sessionID: null,
      result: null,
      error: null,
      cost: 0,
      tokens,
      startedAt: null,
      finishedAt: null,
    },
    {
      id: "sub-3",
      title: "Three",
      instructions: "three",
      acceptance: "three done",
      files: [],
      dependsOn: [],
      status: "pending",
      sessionID: null,
      result: null,
      error: null,
      cost: 0,
      tokens,
      startedAt: null,
      finishedAt: null,
    },
    {
      id: "sub-4",
      title: "Four",
      instructions: "four",
      acceptance: "four done",
      files: [],
      dependsOn: [],
      agentId: 42 as unknown as string,
      status: "pending",
      sessionID: null,
      result: null,
      error: null,
      cost: 0,
      tokens,
      startedAt: null,
      finishedAt: null,
    },
  ]
  record.tasks.push(task)
  store.update(() => undefined)
  await store.flush()

  const reloaded = await Store.load()
  try {
    const recovered = reloaded.record(projectPath)?.tasks[0]
    assert.ok(recovered)
    assert.equal(recovered.subtasks[0]?.agentId, "qa-tester")
    assert.equal(recovered.subtasks[1]?.agentId, "subagent")
    assert.equal("agentId" in (recovered.subtasks[2] ?? {}), false)
    assert.equal("agentId" in (recovered.subtasks[3] ?? {}), false)
    assert.equal(recovered.plan?.subtasks[0]?.agentId, "coder")
    assert.equal("agentId" in (recovered.plan?.subtasks[1] ?? {}), false)
  } finally {
    await settle(reloaded)
  }
})
