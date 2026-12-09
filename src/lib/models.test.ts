import assert from "node:assert/strict"
import { test } from "node:test"
import type { ModelChoice, ServerModel } from "../../shared/types"
import { effortOptions, findModel, modelKey, parseModelKey, variantsFor } from "./models"

function makeModel(providerID: string, id: string, variants: string[]): ServerModel {
  return {
    id,
    name: id,
    providerID,
    providerName: providerID,
    context: 1000,
    output: 100,
    costInput: 0,
    costOutput: 0,
    free: true,
    status: "active",
    variants,
  }
}

const models: ServerModel[] = [
  makeModel("anthropic", "claude-sonnet", ["low", "medium", "high"]),
  makeModel("openai", "gpt-5", ["minimal", "high"]),
  makeModel("openai", "gpt-5-mini", []),
]

test("modelKey serializes a choice as provider|id and null as the empty string", () => {
  assert.equal(modelKey(null), "")
  assert.equal(modelKey({ providerID: "openai", id: "gpt-5" }), "openai|gpt-5")
  assert.equal(modelKey({ providerID: "openai", id: "gpt|5|mini" }), "openai|gpt|5|mini")
})

test("modelKey and parseModelKey round-trip, including ids containing a pipe", () => {
  const choices: ModelChoice[] = [
    { providerID: "openai", id: "gpt-5" },
    { providerID: "anthropic", id: "claude-sonnet" },
    { providerID: "openrouter", id: "vendor/model|x|y" },
  ]
  for (const choice of choices) {
    assert.deepEqual(parseModelKey(modelKey(choice)), choice)
  }
})

test("parseModelKey preserves pipes inside the model id", () => {
  assert.deepEqual(parseModelKey("openai|gpt|5|mini"), {
    providerID: "openai",
    id: "gpt|5|mini",
  })
  assert.deepEqual(parseModelKey("p|a|"), { providerID: "p", id: "a|" })
})

test("parseModelKey returns null for malformed keys", () => {
  assert.equal(parseModelKey(""), null)
  assert.equal(parseModelKey("provider|"), null)
  assert.equal(parseModelKey("|id"), null)
  assert.equal(parseModelKey("|"), null)
  assert.equal(parseModelKey("||"), null)
  assert.equal(parseModelKey("no-separator"), null)
})

test("findModel returns the matching model on a hit", () => {
  assert.equal(findModel(models, { providerID: "openai", id: "gpt-5" }), models[1])
  assert.equal(
    findModel(models, { providerID: "anthropic", id: "claude-sonnet" })?.variants.join(","),
    "low,medium,high",
  )
})

test("findModel returns null for a null choice and for misses", () => {
  assert.equal(findModel(models, null), null)
  assert.equal(findModel(models, { providerID: "openai", id: "missing" }), null)
  assert.equal(findModel(models, { providerID: "missing", id: "gpt-5" }), null)
  assert.equal(findModel([], { providerID: "openai", id: "gpt-5" }), null)
})

test("variantsFor returns the model's variants and falls back to an empty list", () => {
  assert.deepEqual(variantsFor(models, { providerID: "openai", id: "gpt-5" }), [
    "minimal",
    "high",
  ])
  assert.deepEqual(variantsFor(models, { providerID: "openai", id: "gpt-5-mini" }), [])
  assert.deepEqual(variantsFor(models, { providerID: "openai", id: "missing" }), [])
  assert.deepEqual(variantsFor(models, null), [])
  assert.deepEqual(variantsFor([], { providerID: "openai", id: "gpt-5" }), [])
})

test("effortOptions returns variants unchanged when the current effort is present", () => {
  const variants = ["low", "medium", "high"]
  const result = effortOptions(variants, "medium")
  assert.equal(result, variants)
  assert.deepEqual(result, ["low", "medium", "high"])
})

test("effortOptions returns variants unchanged when there is no current effort", () => {
  const variants = ["low", "high"]
  assert.equal(effortOptions(variants, ""), variants)
})

test("effortOptions appends a missing current effort without mutating variants", () => {
  const variants = ["low", "high"]
  const result = effortOptions(variants, "xhigh")
  assert.notEqual(result, variants)
  assert.deepEqual(result, ["low", "high", "xhigh"])
  assert.deepEqual(variants, ["low", "high"])
  assert.deepEqual(effortOptions([], "default"), ["default"])
})
