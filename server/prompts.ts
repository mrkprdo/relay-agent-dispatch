import type {
  AgentCatalogEntry,
  FollowUp,
  PlanSubtask,
  ProjectContext,
  ResolvedAgentProfile,
  Subtask,
  Task,
  TaskAttachment,
  TaskPlan,
} from "../shared/types"
import { normalizeAgentID } from "../shared/agents"
import { formatBytes } from "./attachments"
import { CHAT_ACTION_END, CHAT_ACTION_START } from "./telegram-format"
import {
  verificationScopeLines,
  type VerificationScope,
} from "./verification-scope"

export type SubtaskAgentInfo = Pick<ResolvedAgentProfile, "id" | "label" | "role" | "readOnly">

export const PROJECT_BRIEF_MAX_CHARS = 3000
export const PLAN_CONTEXT_MAX_CHARS = 2400
export const REPORTS_BLOCK_MAX_CHARS = 4800
export const SUBTASK_TITLE_MAX_CHARS = 100
export const SUBTASK_INSTRUCTIONS_MAX_CHARS = 1600
export const SUBTASK_ACCEPTANCE_MAX_CHARS = 200
export const PLAN_VERIFY_MAX_CHARS = 240
export const VERIFY_SUMMARY_MAX_CHARS = 600
export const ISSUE_MAX_CHARS = 240
export const UPSTREAM_RESULT_MAX_CHARS = 1600
export const RESULT_MAX_CHARS = 6000
export const TASK_TITLE_MAX_CHARS = 120
export const TITLE_PROMPT_BRIEF_MAX_CHARS = 4000
const REPORT_MAX_CHARS = 500
const CONTEXT_RULES = [
  "Use the Read tool for targeted file reads. Do not read image or binary files.",
  "Do not repeat a check that already passed.",
  "Do not write temporary debug scripts or debug unrelated tooling.",
]

export function jobText(task: Pick<Task, "title" | "brief">): string {
  return task.brief.trim() ? task.brief : task.title
}

export function titlePrompt(brief: string): string {
  return [
    "Give one short title for the job prompt text below.",
    "Give one title line only. Give no quotes. Give no markdown.",
    `Limit the title to ${TASK_TITLE_MAX_CHARS} characters or less.`,
    `Use at most ${TITLE_PROMPT_BRIEF_MAX_CHARS} characters of the prompt text below.`,
    "",
    "Prompt text:",
    summarize(brief, TITLE_PROMPT_BRIEF_MAX_CHARS),
  ].join("\n")
}

function cleanGeneratedTitle(value: string): string {
  let clean = value.trim()
  for (;;) {
    clean = clean.trim()
    if (clean.length < 2) break
    const first = clean[0]
    const last = clean[clean.length - 1]
    const quoted =
      (first === '"' && last === '"') ||
      (first === "'" && last === "'") ||
      (first === "`" && last === "`")
    if (!quoted) break
    clean = clean.slice(1, -1)
  }
  return clean.trim().slice(0, TASK_TITLE_MAX_CHARS)
}

function firstNonEmptyLine(text: string): string {
  for (const line of text.split(/\r?\n/)) {
    if (line.trim()) return line
  }
  return ""
}

export function parseGeneratedTitle(raw: string, brief: string): string {
  const fromModel = cleanGeneratedTitle(firstNonEmptyLine(raw))
  if (fromModel) return fromModel
  return cleanGeneratedTitle(firstNonEmptyLine(brief))
}

export const PROVISIONAL_TITLE_MAX_CHARS = 60

export function provisionalTitle(brief: string): string {
  return summarize(firstNonEmptyLine(brief), PROVISIONAL_TITLE_MAX_CHARS)
}

function agentPromptLines(agent: SubtaskAgentInfo | undefined): string[] {
  if (!agent) return []
  return [
    `Agent: ${agent.label} (${agent.id}) — ${agent.role}`,
    agent.readOnly
      ? "Read-only: report findings only; do not edit files or run mutating commands."
      : "You may edit files and run commands for this subtask.",
  ]
}

function cappedResultText(item: Pick<Subtask, "result" | "error">): string {
  const raw = item.result?.trim() || item.error?.trim() || "No result text."
  return summarize(raw, UPSTREAM_RESULT_MAX_CHARS)
}

function formatResultBlock(item: Subtask, includeAcceptance = false): string {
  return [
    `### ${item.id} — ${item.title}`,
    ...(includeAcceptance
      ? [
          `Acceptance: ${summarize(item.acceptance || "none stated", SUBTASK_ACCEPTANCE_MAX_CHARS)}`,
        ]
      : []),
    `Status: ${item.status}`,
    cappedResultText(item),
  ].join("\n")
}

function sharedContextLines(project: ProjectContext, plan: TaskPlan): string[] {
  const context = plan.context?.trim() ?? ""
  if (!context) {
    return [
      `Cached project brief (${PROJECT_BRIEF_MAX_CHARS} chars max):`,
      summarize(project.brief, PROJECT_BRIEF_MAX_CHARS),
      "",
    ]
  }
  return [
    `Plan context (${PLAN_CONTEXT_MAX_CHARS} chars max):`,
    summarize(context, PLAN_CONTEXT_MAX_CHARS),
    "",
  ]
}

