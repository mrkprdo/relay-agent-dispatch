import assert from "node:assert/strict"
import { test } from "node:test"
import { createElement, type ComponentProps } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { Switch } from "./Switch"

type SwitchProps = ComponentProps<typeof Switch>

function render(props: Partial<SwitchProps>): string {
  return renderToStaticMarkup(
    createElement(Switch, {
      checked: false,
      onChange: () => {},
      label: "Auto-run",
      ...props,
    }),
  )
}

function buttonTag(html: string): string {
  const tag = html.match(/<button[^>]*>/)?.[0]
  assert.ok(tag, "expected a switch button element")
  return tag
}

const disabledAttribute = /\sdisabled(?:="")?(?=[\s>])/

test("checked renders is-on and aria-checked true", () => {
  const html = render({ checked: true })
  const tag = buttonTag(html)
  assert.ok(tag.includes('role="switch"'), "the control must announce role=switch")
  assert.ok(tag.includes('aria-checked="true"'), "checked must set aria-checked=true")
  assert.ok(tag.includes('class="switch is-on"'), "checked must add is-on")
  assert.ok(tag.includes('aria-label="Auto-run"'), "the button must carry the label")
})

test("unchecked renders neither is-on nor aria-checked true", () => {
  const html = render({ checked: false })
  const tag = buttonTag(html)
  assert.ok(tag.includes('aria-checked="false"'), "unchecked must set aria-checked=false")
  assert.ok(tag.includes('class="switch"'), "unchecked must render the bare switch class")
  assert.doesNotMatch(tag, /is-on/, "unchecked must not add is-on")
})

test("label text renders inside the row", () => {
  const html = render({ label: "Auto-approve" })
  assert.ok(
    html.includes('<span class="switch-row__label">Auto-approve</span>'),
    "the visible label must render the label prop",
  )
})

test("description renders only when provided", () => {
  const withDescription = render({ description: "Starts queued jobs automatically" })
  assert.ok(
    withDescription.includes(
      '<span class="switch-row__desc">Starts queued jobs automatically</span>',
    ),
    "a provided description must render",
  )
  assert.equal(
    render({}).includes("switch-row__desc"),
    false,
    "omitting description must not render a description element",
  )
  assert.equal(
    render({ description: "" }).includes("switch-row__desc"),
    false,
    "an empty description must not render a description element",
  )
})

test("disabled disables the button and marks the row", () => {
  const html = render({ disabled: true })
  assert.match(buttonTag(html), disabledAttribute, "disabled must disable the button")
  assert.ok(
    html.includes('<label class="switch-row is-disabled">'),
    "disabled must add is-disabled to the row",
  )
})

test("enabled leaves the button and row untouched", () => {
  const html = render({ checked: true })
  assert.doesNotMatch(buttonTag(html), disabledAttribute, "enabled must not disable the button")
  assert.ok(html.includes('<label class="switch-row">'), "enabled row has the bare class")
  assert.doesNotMatch(html, /is-disabled/, "enabled must not add is-disabled")
})
