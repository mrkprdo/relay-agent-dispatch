import assert from "node:assert/strict"
import { test } from "node:test"
import { createElement, type ComponentProps } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import type { ModelChoice, Subtask, Task, TokenUsage } from "../../shared/types"
import { AnalyticsSheet, AnalyticsSheetBody } from "./AnalyticsSheet"

type AnalyticsSheetBodyProps = ComponentProps<typeof AnalyticsSheetBody>

const modelA: ModelChoice = { providerID: "openai", id: "gpt-5" }
const modelB: ModelChoice = { providerID: "anthropic", id: "claude-y" }

function dayDate(day: number, hour = 12): number {
  return new Date(2026, 0, day, hour).getTime()
}

function tokens(input: number, output = 0): TokenUsage {
  return { input, output, reasoning: 0, cacheRead: 0, cacheWrite: 0 }
}

function makeSubtask(overrides: Partial<Subtask> = {}): Subtask {
  return {
    id: "s1",
    title: "Subtask",
    instructions: "Do work.",
    acceptance: "Work passes.",
    files: [],
    dependsOn: [],
    status: "done",
    sessionID: "session-s1",
    result: null,
    error: null,
    cost: 0,
    tokens: tokens(0),
    startedAt: null,
    finishedAt: null,
    ...overrides,
  }
}

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "t1",
    seq: 1,
    title: "Alpha job",
    brief: "Brief.",
    attachments: [],
    effort: {},
    status: "done",
    createdAt: dayDate(1),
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
      tokens: tokens(0),
      startedAt: null,
      finishedAt: null,
    },
    summary: null,
    error: null,
    logs: [],
    cost: 0,
    tokens: tokens(0),
    ...overrides,
  }
}

function sampleTasks(): Task[] {
  const alpha = makeTask({
    id: "t1",
    seq: 1,
    title: "Alpha job",
    createdAt: dayDate(1),
    finishedAt: dayDate(1),
    tokens: tokens(200),
    cost: 2,
    subtasks: [
      makeSubtask({
        id: "s1",
        tokens: tokens(120),
        cost: 1.2,
        model: modelA,
        finishedAt: dayDate(1),
      }),
    ],
  })
  const beta = makeTask({
    id: "t2",
    seq: 2,
    title: "Beta job",
    createdAt: dayDate(2),
    finishedAt: dayDate(2),
    tokens: tokens(80),
    cost: 0.8,
    subtasks: [
      makeSubtask({
        id: "s2",
        tokens: tokens(80),
        cost: 0.8,
        model: modelB,
        finishedAt: dayDate(2),
      }),
    ],
  })
  return [alpha, beta]
}

function renderBody(props: Partial<AnalyticsSheetBodyProps>): string {
  return renderToStaticMarkup(
    createElement(AnalyticsSheetBody, {
      tasks: [],
      view: "day",
      onViewChange: () => {},
      ...props,
    }),
  )
}

function svgTags(html: string): string[] {
  return html.match(/<svg[^>]*>/g) ?? []
}

function pressedButton(html: string, label: string): string {
  const match = html.match(new RegExp(`<button[^>]*aria-pressed="(?:true|false)"[^>]*>${label}</button>`))
  assert.ok(match, `expected an aria-pressed button for ${label}`)
  return match[0]
}

function insightValue(html: string, label: string): string | null {
  const match = html.match(
    new RegExp(
      `<span class="analytics__insight-label">${label}</span><span class="analytics__insight-value"[^>]*>([^<]*)</span>`,
    ),
  )
  return match?.[1]?.trim() ?? null
}

test("empty tasks show the analytics empty state with Day pressed", () => {
  const html = renderBody({ tasks: [], view: "day" })
  assert.ok(html.includes("No analytics yet"), "empty title must render")
  assert.ok(html.includes("No jobs yet"), "empty copy must render")
  assert.ok(
    pressedButton(html, "Day").includes('aria-pressed="true"'),
    "Day must be pressed in the day view",
  )
  assert.ok(
    pressedButton(html, "Job").includes('aria-pressed="false"'),
    "Job must not be pressed in the day view",
  )
  assert.ok(
    pressedButton(html, "Model").includes('aria-pressed="false"'),
    "Model must not be pressed in the day view",
  )
  assert.equal(html.includes("<table"), false, "empty state must not render a table")
  assert.equal(html.includes("<rect"), false, "empty state must not render chart bars")
})

test("Day view shows token and job SVG bar charts per day", () => {
  const html = renderBody({ tasks: sampleTasks(), view: "day" })
  assert.ok(
    pressedButton(html, "Day").includes('aria-pressed="true"'),
    "Day must be pressed in the day view",
  )
  assert.ok(html.includes("Tokens per day"), "token chart heading must render")
  assert.ok(html.includes("Jobs per day"), "job chart heading must render")
  assert.ok(html.includes("<svg"), "day charts must render svg")
  assert.ok(html.includes("<rect"), "day charts must render bars")
  assert.ok(html.includes("2026-01-01"), "first day must render")
  assert.ok(html.includes("2026-01-02"), "second day must render")
  assert.ok(html.includes("200"), "first day token total must render")
  assert.ok(html.includes("80"), "second day token total must render")
  assert.equal(html.includes("<table"), false, "day view must not render a table")
  assert.equal(html.includes("NaN"), false, "day charts must not render NaN values")
})

