import test from "node:test"
import assert from "node:assert/strict"
import type { ProjectContext, Subtask, Task, TaskPlan } from "../shared/types"
import {
  fallbackPlan,
  followUpPrompt,
  handoffRule,
  ISSUE_MAX_CHARS,
  mentionLines,
  mentionTokens,
  parseGeneratedTitle,
  parsePlan,
  parsePreverify,
  parseReconBrief,
  parseVerification,
  planPrompt,
  preverifyCorrectivePrompt,
  PLAN_CONTEXT_MAX_CHARS,
  PLAN_VERIFY_MAX_CHARS,
  PREVERIFY_SUBTASK_ID,
  PROJECT_BRIEF_MAX_CHARS,
  PROVISIONAL_TITLE_MAX_CHARS,
  provisionalTitle,
  preverifyPrompt,
  promotedFollowUpPrompt,
  quickFollowUpPrompt,
  quickShotPrompt,
  questionRule,
  reconPrompt,
  REPORTS_BLOCK_MAX_CHARS,
  retrySubtaskPrompt,
  STE100_STYLE_BLOCK,
  SUBTASK_ACCEPTANCE_MAX_CHARS,
  SUBTASK_INSTRUCTIONS_MAX_CHARS,
  SUBTASK_TITLE_MAX_CHARS,
  subtaskPrompt,
  telegramChatPrompt,
  titlePrompt,
  UPSTREAM_RESULT_MAX_CHARS,
  VERIFY_SUMMARY_MAX_CHARS,
  verifyPrompt,
  withPreverifySubtask,
  type VerificationResult,
} from "./prompts"
import { CHAT_ACTION_END, CHAT_ACTION_START } from "./telegram-format"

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

test("project brief cap is 3000 chars and parseReconBrief enforces it", () => {
  assert.equal(PROJECT_BRIEF_MAX_CHARS, 3000)
  const raw = `<<<PROJECT_JSON>>>${JSON.stringify({ brief: "x".repeat(5000) })}<<<END_PROJECT_JSON>>>`
  const brief = parseReconBrief(raw)
  assert.ok(brief)
  assert.ok(brief.length <= PROJECT_BRIEF_MAX_CHARS)
  assert.ok(brief.length <= 3000)
})

test("parsePlan caps context, subtask fields, and verify to their constants", () => {
  const raw = `<<<PLAN_JSON>>>${JSON.stringify({
    task: "Example job",
    context: "c".repeat(5000),
    subtasks: [
      {
        id: "s1",
        title: "t".repeat(500),
        instructions: "i".repeat(5000),
        acceptance: "a".repeat(1000),
        dependsOn: [],
      },
    ],
    verify: "v".repeat(1000),
  })}<<<END_PLAN_JSON>>>`
  const plan = parsePlan(raw, limits)
  assert.ok(plan.context.length <= PLAN_CONTEXT_MAX_CHARS)
  const subtask = plan.subtasks[0]
  assert.ok(subtask)
  assert.ok(subtask.title.length <= SUBTASK_TITLE_MAX_CHARS)
  assert.ok(subtask.instructions.length <= SUBTASK_INSTRUCTIONS_MAX_CHARS)
  assert.ok(subtask.acceptance.length <= SUBTASK_ACCEPTANCE_MAX_CHARS)
  assert.ok(plan.verify)
  assert.ok(plan.verify.length <= PLAN_VERIFY_MAX_CHARS)
})

