import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { permissionGranted } from "./permissions"

const ORIGIN = "http://127.0.0.1:4310"

test("allows clipboard writes from the app main frame", () => {
  assert.equal(
    permissionGranted(
      "clipboard-sanitized-write",
      { requestingUrl: `${ORIGIN}/`, isMainFrame: true },
      ORIGIN,
    ),
    true,
  )
})

test("denies clipboard reads and every other permission", () => {
  for (const permission of [
    "clipboard-read",
    "deprecated-sync-clipboard-read",
    "media",
    "notifications",
    "geolocation",
    "openExternal",
  ]) {
    assert.equal(
      permissionGranted(
        permission,
        { requestingUrl: `${ORIGIN}/`, isMainFrame: true },
        ORIGIN,
      ),
      false,
      permission,
    )
  }
})

test("denies clipboard writes from another origin", () => {
  for (const url of [
    "http://localhost:4310/",
    "https://127.0.0.1:4310/",
    "http://127.0.0.1:4311/",
    "https://example.com/",
    "not a url",
    "",
  ]) {
    assert.equal(
      permissionGranted(
        "clipboard-sanitized-write",
        { requestingUrl: url, isMainFrame: true },
        ORIGIN,
      ),
      false,
      url,
    )
  }
})

test("denies clipboard writes from subframes", () => {
  assert.equal(
    permissionGranted(
      "clipboard-sanitized-write",
      { requestingUrl: `${ORIGIN}/`, isMainFrame: false },
      ORIGIN,
    ),
    false,
  )
})

test("main routes renderer permission requests through the clipboard policy", () => {
  const source = readFileSync(new URL("./main.ts", import.meta.url), "utf8")
  assert.ok(
    source.includes(
      "setPermissionRequestHandler((_wc, permission, callback, details) =>",
    ),
    "main must pass the permission details to the policy",
  )
  assert.ok(
    source.includes("callback(permissionGranted(permission, details, origin))"),
    "main must grant only the policy-approved permissions",
  )
  assert.ok(
    !source.includes("callback(false)"),
    "main must not deny each permission request unconditionally",
  )
})
