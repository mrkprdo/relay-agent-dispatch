import assert from "node:assert/strict"
import test from "node:test"
import type { Task } from "../shared/types"
import {
  buildPullRequestDraft,
  failedChecks,
  fetchPullRequestChecks,
  fetchPullRequestFeedback,
  githubStatus,
  mergePullRequestState,
  openDraftPullRequest,
  pullRequestFeedbackPrompt,
  type CommandRunner,
} from "./github"

function task(overrides: Partial<Task> = {}): Task {
  return {
    id: "tsk_1",
    seq: 4,
    title: "Fix login redirect",
    brief: "Users bounce between login and dashboard.",
    attachments: [],
    effort: {},
    mode: "auto",
    status: "review",
    createdAt: 1,
    startedAt: 2,
    finishedAt: 3,
    harnessSessionID: null,
    worktree: {
      repoRoot: "C:\\repo",
      path: "C:\\wt",
      workspace: "C:\\wt",
      branch: "relay/tsk_1",
      baseBranch: "main",
      status: "ready",
      error: null,
      warning: null,
    },
    plan: null,
    subtasks: [
      {
        id: "s1",
        title: "Write tests",
        instructions: "",
        acceptance: "",
        files: ["src/auth.test.ts", "src/auth.ts"],
        dependsOn: [],
        status: "done",
        sessionID: "ses_1",
        result: null,
        error: null,
        cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
        startedAt: null,
        finishedAt: null,
      },
    ],
    followUps: [],
    verification: {
      status: "passed",
      sessionID: null,
      summary: "Typecheck and tests pass.",
      error: null,
      cost: 0,
      tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
      startedAt: null,
      finishedAt: null,
    },
    summary: "Redirect loop fixed.",
    error: null,
    logs: [],
    cost: 1.25,
    tokens: { input: 1200, output: 300, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
    ...overrides,
  }
}

function runner(
  responses: Array<{ stdout?: string; stderr?: string; code?: number } | Error>,
): { run: CommandRunner; calls: Array<{ command: string; args: string[]; cwd: string }> } {
  const calls: Array<{ command: string; args: string[]; cwd: string }> = []
  const run: CommandRunner = async (command, args, cwd) => {
    calls.push({ command, args, cwd })
    const next = responses.shift()
    if (next instanceof Error) throw next
    return { stdout: next?.stdout ?? "", stderr: next?.stderr ?? "", code: next?.code ?? 0 }
  }
  return { run, calls }
}

test("buildPullRequestDraft includes summary, verification, tests, and run details", () => {
  const draft = buildPullRequestDraft(task())
  assert.equal(draft.title, "Relay #4: Fix login redirect")
  assert.match(draft.body, /Redirect loop fixed\./)
  assert.match(draft.body, /Typecheck and tests pass\./)
  assert.match(draft.body, /src\/auth\.test\.ts/)
  assert.doesNotMatch(draft.body, /src\/auth\.ts`/)
  assert.match(draft.body, /Cost: \$1\.25/)
  assert.match(draft.body, /Mode: auto/)
})

test("githubStatus reports missing CLI, signed-out CLI, and signed-in login", async () => {
  const missing = await githubStatus("C:\\repo", runner([{ code: 1 }]).run)
  assert.equal(missing.available, false)
  assert.match(missing.error ?? "", /not installed/)

  const signedOut = await githubStatus(
    "C:\\repo",
    runner([{ stdout: "gh 2.0" }, { code: 1 }, { code: 1, stderr: "not logged in" }]).run,
  )
  assert.equal(signedOut.available, true)
  assert.equal(signedOut.authenticated, false)
  assert.match(signedOut.error ?? "", /not signed in/)

  const ok = await githubStatus(
    "C:\\repo",
    runner([
      { stdout: "gh 2.0" },
      { stdout: JSON.stringify({ hosts: { "github.com": [{ login: "octo", state: "success" }] } }) },
    ]).run,
  )
  assert.deepEqual(ok, { available: true, authenticated: true, login: "octo", error: null })
})

test("openDraftPullRequest pushes the branch and returns an existing or new PR", async () => {
  const existing = runner([
    { stdout: "" },
    { stdout: JSON.stringify([{ number: 12, url: "https://github.com/o/r/pull/12", state: "OPEN" }]) },
  ])
  const reused = await openDraftPullRequest(
    { repoRoot: "C:\\repo", branch: "relay/tsk_1", baseBranch: "main", title: "T", body: "B" },
    existing.run,
  )
  assert.equal(reused.number, 12)
  assert.equal(existing.calls[0]?.command, "git")
  assert.deepEqual(existing.calls[0]?.args, ["push", "-u", "origin", "relay/tsk_1"])
  assert.equal(existing.calls.some((call) => call.args.includes("create")), false)

  const created = runner([
    { stdout: "" },
    { stdout: "[]" },
    { stdout: "https://github.com/o/r/pull/13\n" },
    { stdout: JSON.stringify([{ number: 13, url: "https://github.com/o/r/pull/13", state: "OPEN" }]) },
  ])
  const pr = await openDraftPullRequest(
    { repoRoot: "C:\\repo", branch: "relay/tsk_1", baseBranch: "main", title: "T", body: "B" },
    created.run,
  )
  assert.equal(pr.number, 13)
  assert.ok(created.calls[2]?.args.includes("--draft"))

  const rejected = runner([{ code: 1, stderr: "no remote" }])
  await assert.rejects(
    openDraftPullRequest(
      { repoRoot: "C:\\repo", branch: "relay/tsk_1", baseBranch: "main", title: "T", body: "B" },
      rejected.run,
    ),
    /Could not push relay\/tsk_1 to origin: no remote/,
  )
})

test("pull request checks parse failed checks and feedback builds a follow-up prompt", async () => {
  const checksRun = runner([
    {
      code: 1,
      stdout: JSON.stringify([
        { name: "test", state: "FAILURE", link: "https://example.test/run" },
        { name: "lint", state: "SUCCESS", link: null },
      ]),
    },
  ])
  const checks = await fetchPullRequestChecks("C:\\repo", 12, checksRun.run)
  assert.deepEqual(checks, [
    { name: "test", state: "FAILURE", link: "https://example.test/run" },
    { name: "lint", state: "SUCCESS", link: null },
  ])
  assert.deepEqual(failedChecks(checks).map((check) => check.name), ["test"])

  const feedbackRun = runner([
    {
      stdout: JSON.stringify({
        reviews: [{ author: { login: "rev" }, state: "CHANGES_REQUESTED", body: "Add a guard." }],
        comments: [{ author: { login: "rev" }, body: "Keep the old redirect." }],
      }),
    },
  ])
  const feedback = await fetchPullRequestFeedback("C:\\repo", 12, feedbackRun.run)
  assert.equal(feedback.items.length, 2)
  assert.match(feedback.key, /^[0-9a-f]{40}$/)
  const prompt = pullRequestFeedbackPrompt(feedback.items, failedChecks(checks))
  assert.match(prompt, /Failing checks:/)
  assert.match(prompt, /- test \(FAILURE\): https:\/\/example\.test\/run/)
  assert.match(prompt, /Add a guard\./)
  assert.match(prompt, /Keep the old redirect\./)
  assert.match(prompt, /Address this feedback in the current branch/)
})

test("mergePullRequestState keeps the prior feedback key unless a new one is supplied", () => {
  const previous = {
    number: 12,
    url: "https://example.test/pr/12",
    state: "OPEN",
    checks: [],
    lastSyncedAt: 1,
    lastFeedbackKey: "old",
  }
  const next = mergePullRequestState(previous, {
    number: 12,
    url: previous.url,
    state: "OPEN",
    checks: [{ name: "lint", state: "SUCCESS", link: null }],
  })
  assert.equal(next.lastFeedbackKey, "old")
  assert.ok((next.lastSyncedAt ?? 0) > 1)
  assert.equal(
    mergePullRequestState(previous, {
      number: 12,
      url: previous.url,
      state: "OPEN",
      checks: [],
      feedbackKey: "new",
    }).lastFeedbackKey,
    "new",
  )
})
