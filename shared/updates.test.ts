import assert from "node:assert/strict"
import { test } from "node:test"
import {
  friendlyUpdateError,
  parseLatestVersion,
  shortHash,
  shouldOfferHashUpdate,
} from "./updates"

test("parseLatestVersion reads the version from latest.yml", () => {
  const yml = [
    "version: 0.1.0",
    "files:",
    "  - url: Relay Setup 0.1.0.exe",
    "    sha512: abc",
    "path: Relay Setup 0.1.0.exe",
    "sha512: abc",
    "",
  ].join("\n")
  assert.equal(parseLatestVersion(yml), "0.1.0")
  assert.equal(parseLatestVersion("files: []\n"), null)
})

test("friendlyUpdateError turns a missing latest.yml into an actionable message", () => {
  const raw =
    'Cannot find channel "latest.yml" update info: HttpError: 404 Not Found "method: GET url: http://127.0.0.1:55156/updates/latest.yml?noCache=1"\nHeaders: { "content-type": "application/json" }'
  const message = friendlyUpdateError(raw)
  assert.match(message, /latest\.yml was not found/)
  assert.match(message, /release folder/)
  assert.ok(!message.includes("Headers"))
})

test("friendlyUpdateError keeps other errors to one trimmed line", () => {
  assert.equal(friendlyUpdateError("boom\n    at somewhere"), "boom")
})

test("shortHash abbreviates long hashes and placeholders missing ones", () => {
  const hash = "f1a95d472eea6b67629c7ab74140a1c02e0e1365b9e61712b1923cb2d67c0a20"
  assert.equal(shortHash(hash), "f1a95d47…7c0a20")
  assert.equal(shortHash("abc"), "abc")
  assert.equal(shortHash(null), "—")
  assert.equal(shortHash(undefined), "—")
})

test("shouldOfferHashUpdate only fires for same version with a different hash", () => {
  const base = {
    latestVersion: "0.1.0",
    currentVersion: "0.1.0",
    embeddedHash: "aaa",
    feedHash: "bbb",
  }
  assert.equal(shouldOfferHashUpdate(base), true)
  assert.equal(shouldOfferHashUpdate({ ...base, feedHash: "aaa" }), false)
  assert.equal(shouldOfferHashUpdate({ ...base, latestVersion: "0.2.0" }), false)
  assert.equal(shouldOfferHashUpdate({ ...base, latestVersion: "0.0.9" }), false)
  assert.equal(shouldOfferHashUpdate({ ...base, latestVersion: null }), false)
  assert.equal(shouldOfferHashUpdate({ ...base, embeddedHash: null }), false)
  assert.equal(shouldOfferHashUpdate({ ...base, feedHash: null }), false)
})
