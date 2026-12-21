# Relay

A local dispatch queue for OpenCode agents. Add coding jobs, let Relay run them in isolated git worktrees, verify the result, and either wait for your approval or merge verified work into your checked-out branch. Failed, unverified, or rejected work stays on its branch for review. Relay never pushes automatically.

## Quickstart

```sh
npm install
npm run build
npm start          # open http://127.0.0.1:4310
```

1. Start OpenCode V2 and choose a project folder.
2. Pick a landing policy in Settings. New installs default to **Review before merge**.
3. Add a job with mode **Auto** (one implementation session plus verification), **Planned** (recon, planner, subtasks, pre-verification, verifier), or **Ask** (direct conversation, not merged).
4. Approve merge, reject, open a draft pull request, or revert from the job workspace.

## Features

- **Unattended queue** — Jobs run in order, one queued job at a time, or immediately with **Start now** / **Run now**. Different projects run in parallel, each in its own worktree. Filter by **All**, **Needs you**, **Active**, or **History**; search matches title, prompt, status, mode, branch, errors, and summaries. Pause the queue anytime.
- **Three job modes** — **Auto** runs one direct implementation session, then verifies and follows the landing policy. **Planned** adds a read-only recon brief, a planner, parallel subtasks, pre-verification, and a fresh verifier. **Ask** is a direct conversation in the job worktree: edits stay on the job branch and are not merged unless you follow up as a full job.
- **Safe handoff and review gate** — Every job gets a `relay/<task id>` branch and worktree. Verified jobs commit on the branch. Under **Review before merge**, the job waits for **Approve merge** or **Reject branch**. Under **Auto-merge verified jobs**, verified work merges into the base branch with uncommitted edits set aside and restored. When the base branch advanced, Relay merges it into the job branch first; if that conflicts, Relay asks the job session to resolve the conflict and re-verifies before landing, and leaves the job in review if resolution fails. Merged jobs can be reverted when the checkout is clean. Nothing is pushed automatically; the git chip offers manual **Fetch** and **Push**.
- **Budgets and watchdog** — Limits for job cost, tokens, wall time, daily project cost, and stalled runs stop work with a logged reason instead of running overnight without a cap.
- **GitHub draft PR handoff** — With GitHub CLI signed in, push a job branch and open a draft PR with summary, verification, test files, tokens, and cost. Refresh CI checks, and send failing checks or new review comments back into the job session.
- **Notifications and tray** — Native desktop notifications and tray status call out permission requests, agent questions, jobs ready for review, merged jobs, and failures.
- **Everything inspectable** — Pipeline stages, brief, plan, verification, outcome, event log, and per-job diffs live in one workspace. Open any harness, subagent, or verifier transcript, or download a single session / whole-job `.txt` transcript. Cost and token use are shown per job; Analytics adds merge rate, cost per merged job, verification pass rate, human touches, test files touched, time to land, and a time-range filter.
- **Follow up, retry, and fork** — Steer a finished session with a follow-up, tick **Ask only (no merge)** to keep chatting, or run the full follow-up to verify and land. Retry now or in queue from a fresh or reused worktree. **Fork job** starts a fresh job carrying the source brief, outcome, verification issues, plan results, follow-ups, copied attachments, and effort.
- **Bulk add, templates, and CLI** — Paste one prompt per line to queue several Auto jobs. Save templates and drive Relay from a terminal with `npm run relay -- add "<prompt>" --now`, `status`, `jobs`, and `template save`.
- **Attachments** — Add up to 10 screenshots, documents, or logs (10 MB each, 20 MB total). Image attachments and pasted screenshots show previews. Files stay local under `data/attachments/<job id>/`; **Settings → Attachment files → Clear unused attachment files** removes only unreferenced leftovers.
- **Permissions and questions** — Auto-approve is on by default, or turn it off and approve edits and shell commands yourself. Subagents can raise a blocking question when **Allow agent questions** is on.
- **Optional Relay instructions** — Settings can append a generated Relay block to `AGENTS.md` or `CLAUDE.md` and commit it. Relay never prompts for or writes this on first open.
- **Telegram remote control** — Optional allowlisted bot over long polling with plain-text chat and slash commands for status, new jobs, queue control, retries, cancel, follow-up, permissions, and questions. No public URL or webhook needed.
- **Built-in terminal, themes, shortcuts, manual** — A real ConPTY terminal docked at the bottom (`Ctrl+J`) with PowerShell, Command Prompt, Git Bash, or WSL; light/dark/system themes; keyboard shortcuts; and an in-app manual via the **Book** button.
- **Web or desktop** — Run in the browser or as a Windows desktop app with local-folder or URL update feeds.

