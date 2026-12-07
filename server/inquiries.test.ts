import test from "node:test"
import assert from "node:assert/strict"
import type { FormInfo } from "@opencode/client"
import { toInquiryField, toPendingInquiry } from "./inquiries"

test("maps form fields into inquiry fields", () => {
  const form = {
    id: "frm_1",
    sessionID: "ses_1",
    title: "Pick a direction",
    fields: [
      {
        key: "direction",
        title: "Direction",
        description: "Choose one.",
        type: "string",
        required: true,
        custom: true,
        placeholder: "Other",
        default: "left",
        options: [
          { value: "left", label: "Left", description: "Go left." },
          { value: "right", label: "Right" },
        ],
      },
      {
        key: "count",
        title: "Count",
        type: "integer",
        minimum: 2,
        maximum: "Infinity",
        default: 3,
      },
      {
        key: "tags",
        type: "multiselect",
        options: [{ value: "a", label: "A" }],
        minItems: 1,
        maxItems: 2,
        default: ["a"],
      },
      {
        key: "enabled",
        type: "boolean",
        default: true,
      },
      {
        key: "docs",
        type: "external",
        url: "https://example.com/docs",
        title: "Docs",
      },
      {
        key: "hidden",
        type: "string",
        hidden: true,
        when: [{ key: "enabled", op: "eq", value: true }],
      },
    ],
  } as unknown as FormInfo

  const inquiry = toPendingInquiry(form, "tsk_1", "Subagent s1", 1000)
  assert.equal(inquiry.id, "frm_1")
  assert.equal(inquiry.taskID, "tsk_1")
  assert.equal(inquiry.source, "Subagent s1")
  assert.equal(inquiry.at, 1000)
  assert.equal(inquiry.fields.length, 6)

  const [direction, count, tags, enabled, docs, hidden] = inquiry.fields
  assert.equal(direction?.title, "Direction")
  assert.equal(direction?.options.length, 2)
  assert.equal(direction?.options[1]?.description, null)
  assert.equal(direction?.custom, true)
  assert.equal(direction?.placeholder, "Other")
  assert.equal(direction?.defaultValue, "left")

  assert.equal(count?.min, 2)
  assert.equal(count?.max, null)
  assert.equal(count?.defaultValue, 3)

  assert.deepEqual(tags?.defaultValue, ["a"])
  assert.equal(tags?.minItems, 1)
  assert.equal(tags?.maxItems, 2)

  assert.equal(enabled?.defaultValue, true)

  assert.equal(docs?.title, "Docs")
  assert.equal(docs?.url, "https://example.com/docs")
  assert.equal(docs?.required, false)

  assert.equal(hidden?.hidden, true)
  assert.deepEqual(hidden?.when, [{ key: "enabled", op: "eq", value: true }])
})

test("falls back to the field key when no title is provided", () => {
  const field = toInquiryField({
    key: "answer",
    type: "string",
  })
  assert.equal(field.title, "answer")
  assert.equal(field.required, false)
  assert.equal(field.hidden, false)
  assert.deepEqual(field.when, [])
  assert.equal(field.defaultValue, null)
})

test("falls back to a generic title when the form has none", () => {
  const form = {
    id: "frm_2",
    sessionID: "ses_2",
    title: "   ",
    fields: [{ key: "answer", type: "string" }],
  } as unknown as FormInfo
  assert.equal(toPendingInquiry(form, "tsk_2", "Verifier").title, "The agent needs a decision.")
})
