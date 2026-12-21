import assert from "node:assert/strict"
import test from "node:test"
import { TERMINAL_SHORTCUT_HELP } from "./terminal-keys"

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
