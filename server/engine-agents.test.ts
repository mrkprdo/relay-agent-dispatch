import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, test } from "node:test"
import { promisify } from "node:util"
import type { ModelChoice, Settings } from "../shared/types"
import type { Runtime, RunResult } from "./opencode"
import type { InternalState } from "./store"

const run = promisify(execFile)

async function git(cwd: string, ...args: string[]): Promise<void> {
  await run("git", args, { cwd })
}

function result(text: string): RunResult {
  return {
    outcome: "succeeded",
    error: null,
    text,
    lastText: text,
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitFor(
  predicate: () => boolean,
  message: string,
  timeout = 15000,
): Promise<void> {
  const deadline = Date.now() + timeout
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(message)
    await sleep(25)
  }
}

const dataDir = await mkdtemp(join(tmpdir(), "relay-engine-agents-"))
process.env.RELAY_DATA_DIR = dataDir
const { Store, projectKey } = await import("./store")
const { Engine } = await import("./engine")
const { deleteWorktree } = await import("./git")

after(async () => {
  delete process.env.RELAY_DATA_DIR
  await rm(dataDir, { recursive: true, force: true })
})

interface CapturedSession {
  id: string
  title: string
  directory: string
  model: ModelChoice | null
  agent: string
  readOnly?: boolean
}

interface MockState {
  sessions: CapturedSession[]
  events: string[]
  prompts: string[]
}

async function prepareRepo(name: string) {
  const repoDir = join(dataDir, name)
  await mkdir(repoDir, { recursive: true })
  await git(repoDir, "init", "-b", "main")
  await git(repoDir, "config", "user.email", "relay@example.com")
  await git(repoDir, "config", "user.name", "Relay Test")
  await writeFile(join(repoDir, "README.md"), "relay\n", "utf8")
  await git(repoDir, "add", "-A")
  await git(repoDir, "commit", "-m", "base")

  const store = await Store.load()
  store.activateProject(repoDir)
  const record = store.record(repoDir)
  assert.ok(record)
  store.update(() => {
    record.project = {
      path: repoDir,
      brief: "Tiny test repository.",
      scannedAt: Date.now(),
      reconSessionID: null,
      scanning: false,
      error: null,
    }
  })
  return { store, repoDir }
}

function configureSettings(
  store: { update: (mutator: (state: InternalState) => void) => void },
  overrides: Partial<Settings>,
): void {
  store.update((state) => {
    Object.assign(state.settings, overrides)
  })
}

function specialtySettings(overrides: Partial<Settings> = {}): Partial<Settings> {
  return {
    autoRun: false,
    landingPolicy: "auto",
    verify: true,
    maxParallel: 2,
    maxSubtasks: 10,
    maxConcurrentJobs: 1,
    harnessModel: { providerID: "test", id: "planner-model" },
    harnessEffort: "low",
    harnessAgent: "plan",
    subagentModel: { providerID: "test", id: "worker-model" },
    subagentEffort: "medium",
    subagentAgent: "build",
    verifierModel: { providerID: "test", id: "verifier-model" },
    verifierEffort: "max",
    verifierAgent: "verify-agent",
    useSpecialtySubagents: true,
    specialtyAgents: [
      {
        id: "investigator",
        name: "Investigator",
        role: "Read-only investigator: search and read code.",
        model: { providerID: "test", id: "investigator-model" },
        effort: "high",
        agent: "",
        readOnly: true,
      },
      {
        id: "coder",
        name: "Coder",
        role: "Coder: implements the subtask.",
        model: { providerID: "test", id: "coder-model" },
        effort: "low",
        agent: "",
        readOnly: false,
      },
      {
        id: "qa",
        name: "QA/tester",
        role: "QA/tester: writes or runs tests.",
        model: null,
        effort: null,
        agent: "",
        readOnly: false,
      },
    ],
    ...overrides,
  }
}

function makeRuntime(
  plan: unknown,
  onSubtask: (id: string, directory: string) => Promise<string>,
): { runtime: Runtime; state: MockState } {
  const state: MockState = { sessions: [], events: [], prompts: [] }
  const directoryBySession = new Map<string, string>()
  let session = 0
  const runtime = {
    health: async () => ({
      ok: true,
      url: "http://127.0.0.1:1",
      version: "2.4.5",
      source: "manual",
      error: null,
    }),
    interrupt: async () => undefined,
    createSession: async (options: {
      title: string
      directory: string
      model: ModelChoice | null
      agent: string
      readOnly?: boolean
    }) => {
      const id = `ses_agents_${++session}`
      state.sessions.push({ id, ...options })
      directoryBySession.set(id, options.directory)
      return { id }
    },
    runPrompt: async (options: { sessionID: string; text: string }) => {
      state.prompts.push(options.text)
      if (options.text.includes("<<<PLAN_JSON>>>")) {
        return result(`<<<PLAN_JSON>>>\n${JSON.stringify(plan)}\n<<<END_PLAN_JSON>>>`)
      }
      if (options.text.includes("<<<VERIFY_JSON>>>")) {
        state.events.push("start:verify")
        return result(
          '<<<VERIFY_JSON>>>\n{"status":"pass","summary":"verified","issues":[]}\n<<<END_VERIFY_JSON>>>',
        )
      }
      if (options.text.includes("<<<PREVERIFY_JSON>>>")) {
        state.events.push("start:preverify")
        const text = await onSubtask("preverify", directoryBySession.get(options.sessionID) ?? "")
        state.events.push("end:preverify")
        return result(text)
      }
      const match = options.text.match(/You are subagent (s\d+) for JOB/)
      if (match?.[1]) {
        const id = match[1]
        const directory = directoryBySession.get(options.sessionID)
        assert.ok(directory)
        state.events.push(`start:${id}`)
        const text = await onSubtask(id, directory)
        state.events.push(`end:${id}`)
        return result(text)
      }
      throw new Error(`Unexpected prompt: ${options.text.slice(0, 80)}`)
    },
  } as unknown as Runtime
  return { runtime, state }
}

function sessionByTitle(state: MockState, fragment: string): CapturedSession {
  const session = state.sessions.find((item) => item.title.includes(fragment))
  assert.ok(session, `expected a session with title containing ${fragment}`)
  return session
}

test("specialty profiles route investigator, coder, qa, unknown, and verifier sessions", async () => {
  const { store, repoDir } = await prepareRepo("repo-profiles")
  configureSettings(store, specialtySettings())

  const plan = {
    task: "Write shared.txt",
    context: "",
    subtasks: [
      {
        id: "s1",
        title: "Investigate shared.txt",
        instructions: "Investigate shared.txt and report findings.",
        acceptance: "Findings reported.",
        files: ["shared.txt"],
        dependsOn: [],
        agent: "investigator",
      },
      {
        id: "s2",
        title: "Implement shared.txt",
        instructions: "Write shared.txt.",
        acceptance: "shared.txt exists.",
        files: ["shared.txt"],
        dependsOn: [],
        agent: "coder",
      },
      {
        id: "s3",
        title: "Test shared.txt",
        instructions: "Write a test note for shared.txt.",
        acceptance: "Test note exists.",
        files: ["shared.txt"],
        dependsOn: ["s2"],
        agent: "qa",
      },
      {
        id: "s4",
        title: "Fallback work",
        instructions: "Write fallback.txt.",
        acceptance: "fallback.txt exists.",
        files: ["fallback.txt"],
        dependsOn: [],
        agent: "unknown-agent",
      },
    ],
    verify: "Check shared.txt.",
  }

  let gatedStarted = 0
  let releaseGate: () => void = () => undefined
  const gate = new Promise<void>((resolve) => {
    releaseGate = resolve
  })

  const { runtime, state } = makeRuntime(plan, async (id, directory) => {
    if (id === "preverify") {
      assert.ok(directory)
      return '<<<PREVERIFY_JSON>>>\n{"status":"pass","summary":"checked","tests":"added shared.test.txt","issues":[]}\n<<<END_PREVERIFY_JSON>>>'
    }
    if (id === "s1" || id === "s2") {
      gatedStarted += 1
      if (gatedStarted === 2) releaseGate()
      await gate
    }
    if (id === "s1") return "SUMMARY: investigated shared.txt"
    if (id === "s2") {
      await writeFile(join(directory, "shared.txt"), "coder\n", "utf8")
      return "SUMMARY: wrote shared.txt"
    }
    if (id === "s3") {
      await writeFile(join(directory, "shared.test.txt"), "tested\n", "utf8")
      return "SUMMARY: wrote shared.test.txt"
    }
    if (id === "s4") {
      await writeFile(join(directory, "fallback.txt"), "fallback\n", "utf8")
      return "SUMMARY: wrote fallback.txt"
    }
    throw new Error(`Unexpected subtask ${id}`)
  })

  const engine = new Engine(store, runtime, projectKey(repoDir))
  try {
    const task = await engine.createTaskNow("Profiles job", "Write shared.txt.")
    await waitFor(
      () => ["done", "failed", "cancelled"].includes(task.status),
      "Profiles job did not finish",
    )

    assert.equal(task.status, "done", task.error ?? undefined)
    assert.equal(task.verification.status, "passed")

    const planner = sessionByTitle(state, "Harness ·")
    assert.deepEqual(planner.model, {
      providerID: "test",
      id: "planner-model",
      variant: "low",
    })
    assert.equal(planner.agent, "plan")
    assert.equal(planner.readOnly, true)

    const investigator = sessionByTitle(state, "·s1 ")
    assert.deepEqual(investigator.model, {
      providerID: "test",
      id: "investigator-model",
      variant: "high",
    })
    assert.equal(investigator.agent, "plan")
    assert.equal(investigator.readOnly, true)

    const coder = sessionByTitle(state, "·s2 ")
    assert.deepEqual(coder.model, {
      providerID: "test",
      id: "coder-model",
      variant: "low",
    })
    assert.equal(coder.agent, "build")
    assert.equal(coder.readOnly, false)

    const qa = sessionByTitle(state, "·s3 ")
    assert.deepEqual(qa.model, {
      providerID: "test",
      id: "worker-model",
      variant: "medium",
    })
    assert.equal(qa.agent, "build")
    assert.equal(qa.readOnly, false)

    const fallback = sessionByTitle(state, "·s4 ")
    assert.deepEqual(fallback.model, {
      providerID: "test",
      id: "worker-model",
      variant: "medium",
    })
    assert.equal(fallback.agent, "build")
    assert.equal(fallback.readOnly, false)

    const preverifySession = sessionByTitle(state, "·preverify ")
    assert.deepEqual(preverifySession.model, {
      providerID: "test",
      id: "worker-model",
      variant: "medium",
    })
    assert.equal(preverifySession.agent, "build")
    assert.equal(preverifySession.readOnly, false)

    const verifier = sessionByTitle(state, "Verify ·")
    assert.deepEqual(verifier.model, {
      providerID: "test",
      id: "verifier-model",
      variant: "max",
    })
    assert.equal(verifier.agent, "verify-agent")
    assert.ok(!verifier.readOnly)

    assert.equal(task.subtasks.find((item) => item.id === "s1")?.agentId, "investigator")
    assert.equal(task.subtasks.find((item) => item.id === "s2")?.agentId, "coder")
    assert.equal(task.subtasks.find((item) => item.id === "s3")?.agentId, "qa")
    assert.equal(task.subtasks.find((item) => item.id === "s4")?.agentId, null)
    const preverify = task.subtasks.find((item) => item.id === "preverify")
    assert.ok(preverify)
    assert.equal(preverify.agentId, "qa")
    assert.equal(preverify.status, "done")
    assert.deepEqual(
      [...preverify.dependsOn].sort(),
      ["s1", "s2", "s3", "s4"],
    )

    const startS1 = state.events.indexOf("start:s1")
    const startS2 = state.events.indexOf("start:s2")
    const endS1 = state.events.indexOf("end:s1")
    const endS2 = state.events.indexOf("end:s2")
    assert.ok(startS1 >= 0 && startS2 >= 0 && endS1 >= 0 && endS2 >= 0)
    assert.ok(startS1 < endS1 && startS1 < endS2)
    assert.ok(startS2 < endS1 && startS2 < endS2)
    const endS3 = state.events.indexOf("end:s3")
    const endS4 = state.events.indexOf("end:s4")
    const startPreverify = state.events.indexOf("start:preverify")
    const startVerify = state.events.indexOf("start:verify")
    assert.ok(endS3 >= 0 && endS4 >= 0 && startPreverify >= 0 && startVerify >= 0)
    assert.ok(startPreverify > endS3 && startPreverify > endS4)
    assert.ok(startPreverify < startVerify)

    const logMessages = task.logs.map((entry) => entry.message)
    assert.ok(logMessages.some((message) => message.startsWith("Planner:")))
    assert.ok(logMessages.some((message) => message.startsWith("Default Subagents:")))
    assert.ok(logMessages.some((message) => message.startsWith("Verifier:")))
    assert.ok(logMessages.includes("Specialty subagents: on (3 profiles)"))
    assert.ok(
      logMessages.some((message) => message.includes("Subagent s1 started:") && message.includes("(agent Investigator)")),
    )

    const planPromptText = state.prompts.find((text) => text.includes("<<<PLAN_JSON>>>"))
    assert.ok(planPromptText)
    assert.match(planPromptText, /Available subagents:/)
    assert.match(planPromptText, /- investigator: Investigator —/)
    const investigatorPrompt = state.prompts.find((text) => text.includes("You are subagent s1"))
    assert.ok(investigatorPrompt)
    assert.match(investigatorPrompt, /Agent: Investigator \(investigator\) —/)
    assert.match(investigatorPrompt, /Read-only: report findings only/)
  } finally {
    await engine.shutdown()
    for (const task of engine.tasks) {
      if (task.worktree) await deleteWorktree(task.worktree)
    }
    await store.flush()
    await sleep(300)
  }
})

test("overlapping writer subtasks serialize under maxParallel 2", async () => {
  const { store, repoDir } = await prepareRepo("repo-writers")
  configureSettings(store, specialtySettings({ verify: false, maxSubtasks: 5 }))

  const plan = {
    task: "Write shared.txt twice",
    context: "",
    subtasks: [
      {
        id: "s1",
        title: "First writer",
        instructions: "Write shared.txt first.",
        acceptance: "shared.txt exists after the first writer.",
        files: ["shared.txt"],
        dependsOn: [],
        agent: "coder",
      },
      {
        id: "s2",
        title: "Second writer",
        instructions: "Write shared.txt second.",
        acceptance: "shared.txt exists after the second writer.",
        files: ["shared.txt"],
        dependsOn: [],
        agent: "coder",
      },
    ],
    verify: null,
  }

  const { runtime, state } = makeRuntime(plan, async (id, directory) => {
    if (id === "s1") {
      await sleep(250)
      await writeFile(join(directory, "shared.txt"), "first\n", "utf8")
      return "SUMMARY: first writer done"
    }
    if (id === "s2") {
      await writeFile(join(directory, "shared.txt"), "second\n", "utf8")
      return "SUMMARY: second writer done"
    }
    throw new Error(`Unexpected subtask ${id}`)
  })

  const engine = new Engine(store, runtime, projectKey(repoDir))
  try {
    const task = await engine.createTaskNow("Writers job", "Write shared.txt twice.")
    await waitFor(
      () => ["done", "failed", "cancelled"].includes(task.status),
      "Writers job did not finish",
    )

    assert.equal(task.status, "done", task.error ?? undefined)
    const startS1 = state.events.indexOf("start:s1")
    const endS1 = state.events.indexOf("end:s1")
    const startS2 = state.events.indexOf("start:s2")
    const endS2 = state.events.indexOf("end:s2")
    assert.ok(startS1 >= 0 && endS1 >= 0 && startS2 >= 0 && endS2 >= 0)
    assert.ok(startS1 < endS1)
    assert.ok(endS1 < startS2, `expected s2 to start after s1 ended, events: ${state.events.join(",")}`)
    assert.ok(startS2 < endS2)
  } finally {
    await engine.shutdown()
    for (const task of engine.tasks) {
      if (task.worktree) await deleteWorktree(task.worktree)
    }
    await store.flush()
    await sleep(300)
  }
})

test("disjoint writer subtasks parallelize up to maxParallel without being blocked", async () => {
  const { store, repoDir } = await prepareRepo("repo-disjoint")
  configureSettings(store, specialtySettings({ verify: false, maxSubtasks: 5 }))

  const plan = {
    task: "Write three disjoint files",
    context: "",
    subtasks: [
      {
        id: "s1",
        title: "First writer",
        instructions: "Write a.txt.",
        acceptance: "a.txt exists.",
        files: ["a.txt"],
        dependsOn: [],
        agent: "coder",
      },
      {
        id: "s2",
        title: "Second writer",
        instructions: "Write b.txt.",
        acceptance: "b.txt exists.",
        files: ["b.txt"],
        dependsOn: [],
        agent: "coder",
      },
      {
        id: "s3",
        title: "Third writer",
        instructions: "Write c.txt.",
        acceptance: "c.txt exists.",
        files: ["c.txt"],
        dependsOn: [],
        agent: "coder",
      },
    ],
    verify: null,
  }

  let gatedStarted = 0
  let releaseGate: () => void = () => undefined
  const gate = new Promise<void>((resolve) => {
    releaseGate = resolve
  })
  const fileBySubtask: Record<string, string> = { s1: "a.txt", s2: "b.txt", s3: "c.txt" }

  const { runtime, state } = makeRuntime(plan, async (id, directory) => {
    if (id === "s1" || id === "s2") {
      gatedStarted += 1
      if (gatedStarted === 2) releaseGate()
      await gate
    }
    const file = fileBySubtask[id]
    assert.ok(file)
    await writeFile(join(directory, file), `${id}\n`, "utf8")
    return `SUMMARY: wrote ${file}`
  })

  const engine = new Engine(store, runtime, projectKey(repoDir))
  try {
    const task = await engine.createTaskNow("Disjoint job", "Write three disjoint files.")
    await waitFor(
      () => ["done", "failed", "cancelled"].includes(task.status),
      "Disjoint job did not finish",
    )

    assert.equal(task.status, "done", task.error ?? undefined)
    assert.ok(task.subtasks.every((item) => item.status === "done"))
    const startS1 = state.events.indexOf("start:s1")
    const startS2 = state.events.indexOf("start:s2")
    const startS3 = state.events.indexOf("start:s3")
    const endS1 = state.events.indexOf("end:s1")
    const endS2 = state.events.indexOf("end:s2")
    assert.ok(startS1 >= 0 && startS2 >= 0 && startS3 >= 0 && endS1 >= 0 && endS2 >= 0)
    assert.ok(startS1 < endS1 && startS2 < endS1, `expected s1 and s2 to overlap, events: ${state.events.join(",")}`)
    assert.ok(startS1 < endS2 && startS2 < endS2)
    assert.ok(
      startS3 > endS1 || startS3 > endS2,
      `expected s3 to wait for a free parallel slot, events: ${state.events.join(",")}`,
    )
  } finally {
    await engine.shutdown()
    for (const task of engine.tasks) {
      if (task.worktree) await deleteWorktree(task.worktree)
    }
    await store.flush()
    await sleep(300)
  }
})
