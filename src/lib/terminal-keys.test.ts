import assert from "node:assert/strict"
import test from "node:test"
import {
  TERMINAL_SHORTCUT_HELP,
  terminalCopyAction,
  type TerminalCopyKeyEvent,
} from "./terminal-keys"

function key(overrides: Partial<TerminalCopyKeyEvent>): TerminalCopyKeyEvent {
  return {
    type: "keydown",
    key: "c",
    ctrlKey: true,
    altKey: false,
    metaKey: false,
    shiftKey: false,
    ...overrides,
  }
}

test("documents the terminal shortcuts the xterm panel supports", () => {
  const documented = TERMINAL_SHORTCUT_HELP.map((entry) => entry.keys.toLowerCase()).join(" ")
  for (const keys of ["ctrl+c", "ctrl+v", "ctrl+shift+c", "tab", "ctrl+j"]) {
    assert.ok(documented.includes(keys), `TERMINAL_SHORTCUT_HELP covers ${keys}`)
  }
  for (const entry of TERMINAL_SHORTCUT_HELP) {
    assert.ok(entry.keys.trim().length > 0)
    assert.ok(entry.label.trim().length > 0)
  }
  const interrupt = TERMINAL_SHORTCUT_HELP.find((entry) => entry.keys === "Ctrl+C")
  assert.ok(interrupt)
  assert.ok(interrupt.label.toLowerCase().includes("copy"))
})

test("Ctrl+C copies when the terminal has a selection", () => {
  assert.equal(terminalCopyAction(key({}), true), "copy")
  assert.equal(terminalCopyAction(key({ key: "C" }), true), "copy")
})

test("Ctrl+C without a selection is left to the shell as an interrupt", () => {
  assert.equal(terminalCopyAction(key({}), false), null)
})

test("Ctrl+Shift+C copies without clearing the selection", () => {
  assert.equal(terminalCopyAction(key({ shiftKey: true }), true), "copy-keep-selection")
  assert.equal(terminalCopyAction(key({ shiftKey: true, key: "C" }), true), "copy-keep-selection")
  assert.equal(terminalCopyAction(key({ shiftKey: true }), false), null)
})

test("copy shortcuts ignore other keys, modifiers, and non-keydown events", () => {
  assert.equal(terminalCopyAction(key({ key: "v" }), true), null)
  assert.equal(terminalCopyAction(key({ altKey: true }), true), null)
  assert.equal(terminalCopyAction(key({ metaKey: true }), true), null)
  assert.equal(terminalCopyAction(key({ ctrlKey: false }), true), null)
  assert.equal(terminalCopyAction(key({ type: "keyup" }), true), null)
  assert.equal(terminalCopyAction(key({ type: "keypress" }), true), null)
})
