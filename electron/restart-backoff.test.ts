import assert from "node:assert/strict"
import { test } from "node:test"
import {
  INITIAL_SERVER_RESTART_DELAY_MS,
  MAX_SERVER_RESTART_DELAY_MS,
  restartDelayForAttempt,
} from "./restart-backoff"

test("first restart attempt waits the initial delay", () => {
  assert.equal(restartDelayForAttempt(0), INITIAL_SERVER_RESTART_DELAY_MS)
})

test("each subsequent attempt doubles the delay", () => {
  assert.equal(restartDelayForAttempt(1), 2000)
  assert.equal(restartDelayForAttempt(2), 4000)
  assert.equal(restartDelayForAttempt(3), 8000)
  assert.equal(restartDelayForAttempt(4), 16000)
})

test("the delay is capped at the maximum", () => {
  assert.equal(restartDelayForAttempt(5), MAX_SERVER_RESTART_DELAY_MS)
  assert.equal(restartDelayForAttempt(20), MAX_SERVER_RESTART_DELAY_MS)
})

test("a negative attempt still waits the initial delay", () => {
  assert.equal(restartDelayForAttempt(-3), INITIAL_SERVER_RESTART_DELAY_MS)
})