function formatReportsBlock(items: Subtask[], includeAcceptance = false): string {
  const blocks = items.map((item) => formatResultBlock(item, includeAcceptance))
  const kept: string[] = []
  let length = 0
  for (const block of blocks) {
    const extra = kept.length === 0 ? block.length : block.length + 2
    if (kept.length > 0 && length + extra > REPORTS_BLOCK_MAX_CHARS) break
    kept.push(block)
    length += extra
  }
  const omitted = blocks.length - kept.length
  if (omitted === 0) return kept.join("\n\n")
  const note = `… ${omitted} subtask report(s) omitted to save context. Inspect the working tree for their changes.`
  return kept.length === 0 ? note : [...kept, note].join("\n\n")
}

function reportLines(lead = "When finished, reply with a short report in this shape:"): string[] {
  return [
    lead,
    `Keep the report at ${REPORT_MAX_CHARS} characters or less.`,
    "Give one short sentence for each line.",
    "SUMMARY: what you changed",
    "CHANGED: comma-separated paths",
    "VERIFY: commands or checks run and their result",
    "OPEN: anything unfinished or risky, or 'none'",
  ]
}

function availableSubagentsLines(catalog: AgentCatalogEntry[]): string[] {
  return [
    "",
    "Available subagents:",
    ...catalog.map(
      (entry) =>
        `- ${entry.id}: ${entry.name} — ${entry.role} (${entry.readOnly ? "read-only" : "can edit"})`,
    ),
    "- Set agent to one listed id.",
    "- Use subagent if unsure.",
    "- Use investigator for read-only checks.",
    "- Use coder to implement.",
    "- Use qa only for test work in this plan.",
    "- Use custom profiles by role text only.",
  ]
}

const PLAN_START = "<<<PLAN_JSON>>>"
const PLAN_END = "<<<END_PLAN_JSON>>>"
const RECON_START = "<<<PROJECT_JSON>>>"
const RECON_END = "<<<END_PROJECT_JSON>>>"
const VERIFY_START = "<<<VERIFY_JSON>>>"
const VERIFY_END = "<<<END_VERIFY_JSON>>>"
const PREVERIFY_START = "<<<PREVERIFY_JSON>>>"
const PREVERIFY_END = "<<<END_PREVERIFY_JSON>>>"
export const PREVERIFY_SUBTASK_ID = "preverify"

export function questionRule(allowQuestions: boolean): string {
  return allowQuestions
    ? "- If a decision only the user can make blocks you, ask one focused question and wait for the answer. Otherwise make the most reasonable decision and note it under OPEN."
    : "- Do not ask questions. Make reasonable decisions and note them."
}

export function attachmentLines(attachments: TaskAttachment[] | undefined): string[] {
  if (!attachments || attachments.length === 0) return []
  return [
    "Attachments provided with this request (attached to this prompt):",
    ...attachments.map(
      (attachment) => `- ${attachment.name} (${attachment.mime}, ${formatBytes(attachment.size)})`,
    ),
    "Treat them as input for this job and refer to them by name.",
    "",
  ]
}

export function mentionTokens(task: Pick<Task, "title" | "brief">): string[] {
  const tokens: string[] = []
  const seen = new Set<string>()
  for (const text of [task.title, task.brief]) {
    for (const match of text.matchAll(/(?<![A-Za-z0-9_.-])@([A-Za-z0-9_][A-Za-z0-9_.\-/]*)/g)) {
      const id = match[1]?.replace(/[.\-/]+$/, "")
      if (!id) continue
      const token = `@${id}`
      if (seen.has(token)) continue
      seen.add(token)
      tokens.push(token)
    }
  }
  return tokens
}

export function mentionLines(task: Pick<Task, "title" | "brief">): string[] {
  const tokens = mentionTokens(task)
  if (tokens.length === 0) return []
  return [
    "Named controls:",
    ...tokens.map((token) => `- Load and follow the ${token} control.`),
  ]
}

export function reconPrompt(projectPath: string): string {
  return [
    `Inspect the repository at ${projectPath}.`,
    "Do not modify files. Do not run mutating commands.",
    "Do not ask questions. Record assumptions in the brief.",
    "",
    "Write a short project brief for later prompts.",
    "Read the README, manifests, config, entry points, and source files.",
    "Check tests. Give the real test commands.",
    "Cover in one line each: stack, main paths, conventions, install/build/test commands, risk areas.",
    `Keep the brief at ${PROJECT_BRIEF_MAX_CHARS} characters or less. Use no marketing language.`,
    "",
    "Return only this delimited JSON, with no prose outside the delimiters:",
    RECON_START,
    '{"brief":"..."}',
    RECON_END,
  ].join("\n")
}

