import assert from "node:assert/strict"
import { test } from "node:test"
import { createElement, type ComponentProps } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { StatusLamp } from "./StatusLamp"

type StatusLampProps = ComponentProps<typeof StatusLamp>

const tones: StatusLampProps["tone"][] = ["live", "good", "bad", "warn", "idle"]

function render(props: StatusLampProps): string {
  return renderToStaticMarkup(createElement(StatusLamp, props))
}

test("each tone renders its lamp--<tone> class", () => {
  for (const tone of tones) {
    const html = render({ tone })
    assert.ok(
      html.includes(`class="lamp lamp--${tone}"`),
      `tone ${tone} must render lamp--${tone} with no extra class`,
    )
  }
})

test("pulse adds lamp--pulse only when enabled", () => {
  assert.ok(
    render({ tone: "good", pulse: true }).includes("lamp lamp--good lamp--pulse"),
    "pulse={true} must add lamp--pulse",
  )
  assert.equal(
    render({ tone: "good", pulse: false }).includes("lamp--pulse"),
    false,
    "pulse={false} must not add lamp--pulse",
  )
  assert.equal(
    render({ tone: "good" }).includes("lamp--pulse"),
    false,
    "omitting pulse must not add lamp--pulse",
  )
})

test("no label renders neither role nor aria-label", () => {
  const html = render({ tone: "idle" })
  assert.doesNotMatch(html, /\brole=/, "no role without a label")
  assert.doesNotMatch(html, /\baria-label=/, "no aria-label without a label")
})

test("label renders role img and aria-label", () => {
  const html = render({ tone: "bad", pulse: true, label: "Failed" })
  assert.ok(html.includes('role="img"'), "a label must set role=img")
  assert.ok(html.includes('aria-label="Failed"'), "a label must set aria-label")
})

test("empty label does not claim role img", () => {
  const html = render({ tone: "warn", label: "" })
  assert.doesNotMatch(html, /role="img"/, "an empty label must not set role=img")
})
