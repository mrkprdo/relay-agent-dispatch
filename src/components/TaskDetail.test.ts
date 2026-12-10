import assert from "node:assert/strict"
import { test } from "node:test"
import { createElement, type ComponentProps } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import type { AppState, FollowUp, Task, TokenUsage } from "../../shared/types"
import { TaskDetail } from "./TaskDetail"

type TaskDetailProps = ComponentProps<typeof TaskDetail>

const noop = (): void => {}
const noopAsync = async (): Promise<void> => {}
const zeroTokens: TokenUsage = { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 }

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "t1",
    seq: 1,
    title: "Job title",
    brief: "Brief text.",
    attachments: [],
    effort: {},
    status: "done",
    createdAt: 0,
    startedAt: null,
    finishedAt: null,
    harnessSessionID: null,
    worktree: null,
    plan: null,
    subtasks: [],
    followUps: [],
    verification: {
      status: "skipped",
      sessionID: null,
      summary: null,
      error: null,
      cost: 0,
      tokens: zeroTokens,
      startedAt: null,
      finishedAt: null,
    },
    summary: null,
    error: null,
    logs: [],
    cost: 0,
    tokens: zeroTokens,
    ...overrides,
  }
}

function makeState(task: Task): AppState {
  return {
    settings: { projectPath: "", maxConcurrentJobs: 2, verify: false },
    tasks: [task],
    project: null,
    projects: [],
    runner: { running: false, currentTaskID: null, paused: false },
    pendingPermissions: [],
    pendingInquiries: [],
    connection: { ok: false },
    telegram: { enabled: false },
    revision: 1,
  } as unknown as AppState
}

function render(task: Task): string {
  const props: TaskDetailProps = {
    state: makeState(task),
    task,
    now: 2000,
    onRun: noop,
    onRetry: noopAsync,
    onCancel: noop,
    onFollowUpOpen: noop,
    onFork: noopAsync,
    onDelete: noop,
    onEdit: noop,
    onNew: noop,
    onSettings: noop,
    onProjects: noop,
    onProject: noop,
    onRescan: noop,
    onTranscript: noop,
    onPermission: noop,
    onInquiry: noop,
  }
  return renderToStaticMarkup(createElement(TaskDetail, props))
}

test("brief card shows a ul element from markdown brief text", () => {
  const html = render(makeTask({ brief: "- One brief item\n- Two brief item" }))
  const briefAt = html.indexOf(">Brief<")
  assert.ok(briefAt !== -1, "the Brief card must render")
  assert.ok(html.includes('class="markdown-text brief"'), html.slice(briefAt, briefAt + 400))
  const listAt = html.indexOf("<ul>", briefAt)
  assert.ok(listAt !== -1, "the Brief card must show a ul element")
  assert.ok(html.includes("<li>One brief item</li>"), "the Brief card must show the first brief item")
  assert.ok(html.includes("<li>Two brief item</li>"), "the Brief card must show the second brief item")
})

test("brief card shows a title element and a code block element from markdown brief text", () => {
  const html = render(
    makeTask({ brief: "# Brief title\n\n- Brief item\n\n```\nconst briefValue = 1\n```" }),
  )
  const briefAt = html.indexOf(">Brief<")
  assert.ok(briefAt !== -1, "the Brief card must render")
  assert.ok(
    html.indexOf("<h1>Brief title</h1>", briefAt) !== -1,
    "the Brief card must show an h1 element",
  )
  assert.ok(html.indexOf("<li>Brief item</li>", briefAt) !== -1, "the Brief card must show the brief item")
  assert.ok(html.indexOf("<pre>", briefAt) !== -1, "the Brief card must show a pre element")
  assert.ok(
    html.indexOf("<code>const briefValue = 1\n</code>", briefAt) !== -1,
    "the Brief card must show a code element",
  )
})

test("brief card does not render raw HTML elements from markdown brief text", () => {
  const html = render(
    makeTask({ brief: "<script>alert(1)</script>\n\n<strong>Brief bold text</strong>" }),
  )
  const briefAt = html.indexOf(">Brief<")
  assert.ok(briefAt !== -1, "the Brief card must render")
  const briefHtml = html.slice(briefAt)
  assert.doesNotMatch(briefHtml, /<script/, briefHtml.slice(0, 400))
  assert.doesNotMatch(briefHtml, /<strong>/, briefHtml.slice(0, 400))
  assert.ok(briefHtml.includes("Brief bold text"), "the Brief card must keep the raw HTML inner text")
})

test("empty brief shows the plain fallback text", () => {
  const html = render(makeTask({ brief: "" }))
  assert.ok(
    html.includes("No brief — this job runs on its prompt alone."),
    "the empty brief fallback text must render",
  )
  assert.equal(
    html.includes('class="markdown-text brief"'),
    false,
    "an empty brief must not render markdown brief",
  )
})

test("summary and verification summary show markdown list items", () => {
  const task = makeTask({
    summary: "- Summary item",
    verification: {
      status: "passed",
      sessionID: null,
      summary: "- Verify item",
      error: null,
      cost: 0,
      tokens: zeroTokens,
      startedAt: null,
      finishedAt: null,
    },
  })
  const html = render(task)
  assert.ok(html.includes('class="markdown-text body-copy"'), "body-copy markdown must render")
  assert.ok(html.includes("<li>Summary item</li>"), "task summary markdown must render")
  assert.ok(html.includes("<li>Verify item</li>"), "verification summary markdown must render")
})

test("follow-up text and result show markdown list items", () => {
  const followUp: FollowUp = {
    id: "f1",
    at: 1000,
    sessionID: "session-1",
    source: "User",
    text: "- Follow-up request item",
    status: "done",
    result: "- Follow-up result item",
    error: null,
    cost: 0,
    tokens: zeroTokens,
    startedAt: 1000,
    finishedAt: 2000,
  }
  const html = render(makeTask({ followUps: [followUp] }))
  assert.ok(
    html.includes('class="markdown-text subtask__instructions"'),
    "follow-up text must render with subtask__instructions",
  )
  assert.ok(html.includes("<li>Follow-up request item</li>"), "follow-up text markdown must render")
  const resultAt = html.indexOf('class="subtask__result"')
  assert.ok(resultAt !== -1, "follow-up result must render in a subtask__result div")
  assert.ok(
    html.indexOf("<li>Follow-up result item</li>", resultAt) !== -1,
    "follow-up result markdown must render inside the subtask__result div",
  )
})
