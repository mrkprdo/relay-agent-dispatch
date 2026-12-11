import assert from "node:assert/strict"
import { test } from "node:test"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { ScrambleText, scrambleFrame } from "./ScrambleText"

test("scrambleFrame keeps length, spaces and the revealed prefix, and settles exactly", () => {
  const target = "Fix the login redirect"
  let calls = 0
  const random = () => {
    calls += 1
    return 0
  }
  const mid = scrambleFrame(target, 6, random)
  assert.equal(mid.length, target.length)
  assert.equal(mid.slice(0, 6), target.slice(0, 6))
  assert.equal(mid[6], "A", "the first unrevealed character must come from the charset")
  for (let index = 0; index < target.length; index += 1) {
    if (target[index] === " ") assert.equal(mid[index], " ", "spaces must never scramble")
  }
  assert.ok(calls > 0)
  assert.equal(scrambleFrame(target, target.length), target)
})

test("ScrambleText renders the plain text on the server with the given class", () => {
  const html = renderToStaticMarkup(
    createElement(ScrambleText, { text: "Who are you", className: "job-card__title" }),
  )
  assert.equal(html, '<span class="job-card__title">Who are you</span>')
})
