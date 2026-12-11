import assert from "node:assert/strict"
import { test } from "node:test"
import type { ModelChoice, ServerModel } from "../../shared/types"
import {
  effortOptions,
  filterGroupedModels,
  findModel,
  modelKey,
  parseModelKey,
  variantsFor,
} from "./models"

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

const distinctModel: ServerModel = {
  ...makeModel("prov-id-alpha", "model-id-beta", []),
  name: "Display Name Gamma",
  providerName: "Provider Name Delta",
}
const claudeModel: ServerModel = {
  ...makeModel("anthropic", "claude-sonnet-4", []),
  name: "Claude Sonnet 4",
  providerName: "Anthropic",
}
const gptModel: ServerModel = {
  ...makeModel("openai", "gpt-5", []),
  name: "GPT-5",
  providerName: "OpenAI",
}
const gptMiniModel: ServerModel = {
  ...makeModel("openai", "gpt-5-mini", []),
  name: "GPT-5 Mini",
  providerName: "OpenAI",
}
const geminiModel: ServerModel = {
  ...makeModel("google", "gemini-2", []),
  name: "Gemini 2",
  providerName: "Google",
}
const groupedModels: [string, ServerModel[]][] = [
  ["Provider Name Delta", [distinctModel]],
  ["Anthropic", [claudeModel]],
  ["OpenAI", [gptModel, gptMiniModel]],
  ["Google", [geminiModel]],
]

test("filterGroupedModels returns grouped for a blank query", () => {
  assert.equal(filterGroupedModels(groupedModels, ""), groupedModels)
  assert.equal(filterGroupedModels(groupedModels, "   "), groupedModels)
})

test("filterGroupedModels matches name with a case-insensitive substring", () => {
  assert.deepEqual(filterGroupedModels(groupedModels, "GAMMA"), [
    ["Provider Name Delta", [distinctModel]],
  ])
  assert.deepEqual(filterGroupedModels(groupedModels, "sonnet"), [
    ["Anthropic", [claudeModel]],
  ])
})

test("filterGroupedModels matches id with a case-insensitive substring", () => {
  assert.deepEqual(filterGroupedModels(groupedModels, "ID-BETA"), [
    ["Provider Name Delta", [distinctModel]],
  ])
  assert.deepEqual(filterGroupedModels(groupedModels, "gemini-2"), [
    ["Google", [geminiModel]],
  ])
})

test("filterGroupedModels matches providerName with a case-insensitive substring", () => {
  assert.deepEqual(filterGroupedModels(groupedModels, "DELTA"), [
    ["Provider Name Delta", [distinctModel]],
  ])
})

test("filterGroupedModels matches providerID with a case-insensitive substring", () => {
  assert.deepEqual(filterGroupedModels(groupedModels, "PROV-ID-ALPHA"), [
    ["Provider Name Delta", [distinctModel]],
  ])
})

test("filterGroupedModels returns an empty list for no match", () => {
  assert.deepEqual(filterGroupedModels(groupedModels, "no-such-model-zzz"), [])
  assert.deepEqual(filterGroupedModels([], "gpt"), [])
})

test("filterGroupedModels does not change the input groups for a matching query", () => {
  const result = filterGroupedModels(groupedModels, "gpt")
  assert.deepEqual(groupedModels, [
    ["Provider Name Delta", [distinctModel]],
    ["Anthropic", [claudeModel]],
    ["OpenAI", [gptModel, gptMiniModel]],
    ["Google", [geminiModel]],
  ])
  assert.notEqual(result, groupedModels)
  assert.notEqual(result[0]?.[1], groupedModels[2]?.[1])
})

test("filterGroupedModels preserves group order and model order and drops empty groups", () => {
  const zetaModel: ServerModel = {
    ...makeModel("zeta", "zeta-one", []),
    name: "Common Zeta One",
    providerName: "Zeta",
  }
  const alphaSecondModel: ServerModel = {
    ...makeModel("alpha", "alpha-two", []),
    name: "Common Alpha Two",
    providerName: "Alpha",
  }
  const alphaFirstModel: ServerModel = {
    ...makeModel("alpha", "alpha-one", []),
    name: "Common Alpha One",
    providerName: "Alpha",
  }
  const middleModel: ServerModel = {
    ...makeModel("middle", "middle-one", []),
    name: "Common Middle One",
    providerName: "Middle",
  }
  const orderedGrouped: [string, ServerModel[]][] = [
    ["Zeta", [zetaModel]],
    ["Alpha", [alphaSecondModel, alphaFirstModel]],
    ["OpenAI", [gptModel]],
    ["Middle", [middleModel]],
  ]
  assert.deepEqual(filterGroupedModels(orderedGrouped, "common"), [
    ["Zeta", [zetaModel]],
    ["Alpha", [alphaSecondModel, alphaFirstModel]],
    ["Middle", [middleModel]],
  ])
  assert.deepEqual(filterGroupedModels(groupedModels, "gpt"), [
    ["OpenAI", [gptModel, gptMiniModel]],
  ])
  assert.deepEqual(filterGroupedModels(groupedModels, "  gpt  "), [
    ["OpenAI", [gptModel, gptMiniModel]],
  ])
})
