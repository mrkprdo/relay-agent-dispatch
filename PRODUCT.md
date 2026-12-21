# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

React + Vite front end, Node/Express local server, TypeScript, `@opencode/client` for the OpenCode V2 HTTP API, Electron shell for the Windows desktop app. One local process serves the built client and talks to the local OpenCode service.

## Users

Developers running OpenCode on a local repository. They have a backlog of issues, features, and chores and want a queue of unattended coding jobs that can run while they work on something else. They check in periodically from the UI, desktop notifications, or Telegram to watch progress, unblock permissions, answer questions, and review what changed.

## Product Purpose

Relay is a dispatch queue for OpenCode agents. A job is added with a prompt and a mode: **Auto** (one direct implementation session, then verification and the landing policy), **Planned** (cached read-only recon, a planner, dependency-aware subtasks, pre-verification, and a fresh verifier), or **Ask** (direct conversation in the job worktree, not merged). Each editing job runs in an isolated git worktree. Verified work follows the project landing policy: **Review before merge** (the default for new installs, waiting for Approve merge or Reject branch) or **Auto-merge verified jobs**. Merged jobs can be reverted when the checkout is clean. Relay never pushes automatically; users can push the checked-out branch, open a GitHub draft pull request, refresh CI checks, and route failing checks or new review comments back into a job session. Failed, cancelled, rejected, or conflicting jobs keep their branch for review.

## Positioning

Most agent UIs start a conversation. Relay runs a queue and a trust loop: isolated worktrees, explicit verification, spend and time limits, review before landing, revert, draft PR handoff, and outcome analytics. Frontier models do not remove the need for that trust layer; Relay keeps planning optional and makes safe handoff the product.

## Operating Context

Runs on the developer's machine beside an OpenCode service (auto-discovered through local service registration or pointed at a URL). Each editing job operates in a temporary git worktree and does not touch the selected checkout while it runs. A non-git folder is initialized only after explicit user confirmation with a file preview. Successful verified work merges at approval or immediately under the auto-merge policy, with uncommitted edits stashed and restored around the merge. Pushing the checked-out branch is manual. Harness, subagents, and verifier are separate OpenCode sessions so each can be inspected independently.

## Capabilities and Constraints

- Add, edit, remove, reorder, run, retry, cancel, and bulk-add jobs. Modes are Auto, Planned, and Ask. Retries offer now-or-queue plus continuing previous sessions. Save job templates and drive Relay from the built-in CLI.
- Queues show All, Needs you (permissions, questions, ready for review, failed), Active, and History filters, with search across title, prompt, sequence, status, mode, branch, errors, and summaries. Projects run concurrently up to the configured cap; pausing a queue holds new work.
- Per-project runners, queues, history, cached project briefs, optional explicit Relay instructions, and budgets: max job cost, max job tokens, max job minutes, max daily project cost, and stall timeout. A watchdog stops breached or stalled runs with a logged reason.
- Each job gets a temporary `relay/<task id>` branch and worktree. Every job passes a commit gate. Verified work either waits in `review` status or merges according to the landing policy. Failed, rejected, or conflicting work keeps its branch for review or discards it on explicit reject. A merged job can be reverted from stored merge metadata when the checkout is clean.
- GitHub handoff through the `gh` CLI: push a job branch, open or refresh a draft PR with summary, verification, tests, tokens, and cost, read check status, and send failing checks or new review comments into the job session as a follow-up.
- Native desktop notifications and tray state for permission requests, agent questions, jobs ready for review, merged jobs, and failures. Optional Telegram bot over long polling with allowlisted chats, plain-text read-only chat, and slash commands.
- Optional fresh-session verification: Auto mode runs one implementation session plus the verifier; Planned mode adds recon, planner, subtasks, and pre-verification before the verifier.
- Follow-ups reopen a finished subagent session, keep transcript and edits, re-run verification and landing, or remain Ask-only without merge. Fork job copies brief, outcome, plan, verification issues, follow-ups, attachments, and effort into a fresh job. Ask jobs can be promoted through a full follow-up.
- In-job diff viewer with split/unified views, transcript viewer/download per session and per job, event log, token/cost breakdown, and outcome analytics (merge rate, cost per merged job, verification pass rate, human touches, test files touched, time to land, time-range filter).
- Settings cover service connection, landing policy, models/agents/effort, concurrency, budgets, auto-run, auto-approve, questions, verification, stop-on-failure, optional Relay instructions, Telegram, updates, and appearance.
- Local API security: loopback Host allowlist, Origin and Sec-Fetch-Site validation, per-launch API token (`data/relay-token`), HttpOnly SameSite=Strict session cookie injected by the served client, and baseline security headers/CSP.
- State persists locally in `data/state.json`; secrets stay on the machine. Single-user, multi-project, local-only server; no multi-tenant auth, remote deployment, or cloud sync.

## Evidence on Hand

No real usage data, customers, or benchmarks. Do not fabricate them.

## Product Principles

1. The queue is the interface: current state, next action, and blockers must be legible at a glance.
2. Trust before autonomy: isolation, explicit review or policy, budgets, revert, and proof of work.
3. Every autonomous step is inspectable after the fact; sessions and transcripts are one click away.
4. Planning is adaptive: simple work gets one direct session; complex work can opt into a plan.
5. Local, boring infrastructure: one process, one JSON state file, the official client, explicit external actions.

## Accessibility & Inclusion

Meet WCAG AA contrast, keyboard reachability (including arrow keys for job cards), visible focus, live-region errors, reduced-motion support, and generous touch targets on narrow layouts.
