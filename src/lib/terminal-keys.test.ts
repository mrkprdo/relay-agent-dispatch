import assert from "node:assert/strict"
import test from "node:test"
import {
  TERMINAL_SHORTCUT_HELP,
  terminalKeyAction,
  type TerminalKeyAction,
  type TerminalKeyEvent,
} from "./terminal-keys"

function keyEvent(overrides: Partial<TerminalKeyEvent>): TerminalKeyEvent {
  return {
    key: "",
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    shiftKey: false,
    ...overrides,
  }
}

const mapped: Array<[string, TerminalKeyAction]> = [
  ["c", { type: "interrupt" }],
  ["z", { type: "send", data: "\x1a" }],
  ["d", { type: "send", data: "\x04" }],
  ["\\", { type: "send", data: "\x1c" }],
  ["l", { type: "clear-output" }],
  ["m", { type: "submit-line" }],
  ["a", { type: "edit", edit: "home" }],
  ["e", { type: "edit", edit: "end" }],
  ["k", { type: "edit", edit: "kill-to-end" }],
  ["u", { type: "edit", edit: "kill-line" }],
  ["w", { type: "edit", edit: "delete-word-back" }],
]

test("maps every supported Ctrl combo", () => {
  for (const [key, expected] of mapped) {
    assert.deepEqual(
      terminalKeyAction(keyEvent({ ctrlKey: true, key })),
      expected,
      `Ctrl+${key}`,
    )
  }
})

test("documents every supported terminal shortcut in TERMINAL_SHORTCUT_HELP", () => {
  const documented = TERMINAL_SHORTCUT_HELP.map((entry) =>
    entry.keys.toLowerCase(),
  ).join(" ")
  for (const key of ["c", "l", "a", "e", "k", "u", "w", "z", "d"]) {
    assert.ok(
      documented.includes(`ctrl+${key}`),
      `TERMINAL_SHORTCUT_HELP covers Ctrl+${key}`,
    )
  }
  assert.ok(documented.includes("ctrl+\\"))
  assert.ok(documented.includes("ctrl+m"))
  assert.ok(documented.includes("enter"))
  assert.ok(documented.includes("tab"))
  for (const entry of TERMINAL_SHORTCUT_HELP) {
    assert.ok(entry.keys.trim().length > 0)
    assert.ok(entry.label.trim().length > 0)
  }
  const interrupt = TERMINAL_SHORTCUT_HELP.find(
    (entry) => entry.keys === "Ctrl+C",
  )
  assert.ok(interrupt)
  assert.ok(interrupt.label.toLowerCase().includes("select"))
})

test("compares keys case-insensitively", () => {
  assert.deepEqual(
    terminalKeyAction(keyEvent({ ctrlKey: true, key: "C" })),
    { type: "interrupt" },
  )
  assert.deepEqual(
    terminalKeyAction(keyEvent({ ctrlKey: true, key: "L" })),
    { type: "clear-output" },
  )
  assert.deepEqual(
    terminalKeyAction(keyEvent({ ctrlKey: true, key: "W" })),
    { type: "edit", edit: "delete-word-back" },
  )
})

test("Ctrl+C interrupts only without a selection", () => {
  assert.deepEqual(
    terminalKeyAction(keyEvent({ ctrlKey: true, key: "c" }), {}),
    { type: "interrupt" },
  )
  assert.deepEqual(
    terminalKeyAction(keyEvent({ ctrlKey: true, key: "c" }), { hasSelection: false }),
    { type: "interrupt" },
  )
  assert.equal(
    terminalKeyAction(keyEvent({ ctrlKey: true, key: "c" }), { hasSelection: true }),
    null,
  )
})

test("leaves native paste, cut, and global shortcuts alone", () => {
  for (const key of ["v", "x", "j", "n", "`"]) {
    assert.equal(
      terminalKeyAction(keyEvent({ ctrlKey: true, key })),
      null,
      `Ctrl+${key}`,
    )
  }
})

test("requires Ctrl without alt, meta, or shift, and a single-character key", () => {
  for (const key of ["c", "l", "m", "a", "z"]) {
    assert.equal(terminalKeyAction(keyEvent({ key })), null, `plain ${key}`)
    assert.equal(
      terminalKeyAction(keyEvent({ ctrlKey: true, altKey: true, key })),
      null,
      `Ctrl+Alt+${key}`,
    )
    assert.equal(
      terminalKeyAction(keyEvent({ ctrlKey: true, metaKey: true, key })),
      null,
      `Ctrl+Meta+${key}`,
    )
    assert.equal(
      terminalKeyAction(keyEvent({ metaKey: true, key })),
      null,
      `Meta+${key}`,
    )
    assert.equal(
      terminalKeyAction(keyEvent({ ctrlKey: true, shiftKey: true, key })),
      null,
      `Ctrl+Shift+${key}`,
    )
  }
  assert.equal(terminalKeyAction(keyEvent({ ctrlKey: true, key: "Tab" })), null)
  assert.equal(terminalKeyAction(keyEvent({ key: "Tab" })), null)
  assert.equal(terminalKeyAction(keyEvent({ ctrlKey: true, key: "ArrowLeft" })), null)
  assert.equal(terminalKeyAction(keyEvent({ ctrlKey: true, key: "" })), null)
  assert.equal(terminalKeyAction(keyEvent({ ctrlKey: true, key: "q" })), null)
})
