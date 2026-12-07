import assert from "node:assert/strict"
import test from "node:test"
import {
  collectTaskSessions,
  formatTaskTranscript,
  formatTranscript,
  sessionTranscriptFilename,
  taskTranscriptFilename,
  type TaskTranscriptSection,
} from "./transcript"
import type {
  FollowUp,
  Subtask,
  Task,
  TranscriptMessage,
  Verification,
} from "./types"

const zeroTokens = {
  input: 0,
  output: 0,
  reasoning: 0,
  cacheRead: 0,
  cacheWrite: 0,
}

function makeSubtask(partial: Partial<Subtask> & Pick<Subtask, "id">): Subtask {
  return {
    title: "Untitled subtask",
    instructions: "",
    acceptance: "",
    files: [],
    dependsOn: [],
    status: "done",
    sessionID: null,
    result: null,
    error: null,
    cost: 0,
    tokens: zeroTokens,
    startedAt: null,
    finishedAt: null,
    ...partial,
  }
}

function makeFollowUp(partial: Partial<FollowUp>): FollowUp {
  return {
    id: "fu1",
    at: 1000,
    sessionID: "ses_follow",
    source: "Web UI",
    text: "Please continue.",
    status: "done",
    result: null,
    error: null,
    cost: 0,
    tokens: zeroTokens,
    startedAt: 1000,
    finishedAt: 2000,
    ...partial,
  }
}

function makeVerification(partial: Partial<Verification> = {}): Verification {
  return {
    status: "skipped",
    sessionID: null,
    summary: null,
    error: null,
    cost: 0,
    tokens: zeroTokens,
    startedAt: null,
    finishedAt: null,
    ...partial,
  }
}

function makeTask(partial: Partial<Task> = {}): Task {
  return {
    id: "task_7id",
    seq: 7,
    title: "Downloadable session transcript",
    brief: "I want to review at times so a downloadable session transcript text is needed in the job.",
    attachments: [],
    effort: {},
    status: "done",
    createdAt: Date.parse("2026-01-01T10:00:00.000Z"),
    startedAt: Date.parse("2026-01-01T10:01:00.000Z"),
    finishedAt: Date.parse("2026-01-01T10:05:00.000Z"),
    harnessSessionID: "ses_harness",
    worktree: null,
    plan: null,
    subtasks: [],
    followUps: [],
    verification: makeVerification(),
    summary: null,
    error: null,
    logs: [],
    cost: 0,
    tokens: zeroTokens,
    ...partial,
  }
}

function makeMessage(partial: Partial<TranscriptMessage> = {}): TranscriptMessage {
  return {
    id: "m1",
    role: "user",
    at: Date.parse("2026-01-01T10:02:00.000Z"),
    text: "",
    reasoning: "",
    tools: [],
    ...partial,
  }
}

function occurrences(text: string, needle: string): number {
  return text.split(needle).length - 1
}

function orderedFixtureTask(): Task {
  return makeTask({
    subtasks: [
      makeSubtask({ id: "s1", title: "Build shared formatter", sessionID: "ses_sub1" }),
      makeSubtask({ id: "s2", title: "Wire UI", sessionID: "ses_sub2" }),
    ],
    verification: makeVerification({ status: "passed", sessionID: "ses_verifier" }),
    followUps: [
      makeFollowUp({ id: "fu1", sessionID: "ses_sub1", source: "Web UI" }),
      makeFollowUp({ id: "fu2", sessionID: "ses_follow", source: "Telegram" }),
    ],
    logs: [
      { id: "l1", at: 1, level: "info", message: "Started.", sessionID: "ses_sub1" },
      { id: "l2", at: 2, level: "info", message: "Log only.", sessionID: "ses_logonly" },
      { id: "l3", at: 3, level: "info", message: "Log only again.", sessionID: "ses_logonly" },
      { id: "l4", at: 4, level: "info", message: "No session." },
    ],
  })
}

test("collectTaskSessions orders sessions and dedupes follow-up and log aliases", () => {
  assert.deepEqual(collectTaskSessions(orderedFixtureTask()), [
    { sessionID: "ses_harness", labels: ["Harness"] },
    {
      sessionID: "ses_sub1",
      labels: [
        "Subagent s1 · Build shared formatter",
        "Follow-up · Web UI",
        "Event log",
      ],
    },
    { sessionID: "ses_sub2", labels: ["Subagent s2 · Wire UI"] },
    { sessionID: "ses_verifier", labels: ["Verifier"] },
    { sessionID: "ses_follow", labels: ["Follow-up · Telegram"] },
    { sessionID: "ses_logonly", labels: ["Event log"] },
  ])
})