test("Day view charts use natural svg size with heights 158 and 110", () => {
  const html = renderBody({ tasks: sampleTasks(), view: "day" })
  const tags = svgTags(html)
  assert.equal(tags.length, 2, "day view must render two chart svg elements")
  assert.ok(tags[0]?.includes('width="320"'), "Tokens chart svg must give natural width 320")
  assert.ok(tags[0]?.includes('height="158"'), "Tokens chart svg must give height 158")
  assert.ok(tags[1]?.includes('width="320"'), "Jobs chart svg must give natural width 320")
  assert.ok(tags[1]?.includes('height="110"'), "Jobs chart svg must give height 110")
  for (const tag of tags) {
    assert.equal(tag.includes("preserveAspectRatio"), false, "chart svg must not give preserveAspectRatio")
  }
  assert.ok(
    html.indexOf("Tokens per day") < html.indexOf("Jobs per day"),
    "Tokens per day must show above Jobs per day",
  )
})

test("Day view many days chart width grows with day count at natural height", () => {
  const tasks = Array.from({ length: 15 }, (_, index) =>
    makeTask({
      id: `t${index + 1}`,
      seq: index + 1,
      createdAt: dayDate(index + 1),
      finishedAt: dayDate(index + 1),
      tokens: tokens(100 + index),
    }),
  )
  const html = renderBody({ tasks, view: "day" })
  const tags = svgTags(html)
  assert.equal(tags.length, 2, "many-days view must render two chart svg elements")
  assert.ok(tags[0]?.includes('width="580"'), "Tokens chart svg must give width 580 for 15 days")
  assert.ok(tags[0]?.includes('height="158"'), "Tokens chart svg must keep height 158 for many days")
  assert.ok(tags[1]?.includes('width="580"'), "Jobs chart svg must give width 580 for 15 days")
  assert.ok(tags[1]?.includes('height="110"'), "Jobs chart svg must keep height 110 for many days")
})

test("Job view chart uses natural svg size with height 158", () => {
  const html = renderBody({ tasks: sampleTasks(), view: "job" })
  const tags = svgTags(html)
  assert.equal(tags.length, 1, "job view must render one chart svg element")
  assert.ok(tags[0]?.includes('width="320"'), "job chart svg must give natural width 320")
  assert.ok(tags[0]?.includes('height="158"'), "job chart svg must give height 158")
  assert.equal(tags[0]?.includes("preserveAspectRatio"), false, "job chart svg must not give preserveAspectRatio")
})

test("Day view with zero usage renders bars at zero height without NaN", () => {
  const html = renderBody({ tasks: [makeTask({})], view: "day" })
  assert.ok(html.includes("<svg"), "zero-usage day view must render svg")
  assert.ok(html.includes('height="0"'), "zero values must render zero-height bars")
  assert.equal(html.includes("NaN"), false, "zero scale must not render NaN values")
  assert.equal(html.includes("Infinity"), false, "zero scale must not render Infinity values")
})

test("Job view shows bars and a table per job", () => {
  const html = renderBody({ tasks: sampleTasks(), view: "job" })
  assert.ok(
    pressedButton(html, "Job").includes('aria-pressed="true"'),
    "Job must be pressed in the job view",
  )
  assert.ok(
    pressedButton(html, "Day").includes('aria-pressed="false"'),
    "Day must not be pressed in the job view",
  )
  assert.ok(html.includes("Tokens per job"), "job chart heading must render")
  assert.ok(html.includes("<svg"), "job view must render svg bars")
  assert.ok(html.includes("<rect"), "job view must render bars")
  assert.ok(html.includes("<table"), "job view must render a table")
  assert.ok(html.includes("Alpha job"), "first job title must render in the table")
  assert.ok(html.includes("Beta job"), "second job title must render in the table")
  assert.ok(html.includes("Done"), "job status must render")
  assert.ok(html.includes("200"), "first job token total must render")
  assert.ok(html.includes("80"), "second job token total must render")
  assert.ok(html.includes("$2.00"), "first job cost must render")
  assert.ok(html.includes("openai/gpt-5"), "first job model must render")
  assert.ok(html.includes("anthropic/claude-y"), "second job model must render")
  assert.equal(html.includes("Tokens per day"), false, "job view must not render the day chart")
})

