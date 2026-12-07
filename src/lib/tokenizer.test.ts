import assert from "node:assert/strict"
import { test } from "node:test"
import { encodingForModel, estimateTokenCount } from "./tokenizer"

test("estimateTokenCount returns zero for empty or blank text", () => {
  assert.equal(estimateTokenCount(""), 0)
  assert.equal(estimateTokenCount("   "), 0)
  assert.equal(estimateTokenCount("\n\t "), 0)
})

test("encodingForModel maps model ids to the closest BPE encoding", () => {
  assert.equal(encodingForModel("gpt-4o"), "o200k_base")
  assert.equal(encodingForModel("gpt-4o-mini"), "o200k_base")
  assert.equal(encodingForModel("gpt-4.1"), "o200k_base")
  assert.equal(encodingForModel("chatgpt-4o-latest"), "o200k_base")
  assert.equal(encodingForModel("o1"), "o200k_base")
  assert.equal(encodingForModel("o3-mini"), "o200k_base")
  assert.equal(encodingForModel("o4-mini"), "o200k_base")
  assert.equal(encodingForModel("gpt-5"), "o200k_base")
  assert.equal(encodingForModel("gpt-3.5-turbo"), "cl100k_base")
  assert.equal(encodingForModel("gpt-4"), "cl100k_base")
  assert.equal(encodingForModel("gpt-4-turbo"), "cl100k_base")
  assert.equal(encodingForModel(null), "o200k_base")
  assert.equal(encodingForModel(undefined), "o200k_base")
  assert.equal(encodingForModel("claude-sonnet-4-5"), "o200k_base")
})

test("estimateTokenCount matches installed gpt-tokenizer golden counts", () => {
  assert.equal(estimateTokenCount("Hello, world!"), 4)
  assert.equal(estimateTokenCount("The quick brown fox jumps over the lazy dog"), 9)
  assert.equal(estimateTokenCount("Hello, world!", "gpt-4"), 4)
  assert.equal(estimateTokenCount("The quick brown fox jumps over the lazy dog", "gpt-4"), 9)
})

test("estimateTokenCount never throws on special-token-like text", () => {
  assert.ok(estimateTokenCount("<|endoftext|>") > 0)
  assert.ok(estimateTokenCount("hello <|endofprompt|> world", "gpt-4") > 0)
})

test("estimateTokenCount grows monotonically with longer text", () => {
  const short = estimateTokenCount("Fix the bug.")
  const long = estimateTokenCount("Fix the bug.\n\n- Reproduce the loop\n- Fix the cookie handling\n- Add a regression test")
  assert.ok(long > short)
  const code = estimateTokenCount("function add(a: number, b: number): number {\n  return a + b\n}")
  assert.ok(code > short)
})
