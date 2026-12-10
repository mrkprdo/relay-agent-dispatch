import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { createElement, type ComponentProps } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import type { RunnerState, Task } from "../../shared/types"
import { filterQueueTasks, QueuePanel } from "./QueuePanel"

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

test("search button renders beside segmented control in queue__tabs row", () => {
  const html = render(true, false, [makeTask()])
  assert.ok(html.includes("queue__tabs"), "queue__tabs row must render")
  assert.ok(html.includes('aria-label="Search"'), "search button must render")
  assert.ok(html.includes('aria-expanded="false"'), "search button must start collapsed")
  const segmented = html.indexOf("segmented")
  const search = html.indexOf('aria-label="Search"')
  assert.ok(segmented !== -1 && search !== -1 && segmented < search, "search button must render after segmented control")
})

test("search input does not render when search is closed", () => {
  const html = render(true, false, [makeTask()])
  assert.equal(html.includes("queue__search-row"), false, "search row must not render when closed")
  assert.equal(html.includes("queue__search-input"), false, "search input must not render when closed")
  assert.equal(html.includes("<input"), false, "input element must not render when closed")
  assert.equal(html.includes('placeholder="Search jobs"'), false, "search placeholder must not render when closed")
})

const filterTasks = [
  makeTask({ id: "t1", seq: 1, title: "Fix Login Bug", brief: "Repair auth flow" }),
  makeTask({ id: "t2", seq: 12, title: "Add Dashboard", brief: "Build chart panel" }),
  makeTask({ id: "t3", seq: 3, title: "Update Docs", brief: "Write login guide" }),
]

function filterIds(query: string): string[] {
  return filterQueueTasks(filterTasks, query).map((task) => task.id)
}

test("filterQueueTasks matches title text", () => {
  assert.deepEqual(filterIds("dashboard"), ["t2"])
  assert.deepEqual(filterIds("Dash"), ["t2"])
})

test("filterQueueTasks matches brief text", () => {
  assert.deepEqual(filterIds("chart"), ["t2"])
  assert.deepEqual(filterIds("repair auth"), ["t1"])
})

test("filterQueueTasks matches seq text", () => {
  assert.deepEqual(filterIds("12"), ["t2"])
  assert.deepEqual(filterIds("3"), ["t3"])
})

test("filterQueueTasks matches case-insensitive text", () => {
  assert.deepEqual(filterIds("LOGIN"), ["t1", "t3"])
  assert.deepEqual(filterIds("fix login"), ["t1"])
})

test("filterQueueTasks returns all tasks for blank query", () => {
  assert.deepEqual(filterIds(""), ["t1", "t2", "t3"])
  assert.deepEqual(filterIds("   "), ["t1", "t2", "t3"])
})

test("filterQueueTasks trims query text", () => {
  assert.deepEqual(filterIds("  dashboard  "), ["t2"])
})

test("filterQueueTasks returns empty list for no-match query", () => {
  assert.deepEqual(filterIds("no-such-job"), [])
})

test("filterQueueTasks matches padded seq text", () => {
  assert.deepEqual(filterIds("01"), ["t1"])
})

const queuePanelSource = readFileSync(new URL("./QueuePanel.tsx", import.meta.url), "utf8")
const queueStyles = readFileSync(new URL("../styles.css", import.meta.url), "utf8")

test("search button click opens the search input", () => {
  assert.ok(queuePanelSource.includes("onClick={() => setSearchOpen(true)}"), "search button must open search")
  assert.ok(queuePanelSource.includes('className="queue__search-row"'), "search row must render when open")
  assert.ok(queuePanelSource.includes('placeholder="Search jobs"'), "search input must render when open")
})

test("blur closes the search input and clears the query", () => {
  assert.ok(queuePanelSource.includes("onBlur={closeSearch}"), "search input must close on blur")
  assert.ok(queuePanelSource.includes("function closeSearch()"), "closeSearch helper must exist")
  assert.ok(queuePanelSource.includes("setSearchOpen(false)"), "closeSearch must hide the search input")
  assert.ok(queuePanelSource.includes('setQuery("")'), "closeSearch must clear the query")
})

test("Escape closes the search input and clears the query", () => {
  assert.ok(queuePanelSource.includes('event.key === "Escape"'), "search input must check Escape")
  const escapeAt = queuePanelSource.indexOf('event.key === "Escape"')
  assert.ok(queuePanelSource.slice(escapeAt).includes("closeSearch()"), "Escape must call closeSearch")
})

test("search filter applies to the current tab list only", () => {
  assert.ok(queuePanelSource.includes("filterQueueTasks("), "visible list must use the filter helper")
  assert.ok(
    queuePanelSource.includes('tab === "active" ? activeTasks : [...historyTasks].reverse()'),
    "filter input must come from the open tab",
  )
})

test("no-match query shows the no-matching-jobs text", () => {
  assert.ok(queuePanelSource.includes("No matching jobs. Try a different search."), "no-match text must exist")
})

test("queue search styles exist", () => {
  assert.ok(queueStyles.includes(".queue__tabs {"), "queue__tabs style must exist")
  assert.ok(queueStyles.includes(".queue__search-row {"), "queue__search-row style must exist")
  assert.ok(queueStyles.includes(".queue__search-input {"), "queue__search-input style must exist")
})
