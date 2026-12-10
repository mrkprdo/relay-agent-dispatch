import assert from "node:assert/strict"
import { test } from "node:test"
import { createElement, type ComponentProps } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import type { RunnerState, Task } from "../../shared/types"
import { QueuePanel } from "./QueuePanel"

type QueuePanelProps = ComponentProps<typeof QueuePanel>

const runner: RunnerState = { running: false, currentTaskID: null, paused: false }
const noop = (): void => {}
const connectedText = ["Connected", "to", "the", "local", "relay"].join(" ")

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "t1",
    seq: 1,
    title: "Job",
    brief: "Brief",
    attachments: [],
    effort: {},
    status: "queued",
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
      tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
      startedAt: null,
      finishedAt: null,
    },
    summary: null,
    error: null,
    logs: [],
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
    ...overrides,
  }
}

function render(live: boolean, autoRun: boolean, tasks: Task[] = []): string {
  const props: QueuePanelProps = {
    tasks,
    selectedID: null,
    runner,
    live,
    hasProject: false,
    autoRun,
    pendingPermissions: 0,
    pendingInquiries: 0,
    now: 0,
    onSelect: noop,
    onNew: noop,
    onStart: noop,
    onPause: noop,
    onMove: noop,
    onReviewPermissions: noop,
    onReviewInquiries: noop,
  }
  return renderToStaticMarkup(createElement(QueuePanel, props))
}

function subtitle(html: string): string {
  const start = html.indexOf("queue__subtitle")
  if (start === -1) return ""
  const end = html.indexOf("</p>", start)
  return end === -1 ? html.slice(start) : html.slice(start, end)
}

function foot(html: string): string {
  const start = html.indexOf("queue__foot")
  if (start === -1) return ""
  const end = html.indexOf("</footer>", start)
  return end === -1 ? html.slice(start) : html.slice(start, end)
}

test("live true and autoRun false shows no footer", () => {
  const html = render(true, false)
  assert.equal(html.includes("queue__foot"), false, "footer must not render")
  assert.equal(html.includes(connectedText), false)
  assert.equal(html.includes("Reconnecting to the relay"), false)
  assert.equal(html.includes("signal-dot"), false)
  assert.equal(html.includes("Auto-run"), false)
})

test("live true and autoRun true shows no footer and Auto-run in subtitle", () => {
  const html = render(true, true)
  assert.equal(html.includes("queue__foot"), false, "footer must not render")
  assert.equal(foot(html).includes("Auto-run"), false, "footer must not show Auto-run")
  assert.ok(html.includes("Auto-run"), "Auto-run text must render")
  assert.ok(subtitle(html).includes("Auto-run"), "Auto-run text must render in subtitle")
  assert.equal(html.includes("signal-dot"), false, "signal dot must not render")
  assert.equal(html.includes(connectedText), false)
  assert.equal(html.includes("Reconnecting to the relay"), false)
})

test("live false shows offline text and signal dot", () => {
  const html = render(false, false)
  assert.ok(html.includes("queue__foot"), "footer must render")
  assert.ok(html.includes("signal-dot"), "signal dot must render")
  assert.ok(html.includes("Reconnecting to the relay"), "offline text must render")
  assert.equal(html.includes(connectedText), false)
})

test("live false and autoRun true shows offline text and Auto-run in subtitle", () => {
  const html = render(false, true)
  assert.ok(html.includes("queue__foot"), "footer must render")
  assert.ok(html.includes("signal-dot"), "signal dot must render")
  assert.ok(html.includes("Reconnecting to the relay"), "offline text must render")
  assert.ok(html.includes("Auto-run"), "Auto-run text must render")
  assert.ok(subtitle(html).includes("Auto-run"), "Auto-run text must render in subtitle")
  assert.equal(foot(html).includes("Auto-run"), false, "footer must not show Auto-run")
  assert.equal(html.includes(connectedText), false)
})

test("autoRun true shows Auto-run text inside queue__subtitle element", () => {
  const html = render(true, true)
  assert.ok(subtitle(html).includes("queue__subtitle"), "subtitle element must render")
  assert.ok(subtitle(html).includes("Auto-run"), "Auto-run text must render in subtitle")
  assert.ok(subtitle(html).includes("Nothing waiting"), "empty queue text must render in subtitle")
  assert.equal(html.includes("queue__auto"), false, "queue__auto class must not render")
  const offlineHtml = render(false, true)
  assert.ok(subtitle(offlineHtml).includes("Auto-run"), "Auto-run text must render in subtitle when offline")
})

test("autoRun true shows no Auto-run text inside queue__foot element", () => {
  const offlineHtml = render(false, true)
  assert.ok(foot(offlineHtml).includes("queue__foot"), "footer must render when offline")
  assert.equal(foot(offlineHtml).includes("Auto-run"), false, "footer must not show Auto-run")
  assert.ok(foot(offlineHtml).includes("Reconnecting to the relay"), "offline text must render in footer")
  const liveHtml = render(true, true)
  assert.equal(foot(liveHtml).includes("Auto-run"), false, "footer must not show Auto-run")
  assert.equal(liveHtml.includes("queue__foot"), false, "footer must not render when live")
})

test("queued tasks show counts and Auto-run text in subtitle", () => {
  const tasks = [makeTask()]
  const autoRunHtml = render(true, true, tasks)
  assert.ok(subtitle(autoRunHtml).includes("1 queued"), "queued count must render in subtitle")
  assert.ok(subtitle(autoRunHtml).includes("0 in flight"), "in flight count must render in subtitle")
  assert.ok(subtitle(autoRunHtml).includes("Auto-run"), "Auto-run text must render in subtitle")
  const noAutoRunHtml = render(true, false, tasks)
  assert.ok(subtitle(noAutoRunHtml).includes("1 queued"), "queued count must render in subtitle")
  assert.equal(subtitle(noAutoRunHtml).includes("Auto-run"), false, "subtitle must not show Auto-run")
})
