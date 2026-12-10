import assert from "node:assert/strict"
import { test } from "node:test"
import {
  DEFAULT_THEME,
  SOURCE_COLORS,
  isCustomSourceColor,
  normalizeSourceColor,
  sameSourceColor,
  themeVars,
} from "./theme"

test("normalizeSourceColor returns lowercase #rrggbb for valid hex values", () => {
  assert.equal(normalizeSourceColor("#FF8800"), "#ff8800")
  assert.equal(normalizeSourceColor("#ff8800"), "#ff8800")
  assert.equal(normalizeSourceColor("FF8800"), "#ff8800")
  assert.equal(normalizeSourceColor("ff8800"), "#ff8800")
  assert.equal(normalizeSourceColor("  #AaBbCc  "), "#aabbcc")
  assert.equal(normalizeSourceColor(SOURCE_COLORS[0]?.value), "#006a6a")
})

test("normalizeSourceColor returns null for invalid values", () => {
  const invalid: unknown[] = [
    "",
    "#",
    "#fff",
    "fff",
    "#ff880",
    "#ff88000",
    "#gggggg",
    "red",
    "# ff8800",
    null,
    undefined,
    0xff8800,
    {},
  ]
  for (const value of invalid) {
    assert.equal(normalizeSourceColor(value), null, `value ${String(value)} must give null`)
  }
})

test("sameSourceColor compares normalized values", () => {
  assert.equal(sameSourceColor("#FF8800", "#ff8800"), true)
  assert.equal(sameSourceColor("ff8800", "#FF8800"), true)
  assert.equal(sameSourceColor("#006A6A", "006a6a"), true)
  assert.equal(sameSourceColor("#ff8800", "#006a6a"), false)
  assert.equal(sameSourceColor("#ff8800", SOURCE_COLORS[0]?.value), false)
})

test("sameSourceColor returns false when a value is invalid", () => {
  assert.equal(sameSourceColor("#gggggg", "#gggggg"), false)
  assert.equal(sameSourceColor("#ff8800", "invalid"), false)
  assert.equal(sameSourceColor(null, null), false)
  assert.equal(sameSourceColor(undefined, "#ff8800"), false)
})

test("isCustomSourceColor returns true only for valid values outside SOURCE_COLORS", () => {
  assert.equal(isCustomSourceColor("#ff8800"), true)
  assert.equal(isCustomSourceColor("FF8800"), true)
  assert.equal(isCustomSourceColor("#123456"), true)
  for (const preset of SOURCE_COLORS) {
    assert.equal(isCustomSourceColor(preset.value), false, `${preset.value} must not be custom`)
    assert.equal(
      isCustomSourceColor(preset.value.toLowerCase()),
      false,
      `${preset.value} must not be custom`,
    )
    assert.equal(
      isCustomSourceColor(preset.value.replace(/^#/, "")),
      false,
      `${preset.value} must not be custom`,
    )
  }
  assert.equal(isCustomSourceColor(DEFAULT_THEME.source), false)
})

test("isCustomSourceColor returns false for invalid values", () => {
  assert.equal(isCustomSourceColor(""), false)
  assert.equal(isCustomSourceColor("#fff"), false)
  assert.equal(isCustomSourceColor("invalid"), false)
  assert.equal(isCustomSourceColor(null), false)
  assert.equal(isCustomSourceColor(undefined), false)
})

test("themeVars gives a custom #ff8800 source a primary value different from the default source", () => {
  for (const dark of [false, true]) {
    const custom = themeVars("#ff8800", dark)
    const fallback = themeVars(DEFAULT_THEME.source, dark)
    const mode = dark ? "dark" : "light"
    assert.ok(custom["--md-sys-color-primary"], `custom primary must exist in ${mode} mode`)
    assert.match(custom["--md-sys-color-primary"] ?? "", /^#[0-9a-f]{6}$/i)
    assert.notEqual(
      custom["--md-sys-color-primary"],
      fallback["--md-sys-color-primary"],
      `custom primary must differ from default primary in ${mode} mode`,
    )
  }
})