test("Model view shows bars and a table per model", () => {
  const html = renderBody({ tasks: sampleTasks(), view: "model" })
  assert.ok(
    pressedButton(html, "Model").includes('aria-pressed="true"'),
    "Model must be pressed in the model view",
  )
  assert.ok(
    pressedButton(html, "Job").includes('aria-pressed="false"'),
    "Job must not be pressed in the model view",
  )
  assert.ok(html.includes("Tokens per model"), "model chart heading must render")
  assert.ok(html.includes("<svg"), "model view must render svg bars")
  assert.ok(html.includes("<rect"), "model view must render bars")
  assert.ok(html.includes("<table"), "model view must render a table")
  assert.ok(html.includes("openai/gpt-5"), "first model must render")
  assert.ok(html.includes("anthropic/claude-y"), "second model must render")
  assert.ok(html.includes("Unknown"), "residual Unknown model must render")
  assert.ok(html.includes("120"), "first model token total must render")
  assert.ok(html.includes("80"), "second model and Unknown token totals must render")
  assert.equal(html.includes("Tokens per job"), false, "model view must not render the job chart")
})

test("Model view with no usage shows the empty copy without a chart or table", () => {
  const html = renderBody({ tasks: [makeTask({})], view: "model" })
  assert.ok(
    pressedButton(html, "Model").includes('aria-pressed="true"'),
    "Model must be pressed in the model view",
  )
  assert.ok(html.includes("No token usage yet."), "model empty copy must render")
  assert.equal(html.includes("<table"), false, "empty model view must not render a table")
  assert.equal(html.includes("<rect"), false, "empty model view must not render chart bars")
})

test("insight strip shows cache hit, averages, busiest day and top model", () => {
  const html = renderBody({ tasks: sampleTasks(), view: "day" })
  assert.ok(html.includes('aria-label="Usage insights"'), "insight strip must render")
  assert.equal(insightValue(html, "Cache hit"), "0%")
  assert.equal(insightValue(html, "Avg tokens per job"), "140")
  assert.equal(insightValue(html, "Avg cost per job"), "$1.40")
  assert.equal(insightValue(html, "Busiest day"), "2026-01-01")
  assert.equal(insightValue(html, "Top model"), "gpt-5")
  assert.ok(html.includes('title="openai/gpt-5"'), "top model must keep its full name")
})

test("empty state hides the insight strip and adds an icon and hint", () => {
  const html = renderBody({ tasks: [], view: "day" })
  assert.equal(html.includes("analytics__insights"), false, "empty state must not render insights")
  assert.ok(html.includes("analytics__empty-icon"), "empty state must render its icon")
  assert.ok(html.includes("analytics__empty-hint"), "empty state must render its hint")
  assert.ok(html.includes("No analytics yet"), "empty title must stay")
  assert.ok(html.includes("No jobs yet"), "empty copy must stay")
})

test("charts render gridlines and value labels", () => {
  const html = renderBody({ tasks: sampleTasks(), view: "day" })
  assert.ok(html.includes("analytics-chart__grid"), "charts must render gridlines")
  assert.ok(html.includes("analytics-chart__value"), "charts must render value labels")
  assert.ok(html.includes(">200</text>"), "value labels must show token totals")
  assert.equal(html.includes("NaN"), false, "value labels must not render NaN")
})

test("insights fall back to dashes when jobs have no usage", () => {
  const html = renderBody({ tasks: [makeTask({})], view: "day" })
  assert.equal(insightValue(html, "Busiest day"), "—")
  assert.equal(insightValue(html, "Top model"), "—")
  assert.equal(insightValue(html, "Cache hit"), "0%")
})

test("zero-usage charts still render gridlines and zero value labels without NaN", () => {
  const html = renderBody({ tasks: [makeTask({})], view: "day" })
  assert.ok(html.includes("analytics-chart__grid"), "zero-usage charts must render gridlines")
  assert.ok(html.includes(">0</text>"), "zero values must render a zero label")
  assert.equal(html.includes("NaN"), false, "zero value labels must not render NaN")
})

test("job and model tables mark numeric columns", () => {
  const jobHtml = renderBody({ tasks: sampleTasks(), view: "job" })
  for (const heading of ["Tokens", "Cost", "Events"]) {
    assert.ok(
      jobHtml.includes(`<th scope="col" class="analytics__numeric">${heading}</th>`),
      `job table ${heading} header must be numeric`,
    )
  }
  assert.ok(jobHtml.includes('<th scope="col">Job</th>'), "job column must stay left aligned")
  assert.ok(
    jobHtml.includes('<td class="analytics__numeric" title="200">200</td>'),
    "job token cells must be numeric",
  )
  const modelHtml = renderBody({ tasks: sampleTasks(), view: "model" })
  for (const heading of ["Tokens", "Cost", "Jobs", "Events"]) {
    assert.ok(
      modelHtml.includes(`<th scope="col" class="analytics__numeric">${heading}</th>`),
      `model table ${heading} header must be numeric`,
    )
  }
})

test("closed AnalyticsSheet renders no markup", () => {
  const html = renderToStaticMarkup(
    createElement(AnalyticsSheet, {
      open: false,
      tasks: sampleTasks(),
      onClose: () => {},
    }),
  )
  assert.equal(html, "", "a closed sheet must render nothing")
  assert.equal(html.includes("Analytics"), false, "closed sheet must not leak its title")
})
