import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"

const topbar = readFileSync(new URL("./Topbar.tsx", import.meta.url), "utf8")
const app = readFileSync(new URL("../App.tsx", import.meta.url), "utf8")

function projectOpenButton(source: string): string {
  const click = source.indexOf("onClick={onProjects}")
  assert.ok(click !== -1, "Open a project button must carry onProjects")
  const start = source.lastIndexOf("<button", click)
  const end = source.indexOf("</button>", click)
  assert.ok(start !== -1 && end !== -1, "Open a project button must exist")
  return source.slice(start, end + "</button>".length)
}

function analyticsButton(source: string): string {
  const click = source.indexOf("onClick={onAnalytics}")
  assert.ok(click !== -1, "Analytics button must carry onAnalytics")
  const start = source.lastIndexOf("<button", click)
  const end = source.indexOf("</button>", click)
  assert.ok(start !== -1 && end !== -1, "Analytics button must exist")
  return source.slice(start, end + "</button>".length)
}

test("Topbar gives a project-open button with plus icon and Open a project text", () => {
  const button = projectOpenButton(topbar)
  assert.ok(
    button.includes('className="project-open"'),
    "button must carry the project-open class",
  )
  assert.ok(button.includes("onClick={onProjects}"), "button must call onProjects")
  assert.ok(button.includes('<Icon name="plus"'), "button must show the plus icon")
  assert.ok(
    button
      .split("\n")
      .map((line) => line.trim())
      .includes("Open a project"),
    "button must show the Open a project text",
  )
})

test("Topbar drops chip name text, chevron-down icon and projectName helper", () => {
  const button = projectOpenButton(topbar)
  assert.ok(!button.includes("project-chip"), "button must not keep the project-chip class")
  assert.ok(!button.includes("chevron-down"), "button must not show the chevron-down icon")
  assert.ok(!button.includes("projectName("), "button must not show the project name")
  assert.ok(!topbar.includes("function projectName"), "projectName helper must be removed")
  assert.ok(!topbar.includes("project-chip"), "Topbar must not keep project-chip text")
})

test("TopbarProps carries onAnalytics and Topbar uses onAnalytics", () => {
  assert.ok(topbar.includes("onAnalytics: () => void"), "TopbarProps must carry onAnalytics")
  assert.ok(
    analyticsButton(topbar).includes("onClick={onAnalytics}"),
    "Analytics button must call onAnalytics",
  )
})

test("Analytics button is a labeled chart button in the topbar actions", () => {
  const button = analyticsButton(topbar)
  assert.ok(button.includes('title="Analytics"'), "Analytics button must carry the Analytics title")
  assert.ok(
    button.includes('aria-label="Analytics"'),
    "Analytics button must carry the Analytics aria-label",
  )
  assert.ok(button.includes('<Icon name="chart"'), "Analytics button must show the chart icon")
  assert.ok(
    button
      .split("\n")
      .map((line) => line.trim())
      .includes("Analytics"),
    "Analytics button must show the Analytics text label",
  )
  const actions = topbar.indexOf('className="topbar__actions"')
  const buttonStart = topbar.indexOf(button)
  assert.ok(actions !== -1, "topbar actions must exist")
  assert.ok(buttonStart > actions, "Analytics button must sit in the topbar actions")
})

test("App gives AnalyticsSheet the open, tasks and onClose props", () => {
  assert.ok(
    app.includes('import { AnalyticsSheet } from "./components/AnalyticsSheet"'),
    "App must import AnalyticsSheet",
  )
  const start = app.indexOf("<AnalyticsSheet")
  assert.ok(start !== -1, "App must render AnalyticsSheet")
  const block = app.slice(start, app.indexOf("/>", start))
  assert.ok(block.includes("open={analyticsOpen}"), "AnalyticsSheet must carry the open prop")
  assert.ok(block.includes("tasks={state.tasks}"), "AnalyticsSheet must carry the tasks prop")
  assert.ok(
    block.includes("onClose={() => setAnalyticsOpen(false)}"),
    "AnalyticsSheet must carry the onClose prop",
  )
  assert.ok(
    app.includes("onAnalytics={() => setAnalyticsOpen(true)}"),
    "Topbar must open AnalyticsSheet through onAnalytics",
  )
})

test("App holds jobSearchOpen state and gives search props to QueuePanel", () => {
  assert.ok(
    app.includes("const [jobSearchOpen, setJobSearchOpen] = useState(false)"),
    "App must hold jobSearchOpen state",
  )
  const start = app.indexOf("<QueuePanel")
  assert.ok(start !== -1, "App must render QueuePanel")
  const block = app.slice(start, app.indexOf("/>", start))
  assert.ok(block.includes("searchOpen={jobSearchOpen}"), "QueuePanel must carry the searchOpen prop")
  assert.ok(
    block.includes("onSearchOpenChange={setJobSearchOpen}"),
    "QueuePanel must carry the onSearchOpenChange prop",
  )
})

test("App search-jobs branch sets jobSearchOpen after the modalOpen guard", () => {
  const guardAt = app.indexOf("if (modalOpen) return")
  assert.ok(guardAt !== -1, "App must carry the modalOpen guard")
  const branchAt = app.indexOf('if (action === "search-jobs")', guardAt)
  assert.ok(branchAt !== -1, "App must carry the search-jobs branch after the modalOpen guard")
  const body = app.slice(branchAt, branchAt + 200)
  assert.ok(body.includes("event.preventDefault()"), "search-jobs branch must prevent default")
  assert.ok(body.includes("setJobSearchOpen(true)"), "search-jobs branch must set jobSearchOpen true")
  assert.ok(
    body.indexOf("event.preventDefault()") < body.indexOf("setJobSearchOpen(true)"),
    "search-jobs branch must prevent default before setJobSearchOpen(true)",
  )
  const typingAt = app.indexOf("const typing =", branchAt)
  assert.ok(typingAt !== -1, "App must carry the typing guard after shortcut actions")
  assert.ok(
    branchAt < typingAt,
    "search-jobs branch must run before the typing guard so Ctrl+F works in text fields",
  )
})

test("App guards shortcuts and deep links for AnalyticsSheet", () => {
  assert.ok(
    app.includes("const [analyticsOpen, setAnalyticsOpen] = useState(false)"),
    "App must hold analyticsOpen state",
  )
  assert.ok(
    app.includes('if (sheet === "analytics") setAnalyticsOpen(true)'),
    "App must open AnalyticsSheet from the analytics sheet and hash check",
  )
  const modalStart = app.indexOf("const modalOpen =")
  assert.ok(modalStart !== -1, "App must carry the modalOpen guard")
  const modalBlock = app.slice(modalStart, app.indexOf("if (action)", modalStart))
  assert.ok(modalBlock.includes("analyticsOpen ||"), "modalOpen guard must include analyticsOpen")
  assert.ok(
    app.includes("    analyticsOpen,\n    transcript,"),
    "keydown effect dependency list must include analyticsOpen",
  )
})