const CODE_INTENT_PATTERN =
  /```|@[A-Za-z0-9_]|\b(?:add|api|bug|build|change|class|code|component|config|create|db|delete|deploy|edit|endpoint|error|feature|file|fix|function|implement|install|issue|log|make|migrate|module|move|package|page|patch|perf|refactor|release|remove|rename|replace|route|screen|script|server|setup|style|test|type|ui|update|upgrade|write)\b|[A-Za-z0-9_-]+\.[A-Za-z0-9]{1,5}\b/i
const QUESTION_START_PATTERN =
  /^(?:who|what|when|where|why|how|which|explain|describe|summari[sz]e|tell me)\b/i

function isQuestionJob(
  task: Pick<Task, "title" | "brief" | "attachments">,
): boolean {
  if ((task.attachments?.length ?? 0) > 0) return false
  const text = jobText(task).trim()
  if (text.length > 200) return false
  if (CODE_INTENT_PATTERN.test(`${task.title}\n${text}`)) return false
  return /\?\s*$/.test(text) || QUESTION_START_PATTERN.test(text)
}

function questionPlanPrompt(task: Task, catalog?: AgentCatalogEntry[]): string {
  return [
    `JOB #${task.seq}: ${task.title}`,
    "Brief:",
    jobText(task),
    ...mentionLines(task),
    "",
    "This job is a question. Return exactly 1 subtask that answers it.",
    ...(catalog ? availableSubagentsLines(catalog) : []),
    "",
    "Return only this delimited JSON, with no prose outside the delimiters:",
    PLAN_START,
    JSON.stringify({
      task: "restated goal",
      context: "Question job: answer directly. Read the repository only if the answer needs repo facts.",
      subtasks: [
        {
          id: "s1",
          title: `short imperative title (${SUBTASK_TITLE_MAX_CHARS} chars max)`,
          instructions: `answer the question, with exact files to read when needed (${SUBTASK_INSTRUCTIONS_MAX_CHARS} chars max)`,
          files: [],
          acceptance: `the question is answered (${SUBTASK_ACCEPTANCE_MAX_CHARS} chars max)`,
          dependsOn: [],
          ...(catalog ? { agent: "subagent" } : {}),
        },
      ],
      verify: null,
    }),
    PLAN_END,
  ].join("\n")
}

export function planPrompt(
  task: Task,
  project: ProjectContext,
  maxSubtasks: number,
  workspacePath = project.path,
  catalog?: AgentCatalogEntry[],
): string {
  if (isQuestionJob(task)) return questionPlanPrompt(task, catalog)
  return [
    `Repository: ${workspacePath}`,
    "",
    `Cached project brief (${PROJECT_BRIEF_MAX_CHARS} chars max):`,
    summarize(project.brief, PROJECT_BRIEF_MAX_CHARS),
    "",
    `JOB #${task.seq}: ${task.title}`,
    "Brief:",
    jobText(task),
    ...mentionLines(task),
    "",
    ...attachmentLines(task.attachments),
    `Return 1 to ${maxSubtasks} subtasks.`,
    "Keep plans small: use 1 subtask for a small change, and set verify to the narrowest checks that prove it.",
    "Do not request visual or e2e checks unless the brief changes UI layout or behavior.",
    ...(catalog ? availableSubagentsLines(catalog) : []),
    "",
    "Return only this delimited JSON, with no prose outside the delimiters:",
    PLAN_START,
    JSON.stringify({
      task: "restated goal",
      context: `first sentence: size judgement. then repo context every subagent needs (${PLAN_CONTEXT_MAX_CHARS} chars max)`,
      subtasks: [
        {
          id: "s1",
          title: `short imperative title (${SUBTASK_TITLE_MAX_CHARS} chars max)`,
          instructions: `what to do, with constraints (${SUBTASK_INSTRUCTIONS_MAX_CHARS} chars max)`,
          files: ["relative/path"],
          acceptance: `how to prove done (${SUBTASK_ACCEPTANCE_MAX_CHARS} chars max)`,
          dependsOn: [],
          ...(catalog ? { agent: "subagent" } : {}),
        },
      ],
      verify: `what the verifier checks (${PLAN_VERIFY_MAX_CHARS} chars max), or null`,
    }),
    PLAN_END,
  ].join("\n")
}

export function subtaskPrompt(
  task: Task,
  project: ProjectContext,
  plan: TaskPlan,
  subtask: Subtask,
  upstream: Subtask[],
  allowQuestions = false,
  workspacePath = project.path,
  agent?: SubtaskAgentInfo,
): string {
  const planLines = plan.subtasks.map((item) => {
    const state =
      item.id === subtask.id
        ? "THIS SUBTASK"
        : upstream.some((done) => done.id === item.id)
          ? "upstream result attached"
          : "not your responsibility"
    const agentText = item.agentId
      ? agent && agent.id === item.agentId
        ? ` [agent: ${agent.label} (${item.agentId})]`
        : ` [agent: ${item.agentId}]`
      : ""
    return `- ${item.id}: ${item.title} (${state})${agentText}`
  })

  const upstreamText =
    upstream.length === 0
      ? "None. Start from the current working tree."
      : formatReportsBlock(upstream)

  return [
    `Repository: ${workspacePath}`,
    "",
    "Overall job brief:",
    jobText(task),
    ...mentionLines(task),
    "",
    ...attachmentLines(task.attachments),
    ...sharedContextLines(project, plan),
    `You are subagent ${subtask.id} for JOB #${task.seq}: ${task.title}.`,
    "",
    "Plan:",
    planLines.join("\n"),
    "",
    "Your subtask:",
    subtask.title,
    subtask.instructions,
    ...agentPromptLines(agent),
    "",
    `Files you own: ${subtask.files.length ? subtask.files.join(", ") : "choose the smallest set needed"}`,
    `Acceptance: ${subtask.acceptance || "The subtask is complete and the repository is consistent."}`,
    "",
    "Upstream results:",
    upstreamText,
    "",
    "Operating rules:",
    questionRule(allowQuestions),
    ...CONTEXT_RULES,
    "",
    ...reportLines(),
  ].join("\n")
}

