import test from "node:test"
import assert from "node:assert/strict"
import type { ProjectContext, Subtask, Task, TaskPlan } from "../shared/types"
import {
  followUpPrompt,
  handoffRule,
  parsePlan,
  parseReconBrief,
  parseVerification,
  planPrompt,
  promotedFollowUpPrompt,
  quickFollowUpPrompt,
  quickShotPrompt,
  questionRule,
  subtaskPrompt,
  verifyPrompt,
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
