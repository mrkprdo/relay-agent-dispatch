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

test("wires the Enter key handler to the Title field and the Prompt field", () => {
  const wiring = source.match(/onKeyDown=\{handleNewJobEnterKeyDown\}/g) ?? []
  assert.equal(wiring.length, 2, "Title and Prompt must both use handleNewJobEnterKeyDown")
  assert.ok(source.includes('ariaLabel="Title"'), "the handler wiring must sit in the Title field")
  assert.ok(source.includes('ariaLabel="Prompt"'), "the handler wiring must sit in the Prompt field")
})

test("gives focus to the Prompt textarea and not to the Title input", () => {
  const titleIndex = source.indexOf('ariaLabel="Title"')
  const promptIndex = source.indexOf('ariaLabel="Prompt"')
  assert.ok(titleIndex !== -1, "Title field must exist in the new job form")
  assert.ok(promptIndex !== -1, "Prompt field must exist in the new job form")
  const titleBlock = source.slice(titleIndex, promptIndex)
  assert.ok(!titleBlock.includes("autoFocus"), "Title field must not use autoFocus")
  const promptEnd = source.indexOf("/>", promptIndex)
  assert.ok(promptEnd > promptIndex, "Prompt field must end after the Prompt ariaLabel")
  const promptBlock = source.slice(promptIndex, promptEnd)
  assert.ok(promptBlock.includes("autoFocus"), "Prompt textarea must use autoFocus")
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

test("Sheet keeps the autoFocus target instead of focus on the first field", () => {
  const sheet = readFileSync(new URL("./Sheet.tsx", import.meta.url), "utf8")
  assert.ok(sheet.includes("document.activeElement"), "Sheet must check the current focus target")
  assert.ok(sheet.includes("panel.contains(active)"), "Sheet must keep focus inside the panel")
})

test("toggles Ask mode with Ctrl+Shift+N while the sheet is open", () => {
  assert.ok(source.includes("shortcutForKey(event)"), "the sheet must use the shared shortcut mapping")
  assert.ok(source.includes('"new-quick-shot"'), "Ctrl+Shift+N must map to the ask action")
  assert.ok(
    source.includes('setMode((value) => (value === "ask" ? "auto" : "ask"))'),
    "the shortcut must toggle Ask mode",
  )
  assert.ok(
    source.includes('aria-keyshortcuts="Control+Shift+N"'),
    "the Job mode select must advertise its shortcut",
  )
})

test("mode row shows a help button and current-mode description", () => {
  const start = source.indexOf("new-task-mode")
  const end = source.indexOf("</div>", start)
  assert.ok(start >= 0 && end > start, "the mode row must exist")
  const row = source.slice(start, end)
  assert.ok(row.includes("<DocsButton"), "the mode row must show a help button")
  assert.ok(row.includes("<select"), "the mode row must show a mode selector")
  assert.ok(!row.includes("<kbd"), "the mode row must not show shortcut keys")
  assert.ok(row.includes('className="field"'), "the mode row must use standard field labels")
  assert.ok(row.includes('className="field__label"'), "the mode label must match other fields")
  assert.ok(row.includes('className="select"'), "the mode picker must match other dropdowns")
  assert.ok(row.includes('className="field__hint"'), "the mode hint must match other field hints")
  assert.ok(!row.includes("select--small"), "the mode picker must not use the compact select")
  assert.ok(!row.includes("check-row--compact"), "the mode picker must not sit in a compact pill")
  assert.ok(!row.includes("One direct session"), "Auto mode must not show a hint")
  assert.ok(row.includes("Direct conversation"), "Ask mode must show a hint")
  assert.ok(row.includes("Recon, planner"), "Planned mode must show a hint")
})

test("shows Ctrl Enter and Alt Enter hints in the footer", () => {
  assert.ok(source.includes('"to start now"'), "the footer must name the Ctrl Enter action")
  assert.ok(source.includes('"to add to queue"'), "the footer must name the Alt Enter action")
  assert.ok(source.includes(">Alt</kbd>"), "the footer must show the Alt key")
})
