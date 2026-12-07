import assert from "node:assert/strict"
import { test } from "node:test"
import { pickFollowUpSession } from "./followup"

test("prefers a matching initial session over the latest one", () => {
  const targets = [
    { sessionID: "ses_old", finishedAt: 10 },
    { sessionID: "ses_new", finishedAt: 20 },
  ]
  assert.equal(pickFollowUpSession(targets, "ses_old"), "ses_old")
})

test("falls back to the latest finished session for an unknown initial", () => {
  const targets = [
    { sessionID: "ses_old", finishedAt: 10 },
    { sessionID: "ses_new", finishedAt: 20 },
  ]
  assert.equal(pickFollowUpSession(targets, "ses_missing"), "ses_new")
})

test("sorts null finishedAt last", () => {
  const targets = [
    { sessionID: "ses_unfinished", finishedAt: null },
    { sessionID: "ses_finished", finishedAt: 5 },
    { sessionID: "ses_unknown" },
  ]
  assert.equal(pickFollowUpSession(targets), "ses_finished")
})

test("returns an empty string when there are no targets", () => {
  assert.equal(pickFollowUpSession([]), "")
  assert.equal(pickFollowUpSession([], "ses_any"), "")
})

test("picks the latest finished session when no initial is given", () => {
  const targets = [
    { sessionID: "ses_a", finishedAt: 1 },
    { sessionID: "ses_b", finishedAt: 3 },
    { sessionID: "ses_c", finishedAt: 2 },
  ]
  assert.equal(pickFollowUpSession(targets), "ses_b")
})

test("keeps the first target on a finishedAt tie", () => {
  const targets = [
    { sessionID: "ses_first", finishedAt: 7 },
    { sessionID: "ses_second", finishedAt: 7 },
    { sessionID: "ses_none", finishedAt: null },
  ]
  assert.equal(pickFollowUpSession(targets), "ses_first")
})