export function retrySubtaskPrompt(
  task: Pick<Task, "seq" | "title" | "brief">,
  subtask: Subtask,
  allowQuestions = false,
  agent?: SubtaskAgentInfo,
): string {
  return [
    `This is a retry of subtask ${subtask.id} — ${subtask.title} for JOB #${task.seq}: ${task.title}.`,
    "Your last attempt did not complete:",
    summarize(subtask.error?.trim() || "No error was recorded.", UPSTREAM_RESULT_MAX_CHARS),
    "",
    "You still have this session's full history.",
    "Continue from the current work. Fix the error. Finish the subtask.",
    "Do not redo complete work. Do not revert changes from other agents.",
    "",
    "Overall job brief:",
    jobText(task),
    ...mentionLines(task),
    "",
    "Your subtask:",
    subtask.title,
    subtask.instructions,
    ...agentPromptLines(agent),
    "",
    `Files you own: ${subtask.files.length ? subtask.files.join(", ") : "choose the smallest set needed"}`,
    `Acceptance: ${subtask.acceptance || "The subtask is complete and the repository is consistent."}`,
    "",
    questionRule(allowQuestions),
    ...CONTEXT_RULES,
    "",
    ...reportLines(),
  ].join("\n")
}

export function quickShotPrompt(
  task: Pick<Task, "seq" | "title" | "brief"> & { attachments?: TaskAttachment[] },
  workspacePath = "",
): string {
  return [
    `You are answering a direct question for JOB #${task.seq}: ${task.title}.`,
    ...(workspacePath ? [`Repository: ${workspacePath}`] : []),
    "Reply directly, like a normal conversation with the user.",
    "Read and edit files and run commands in the repository when the request needs it.",
    "Ask a question when you need information that is not in the repository or the request.",
    "",
    ...attachmentLines(task.attachments),
    "Question:",
    jobText(task),
    ...mentionLines(task),
  ].join("\n")
}

export function quickFollowUpPrompt(
  text: string,
  attachments?: TaskAttachment[],
): string {
  return [
    "This is a quick follow-up.",
    "Reply directly, like a normal conversation with the user.",
    "Use the context of this session if the context helps.",
    "Read and edit files and run commands when the request needs it.",
    "Ask a question when you need information that is not available.",
    "",
    ...attachmentLines(attachments),
    text,
  ].join("\n")
}

export function telegramChatPrompt(text: string, snapshot: string, projectPath = ""): string {
  return [
    "You are the Relay Telegram assistant. You are a conversational partner for the user in a private Telegram chat.",
    ...(projectPath ? [`Repository: ${projectPath}`] : []),
    "This chat is read-only. Do not edit files. Never edit files. Do not run commands. Never run commands.",
    "You may read files in the repository to answer code questions.",
    "Answer directly in concise prose. Do not use a work-report shape. Do not give a report with labelled fields.",
    "",
    "Relay state rules:",
    "- Take Relay state only from the snapshot below. Use Relay state ONLY from the snapshot.",
    "- Never invent a job seq, status, or count. Never invent seq, status, or counts.",
    "- If the snapshot does not have a detail, say so in short prose. Point the user to /jobs or /job <seq> for the missing detail.",
    "",
    "Relay snapshot:",
    snapshot,
    "",
    "User message:",
    text,
    "",
    "Action rules:",
    "- This chat cannot change code or Relay state directly.",
    "- If the user asks you to fix or change code, or to cancel, retry, delete, or follow up a job, do not claim the work is done. Do not claim done.",
    "- Reply with short prose that acknowledges the request, plus exactly one action block. Give exactly one block.",
    "- Relay runs the action after Relay reads the block. The bot confirms cancel, retry, and delete actions with the user before Relay runs them.",
    "- Set startNow:true unless the user says to queue the job or run it later. Use queue/later words from the user message to set startNow to false.",
    "- Use the seq from the snapshot or the user message. Never invent a seq.",
    "- Pure questions and status reads need no block. Give prose only for a pure question or a status read.",
    "",
    "Use one JSON object for the action. No other fields are necessary.",
    `- job: ${JSON.stringify({ type: "job", title: "...", brief: "...", startNow: true })}`,
    `- cancel: ${JSON.stringify({ type: "cancel", seq: 0 })}`,
    `- retry: ${JSON.stringify({ type: "retry", seq: 0 })}`,
    `- delete: ${JSON.stringify({ type: "delete", seq: 0 })}`,
    `- followup: ${JSON.stringify({ type: "followup", seq: 0, text: "..." })}`,
    "",
    "Put the one JSON object between these delimiters:",
    CHAT_ACTION_START,
    JSON.stringify({ type: "job", title: "...", brief: "...", startNow: true }),
    CHAT_ACTION_END,
  ].join("\n")
}

export function followUpPrompt(
  task: Pick<Task, "seq" | "title">,
  subtask: Pick<Subtask, "id" | "title">,
  text: string,
  allowQuestions = false,
  attachments?: TaskAttachment[],
): string {

  return [
    `This is a follow-up on JOB #${task.seq}: ${task.title}, subtask ${subtask.id} — ${subtask.title}.`,
    "The job is finished. The user checked the result.",
    "The user asks for this change:",
    "",
    ...attachmentLines(attachments),
    text,
    "",
    "You still have this session's full history and this job's worktree.",
    "Apply the change now. Do not redo complete work.",
    "Do not revert changes from other agents.",
    questionRule(allowQuestions),
    ...(subtask.id === PREVERIFY_SUBTASK_ID
      ? [
          "",
          "Return only this delimited JSON, with no prose outside the delimiters:",
          PREVERIFY_START,
          JSON.stringify({
            status: "pass",
            summary: `short summary (${VERIFY_SUMMARY_MAX_CHARS} chars max)`,
            tests: "tests added or updated (paths), or none applicable: why",
            issues: [`short issue (${ISSUE_MAX_CHARS} chars max)`],
          }),
          PREVERIFY_END,
        ]
      : ["", ...reportLines("When finished, reply with the same short report shape:")]),
  ].join("\n")
}

