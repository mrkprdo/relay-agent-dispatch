import assert from "node:assert/strict"
import { test } from "node:test"
import { APP_VERSION, FALLBACK_APP_VERSION, resolveAppVersion } from "./appVersion"

test("resolveAppVersion keeps a non-empty version and falls back otherwise", () => {
  assert.equal(resolveAppVersion("2026.12.11-310a9f"), "2026.12.11-310a9f")
  assert.equal(resolveAppVersion("  2026.12.11-310a9f  "), "2026.12.11-310a9f")
  assert.equal(resolveAppVersion(""), FALLBACK_APP_VERSION)
  assert.equal(resolveAppVersion("   "), FALLBACK_APP_VERSION)
  assert.equal(resolveAppVersion(undefined), FALLBACK_APP_VERSION)
  assert.equal(resolveAppVersion(42), FALLBACK_APP_VERSION)
})

test("APP_VERSION is always a non-empty string outside a Vite build", () => {
  assert.equal(APP_VERSION, FALLBACK_APP_VERSION)
})
