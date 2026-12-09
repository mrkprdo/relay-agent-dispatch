import test from "node:test"
import assert from "node:assert/strict"
import type { ProjectContext, Subtask, Task, TaskPlan } from "../shared/types"
import {
  fallbackPlan,
  followUpPrompt,
  handoffRule,
  parsePlan,
  parsePreverify,
  parseReconBrief,
  parseVerification,
  planPrompt,
  PREVERIFY_SUBTASK_ID,
  preverifyPrompt,
  promotedFollowUpPrompt,
  quickFollowUpPrompt,
  quickShotPrompt,
  questionRule,
  retrySubtaskPrompt,
  subtaskPrompt,
  verifyPrompt,
  withPreverifySubtask,
  type VerificationResult,
} from "./prompts"

const limits = { maxSubtasks: 3, title: "Example job", brief: "Do the thing." }

function planBody(subtasks: unknown[]): string {
  return `<<<PLAN_JSON>>>${JSON.stringify({
    task: "Example job",
    context: "A tiny repo.",
    subtasks,
  })}<<<END_PLAN_JSON>>>`
}

test("parses a delimited plan and caps the subtask count", () => {
  const plan = parsePlan(
    planBody([
      { id: "s1", title: "One", instructions: "Do one", dependsOn: [] },
      { id: "s2", title: "Two", instructions: "Do two", dependsOn: ["s1"] },
      { id: "s3", title: "Three", instructions: "Do three", dependsOn: ["s2"] },
      { id: "s4", title: "Four", instructions: "Do four", dependsOn: ["s3"] },
    ]),
    limits,
  )
  assert.equal(plan.task, "Example job")
  assert.equal(plan.context, "A tiny repo.")
  assert.equal(plan.subtasks.length, 3)
  assert.equal(plan.subtasks[1]?.dependsOn[0], "s1")
  assert.equal(plan.subtasks[2]?.dependsOn[0], "s2")
})

test("drops unknown dependencies and breaks cycles", () => {
  const plan = parsePlan(
    planBody([
      { id: "s1", title: "One", instructions: "Do one", dependsOn: ["s2", "missing"] },
      { id: "s2", title: "Two", instructions: "Do two", dependsOn: ["s1"] },
    ]),
    limits,
  )
  assert.deepEqual(plan.subtasks.find((item) => item.id === "s1")?.dependsOn, ["s2"])
  assert.deepEqual(plan.subtasks.find((item) => item.id === "s2")?.dependsOn, [])
})

test("reads a plan from a fenced code block with surrounding prose", () => {
  const raw = `Here is the plan.\n\n\`\`\`json\n${JSON.stringify({
    subtasks: [{ title: "Only step", instructions: "Do it" }],
  })}\n\`\`\`\n\nGood luck.`
  const plan = parsePlan(raw, limits)
  assert.equal(plan.subtasks.length, 1)
  assert.equal(plan.subtasks[0]?.title, "Only step")
})

test("falls back to one subtask when the plan is unusable", () => {
  const plan = parsePlan("I could not make a plan.", limits)
  assert.equal(plan.subtasks.length, 1)
  assert.equal(plan.subtasks[0]?.instructions, limits.brief)
  assert.equal(plan.task, limits.title)
})

test("collapses duplicate subtask ids", () => {
  const plan = parsePlan(
    planBody([
      { id: "s1", title: "One", instructions: "Do one" },
      { id: "s1", title: "Two", instructions: "Do two" },
    ]),
    limits,
  )
  assert.notEqual(plan.subtasks[0]?.id, plan.subtasks[1]?.id)
})

test("parses the project brief delimiters", () => {
  const raw =
    '<<<PROJECT_JSON>>>{"brief":"Next.js app with a Vitest suite."}<<<END_PROJECT_JSON>>>'
  assert.equal(parseReconBrief(raw), "Next.js app with a Vitest suite.")
})

test("treats an unstructured verifier reply as a failure", () => {
  const result = parseVerification("Everything looks fine to me, probably.")
  assert.equal(result.passed, false)
  assert.equal(result.issues.length, 1)
})

test("parses a structured verifier pass", () => {
  const raw = `<<<VERIFY_JSON>>>${JSON.stringify({
    status: "pass",
    summary: "Tests pass.",
  })}<<<END_VERIFY_JSON>>>`
  const result: VerificationResult = parseVerification(raw)
  assert.equal(result.passed, true)
  assert.equal(result.summary, "Tests pass.")
  assert.deepEqual(result.issues, [])
})

