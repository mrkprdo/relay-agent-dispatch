import assert from "node:assert/strict"
import { test } from "node:test"
import { createElement, type ComponentProps } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import type { RunnerState } from "../../shared/types"
import { QueuePanel } from "./QueuePanel"

type QueuePanelProps = ComponentProps<typeof QueuePanel>

const runner: RunnerState = { running: false, currentTaskID: null, paused: false }
const noop = (): void => {}
const connectedText = ["Connected", "to", "the", "local", "relay"].join(" ")

function render(live: boolean, autoRun: boolean): string {
  const props: QueuePanelProps = {
    tasks: [],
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

test("live true and autoRun false shows no footer", () => {
  const html = render(true, false)
  assert.equal(html.includes("queue__foot"), false, "footer must not render")
  assert.equal(html.includes(connectedText), false)
  assert.equal(html.includes("Reconnecting to the relay"), false)
  assert.equal(html.includes("signal-dot"), false)
  assert.equal(html.includes("Auto-run"), false)
})

test("live true and autoRun true shows Auto-run and no signal dot", () => {
  const html = render(true, true)
  assert.ok(html.includes("queue__foot"), "footer must render")
  assert.ok(html.includes("Auto-run"), "Auto-run chip must render")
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

test("live false and autoRun true shows offline text and Auto-run", () => {
  const html = render(false, true)
  assert.ok(html.includes("queue__foot"), "footer must render")
  assert.ok(html.includes("signal-dot"), "signal dot must render")
  assert.ok(html.includes("Reconnecting to the relay"), "offline text must render")
  assert.ok(html.includes("Auto-run"), "Auto-run chip must render")
  assert.equal(html.includes(connectedText), false)
})
