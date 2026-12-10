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

const expectedKindTheme: Record<ToastKind, { background: string; color: string }> = {
  error: {
    background: "var(--md-sys-color-error-container)",
    color: "var(--md-sys-color-on-error-container)",
  },
  success: {
    background: "var(--md-sys-color-success-container)",
    color: "var(--md-sys-color-on-success-container)",
  },
  warning: {
    background: "var(--md-sys-color-warning-container)",
    color: "var(--md-sys-color-on-warning-container)",
  },
  info: {
    background: "var(--md-sys-color-primary-container)",
    color: "var(--md-sys-color-on-primary-container)",
  },
}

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

test("every toast kind declares theme-token background and color", () => {
  for (const kind of kinds) {
    const selector = `.toast--${kind}`
    const body = ruleBody(css, selector)
    assert.ok(body, `missing ${selector} rule`)
    const expected = expectedKindTheme[kind]
    const background = body.match(/background:\s*([^;]+);/)?.[1]?.trim()
    assert.ok(background, `${selector} must declare a background`)
    assert.ok(
      background.includes("var(--md-sys-color-"),
      `${selector} background must reference a theme token, got ${background}`,
    )
    assert.ok(
      body.includes(`background: ${expected.background}`),
      `${selector} background must be ${expected.background}, got ${background}`,
    )
    const color = body.match(/(?<![A-Za-z-])color:\s*([^;]+);/)?.[1]?.trim()
    assert.ok(color, `${selector} must declare a text color`)
    assert.ok(
      color.includes("var(--md-sys-color-"),
      `${selector} color must reference a theme token, got ${color}`,
    )
    assert.ok(
      body.includes(`color: ${expected.color}`),
      `${selector} color must be ${expected.color}, got ${color}`,
    )
  }
})

test("toast kinds track banner notification theming", () => {
  const bannerError = ruleBody(css, ".banner--error")
  assert.ok(bannerError, "expected a .banner--error rule")
  const toastError = ruleBody(css, ".toast--error")
  assert.ok(toastError, "expected a .toast--error rule")
  assert.ok(
    toastError.includes("background: var(--md-sys-color-error-container)"),
    "toast--error must share the banner error-container background",
  )
  assert.ok(
    toastError.includes("color: var(--md-sys-color-on-error-container)"),
    "toast--error must share the banner on-error-container text",
  )
  const bannerWarning = ruleBody(css, ".banner--warning")
  assert.ok(bannerWarning, "expected a .banner--warning rule")
  const toastWarning = ruleBody(css, ".toast--warning")
  assert.ok(toastWarning, "expected a .toast--warning rule")
  assert.ok(
    toastWarning.includes("background: var(--md-sys-color-warning-container)"),
    "toast--warning must share the banner warning-container background",
  )
  const bannerPrimary = ruleBody(css, ".banner--primary")
  assert.ok(bannerPrimary, "expected a .banner--primary rule")
  const toastInfo = ruleBody(css, ".toast--info")
  assert.ok(toastInfo, "expected a .toast--info rule")
  assert.ok(
    toastInfo.includes("background: var(--md-sys-color-primary-container)"),
    "toast--info must mirror the neutral banner primary-container background",
  )
  assert.ok(
    toastInfo.includes("color: var(--md-sys-color-on-primary-container)"),
    "toast--info must mirror the neutral banner on-primary-container text",
  )
})

test("toast icons inherit the per-kind color with no hardcoded color", () => {
  const iconBody = ruleBody(css, ".toast__icon")
  assert.ok(iconBody, "expected a .toast__icon rule")
  assert.ok(
    iconBody.includes("color: inherit"),
    "toast icon must inherit the per-kind text color",
  )
  for (const kind of kinds) {
    const override = ruleBody(css, `.toast--${kind} .toast__icon`)
    assert.equal(
      override,
      null,
      `.toast--${kind} .toast__icon must not redeclare its own color; icons follow the kind`,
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

test("toasts keep position, live-region, and dismiss behavior", () => {
  const toastsBody = ruleBody(css, ".toasts")
  assert.ok(toastsBody, "expected a .toasts rule")
  assert.ok(toastsBody.includes("position: fixed"), ".toasts must stay fixed positioned")
  assert.ok(
    toastsBody.includes("top: calc(64px + 12px)"),
    ".toasts must sit just below the 64px topbar",
  )
  assert.ok(toastsBody.includes("right: 16px"), ".toasts must sit at the upper right corner")
  assert.ok(!toastsBody.includes("bottom:"), ".toasts must not use a bottom offset")
  assert.ok(!toastsBody.includes("left:"), ".toasts must not use a left offset")
  assert.ok(!toastsBody.includes("transform:"), ".toasts must not use a transform offset")
  assert.ok(
    toastsBody.includes("align-items: flex-end"),
    ".toasts items must hug the right edge",
  )
  const toastBody = ruleBody(css, ".toast")
  assert.ok(toastBody, "expected a base .toast rule")
  assert.ok(toastBody.includes("animation:"), ".toast must keep its entrance animation")
  const item: ToastItem = { id: "toast-a11y", kind: "info", message: "hello" }
  const html = renderToStaticMarkup(
    createElement(Toasts, { items: [item], onDismiss: () => {} }),
  )
  assert.ok(html.includes('role="status"'), "toasts must keep role=status")
  assert.ok(html.includes('aria-live="polite"'), "toasts must keep aria-live=polite")
  assert.ok(html.includes("toast__close"), "toasts must keep a dismiss button")
})
