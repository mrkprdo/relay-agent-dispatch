# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

delegated: React + Vite front end, Node/Express local server, TypeScript, `@opencode/client` for the OpenCode V2 HTTP API. Single local process serves the built client and talks to the local OpenCode service.

## Users

Developers running OpenCode on a local repository. They have a backlog of issues, features, and chores and want a queue of unattended coding jobs that can run while they work on something else. They check in periodically from the UI or Telegram to watch progress, unblock permissions, and review what changed.

## Product Purpose

Relay is a dispatch queue for OpenCode agents. A job is added with a prompt (required) and an optional brief; leaving the brief empty runs the prompt alone. A harness inspects the repository once, turns each job into a dependency-aware set of subtasks, runs those subtasks as parallel OpenCode sessions in an isolated git worktree, pre-verifies the result with an appended test-covering subagent (when verification is on) and verifies it in a fresh session, commits the worktree, merges successful work into the checked-out base branch while setting uncommitted edits aside and restoring them, and then picks up the next job. Pushing is never automatic; the project git chip shows branch, upstream, ahead/behind, and changed files, and can fetch or push the checked-out branch on demand. Failed, cancelled, unverified, or conflicting jobs keep their branch for review. Jobs and projects can run concurrently.

## Positioning

Most agent UIs start a conversation. Relay runs a queue: repository recon is cached and reused, task decomposition is explicit and inspectable, subagent sessions are dispatched under a concurrency cap, and the next job starts without a human in the loop.

## Operating Context

Runs on the developer's machine beside an OpenCode service (auto-discovered through the local service registration, or pointed at a URL). Each job operates in a temporary git worktree and does not touch the selected checkout while it runs; successful verified work merges back at the handoff, with any uncommitted edits stashed and restored around the merge. Pushing the checked-out branch is a manual action from the project git chip. Harness, subagents, and verifier are separate OpenCode sessions so each can be inspected independently.

## Capabilities and Constraints

- Add, reorder, edit, remove, run, retry, and cancel jobs. New jobs can start immediately or join the queue; retries offer the same now-or-queue choice, plus a default-on option to continue the previous plan and sessions (finished subtasks stay done, unfinished ones resume in their original sessions) instead of starting from scratch. The job composer can override harness or subagent effort per job, inheriting the global level or forcing the model default. Queued jobs start only when nothing else is running and wait for every job to finish before the next one starts; Start now and Run now jobs fill the remaining slots up to the configured cap. Pausing a project's queue holds its new work until resumed. Jobs and projects run concurrently up to the configured cap.
- Per-project runners, queues, history, and cached project briefs. The last active project is restored on startup; a switcher lists recent projects and their job counts. Switching the view never stops a run, opening the same folder focuses the existing project, and removing an idle project clears its Relay history without touching the folder.
- Cached project brief produced by a read-only recon session; rescan on demand.
- Harness planning uses a read-only agent and returns strict JSON.
- Subtasks support dependencies, a maximum count, and a parallel session cap.
- Each job gets a temporary branch and worktree. Every job ends with a commit gate on its branch, including failed and cancelled runs. Successful verified work merges into the checked-out base branch; uncommitted edits there are stashed and restored around the merge. Relay never pushes automatically. A failed verification or a failed merge marks the job failed — done requires the branch to be merged into the base branch — and failed, cancelled, conflicting, or unverified work stays on the branch for review. Deleting a job removes its worktree and branch.
- Manual project git status and push: the active project's branch, upstream, ahead/behind counts, remote URL, and changed-file list, with explicit Refresh, Fetch, and Push actions. Push targets the checked-out branch's upstream, sends committed history only, and is blocked while jobs run, during a merge, with unresolved conflicts, on a detached HEAD, without an upstream, when behind, or when nothing is ahead.
- Auto-approve permissions by default; otherwise pending requests surface in the UI.
- Optional agent questions: subagents and the verifier can raise a form when a decision only the user can make blocks them. The job waits for an answer. Off by default.
- Optional fresh-session verification pass, preceded (when verification is on) by an engine-appended pre-verification subagent that depends on every implementation subtask, runs the relevant checks itself, adds or updates tests where applicable, and must return a structured pass reporting its test coverage before the final verifier runs; a failed or unstructured pre-verification fails the job and leaves the branch unmerged. The appended subtask is Relay-owned and sits outside the planner's max-subtasks cap, and follow-ups re-run it before re-verifying.
- Follow-ups reopen a finished subagent session with a steering message, keep its full transcript and edits, update the subtask report, re-run pre-verification, and re-verify when enabled. A failed pre-verification, re-verification, or failed re-merge marks the job failed and leaves the branch unmerged.
- Fork job (finished done or failed jobs only; not quick shots or cancellations): creates a brand-new job with fresh OpenCode sessions and a fresh worktree from the current HEAD, leaving the source job untouched. Its brief carries the source brief, outcome and error, verification summary and issues, plan goal/context with each subtask's status, files, result, and error, follow-up text and results, and branch guidance (already merged, or a `git diff <base>...<branch>` hint when the old branch was left unmerged). Top-level attachments are copied with new ids by default, and effort is inherited.
- Quick shot (new-job and follow-up checkbox): a single direct prompt and response. New quick-shot jobs skip the scan, plan, subtasks, verification, and worktree, run read-only in the project folder, and do not require a git repository; quick follow-ups skip verification/commit/merge and leave the job unchanged. A quick-shot job can also be followed up as a full job: with **Quick shot** unchecked, Relay creates a worktree from the current HEAD on confirmation and continues in a fresh edit-capable session with the quick-shot Q&A as context, then verifies, commits, and merges like a full follow-up.
- Optional Telegram remote control over long polling: job notifications, inline permission approvals, agent-question answering, job creation with now-or-queue start, queue start/pause, project switching, retry with now-or-queue choice, cancel, delete, follow-up, and rescan. Only allowlisted chat IDs can command it; no webhook or public URL is required.
- Settings cover service URL/credentials, active project, models, model-variant effort for the harness and subagents, agents, concurrency, auto-run, auto-approve, agent questions, verification, stop-on-failure, and Telegram. Appearance (light/dark/system and source color) is stored locally in the browser.
- State persists locally in `data/state.json`; secrets stay on the machine.
- Single-user, multi-project, local-only server. No multi-tenant auth, remote deployment, or cloud sync. Telegram is an optional outbound control surface limited to allowlisted chats.
- "Max subagents" is implemented as explicit controls: maximum subtasks per job, maximum parallel sessions inside a job, and maximum concurrent jobs per project.

## Evidence on Hand

No real usage data, customers, or benchmarks. Do not fabricate them.

## Product Principles

1. The queue is the interface: current state, next action, and blockers must be legible at a glance.
2. Every autonomous step is inspectable after the fact; sessions and transcripts are one click away.
3. Context is prepared once and reused, not re-derived for every job.
4. The system runs unattended but never hides a permission or a failure.
5. Prefer local, boring infrastructure: one process, one JSON state file, the official client.

## Accessibility & Inclusion

No product-specific standard established. Meet WCAG AA contrast, keyboard reachability, visible focus, and reduced-motion support.
