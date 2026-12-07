import assert from "node:assert/strict"
import test from "node:test"
import {
  cycledProjectPath,
  sameProjectPaths,
  shortcutForKey,
  type ShortcutKeyEvent,
} from "./shortcuts"

function keyEvent(overrides: Partial<ShortcutKeyEvent>): ShortcutKeyEvent {
  return {
    key: "",
    code: "",
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    shiftKey: false,
    ...overrides,
  }
}

test("maps Ctrl+J and Ctrl+` to toggling the terminal", () => {
  assert.equal(
    shortcutForKey(keyEvent({ ctrlKey: true, key: "j", code: "KeyJ" })),
    "toggle-terminal",
  )
  assert.equal(
    shortcutForKey(keyEvent({ ctrlKey: true, key: "`", code: "Backquote" })),
    "toggle-terminal",
  )
  assert.equal(shortcutForKey(keyEvent({ key: "j", code: "KeyJ" })), null)
  assert.equal(
    shortcutForKey(
      keyEvent({ ctrlKey: true, shiftKey: true, key: "J", code: "KeyJ" }),
    ),
    null,
  )
  assert.equal(
    shortcutForKey(keyEvent({ ctrlKey: true, altKey: true, key: "j", code: "KeyJ" })),
    null,
  )
  assert.equal(
    shortcutForKey(keyEvent({ metaKey: true, key: "j", code: "KeyJ" })),
    null,
  )
})

test("maps Ctrl+N to a new job", () => {
  assert.equal(
    shortcutForKey(keyEvent({ ctrlKey: true, key: "n", code: "KeyN" })),
    "new-job",
  )
  assert.equal(
    shortcutForKey(
      keyEvent({ ctrlKey: true, shiftKey: true, key: "N", code: "KeyN" }),
    ),
    "new-quick-shot",
  )
  assert.equal(shortcutForKey(keyEvent({ key: "n", code: "KeyN" })), null)
  assert.equal(
    shortcutForKey(
      keyEvent({ ctrlKey: true, altKey: true, key: "n", code: "KeyN" }),
    ),
    null,
  )
  assert.equal(
    shortcutForKey(keyEvent({ metaKey: true, key: "n", code: "KeyN" })),
    null,
  )
})

test("maps Ctrl+Tab and Ctrl+Shift+Tab to project cycling", () => {
  assert.equal(
    shortcutForKey(keyEvent({ ctrlKey: true, key: "Tab", code: "Tab" })),
    "next-project",
  )
  assert.equal(
    shortcutForKey(
      keyEvent({ ctrlKey: true, shiftKey: true, key: "Tab", code: "Tab" }),
    ),
    "previous-project",
  )
  assert.equal(shortcutForKey(keyEvent({ key: "Tab", code: "Tab" })), null)
  assert.equal(
    shortcutForKey(
      keyEvent({ ctrlKey: true, altKey: true, key: "Tab", code: "Tab" }),
    ),
    null,
  )
})

test("cycles through projects in both directions", () => {
  const paths = ["/a", "/b", "/c"]
  assert.equal(cycledProjectPath(paths, "/a", 1), "/b")
  assert.equal(cycledProjectPath(paths, "/b", 1), "/c")
  assert.equal(cycledProjectPath(paths, "/c", 1), "/a")
  assert.equal(cycledProjectPath(paths, "/a", -1), "/c")
  assert.equal(cycledProjectPath(paths, "/c", -1), "/b")
  assert.equal(cycledProjectPath(paths, "/b", -1), "/a")
})

test("cycles to an endpoint when no project is current", () => {
  const paths = ["/a", "/b", "/c"]
  assert.equal(cycledProjectPath(paths, "", 1), "/a")
  assert.equal(cycledProjectPath(paths, "", -1), "/c")
  assert.equal(cycledProjectPath(paths, "/missing", 1), "/a")
  assert.equal(cycledProjectPath(paths, "/missing", -1), "/c")
})

test("does not cycle with fewer than two projects", () => {
  assert.equal(cycledProjectPath([], "", 1), null)
  assert.equal(cycledProjectPath(["/only"], "/only", 1), null)
  assert.equal(cycledProjectPath(["/only"], "/only", -1), null)
})

test("compares project path sets regardless of order", () => {
  assert.equal(sameProjectPaths(["/a", "/b"], ["/b", "/a"]), true)
  assert.equal(sameProjectPaths(["/a"], ["/a"]), true)
  assert.equal(sameProjectPaths(["/a", "/b"], ["/a", "/c"]), false)
  assert.equal(sameProjectPaths(["/a"], ["/a", "/b"]), false)
  assert.equal(sameProjectPaths([], []), true)
})
