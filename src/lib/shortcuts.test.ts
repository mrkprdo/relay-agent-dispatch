import assert from "node:assert/strict"
import test from "node:test"
import {
  SHORTCUT_HELP,
  cycledProjectPath,
  newJobEnterAction,
  sameProjectPaths,
  shortcutForKey,
  type ShortcutAction,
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

test("maps Ctrl+F to search-jobs", () => {
  assert.equal(
    shortcutForKey(keyEvent({ ctrlKey: true, key: "f", code: "KeyF" })),
    "search-jobs",
  )
  assert.equal(shortcutForKey(keyEvent({ key: "f", code: "KeyF" })), null)
  assert.equal(
    shortcutForKey(keyEvent({ ctrlKey: true, key: "", code: "KeyF" })),
    "search-jobs",
  )
  assert.equal(
    shortcutForKey(keyEvent({ ctrlKey: true, key: "f", code: "" })),
    "search-jobs",
  )
  assert.equal(
    shortcutForKey(keyEvent({ ctrlKey: true, key: "F", code: "" })),
    "search-jobs",
  )
  assert.equal(
    shortcutForKey(
      keyEvent({ ctrlKey: true, shiftKey: true, key: "F", code: "KeyF" }),
    ),
    null,
  )
  assert.equal(
    shortcutForKey(keyEvent({ ctrlKey: true, altKey: true, key: "f", code: "KeyF" })),
    null,
  )
  assert.equal(
    shortcutForKey(keyEvent({ metaKey: true, key: "f", code: "KeyF" })),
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

test("documents every shortcut action in SHORTCUT_HELP", () => {
  const actions: ShortcutAction[] = [
    "toggle-terminal",
    "new-job",
    "new-quick-shot",
    "next-project",
    "previous-project",
    "search-jobs",
  ]
  const documented = new Set(
    SHORTCUT_HELP.map((entry) => entry.action).filter(
      (action): action is ShortcutAction => action !== null,
    ),
  )
  for (const action of actions) {
    assert.ok(documented.has(action), `SHORTCUT_HELP covers ${action}`)
  }
  for (const entry of SHORTCUT_HELP) {
    assert.ok(entry.keys.trim().length > 0)
    assert.ok(entry.label.trim().length > 0)
  }
})

test("documents both terminal toggles and the plain n shortcut", () => {
  const keys = SHORTCUT_HELP.map((entry) => entry.keys)
  assert.ok(keys.includes("Ctrl+F"))
  assert.ok(keys.includes("Ctrl+J"))
  assert.ok(keys.includes("Ctrl+`"))
  assert.ok(keys.includes("Ctrl+N"))
  assert.ok(keys.includes("Ctrl+Shift+N"))
  assert.ok(keys.includes("Ctrl+Tab"))
  assert.ok(keys.includes("Ctrl+Shift+Tab"))
  assert.ok(keys.includes("n"))
})

test("maps Ctrl+Enter and Meta+Enter to start-now in a new job", () => {
  assert.equal(
    newJobEnterAction(keyEvent({ ctrlKey: true, key: "Enter", code: "Enter" })),
    "start-now",
  )
  assert.equal(
    newJobEnterAction(keyEvent({ metaKey: true, key: "Enter", code: "Enter" })),
    "start-now",
  )
})

test("maps Alt+Enter to queue in a new job", () => {
  assert.equal(
    newJobEnterAction(keyEvent({ altKey: true, key: "Enter", code: "Enter" })),
    "queue",
  )
})

test("gives null for plain Enter and shifted Enter in a new job", () => {
  assert.equal(
    newJobEnterAction(keyEvent({ key: "Enter", code: "Enter" })),
    null,
  )
  assert.equal(
    newJobEnterAction(
      keyEvent({ shiftKey: true, key: "Enter", code: "Enter" }),
    ),
    null,
  )
  assert.equal(
    newJobEnterAction(
      keyEvent({ ctrlKey: true, shiftKey: true, key: "Enter", code: "Enter" }),
    ),
    null,
  )
  assert.equal(
    newJobEnterAction(
      keyEvent({ altKey: true, shiftKey: true, key: "Enter", code: "Enter" }),
    ),
    null,
  )
})

test("gives null for Ctrl+Alt+Enter and Meta+Alt+Enter in a new job", () => {
  assert.equal(
    newJobEnterAction(
      keyEvent({ ctrlKey: true, altKey: true, key: "Enter", code: "Enter" }),
    ),
    null,
  )
  assert.equal(
    newJobEnterAction(
      keyEvent({ metaKey: true, altKey: true, key: "Enter", code: "Enter" }),
    ),
    null,
  )
})

test("gives null for keys other than Enter in a new job", () => {
  assert.equal(
    newJobEnterAction(keyEvent({ ctrlKey: true, key: "j", code: "KeyJ" })),
    null,
  )
  assert.equal(
    newJobEnterAction(keyEvent({ altKey: true, key: "j", code: "KeyJ" })),
    null,
  )
  assert.equal(
    newJobEnterAction(keyEvent({ key: "Escape", code: "Escape" })),
    null,
  )
})

test("compares project path sets regardless of order", () => {
  assert.equal(sameProjectPaths(["/a", "/b"], ["/b", "/a"]), true)
  assert.equal(sameProjectPaths(["/a"], ["/a"]), true)
  assert.equal(sameProjectPaths(["/a", "/b"], ["/a", "/c"]), false)
  assert.equal(sameProjectPaths(["/a"], ["/a", "/b"]), false)
  assert.equal(sameProjectPaths([], []), true)
})
