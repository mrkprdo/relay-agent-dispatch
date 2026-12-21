import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { createElement, type ComponentProps } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import type { RunnerState, Task } from "../../shared/types"
import {
  filterQueueTasks,
  QueuePanel,
  scrollJobCardIntoView,
  selectJobCard,
} from "./QueuePanel"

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

function render(live: boolean, autoRun: boolean, tasks: Task[] = [], searchOpen = false): string {
  const props: QueuePanelProps = {
    tasks,
    selectedID: null,
    runner,
    live,
    hasProject: false,
    autoRun,
    pendingPermissions: 0,
    pendingInquiries: 0,
    searchOpen,
    onSearchOpenChange: noop,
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

test("help and search buttons share the heading row", () => {
  const html = render(true, false, [makeTask()])
  assert.ok(html.includes("queue__heading"), "queue__heading row must render")
  assert.equal(html.includes("queue__tabs"), false, "queue__tabs row must be removed")
  assert.equal(html.includes("segmented"), false, "queue view segmented control must be removed")
  const heading = html.slice(
    html.indexOf("queue__heading"),
    html.indexOf("queue__subtitle"),
  )
  const title = heading.indexOf("queue__title")
  const docs = heading.indexOf('data-docs="new-job"')
  const search = heading.indexOf('aria-label="Search"')
  assert.ok(title !== -1, "Queue heading must render")
  assert.ok(docs !== -1, "help button must render")
  assert.ok(search !== -1, "search button must render")
  assert.ok(html.includes('aria-expanded="false"'), "search button must start collapsed")
  assert.ok(title < docs, "help button must follow the Queue heading")
  assert.ok(docs < search, "search button must sit at the right of the heading row")
})

test("search input does not render when search is closed", () => {
  const html = render(true, false, [makeTask()])
  assert.ok(html.includes("queue__search-toggle"), "search button must render when closed")
  assert.equal(html.includes("queue__search-inline"), false, "inline search must not render when closed")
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

test("search button click opens the inline search input", () => {
  assert.ok(queuePanelSource.includes("onClick={() => onSearchOpenChange(true)}"), "search button must open search")
  assert.ok(queuePanelSource.includes('className="queue__search-inline"'), "inline search must render when open")
  assert.ok(queuePanelSource.includes('placeholder="Search jobs"'), "search input must render when open")
})

test("searchOpen true renders the inline input with the icon inside", () => {
  const html = render(true, false, [makeTask()], true)
  assert.ok(html.includes("queue__search-inline"), "inline search must render when searchOpen is true")
  assert.ok(html.includes("queue__search-input"), "search input must render when searchOpen is true")
  assert.ok(html.includes('placeholder="Search jobs"'), "search placeholder must render when searchOpen is true")
  assert.equal(html.includes("queue__search-toggle"), false, "search button must give way to the input")
  assert.equal(html.includes("queue__search-row"), false, "search must not render on its own row")
  const heading = html.slice(
    html.indexOf("queue__heading"),
    html.indexOf("queue__subtitle"),
  )
  const input = heading.indexOf("queue__search-input")
  const icon = heading.indexOf("queue__search-icon")
  assert.ok(input !== -1 && icon !== -1, "search input and icon must sit in the heading row")
  assert.ok(input < icon, "search icon must render inside the input after its field")
})

test("searchOpen prop change focuses the search input", () => {
  const focusAt = queuePanelSource.indexOf("inputRef.current?.focus()")
  assert.ok(focusAt !== -1, "QueuePanel must focus the search input through inputRef")
  const effect = queuePanelSource.slice(Math.max(0, focusAt - 120), focusAt + 120)
  assert.ok(effect.includes("if (searchOpen)"), "focus effect must run when searchOpen is true")
  assert.ok(effect.includes("}, [searchOpen])"), "focus effect must depend on searchOpen")
  assert.ok(queuePanelSource.includes("ref={inputRef}"), "search input must carry inputRef")
})

test("search button title shows Search jobs (Ctrl+F)", () => {
  const html = render(true, false, [makeTask()])
  assert.ok(html.includes('title="Search jobs (Ctrl+F)"'), "search button must show the Ctrl+F title")
  assert.ok(queuePanelSource.includes('title="Search jobs (Ctrl+F)"'), "search button source must show the Ctrl+F title")
})

test("QueuePanel takes searchOpen and onSearchOpenChange props", () => {
  assert.ok(queuePanelSource.includes("searchOpen: boolean"), "QueuePanel props must carry searchOpen")
  assert.ok(
    queuePanelSource.includes("onSearchOpenChange: (open: boolean) => void"),
    "QueuePanel props must carry onSearchOpenChange",
  )
  assert.equal(
    queuePanelSource.includes("const [searchOpen, setSearchOpen]"),
    false,
    "QueuePanel must not hold internal searchOpen state",
  )
  assert.ok(queuePanelSource.includes("onSearchOpenChange(false)"), "closeSearch must call onSearchOpenChange(false)")
  assert.ok(queuePanelSource.includes("onSearchOpenChange(true)"), "search button must call onSearchOpenChange(true)")
})

test("blur closes the search input and clears the query", () => {
  assert.ok(queuePanelSource.includes("onBlur={closeSearch}"), "search input must close on blur")
  assert.ok(queuePanelSource.includes("function closeSearch()"), "closeSearch helper must exist")
  assert.ok(queuePanelSource.includes("onSearchOpenChange(false)"), "closeSearch must hide the search input")
  assert.ok(queuePanelSource.includes('setQuery("")'), "closeSearch must clear the query")
})

test("Escape closes the search input and clears the query", () => {
  assert.ok(queuePanelSource.includes('event.key === "Escape"'), "search input must check Escape")
  const escapeAt = queuePanelSource.indexOf('event.key === "Escape"')
  assert.ok(queuePanelSource.slice(escapeAt).includes("closeSearch()"), "Escape must call closeSearch")
})

test("search filter applies to the merged job list and attention grouping", () => {
  assert.ok(queuePanelSource.includes("filterQueueTasks("), "visible list must use the filter helper")
  assert.ok(
    queuePanelSource.includes("[...activeTasks, ...[...historyTasks].reverse()]"),
    "merged list must keep active jobs first and newest history first",
  )
  assert.ok(
    /filterQueueTasks\(\s*orderedTasks,\s*appliedQuery,/.test(queuePanelSource),
    "filter input must come from the merged list",
  )
  const tasks = [
    makeTask({ id: "h-old", status: "done" }),
    makeTask({ id: "a1", status: "running" }),
    makeTask({ id: "h-new", status: "failed" }),
  ]
  const html = render(true, false, tasks)
  const active = html.indexOf('data-job-id="a1"')
  const newest = html.indexOf('data-job-id="h-new"')
  const oldest = html.indexOf('data-job-id="h-old"')
  assert.ok(active !== -1 && newest !== -1 && oldest !== -1, "every job must render")
  assert.ok(newest < active && active < oldest, "failed jobs must sit in the Needs you group before the rest")
})

test("no-match query shows the no-matching-jobs text", () => {
  assert.ok(
    queuePanelSource.includes("No matching jobs. Try a different search or filter."),
    "no-match text must exist",
  )
  assert.ok(queuePanelSource.includes("queue__filters"), "queue filter controls must exist")
  assert.ok(queuePanelSource.includes("Needs you"), "Needs you group label must exist")
})

test("queue search styles exist", () => {
  assert.ok(queueStyles.includes(".queue__heading {"), "queue__heading style must exist")
  assert.ok(queueStyles.includes(".queue__search-toggle {"), "queue__search-toggle style must exist")
  assert.ok(queueStyles.includes(".queue__search-inline {"), "queue__search-inline style must exist")
  assert.ok(queueStyles.includes(".queue__search-icon {"), "queue__search-icon style must exist")
  assert.ok(queueStyles.includes(".queue__search-input {"), "queue__search-input style must exist")
  assert.equal(queueStyles.includes(".queue__search-row {"), false, "queue__search-row style must be removed")
  assert.equal(queueStyles.includes(".queue__tabs {"), false, "queue__tabs style must be removed")
})

test("queue heading matches the search input height and has no bottom padding", () => {
  const heading = queueStyles.match(/\.queue__heading \{([^}]*)\}/)?.[1] ?? ""
  const input = queueStyles.match(/\.queue__search-input \{([^}]*)\}/)?.[1] ?? ""
  assert.ok(heading.includes("height: 32px"), "heading must be as tall as the search input")
  assert.ok(input.includes("height: 32px"), "search input must stay 32px tall")
  for (const padding of ["24px 20px 0", "18px 16px 0", "12px 14px 0"]) {
    assert.ok(queueStyles.includes(`padding: ${padding};`), `queue__head must drop bottom padding: ${padding}`)
  }
})

test("selectJobCard clears applied filter, sets scroll target, and calls onSelect", () => {
  const calls: string[] = []
  let appliedQuery = "dashboard"
  let scrollTargetID: string | null = null
  let selectedID: string | null = null
  selectJobCard("t2", {
    setAppliedQuery: (value) => {
      appliedQuery = value
      calls.push(`applied:${value}`)
    },
    setScrollTargetID: (taskID) => {
      scrollTargetID = taskID
      calls.push(`target:${taskID}`)
    },
    onSelect: (taskID) => {
      selectedID = taskID
      calls.push(`select:${taskID}`)
    },
  })
  assert.deepEqual(calls, ["applied:", "target:t2", "select:t2"])
  assert.equal(appliedQuery, "")
  assert.equal(scrollTargetID, "t2")
  assert.equal(selectedID, "t2")
  assert.deepEqual(
    filterQueueTasks(filterTasks, appliedQuery).map((task) => task.id),
    ["t1", "t2", "t3"],
    "cleared applied filter must show all tasks",
  )
})

test("selectJobCard does not clear query text", () => {
  const start = queuePanelSource.indexOf("export function selectJobCard")
  const end = queuePanelSource.indexOf("\n}\n", start)
  assert.ok(start !== -1 && end !== -1, "selectJobCard helper must exist")
  const body = queuePanelSource.slice(start, end)
  assert.equal(body.includes("setQuery("), false, "selectJobCard must not call setQuery")
  assert.equal(body.includes("actions.setAppliedQuery"), true, "selectJobCard must clear appliedQuery")
  const queryClears = queuePanelSource.match(/setQuery\(""\)/g) ?? []
  assert.equal(queryClears.length, 1, "only closeSearch must clear query text")
})

test("closeSearch clears query and appliedQuery and hides the inline search", () => {
  const start = queuePanelSource.indexOf("function closeSearch()")
  const end = queuePanelSource.indexOf("\n  }", start)
  assert.ok(start !== -1 && end !== -1, "closeSearch helper must exist")
  const body = queuePanelSource.slice(start, end)
  assert.ok(body.includes('setQuery("")'), "closeSearch must clear query")
  assert.ok(body.includes('setAppliedQuery("")'), "closeSearch must clear appliedQuery")
  assert.ok(body.includes("onSearchOpenChange(false)"), "closeSearch must hide search row")
})

test("search change sets query and appliedQuery", () => {
  assert.ok(
    queuePanelSource.includes("setQuery(event.target.value)"),
    "search change must set query",
  )
  assert.ok(
    queuePanelSource.includes("setAppliedQuery(event.target.value)"),
    "search change must set appliedQuery",
  )
})

test("visible list and empty checks use appliedQuery", () => {
  assert.ok(
    /filterQueueTasks\([\s\S]*?appliedQuery,/.test(queuePanelSource),
    "visible list must use appliedQuery",
  )
  assert.ok(queuePanelSource.includes("appliedQuery.trim()"), "empty checks must use appliedQuery")
  assert.equal(queuePanelSource.includes("query.trim()"), false, "empty checks must not use query")
})

test("card mouse down handler calls preventDefault only", () => {
  assert.ok(
    queuePanelSource.includes("onMouseDown={(event) => event.preventDefault()}"),
    "card must prevent default on mouse down",
  )
})

test("card click Enter and Space use selectJobCard", () => {
  assert.ok(
    queuePanelSource.includes("onClick={() => selectJobCard(task.id, jobCardSelectionActions)}"),
    "card click must use selectJobCard",
  )
  const keyStart = queuePanelSource.indexOf('event.key === "Enter"')
  assert.ok(keyStart !== -1, "card must check Enter and Space")
  const body = queuePanelSource.slice(keyStart, keyStart + 300)
  assert.ok(
    body.includes("selectJobCard(task.id, jobCardSelectionActions)"),
    "Enter and Space must use selectJobCard",
  )
})

test("job cards render data-job-id and set card refs", () => {
  const html = render(true, false, [makeTask({ id: "t9" })])
  assert.ok(html.includes('data-job-id="t9"'), "card must render data-job-id")
  assert.ok(queuePanelSource.includes("data-job-id={task.id}"), "card must set data-job-id")
  assert.ok(
    queuePanelSource.includes("cardRefs.current.set(task.id, element)"),
    "card must set card ref callback",
  )
  assert.ok(
    queuePanelSource.includes("cardRefs.current.delete(task.id)"),
    "card ref callback must remove stale card refs",
  )
})

test("scrollJobCardIntoView scrolls with block nearest and clears target after call", () => {
  const calls: string[] = []
  const card = {
    scrollIntoView: (options: ScrollIntoViewOptions) => {
      calls.push(`scroll:${options.block ?? ""}`)
    },
  }
  const result = scrollJobCardIntoView(card, () => {
    calls.push("clear")
  })
  assert.equal(result, true)
  assert.deepEqual(calls, ["scroll:nearest", "clear"])
})

test("scrollJobCardIntoView does not clear target without card", () => {
  let cleared = false
  const clear = () => {
    cleared = true
  }
  assert.equal(scrollJobCardIntoView(null, clear), false)
  assert.equal(scrollJobCardIntoView(undefined, clear), false)
  assert.equal(cleared, false, "target must stay set without card")
})

test("selectJobCard still sets scroll target and calls onSelect with empty applied query", () => {
  const calls: string[] = []
  selectJobCard("t1", {
    setAppliedQuery: (value) => calls.push(`applied:${value}`),
    setScrollTargetID: (taskID) => calls.push(`target:${taskID}`),
    onSelect: (taskID) => calls.push(`select:${taskID}`),
  })
  assert.deepEqual(calls, ["applied:", "target:t1", "select:t1"])
})

test("card mouse down handler does not select close search or clear query", () => {
  const at = queuePanelSource.indexOf("onMouseDown={(event) => event.preventDefault()}")
  assert.ok(at !== -1, "card mouse down handler must exist")
  const body = queuePanelSource.slice(at, at + 80)
  assert.equal(body.includes("selectJobCard"), false, "mouse down must not select")
  assert.equal(body.includes("closeSearch"), false, "mouse down must not close search")
  assert.equal(body.includes("setQuery"), false, "mouse down must not clear query")
})

test("blur and Escape handlers call closeSearch", () => {
  assert.ok(queuePanelSource.includes("onBlur={closeSearch}"), "blur must call closeSearch")
  const escapeAt = queuePanelSource.indexOf('event.key === "Escape"')
  assert.ok(escapeAt !== -1, "input must check Escape")
  const body = queuePanelSource.slice(escapeAt, escapeAt + 120)
  assert.ok(body.includes("closeSearch()"), "Escape block must call closeSearch")
})

test("search change block sets query then appliedQuery from same value", () => {
  const at = queuePanelSource.indexOf("onChange={(event) => {")
  assert.ok(at !== -1, "search change block must exist")
  const body = queuePanelSource.slice(at, at + 160)
  const queryAt = body.indexOf("setQuery(event.target.value)")
  const appliedAt = body.indexOf("setAppliedQuery(event.target.value)")
  assert.ok(queryAt !== -1 && appliedAt !== -1, "change block must set query and appliedQuery")
  assert.ok(queryAt < appliedAt, "change block must set query before appliedQuery")
})

test("job card selection actions pass onSelect prop to selectJobCard", () => {
  const at = queuePanelSource.indexOf("const jobCardSelectionActions")
  assert.ok(at !== -1, "selection actions object must exist")
  const body = queuePanelSource.slice(at, at + 240)
  assert.ok(body.includes("setAppliedQuery,"), "selection actions must use setAppliedQuery state setter")
  assert.ok(body.includes("onSelect,"), "selection actions must pass onSelect prop")
  assert.ok(body.includes("scrollTargetIDRef.current = taskID"), "selection actions must set scroll target ref")
})

test("move buttons stop propagation before move call", () => {
  const stops = [...queuePanelSource.matchAll(/event\.stopPropagation\(\)/g)]
  assert.equal(stops.length, 2, "move up and move down buttons must stop propagation")
  assert.ok(queuePanelSource.includes("move(task.id, -1)"), "move up button must call move up")
  assert.ok(queuePanelSource.includes("move(task.id, 1)"), "move down button must call move down")
})

test("runner button keeps direct onSelect handler", () => {
  assert.ok(
    queuePanelSource.includes("onClick={() => onSelect(currentTask.id)}"),
    "runner button must keep direct onSelect handler",
  )
})

test("scroll effect uses selectedID appliedQuery and visible list", () => {
  assert.ok(
    queuePanelSource.includes("[selectedID, appliedQuery, visible]"),
    "scroll effect must use selectedID appliedQuery and visible list",
  )
  assert.ok(
    queuePanelSource.includes("scrollJobCardIntoView(card"),
    "scroll effect must call scrollJobCardIntoView",
  )
  const start = queuePanelSource.indexOf("export function scrollJobCardIntoView")
  const end = queuePanelSource.indexOf("\n}\n", start)
  assert.ok(start !== -1 && end !== -1, "scroll helper must exist")
  const body = queuePanelSource.slice(start, end)
  const scrollAt = body.indexOf('card.scrollIntoView({ block: "nearest" })')
  const clearAt = body.indexOf("clearScrollTarget()")
  assert.ok(scrollAt !== -1 && clearAt !== -1, "scroll helper must scroll and clear")
  assert.ok(scrollAt < clearAt, "scroll helper must clear target after scroll call")
})