test("parses a structured verifier failure with issues", () => {
  const raw = JSON.stringify({
    status: "fail",
    summary: "One test fails.",
    issues: ["calc.test.js: subtract(2,2) expected 0"],
  })
  const result = parseVerification(raw)
  assert.equal(result.passed, false)
  assert.deepEqual(result.issues, ["calc.test.js: subtract(2,2) expected 0"])
})

test("follow-up prompt keeps the steer and the existing-context rule", () => {
  const prompt = followUpPrompt(
    { seq: 4, title: "Fix login" },
    { id: "s2", title: "Patch session handling" },
    "Also cover the logout path.",
  )
  assert.match(prompt, /JOB #4/)
  assert.match(prompt, /subtask s2/)
  assert.match(prompt, /Also cover the logout path\./)
  assert.match(prompt, /full history/)
  assert.match(prompt, /Do not ask questions/)
})

test("quick shot prompt sends the brief directly as a single answer-only question", () => {
  const prompt = quickShotPrompt(
    { seq: 3, title: "Explain the loop", brief: "Why does login redirect?" },
    "C:/repo",
  )
  assert.match(prompt, /JOB #3/)
  assert.match(prompt, /C:\/repo/)
  assert.match(prompt, /Why does login redirect\?/)
  assert.match(prompt, /do not edit files/i)
  assert.match(prompt, /Do not ask questions/)
  assert.doesNotMatch(prompt, /SUMMARY:/)
})

test("quick follow-up prompt is answer-only and keeps the user's text", () => {
  const prompt = quickFollowUpPrompt("And why does the cookie expire?")
  assert.match(prompt, /quick follow-up/i)
  assert.match(prompt, /And why does the cookie expire\?/)
  assert.match(prompt, /Do not edit files/)
  assert.doesNotMatch(prompt, /SUMMARY:/)
})

test("agent prompt question policy follows the setting", () => {
  const blocked = questionRule(false)
  assert.match(blocked, /Do not ask questions/)
  const allowed = questionRule(true)
  assert.match(allowed, /ask one focused question/)
  assert.doesNotMatch(allowed, /Do not ask questions/)
})

test("verification knows Relay does not push the base branch", () => {
  assert.match(handoffRule(), /never pushes/)
  assert.match(handoffRule(), /Do not push/)
  assert.match(handoffRule(), /manual actions/)
})

test("planning and execution prompts point agents at the job worktree", () => {
  const project = {
    path: "C:/repo",
    brief: "A tiny repo.",
    scannedAt: 1,
    reconSessionID: null,
    scanning: false,
    error: null,
  } satisfies ProjectContext
  const task = { seq: 7, title: "Isolate work", brief: "Do it." } as Task
  const plan = {
    task: "Isolate work",
    context: "",
    subtasks: [
      {
        id: "s1",
        title: "Edit",
        instructions: "Edit it.",
        acceptance: "It works.",
        files: [],
        dependsOn: [],
      },
    ],
    verify: null,
  } satisfies TaskPlan
  const subtask = {
    ...plan.subtasks[0],
    status: "running",
    sessionID: null,
    result: null,
    error: null,
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
    startedAt: null,
    finishedAt: null,
  } as Subtask

  const workspace = "C:/tmp/relay/tsk_7"
  assert.match(planPrompt(task, project, 3, workspace), /C:\/tmp\/relay\/tsk_7/)
  assert.match(
    subtaskPrompt(task, project, plan, subtask, [], false, workspace),
    /C:\/tmp\/relay\/tsk_7/,
  )
  assert.match(
    verifyPrompt(task, project, plan, [subtask], false, workspace),
    /C:\/tmp\/relay\/tsk_7/,
  )
  assert.match(
    followUpPrompt(task, subtask, "Adjust the check", false),
    /merges the branch into the base branch/,
  )
})

test("job prompts state that Relay merges verified work into the base branch", () => {
  const project = {
    path: "C:/repo",
    brief: "A tiny repo.",
    scannedAt: 1,
    reconSessionID: null,
    scanning: false,
    error: null,
  } satisfies ProjectContext
  const task = { seq: 9, title: "Keep work isolated", brief: "Do it." } as Task
  const plan = {
    task: "Keep work isolated",
    context: "",
    subtasks: [
      {
        id: "s1",
        title: "Edit",
        instructions: "Edit it.",
        acceptance: "It works.",
        files: [],
        dependsOn: [],
      },
    ],
    verify: null,
  } satisfies TaskPlan
  const subtask = {
    ...plan.subtasks[0],
    status: "running",
    sessionID: null,
    result: null,
    error: null,
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
    startedAt: null,
    finishedAt: null,
  } as Subtask
  const prompts = [
    planPrompt(task, project, 3, "C:/tmp/relay/tsk_9"),
    subtaskPrompt(task, project, plan, subtask, [], false, "C:/tmp/relay/tsk_9"),
    verifyPrompt(task, project, plan, [subtask], false, "C:/tmp/relay/tsk_9"),
  ]
  for (const prompt of prompts) {
    assert.match(prompt, /merges the branch into the/)
    assert.doesNotMatch(prompt, /never merges into the selected checkout/)
  }
})

test("promoted follow-up prompt carries the quick-shot Q&A and prior follow-ups", () => {
  const prompt = promotedFollowUpPrompt(
    { seq: 5, title: "Explain the loop", brief: "Why does login bounce?" },
    { id: "q1", title: "Quick shot", result: "The loop is in auth.ts." },
    "Now add a regression test for the redirect.",
    false,
    undefined,
    [
      {
        text: "And why does the cookie expire?",
        result: "Because the cookie is not set on the redirect.",
      },
    ],
  )
  assert.match(prompt, /JOB #5/)
  assert.match(prompt, /Why does login bounce\?/)
  assert.match(prompt, /The loop is in auth\.ts\./)
  assert.match(prompt, /And why does the cookie expire\?/)
  assert.match(prompt, /Because the cookie is not set on the redirect\./)
  assert.match(prompt, /Now add a regression test for the redirect\./)
  assert.match(prompt, /fresh session continuing a read-only quick-shot/)
  assert.match(prompt, /original session cannot edit/)
  assert.match(prompt, /work in this worktree/i)
  assert.match(prompt, /Do not create worktrees, switch branches, rewrite git history, or push/)
  assert.match(prompt, /SUMMARY: what you changed/)
  assert.match(prompt, /CHANGED: comma-separated paths/)
  assert.match(prompt, /VERIFY: commands or checks run and their result/)
  assert.match(prompt, /OPEN: anything unfinished or risky/)
})

test("plan prompt lists the available subagents catalog when provided", () => {
  const project = {
    path: "C:/repo",
    brief: "A tiny repo.",
    scannedAt: 1,
    reconSessionID: null,
    scanning: false,
    error: null,
  } satisfies ProjectContext
  const task = { seq: 11, title: "Use agents", brief: "Do it." } as Task
  const prompt = planPrompt(task, project, 3, "C:/tmp/relay/tsk_11", [
    {
      id: "subagent",
      name: "Subagent (default)",
      role: "General-purpose coding subagent.",
      readOnly: false,
    },
    {
      id: "investigator",
      name: "Investigator",
      role: "Read-only investigator: search and read code.",
      readOnly: true,
    },
  ])
  assert.match(prompt, /Available subagents:/)
  assert.match(
    prompt,
    /- investigator: Investigator — Read-only investigator: search and read code\. \(read-only, cannot edit files\)/,
  )
  assert.match(
    prompt,
    /- subagent: Subagent \(default\) — General-purpose coding subagent\. \(can edit files\)/,
  )
  assert.match(prompt, /exactly one listed id/)
  assert.match(prompt, /Use 'subagent' when unsure or when the catalog has only the default/)
  assert.match(prompt, /Assign investigator for read-only fact-finding/)
  assert.match(prompt, /dependent coder subtask when it needs the findings, otherwise in parallel/)
  assert.match(prompt, /Assign coder for implementation/)
  assert.match(prompt, /Assign qa only for standalone test work/)
  assert.match(prompt, /custom profiles strictly by their role text/)
  assert.match(
    prompt,
    /Only leave subtasks independent \(no dependsOn\) when their owned files are disjoint/,
  )
  assert.match(prompt, /"agent": "subagent"/)
})

test("plan prompt keeps the old text when no catalog is provided", () => {
  const project = {
    path: "C:/repo",
    brief: "A tiny repo.",
    scannedAt: 1,
    reconSessionID: null,
    scanning: false,
    error: null,
  } satisfies ProjectContext
  const task = { seq: 12, title: "Plain plan", brief: "Do it." } as Task
  const prompt = planPrompt(task, project, 3, "C:/tmp/relay/tsk_12")
  assert.doesNotMatch(prompt, /Available subagents:/)
  assert.doesNotMatch(prompt, /"agent": "subagent"/)
})

test("parsePlan keeps allowed agents and maps unknown or missing agents to null", () => {
  const plan = parsePlan(
    planBody([
      { id: "s1", title: "Investigate", instructions: "Look first", agent: "investigator" },
      { id: "s2", title: "Mystery", instructions: "Unknown agent", agent: "unknown-agent" },
      { id: "s3", title: "Plain", instructions: "No agent field" },
    ]),
    { ...limits, allowedAgents: ["subagent", "investigator", "coder", "qa"] },
  )
  assert.equal(plan.subtasks[0]?.agentId, "investigator")
  assert.equal(plan.subtasks[1]?.agentId, null)
  assert.equal(plan.subtasks[2]?.agentId, null)
})

test("parsePlan accepts the agentId alias and normalizes it", () => {
  const plan = parsePlan(
    planBody([
      { id: "s1", title: "Test", instructions: "Run tests", agentId: "QA" },
      { id: "s2", title: "Code", instructions: "Implement", agent: "Coder" },
    ]),
    { ...limits, allowedAgents: ["subagent", "qa", "coder"] },
  )
  assert.equal(plan.subtasks[0]?.agentId, "qa")
  assert.equal(plan.subtasks[1]?.agentId, "coder")
  const unrestricted = parsePlan(
    planBody([{ id: "s1", title: "Custom", instructions: "Do it", agent: "custom-one" }]),
    limits,
  )
  assert.equal(unrestricted.subtasks[0]?.agentId, "custom-one")
  const fallback = parsePlan("no plan here", limits)
  assert.equal(fallback.subtasks[0]?.agentId, null)
})

test("subtask and retry prompts carry the resolved agent profile", () => {
  const project = {
    path: "C:/repo",
    brief: "A tiny repo.",
    scannedAt: 1,
    reconSessionID: null,
    scanning: false,
    error: null,
  } satisfies ProjectContext
  const task = { seq: 13, title: "Investigate first", brief: "Do it." } as Task
  const plan = {
    task: "Investigate first",
    context: "",
    subtasks: [
      {
        id: "s1",
        title: "Investigate",
        instructions: "Look around.",
        acceptance: "Findings reported.",
        files: ["src/a.ts"],
        dependsOn: [],
        agentId: "investigator",
      },
    ],
    verify: null,
  } satisfies TaskPlan
  const subtask = {
    ...plan.subtasks[0],
    status: "running",
    sessionID: null,
    result: null,
    error: null,
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
    startedAt: null,
    finishedAt: null,
  } as Subtask

  const prompt = subtaskPrompt(task, project, plan, subtask, [], false, "C:/tmp/relay/tsk_13", {
    id: "investigator",
    label: "Investigator",
    role: "Read-only investigator: search and read code.",
    readOnly: true,
  })
  assert.match(prompt, /Agent: Investigator \(investigator\) — Read-only investigator: search and read code\./)
  assert.match(prompt, /Read-only: report findings only; do not edit files or run mutating commands\./)
  assert.match(prompt, /\[agent: Investigator \(investigator\)\]/)

  const retry = retrySubtaskPrompt(task, subtask, false, {
    id: "coder",
    label: "Coder",
    role: "Coder: implements the subtask.",
    readOnly: false,
  })
  assert.match(retry, /Agent: Coder \(coder\) — Coder: implements the subtask\./)
  assert.match(retry, /You may edit files and run commands for this subtask\./)
})

test("empty brief falls back to the title in every job prompt", () => {
  const title = "Prompt only zebra instruction"
  const project = {
    path: "C:/repo",
    brief: "A tiny repo.",
    scannedAt: 1,
    reconSessionID: null,
    scanning: false,
    error: null,
  } satisfies ProjectContext
  const task = { seq: 21, title, brief: "" } as Task
  const plan = {
    task: title,
    context: "",
    subtasks: [
      {
        id: "s1",
        title: "Edit",
        instructions: "Edit it.",
        acceptance: "It works.",
        files: [],
        dependsOn: [],
      },
    ],
    verify: null,
  } satisfies TaskPlan
  const subtask = {
    ...plan.subtasks[0],
    status: "running",
    sessionID: null,
    result: null,
    error: null,
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
    startedAt: null,
    finishedAt: null,
  } as Subtask

  assert.match(planPrompt(task, project, 3), /Brief:\nPrompt only zebra instruction/)
  assert.match(
    subtaskPrompt(task, project, plan, subtask, []),
    /Overall job brief:\nPrompt only zebra instruction/,
  )
  assert.match(
    retrySubtaskPrompt(task, subtask),
    /Overall job brief:\nPrompt only zebra instruction/,
  )
  assert.match(
    quickShotPrompt({ seq: 21, title, brief: "" }),
    /Question:\nPrompt only zebra instruction/,
  )
  assert.match(
    quickShotPrompt({ seq: 21, title, brief: "   " }),
    /Question:\nPrompt only zebra instruction/,
  )
  assert.match(verifyPrompt(task, project, plan, [subtask]), /Brief:\nPrompt only zebra instruction/)
  assert.match(
    promotedFollowUpPrompt({ seq: 21, title, brief: "" }, { id: "q1", title: "Quick shot", result: "An answer." }, "Now do it."),
    /Original quick-shot question:\nPrompt only zebra instruction/,
  )
})

function jobFixtures() {
  const project = {
    path: "C:/repo",
    brief: "A tiny repo.",
    scannedAt: 1,
    reconSessionID: null,
    scanning: false,
    error: null,
  } satisfies ProjectContext
  const task = { seq: 31, title: "Add the thing", brief: "Do it." } as Task
  const plan = {
    task: "Add the thing",
    context: "",
    subtasks: [
      {
        id: "s1",
        title: "Implement",
        instructions: "Implement it.",
        acceptance: "It works and its tests pass.",
        files: ["src/thing.ts"],
        dependsOn: [],
        agentId: "coder",
      },
    ],
    verify: "Run the suite.",
  } satisfies TaskPlan
  const subtask = {
    ...plan.subtasks[0],
    status: "done",
    sessionID: "ses_31",
    result: "SUMMARY: implemented",
    error: null,
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
    startedAt: null,
    finishedAt: null,
  } as Subtask
  return { project, task, plan, subtask }
}

test("plan prompt tells the planner Relay appends the pre-verification subtask", () => {
  const { project, task } = jobFixtures()
  const prompt = planPrompt(task, project, 3, "C:/tmp/relay/tsk_31")
  assert.match(prompt, /Relay appends a pre-verification subtask \(id preverify, qa agent\)/)
  assert.match(prompt, /after your subtasks, depending on all of them/)
  assert.match(prompt, /Do not plan a final QA, review, or pre-verification subtask/)
  assert.match(prompt, /must return a structured pass before the final verifier runs/)
  assert.match(
    prompt,
    /Implementation subtasks must add or update tests for the behavior they change/,
  )
})

test("parsePlan with preVerify appends the canonical pre-verification subtask last", () => {
  const plan = parsePlan(
    planBody([
      { id: "s1", title: "One", instructions: "Do one", agent: "coder" },
      { id: "s2", title: "Two", instructions: "Do two", dependsOn: ["s1"], agent: "coder" },
    ]),
    { ...limits, preVerify: true, allowedAgents: ["subagent", "coder", "qa"] },
  )
  assert.deepEqual(
    plan.subtasks.map((item) => item.id),
    ["s1", "s2", PREVERIFY_SUBTASK_ID],
  )
  const preverify = plan.subtasks.at(-1)
  assert.ok(preverify)
  assert.equal(preverify.agentId, "qa")
  assert.deepEqual(preverify.dependsOn, ["s1", "s2"])
  assert.match(preverify.title, /Pre-verify/)
  assert.match(preverify.acceptance, /actually run and pass/)
  const again = withPreverifySubtask(plan)
  assert.deepEqual(
    again.subtasks.map((item) => item.id),
    ["s1", "s2", PREVERIFY_SUBTASK_ID],
  )
})

test("parsePlan with preVerify replaces a planner-authored preverify subtask", () => {
  const plan = parsePlan(
    planBody([
      { id: "s1", title: "One", instructions: "Do one" },
      { id: "preverify", title: "QA pass", instructions: "Check it", dependsOn: ["s1"], agent: "qa" },
      { id: "s2", title: "Two", instructions: "Do two", dependsOn: ["preverify"] },
    ]),
    { ...limits, preVerify: true, allowedAgents: ["subagent", "qa"] },
  )
  assert.deepEqual(
    plan.subtasks.map((item) => item.id),
    ["s1", "s2", PREVERIFY_SUBTASK_ID],
  )
  assert.deepEqual(plan.subtasks.find((item) => item.id === "s2")?.dependsOn, [])
  assert.deepEqual(plan.subtasks.at(-1)?.dependsOn, ["s1", "s2"])
})

test("parsePlan without preVerify keeps the old plan shape", () => {
  const plan = parsePlan(
    planBody([{ id: "s1", title: "One", instructions: "Do one", agent: "qa" }]),
    limits,
  )
  assert.deepEqual(
    plan.subtasks.map((item) => item.id),
    ["s1"],
  )
})

test("fallback plan with preVerify includes the canonical subtask depending on s1", () => {
  const plan = fallbackPlan({ ...limits, preVerify: true })
  assert.deepEqual(
    plan.subtasks.map((item) => item.id),
    ["s1", PREVERIFY_SUBTASK_ID],
  )
  assert.deepEqual(plan.subtasks.at(-1)?.dependsOn, ["s1"])
  assert.equal(plan.subtasks.at(-1)?.agentId, "qa")
})

test("preverify prompt demands real checks, applicable tests, and a structured report", () => {
  const { project, task, plan, subtask } = jobFixtures()
  const prompt = preverifyPrompt(task, project, plan, [subtask], false, "C:/tmp/relay/tsk_31")
  assert.match(prompt, /You are subagent preverify for JOB #31/)
  assert.match(prompt, /Implementation subagent reports:/)
  assert.match(prompt, /Acceptance: It works and its tests pass\./)
  assert.match(prompt, /Run the relevant existing checks yourself/)
  assert.match(prompt, /add or update colocated unit tests/)
  assert.match(prompt, /e2e or visual coverage only where this repository already has such a harness/)
  assert.match(prompt, /register new test files wherever this repository registers tests/)
  assert.match(prompt, /state exactly why in the tests field/)
  assert.match(prompt, /Never weaken, skip, delete, or loosen an existing test/)
  assert.match(prompt, /<<<PREVERIFY_JSON>>>/)
  assert.match(prompt, /"tests": "tests added or updated/)
  assert.doesNotMatch(prompt, /<<<VERIFY_JSON>>>/)
  assert.match(prompt, /Relay never pushes/)

  const retry = preverifyPrompt(
    task,
    project,
    plan,
    [subtask],
    false,
    "C:/tmp/relay/tsk_31",
    "previous gate failed: npm test red",
  )
  assert.match(retry, /previous gate failed: npm test red/)
})

test("parsePreverify passes only a structured pass that reports its tests", () => {
  const pass = parsePreverify(
    `<<<PREVERIFY_JSON>>>${JSON.stringify({
      status: "pass",
      summary: "Suite green.",
      tests: "added src/thing.test.ts",
      issues: [],
    })}<<<END_PREVERIFY_JSON>>>`,
  )
  assert.equal(pass.passed, true)
  assert.equal(pass.tests, "added src/thing.test.ts")
  assert.deepEqual(pass.issues, [])

  const fail = parsePreverify(
    JSON.stringify({
      status: "fail",
      summary: "One case red.",
      tests: "added src/thing.test.ts",
      issues: ["thing.test.ts: expected 1 got 2"],
    }),
  )
  assert.equal(fail.passed, false)
  assert.deepEqual(fail.issues, ["thing.test.ts: expected 1 got 2"])

  const silentTests = parsePreverify(
    JSON.stringify({ status: "pass", summary: "All good." }),
  )
  assert.equal(silentTests.passed, false)
  assert.ok(silentTests.issues.some((issue) => issue.includes("did not report")))

  const blocked = parsePreverify(
    JSON.stringify({ status: "blocked", summary: "Stuck.", tests: "none" }),
  )
  assert.equal(blocked.passed, false)

  const prose = parsePreverify("Everything looks thoroughly tested to me.")
  assert.equal(prose.passed, false)
  assert.equal(prose.tests, "")

  const unknownStatus = parsePreverify(
    JSON.stringify({ status: "banana", summary: "All good.", tests: "added src/thing.test.ts" }),
  )
  assert.equal(unknownStatus.passed, false)

  const missingStatus = parsePreverify(
    JSON.stringify({ summary: "All good.", tests: "added src/thing.test.ts" }),
  )
  assert.equal(missingStatus.passed, false)
})

test("fallback plan uses the title when the brief is empty", () => {
  const fallback = fallbackPlan({ maxSubtasks: 3, title: "Prompt only zebra instruction", brief: "" })
  assert.equal(fallback.subtasks[0]?.instructions, "Prompt only zebra instruction")
  const withBrief = fallbackPlan({ maxSubtasks: 3, title: "Some title", brief: "Do the thing." })
  assert.equal(withBrief.subtasks[0]?.instructions, "Do the thing.")
})
