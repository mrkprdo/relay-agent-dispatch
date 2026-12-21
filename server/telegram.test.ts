import test from "node:test"
import assert from "node:assert/strict"
import type { AppState, InquiryField, PendingInquiry, Task, TaskStatus } from "../shared/types"
import {
  CHAT_ACTION_END,
  CHAT_ACTION_START,
  escapeHtml,
  formatChatSnapshot,
  formatHelp,
  formatInquiry,
  formatJob,
  parseChatAction,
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

function chatTask(seq: number, title: string, status: TaskStatus): Task {
  return {
    id: `tsk_${seq}`,
    seq,
    title,
    brief: "brief",
    attachments: [],
    effort: {},
    status,
    createdAt: seq,
    startedAt: null,
    finishedAt: null,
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
    error: null,
    logs: [],
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
  }
}

function chatState(tasks: Task[]): AppState {
  return {
    settings: {
      updateFeedType: "local",
      updateFeedDir: "",
      updateFeedUrl: "",
      serverUrl: null,
      projectPath: "D:\\work\\demo",
      maxParallel: 1,
      maxConcurrentJobs: 1,
      maxSubtasks: 1,
      harnessModel: null,
      subagentModel: null,
      harnessEffort: null,
      subagentEffort: null,
      harnessAgent: "",
      subagentAgent: "",
      verifierModel: null,
      verifierEffort: null,
      verifierAgent: "",
      autoApprove: false,
      autoRun: false,
      allowQuestions: false,
      verify: false,
      stopOnFailure: false,
      landingPolicy: "review",
      maxJobCost: 5,
      maxJobTokens: 2_000_000,
      maxJobMinutes: 60,
      maxDailyCost: 20,
      stallMinutes: 10,
      jobTemplates: [],
      telegramChatIDs: [],
      telegramNotify: true,
      hasPassword: false,
      hasTelegramToken: true,
    },
    tasks,
    project: null,
    projects: [
      {
        path: "D:\\work\\demo",
        taskCount: tasks.length,
        queued: 1,
        active: 2,
        done: 3,
        failed: 4,
        pendingPermissions: 1,
        pendingInquiries: 1,
        paused: false,
        scannedAt: null,
        lastActiveAt: 1,
        isActive: true,
        exists: true,
      },
    ],
    runner: { running: true, currentTaskID: null, paused: false },
    pendingPermissions: [
      { id: "prm_1", sessionID: "ses_1", taskID: "tsk_1", action: "edit", resources: [], message: null, at: 1 },
    ],
    pendingInquiries: [inquiry([field({ key: "answer", title: "Answer", type: "string" })])],
    connection: { ok: true, url: null, version: "1.0.0", source: "auto", error: null, checkedAt: null },
    telegram: { enabled: true, running: true, botUsername: "RelayBot", lastError: null, updatedAt: null },
    revision: 1,
  }
}

function chatBlock(body: string): string {
  return `${CHAT_ACTION_START}\n${body}\n${CHAT_ACTION_END}`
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

test("parses a valid job chat action and strips the block from the reply", () => {
  assert.equal(CHAT_ACTION_START, "<<<RELAY_ACTION_JSON>>>")
  assert.equal(CHAT_ACTION_END, "<<<END_RELAY_ACTION_JSON>>>")
  const raw = `On it — starting that now.\n${chatBlock(
    JSON.stringify({ type: "job", title: "Fix login", brief: "Fix the login redirect", startNow: true }),
  )}`
  assert.deepEqual(parseChatAction(raw), {
    action: { type: "job", title: "Fix login", brief: "Fix the login redirect", startNow: true },
    reply: "On it — starting that now.",
  })
  const queued = parseChatAction(
    chatBlock(JSON.stringify({ type: "job", title: "Fix login", brief: "Fix it" })),
  )
  assert.deepEqual(queued.action, {
    type: "job",
    title: "Fix login",
    brief: "Fix it",
    startNow: false,
  })
  const stringFlag = parseChatAction(
    chatBlock(
      JSON.stringify({ type: "job", title: "Fix login", brief: "Fix it", startNow: "true" }),
    ),
  )
  assert.deepEqual(stringFlag.action, {
    type: "job",
    title: "Fix login",
    brief: "Fix it",
    startNow: false,
  })
})

test("parses cancel, retry, delete, and followup chat actions", () => {
  for (const type of ["cancel", "retry", "delete"] as const) {
    const parsed = parseChatAction(
      `Working on it.\n${chatBlock(JSON.stringify({ type, seq: 7 }))}`,
    )
    assert.deepEqual(parsed.action, { type, seq: 7 })
    assert.equal(parsed.reply, "Working on it.")
  }
  const followup = parseChatAction(
    chatBlock(JSON.stringify({ type: "followup", seq: 3, text: "Also update the tests" })),
  )
  assert.deepEqual(followup.action, { type: "followup", seq: 3, text: "Also update the tests" })
  const aliased = parseChatAction(chatBlock(JSON.stringify({ action: "cancel", seq: 2 })))
  assert.deepEqual(aliased.action, { type: "cancel", seq: 2 })
})

test("rejects malformed, unknown, and oversize chat actions but still strips blocks", () => {
  const cases = [
    `Done.\n${chatBlock("{not json")}`,
    `Done.\n${chatBlock(JSON.stringify({ type: "explode", seq: 1 }))}`,
    `Done.\n${chatBlock(JSON.stringify({ type: "job", title: "x".repeat(121), brief: "brief" }))}`,
    `Done.\n${chatBlock(JSON.stringify({ type: "job", title: " ", brief: "brief" }))}`,
    `Done.\n${chatBlock(JSON.stringify({ type: "job", title: "Title", brief: "x".repeat(4001) }))}`,
    `Done.\n${chatBlock(JSON.stringify({ type: "job", title: "Title", brief: "" }))}`,
    `Done.\n${chatBlock(JSON.stringify({ type: "cancel", seq: 0 }))}`,
    `Done.\n${chatBlock(JSON.stringify({ type: "cancel", seq: -2 }))}`,
    `Done.\n${chatBlock(JSON.stringify({ type: "cancel", seq: 1.5 }))}`,
    `Done.\n${chatBlock(JSON.stringify({ type: "cancel", seq: "3" }))}`,
    `Done.\n${chatBlock(JSON.stringify({ type: "followup", seq: 1, text: "x".repeat(4001) }))}`,
    `Done.\n${chatBlock(JSON.stringify({ type: "followup", seq: 1, text: "  " }))}`,
    `Done.\n${chatBlock(JSON.stringify(["cancel"]))}`,
  ]
  for (const raw of cases) {
    const parsed = parseChatAction(raw)
    assert.equal(parsed.action, null)
    assert.equal(parsed.reply, "Done.")
  }
  const missingEnd = parseChatAction(`Sure thing\n${CHAT_ACTION_START}\n{"type":"cancel","seq":1}`)
  assert.deepEqual(missingEnd, { action: null, reply: "Sure thing" })
})

test("leaves plain chat replies untouched and parses only the first action block", () => {
  assert.deepEqual(parseChatAction("Just chatting, no action needed."), {
    action: null,
    reply: "Just chatting, no action needed.",
  })
  const raw = [
    "First block wins.",
    chatBlock(JSON.stringify({ type: "cancel", seq: 2 })),
    chatBlock(JSON.stringify({ type: "delete", seq: 3 })),
  ].join("\n")
  const parsed = parseChatAction(raw)
  assert.deepEqual(parsed.action, { type: "cancel", seq: 2 })
  assert.equal(parsed.reply, "First block wins.")
})

test("formats a plain-text chat snapshot with the 10 newest jobs and no HTML", () => {
  const tasks = Array.from({ length: 12 }, (_, index) =>
    chatTask(index + 1, `Job number ${index + 1}`, index + 1 === 12 ? "running" : "done"),
  )
  const snapshot = formatChatSnapshot(chatState(tasks))
  assert.match(snapshot, /Project: demo \(D:\\work\\demo\)/)
  assert.match(snapshot, /Runner: running/)
  assert.match(snapshot, /Pending: 1 approval\(s\) · 1 question\(s\)/)
  const lines = snapshot.split("\n")
  assert.ok(lines.some((line) => line.startsWith("#12 running Job number 12")))
  assert.ok(lines.some((line) => line.startsWith("#3 done Job number 3")))
  assert.ok(!lines.some((line) => line.startsWith("#2 ")))
  assert.ok(!lines.some((line) => line.startsWith("#1 ")))
  assert.ok(
    lines.findIndex((line) => line.startsWith("#12")) < lines.findIndex((line) => line.startsWith("#3")),
  )
  assert.doesNotMatch(snapshot, /<\/?[a-z][^>]*>/i)
  assert.doesNotMatch(snapshot, /&lt;|&gt;|&amp;/)
  assert.ok(snapshot.length <= 3000)

  const idle = chatState([])
  idle.runner.running = false
  const empty = formatChatSnapshot(idle)
  assert.match(empty, /Runner: idle/)
  assert.match(empty, /Recent jobs:\n\(none\)/)
})

test("help mentions plain-text chat and /chat reset", () => {
  assert.match(formatHelp(), /Plain text — chat/)
  assert.match(formatHelp(), /\/chat reset — start a fresh chat/)
})
