import assert from "node:assert/strict"
import test from "node:test"
import type {
  FollowUp,
  Subtask,
  Task,
  TaskPlan,
  TaskWorktree,
  TokenUsage,
  Verification,
} from "./types"
import {
  FORK_BRIEF_LIMIT,
  FORK_DEFAULT_INSTRUCTION,
  FORK_TITLE_LIMIT,
  buildForkDraft,
  canForkTask,
} from "./fork"

const ZERO_TOKENS: TokenUsage = {
  input: 0,
  output: 0,
  reasoning: 0,
  cacheRead: 0,
  cacheWrite: 0,
}

function verification(overrides: Partial<Verification> = {}): Verification {
  return {
    status: "skipped",
    sessionID: null,
    summary: null,
    error: null,
    cost: 0,
    tokens: { ...ZERO_TOKENS },
    startedAt: null,
    finishedAt: null,
    ...overrides,
  }
}

function subtask(overrides: Partial<Subtask> = {}): Subtask {
  return {
    id: "s1",
    title: "Subtask",
    instructions: "",
    acceptance: "",
    files: [],
    dependsOn: [],
    status: "done",
    sessionID: null,
    result: null,
    error: null,
    cost: 0,
    tokens: { ...ZERO_TOKENS },
    startedAt: null,
    finishedAt: null,
    ...overrides,
  }
}

function followUp(overrides: Partial<FollowUp> = {}): FollowUp {
  return {
    id: "fu1",
    at: 1,
    sessionID: "ses_followup",
    source: "user",
    text: "",
    status: "done",
    result: null,
    error: null,
    cost: 0,
    tokens: { ...ZERO_TOKENS },
    startedAt: 1,
    finishedAt: 2,
    ...overrides,
  }
}

function task(overrides: Partial<Task> = {}): Task {
  return {
    id: "tsk_source",
    seq: 7,
    title: "Ship the widget",
    brief: "Build the widget and document it.",
    attachments: [],
    effort: {},
    status: "done",
    createdAt: 1_700_000_000_000,
    startedAt: 1_700_000_000_100,
    finishedAt: 1_700_000_100_000,
    harnessSessionID: "ses_harness",
    worktree: null,
    plan: null,
    subtasks: [],
    followUps: [],
    verification: verification(),
    summary: null,
    error: null,
    logs: [],
    cost: 0,
    tokens: { ...ZERO_TOKENS },
    ...overrides,
  }
}

function worktree(overrides: Partial<TaskWorktree> = {}): TaskWorktree {
  return {
    repoRoot: "C:/repo",
    path: "C:/repo/.relay/tsk_source",
    workspace: "C:/repo/.relay/tsk_source",
    branch: "relay/tsk_source",
    baseBranch: "main",
    status: "ready",
    error: null,
    warning: null,
    ...overrides,
  }
}

test("canForkTask allows only finished, non-quick-shot jobs that started", () => {
  assert.equal(canForkTask(task({ status: "done" })), true)
  assert.equal(canForkTask(task({ status: "failed" })), true)
  for (const status of ["queued", "planning", "running", "reviewing", "cancelled"] as const) {
    assert.equal(canForkTask(task({ status })), false, status)
  }
  assert.equal(canForkTask(task({ status: "done", quickShot: true })), false)
  assert.equal(canForkTask(task({ status: "done", startedAt: null })), false)
})

test("buildForkDraft carries every context source and the instruction", () => {
  const plan: TaskPlan = {
    task: "Deliver a tested widget",
    context: "The widget lives in src/widget.ts",
    subtasks: [],
    verify: "npm test",
  }
  const source = task({
    status: "failed",
    summary: "Widget implemented but docs missing",
    error: "Tests failed in widget.test.ts",
    verification: verification({
      status: "failed",
      summary: "3 checks failed",
      error: "coverage below 80%",
    }),
    plan,
    subtasks: [
      subtask({
        id: "s1",
        title: "Implement widget",
        files: ["src/widget.ts", "src/widget.test.ts"],
        result: "Widget exported",
        error: "Missing null guard",
      }),
    ],
    followUps: [
      followUp({
        source: "user",
        text: "Please add docs",
        result: "Docs drafted",
        error: "README edit rejected",
      }),
    ],
  })

  const draft = buildForkDraft(source, "Finish the docs and rerun the tests.")
  for (const expected of [
    "Build the widget and document it.",
    "Widget implemented but docs missing",
    "Tests failed in widget.test.ts",
    "Verification: failed",
    "3 checks failed",
    "coverage below 80%",
    "Deliver a tested widget",
    "The widget lives in src/widget.ts",
    "s1",
    "Implement widget",
    "done",
    "src/widget.ts",
    "src/widget.test.ts",
    "Widget exported",
    "Missing null guard",
    "user",
    "Please add docs",
    "Docs drafted",
    "README edit rejected",
    "Finish the docs and rerun the tests.",
  ]) {
    assert.ok(draft.brief.includes(expected), `missing ${expected}`)
  }
})