## Screenshots

_Screenshots use a demo project (`my-app`) with sample history. Regenerate them any time with `npm run screenshots` (after `npm run build`); see [Development](#development)._

**Queue and job workspace** — jobs run queued, planning, running, verifying, needs review, then done; the workspace shows the pipeline, brief, outcome, plan, verification, changes, token usage, and event log:

![Relay queue and a finished job's workspace in light mode: pipeline, brief, outcome, plan, and event log](docs/screenshots/queue-light.png)

![The same queue and job workspace in dark mode](docs/screenshots/queue-dark.png)

**New job** — a prompt plus an optional title, attachments (or a pasted screenshot), per-job effort overrides, a template picker, and Auto / Planned / Ask modes. Dispatch immediately with **Start now** or **Add to queue**:

![New job sheet with a filled-in prompt, mode selector, effort selectors, and Start now / Add to queue buttons](docs/screenshots/new-job.png)

**Settings** — OpenCode connection, Telegram remote control, app updates, project folder, optional Relay instructions, models and agents, limits, budgets, landing policy, autonomy, and appearance. Everything applies immediately:

![Settings sheet showing the OpenCode service connection and Telegram remote control sections](docs/screenshots/settings.png)

**In-app manual** — the top-bar **Book** button opens a guide to every feature with the full keyboard shortcut tables:

![Relay manual sheet with section navigation and the getting-started guide](docs/screenshots/manual.png)

**Git status** — branch, upstream, ahead/behind, remote, and working-tree changes, with manual **Fetch** and **Push**. Relay never pushes on its own:

![Git status sheet showing branch dev, no upstream, and a clean working tree](docs/screenshots/git-status.png)

**Built-in terminal** — a real pseudo-terminal per project docked at the bottom (`Ctrl+J`), running your shell in the project folder:

![Built-in terminal running in the project folder](docs/screenshots/terminal.png)

**Narrow screens** — the queue and job workspace stack on small windows:

<img src="docs/screenshots/mobile.png" alt="Relay job workspace on a narrow screen showing the pipeline stages" width="390" />

## Requirements

- Node 22 or newer
- OpenCode V2 installed and running (`opencode --version` should report `2.x`)
- Git on `PATH`. A non-git folder is never initialized silently: Relay shows an **Initialize Git** banner with a preview of files, then runs `git init` on `main` and makes one initial commit only after you confirm.
- Optional: GitHub CLI (`gh`) signed in with `gh auth login` for draft pull requests and CI feedback
- Optional: outbound HTTPS to `api.telegram.org` for Telegram control

Relay auto-discovers the local OpenCode service through its standard service registration and uses its credentials automatically. You can instead point Relay at an explicit URL and password in Settings. On Windows PowerShell, if the unsigned `npm.ps1` shim is blocked, use `npm.cmd` in place of `npm`.

## Install from source

### Desktop app (Windows)

```sh
npm install
npm run build     # production build (client + Electron bundles)
npm run package   # build, then create the installer in release/
npm run install   # silently install the newest installer from release/
```

Or run without installing: `npm run electron`. For desktop development with hot reload, run `npm run dev` in one terminal and `npm run electron:dev` in another. The top-level `Makefile` provides `make test`, `make build`, and `make package`; `make build` and `make package` run `npm test` before `npm run build`/`npm run package`.

The packaged app keeps its state in `%APPDATA%\Relay\data`; dev runs use `./data`. It checks for updates on startup and every six hours and prompts before downloading. Point **Settings → App updates** at a local folder or a URL serving `latest.yml`, the installer, and its `.blockmap` to publish updates. Run `make package`. The package step gives the version automatically. The version uses the UTC date plus the first six HEAD hash characters. The app shows the version as `YYYY-MM-DD-HHHHHH`. Electron-builder stores the version as `YYYY.MM.DD-HHHHHH`. No manual version bump in `package.json` is needed. Copy those files plus `build-hash.json` from `release/` into the feed. Running apps then offer the update. **Settings → App updates → Check now** checks immediately.

### Web app

```sh
npm install
npm run build
npm start
```

Open <http://127.0.0.1:4310>. For development, `npm run dev` serves the UI at <http://localhost:4311> (the Vite server proxies `/api` to the Relay server on port 4310).

State lives in `./data` by default; set `RELAY_DATA_DIR` to place it elsewhere, and `PORT` / `HOST` to change the listen address (default `127.0.0.1:4310`; loopback only — see [Safety](#safety-and-data)).

## Releases

Official releases and nightly builds are published by `.github/workflows/release.yml` ("Release (nightly + tagged)") on `windows-latest` with `npm ci` followed by the `npm run package` steps.

- **Official release** — push a `vYYYY-MM-DD-HHHHHH` date-hash tag (for example `v2026-12-10-43ca27`) or a `vX.Y.Z` tag (for example `v1.2.3`). The workflow packages the app and publishes the installer to a Release named after the tag with generated notes.
- **Nightly** — runs daily at `03:17 UTC` (`17 3 * * *`) and publishes to the `nightly` prerelease tag, overwriting the same tag and assets on each run. The notes list commits since the last version tag.
- **Get the installer** — find the unsigned NSIS `.exe` (plus `latest.yml`, `.blockmap`, and `build-hash.json`) under the `nightly` prerelease or the version Release on the GitHub Releases page. Each run also keeps a `relay-windows-installer` artifact on its Actions run.
- **Manual run** — trigger it from **Actions → Release (nightly + tagged) → Run workflow** (defaults to the `nightly` channel).
- The workflow runs `electron-builder` with `--publish never` and never rewrites `electron-builder.yml`: the local generic-provider updater config stays untouched, and nothing is pushed back to the repo — publishing to Releases is done explicitly by the release step.

## How to use

1. **Start OpenCode** so its local service is running (`opencode.cmd service status` shows the address on Windows), then launch Relay.
2. **Choose a project** with the project chip in the top bar. If the folder is not a Git repository, review the banner and confirm **Initialize Git** when ready. Relay keeps a separate queue, history, and cached repo brief per project and restores the last active project on startup.
3. **Check Settings** if you want anything other than the defaults. New installs use **Review before merge**, verification on, auto-run on, auto-approve on, and default budgets (job cost $5, 2M tokens, 60 minutes, daily project cost $20, stall timeout 10 minutes). Clear a budget field to disable that limit. The top-bar **Book** button opens the Relay manual at any time; it opens automatically on first launch only unless **Show on startup** is enabled.
4. **Add a job** with **New job** (`Ctrl+N`, or `n` when not typing): choose **Auto**, **Planned**, or **Ask** (or press `Ctrl+Shift+N` in the form to toggle Ask), optionally pick a saved template, write the prompt, attach files or paste a screenshot, and override effort if needed. Use **Start now** or **Add to queue**. The bulk add button in the queue heading queues several Auto jobs from one prompt per line.
5. **Watch it run** in the workspace: pipeline stages, plan, event log, and linked session transcripts. Filters show **Needs you**, **Active**, **History**, or **All**. Native notifications and tray status call out blockers and results. **Run queue** resumes queued work; pausing or turning off **Auto-run new jobs** holds it.
6. **Review and land**. Verified work waits at **Needs review** under the default policy: inspect the diff, then **Approve merge** or **Reject branch**. Approved work merges into the base branch; merged jobs can be reverted from the Changes card. Under **Auto-merge verified jobs**, verified work lands automatically. **Open draft PR** pushes the job branch and opens a GitHub draft pull request; **Refresh checks** and **Send PR feedback** route failed checks or new review comments into the job session. After landing, publish with the git chip **Push** when the base branch is ahead.

The git chip also opens the full git status: branch, upstream, ahead/behind, remote, and changed files, with **Refresh**, **Fetch**, and **Push**. Push is only enabled on a branch with an upstream that is ahead and not behind; it sends committed history only, and stays available while jobs run because each job works in its own worktree. The server still refuses a push while a merge is actually in progress or the checkout has unresolved conflicts.

## Settings worth knowing

Everything in the Settings sheet applies immediately and is saved in `data/state.json`:

| Setting | What it does |
| --- | --- |
| Server URL / password | Explicit OpenCode service. Empty URL means auto-discovery. |
| Harness / subagent model, agent, effort | Who plans the job (`plan` by default, read-only) and who runs subtasks and verification (`build` by default). Effort is the model's reasoning variant; a job can override it. |
| Max parallel subagents (1–8, default 3) | Concurrent sessions inside one job. |
| Max concurrent jobs (1–8, default 3) | Jobs from one project running at once via Start now / Run now. Queued jobs still start one at a time, only when nothing is running. |
| Max subtasks per job (1–12, default 6) | Hard cap on the planned-mode plan. |
| Landing policy | **Review before merge** (default for new installs) commits verified work and waits for Approve merge / Reject branch. **Auto-merge verified jobs** merges after verification. Legacy settings without the field keep auto-merge. |
| Max job cost / tokens / minutes | Stop a job when cost in USD, total tokens, or wall minutes exceed the limit. Blank disables that limit. |
| Max daily project cost | Stop new work when today's project cost exceeds the limit. Blank disables it. |
| Stall timeout | Stop a run with no activity or pending input for that many minutes. Blank disables it. |
| Auto-run new jobs | Start each project's queue as soon as a job is added. Pause the queue to hold work. |
| Auto-approve permissions | On: sessions get an allow-all ruleset. Off: edits and shell commands wait for your approval. |
| Allow agent questions | Let subagents/verifier ask a blocking question instead of guessing. Off by default. |
| Verify with a fresh session | In Planned mode, append the pre-verification subagent and run a separate fresh verifier; in Auto mode, run the fresh verifier. Skipped if an implementation subtask failed. |
| Stop queue on failure | Pause the project's queue after a failed or cancelled job. |
| Relay instructions | Optional explicit action to append or update the generated Relay block in `AGENTS.md` / `CLAUDE.md` and commit that file. Relay never prompts on project open. |

Shortcuts: `Ctrl+J` / `` Ctrl+` `` toggles the terminal panel, `Ctrl+F` searches jobs, `Ctrl+N` opens the new-job sheet, `Ctrl+Tab` / `Ctrl+Shift+Tab` cycles projects. Inside the terminal it is a normal shell: `Tab` completes in the shell itself, `Ctrl+C` copies a selection or interrupts the running command, and `Ctrl+V` pastes. In a browser, Chrome may reserve some of these (such as `Ctrl+N`); they work reliably in the desktop app.

## Telegram

Relay can run as a Telegram bot over long polling — no public URL, webhook, or open port. Message [@BotFather](https://t.me/BotFather), create a bot, paste its token into **Settings → Telegram remote control**, then message your bot `/id` and add the returned chat ID to **Allowed chat IDs**. Only listed chats can do anything; with no chat IDs configured the bot just replies with its own ID.

You can also just chat normally. In a private chat whose ID is allowed, plain text with no slash goes to the agent: each allowed chat keeps one read-only agent session for the currently active project, and the session ID is saved with the bot resume state (`telegramResume.chats`), so the conversation survives restarts; switching the active project starts a fresh session for that project. Every turn is prompted with a fresh snapshot of Relay state, so the agent answers status and job questions from current state (pointing you to `/status`, `/jobs`, or `/job <seq>` when the snapshot lacks a detail) and code questions by reading files in the repository. The chat session itself cannot edit files or run commands. If you ask it to fix or change something, it starts a real job through the normal pipeline instead (starting now unless you ask to queue it), and requests to cancel, retry, delete, or follow up a job go through the existing bot flows — cancel, retry, and delete still ask you to confirm with buttons before anything runs. Use `/chat reset` to forget the session and start a fresh conversation on your next plain message. Slash commands are unchanged and still take precedence over plain text (and replying to an agent question still answers that question instead of starting a chat turn); plain messages in group chats are ignored.

From an allowed chat you can check `/status` and `/jobs`, add jobs (`/new [now|queue] <brief>`), run or pause the queue, switch projects, retry, cancel, delete, follow up, rescan, and answer permission requests and agent questions (buttons or `/allow`, `/always`, `/deny`, `/answer`). Treat the token like a password: anyone who can use the bot or read `state.json` can add jobs, approve permissions, and answer questions.

Telegram access is saved in `state.json` alongside all other settings — keys `settings.telegramToken`, `settings.telegramChatIDs`, `settings.telegramNotify`, plus the bot resume offset/action tokens under `telegramResume`. The file lives in `./data/state.json` for dev runs and `%APPDATA%\Relay\data\state.json` for the packaged app (`RELAY_DATA_DIR` overrides both). It survives app updates because the updater preserves that data directory and the server flushes pending settings to disk on shutdown before restarting.

## Safety and data

- **Local only and origin-checked.** The server binds to `127.0.0.1`, rejects non-loopback `Host` headers, validates `Origin` and `Sec-Fetch-Site` on requests, requires a per-launch API token (`data/relay-token`, sent as `x-relay-token` or an HttpOnly SameSite=Strict cookie), and adds baseline security headers. Do not expose it to a network — the built-in terminal panel runs shell commands with your privileges in the project folder.
- **Review first by default.** New installs use **Review before merge**, so verified work waits for **Approve merge** before touching your checkout. Auto-approve is still on by default, which gives agents file and shell access in the job's worktree. Only run Relay on repositories you can restore.
- **Explicit Git initialization.** Relay never runs `git init` on its own. The project banner previews files that an initial commit would include; unignored secrets or large files would be committed, so review the list and add them to `.gitignore` first if needed.
- **State stays on your machine** in `data/state.json` (settings, queues, logs, cached briefs, templates, and any service password or Telegram token you entered; the directory is gitignored). Tokens are stored in plaintext in that file — there is no app-level encryption, because any key kept on the same machine would be readable by the same attackers. Instead the server writes `state.json` owner-only (mode `0600`, data directory `0700` on POSIX) so other local users cannot read it. Full-disk encryption and normal OS account isolation are the intended protection; back up or copy that file only to places you trust. Job attachments live in `data/attachments/<job id>/` beside it, and image previews are served from those local files. Deleting a job or removing an attachment deletes its files; **Settings → Attachment files → Clear unused attachment files** removes only unreferenced leftovers (for example from interrupted saves) and never touches files used by existing jobs. Nothing leaves the machine except OpenCode calls, explicit GitHub CLI actions, and, if enabled, Telegram API calls.
- **Deleting a job** removes its worktree and branch. Removing a project deletes its Relay history but leaves the folder and OpenCode sessions untouched.

## CLI and templates

The built-in CLI uses the same authenticated local API and token file:

```sh
npm run relay -- status
npm run relay -- jobs
npm run relay -- add "Fix the login redirect loop" --now --auto
npm run relay -- add --template=fix-tests --now
npm run relay -- template save "fix-tests" "Run the failing tests and fix the root cause." --mode=planned
npm run relay -- templates
```

Set `RELAY_URL` (default `http://127.0.0.1:4310`), `RELAY_API_TOKEN`, or `RELAY_DATA_DIR` when the server uses a non-default location. Saved templates appear in the New job **Template** picker.

## Development

```sh
npm run typecheck   # TypeScript
npm test            # full test suite (server, shared, src, electron, scripts)
npm run build       # typecheck + client build + Electron bundles (compile only)
npm run visual:check # build, then screenshot Relay at 390/920/1240/1320/1920 widths, check overflow, topbar chips, and unexpected modals
npm run screenshots # regenerate the README screenshots in docs/screenshots/ (needs a prior build)
make test           # same test suite via the Makefile
make build          # npm test, then npm run build
make package        # npm test, then npm run package
```

`make build` and `make package` run `npm test` before compiling/packaging, so the tests gate the Makefile build; `npm run build` itself stays compile-only. See `docs/test-coverage.md` for the coverage definition and inventory, `docs/signing.md` for Windows code signing, and `docs/demo.md` for a safe disposable demo project.

`npm run visual:check` runs a full build first, serves the built app against a fresh temporary data directory (never your real `data/`), captures offscreen screenshots plus per-capture metrics JSON under the gitignored `test-results/visual/`, fails on unexpected modals, hidden topbar chips, or clipped job actions, and exits non-zero on failures. The README screenshots under `docs/screenshots/` are regenerated with `npm run screenshots`, which uses a disposable demo project and temporary data directory and refuses unintended modals.

Layout: `shared/types.ts` (state and API types), `server/` (store, OpenCode client, prompts, engine runners, git worktrees, budgets, GitHub handoff, Telegram, terminal, HTTP/SSE API, security), `src/` (React UI), `electron/main.ts` (desktop shell, tray, notifications). Session completion is polled (~1.5s), and the browser receives full state snapshots over server-sent events.

## License

Relay is released under the [MIT License](LICENSE). Anyone may use, copy, modify, merge, publish, distribute, sublicense, sell, fork, and create derivatives freely, subject to including the copyright and permission notice in copies or substantial portions. The software is provided AS IS without warranty of any kind. The owner retains ownership and may continue using Relay without restriction.

## Troubleshooting

- **OpenCode offline** — Run `opencode.cmd service status`, restart the service if needed, or set an explicit server URL and password in Settings.
- **Jobs fail instantly with "Cannot read properties of undefined (reading 'id')" after entering a model-server URL** — Relay's Server URL is the OpenCode service, not an LLM endpoint. LM Studio, Ollama, and other OpenAI-compatible servers (`http://host:port/v1`) must be added as a provider in OpenCode's own `opencode.json` instead: `{ "provider": { "lmstudio": { "name": "LM Studio", "npm": "@ai-sdk/openai-compatible", "options": { "baseURL": "http://host:port/v1" }, "models": { "<model id from the server>": { "name": "...", "tool_call": true, "limit": { "context": <tokens>, "output": <tokens> } } } } } }`. Their models then appear in Relay's harness/subagent model pickers; clear the Server URL in Settings (empty = auto-discover the OpenCode service) if you pointed it at the model server. Relay now reports this mismatch with an explicit error instead of the `id` crash.
- **UI opens but jobs don't start** — Check the connection indicator and **Settings → Connection test**. With auto-run on, a job also needs an idle, unpaused queue.
- **`npm` fails inside an agent on Windows** — PowerShell may block the unsigned `npm.ps1` shim. Use `npm.cmd`; this is a host configuration issue, not a Relay setting.
- **A job hangs** — It's probably waiting on a permission (approve it on the job or in Telegram) or on an agent question (answer the card on the job).
- **My checkout is unchanged after a job finished** — The branch wasn't merged: verification failed, you switched branches, or a merge conflict could not be resolved automatically. The job log says why; the job stays in review or failed with the `relay/<task id>` branch kept for inspection. Approve merge retries conflict resolution; if restoring your uncommitted edits conflicted after a merge, resolve the markers and drop the `relay-autostash` stash when satisfied.
- **The remote is behind after a merge** — Relay never pushes. Use the git chip's **Push** (committed history only; commit remaining working-tree changes first).
- **Push fails with "the receiving end does not support this repository's hash algorithm" / "mismatched algorithms" / "the remote end hung up unexpectedly"** — the local repository and the remote use different object formats (SHA-1 vs SHA-256). Relay probes the remote with a dry-run fetch (cached for a few minutes) and shows the SHA-256 notice in the git sheet only when the remote actually rejects the local format; Fetch and Push are still attempted normally and report the real error when the remote rejects them. Confirm with `git rev-parse --show-object-format` and `git config --get extensions.objectformat`. Prevent recurrence: check `git config --global --get init.defaultObjectFormat`; if it is `sha256`, unset it with `git config --global --unset init.defaultObjectFormat` so future `git init` creates SHA-1 repositories. To convert an existing checkout, do it manually, outside Relay (Relay never converts): quit Relay / finish running jobs and remove extra worktrees first, then from the project folder run `node scripts/convert-to-sha1.mjs .` — it keeps the old `.git` as a sibling `*.git-sha256-backup-*` directory until the push succeeds, leaves the working tree and ignored files such as `data/` untouched, changes all commit hashes and invalidates commit signatures, and refuses dirty trees, linked worktrees, and repositories with remote-tracking history. Verify manually: `git rev-parse --show-object-format` shows `sha1` and `git status` is clean, then publish yourself with `git push`.
- **A job in a plain folder** — Relay does not initialize Git silently. When a project is not a git repository, a banner shows an **Initialize Git** confirmation with a preview of files that would enter the initial commit. After you confirm, Relay runs `git init` on `main`, commits those files, and logs `Initialized a git repository in <path> with an initial commit`. Existing repositories, including a project folder inside a subdirectory of one, are used untouched; only the selected folder is initialized, never an ancestor. A detached HEAD or a bare repository is an error and is never converted.
- **A job stopped with Budget exceeded or Run stalled** — A configured cost, token, wall-time, daily-cost, or stall limit stopped the run and left the branch unmerged. Raise or clear the limit in Settings, then retry or follow up.
- **Draft pull request fails** — Install GitHub CLI, run `gh auth login`, confirm the project has an `origin` remote, and confirm the job branch is still available. Relay shows the exact `gh` or `git push` error in the workspace.
- **"Git is not installed or not on PATH"** — Relay cannot find the `git` executable, so it cannot check, initialize, or use a repository. Install Git or put it on `PATH`, then retry. This message is distinct from "Not a git repository", which only reports that a folder is not inside a repository.
- **Telegram bot is silent** — Check the token in Settings, confirm your chat ID is allowed, and that the machine can reach `api.telegram.org`. **Test bot** shows the exact API error.

## Limitations

- Single-user and local-only: no cloud sync, multi-user auth, or remote deployment. Telegram control is limited to allowlisted chat IDs with no per-user roles.
- Jobs are isolated per job, not per subtask: subtasks of one job share its worktree (the planner is told to avoid same-file parallelism). Concurrent jobs branch from the same `HEAD`. Relay checks the base branch at merge time. Relay merges an advanced base branch into the job branch before Relay merges the job branch into the base branch. Changes to the same files can conflict at merge time; Relay asks the job session to resolve the conflict and re-verifies, and leaves the branch in review if resolution fails.
- Relay does not push unless you click **Push** or **Open draft PR**, and it does not wait for remote CI automatically. Use **Refresh checks** and **Send PR feedback** on a job to route failed checks or new review comments into its session. The terminal panel is a real pseudo-terminal (ConPTY on Windows), so full-screen programs (vim, less, an interactive `opencode` session) run inside it. `Ctrl+C` copies a selection, or interrupts the running command when nothing is selected, and `Tab` completes inside the shell itself. A `cd` typed into the shell is not tracked by the rest of the app.
- Fork carries text context and copies attachments only: it does not reuse the source job's worktree or OpenCode sessions, so inspect the source branch from the brief when you need the old changes; Ask jobs are not forkable, but a full follow-up can promote them.
- GitHub handoff requires GitHub CLI and does not run cloud jobs; no multi-user auth or remote deployment.
