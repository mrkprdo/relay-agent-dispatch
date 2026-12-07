import assert from "node:assert/strict"
import { test } from "node:test"
import {
  addTokenUsage,
  diffTokenUsage,
  normalizeSessionUsage,
  normalizeTokenUsage,
  tokenUsageTotal,
  zeroTokenUsage,
} from "./usage"

test("token usage total counts input and output without double-counting subsets", () => {
  const usage = zeroTokenUsage()
  addTokenUsage(usage, { input: 10, output: 3, reasoning: 2, cacheRead: 5, cacheWrite: 1 })
  addTokenUsage(usage, { input: 1, output: 1, reasoning: 0, cacheRead: 0, cacheWrite: 0 })
  assert.deepEqual(usage, { input: 11, output: 4, reasoning: 2, cacheRead: 5, cacheWrite: 1 })
  assert.equal(tokenUsageTotal(usage), 15)
})

test("token usage total treats cache and reasoning as subsets of in/out", () => {
  assert.equal(
    tokenUsageTotal({ input: 11, output: 4, reasoning: 2, cacheRead: 5, cacheWrite: 1 }),
    15,
  )
  assert.equal(
    tokenUsageTotal({ input: 0, output: 0, reasoning: 9, cacheRead: 7, cacheWrite: 3 }),
    0,
  )
})

test("token usage diff clamps components that go backwards to zero", () => {
  const next = { input: 12, output: 4, reasoning: 1, cacheRead: 5, cacheWrite: 0 }
  const previous = { input: 10, output: 9, reasoning: 1, cacheRead: 2, cacheWrite: 3 }
  assert.deepEqual(diffTokenUsage(next, previous), {
    input: 2,
    output: 0,
    reasoning: 0,
    cacheRead: 3,
    cacheWrite: 0,
  })
})

test("legacy token usage without reasoning or cache fields normalizes to zeros", () => {
  assert.deepEqual(normalizeTokenUsage({ input: 7, output: 2 }), {
    input: 7,
    output: 2,
    reasoning: 0,
    cacheRead: 0,
    cacheWrite: 0,
  })
  assert.deepEqual(normalizeTokenUsage(undefined), zeroTokenUsage())
  assert.deepEqual(normalizeTokenUsage({ input: -1, output: Number.NaN }), zeroTokenUsage())
})

test("session usage normalization reads the client cache shape", () => {
  assert.deepEqual(
    normalizeSessionUsage({
      cost: 0.5,
      tokens: { input: 3, output: 4, reasoning: 1, cache: { read: 8, write: 2 } },
    }),
    {
      cost: 0.5,
      tokens: { input: 3, output: 4, reasoning: 1, cacheRead: 8, cacheWrite: 2 },
    },
  )
  assert.equal(normalizeSessionUsage(undefined), undefined)
})