test("buildForkDraft points at the branch diff when the previous branch was not merged", () => {
  const draft = buildForkDraft(task({ worktree: worktree({ status: "ready" }) }))
  assert.ok(draft.brief.includes("relay/tsk_source"))
  assert.ok(draft.brief.includes("git diff main...relay/tsk_source"))
  assert.ok(draft.brief.includes("NOT in this worktree"))
})

test("buildForkDraft reports a merged branch as already on the base branch", () => {
  const draft = buildForkDraft(task({ worktree: worktree({ status: "merged" }) }))
  assert.ok(draft.brief.includes("relay/tsk_source"))
  assert.ok(draft.brief.includes("merged into main"))
  assert.equal(draft.brief.includes("git diff"), false)
})

test("buildForkDraft omits empty sections and falls back to the default instruction", () => {
  const draft = buildForkDraft(task())
  assert.ok(draft.brief.includes("## Original brief"))
  assert.ok(draft.brief.includes("## Previous outcome"))
  assert.equal(draft.brief.includes("## Previous plan"), false)
  assert.equal(draft.brief.includes("## Follow-ups"), false)
  assert.equal(draft.brief.includes("## Branch"), false)
  assert.ok(draft.brief.endsWith(FORK_DEFAULT_INSTRUCTION))
})

test("buildForkDraft lists the assigned agent under each subtask heading", () => {
  const source = task({
    subtasks: [
      subtask({ id: "s1", title: "Investigate", agentId: "investigator" }),
      subtask({ id: "s2", title: "Implement", agentId: "coder" }),
      subtask({ id: "s3", title: "Plain subtask" }),
    ],
  })

  const draft = buildForkDraft(source)
  assert.ok(draft.brief.includes("### s1 · Investigate (done)\nAgent: investigator"))
  assert.ok(draft.brief.includes("### s2 · Implement (done)\nAgent: coder"))
  assert.equal(draft.brief.includes("### s3 · Plain subtask (done)\nAgent:"), false)
})

test("buildForkDraft is deterministic", () => {
  const source = task({
    summary: "summary",
    plan: { task: "goal", context: "context", subtasks: [], verify: null },
    worktree: worktree({ status: "merged" }),
  })
  assert.deepEqual(buildForkDraft(source, "do it"), buildForkDraft(source, "do it"))
})

test("buildForkDraft keeps long inputs within the brief and title caps", () => {
  const source = task({
    title: "A very long title ".repeat(40),
    brief: "brief ".repeat(10000),
    summary: "summary ".repeat(3000),
    error: "error ".repeat(3000),
    plan: {
      task: "goal ".repeat(5000),
      context: "context ".repeat(5000),
      subtasks: [],
      verify: null,
    },
    subtasks: [
      subtask({
        result: "result ".repeat(5000),
        error: "failure ".repeat(5000),
      }),
    ],
    followUps: [
      followUp({
        text: "follow ".repeat(5000),
        result: "done ".repeat(5000),
      }),
    ],
  })

  const draft = buildForkDraft(source, "instruction ".repeat(500))
  assert.ok(draft.title.length <= FORK_TITLE_LIMIT, `title was ${draft.title.length}`)
  assert.ok(draft.brief.length <= FORK_BRIEF_LIMIT, `brief was ${draft.brief.length}`)
  assert.equal(draft.title.startsWith("Fork of #7: "), true)
})
