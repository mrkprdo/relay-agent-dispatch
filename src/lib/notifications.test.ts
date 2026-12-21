import assert from "node:assert/strict"
import test from "node:test"
import { attentionNotification, taskTransitionNotification } from "./notifications"

test("task transitions create notifications for review, done, and failed only", () => {
  const base = { id: "tsk_1", seq: 7, title: "Fix login", error: null }
  assert.equal(taskTransitionNotification(undefined, { ...base, status: "review" }), null)
  assert.equal(taskTransitionNotification({ status: "running" }, { ...base, status: "running" }), null)
  assert.equal(taskTransitionNotification({ status: "running" }, { ...base, status: "queued" }), null)
  assert.deepEqual(taskTransitionNotification({ status: "running" }, { ...base, status: "review" }), {
    title: "Ready for review",
    body: "#07 Fix login passed verification and is waiting for approval.",
    jobID: "tsk_1",
  })
  assert.deepEqual(taskTransitionNotification({ status: "review" }, { ...base, status: "done" }), {
    title: "Job merged",
    body: "#07 Fix login finished and merged into the base branch.",
    jobID: "tsk_1",
  })
  assert.deepEqual(
    taskTransitionNotification(
      { status: "running" },
      { ...base, status: "failed", error: "Budget exceeded" },
    ),
    {
      title: "Job failed",
      body: "#07 Fix login: Budget exceeded",
      jobID: "tsk_1",
    },
  )
})

test("attention notifications fire only when blockers increase", () => {
  assert.equal(attentionNotification(0, 0, 0, 0), null)
  assert.deepEqual(attentionNotification(0, 0, 1, 0), {
    title: "Permission needed",
    body: "A job is waiting for approval before it can continue.",
  })
  assert.deepEqual(attentionNotification(1, 0, 1, 2), {
    title: "Agent question",
    body: "A job is waiting for your answer before it can continue.",
  })
})
