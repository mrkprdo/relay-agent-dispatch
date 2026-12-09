import assert from "node:assert/strict"
import { test } from "node:test"
import { buildSplitRows, parsePatch } from "./diff"

const twoHunkPatch = [
  "diff --git a/a.txt b/a.txt",
  "index 1111111..2222222 100644",
  "--- a/a.txt",
  "+++ b/a.txt",
  "@@ -2,3 +2,4 @@",
  " alpha",
  "-beta",
  "+gamma",
  " delta",
  "@@ -10,2 +11,2 @@",
  "-old",
  "+new",
  " tail",
  "",
].join("\n")

test("parsePatch assigns context/add/del line numbers across two hunks", () => {
  const hunks = parsePatch(twoHunkPatch)
  assert.equal(hunks.length, 2)
  const first = hunks[0]
  assert.ok(first)
  assert.equal(first.header, "@@ -2,3 +2,4 @@")
  assert.equal(first.oldStart, 2)
  assert.equal(first.oldLines, 3)
  assert.equal(first.newStart, 2)
  assert.equal(first.newLines, 4)
  assert.deepEqual(first.lines, [
    { type: "context", text: "alpha", oldNo: 2, newNo: 2 },
    { type: "del", text: "beta", oldNo: 3, newNo: null },
    { type: "add", text: "gamma", oldNo: null, newNo: 3 },
    { type: "context", text: "delta", oldNo: 4, newNo: 4 },
  ])
  const second = hunks[1]
  assert.ok(second)
  assert.equal(second.oldStart, 10)
  assert.equal(second.newStart, 11)
  assert.deepEqual(second.lines, [
    { type: "del", text: "old", oldNo: 10, newNo: null },
    { type: "add", text: "new", oldNo: null, newNo: 11 },
    { type: "context", text: "tail", oldNo: 11, newNo: 12 },
  ])
})

test("parsePatch treats omitted hunk counts as one", () => {
  const hunks = parsePatch("@@ -5 +7 @@\n-old\n+new\n")
  assert.equal(hunks.length, 1)
  const hunk = hunks[0]
  assert.ok(hunk)
  assert.equal(hunk.oldLines, 1)
  assert.equal(hunk.newLines, 1)
  assert.deepEqual(hunk.lines, [
    { type: "del", text: "old", oldNo: 5, newNo: null },
    { type: "add", text: "new", oldNo: null, newNo: 7 },
  ])
})

test("buildSplitRows pairs a 2-delete block with a following 3-add block", () => {
  const patch = [
    "@@ -1,3 +1,4 @@",
    " keep",
    "-one",
    "-two",
    "+1",
    "+2",
    "+3",
    " end",
    "",
  ].join("\n")
  const hunks = parsePatch(patch)
  assert.equal(hunks.length, 1)
  const hunk = hunks[0]
  assert.ok(hunk)
  const rows = buildSplitRows(hunk)
  assert.equal(rows[0]?.kind, "header")
  assert.equal(rows[0]?.oldText, "@@ -1,3 +1,4 @@")
  const body = rows.slice(1)
  assert.equal(body.length, 5)
  assert.deepEqual(
    body.map((row) => row.kind),
    ["context", "change", "change", "add", "context"],
  )
  assert.deepEqual(body[1], {
    oldNo: 2,
    newNo: 2,
    oldText: "one",
    newText: "1",
    kind: "change",
  })
  assert.deepEqual(body[2], {
    oldNo: 3,
    newNo: 3,
    oldText: "two",
    newText: "2",
    kind: "change",
  })
  assert.deepEqual(body[3], {
    oldNo: null,
    newNo: 4,
    oldText: null,
    newText: "3",
    kind: "add",
  })
})

test("pure-add hunk splits into add rows with no old side", () => {
  const hunks = parsePatch("@@ -0,0 +1,2 @@\n+one\n+two\n")
  const hunk = hunks[0]
  assert.ok(hunk)
  const rows = buildSplitRows(hunk).filter((row) => row.kind !== "header")
  assert.deepEqual(rows, [
    { oldNo: null, newNo: 1, oldText: null, newText: "one", kind: "add" },
    { oldNo: null, newNo: 2, oldText: null, newText: "two", kind: "add" },
  ])
})

test("pure-delete hunk splits into del rows with no new side", () => {
  const hunks = parsePatch("@@ -1,2 +0,0 @@\n-one\n-two\n")
  const hunk = hunks[0]
  assert.ok(hunk)
  const rows = buildSplitRows(hunk).filter((row) => row.kind !== "header")
  assert.deepEqual(rows, [
    { oldNo: 1, newNo: null, oldText: "one", newText: null, kind: "del" },
    { oldNo: 2, newNo: null, oldText: "two", newText: null, kind: "del" },
  ])
})

test("parsePatch skips a rename patch preamble", () => {
  const patch = [
    "diff --git a/old.txt b/new.txt",
    "similarity index 90%",
    "rename from old.txt",
    "rename to new.txt",
    "index 1111111..2222222 100644",
    "--- a/old.txt",
    "+++ b/new.txt",
    "@@ -1,2 +1,2 @@",
    " same",
    "-before",
    "+after",
    "",
  ].join("\n")
  const hunks = parsePatch(patch)
  assert.equal(hunks.length, 1)
  const hunk = hunks[0]
  assert.ok(hunk)
  assert.deepEqual(
    hunk.lines.map((line) => line.text),
    ["same", "before", "after"],
  )
  assert.ok(hunk.lines.every((line) => line.type !== "meta"))
})

test("parsePatch counts a blank context line toward line numbers", () => {
  const hunks = parsePatch("@@ -1,3 +1,3 @@\n one\n\n three\n")
  const hunk = hunks[0]
  assert.ok(hunk)
  assert.deepEqual(hunk.lines, [
    { type: "context", text: "one", oldNo: 1, newNo: 1 },
    { type: "context", text: "", oldNo: 2, newNo: 2 },
    { type: "context", text: "three", oldNo: 3, newNo: 3 },
  ])
})

test("binary and empty patches parse to no hunks", () => {
  assert.deepEqual(parsePatch(""), [])
  assert.deepEqual(parsePatch("Binary files a/bin.dat and b/bin.dat differ\n"), [])
  assert.deepEqual(
    parsePatch(
      [
        "diff --git a/bin.dat b/bin.dat",
        "index 1111111..2222222 100644",
        "Binary files a/bin.dat and b/bin.dat differ",
        "",
      ].join("\n"),
    ),
    [],
  )
})

test("no-newline marker is kept as a meta line inside the hunk", () => {
  const patch = [
    "@@ -1,1 +1,1 @@",
    "-old",
    "\\ No newline at end of file",
    "+new",
    "\\ No newline at end of file",
  ].join("\n")
  const hunks = parsePatch(patch)
  assert.equal(hunks.length, 1)
  const hunk = hunks[0]
  assert.ok(hunk)
  assert.deepEqual(hunk.lines, [
    { type: "del", text: "old", oldNo: 1, newNo: null },
    { type: "meta", text: "\\ No newline at end of file", oldNo: null, newNo: null },
    { type: "add", text: "new", oldNo: null, newNo: 1 },
    { type: "meta", text: "\\ No newline at end of file", oldNo: null, newNo: null },
  ])
  const rows = buildSplitRows(hunk)
  assert.ok(
    rows.some(
      (row) => row.kind === "header" && row.oldText === "\\ No newline at end of file",
    ),
    "meta lines must surface as header rows in split view",
  )
})