export function conflictResolutionPrompt(
  task: Pick<Task, "seq" | "title" | "brief">,
  plan: TaskPlan | null,
  baseBranch: string,
  conflictFiles: string[],
  baseAheadBy: number,
  allowQuestions = false,
): string {
  return [
    `JOB #${task.seq}: ${task.title}`,
    `Relay is integrating ${baseBranch} into this job branch before merge. ${baseBranch} is ${baseAheadBy} commit(s) ahead.`,
    `Git merge stopped with conflicts in: ${conflictFiles.join(", ")}.`,
    "",
    "Resolve all conflict markers in the working tree now.",
    "Keep both the job changes and the incoming base branch changes. Do not discard either side.",
    "Do not stage or commit. Relay stages and commits the merge after your checks.",
    ...CONTEXT_RULES,
    "Run the smallest relevant checks that prove the resolved files work.",
    ...(plan?.verify
      ? [`Plan verification focus: ${summarize(plan.verify, PLAN_VERIFY_MAX_CHARS)}`]
      : []),
    questionRule(allowQuestions),
    "",
    ...reportLines("When finished, reply with a short report in this shape:"),
  ].join("\n")
}

export function promotedFollowUpPrompt(
  task: Pick<Task, "seq" | "title" | "brief">,
  subtask: Pick<Subtask, "id" | "title" | "result">,
  text: string,
  allowQuestions = false,
  attachments?: TaskAttachment[],
  priorFollowUps: Pick<FollowUp, "text" | "result">[] = [],
): string {
  return [
    `This is a follow-up on JOB #${task.seq}: ${task.title}, subtask ${subtask.id} — ${subtask.title}.`,
    "This job was promoted from a read-only quick shot to a full worktree follow-up.",
    "This is a fresh session continuing a read-only quick-shot conversation whose Q&A is included below because the original session cannot edit files.",
    "",
    "Original quick-shot question:",
    jobText(task),
    "",
    "Quick-shot answer:",
    subtask.result?.trim() ? summarize(subtask.result, UPSTREAM_RESULT_MAX_CHARS) : "No answer was recorded.",
    ...(priorFollowUps.length > 0
      ? [
          "",
          "Prior follow-up(s) on this job:",
          ...priorFollowUps.flatMap((item, index) => [
            `Follow-up ${index + 1}: ${summarize(item.text, UPSTREAM_RESULT_MAX_CHARS)}`,
            item.result?.trim()
              ? `Result: ${summarize(item.result, UPSTREAM_RESULT_MAX_CHARS)}`
              : "Result: no result recorded.",
          ]),
        ]
      : []),
    "",
    "New instruction:",
    "",
    ...attachmentLines(attachments),
    text,
    "",
    "Operating rules:",
    questionRule(allowQuestions),
    "",
    ...reportLines("When finished, reply with the same short report shape:"),
  ].join("\n")
}

export function preverifyPrompt(
  task: Task,
  project: ProjectContext,
  plan: TaskPlan,
  subtasks: Subtask[],
  allowQuestions = false,
  workspacePath = project.path,
  previousError?: string,
  scope?: VerificationScope,
): string {
  const results = formatReportsBlock(subtasks, true)

  return [
    `You are subagent ${PREVERIFY_SUBTASK_ID} for JOB #${task.seq}: ${task.title}.`,
    "Pre-verification pass: prove the finished implementation works and close test gaps before the final verifier.",
    `Repository: ${workspacePath}`,
    "",
    ...(previousError
      ? [
          "A previous pre-verification attempt did not complete:",
          summarize(previousError, UPSTREAM_RESULT_MAX_CHARS),
          "Continue from the current working tree. Do not redo complete work.",
          "",
        ]
      : []),
    `JOB #${task.seq}: ${task.title}`,
    "Brief:",
    jobText(task),
    "",
    ...attachmentLines(task.attachments),
    ...sharedContextLines(project, plan),
    `Plan verification focus: ${summarize(plan.verify || "Check the job brief against the actual working tree.", PLAN_VERIFY_MAX_CHARS)}`,
    "",
    ...verificationScopeLines(scope),
    "Implementation subagent reports:",
    results || "No implementation subtask reports.",
    "",
    "Do this work, in order:",
    "1. Inspect the real changes with git status and git diff. Check each change against the brief and acceptance criteria. Do not trust subagent reports alone.",
    "2. Run the relevant existing checks yourself, following the verification scope when given: targeted tests for changed areas, plus typecheck, lint, or build when the repository defines them. A check counts only if you run it. Run a check once; do not repeat a passing check.",
    "3. If a test case applies, you must add or update colocated unit tests for new behavior, edge cases, and error cases in the repository style. Add e2e or visual coverage only where this repository already has such a harness and the brief requires it. Do not extend unrelated harnesses. You must register new test files wherever this repository registers tests. New tests must run in the test suite.",
    "4. If no test case applies, you must state exactly why in the tests field. Give a clear reason.",
    "5. Fix only small in-scope gaps. Do not undo complete work or start unrelated refactors. If a check fails and the fix is in scope, fix the failure. Otherwise report pre-verification as failed with the exact failing command and case in issues.",
    "Never weaken, skip, delete, or loosen an existing test or assertion. Never claim a check or coverage that you did not run.",
    ...CONTEXT_RULES,
    questionRule(allowQuestions),
    "",
    "Return only this delimited JSON, with no prose outside the delimiters:",
    PREVERIFY_START,
    JSON.stringify({
      status: "pass",
      summary: `short summary (${VERIFY_SUMMARY_MAX_CHARS} chars max)`,
      tests: "tests added or updated (paths), or none applicable: why",
      issues: [`short issue (${ISSUE_MAX_CHARS} chars max)`],
    }),
    PREVERIFY_END,
  ].join("\n")
}

