import assert from "node:assert/strict"
import { test } from "node:test"
import { createElement, type ComponentProps } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { Icon, type IconName } from "./Icon"

type IconProps = ComponentProps<typeof Icon>

const names: IconName[] = [
  "plus",
  "play",
  "pause",
  "settings",
  "folder",
  "chevron-right",
  "chevron-down",
  "chevron-up",
  "chevron-left",
  "arrow-left",
  "arrow-right",
  "x",
  "external",
  "retry",
  "trash",
  "check",
  "check-circle",
  "alert",
  "alert-circle",
  "clock",
  "terminal",
  "queue",
  "inbox",
  "layers",
  "git",
  "cpu",
  "shield",
  "stop",
  "question",
  "edit",
  "scan",
  "arrow-up",
  "arrow-down",
  "spark",
  "bolt",
  "link",
  "loader",
  "dot",
  "sun",
  "moon",
  "palette",
  "filter",
  "more-vert",
  "menu",
  "message",
  "fork",
  "paperclip",
  "minimize",
  "maximize",
  "restore",
  "download",
  "book",
  "chart",
  "search",
]

function render(props: IconProps): string {
  return renderToStaticMarkup(createElement(Icon, props))
}

function innerMarkup(html: string): string {
  const start = html.indexOf(">")
  const end = html.lastIndexOf("</svg>")
  assert.ok(start >= 0 && end > start, "expected svg markup with a closing tag")
  return html.slice(start + 1, end)
}

test("the hardcoded icon name list covers every icon exactly once", () => {
  assert.equal(names.length, 54, "the list must name all 54 icons")
  assert.equal(new Set(names).size, 54, "the list must not duplicate a name")
})

test("every icon name renders non-empty svg markup at the default size", () => {
  for (const name of names) {
    const html = render({ name })
    assert.ok(html.startsWith("<svg"), `${name} must render an svg element`)
    assert.ok(html.includes('viewBox="0 0 24 24"'), `${name} must use the 24x24 viewBox`)
    assert.ok(html.includes('aria-hidden="true"'), `${name} must be aria-hidden`)
    assert.ok(html.includes('width="16"'), `${name} must default to width 16`)
    assert.ok(html.includes('height="16"'), `${name} must default to height 16`)
    assert.ok(
      innerMarkup(html).trim().length > 0,
      `${name} must render non-empty inner svg markup`,
    )
  }
})

test("custom size is respected in both dimensions", () => {
  const html = render({ name: "check", size: 24 })
  assert.ok(html.includes('width="24"'), "size 24 must set width 24")
  assert.ok(html.includes('height="24"'), "size 24 must set height 24")
  assert.doesNotMatch(html, /width="16"/, "size 24 must not keep the default width")
})

test("extra svg props pass through to the svg element", () => {
  const html = render({ name: "check", className: "icon-extra" })
  assert.ok(html.includes('class="icon-extra"'), "className must reach the svg element")
})

test("spot-checked names render their own paths", () => {
  assert.ok(
    render({ name: "plus" }).includes('d="M12 5v14M5 12h14"'),
    "plus must render its cross path",
  )
  assert.ok(
    render({ name: "check" }).includes('d="M4 12.5l5 5L20 6.5"'),
    "check must render its tick path",
  )
  assert.ok(
    render({ name: "dot" }).includes('<circle cx="12" cy="12" r="4"'),
    "dot must render its filled circle",
  )
})
