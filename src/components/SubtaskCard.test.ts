import assert from "node:assert/strict"
import { test } from "node:test"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import type { Subtask } from "../../shared/types"
import { SubtaskCard } from "./SubtaskCard"

const quickShot: Subtask = {
  id: "q1",
  title: "Quick shot",
  instructions: "Answer the question directly.",
  acceptance: "",
  files: [],
  dependsOn: [],
  status: "done",
  sessionID: null,
  result: "The answer",
  error: null,
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
  startedAt: 1000,
  finishedAt: 2000,
}

const openAttribute = /\sopen(?:="")?(?=[\s>])/

function render(defaultReportOpen?: boolean, agentLabel?: string | null): string {
  return renderToStaticMarkup(
    createElement(SubtaskCard, {
      subtask: quickShot,
      now: 2000,
      onTranscript: () => {},
      ...(defaultReportOpen === undefined ? {} : { defaultReportOpen }),
      ...(agentLabel === undefined ? {} : { agentLabel }),
    }),
  )
}

function renderSubtask(subtask: Subtask): string {
  return renderToStaticMarkup(
    createElement(SubtaskCard, {
      subtask,
      now: 2000,
      onTranscript: () => {},
    }),
  )
}

function reportTag(html: string): string {
  const tag = html.match(/<details[^>]*subtask__report[^>]*>/)?.[0]
  assert.ok(tag, "expected a Subagent report <details> element")
  return tag
}

test("quick shot report renders open by default", () => {
  const html = render(true)
  const tag = reportTag(html)
  assert.match(tag, openAttribute, "defaultReportOpen must set the open attribute")
  assert.ok(html.includes("The answer"), "the report must render the subtask result")
})

test("report stays collapsed without defaultReportOpen", () => {
  const tag = reportTag(render())
  assert.doesNotMatch(tag, openAttribute, "omitting defaultReportOpen must not open the report")
})

test("report stays collapsed when defaultReportOpen is false", () => {
  const tag = reportTag(render(false))
  assert.doesNotMatch(tag, openAttribute, "defaultReportOpen={false} must not open the report")
})

test("agent chip appears when agentLabel is provided", () => {
  const html = render(undefined, "Investigator")
  assert.ok(
    html.includes("Agent · Investigator"),
    "the agent chip must show the assigned agent label",
  )
  assert.match(html, /class="dep-chip"[^>]*>Agent · Investigator/)
})

test("instructions markdown list renders list elements", () => {
  const html = renderSubtask({
    ...quickShot,
    instructions: "- First step\n- Second step",
  })
  assert.ok(
    html.includes('class="markdown-text subtask__instructions"'),
    html,
  )
  assert.ok(html.includes("<ul>"), html)
  assert.ok(html.includes("<li>First step</li>"), html)
  assert.ok(html.includes("<li>Second step</li>"), html)
})

test("result markdown list renders list elements in subtask result div", () => {
  const html = renderSubtask({
    ...quickShot,
    result: "- Alpha result\n- Beta result",
  })
  assert.ok(html.includes('class="subtask__result"'), html)
  assert.ok(html.includes("<ul>"), html)
  assert.ok(html.includes("<li>Alpha result</li>"), html)
  assert.ok(html.includes("<li>Beta result</li>"), html)
})

test("agent chip is absent by default", () => {
  assert.equal(render().includes("Agent ·"), false, "no agent chip without an agentLabel")
  assert.equal(
    render(undefined, null).includes("Agent ·"),
    false,
    "no agent chip when agentLabel is null",
  )
})
