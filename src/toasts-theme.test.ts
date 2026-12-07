import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { Toasts, type ToastItem } from "./components/Toasts"

const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8")
const componentSource = readFileSync(new URL("./components/Toasts.tsx", import.meta.url), "utf8")

const kinds = ["error", "info", "success", "warning"] as const
type ToastKind = (typeof kinds)[number]

function ruleBody(haystack: string, selector: string): string | null {
  let from = 0
  while (true) {
    const start = haystack.indexOf(selector, from)
    if (start === -1) return null
    const next = haystack[start + selector.length]
    if (next !== undefined && /[A-Za-z0-9_-]/.test(next)) {
      from = start + selector.length
      continue
    }
    const open = haystack.indexOf("{", start)
    const close = open === -1 ? -1 : haystack.indexOf("}", open)
    assert.ok(open !== -1 && close !== -1, `unterminated ${selector} rule`)
    return haystack.slice(open + 1, close)
  }
}

function toastBlock(): string {
  const start = css.indexOf("/* ---------- Snackbars")
  assert.ok(start !== -1, "expected Snackbars section in styles.css")
  const end = css.indexOf("/* ---------- Empty state", start)
  assert.ok(end !== -1, "expected Empty state section after the toast block")
  return css.slice(start, end)
}

test("toast surface uses inverse-surface theme tokens", () => {
  const body = ruleBody(css, ".toast")
  assert.ok(body, "expected a base .toast rule")
  assert.ok(
    body.includes("background: var(--md-sys-color-inverse-surface)"),
    "toast background must use --md-sys-color-inverse-surface",
  )
  assert.ok(
    body.includes("color: var(--md-sys-color-inverse-on-surface)"),
    "toast text must use --md-sys-color-inverse-on-surface",
  )
})

test("every toast kind has a themed icon rule with no hardcoded color", () => {
  for (const kind of kinds) {
    const selector = `.toast--${kind} .toast__icon`
    const body = ruleBody(css, selector)
    assert.ok(body, `missing ${selector} rule`)
    const color = body.match(/color:\s*([^;]+);/)?.[1]?.trim()
    assert.ok(color, `${selector} must declare a color`)
    assert.ok(
      color.includes("var(--md-sys-color-"),
      `${selector} color must reference a theme token, got ${color}`,
    )
  }
  const block = toastBlock()
  assert.ok(
    !/#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/.test(block),
    "toast block must not contain hardcoded hex colors",
  )
})

test("toast kind-to-icon map names four distinct icons", () => {
  const mapBody = componentSource.match(/kindIcons[^=]*=\s*\{([\s\S]*?)\}/)?.[1]
  assert.ok(mapBody, "expected a kindIcons map in Toasts.tsx")
  const entries = [...mapBody.matchAll(/(\w+):\s*"([\w-]+)"/g)]
  const byKind = new Map(entries.map((entry) => [entry[1], entry[2]]))
  for (const kind of kinds) {
    assert.ok(byKind.has(kind), `kindIcons must map the ${kind} kind`)
  }
  assert.equal(
    new Set(byKind.values()).size,
    kinds.length,
    `toast kinds must map to distinct icons, got ${JSON.stringify([...byKind])}`,
  )
})

test("each toast kind renders its class with a distinct icon", () => {
  const rendered = new Map<ToastKind, string>()
  for (const kind of kinds) {
    const item: ToastItem = { id: `toast-${kind}`, kind, message: `${kind} message` }
    const html = renderToStaticMarkup(
      createElement(Toasts, { items: [item], onDismiss: () => {} }),
    )
    assert.ok(
      html.includes(`toast toast--${kind}`),
      `rendered toast must carry the toast--${kind} class`,
    )
    assert.ok(html.includes(`${kind} message`), "rendered toast must show its message")
    const inner = html.match(/<span class="toast__icon">([\s\S]*?)<\/span>/)?.[1]
    assert.ok(inner, `toast--${kind} must render an icon`)
    rendered.set(kind, inner)
  }
  assert.equal(
    new Set(rendered.values()).size,
    kinds.length,
    "rendered toast icons must be distinct for every kind",
  )
})
