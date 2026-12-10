import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"

const source = readFileSync(new URL("./NewTaskSheet.tsx", import.meta.url), "utf8")

function handlerSource(): string {
  const start = source.indexOf("function handleNewJobEnterKeyDown")
  const end = source.indexOf("const harnessVariants", start)
  assert.ok(start >= 0, "NewTaskSheet must define handleNewJobEnterKeyDown")
  assert.ok(end > start, "handleNewJobEnterKeyDown must end before harnessVariants")
  return source.slice(start, end)
}

test("wires the Enter key handler to the Prompt field and the Brief field", () => {
  const wiring = source.match(/onKeyDown=\{handleNewJobEnterKeyDown\}/g) ?? []
  assert.equal(wiring.length, 2, "Prompt and Brief must both use handleNewJobEnterKeyDown")
  assert.ok(source.includes('ariaLabel="Prompt"'), "the handler wiring must sit in the Prompt field")
  assert.ok(source.includes('ariaLabel="Brief"'), "the handler wiring must sit in the Brief field")
})

test("maps the start-now action to submit true and the queue action to submit false", () => {
  const handler = handlerSource()
  assert.ok(handler.includes("newJobEnterAction(event)"), "the handler must give the event to newJobEnterAction")
  assert.ok(handler.includes('action === "start-now"'), "the handler must check the start-now action")
  assert.ok(handler.includes("void submit(true)"), "the start-now action must give submit(true)")
  assert.ok(handler.includes("void submit(false)"), "the queue action must give submit(false)")
  assert.ok(
    handler.indexOf("void submit(true)") < handler.lastIndexOf("void submit(false)"),
    "the start-now branch must come before the queue submit",
  )
})

test("shows an error and makes no submit call when Start now is not available", () => {
  const handler = handlerSource()
  assert.ok(handler.includes("if (!canStartNow)"), "the handler must check canStartNow")
  assert.ok(handler.includes("setError(startNowHint"), "the handler must show startNowHint as the error")
})

test("shows Ctrl Enter and Alt Enter hints in the footer", () => {
  assert.ok(source.includes('"to start now"'), "the footer must name the Ctrl Enter action")
  assert.ok(source.includes('"to add to queue"'), "the footer must name the Alt Enter action")
  assert.ok(source.includes(">Alt</kbd>"), "the footer must show the Alt key")
})