test("collectTaskSessions skips null and empty sessionIDs", () => {
  const task = makeTask({
    harnessSessionID: null,
    subtasks: [
      makeSubtask({ id: "s1", sessionID: null }),
      makeSubtask({ id: "s2", sessionID: "" }),
      makeSubtask({ id: "s3", title: "Kept", sessionID: "ses_keep" }),
      makeSubtask({ id: "s4", sessionID: "   " }),
    ],
    verification: makeVerification({ sessionID: null }),
    followUps: [makeFollowUp({ sessionID: "" })],
    logs: [
      { id: "l1", at: 1, level: "info", message: "Blank.", sessionID: "" },
      { id: "l2", at: 2, level: "info", message: "Kept log.", sessionID: "ses_log" },
    ],
  })
  assert.deepEqual(collectTaskSessions(task), [
    { sessionID: "ses_keep", labels: ["Subagent s3 · Kept"] },
    { sessionID: "ses_log", labels: ["Event log"] },
  ])
})

test("collectTaskSessions includes the single quick-shot subtask session", () => {
  const task = makeTask({
    quickShot: true,
    harnessSessionID: null,
    subtasks: [
      makeSubtask({ id: "s1", title: "Answer once", sessionID: "ses_quick" }),
    ],
  })
  assert.deepEqual(collectTaskSessions(task), [
    { sessionID: "ses_quick", labels: ["Subagent s1 · Answer once"] },
  ])
})

test("formatTaskTranscript renders header, index, verbatim text, reasoning, and tools", () => {
  const task = orderedFixtureTask()
  task.brief =
    "I want to review at times so a downloadable session transcript text is needed in the job.\nSecond line of brief stays verbatim."
  task.summary = "Transcript download shipped."
  const collected = collectTaskSessions(task)
  const planText = `Here is the plan.\n\n<<<PLAN_JSON>>>\n${JSON.stringify({
    task: "Build the formatter",
    subtasks: [{ id: "s1", title: "Build shared formatter" }],
  })}\n<<<END_PLAN_JSON>>>\n\nProceed.`
  const promptAt = Date.parse("2026-01-01T10:02:00.000Z")
  const agentAt = Date.parse("2026-01-01T10:03:00.000Z")
  const systemAt = Date.parse("2026-01-01T10:04:00.000Z")
  const transcripts: Record<string, TaskTranscriptSection["transcript"]> = {
    ses_harness: {
      sessionID: "ses_harness",
      messages: [
        makeMessage({ id: "m1", role: "user", at: promptAt, text: planText }),
        makeMessage({
          id: "m2",
          role: "assistant",
          at: agentAt,
          text: "Working on it.",
          reasoning: "Thought privately about the plan block.",
          tools: [
            {
              id: "t1",
              name: "read",
              status: "completed",
              input: "{\"path\":\"shared/transcript.ts\"}",
              error: null,
            },
            {
              id: "t2",
              name: "shell",
              status: "failed",
              input: "npm test",
              error: "exit code 1\nterminal output kept verbatim",
            },
            { id: "t3", name: "list", status: "pending", input: null, error: null },
          ],
        }),
      ],
    },
    ses_sub1: {
      sessionID: "ses_sub1",
      messages: [makeMessage({ id: "m3", role: "assistant", text: "Implemented formatter." })],
    },
    ses_sub2: {
      sessionID: "ses_sub2",
      messages: [makeMessage({ id: "m4", role: "assistant", text: "Wired the UI." })],
    },
    ses_verifier: {
      sessionID: "ses_verifier",
      messages: [
        makeMessage({ id: "m5", role: "system", at: systemAt, text: "Verification passed." }),
      ],
    },
    ses_follow: {
      sessionID: "ses_follow",
      messages: [makeMessage({ id: "m6", role: "assistant", text: "Follow-up done." })],
    },
    ses_logonly: {
      sessionID: "ses_logonly",
      messages: [makeMessage({ id: "m7", role: "assistant", text: "Log only session message." })],
    },
  }
  const sections: TaskTranscriptSection[] = collected.map((entry) => ({
    sessionID: entry.sessionID,
    labels: entry.labels,
    transcript: transcripts[entry.sessionID] ?? null,
    error: null,
  }))
  const exportedAt = new Date("2026-01-02T03:04:05.000Z")
  const output = formatTaskTranscript(task, sections, exportedAt)

  assert.ok(output.includes("Job #7"))
  assert.ok(output.includes("Title: Downloadable session transcript"))
  assert.ok(output.includes("Task ID: task_7id"))
  assert.ok(output.includes("Status: done"))
  assert.ok(output.includes(`Created: ${new Date(task.createdAt).toISOString()}`))
  assert.ok(output.includes(`Started: ${new Date(task.startedAt!).toISOString()}`))
  assert.ok(output.includes(`Finished: ${new Date(task.finishedAt!).toISOString()}`))
  assert.ok(output.includes(`Exported: ${exportedAt.toISOString()}`))
  assert.ok(output.includes(`Brief:\n${task.brief}`))
  assert.ok(output.includes("Summary:\nTranscript download shipped."))
  assert.ok(output.includes("- Harness — ses_harness (2 messages)"))
  assert.ok(
    output.includes(
      "- Subagent s1 · Build shared formatter; Follow-up · Web UI; Event log — ses_sub1 (1 message)",
    ),
  )
  assert.ok(output.includes("- Subagent s2 · Wire UI — ses_sub2 (1 message)"))
  assert.ok(output.includes("- Verifier — ses_verifier (1 message)"))
  assert.ok(output.includes("- Follow-up · Telegram — ses_follow (1 message)"))
  assert.ok(output.includes("- Event log — ses_logonly (1 message)"))

  const headings = [
    "=== Harness — ses_harness ===",
    "=== Subagent s1 · Build shared formatter; Follow-up · Web UI; Event log — ses_sub1 ===",
    "=== Subagent s2 · Wire UI — ses_sub2 ===",
    "=== Verifier — ses_verifier ===",
    "=== Follow-up · Telegram — ses_follow ===",
    "=== Event log — ses_logonly ===",
  ]
  let cursor = -1
  for (const heading of headings) {
    const at = output.indexOf(heading)
    assert.ok(at > cursor, `heading out of order: ${heading}`)
    assert.equal(occurrences(output, heading), 1, `heading duplicated: ${heading}`)
    cursor = at
  }
  assert.equal(occurrences(output, "ses_sub1"), 2)

  assert.ok(output.includes(planText))
  assert.ok(output.includes(`[${new Date(promptAt).toISOString()}] Prompt`))
  assert.ok(output.includes(`[${new Date(agentAt).toISOString()}] Agent`))
  assert.ok(output.includes(`[${new Date(systemAt).toISOString()}] System`))
  assert.ok(output.includes("Reasoning:\nThought privately about the plan block."))
  assert.equal(occurrences(output, "Reasoning:"), 1)
  assert.ok(output.includes("Tool read (completed)"))
  assert.ok(output.includes("Input: {\"path\":\"shared/transcript.ts\"}"))
  assert.ok(output.includes("Tool shell (failed)"))
  assert.ok(output.includes("Input: npm test"))
  assert.ok(output.includes("Error: exit code 1\nterminal output kept verbatim"))
  assert.ok(output.includes("Tool list (pending)"))
  assert.ok(output.endsWith("\n"))
})

