import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"

const topbar = readFileSync(new URL("./Topbar.tsx", import.meta.url), "utf8")
const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8")

function ruleHeight(selector: string): string {
  const start = styles.indexOf(`${selector} {`)
  assert.ok(start !== -1, `${selector} rule must exist`)
  const body = styles.slice(start, styles.indexOf("}", start))
  const match = body.match(/height:\s*(\d+)px/)
  assert.ok(match?.[1], `${selector} must declare a pixel height`)
  return match[1]
}

test("Topbar controls share one compact 32px height", () => {
  assert.equal(ruleHeight(".brand-mark"), "32")
  assert.equal(ruleHeight(".project-chip"), "32")
  assert.equal(ruleHeight(".git-chip"), "32")
  assert.equal(ruleHeight(".connection-chip"), "32")
  assert.equal(ruleHeight(".topbar .icon-button"), "32")
  assert.ok(styles.includes(".topbar { height: 44px;"), "density pass must keep the bar at 44px")
})
const app = readFileSync(new URL("../App.tsx", import.meta.url), "utf8")

function analyticsButton(source: string): string {
  const click = source.indexOf("onClick={onAnalytics}")
  assert.ok(click !== -1, "Analytics button must carry onAnalytics")
  const start = source.lastIndexOf("<button", click)
  const end = source.indexOf("</button>", click)
  assert.ok(start !== -1 && end !== -1, "Analytics button must exist")
  return source.slice(start, end + "</button>".length)
}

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
