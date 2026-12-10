import assert from "node:assert/strict"
import test from "node:test"
import type { ServerControl } from "../../shared/types"
import {
  clampHighlight,
  filterControls,
  findMentionToken,
  insertMention,
  moveHighlight,
  nextHighlight,
  previousHighlight,
} from "./mentions"

const controls: ServerControl[] = [
  { kind: "skill", id: "impeccable", name: "impeccable", description: "Design polished interfaces" },
  { kind: "agent", id: "build", name: "Build", description: "Build the thing" },
  { kind: "agent", id: "plan", name: "Plan", description: "" },
  { kind: "command", id: "init", name: "init", description: "Initialize the project" },
  { kind: "skill", id: "browser", name: "browser", description: "Inspect a page" },
]

test("findMentionToken gives a token at the start of the value", () => {
  assert.deepEqual(findMentionToken("@sk", 3), { start: 0, end: 3, query: "sk" })
  assert.deepEqual(findMentionToken("@", 1), { start: 0, end: 1, query: "" })
})

test("findMentionToken gives a token after a space", () => {
  assert.deepEqual(findMentionToken("ask @sk", 7), { start: 4, end: 7, query: "sk" })
  assert.deepEqual(findMentionToken("ask\n@pl", 7), { start: 4, end: 7, query: "pl" })
})

test("findMentionToken ends the token at the cursor in the middle of text", () => {
  assert.deepEqual(findMentionToken("ask @sk now", 7), { start: 4, end: 7, query: "sk" })
})

test("findMentionToken gives null without an at sign before the cursor", () => {
  assert.equal(findMentionToken("ask me", 6), null)
  assert.equal(findMentionToken("ask @sk now", 4), null)
  assert.equal(findMentionToken("ask @skill done", 17), null)
  assert.equal(findMentionToken("", 0), null)
})

test("findMentionToken gives null for an at sign in an email address", () => {
  assert.equal(findMentionToken("mail me@example.com", 19), null)
})

test("findMentionToken gives a token after an open paren and null after a dot", () => {
  assert.deepEqual(findMentionToken("use (@sk", 8), { start: 5, end: 8, query: "sk" })
  assert.equal(findMentionToken("use it.@sk", 10), null)
  assert.equal(findMentionToken("use it-@sk", 10), null)
})

test("findMentionToken accepts hyphen underscore slash and dot in the query", () => {
  const value = "@find-skills_v2/x.y"
  assert.deepEqual(findMentionToken(value, value.length), {
    start: 0,
    end: value.length,
    query: "find-skills_v2/x.y",
  })
})

test("findMentionToken clamps the cursor to the value bounds", () => {
  assert.deepEqual(findMentionToken("ask @sk", 99), { start: 4, end: 7, query: "sk" })
  assert.equal(findMentionToken("ask @sk", -4), null)
})

test("filterControls gives all controls for an empty query", () => {
  const result = filterControls(controls, "")
  assert.deepEqual(result, controls)
  assert.notEqual(result, controls)
  assert.deepEqual(filterControls(controls, "@"), controls)
  assert.deepEqual(filterControls(controls, "  "), controls)
})

test("filterControls matches id and name prefixes without case", () => {
  assert.deepEqual(
    filterControls(controls, "IMP").map((control) => control.id),
    ["impeccable"],
  )
  assert.deepEqual(
    filterControls(controls, "bui").map((control) => control.id),
    ["build"],
  )
  assert.deepEqual(
    filterControls(controls, "@pla").map((control) => control.id),
    ["plan"],
  )
})

test("filterControls ranks an id match before a description match", () => {
  const ranked: ServerControl[] = [
    { kind: "skill", id: "zebra", name: "zebra", description: "build helper" },
    { kind: "agent", id: "build", name: "Build", description: "" },
  ]
  assert.deepEqual(
    filterControls(ranked, "build").map((control) => control.id),
    ["build", "zebra"],
  )
})

test("filterControls matches description text and kind text", () => {
  assert.deepEqual(
    filterControls(controls, "polished").map((control) => control.id),
    ["impeccable"],
  )
  assert.deepEqual(
    filterControls(controls, "command").map((control) => control.id),
    ["init"],
  )
})

test("filterControls gives an empty list for no match", () => {
  assert.deepEqual(filterControls(controls, "unknown"), [])
  assert.deepEqual(filterControls([], "build"), [])
})

test("filterControls ignores a trailing separator in the query", () => {
  assert.deepEqual(
    filterControls(controls, "brow-").map((control) => control.id),
    ["browser"],
  )
})

test("insertMention adds the control id and one space at the end", () => {
  const token = findMentionToken("ask @sk", 7)
  assert.ok(token)
  assert.deepEqual(insertMention("ask @sk", token, "skill-browser"), {
    value: "ask @skill-browser ",
    cursor: 19,
  })
})

test("insertMention keeps the text after the cursor with one space", () => {
  const token = findMentionToken("ask @sk now", 7)
  assert.ok(token)
  assert.deepEqual(insertMention("ask @sk now", token, "skill"), {
    value: "ask @skill now",
    cursor: 11,
  })
})

test("insertMention strips a leading at sign from the id", () => {
  const token = findMentionToken("@", 1)
  assert.ok(token)
  assert.deepEqual(insertMention("@", token, "@init"), { value: "@init ", cursor: 6 })
})

test("insertMention gives the value unchanged for an empty id", () => {
  const token = findMentionToken("ask @sk", 7)
  assert.ok(token)
  assert.deepEqual(insertMention("ask @sk", token, ""), { value: "ask @sk", cursor: 7 })
})

test("moveHighlight moves and wraps in both directions", () => {
  assert.equal(moveHighlight(0, 1, 3), 1)
  assert.equal(moveHighlight(2, 1, 3), 0)
  assert.equal(moveHighlight(0, -1, 3), 2)
  assert.equal(moveHighlight(1, -1, 3), 0)
  assert.equal(moveHighlight(0, 5, 3), 2)
  assert.equal(moveHighlight(2, -4, 3), 1)
})

test("moveHighlight handles empty lists and a missing highlight", () => {
  assert.equal(moveHighlight(0, 1, 0), 0)
  assert.equal(moveHighlight(-1, 1, 3), 0)
  assert.equal(moveHighlight(-1, -1, 3), 2)
})

test("nextHighlight and previousHighlight move by one step and wrap", () => {
  assert.equal(nextHighlight(1, 3), 2)
  assert.equal(nextHighlight(2, 3), 0)
  assert.equal(previousHighlight(1, 3), 0)
  assert.equal(previousHighlight(0, 3), 2)
})

test("clampHighlight keeps the highlight in range", () => {
  assert.equal(clampHighlight(1, 3), 1)
  assert.equal(clampHighlight(-2, 3), 0)
  assert.equal(clampHighlight(9, 3), 2)
  assert.equal(clampHighlight(0, 0), 0)
})
