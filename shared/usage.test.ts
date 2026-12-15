import assert from "node:assert/strict"
import { test } from "node:test"
import {
  addTokenUsage,
  diffTokenUsage,
  normalizeModelChoice,
  normalizeSessionUsage,
  normalizeTokenUsage,
  tokenUsageTotal,
  zeroSessionUsage,
  zeroTokenUsage,
} from "./usage"

test("token usage total counts input, output, reasoning and cache as disjoint buckets", () => {
  const usage = zeroTokenUsage()
  addTokenUsage(usage, { input: 10, output: 3, reasoning: 2, cacheRead: 5, cacheWrite: 1 })
  addTokenUsage(usage, { input: 1, output: 1, reasoning: 0, cacheRead: 0, cacheWrite: 0 })
  assert.deepEqual(usage, { input: 11, output: 4, reasoning: 2, cacheRead: 5, cacheWrite: 1 })
  assert.equal(tokenUsageTotal(usage), 23)
})

test("token usage total adds every bucket because OpenCode reports them separately", () => {
  assert.equal(
    tokenUsageTotal({ input: 11, output: 4, reasoning: 2, cacheRead: 5, cacheWrite: 1 }),
    23,
  )
  assert.equal(
    tokenUsageTotal({ input: 0, output: 0, reasoning: 9, cacheRead: 7, cacheWrite: 3 }),
    19,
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
      model: null,
    },
  )
  assert.equal(normalizeSessionUsage(undefined), undefined)
  assert.deepEqual(zeroSessionUsage(), {
    cost: 0,
    tokens: zeroTokenUsage(),
    model: null,
  })
})

test("model choice normalization trims provider and id and keeps variant and label", () => {
  assert.deepEqual(
    normalizeModelChoice({
      providerID: "  openai  ",
      id: "  gpt-x  ",
      variant: "  high  ",
      label: "  GPT X  ",
    }),
    { providerID: "openai", id: "gpt-x", variant: "high", label: "GPT X" },
  )
  assert.deepEqual(normalizeModelChoice({ providerID: "anthropic", id: "claude-y" }), {
    providerID: "anthropic",
    id: "claude-y",
  })
  assert.deepEqual(
    normalizeModelChoice({ providerID: "anthropic", id: "claude-y", variant: " ", label: 7 }),
    { providerID: "anthropic", id: "claude-y" },
  )
})

test("model choice normalization gives null for bad input", () => {
  assert.equal(normalizeModelChoice(null), null)
  assert.equal(normalizeModelChoice(undefined), null)
  assert.equal(normalizeModelChoice("openai/gpt-x"), null)
  assert.equal(normalizeModelChoice(42), null)
  assert.equal(normalizeModelChoice(["openai", "gpt-x"]), null)
  assert.equal(normalizeModelChoice({ providerID: "  ", id: "gpt-x" }), null)
  assert.equal(normalizeModelChoice({ providerID: "openai", id: "  " }), null)
  assert.equal(normalizeModelChoice({ providerID: "openai" }), null)
  assert.equal(normalizeModelChoice({ id: "gpt-x" }), null)
  assert.equal(normalizeModelChoice({ providerID: 7, id: "gpt-x" }), null)
})

test("session usage normalization keeps a valid model and gives null for a bad or legacy model", () => {
  assert.deepEqual(
    normalizeSessionUsage({
      cost: 1,
      tokens: { input: 5, output: 2 },
      model: { providerID: " openai ", id: " gpt-x ", variant: "high", label: "GPT X" },
    }),
    {
      cost: 1,
      tokens: { input: 5, output: 2, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
      model: { providerID: "openai", id: "gpt-x", variant: "high", label: "GPT X" },
    },
  )
  assert.equal(
    normalizeSessionUsage({ cost: 1, tokens: {}, model: { providerID: "", id: "x" } })?.model,
    null,
  )
  assert.equal(normalizeSessionUsage({ cost: 1, tokens: {} })?.model, null)
})
