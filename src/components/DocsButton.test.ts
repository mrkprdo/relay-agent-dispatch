import assert from "node:assert/strict"
import { test } from "node:test"
import { createElement, type ComponentProps } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { MANUAL_SECTIONS } from "../manual/content"
import { DocsButton } from "./DocsButton"

type DocsButtonProps = ComponentProps<typeof DocsButton>

function render(props: DocsButtonProps): string {
  return renderToStaticMarkup(createElement(DocsButton, props))
}

function buttonTag(html: string): string {
  const tag = html.match(/<button[^>]*>/)?.[0]
  assert.ok(tag, "expected a DocsButton button element")
  return tag
}

test("known topic names its manual section in aria-label and title", () => {
  const shortcuts = MANUAL_SECTIONS.find((section) => section.id === "shortcuts")
  assert.ok(shortcuts, "expected a shortcuts manual section")
  const html = render({ docs: "shortcuts" })
  const tag = buttonTag(html)
  assert.ok(tag.includes('type="button"'), "DocsButton must be a plain button")
  assert.ok(tag.includes('data-docs="shortcuts"'), "data-docs must carry the topic")
  assert.ok(
    tag.includes(`aria-label="Open manual: ${shortcuts.title}"`),
    "aria-label must name the section",
  )
  assert.ok(
    tag.includes(`title="Open manual: ${shortcuts.title}"`),
    "title must name the section",
  )
})

test("unknown topic falls back to Manual in aria-label and title", () => {
  const tag = buttonTag(render({ docs: "no-such-topic" }))
  assert.ok(tag.includes('data-docs="no-such-topic"'), "data-docs must carry the topic")
  assert.ok(tag.includes('aria-label="Open manual: Manual"'), "aria-label must fall back")
  assert.ok(tag.includes('title="Open manual: Manual"'), "title must fall back")
})

test("explicit label overrides the section-derived accessible name", () => {
  const tag = buttonTag(render({ docs: "shortcuts", label: "Keyboard shortcuts help" }))
  assert.ok(
    tag.includes('aria-label="Keyboard shortcuts help"'),
    "an explicit label must set aria-label",
  )
  assert.ok(
    tag.includes('title="Keyboard shortcuts help"'),
    "an explicit label must set title",
  )
  assert.doesNotMatch(tag, /Open manual:/, "an explicit label replaces the derived name")
})

test("className is appended to icon-button and omitted by default", () => {
  assert.ok(
    buttonTag(render({ docs: "shortcuts", className: "extra" })).includes(
      'class="icon-button extra"',
    ),
    "className must be appended after icon-button",
  )
  assert.ok(
    buttonTag(render({ docs: "shortcuts" })).includes('class="icon-button"'),
    "the default class must be exactly icon-button",
  )
})

test("renders the question icon at size 14", () => {
  const html = render({ docs: "shortcuts" })
  assert.ok(html.includes('<svg width="14" height="14"'), "the icon must render at size 14")
  assert.ok(html.includes('aria-hidden="true"'), "the decorative icon must be aria-hidden")
})
