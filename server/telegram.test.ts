import test from "node:test"
import assert from "node:assert/strict"
import type { InquiryField, PendingInquiry, Task } from "../shared/types"
import {
  escapeHtml,
  formatHelp,
  formatInquiry,
  formatJob,
  parseCommand,
  parseInquiryAnswer,
  parseNewJobArgs,
  parseSeq,
} from "./telegram-format"
import { isTelegramToken } from "../shared/telegram"

function field(
  overrides: Partial<InquiryField> & Pick<InquiryField, "key" | "title" | "type">,
): InquiryField {
  return {
    description: null,
    required: false,
    hidden: false,
    when: [],
    options: [],
    custom: false,
    placeholder: null,
    format: null,
    min: null,
    max: null,
    minLength: null,
    maxLength: null,
    minItems: null,
    maxItems: null,
    url: null,
    defaultValue: null,
    ...overrides,
  }
}

function inquiry(fields: InquiryField[]): PendingInquiry {
  return {
    id: "frm_1",
    sessionID: "ses_1",
    taskID: "tsk_1",
    source: "Subagent s1",
    title: "Pick a direction",
    fields,
    at: 1,
  }
}

test("parses commands, bot suffixes, and multiline arguments", () => {
  assert.deepEqual(parseCommand("/status"), { command: "status", args: "" })
  assert.deepEqual(parseCommand("/status@RelayBot"), { command: "status", args: "" })
  assert.deepEqual(parseCommand("/new Fix the <bug>\nSecond line"), {
    command: "new",
    args: "Fix the <bug>\nSecond line",
  })
  assert.equal(parseCommand("hello"), null)
  assert.equal(parseCommand("/"), null)
})

test("parses job numbers with and without a hash", () => {
  assert.equal(parseSeq("3"), 3)
  assert.equal(parseSeq("#12 details"), 12)
  assert.equal(parseSeq("zero"), null)
  assert.equal(parseSeq("0"), null)
})

test("parses new job start mode", () => {
  assert.deepEqual(parseNewJobArgs("Fix the redirect"), {
    brief: "Fix the redirect",
    startNow: false,
  })
  assert.deepEqual(parseNewJobArgs("now Fix the redirect"), {
    brief: "Fix the redirect",
    startNow: true,
  })
  assert.deepEqual(parseNewJobArgs("queue Fix the redirect"), {
    brief: "Fix the redirect",
    startNow: false,
  })
  assert.deepEqual(parseNewJobArgs("now\nFix the redirect"), {
    brief: "now\nFix the redirect",
    startNow: false,
  })
  assert.match(formatHelp(), /\/new \[now\|queue\]/)
  assert.match(formatHelp(), /choose now or queue/)
})

test("answers a single-field question with plain text", () => {
  const pending = inquiry([
    field({ key: "answer", title: "Answer", type: "string", required: true }),
  ])
  assert.deepEqual(parseInquiryAnswer(pending, "Ship it"), {
    answer: { answer: "Ship it" },
    error: null,
  })
  assert.deepEqual(parseInquiryAnswer(pending, "foo=bar"), {
    answer: { answer: "foo=bar" },
    error: null,
  })
  assert.match(parseInquiryAnswer(pending, "").error ?? "", /Answer "Answer"/)
})

