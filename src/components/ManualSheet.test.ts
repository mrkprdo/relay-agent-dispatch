import assert from "node:assert/strict"
import { test } from "node:test"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { MANUAL_SECTIONS } from "../manual/content"
import { SHORTCUT_HELP } from "../lib/shortcuts"
import { TERMINAL_SHORTCUT_HELP } from "../lib/terminal-keys"
import { DocsButton } from "./DocsButton"
import { ManualSheetBody } from "./ManualSheet"

function renderBody(props: {
  topic?: string | null
  showOnStartup?: boolean
}): string {
  return renderToStaticMarkup(
    createElement(ManualSheetBody, {
      topic: props.topic ?? null,
      showOnStartup: props.showOnStartup ?? false,
      onShowOnStartupChange: () => {},
      onClose: () => {},
    }),
  )
}

function checkboxTag(html: string): string {
  const tag = html.match(/<input[^>]*type="checkbox"[^>]*>/)?.[0]
  assert.ok(tag, "expected a checkbox input")
  return tag
}

test("ManualSheetBody renders every manual section", () => {
  const html = renderBody({})
  for (const section of MANUAL_SECTIONS) {
    assert.ok(
      html.includes(`id="manual-${section.id}"`),
      `missing id="manual-${section.id}"`,
    )
    assert.ok(
      html.includes(`data-manual-section="${section.id}"`),
      `missing data-manual-section for ${section.id}`,
    )
    assert.ok(html.includes(section.title), `missing title ${section.title}`)
  }
  assert.equal(MANUAL_SECTIONS.length, 16)
})

test("ManualSheetBody renders generated shortcut rows", () => {
  const html = renderBody({ topic: "shortcuts" })
  for (const entry of SHORTCUT_HELP) {
    assert.ok(html.includes(entry.keys), `missing app shortcut ${entry.keys}`)
    assert.ok(html.includes(entry.label), `missing app label ${entry.label}`)
  }
  for (const entry of TERMINAL_SHORTCUT_HELP) {
    assert.ok(html.includes(entry.keys), `missing terminal shortcut ${entry.keys}`)
    assert.ok(html.includes(entry.label), `missing terminal label ${entry.label}`)
  }
  assert.ok(html.includes("Ctrl+N"), "expected Ctrl+N from SHORTCUT_HELP")
  assert.ok(html.includes("Ctrl+C"), "expected Ctrl+C from TERMINAL_SHORTCUT_HELP")
  assert.ok(html.includes("<kbd"), "shortcut keys must render inside kbd elements")
})

test("ManualSheetBody checkbox reflects showOnStartup both ways", () => {
  const checked = checkboxTag(renderBody({ showOnStartup: true }))
  assert.match(checked, /\bchecked(?:="")?(?=[\s/>])/, "checked prop must render checked")
  const unchecked = checkboxTag(renderBody({ showOnStartup: false }))
  assert.doesNotMatch(unchecked, /\bchecked(?:="")?(?=[\s/>])/, "unchecked prop must not render checked")
  const html = renderBody({ showOnStartup: true })
  assert.ok(html.includes("Show on startup"), "startup checkbox label must render")
  assert.doesNotMatch(html, /manual__startup-hint/, "startup helper hint must not render")
  assert.ok(html.includes("Close"), "close button must render")
})

test("ManualSheetBody marks the known topic in the table of contents", () => {
  const html = renderBody({ topic: "shortcuts" })
  assert.ok(html.includes('aria-current="true"'), "known topic must set aria-current")
})

test("ManualSheetBody handles unknown and null topics without throwing", () => {
  assert.doesNotThrow(() => renderBody({ topic: "no-such-section" }))
  assert.doesNotThrow(() => renderBody({ topic: null }))
  assert.doesNotThrow(() => renderBody({}))
  const html = renderBody({ topic: "no-such-section" })
  for (const section of MANUAL_SECTIONS) {
    assert.ok(html.includes(`id="manual-${section.id}"`))
  }
})

test("DocsButton renders data-docs and manual title without touching window", () => {
  const shortcuts = MANUAL_SECTIONS.find((section) => section.id === "shortcuts")
  assert.ok(shortcuts)
  const html = renderToStaticMarkup(createElement(DocsButton, { docs: "shortcuts" }))
  assert.ok(html.includes('data-docs="shortcuts"'), "data-docs must carry the topic")
  assert.ok(
    html.includes(`Open manual: ${shortcuts.title}`),
    "aria-label/title must name the section",
  )
  assert.ok(html.includes('type="button"'), "DocsButton must be a button")
})

test("DocsButton falls back to Manual for unknown topics", () => {
  const html = renderToStaticMarkup(createElement(DocsButton, { docs: "unknown-topic" }))
  assert.ok(html.includes('data-docs="unknown-topic"'))
  assert.ok(html.includes("Open manual: Manual"), "unknown topic must fall back to Manual")
})
