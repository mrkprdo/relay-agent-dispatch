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

export type SubtaskAgentInfo = Pick<ResolvedAgentProfile, "id" | "label" | "role" | "readOnly">

export function jobText(task: Pick<Task, "title" | "brief">): string {
  return task.brief.trim() ? task.brief : task.title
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

function availableSubagentsLines(catalog: AgentCatalogEntry[]): string[] {
  return [
    "",
    "Available subagents:",
    ...catalog.map(
      (entry) =>
        `- ${entry.id}: ${entry.name} — ${entry.role} (${entry.readOnly ? "read-only, cannot edit files" : "can edit files"})`,
    ),
    "- Set each subtask's agent to exactly one listed id.",
    "- Use 'subagent' when unsure or when the catalog has only the default.",
    "- Assign investigator for read-only fact-finding: before a dependent coder subtask when it needs the findings, otherwise in parallel.",
    "- Assign coder for implementation.",
    "- Assign qa only for standalone test work the plan itself needs; Relay appends its own qa pre-verification subtask last (see below).",
    "- Assign custom profiles strictly by their role text.",
    "- Only leave subtasks independent (no dependsOn) when their owned files are disjoint; otherwise add a dependency.",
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

export const HARNESS_SYSTEM_NOTE = [
  "You are part of Relay, a local dispatch queue for OpenCode agents.",
  "You plan and review work but never implement it in the harness role.",
  "Be concrete, terse, and grounded in the actual repository.",
].join(" ")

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

export function handoffRule(): string {
  return "- Relay never pushes. Do not push, open a pull request, or claim that the base branch was pushed. Pushing and remote CI are manual actions from the project git chip after the job finishes. Verify the working tree only."
}

export function reconPrompt(projectPath: string): string {
  return [
    HARNESS_SYSTEM_NOTE,
    "",
    `Inspect the repository at ${projectPath}.`,
    "Build a compact project brief that will be attached verbatim to every coding subagent and planner.",
    "Read the README, package/build manifests, config, entry points, and enough source to understand the architecture and conventions. Check for tests and the real commands used to run them.",
    "Do not modify any file and do not run commands that change state.",
    "Do not ask questions. Record assumptions in the brief instead.",
    "",
    "Cover: stack and runtime, architecture and key directories, coding conventions, install/build/test/lint commands, dangerous or surprising areas, and anything a fresh agent must know before editing.",
    "Keep it under 1800 characters. No marketing language.",
    "",
    "Return only this delimited JSON, with no prose outside the delimiters:",
    RECON_START,
    '{"brief":"..."}',
    RECON_END,
  ].join("\n")
}

export function planPrompt(
  task: Task,
  project: ProjectContext,
  maxSubtasks: number,
  workspacePath = project.path,
  catalog?: AgentCatalogEntry[],
): string {
  return [
    HARNESS_SYSTEM_NOTE,
    "",
    `Repository: ${workspacePath}`,
    "This job runs in an isolated git worktree. Relay commits the worktree, verifies it, then merges the branch into the project's checked-out base branch when the job succeeds; failed work stays on the branch for review. Relay does not push; do not plan a base-branch push or a pull request for publication. If the brief requires remote publication or CI, record it as an OPEN blocker.",
    "",
    "Cached project brief:",
    project.brief,
    "",
    `JOB #${task.seq}: ${task.title}`,
    "Brief:",
    jobText(task),
    "",
    ...attachmentLines(task.attachments),
    "Turn this job into an executable plan for fresh coding subagents.",
    "You may read and search the repository to ground the plan. Do not edit files and do not try to complete the job yourself.",
    "",
    `Rules:`,
    `- Return between 1 and ${maxSubtasks} subtasks. Fewer, larger subtasks are better than artificial slicing.`,
    "- Each subtask runs in its own fresh session against this job's isolated worktree.",
    "- Subtasks without a dependency may run in parallel. Use dependsOn only for real ordering needs.",
    "- Never schedule two parallel subtasks that must edit the same files.",
    "- Give each subtask concrete instructions, the files it owns, and an objective acceptance check.",
    "- Include investigation, implementation, tests, and cleanup where they are genuinely needed.",
    "- Implementation subtasks must add or update tests for the behavior they change when the repository has a test harness; do not leave testing to a later subtask.",
    "- When verification is on, Relay appends a pre-verification subtask (id preverify, qa agent) after your subtasks, depending on all of them. Do not plan a final QA, review, or pre-verification subtask yourself; Relay replaces it with its canonical one. The pre-verifier independently runs the relevant checks, adds or updates tests where applicable, and must return a structured pass before the final verifier runs.",
    "- A final verification step is run separately after pre-verification; do not add a pure review subtask unless it changes files.",
    "- Use ids s1, s2, ... and reference them in dependsOn.",
    "- Do not ask questions. Plan from the brief and make assumptions explicit.",
    ...(catalog ? availableSubagentsLines(catalog) : []),
    "",
    "Return only this delimited JSON, with no prose outside the delimiters:",
    PLAN_START,
    JSON.stringify(
      {
        task: "restated goal",
        context: "the repo-specific context every subagent needs",
        subtasks: [
          {
            id: "s1",
            title: "short imperative title",
            instructions: "exactly what to do, including constraints and pitfalls",
            files: ["relative/path"],
            acceptance: "how to prove this is done",
            dependsOn: [],
            ...(catalog ? { agent: "subagent" } : {}),
          },
        ],
        verify: "what the verifier should check, or null",
      },
      null,
      2,
    ),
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
      ? "None. You are starting from the current working tree."
      : upstream
          .map(
            (item) =>
              `### ${item.id} — ${item.title}\nStatus: ${item.status}\n${item.result?.trim() || item.error?.trim() || "No result text."}`,
          )
          .join("\n\n")

  return [
    `You are subagent ${subtask.id} for JOB #${task.seq}: ${task.title}.`,
    `Repository: ${workspacePath}`,
    "This is the job's isolated git worktree. Relay commits it and, when the job succeeds, merges the branch into the base branch without pushing it.",
    "",
    "Overall job brief:",
    jobText(task),
    "",
    ...attachmentLines(task.attachments),
    "Cached project brief:",
    project.brief,
    "",
    "Plan context:",
    plan.context || "No extra context provided.",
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
    "- Work directly in this job's worktree. Other jobs have their own worktrees and must not be touched.",
    "- Touch only what your subtask needs. Do not reset, clean, checkout, or revert other work.",
    "- Do not create worktrees, switch branches, run destructive commands, rewrite git history, or push.",
    questionRule(allowQuestions),
    "- Run the most relevant checks before finishing.",
    "",
    "When finished, reply with a short report in this shape:",
    "SUMMARY: what you changed",
    "CHANGED: comma-separated paths",
    "VERIFY: commands or checks run and their result",
    "OPEN: anything unfinished or risky, or 'none'",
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
    "Your previous attempt at this subtask did not complete:",
    subtask.error?.trim() || "No error was recorded.",
    "",
    "You still have this session's full history. Pick up where you left off: fix whatever went wrong and finish the subtask. Do not redo work that is already complete and do not revert other agents' changes.",
    "",
    "Overall job brief:",
    jobText(task),
    "",
    "Your subtask:",
    subtask.title,
    subtask.instructions,
    ...agentPromptLines(agent),
    "",
    `Files you own: ${subtask.files.length ? subtask.files.join(", ") : "choose the smallest set needed"}`,
    `Acceptance: ${subtask.acceptance || "The subtask is complete and the repository is consistent."}`,
    "",
    "Do not create worktrees, switch branches, rewrite git history, or push.",
    questionRule(allowQuestions),
    "- Run the most relevant checks before finishing.",
    "",
    "When finished, reply with a short report in this shape:",
    "SUMMARY: what you changed",
    "CHANGED: comma-separated paths",
    "VERIFY: commands or checks run and their result",
    "OPEN: anything unfinished or risky, or 'none'",
  ].join("\n")
}

export function quickShotPrompt(
  task: Pick<Task, "seq" | "title" | "brief"> & { attachments?: TaskAttachment[] },
  workspacePath = "",
): string {
  return [
    `You are answering a direct question for JOB #${task.seq}: ${task.title}.`,
    ...(workspacePath ? [`Repository: ${workspacePath}`] : []),
    "Answer directly and concisely, in a single response. You may read files in the repository to ground your answer, but do not edit files, run commands, or change anything.",
    "Do not ask questions. Do not produce a work report; just give the answer.",
    "",
    ...attachmentLines(task.attachments),
    "Question:",
    jobText(task),
  ].join("\n")
}

export function quickFollowUpPrompt(
  text: string,
  attachments?: TaskAttachment[],
): string {
  return [
    "This is a quick follow-up. Answer directly and concisely in a single response, using this session's existing context when it helps.",
    "Do not edit files or run shell commands. Do not ask questions. Do not produce a work report; just give the answer.",
    "",
    ...attachmentLines(attachments),
    text,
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
    "The job has finished. The user reviewed the result and wants this change:",
    "",
    ...attachmentLines(attachments),
    text,
    "",
    "You still have this session's full history and this job's worktree.",
    "Apply the change directly. Do not redo work that is already complete and do not revert other agents' changes.",
    "Do not create worktrees, switch branches, rewrite git history, or push. Relay commits the worktree after the follow-up and merges the branch into the base branch when the follow-up succeeds; pushing is a manual action in the app.",
    questionRule(allowQuestions),
    "- Run the most relevant checks before finishing.",
    "",
    "When finished, reply with the same short report shape used before:",
    "SUMMARY: what you changed",
    "CHANGED: comma-separated paths",
    "VERIFY: commands or checks run and their result",
    "OPEN: anything unfinished or risky, or 'none'",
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
    subtask.result?.trim() ? summarize(subtask.result, 4000) : "No answer was recorded.",
    ...(priorFollowUps.length > 0
      ? [
          "",
          "Prior follow-up(s) on this job:",
          ...priorFollowUps.flatMap((item, index) => [
            `Follow-up ${index + 1}: ${summarize(item.text, 4000)}`,
            item.result?.trim()
              ? `Result: ${summarize(item.result, 4000)}`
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
    "- Work in this worktree. Other jobs have their own worktrees and must not be touched.",
    "- Touch only what your subtask needs. Do not reset, clean, checkout, or revert other work.",
    "- Do not create worktrees, switch branches, rewrite git history, or push.",
    "Relay commits the worktree after the follow-up and merges the branch into the base branch when the follow-up succeeds; pushing is a manual action in the app.",
    questionRule(allowQuestions),
    "- Run the most relevant checks before finishing.",
    "",
    "When finished, reply with the same short report shape used before:",
    "SUMMARY: what you changed",
    "CHANGED: comma-separated paths",
    "VERIFY: commands or checks run and their result",
    "OPEN: anything unfinished or risky, or 'none'",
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
): string {
  const results = subtasks
    .map(
      (item) =>
        `### ${item.id} — ${item.title}\nAcceptance: ${item.acceptance || "none stated"}\nStatus: ${item.status}\n${item.result?.trim() || item.error?.trim() || "No result text."}`,
    )
    .join("\n\n")

  return [
    `You are subagent ${PREVERIFY_SUBTASK_ID} for JOB #${task.seq}: ${task.title}.`,
    "You are Relay's pre-verification pass. The implementation subtasks have finished; before the final verifier runs, independently prove the result works and close the test gaps.",
    `Repository: ${workspacePath}`,
    "This is the job's isolated git worktree. Relay commits it only after pre-verification and the final verifier pass, then merges the branch into the base branch without pushing it.",
    "",
    ...(previousError
      ? [
          "A previous pre-verification attempt did not complete:",
          previousError,
          "Pick up from the current working tree; do not redo work that is already complete.",
          "",
        ]
      : []),
    `JOB #${task.seq}: ${task.title}`,
    "Brief:",
    jobText(task),
    "",
    ...attachmentLines(task.attachments),
    "Cached project brief:",
    project.brief,
    "",
    `Plan verification focus: ${plan.verify || "Check the job brief against the actual working tree."}`,
    "",
    "Implementation subagent reports:",
    results || "No implementation subtask reports.",
    "",
    "Do this work, in order:",
    "1. Inspect the actual changes in this worktree (for example git status and git diff) and check them against the brief and each acceptance criterion above. Do not trust the subagent reports alone.",
    "2. Run the relevant existing checks yourself: the unit tests covering the changed areas, plus typecheck, lint, build, or e2e/visual checks where this repository defines them. A check you did not run does not count.",
    "3. If a test case is applicable, implement it: add or update colocated unit tests for new or changed behavior, including edge, error, and regression cases; add e2e or visual coverage only where this repository already has such a harness and the behavior crosses a user or API boundary. Follow the repository's existing test style and fixtures, and register new test files wherever this repository registers tests so they actually run in the suite.",
    "4. If no test case is applicable, state exactly why in the tests field (for example docs-only change, generated output, or already covered by a named existing test you ran). Vague claims do not count.",
    "5. Fix only small, clearly in-scope gaps your checks expose, including a bug a new test reveals in the changed code. Do not undo completed work or start unrelated refactors.",
    "Never weaken, skip, delete, or loosen an existing test or assertion to make it pass, and never claim a check or coverage you did not actually run. If a relevant check fails and you cannot fix it in scope, report pre-verification as failed with the exact failing command and case in issues.",
    "Take enough steps to be confident.",
    handoffRule(),
    questionRule(allowQuestions),
    "",
    "Return only this delimited JSON, with no prose outside the delimiters:",
    PREVERIFY_START,
    JSON.stringify(
      {
        status: "pass",
        summary: "one paragraph on what you actually ran and what is true now",
        tests: "tests added or updated (paths), or none applicable: why",
        issues: ["remaining issue, or omit"],
      },
      null,
      2,
    ),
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
): string {
  const results = subtasks
    .map(
      (item) =>
        `### ${item.id} — ${item.title}\nStatus: ${item.status}\n${item.result?.trim() || item.error?.trim() || "No result text."}`,
    )
    .join("\n\n")

  return [
    "You are the fresh verification pass for a completed relay job.",
    `Repository: ${workspacePath}`,
    "This is the job's isolated git worktree. Relay commits it and merges the branch into the base branch after verification. Relay does not push; pushing is a manual action in the app after the job finishes.",
    "",
    `JOB #${task.seq}: ${task.title}`,
    "Brief:",
    jobText(task),
    "",
    ...attachmentLines(task.attachments),
    "Cached project brief:",
    project.brief,
    "",
    `Verification focus: ${plan.verify || "Check the job brief against the actual working tree."}`,
    "",
    "Subagent reports:",
    results,
    "",
    "Inspect the working tree and run the relevant checks. Fix only small, clearly in-scope gaps you find; do not undo completed work or start unrelated refactors.",
    "Take enough steps to be confident.",
    handoffRule(),
    questionRule(allowQuestions),
    "",
    "Return only this delimited JSON, with no prose outside the delimiters:",
    VERIFY_START,
    JSON.stringify(
      {
        status: "pass",
        summary: "one paragraph on what is actually true now",
        issues: ["remaining issue, or omit"],
      },
      null,
      2,
    ),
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
  return brief || null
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
    "Independently verify the finished implementation before final verification: inspect the actual changes, run the relevant existing checks yourself, add or update unit tests (and e2e coverage where this repository already has that harness) for changed behavior where applicable, fix only small in-scope gaps the checks expose, and return a structured pre-verification pass.",
  acceptance:
    "Relevant checks were actually run and pass; tests were added or updated where applicable or an explicit not-applicable reason is recorded; the structured pre-verification report says pass.",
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
    title: title || "Complete the job",
    instructions: brief,
    acceptance: "The job brief is satisfied and the project's checks pass.",
    files: [],
    dependsOn: [],
    agentId: null,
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
      title: stringValue(item.title, `Step ${index + 1}`),
      instructions:
        stringValue(item.instructions ?? item.description ?? item.prompt) ||
        stringValue(item.title, "Complete this step."),
      acceptance: stringValue(item.acceptance ?? item.done ?? item.criteria),
      files: stringList(item.files ?? item.paths),
      dependsOn: stringList(item.dependsOn ?? item.depends ?? item.after),
      agentId,
    })
  }
  if (subtasks.length === 0) return fallbackPlan(limits)
  dedupeDependencies(subtasks)
  const plan: TaskPlan = {
    task: stringValue(record.task, limits.title),
    context: stringValue(record.context ?? record.summary),
    subtasks,
    verify: stringValue(record.verify) || null,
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
      summary:
        raw.trim().slice(0, 1200) || "The verifier finished without a structured report.",
      issues: ["The verifier did not return a structured pass or fail status."],
    }
  }
  const record = parsed as Record<string, unknown>
  const status = stringValue(record.status).toLowerCase()
  const issues = stringList(record.issues)
  return {
    passed: status !== "fail" && status !== "failed" && status !== "blocked",
    summary:
      stringValue(record.summary ?? record.result ?? record.report) ||
      (status === "pass" ? "Verification passed." : "Verification finished."),
    issues,
  }
}

export interface PreverifyResult extends VerificationResult {
  tests: string
}

export function parsePreverify(raw: string): PreverifyResult {
  const body = sliceBetween(raw, PREVERIFY_START, PREVERIFY_END) ?? raw
  const parsed = tryParse(body) ?? extractJson(body)
  if (!parsed || typeof parsed !== "object") {
    return {
      passed: false,
      summary:
        raw.trim().slice(0, 1200) || "The pre-verifier finished without a structured report.",
      issues: ["The pre-verifier did not return a structured pass or fail status."],
      tests: "",
    }
  }
  const record = parsed as Record<string, unknown>
  const status = stringValue(record.status).toLowerCase()
  const issues = stringList(record.issues)
  const tests = stringValue(record.tests ?? record.coverage)
  const passed = status !== "fail" && status !== "failed" && status !== "blocked"
  const missingTests = passed && !tests
  if (missingTests) {
    issues.push(
      "The pre-verifier did not report what tests it added or updated, or why none were applicable.",
    )
  }
  return {
    passed: passed && !missingTests,
    summary:
      stringValue(record.summary ?? record.result ?? record.report) ||
      (status === "pass" ? "Pre-verification passed." : "Pre-verification finished."),
    issues,
    tests,
  }
}

export function summarize(text: string, max = 1600): string {
  const clean = text.trim()
  if (clean.length <= max) return clean
  return `${clean.slice(0, max - 1)}…`
}
