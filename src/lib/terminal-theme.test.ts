import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { TERMINAL_ANSI_DARK, TERMINAL_ANSI_LIGHT } from "./terminal-theme"

const LIGHT_BACKGROUNDS = ["#ffffff", "#f2f0f7", "#e8f7f6", "#eefcfb"]
const DARK_BACKGROUNDS = ["#041010", "#091515", "#111e1e"]

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16) / 255)
  const [red = 0, green = 0, blue = 0] = channels.map((value) =>
    value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
  )
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}

function contrast(foreground: string, background: string): number {
  const first = luminance(foreground)
  const second = luminance(background)
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05)
}

test("light terminal ANSI palette meets 4.5:1 on light surfaces", () => {
  for (const [name, color] of Object.entries(TERMINAL_ANSI_LIGHT)) {
    for (const background of LIGHT_BACKGROUNDS) {
      assert.ok(
        contrast(color, background) >= 4.5,
        `${name} ${color} must meet 4.5:1 on ${background}`,
      )
    }
  }
})

test("dark terminal ANSI palette meets 4.5:1 on dark surfaces", () => {
  for (const [name, color] of Object.entries(TERMINAL_ANSI_DARK)) {
    for (const background of DARK_BACKGROUNDS) {
      assert.ok(
        contrast(color, background) >= 4.5,
        `${name} ${color} must meet 4.5:1 on ${background}`,
      )
    }
  }
})

test("terminal header and hint text use the readable variant token", () => {
  const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8")
  for (const selector of [".terminal-head__cwd {", ".terminal-hint {"]) {
    const start = styles.indexOf(selector)
    assert.ok(start !== -1, `${selector} rule must exist`)
    const body = styles.slice(start, styles.indexOf("}", start))
    assert.ok(
      body.includes("color: var(--md-sys-color-on-surface-variant);"),
      `${selector} must use on-surface-variant`
    )
    assert.ok(!body.includes("currentColor"), `${selector} must not fade currentColor`)
  }
})

test("TerminalPanel applies the palettes and enforces contrast", () => {
  const panel = readFileSync(new URL("../components/TerminalPanel.tsx", import.meta.url), "utf8")
  assert.ok(panel.includes("TERMINAL_ANSI_LIGHT"), "panel must apply the light palette")
  assert.ok(panel.includes("TERMINAL_ANSI_DARK"), "panel must apply the dark palette")
  assert.ok(panel.includes("minimumContrastRatio: 4.5"), "panel must enforce minimum contrast")
  assert.ok(panel.includes("selectionForeground"), "selection must set a readable foreground")
})
