import assert from "node:assert/strict"
import test from "node:test"
import { WINDOW_CONTROL_CHANNELS } from "./window-controls"

test("window control channels are the exact IPC contract strings", () => {
  assert.deepEqual(WINDOW_CONTROL_CHANNELS, {
    minimize: "relay-window:minimize",
    toggleMaximize: "relay-window:toggle-maximize",
    close: "relay-window:close",
    isMaximized: "relay-window:is-maximized",
    maximizedChanged: "relay-window:maximized-changed",
    notify: "relay-window:notify",
    trayState: "relay-window:tray-state",
    focusTask: "relay-window:focus-task",
  })
})

test("window control channels expose exactly the eight expected keys", () => {
  assert.deepEqual(Object.keys(WINDOW_CONTROL_CHANNELS).sort(), [
    "close",
    "focusTask",
    "isMaximized",
    "maximizedChanged",
    "minimize",
    "notify",
    "toggleMaximize",
    "trayState",
  ])
})

test("window control channel values are unique and namespaced", () => {
  const values = Object.values(WINDOW_CONTROL_CHANNELS)
  assert.equal(new Set(values).size, values.length)
  for (const value of values) {
    assert.match(value, /^relay-window:[a-z-]+$/)
  }
})