test("parses key=value answers with options, numbers, and booleans", () => {
  const pending = inquiry([
    field({
      key: "direction",
      title: "Direction",
      type: "string",
      required: true,
      options: [
        { value: "left", label: "Left", description: null },
        { value: "right", label: "Right", description: null },
      ],
    }),
    field({
      key: "count",
      title: "Count",
      type: "integer",
      required: true,
      min: 1,
      max: 5,
    }),
    field({
      key: "tags",
      title: "Tags",
      type: "multiselect",
      options: [
        { value: "a", label: "Alpha", description: null },
        { value: "b", label: "Beta", description: null },
      ],
    }),
    field({ key: "confirm", title: "Confirm", type: "boolean", defaultValue: true }),
  ])
  assert.deepEqual(
    parseInquiryAnswer(pending, "direction = Right\ncount = 3\ntags = Alpha, b\nconfirm = no"),
    {
      answer: {
        direction: "right",
        count: 3,
        tags: ["a", "b"],
        confirm: false,
      },
      error: null,
    },
  )
  assert.match(parseInquiryAnswer(pending, "direction = up").error ?? "", /does not allow/)
  assert.match(parseInquiryAnswer(pending, "count = 9").error ?? "", /at most 5/)
  assert.match(parseInquiryAnswer(pending, "count = 2.5").error ?? "", /whole number/)
})

test("defaults fill optional fields and conditionally hidden fields are dropped", () => {
  const pending = inquiry([
    field({
      key: "mode",
      title: "Mode",
      type: "string",
      required: true,
      options: [
        { value: "fast", label: "Fast", description: null },
        { value: "custom", label: "Custom", description: null },
      ],
      custom: true,
    }),
    field({
      key: "detail",
      title: "Detail",
      type: "string",
      defaultValue: "default detail",
      when: [{ key: "mode", op: "eq", value: "custom" }],
    }),
  ])
  assert.deepEqual(parseInquiryAnswer(pending, "mode = fast"), {
    answer: { mode: "fast" },
    error: null,
  })
  assert.deepEqual(parseInquiryAnswer(pending, "mode = custom"), {
    answer: { mode: "custom", detail: "default detail" },
    error: null,
  })
  assert.deepEqual(parseInquiryAnswer(pending, "detail = custom detail\nmode = custom"), {
    answer: { mode: "custom", detail: "custom detail" },
    error: null,
  })
})

test("rejects unknown fields and malformed multiline answers", () => {
  const pending = inquiry([
    field({ key: "a", title: "A", type: "string" }),
    field({ key: "b", title: "B", type: "string" }),
  ])
  assert.match(parseInquiryAnswer(pending, "c = 1").error ?? "", /Unknown field/)
  assert.match(parseInquiryAnswer(pending, "just text").error ?? "", /one field per line/)
})

test("escapes HTML used in Telegram messages", () => {
  assert.equal(escapeHtml("<b>a & b</b>"), "&lt;b&gt;a &amp; b&lt;/b&gt;")
})

test("recognizes BotFather tokens and rejects pasted URLs", () => {
  assert.equal(isTelegramToken("123456789:AAHfakefakefakefakefakefakefakefake"), true)
  assert.equal(isTelegramToken(" api.telegram.org is not a token "), false)
  assert.equal(isTelegramToken("123456789"), false)
  assert.equal(isTelegramToken(""), false)
})

test("escapes job details and shows answer instructions", () => {
  const task: Task = {
    id: "tsk_1",
    seq: 2,
    title: "Fix <script>",
    brief: "brief",
    attachments: [],
    effort: {},
    status: "failed",
    createdAt: 1,
    startedAt: 2,
    finishedAt: 3,
    harnessSessionID: null,
    worktree: null,
    plan: null,
    subtasks: [],
    followUps: [],
    verification: {
      status: "skipped",
      sessionID: null,
      summary: null,
      error: null,
      cost: 0,
      tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
      startedAt: null,
      finishedAt: null,
    },
    summary: null,
    error: "boom <tag>",
    logs: [],
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
  }
  const job = formatJob(task, "D:\\work\\demo")
  assert.match(job, /Fix &lt;script&gt;/)
  assert.match(job, /boom &lt;tag&gt;/)
  assert.match(job, /\/delete 2/)

  const pending = inquiry([
    field({ key: "direction", title: "Direction", type: "string", required: true }),
  ])
  const text = formatInquiry(pending, task, "q1", "D:\\work\\demo")
  assert.match(text, /\/answer q1/)
  assert.match(text, /demo/)
})
