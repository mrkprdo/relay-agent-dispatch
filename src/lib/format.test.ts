import assert from "node:assert/strict"
import { test } from "node:test"
import { formatTokenCount, formatTokens, tokenBreakdown } from "./format"

test("token total no longer double-counts cache or reasoning subsets", () => {
  assert.equal(
    formatTokens({ input: 11, output: 4, reasoning: 2, cacheRead: 5, cacheWrite: 1 }),
    "15",
  )
  assert.equal(
    formatTokens({ input: 0, output: 0, reasoning: 9, cacheRead: 7, cacheWrite: 3 }),
    "0",
  )
})

test("token breakdown renders cache and reasoning as sub-parts of in/out", () => {
  assert.equal(
    tokenBreakdown({ input: 11, output: 4, reasoning: 2, cacheRead: 5, cacheWrite: 1 }),
    "in 11 (cache 5/1) · out 4 (reasoning 2)",
  )
  assert.equal(
    tokenBreakdown({ input: 11, output: 4, reasoning: 0, cacheRead: 0, cacheWrite: 0 }),
    "in 11 · out 4",
  )
})

test("token breakdown still surfaces cache-only and reasoning-only anomalies", () => {
  assert.equal(
    tokenBreakdown({ input: 0, output: 0, reasoning: 0, cacheRead: 7, cacheWrite: 3 }),
    "cache 7/3",
  )
  assert.equal(
    tokenBreakdown({ input: 0, output: 0, reasoning: 9, cacheRead: 0, cacheWrite: 0 }),
    "reasoning 9",
  )
  assert.equal(
    tokenBreakdown({ input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 }),
    "",
  )
})

test("formatTokenCount abbreviates large counts", () => {
  assert.equal(formatTokenCount(999), "999")
  assert.equal(formatTokenCount(1500), "1.5k")
})