test("formatTaskTranscript renders task error and placeholders for missing timestamps", () => {
  const task = makeTask({ startedAt: null, finishedAt: null, error: "Engine exploded on line 9." })
  const output = formatTaskTranscript(task, [], "2026-01-02T03:04:05.000Z")
  assert.ok(output.includes("Started: -"))
  assert.ok(output.includes("Finished: -"))
  assert.ok(output.includes("Exported: 2026-01-02T03:04:05.000Z"))
  assert.ok(output.includes("Error:\nEngine exploded on line 9."))
  assert.ok(!output.includes("Summary:"))
  assert.ok(output.includes("Sessions:\n- none"))
})

test("formatTaskTranscript renders error, truncated, and empty sections", () => {
  const task = makeTask({
    subtasks: [makeSubtask({ id: "s1", title: "Risky step", sessionID: "ses_b" })],
    verification: makeVerification({ status: "passed", sessionID: "ses_c" }),
    logs: [{ id: "l1", at: 1, level: "warn", message: "Loose session.", sessionID: "ses_d" }],
  })
  const sections: TaskTranscriptSection[] = [
    {
      sessionID: "ses_harness",
      labels: ["Harness"],
      transcript: null,
      error: "Failed to load transcript: offline",
    },
    {
      sessionID: "ses_b",
      labels: ["Subagent s1 · Risky step"],
      transcript: {
        sessionID: "ses_b",
        messages: [makeMessage({ id: "m1", role: "assistant", text: "Partial work." })],
      },
      error: null,
      truncated: true,
    },
    {
      sessionID: "ses_c",
      labels: ["Verifier"],
      transcript: { sessionID: "ses_c", messages: [] },
      error: null,
    },
    {
      sessionID: "ses_d",
      labels: ["Event log"],
      transcript: null,
      error: null,
    },
  ]
  const output = formatTaskTranscript(task, sections, new Date("2026-01-02T03:04:05.000Z"))

  const errorHeadingAt = output.indexOf("=== Harness — ses_harness ===")
  const errorTextAt = output.indexOf("Failed to load transcript: offline")
  const nextHeadingAt = output.indexOf("=== Subagent s1 · Risky step — ses_b ===")
  assert.ok(errorHeadingAt !== -1 && errorTextAt > errorHeadingAt && errorTextAt < nextHeadingAt)
  assert.ok(output.includes("Partial work."))
  assert.ok(output.includes("Note: transcript capped at 200 messages by the server."))
  assert.equal(occurrences(output, "Note: transcript capped at 200 messages by the server."), 1)
  assert.ok(
    output.indexOf("Note: transcript capped at 200 messages by the server.") >
      output.indexOf("Partial work."),
  )
  assert.equal(occurrences(output, "No messages."), 2)
})