test("recon and plan prompts contain the STE100 block and numeric limits", () => {
  assert.ok(STE100_STYLE_BLOCK.length < 450)
  assert.match(STE100_STYLE_BLOCK, /ASD-STE100/)
  const recon = reconPrompt("C:/repo")
  assert.ok(recon.includes(STE100_STYLE_BLOCK))
  assert.match(recon, /3000 characters or less/)
  assert.match(recon, /<<<PROJECT_JSON>>>/)
  assert.match(recon, /Do not ask questions/)
  assert.match(recon, /Do not modify files/)

  const { project, task } = jobFixtures()
  const plan = planPrompt(task, project, 3, "C:/tmp/relay/tsk_31")
  assert.ok(plan.includes(STE100_STYLE_BLOCK))
  assert.match(plan, /3000 chars max/)
  assert.ok(plan.includes(`${PROJECT_BRIEF_MAX_CHARS} chars max`))
  assert.ok(plan.includes(`${PLAN_CONTEXT_MAX_CHARS} chars max`))
  assert.ok(plan.includes(`${SUBTASK_TITLE_MAX_CHARS} chars max`))
  assert.ok(plan.includes(`${SUBTASK_INSTRUCTIONS_MAX_CHARS} chars max`))
  assert.ok(plan.includes(`${SUBTASK_ACCEPTANCE_MAX_CHARS} chars max`))
  assert.ok(plan.includes(`${PLAN_VERIFY_MAX_CHARS} chars max`))
  assert.match(plan, /<<<PLAN_JSON>>>/)
  assert.match(plan, /merges the branch into the base branch on success/)
  assert.match(plan, /Relay does not push/)
  assert.match(plan, /OPEN blocker/)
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

test("quick shot prompt sends the brief directly as a regular conversation", () => {
  const prompt = quickShotPrompt(
    { seq: 3, title: "Explain the loop", brief: "Why does login redirect?" },
    "C:/repo",
  )
  assert.match(prompt, /JOB #3/)
  assert.match(prompt, /C:\/repo/)
  assert.match(prompt, /Why does login redirect\?/)
  assert.match(prompt, /edit files/i)
  assert.match(prompt, /Ask a question/)
  assert.doesNotMatch(prompt, /SUMMARY:/)
})

test("quick follow-up prompt keeps the user's text and allows edits", () => {
  const prompt = quickFollowUpPrompt("And why does the cookie expire?")
  assert.match(prompt, /quick follow-up/i)
  assert.match(prompt, /And why does the cookie expire\?/)
  assert.match(prompt, /edit files/)
  assert.doesNotMatch(prompt, /SUMMARY:/)
})

test("telegram chat prompt is read-only prose with snapshot, user text, and one action schema", () => {
  const snapshot = "Relay snapshot\nProject: repo (C:/repo)\nRunner: idle\n#12 running Fix login"
  const userText = "Please fix the login redirect bug and check job 12."
  const prompt = telegramChatPrompt(userText, snapshot, "C:/repo")
  assert.ok(prompt.includes(STE100_STYLE_BLOCK))
  assert.match(prompt, /Relay Telegram assistant/)
  assert.match(prompt, /conversational partner/)
  assert.match(prompt, /C:\/repo/)
  assert.ok(prompt.includes(snapshot))
  assert.ok(prompt.includes(userText))
  assert.match(prompt, /read-only/i)
  assert.match(prompt, /Do not edit files/)
  assert.match(prompt, /Never edit files/)
  assert.match(prompt, /Do not run commands/)
  assert.match(prompt, /Never run commands/)
  assert.match(prompt, /may read files in the repository/i)
  assert.match(prompt, /Answer directly in concise prose/)
  assert.match(prompt, /Relay state ONLY from the snapshot/)
  assert.match(prompt, /Never invent a job seq, status, or count/)
  assert.match(prompt, /\/jobs/)
  assert.match(prompt, /\/job <seq>/)
  assert.match(prompt, /do not claim the work is done/i)
  assert.match(prompt, /exactly one action block/)
  assert.match(prompt, /bot confirms cancel, retry, and delete/)
  assert.match(prompt, /Pure questions and status reads need no block/)
  assert.ok(prompt.includes(CHAT_ACTION_START))
  assert.ok(prompt.includes(CHAT_ACTION_END))
  assert.equal(CHAT_ACTION_START, "<<<RELAY_ACTION_JSON>>>")
  assert.equal(CHAT_ACTION_END, "<<<END_RELAY_ACTION_JSON>>>")
  assert.match(prompt, /"type":"job","title":"\.\.\.","brief":"\.\.\.","startNow":true/)
  assert.match(prompt, /"type":"cancel","seq":0/)
  assert.match(prompt, /"type":"retry","seq":0/)
  assert.match(prompt, /"type":"delete","seq":0/)
  assert.match(prompt, /"type":"followup","seq":0,"text":"\.\.\."/)
  assert.match(prompt, /startNow:true unless/)
  assert.match(prompt, /queue/)
  assert.match(prompt, /later/)
  assert.doesNotMatch(prompt, /SUMMARY:/)
  assert.doesNotMatch(prompt, /CHANGED:/)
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

test("speed rules: size-based split, targeted checks, verifier spot-checks preverify", () => {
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
        files: ["src/a.ts"],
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

  const planText = planPrompt(task, project, 3, "C:/tmp/relay/tsk_7")
  assert.match(planText, /First judge the size of the job/)
  assert.match(planText, /size judgement as the first sentence of context/)
  assert.match(planText, /Keep one subtask when the job is small or sequential/)
  assert.match(planText, /Split a large job across subagents/)
  assert.match(planText, /Prefer one parallel wave of 2 to 4 subtasks/)
  assert.match(planText, /at most 2 levels deep/)
  assert.match(planText, /small final integration subtask/)
  assert.match(planText, /Never plan an investigation-only subtask/)
  assert.match(planText, /non-empty files list/)
  assert.match(planText, /Do not broadly re-explore/)
  assert.doesNotMatch(planText, /Read and search the repository\. Do not edit/)

  const subText = subtaskPrompt(task, project, plan, subtask, [], false, "C:/tmp/relay/tsk_7")
  assert.match(subText, /only the checks relevant to the files you changed/)
  assert.match(subText, /Do not run the full suite unless/)

  const verifyText = verifyPrompt(task, project, plan, [subtask], false, "C:/tmp/relay/tsk_7")
  assert.match(verifyText, /compare the real diff against the brief/)
  assert.match(verifyText, /Do not re-run a passed check unless/)
  assert.doesNotMatch(verifyText, /Inspect the working tree\. Run the relevant checks\./)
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
    /- investigator: Investigator — Read-only investigator: search and read code\. \(read-only\)/,
  )
  assert.match(
    prompt,
    /- subagent: Subagent \(default\) — General-purpose coding subagent\. \(can edit\)/,
  )
  assert.match(prompt, /Set agent to one listed id/)
  assert.match(prompt, /Use subagent if unsure/)
  assert.match(prompt, /Use investigator for read-only checks/)
  assert.match(prompt, /Use coder to implement/)
  assert.match(prompt, /Use qa only for test work in this plan/)
  assert.match(prompt, /Use custom profiles by role text only/)
  assert.match(prompt, /Keep parallel subtasks on disjoint files/)
  assert.match(prompt, /"agent":"subagent"/)
  assert.doesNotMatch(prompt, /"agent": "subagent"/)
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
  assert.doesNotMatch(prompt, /"agent":"subagent"/)
})

test("question jobs plan one answering subtask without repo or split boilerplate", () => {
  const project = {
    path: "C:/repo",
    brief: "A tiny repo.",
    scannedAt: 1,
    reconSessionID: null,
    scanning: false,
    error: null,
  } satisfies ProjectContext
  const question = { seq: 13, title: "Who are you", brief: "who are you" } as Task
  const prompt = planPrompt(question, project, 6, "C:/tmp/relay/tsk_13")
  assert.match(prompt, /JOB #13: Who are you/)
  assert.match(prompt, /Return exactly 1 subtask/)
  assert.doesNotMatch(prompt, /Cached project brief/)
  assert.doesNotMatch(prompt, /Prefer one parallel wave/)
  assert.doesNotMatch(prompt, /Repository:/)

  const code = { seq: 14, title: "Fix login", brief: "fix the login bug" } as Task
  const codePrompt = planPrompt(code, project, 6, "C:/tmp/relay/tsk_14")
  assert.match(codePrompt, /Cached project brief/)
  assert.match(codePrompt, /Prefer one parallel wave/)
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
  assert.match(prompt, /Relay adds preverify after your subtasks/)
  assert.match(prompt, /do not plan a QA or review subtask/)
  assert.match(
    prompt,
    /Implementation subtasks must add or update tests for changed behavior/,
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
  assert.match(prompt, /"tests":"tests added or updated/)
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
  assert.equal(missingStatus.structured, false)
  assert.ok(missingStatus.issues.some((issue) => issue.includes("did not return a structured")))
})

test("parsePreverify accepts pass aliases and a true passed field", () => {
  for (const status of ["pass", "passed", "ok", "success", "PASS"]) {
    const result = parsePreverify(
      JSON.stringify({ status, summary: "Suite green.", tests: "added src/thing.test.ts" }),
    )
    assert.equal(result.passed, true, status)
    assert.equal(result.structured, true, status)
    assert.equal(result.tests, "added src/thing.test.ts", status)
  }
  const passedField = parsePreverify(
    JSON.stringify({ passed: true, summary: "Suite green.", tests: "added src/thing.test.ts" }),
  )
  assert.equal(passedField.passed, true)
  assert.equal(passedField.structured, true)
  const falseField = parsePreverify(
    JSON.stringify({
      status: "pass",
      passed: false,
      summary: "Suite green.",
      tests: "added src/thing.test.ts",
    }),
  )
  assert.equal(falseField.passed, false)
})

test("parsePreverify accepts tests as a list and coverage as an alias", () => {
  const list = parsePreverify(
    JSON.stringify({
      status: "ok",
      summary: "Suite green.",
      tests: ["added src/a.test.ts", "updated src/b.test.ts"],
    }),
  )
  assert.equal(list.passed, true)
  assert.equal(list.tests, "added src/a.test.ts, updated src/b.test.ts")

  const coverage = parsePreverify(
    JSON.stringify({ status: "success", summary: "Suite green.", coverage: "ran src/a.test.ts" }),
  )
  assert.equal(coverage.passed, true)
  assert.equal(coverage.tests, "ran src/a.test.ts")

  const coverageList = parsePreverify(
    `<<<VERIFY_JSON>>>${JSON.stringify({
      passed: true,
      summary: "Suite green.",
      coverage: ["ran src/a.test.ts", "ran src/b.test.ts"],
    })}<<<END_VERIFY_JSON>>>`,
  )
  assert.equal(coverageList.passed, true)
  assert.equal(coverageList.structured, true)
  assert.equal(coverageList.tests, "ran src/a.test.ts, ran src/b.test.ts")
})

test("parsePreverify uses the last valid PREVERIFY_JSON or VERIFY_JSON block", () => {
  const failBlock = `<<<PREVERIFY_JSON>>>${JSON.stringify({
    status: "fail",
    summary: "Red.",
    tests: "added src/a.test.ts",
    issues: ["a.test.ts failed"],
  })}<<<END_PREVERIFY_JSON>>>`
  const verifyPassBlock = `<<<VERIFY_JSON>>>${JSON.stringify({
    status: "pass",
    summary: "Green.",
    tests: "added src/b.test.ts",
  })}<<<END_VERIFY_JSON>>>`
  const lastVerifyWins = parsePreverify(`${failBlock}\n${verifyPassBlock}`)
  assert.equal(lastVerifyWins.passed, true)
  assert.equal(lastVerifyWins.tests, "added src/b.test.ts")
  assert.equal(lastVerifyWins.structured, true)

  const lastPreverifyWins = parsePreverify(`${verifyPassBlock}\n${failBlock}`)
  assert.equal(lastPreverifyWins.passed, false)

  const firstPassBlock = `<<<PREVERIFY_JSON>>>${JSON.stringify({
    status: "pass",
    summary: "Green.",
    tests: "added src/first.test.ts",
  })}<<<END_PREVERIFY_JSON>>>`
  const invalidLastBlock = `<<<PREVERIFY_JSON>>>{not json}<<<END_PREVERIFY_JSON>>>`
  const earlierValid = parsePreverify(`${firstPassBlock}\n${invalidLastBlock}`)
  assert.equal(earlierValid.passed, true)
  assert.equal(earlierValid.tests, "added src/first.test.ts")
})

test("parsePreverify fails closed for bad statuses, empty tests, and prose", () => {
  for (const status of ["fail", "failed", "blocked", "banana"]) {
    const result = parsePreverify(
      JSON.stringify({ status, summary: "Done.", tests: "added src/a.test.ts" }),
    )
    assert.equal(result.passed, false, status)
    assert.equal(result.structured, true, status)
  }
  for (const tests of ["", "   ", []]) {
    const result = parsePreverify(JSON.stringify({ status: "pass", summary: "Green.", tests }))
    assert.equal(result.passed, false, JSON.stringify(tests))
    assert.ok(result.issues.some((issue) => issue.includes("did not report")))
  }
  const blankList = parsePreverify(
    JSON.stringify({ status: "passed", summary: "Green.", tests: ["", "  "] }),
  )
  assert.equal(blankList.passed, false)

  const prose = parsePreverify("SUMMARY: all tests pass\nVERIFY: npm test green")
  assert.equal(prose.passed, false)
  assert.equal(prose.structured, false)

  const incidentalJson = parsePreverify(
    'SUMMARY: all tests pass\n```json\n{"total":12,"durationMs":40}\n```',
  )
  assert.equal(incidentalJson.passed, false)
  assert.equal(incidentalJson.structured, false)
  assert.ok(incidentalJson.issues.some((issue) => issue.includes("did not return a structured")))
  assert.equal(prose.tests, "")
  assert.ok(prose.issues.some((issue) => issue.includes("did not return a structured")))

  const delimited = parsePreverify(
    `<<<PREVERIFY_JSON>>>${JSON.stringify({ status: "ok", tests: "added src/a.test.ts" })}<<<END_PREVERIFY_JSON>>>`,
  )
  assert.equal(delimited.passed, true)
  assert.equal(delimited.structured, true)
})

test("follow-up prompt for preverify demands PREVERIFY_JSON and drops SUMMARY lines", () => {
  const prompt = followUpPrompt(
    { seq: 68, title: "Fix pre-verifier" },
    { id: "preverify", title: "Pre-verify and cover with tests" },
    "Fix the failing gate.",
  )
  assert.match(prompt, /JOB #68/)
  assert.match(prompt, /subtask preverify/)
  assert.match(prompt, /Fix the failing gate\./)
  assert.match(prompt, /Return only this delimited JSON/)
  assert.match(prompt, /<<<PREVERIFY_JSON>>>/)
  assert.match(prompt, /"status":"pass"/)
  assert.match(prompt, /"tests":/)
  assert.match(prompt, /<<<END_PREVERIFY_JSON>>>/)
  assert.doesNotMatch(prompt, /SUMMARY:/)
  assert.doesNotMatch(prompt, /CHANGED:/)
  assert.doesNotMatch(prompt, /VERIFY: commands/)
  assert.doesNotMatch(prompt, /OPEN: anything/)

  const ordinary = followUpPrompt(
    { seq: 68, title: "Fix pre-verifier" },
    { id: "s1", title: "Harden parser" },
    "Fix the failing gate.",
  )
  assert.match(ordinary, /SUMMARY: what you changed/)
  assert.match(ordinary, /CHANGED: comma-separated paths/)
  assert.doesNotMatch(ordinary, /<<<PREVERIFY_JSON>>>/)
})

test("corrective preverify prompt demands only PREVERIFY_JSON and forbids edits and new checks", () => {
  const prompt = preverifyCorrectivePrompt()
  assert.match(prompt, /corrective/)
  assert.match(prompt, /Return only this delimited JSON/)
  assert.match(prompt, /Return only the PREVERIFY_JSON block/)
  assert.match(prompt, /<<<PREVERIFY_JSON>>>/)
  assert.match(prompt, /"status":"pass"/)
  assert.match(prompt, /"summary":/)
  assert.match(prompt, /"tests":/)
  assert.match(prompt, /"issues":/)
  assert.match(prompt, /<<<END_PREVERIFY_JSON>>>/)
  assert.match(prompt, /Do not edit files/)
  assert.match(prompt, /Do not run new checks/)
  assert.match(prompt, /Do not add tests/)
  assert.match(prompt, /Do not change code/)
  assert.doesNotMatch(prompt, /SUMMARY:/)
  assert.doesNotMatch(prompt, /CHANGED:/)
  assert.doesNotMatch(prompt, /<<<VERIFY_JSON>>>/)
})

test("parsePreverify scans the full text, not the last text chunk alone", () => {
  const block = `<<<PREVERIFY_JSON>>>${JSON.stringify({
    status: "pass",
    summary: "Suite green.",
    tests: "added src/thing.test.ts",
    issues: [],
  })}<<<END_PREVERIFY_JSON>>>`
  const fullText = `${"x".repeat(7000)}\n${block}\nAll checks look good.`
  const result = parsePreverify(fullText)
  assert.equal(result.passed, true)
  assert.equal(result.structured, true)
  assert.equal(result.tests, "added src/thing.test.ts")
  const lastOnly = parsePreverify("All checks look good.")
  assert.equal(lastOnly.passed, false)
  assert.equal(lastOnly.structured, false)
})

test("fallback plan uses the title when the brief is empty", () => {
  const fallback = fallbackPlan({ maxSubtasks: 3, title: "Prompt only zebra instruction", brief: "" })
  assert.equal(fallback.subtasks[0]?.instructions, "Prompt only zebra instruction")
  const withBrief = fallbackPlan({ maxSubtasks: 3, title: "Some title", brief: "Do the thing." })
  assert.equal(withBrief.subtasks[0]?.instructions, "Do the thing.")
})

test("subtask prompt caps a long upstream result, legacy brief, and plan context", () => {
  const { project, task, plan, subtask } = jobFixtures()
  const longProject = { ...project, brief: "B".repeat(5000) }
  const longPlan = {
    ...plan,
    context: "C".repeat(5000),
    subtasks: [
      ...plan.subtasks,
      {
        id: "s2",
        title: "Second",
        instructions: "Do second.",
        acceptance: "Second works.",
        files: [],
        dependsOn: ["s1"],
        agentId: null,
      },
    ],
  } satisfies TaskPlan
  const current = {
    ...subtask,
    id: "s2",
    title: "Second",
    instructions: "Do second.",
    acceptance: "Second works.",
    files: [],
    status: "running",
    result: null,
  } as Subtask
  const upstream = {
    ...subtask,
    id: "s1",
    result: "U".repeat(20000),
    error: null,
    status: "done",
  } as Subtask
  const prompt = subtaskPrompt(task, longProject, longPlan, current, [upstream], false, "C:/tmp/relay/tsk_41")
  assert.ok(!prompt.includes("U".repeat(2000)))
  assert.ok(!prompt.includes("B".repeat(PROJECT_BRIEF_MAX_CHARS + 1)))
  assert.ok(!prompt.includes("C".repeat(PLAN_CONTEXT_MAX_CHARS + 1)))
  assert.ok(prompt.length < 9000, `prompt length ${prompt.length}`)
  assert.ok(prompt.includes(STE100_STYLE_BLOCK))
  assert.match(prompt, /500 characters or less/)
  assert.match(prompt, /one short sentence for each line/)
  assert.match(prompt, /SUMMARY: what you changed/)
  assert.ok(
    prompt.includes(
      `### s1 — Implement\nStatus: done\n${"U".repeat(UPSTREAM_RESULT_MAX_CHARS - 1)}…`,
    ),
  )
})

test("preverify and verify prompts cap each long subagent result and the legacy brief", () => {
  const { project, task, plan, subtask } = jobFixtures()
  const longProject = { ...project, brief: "B".repeat(5000) }
  const items = ["s1", "s2", "s3"].map(
    (id) =>
      ({
        ...subtask,
        id,
        title: `Step ${id}`,
        result: "V".repeat(10000),
        error: null,
        status: "done",
      }) as Subtask,
  )
  const longPlan = { ...plan, context: "C".repeat(5000), verify: "W".repeat(5000) }
  const preverify = preverifyPrompt(task, longProject, longPlan, items, false, "C:/tmp/relay/tsk_42")
  assert.ok(!preverify.includes("V".repeat(2000)))
  assert.ok(!preverify.includes("B".repeat(PROJECT_BRIEF_MAX_CHARS + 1)))
  assert.ok(!preverify.includes("C".repeat(PLAN_CONTEXT_MAX_CHARS + 1)))
  assert.ok(!preverify.includes("W".repeat(300)))
  assert.ok(preverify.includes(STE100_STYLE_BLOCK))
  assert.ok(preverify.includes(`${VERIFY_SUMMARY_MAX_CHARS} chars max`))
  assert.ok(preverify.includes(`${ISSUE_MAX_CHARS} chars max`))

  const verify = verifyPrompt(task, longProject, longPlan, items, false, "C:/tmp/relay/tsk_42")
  assert.ok(!verify.includes("V".repeat(2000)))
  assert.ok(!verify.includes("B".repeat(PROJECT_BRIEF_MAX_CHARS + 1)))
  assert.ok(!verify.includes("C".repeat(PLAN_CONTEXT_MAX_CHARS + 1)))
  assert.ok(!verify.includes("W".repeat(300)))
  assert.ok(verify.includes(STE100_STYLE_BLOCK))
  assert.ok(verify.includes(`${VERIFY_SUMMARY_MAX_CHARS} chars max`))
  assert.ok(verify.includes(`${ISSUE_MAX_CHARS} chars max`))
  assert.match(verify, /<<<VERIFY_JSON>>>/)
  assert.match(preverify, /<<<PREVERIFY_JSON>>>/)
})

test("subtask prompt passes plan context instead of repeating the cached brief", () => {
  const { project, task, plan, subtask } = jobFixtures()
  const longProject = { ...project, brief: "B".repeat(5000) }
  const withContext = { ...plan, context: "C".repeat(1000) }
  const prompt = subtaskPrompt(task, longProject, withContext, subtask, [], false, "C:/tmp/relay/tsk_50")
  assert.match(prompt, new RegExp(`Plan context \\(${PLAN_CONTEXT_MAX_CHARS} chars max\\):`))
  assert.doesNotMatch(prompt, /Cached project brief/)
  assert.ok(!prompt.includes("B".repeat(100)))
  assert.ok(prompt.indexOf("You are subagent s1") > prompt.indexOf("Overall job brief:"))

  const fallback = subtaskPrompt(task, longProject, plan, subtask, [], false, "C:/tmp/relay/tsk_50")
  assert.match(fallback, new RegExp(`Cached project brief \\(${PROJECT_BRIEF_MAX_CHARS} chars max\\):`))
  assert.ok(fallback.includes("B".repeat(2000)))
})

test("verify prompt caps the total embedded reports block", () => {
  const { project, task, plan, subtask } = jobFixtures()
  const withContext = { ...plan, context: "Distilled context." }
  const items = ["s1", "s2", "s3", "s4", "s5", "s6"].map(
    (id) =>
      ({
        ...subtask,
        id,
        title: `Step ${id}`,
        result: "V".repeat(UPSTREAM_RESULT_MAX_CHARS),
        error: null,
        status: "done",
      }) as Subtask,
  )
  const verify = verifyPrompt(task, project, withContext, items, false, "C:/tmp/relay/tsk_51")
  assert.ok(verify.includes("Step s1"))
  assert.ok(!verify.includes("Step s6"))
  assert.match(verify, /subtask report\(s\) omitted to save context/)
  assert.ok(verify.length < REPORTS_BLOCK_MAX_CHARS + 9000)

  const small = verifyPrompt(task, project, withContext, [subtask], false, "C:/tmp/relay/tsk_51")
  assert.ok(small.includes("SUMMARY: implemented"))
  assert.doesNotMatch(small, /omitted to save context/)
})

test("parseVerification and parsePreverify cap summary and each issue", () => {
  const verification = parseVerification(
    `<<<VERIFY_JSON>>>${JSON.stringify({
      status: "pass",
      summary: "s".repeat(5000),
      issues: ["i".repeat(1000), "short issue"],
    })}<<<END_VERIFY_JSON>>>`,
  )
  assert.equal(verification.passed, true)
  assert.ok(verification.summary.length <= VERIFY_SUMMARY_MAX_CHARS)
  const firstIssue = verification.issues[0]
  assert.ok(firstIssue)
  assert.ok(firstIssue.length <= ISSUE_MAX_CHARS)
  assert.equal(verification.issues[1], "short issue")

  const preverify = parsePreverify(
    `<<<PREVERIFY_JSON>>>${JSON.stringify({
      status: "pass",
      summary: "p".repeat(5000),
      tests: "added src/thing.test.ts",
      issues: ["j".repeat(1000)],
    })}<<<END_PREVERIFY_JSON>>>`,
  )
  assert.equal(preverify.passed, true)
  assert.equal(preverify.tests, "added src/thing.test.ts")
  assert.ok(preverify.summary.length <= VERIFY_SUMMARY_MAX_CHARS)
  const preverifyIssue = preverify.issues[0]
  assert.ok(preverifyIssue)
  assert.ok(preverifyIssue.length <= ISSUE_MAX_CHARS)

  const unstructured = parseVerification("x".repeat(5000))
  assert.equal(unstructured.passed, false)
  assert.ok(unstructured.summary.length <= VERIFY_SUMMARY_MAX_CHARS)
  const unstructuredPreverify = parsePreverify("y".repeat(5000))
  assert.equal(unstructuredPreverify.passed, false)
  assert.ok(unstructuredPreverify.summary.length <= VERIFY_SUMMARY_MAX_CHARS)
})

test("retry, follow-up, promoted, and quick prompts carry STE100 and caps", () => {
  const { task, subtask } = jobFixtures()
  const retry = retrySubtaskPrompt(task, { ...subtask, error: "E".repeat(20000) }, false)
  assert.ok(retry.includes(STE100_STYLE_BLOCK))
  assert.ok(!retry.includes("E".repeat(2000)))
  assert.match(retry, /500 characters or less/)

  const followUp = followUpPrompt(task, subtask, "Adjust the check.", false)
  assert.ok(followUp.includes(STE100_STYLE_BLOCK))
  assert.match(followUp, /500 characters or less/)
  assert.match(followUp, /SUMMARY: what you changed/)

  const promoted = promotedFollowUpPrompt(
    task,
    { id: "q1", title: "Quick shot", result: "Q".repeat(20000) },
    "Now do it.",
    false,
    undefined,
    [{ text: "T".repeat(20000), result: "R".repeat(20000) }],
  )
  assert.ok(promoted.includes(STE100_STYLE_BLOCK))
  assert.ok(!promoted.includes("Q".repeat(2000)))
  assert.ok(!promoted.includes("T".repeat(2000)))
  assert.ok(!promoted.includes("R".repeat(2000)))
  assert.match(promoted, /500 characters or less/)

  const quickShot = quickShotPrompt(task, "C:/repo")
  assert.ok(quickShot.includes(STE100_STYLE_BLOCK))
  assert.doesNotMatch(quickShot, /SUMMARY:/)
  const quickFollowUp = quickFollowUpPrompt("And why?")
  assert.ok(quickFollowUp.includes(STE100_STYLE_BLOCK))
  assert.doesNotMatch(quickFollowUp, /SUMMARY:/)
})

test("mention tokens are distinct and come from title and brief", () => {
  assert.deepEqual(
    mentionTokens({
      title: "Use @impeccable at start",
      brief: "Also @coder and @impeccable again. Mail user@example.com. Use @fresh-start.",
    }),
    ["@impeccable", "@coder", "@fresh-start"],
  )
  assert.deepEqual(mentionLines({ title: "Plain title", brief: "Plain brief." }), [])
})

test("mention tokens come from a title start, a paren, and a new line in a brief", () => {
  assert.deepEqual(
    mentionTokens({
      title: "@impeccable fix the header",
      brief: "Use (@coder), then @plan: split it.\nThen @init, done.",
    }),
    ["@impeccable", "@coder", "@plan", "@init"],
  )
})

test("mention tokens strip a trailing separator and skip a lone or hyphen led at sign", () => {
  assert.deepEqual(
    mentionTokens({
      title: "Run @coder- now",
      brief: "A lone @ sign. A bad @-token. A path @coder/run.",
    }),
    ["@coder", "@coder/run"],
  )
  assert.deepEqual(mentionTokens({ title: "Mail a@b.com", brief: "No control here." }), [])
})

test("plan, subtask, and quick prompts show mention lines after job text", () => {
  const { project, task, plan, subtask } = jobFixtures()
  const mentioned = {
    ...task,
    title: "Add the thing @impeccable",
    brief: "Do it with @coder. Repeat @coder.",
  }
  const prompts = [
    planPrompt(mentioned, project, 3, "C:/tmp/relay/tsk_31"),
    subtaskPrompt(mentioned, project, plan, subtask, [], false, "C:/tmp/relay/tsk_31"),
    quickShotPrompt(
      { seq: mentioned.seq, title: mentioned.title, brief: mentioned.brief },
      "C:/repo",
    ),
    retrySubtaskPrompt(mentioned, subtask),
  ]
  for (const prompt of prompts) {
    assert.match(prompt, /Named controls:/)
    assert.match(prompt, /- Load and follow the @impeccable control\./)
    assert.match(prompt, /- Load and follow the @coder control\./)
    assert.equal(prompt.split("- Load and follow the @coder control.").length - 1, 1)
    assert.ok(prompt.indexOf(mentioned.brief) < prompt.indexOf("Named controls:"))
  }

  const plain = { ...task, title: "Add the thing", brief: "Do it." }
  const plainPrompts = [
    planPrompt(plain, project, 3, "C:/tmp/relay/tsk_31"),
    subtaskPrompt(plain, project, plan, subtask, [], false, "C:/tmp/relay/tsk_31"),
    quickShotPrompt({ seq: plain.seq, title: plain.title, brief: plain.brief }, "C:/repo"),
    retrySubtaskPrompt(plain, subtask),
  ]
  for (const prompt of plainPrompts) {
    assert.doesNotMatch(prompt, /Named controls:/)
    assert.doesNotMatch(prompt, /Load and follow/)
  }
})

test("parseGeneratedTitle uses the first non-empty model line", () => {
  assert.equal(
    parseGeneratedTitle("\n\n  Fix the login redirect  \nSecond line", "Brief first line"),
    "Fix the login redirect",
  )
})

test("parseGeneratedTitle falls back to the first non-empty brief line for empty model text", () => {
  assert.equal(parseGeneratedTitle("", "\n\nBrief first line\nSecond line"), "Brief first line")
  assert.equal(parseGeneratedTitle("  \n\t\n", "\n  Brief first line  \nSecond line"), "Brief first line")
})

test("parseGeneratedTitle removes surrounding quotes and backticks", () => {
  assert.equal(parseGeneratedTitle('"Fix the login"', "Brief"), "Fix the login")
  assert.equal(parseGeneratedTitle("'Fix the login'", "Brief"), "Fix the login")
  assert.equal(parseGeneratedTitle("`Fix the login`", "Brief"), "Fix the login")
  assert.equal(parseGeneratedTitle("```Fix the login```", "Brief"), "Fix the login")
})

test("provisionalTitle uses the first brief line capped at 60 characters", () => {
  assert.equal(provisionalTitle("  Fix the login redirect\nMore text"), "Fix the login redirect")
  assert.equal(provisionalTitle("\n\n"), "")
  const long = provisionalTitle("x".repeat(200))
  assert.equal(long.length, PROVISIONAL_TITLE_MAX_CHARS)
  assert.equal(long, `${"x".repeat(PROVISIONAL_TITLE_MAX_CHARS - 1)}…`)
})

test("parseGeneratedTitle limits the result to 120 characters", () => {
  const parsed = parseGeneratedTitle("x".repeat(200), "Brief")
  assert.equal(parsed.length, 120)
  assert.equal(parsed, "x".repeat(120))
  const fallback = parseGeneratedTitle("", "y".repeat(200))
  assert.equal(fallback.length, 120)
  assert.equal(fallback, "y".repeat(120))
})

test("titlePrompt asks for one line within 120 characters and caps prompt text at 4000 characters", () => {
  const prompt = titlePrompt("Fix the login redirect\nAdd a test.")
  assert.match(prompt, /one title line/)
  assert.match(prompt, /120 characters/)
  assert.match(prompt, /4000 characters/)
  assert.match(prompt, /Fix the login redirect/)
  const longPrompt = titlePrompt("z".repeat(5000))
  assert.ok(!longPrompt.includes("z".repeat(4001)))
})