export function preverifyCorrectivePrompt(): string {
  return [
    "Give the structured pre-verification report now.",
    "This corrective prompt asks for the report only.",
    "Do not edit files. Do not run new checks.",
    "Do not add tests. Do not change code.",
    "Give the status, summary, tests, and issues fields from the prior result in this session.",
    "Return only the PREVERIFY_JSON block. Give no prose outside the PREVERIFY_JSON block.",
    "Return only this delimited JSON, with no prose outside the delimiters:",
    PREVERIFY_START,
    JSON.stringify({
      status: "pass",
      summary: `short summary (${VERIFY_SUMMARY_MAX_CHARS} chars max)`,
      tests: "tests added or updated (paths), or none applicable: why",
      issues: [`short issue (${ISSUE_MAX_CHARS} chars max)`],
    }),
    PREVERIFY_END,
  ].join("\n")
}

export function verifyPrompt(
  task: Task,
  project: ProjectContext,
  plan: TaskPlan,
  subtasks: Subtask[],
  allowQuestions = false,
  workspacePath = project.path,
  scope?: VerificationScope,
): string {
  const results = formatReportsBlock(subtasks)

  return [
    "You are the fresh verification pass for a completed relay job.",
    `Repository: ${workspacePath}`,
    "",
    `JOB #${task.seq}: ${task.title}`,
    "Brief:",
    jobText(task),
    "",
    ...attachmentLines(task.attachments),
    ...sharedContextLines(project, plan),
    `Verification focus: ${summarize(plan.verify || "Check the job brief against the actual working tree.", PLAN_VERIFY_MAX_CHARS)}`,
    "",
    ...verificationScopeLines(scope),
    "Subagent reports:",
    results,
    "",
    "Inspect the working tree and compare the real diff against the brief, the plan, and each acceptance criterion. Do not trust subagent reports alone. Follow the verification scope below when given.",
    ...CONTEXT_RULES,
    "The pre-verification report above (when attached) already ran the checks on this same working tree and passed. Do not re-run a passed check unless your diff inspection finds a gap those checks cannot catch, or you fix something yourself. Then run the check that proves your fix.",
    "Fix only small in-scope gaps that you find.",
    "Do not undo complete work. Do not start unrelated refactors.",
    "Take enough steps to be confident.",
    questionRule(allowQuestions),
    "",
    "Return only this delimited JSON, with no prose outside the delimiters:",
    VERIFY_START,
    JSON.stringify({
      status: "pass",
      summary: `short summary (${VERIFY_SUMMARY_MAX_CHARS} chars max)`,
      issues: [`short issue (${ISSUE_MAX_CHARS} chars max)`],
    }),
    VERIFY_END,
  ].join("\n")
}

function sliceBetween(text: string, start: string, end: string): string | null {
  const from = text.indexOf(start)
  if (from === -1) return null
  const to = text.indexOf(end, from + start.length)
  if (to === -1) return null
  return text.slice(from + start.length, to).trim()
}

function tryParse(value: string): unknown {
  try {
    return JSON.parse(value)
  } catch {
    return null
  }
}

export function extractJson(text: string): unknown {
  const fenced = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)]
  for (let i = fenced.length - 1; i >= 0; i -= 1) {
    const candidate = fenced[i]?.[1]?.trim()
    if (!candidate) continue
    const parsed = tryParse(candidate)
    if (parsed !== null) return parsed
  }
  const first = text.indexOf("{")
  const last = text.lastIndexOf("}")
  if (first !== -1 && last > first) {
    const parsed = tryParse(text.slice(first, last + 1))
    if (parsed !== null) return parsed
  }
  return null
}

function stringValue(value: unknown, fallback = ""): string {
  if (typeof value === "string") return value.trim()
  if (typeof value === "number" || typeof value === "boolean") return String(value)
  return fallback
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) {
    const one = stringValue(value)
    return one ? [one] : []
  }
  return value.map((item) => stringValue(item)).filter(Boolean)
}

export function parseReconBrief(raw: string): string | null {
  const body = sliceBetween(raw, RECON_START, RECON_END) ?? raw
  const parsed = tryParse(body) ?? extractJson(body)
  if (!parsed || typeof parsed !== "object") return null
  const record = parsed as Record<string, unknown>
  const brief = stringValue(record.brief ?? record.project ?? record.summary)
  return brief ? summarize(brief, PROJECT_BRIEF_MAX_CHARS) : null
}

interface PlanLimits {
  maxSubtasks: number
  title: string
  brief: string
  allowedAgents?: readonly string[]
  preVerify?: boolean
}