test("formatTranscript uses the title or sessionID as its heading", () => {
  const at = Date.parse("2026-01-01T10:02:00.000Z")
  const transcript = {
    sessionID: "ses_single",
    messages: [
      makeMessage({
        id: "m1",
        role: "user",
        at,
        text: "Please review.",
        reasoning: "Private thought.",
        tools: [
          { id: "t1", name: "read", status: "completed", input: "{\"path\":\"README.md\"}", error: null },
        ],
      }),
    ],
  }

  const titled = formatTranscript(transcript, "Harness · My job")
  assert.ok(titled.startsWith("=== Harness · My job ===\n\nSession: ses_single\n\n"))
  assert.ok(titled.includes(`[${new Date(at).toISOString()}] Prompt`))
  assert.ok(titled.includes("Please review."))
  assert.ok(titled.includes("Reasoning:\nPrivate thought."))
  assert.ok(titled.includes("Tool read (completed)"))
  assert.ok(titled.includes("Input: {\"path\":\"README.md\"}"))

  const untitled = formatTranscript(transcript)
  assert.ok(untitled.startsWith("=== ses_single ==="))

  const empty = formatTranscript({ sessionID: "ses_empty", messages: [] }, "Empty session")
  assert.ok(empty.includes("=== Empty session ==="))
  assert.ok(empty.includes("No messages."))
})

test("taskTranscriptFilename slugifies spaces, punctuation, unicode, and slashes", () => {
  assert.equal(
    taskTranscriptFilename({ seq: 7, title: "  Build a   downloadable transcript!  ", id: "abc" }),
    "relay-job-7-build-a-downloadable-transcript.txt",
  )
  assert.equal(
    taskTranscriptFilename({ seq: 3, title: "Café déjà vu — launch 🚀", id: "x" }),
    "relay-job-3-cafe-deja-vu-launch.txt",
  )
  const slashed = taskTranscriptFilename({
    seq: 1,
    title: "a/b\\c:d*e?f\"g<h>i|j\nk\tl\rm",
    id: "x",
  })
  assert.equal(slashed, "relay-job-1-a-b-c-d-e-f-g-h-i-j-k-l-m.txt")
  assert.ok(!/[\\/]/.test(slashed))
  assert.match(slashed, /^relay-job-1-[a-z0-9-]+\.txt$/)
})

test("taskTranscriptFilename caps overlong titles and falls back when the slug is empty", () => {
  assert.equal(
    taskTranscriptFilename({ seq: 5, title: "a".repeat(100), id: "x" }),
    `relay-job-5-${"a".repeat(60)}.txt`,
  )
  assert.equal(
    taskTranscriptFilename({ seq: 5, title: "word ".repeat(30), id: "x" }),
    `relay-job-5-${"word-".repeat(11)}word.txt`,
  )
  assert.equal(
    taskTranscriptFilename({ seq: 9, title: "!!! 🚀", id: "task_abc123" }),
    "relay-job-9-task-abc123.txt",
  )
  assert.equal(
    taskTranscriptFilename({ seq: 4, title: "!!!", id: "___" }),
    "relay-job-4-4.txt",
  )
})

test("sessionTranscriptFilename slugifies titles and falls back to the sessionID", () => {
  assert.equal(
    sessionTranscriptFilename("ses_ABC-123", "My Session Title!"),
    "my-session-title.txt",
  )
  assert.equal(sessionTranscriptFilename("ses_ABC-123"), "ses-abc-123.txt")
  assert.equal(sessionTranscriptFilename("ses_ABC-123", "!!!"), "ses-abc-123.txt")
  assert.equal(sessionTranscriptFilename("___", "!!!"), "session.txt")
  assert.equal(sessionTranscriptFilename("ses_x", "a/b\\c:d"), "a-b-c-d.txt")
  assert.equal(
    sessionTranscriptFilename("ses_x", "a".repeat(100)),
    `${"a".repeat(60)}.txt`,
  )
})
