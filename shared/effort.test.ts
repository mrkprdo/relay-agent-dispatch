import assert from "node:assert/strict"
import test from "node:test"
import { effectiveEffort, normalizeEffort, withEffort } from "./effort"

test("normalizes task effort overrides", () => {
  assert.deepEqual(normalizeEffort(undefined), {})
  assert.deepEqual(normalizeEffort(null), {})
  assert.deepEqual(normalizeEffort("high"), {})
  assert.deepEqual(normalizeEffort({ harness: " high " }), { harness: "high" })
  assert.deepEqual(normalizeEffort({ harness: null, subagent: "low" }), {
    harness: null,
    subagent: "low",
  })
  assert.deepEqual(normalizeEffort({ harness: 3 }), {})
  assert.deepEqual(normalizeEffort({ harness: "   " }), { harness: null })
})

test("normalizes verifier task effort overrides", () => {
  assert.deepEqual(normalizeEffort({ verifier: " high " }), { verifier: "high" })
  assert.deepEqual(normalizeEffort({ verifier: null }), { verifier: null })
  assert.deepEqual(normalizeEffort({ verifier: "   " }), { verifier: null })
  assert.deepEqual(normalizeEffort({ verifier: 3 }), {})
  assert.deepEqual(normalizeEffort({ harness: "high", subagent: "low", verifier: "medium" }), {
    harness: "high",
    subagent: "low",
    verifier: "medium",
  })
})

test("task effort inherits the configured effort until overridden", () => {
  assert.equal(effectiveEffort(undefined, "high"), "high")
  assert.equal(effectiveEffort(undefined, null), null)
  assert.equal(effectiveEffort(null, "high"), null)
  assert.equal(effectiveEffort("low", "high"), "low")
})

test("effort is applied as the model variant", () => {
  const model = { providerID: "openai", id: "gpt-6.1-sol" }
  assert.deepEqual(withEffort(model, "high"), { ...model, variant: "high" })
  assert.deepEqual(withEffort(model, null), { ...model, variant: undefined })
  assert.equal(withEffort(null, "high"), null)
})