export const PREVERIFY_SUBTASK: PlanSubtask = {
  id: PREVERIFY_SUBTASK_ID,
  title: "Pre-verify and cover with tests",
  instructions:
    "Verify the finished implementation before final verification. Inspect the real changes. Run the relevant checks yourself. Add or update tests for changed behavior if a test case applies. Add e2e coverage only where this repository already has an e2e harness. Fix only small in-scope gaps that checks expose. Return a structured pre-verification pass.",
  acceptance:
    "Checks actually run and pass. Tests added or updated, or a clear reason why no test applies. Structured report says pass.",
  files: [],
  dependsOn: [],
  agentId: "qa",
}

export function withPreverifySubtask(plan: TaskPlan): TaskPlan {
  const remaining = plan.subtasks
    .filter((item) => item.id !== PREVERIFY_SUBTASK_ID)
    .map((item) => ({
      ...item,
      dependsOn: item.dependsOn.filter((dep) => dep !== PREVERIFY_SUBTASK_ID),
    }))
  return {
    ...plan,
    subtasks: [
      ...remaining,
      {
        ...PREVERIFY_SUBTASK,
        dependsOn: remaining.map((item) => item.id),
      },
    ],
  }
}

function fallbackSubtask(planId: string, title: string, brief: string): PlanSubtask {
  return {
    id: planId,
    title: summarize(title || "Complete the job", SUBTASK_TITLE_MAX_CHARS),
    instructions: summarize(brief, SUBTASK_INSTRUCTIONS_MAX_CHARS),
    acceptance: summarize(
      "The job brief is satisfied and the project's checks pass.",
      SUBTASK_ACCEPTANCE_MAX_CHARS,
    ),
    files: [],
    dependsOn: [],
    agentId: null,
  }
}

export function autoPlan(task: Pick<Task, "title" | "brief">): TaskPlan {
  return {
    task: task.title,
    context: "Auto mode: inspect the repository directly, make the smallest complete change, and run the relevant checks.",
    subtasks: [
      {
        id: "s1",
        title: summarize(task.title || "Complete the job", SUBTASK_TITLE_MAX_CHARS),
        instructions: jobText(task),
        acceptance:
          "The job brief is satisfied, the relevant checks pass, and the change is safe to hand off.",
        files: [],
        dependsOn: [],
        agentId: null,
      },
    ],
    verify: null,
  }
}

export function fallbackPlan(limits: PlanLimits): TaskPlan {
  const plan: TaskPlan = {
    task: limits.title,
    context: "",
    subtasks: [fallbackSubtask("s1", limits.title, jobText(limits))],
    verify: null,
  }
  return limits.preVerify ? withPreverifySubtask(plan) : plan
}

function dedupeDependencies(subtasks: PlanSubtask[]): void {
  const ids = new Set(subtasks.map((item) => item.id))
  for (const item of subtasks) {
    item.dependsOn = [...new Set(item.dependsOn)].filter(
      (dep) => dep !== item.id && ids.has(dep),
    )
  }
  const state = new Map<string, "visiting" | "done">()
  const visit = (id: string): void => {
    const current = state.get(id)
    if (current === "done") return
    if (current === "visiting") return
    state.set(id, "visiting")
    const item = subtasks.find((entry) => entry.id === id)
    if (item) {
      item.dependsOn = item.dependsOn.filter((dep) => state.get(dep) !== "visiting")
      for (const dep of item.dependsOn) visit(dep)
    }
    state.set(id, "done")
  }
  for (const item of subtasks) visit(item.id)
}

export function parsePlan(raw: string, limits: PlanLimits): TaskPlan {
  const body = sliceBetween(raw, PLAN_START, PLAN_END) ?? raw
  const parsed = tryParse(body) ?? extractJson(body)
  if (!parsed || typeof parsed !== "object") return fallbackPlan(limits)
  const record = parsed as Record<string, unknown>
  const rawSubtasks = Array.isArray(record.subtasks)
    ? record.subtasks
    : Array.isArray((record.plan as Record<string, unknown> | undefined)?.subtasks)
      ? ((record.plan as Record<string, unknown>).subtasks as unknown[])
      : []
  if (rawSubtasks.length === 0) return fallbackPlan(limits)

  const allowedAgents = limits.allowedAgents
    ? new Set(
        limits.allowedAgents
          .map((entry) => normalizeAgentID(entry))
          .filter((entry): entry is string => entry !== null),
      )
    : null
  const seen = new Set<string>()
  const subtasks: PlanSubtask[] = []
  for (const [index, entry] of rawSubtasks.slice(0, limits.maxSubtasks).entries()) {
    if (!entry || typeof entry !== "object") continue
    const item = entry as Record<string, unknown>
    const rawId = stringValue(item.id, `s${index + 1}`).replace(/[^a-zA-Z0-9_-]/g, "")
    let id = rawId || `s${index + 1}`
    while (seen.has(id)) id = `${id}_`
    seen.add(id)
    const normalizedAgent = normalizeAgentID(item.agent ?? item.agentId)
    const agentId =
      normalizedAgent && (!allowedAgents || allowedAgents.has(normalizedAgent))
        ? normalizedAgent
        : null
    subtasks.push({
      id,
      title: summarize(stringValue(item.title, `Step ${index + 1}`), SUBTASK_TITLE_MAX_CHARS),
      instructions: summarize(
        stringValue(item.instructions ?? item.description ?? item.prompt) ||
          stringValue(item.title, "Complete this step."),
        SUBTASK_INSTRUCTIONS_MAX_CHARS,
      ),
      acceptance: summarize(
        stringValue(item.acceptance ?? item.done ?? item.criteria),
        SUBTASK_ACCEPTANCE_MAX_CHARS,
      ),
      files: stringList(item.files ?? item.paths),
      dependsOn: stringList(item.dependsOn ?? item.depends ?? item.after),
      agentId,
    })
  }
  if (subtasks.length === 0) return fallbackPlan(limits)
  dedupeDependencies(subtasks)
  const plan: TaskPlan = {
    task: stringValue(record.task, limits.title),
    context: summarize(
      stringValue(record.context ?? record.summary),
      PLAN_CONTEXT_MAX_CHARS,
    ),
    subtasks,
    verify: stringValue(record.verify)
      ? summarize(stringValue(record.verify), PLAN_VERIFY_MAX_CHARS)
      : null,
  }
  return limits.preVerify ? withPreverifySubtask(plan) : plan
}

