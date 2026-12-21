import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { retryContinueSessions } from "./RetrySheet"

test("retry continues previous sessions only in the same worktree", () => {
  assert.equal(retryContinueSessions("new", true, true), false)
  assert.equal(retryContinueSessions("new", false, true), false)
  assert.equal(retryContinueSessions("continue", true, true), true)
  assert.equal(retryContinueSessions("continue", false, true), false)
  assert.equal(retryContinueSessions("continue", true, false), false)
})

test("new worktree retry copy warns that the plan and sessions reset", () => {
  const source = readFileSync(new URL("./RetrySheet.tsx", import.meta.url), "utf8")
  assert.ok(source.includes("This resets the plan and sessions."))
  assert.ok(source.includes("Applies only when continuing from the same worktree."))
})
