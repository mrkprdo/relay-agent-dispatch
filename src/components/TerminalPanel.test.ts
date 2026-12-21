import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"

const panel = readFileSync(new URL("./TerminalPanel.tsx", import.meta.url), "utf8")
const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8")

test("TerminalPanel has no separate resize handle element", () => {
  assert.ok(!panel.includes("terminal-resize"), "panel must not render a resize handle")
  assert.ok(!styles.includes(".terminal-resize"), "styles must not keep resize handle rules")
})

test("Terminal top border is slim and itself resizes the panel", () => {
  assert.ok(
    styles.includes("border-top: 2px solid var(--md-sys-color-outline-variant);"),
    "panel must carry a slim 2px top border",
  )
  assert.ok(!styles.includes("border-top: 3px"), "panel must not keep the thick border")
  assert.ok(
    styles.includes(".terminal-panel::before"),
    "panel must expose a border hit area",
  )
  assert.ok(styles.includes("cursor: ns-resize;"), "border hit area must show resize cursor")
  assert.ok(panel.includes("onPointerDown={onBorderPointerDown}"), "panel must resize from pointer")
  assert.ok(panel.includes("onHeightChange"), "panel must report height changes")
  assert.ok(panel.includes("onDoubleClick={onBorderDoubleClick}"), "double-click must reset height")
})

test("Terminal header stays compact", () => {
  const headStart = styles.indexOf(".terminal-head {")
  assert.ok(headStart !== -1, "terminal-head rule must exist")
  const headBody = styles.slice(headStart, styles.indexOf("}", headStart))
  assert.ok(headBody.includes("height: 32px;"), "terminal head must be 32px tall")
})

test("terminal copy shortcuts cancel the browser's default copy", () => {
  assert.ok(panel.includes("terminalCopyAction(event, term.hasSelection())"))
  const copyBranch = panel.slice(
    panel.indexOf("const copy = terminalCopyAction"),
    panel.indexOf("if (copy === \"copy\")"),
  )
  assert.ok(copyBranch.includes("event.preventDefault()"), "copy handler must prevent default copy")
  assert.ok(copyBranch.includes("event.stopPropagation()"), "copy handler must stop propagation")
  assert.ok(copyBranch.includes("copySelection()"), "copy handler must write the selection")
})