export interface VerificationResult {
  passed: boolean
  summary: string
  issues: string[]
}

export function parseVerification(raw: string): VerificationResult {
  const body = sliceBetween(raw, VERIFY_START, VERIFY_END) ?? raw
  const parsed = tryParse(body) ?? extractJson(body)
  if (!parsed || typeof parsed !== "object") {
    return {
      passed: false,
      summary: summarize(
        raw.trim() || "The verifier finished without a structured report.",
        VERIFY_SUMMARY_MAX_CHARS,
      ),
      issues: ["The verifier did not return a structured pass or fail status."],
    }
  }
  const record = parsed as Record<string, unknown>
  const status = stringValue(record.status).toLowerCase()
  const issues = stringList(record.issues).map((issue) => summarize(issue, ISSUE_MAX_CHARS))
  return {
    passed: status !== "fail" && status !== "failed" && status !== "blocked",
    summary: summarize(
      stringValue(record.summary ?? record.result ?? record.report) ||
        (status === "pass" ? "Verification passed." : "Verification finished."),
      VERIFY_SUMMARY_MAX_CHARS,
    ),
    issues,
  }
}

export interface PreverifyResult extends VerificationResult {
  tests: string
  structured: boolean
}

function delimitedBodies(
  text: string,
  start: string,
  end: string,
): Array<{ index: number; body: string }> {
  const blocks: Array<{ index: number; body: string }> = []
  let from = 0
  for (;;) {
    const at = text.indexOf(start, from)
    if (at === -1) break
    const bodyEnd = text.indexOf(end, at + start.length)
    if (bodyEnd === -1) break
    blocks.push({ index: at, body: text.slice(at + start.length, bodyEnd).trim() })
    from = bodyEnd + end.length
  }
  return blocks
}

function lastDelimitedJson(text: string): Record<string, unknown> | null {
  const blocks = [
    ...delimitedBodies(text, PREVERIFY_START, PREVERIFY_END),
    ...delimitedBodies(text, VERIFY_START, VERIFY_END),
  ].sort((a, b) => a.index - b.index)
  for (let i = blocks.length - 1; i >= 0; i -= 1) {
    const body = blocks[i]?.body
    if (!body) continue
    const parsed = tryParse(body) ?? extractJson(body)
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
  }
  return null
}

function testsText(value: unknown): string {
  if (Array.isArray(value)) return stringList(value).join(", ")
  return stringValue(value)
}

const PREVERIFY_PASS_STATUSES = new Set(["pass", "passed", "ok", "success"])
const PREVERIFY_FAIL_STATUSES = new Set(["fail", "failed", "blocked"])

export function parsePreverify(raw: string): PreverifyResult {
  const parsed =
    lastDelimitedJson(raw) ?? tryParse(raw.trim()) ?? extractJson(raw)
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      passed: false,
      summary: summarize(
        raw.trim() || "The pre-verifier finished without a structured report.",
        VERIFY_SUMMARY_MAX_CHARS,
      ),
      issues: ["The pre-verifier did not return a structured pass or fail status."],
      tests: "",
      structured: false,
    }
  }
  const record = parsed as Record<string, unknown>
  const status = stringValue(record.status).toLowerCase()
  const issues = stringList(record.issues).map((issue) => summarize(issue, ISSUE_MAX_CHARS))
  const tests = testsText(record.tests) || testsText(record.coverage)
  const passed =
    !PREVERIFY_FAIL_STATUSES.has(status) &&
    record.passed !== false &&
    (PREVERIFY_PASS_STATUSES.has(status) || (record.passed === true && !status))
  const structured = status.length > 0 || typeof record.passed === "boolean"
  if (!structured) {
    issues.push("The pre-verifier did not return a structured pass or fail status.")
  }
  const missingTests = passed && !tests
  if (missingTests) {
    issues.push(
      "The pre-verifier did not report what tests it added or updated, or why none were applicable.",
    )
  }
  return {
    passed: passed && !missingTests,
    summary: summarize(
      stringValue(record.summary ?? record.result ?? record.report) ||
        (passed ? "Pre-verification passed." : "Pre-verification finished."),
      VERIFY_SUMMARY_MAX_CHARS,
    ),
    issues,
    tests,
    structured,
  }
}

export function summarize(text: string, max = 1600): string {
  const clean = text.trim()
  if (clean.length <= max) return clean
  return `${clean.slice(0, max - 1)}…`
}
