export interface ManualSection {
  id: string
  title: string
  component: string
  file: string
  paragraphs: string[]
  bullets?: string[]
}

export type ManualSectionId =
  | "what-why-how"
  | "getting-started"
  | "projects"
  | "new-job"
  | "queue"
  | "job-detail"
  | "follow-up-retry-fork"
  | "permissions-questions"
  | "settings"
  | "git"
  | "terminal"
  | "telegram"
  | "attachments"
  | "shortcuts"
  | "safety-data"
  | "troubleshooting"

export const MANUAL_SECTIONS: ManualSection[] = [
  {
    id: "what-why-how",
    title: "What Relay is and why",
    component: "Topbar",
    file: "src/components/Topbar.tsx",
    paragraphs: [
      "Relay is a local dispatch queue for OpenCode agents. Queue coding jobs and walk away: Relay runs each job in an isolated git worktree, verifies the result in a fresh session, then either waits for review or merges verified work into the branch you had checked out, depending on the landing policy.",
      "Jobs have three modes. Auto is the default for simple changes: one direct implementation session, then verification and the landing policy. Planned runs a read-only recon brief, a planner, dependency-aware subtasks, pre-verification, and a fresh verifier. Ask is a direct conversation in the job worktree; edits stay on the job branch and are not merged unless you follow up as a full job.",
      "New installs default to Review before merge. A verified job is committed on its relay/<task id> branch and waits for Approve merge or Reject branch in the job workspace. Failed or unverified work stays on its branch for review, and Relay never pushes automatically. Optional draft pull requests can be opened manually when GitHub CLI is signed in.",
    ],
    bullets: [
      "Queued jobs run in order, one at a time, or immediately with Start now.",
      "Different projects run in parallel, each in its own worktree.",
      "Nothing is pushed automatically. You can open a draft pull request explicitly.",
      "Merged jobs can be reverted safely when the base checkout is clean.",
    ],
  },
  {
    id: "getting-started",
    title: "Getting started",
    component: "App",
    file: "src/App.tsx",
    paragraphs: [
      "Start OpenCode so its local service is running, then launch Relay in a browser or as the desktop app. Source runs need Node 22 or newer, OpenCode V2 installed and running, and Git on your PATH. Choose a project folder in the top bar. If the folder is not a git repository yet, Relay shows an Initialize Git banner; review the files that would be included and confirm before Relay runs git init on main and makes one initial commit.",
      "Choose a landing policy in Settings, then add a job. Auto mode goes straight to one implementation session and verification. Planned mode scans the repository when needed, and later jobs reuse the cached brief until you rescan.",
    ],
    bullets: [
      "Step 1: Start the local OpenCode service, then launch Relay.",
      "Step 2: Choose a project folder in the top bar. Confirm Git initialization when the banner asks.",
      "Step 3: Review Settings, especially landing policy, permissions, models, and budgets.",
      "Step 4: Add a job with New job or add several prompts at once with the bulk button, then watch it run.",
      "Step 5: Approve, reject, open a draft pull request, or revert from the job workspace.",
    ],
  },
  {
    id: "projects",
    title: "Projects",
    component: "ProjectSwitcher",
    file: "src/components/ProjectSwitcher.tsx",
    paragraphs: [
      "Relay keeps a separate queue, history, and cached repo brief per project, and restores the last active project on startup. Switching projects only changes the view, and running jobs keep going in the background.",
      "A project folder does not need to be a git repository ahead of time. Relay never initializes Git silently. Choose Initialize Git in the project banner to preview the files that will be committed and confirm; Relay then runs git init on main, makes one initial commit, and logs Initialized a git repository in <path> with an initial commit. Ignored files are excluded, but unignored secrets or large files would be committed, so review the list first. Existing repositories, including a project in a subdirectory of one, are used untouched. A detached HEAD or a bare repository is reported as an error instead of being converted.",
      "Removing a project deletes its Relay history but leaves the folder and OpenCode sessions untouched.",
    ],
  },
  {
    id: "new-job",
    title: "Creating a job",
    component: "NewTaskSheet",
    file: "src/components/NewTaskSheet.tsx",
    paragraphs: [
      "Add a job with New job (Ctrl+N, or n when you are not typing): give the job a prompt in the required Prompt field. The Prompt field states the outcome, the constraints, and how to know the job is done. Good prompts name the files and checks that matter. The Title field is optional. Leave the Title field blank and the server makes a title from the Prompt field.",
      "Choose Start now to dispatch immediately or Add to queue to wait its turn. You can override the effort for this job alone, and you can attach files or paste a screenshot straight into the prompt field if you use one.",
      "Choose a job mode. Auto runs one direct implementation session, then verifies and follows the landing policy. Planned runs recon, a planner, subagents, pre-verification, and a fresh verifier. Ask is a direct conversation in the job worktree: it can read and edit files, but edits stay on the job branch and are not merged unless you follow up as a full job. Press Ctrl+Shift+N to switch between Auto and Ask while the form is open.",
      "Saved templates from Settings or the relay CLI appear in the Template picker and fill the prompt and mode. Press Ctrl+Enter to start now. Press Alt+Enter to add the job to the queue.",
    ],
  },
  {
    id: "queue",
    title: "The queue",
    component: "QueuePanel",
    file: "src/components/QueuePanel.tsx",
    paragraphs: [
      "Jobs run in order, one queued job at a time, or immediately with Start now and Run now. Different projects run in parallel, each in its own worktree.",
      "Use the filter chips to show All, Needs you, Active, or History. Needs you collects jobs waiting on a permission or question, jobs ready for review, and failed jobs. Search matches titles, prompts, sequence numbers, status, mode, branch, error, and summary text. Queued jobs can be moved up and down.",
      "Use the bulk add button in the queue heading to paste one prompt per line and queue several Auto jobs at once. Run queue starts or resumes queued work, and pausing the queue or turning off Auto-run new jobs in Settings holds it.",
    ],
  },
  {
    id: "job-detail",
    title: "Watching a job",
    component: "TaskDetail",
    file: "src/components/TaskDetail.tsx",
    paragraphs: [
      "The job workspace keeps everything inspectable in one place: pipeline stages, brief, plan, verification, outcome, and event log, with linked session transcripts one click away.",
      "Download a single session transcript from its sheet, or download the whole job, including the harness, subagents, verifier, and follow-ups, as one .txt file for offline review. Cost and token use are shown per job.",
      "If a permission or agent question needs you, it surfaces on the job so you can answer it there. Desktop notifications and tray status call out jobs that need input, reach review, merge, or fail.",
      "In Review before merge mode, a verified job shows Approve merge and Reject branch. Reject keeps the branch for inspection. A merged job can be reverted from its Changes card when the base checkout is clean and the revert does not conflict.",
      "When GitHub CLI is installed and signed in, the Changes card can open a draft pull request. Refresh checks reads CI status, and Send PR feedback routes failing checks or new review comments into the job session for a follow-up.",
    ],
  },
  {
    id: "follow-up-retry-fork",
    title: "Follow up, retry, and fork",
    component: "TaskDetail",
    file: "src/components/TaskDetail.tsx",
    paragraphs: [
      "Steer a finished subagent session with a follow-up message. It keeps its transcript and edits, then re-verifies and follows the landing policy, and Relay asks first when a follow-up needs a worktree on a job that has none. Tick Ask only (no merge) to keep chatting without verification, commit, or merge.",
      "Retry a job now or in queue, from a fresh worktree or continuing the old one, to run its brief again without retyping it. A new worktree starts from scratch with a fresh plan and sessions; continuing the old worktree can reuse finished subtasks and sessions.",
      "Fork job starts a brand-new job from a finished done or failed job. Its brief carries the source brief, outcome, plan results, verification issues, and follow-ups, its attachments are copied, and its effort is inherited. It begins from the current HEAD in a fresh worktree with fresh sessions, pointing at the old branch when that was left unmerged, so inspect the source branch from the brief when you need the old changes.",
    ],
    bullets: [
      "Follow up continues a finished session with its transcript and edits intact.",
      "Retry runs the same job again, now or from the queue.",
      "Fork creates a new prefilled job and does not reuse the source sessions or worktree.",
      "Ask jobs are not forkable. A full follow-up can still promote an Ask job to verification and landing.",
    ],
  },
  {
    id: "permissions-questions",
    title: "Permissions and agent questions",
    component: "TaskDetail",
    file: "src/components/TaskDetail.tsx",
    paragraphs: [
      "Auto-approve is on by default, which gives sessions an allow-all ruleset. Turn it off in Settings and approve edits and shell commands yourself on the job.",
      "Subagents can raise a blocking question that waits for your answer in the UI instead of guessing, when Allow agent questions is enabled. A job that appears to hang is usually waiting on a permission or on one of these questions.",
    ],
  },
  {
    id: "settings",
    title: "Settings",
    component: "SettingsSheet",
    file: "src/components/SettingsSheet.tsx",
    paragraphs: [
      "Everything in the Settings sheet applies immediately and is saved in data/state.json. Leave the planner, subagent, and verifier models on Server default to skip choosing them. Each of the basic three roles has its own model, effort, and OpenCode agent, and a job can override the effort for that job alone.",
      "The planner plans the job read-only with the plan agent by default (the harness model and agent in settings). The default subagent is 3-in-1 — it codes, investigates, and tests, and it also handles quick shots — and subagents and the verifier run with the build agent by default. The verifier checks the completed work in a fresh session and, when left on 'Same as subagent', inherits the subagent model, agent, and effort. Effort is the model reasoning variant.",
      "Defaults are review before merge, up to 3 parallel subagents per job, 3 concurrent jobs per project, and 6 subtasks per job, with auto-run, auto-approve, verification, and budget limits on.",
    ],
    bullets: [
      "Landing policy: Review before merge commits verified work to the job branch and waits for Approve merge or Reject branch. Auto-merge verified jobs lands automatically after verification.",
      "Budgets and watchdog: max job cost, max job tokens, max job minutes, max daily project cost, and stall timeout stop a run or queue with a logged reason. Leave a field blank to disable that limit.",
      "Relay instructions: optional Settings action adds the generated Relay block to AGENTS.md or CLAUDE.md and commits it. Relay never prompts for or writes this on project open.",
      "Job templates: saved presets from Settings or the relay CLI appear in the New job Template picker.",
      "Basic three roles: Planner (read-only), Subagent (the default subagent, 3-in-1 for coding, investigating, and testing, including quick shots), and Verifier (inherits the subagent model, agent, and effort when left on 'Same as subagent').",
      "Specialty subagents: turn on the specialty toggle under Subagent to let the planner assign the built-in investigator (read-only), coder, and QA/tester profiles per subtask instead of only the default subagent.",
      "Custom specialty agents: use Add to create a profile with a name and verbose role text for the planner to read, optionally its own model, effort, and OpenCode agent, and a read-only mark when it must not edit files. Remove profiles you no longer need.",
      "Planner assignment and fallback: the planner assigns an agent to each subtask from the catalog, and a missing, unknown, or disabled assignment falls back to the default subagent.",
      "Parallel safety: writers on overlapping files serialize and run one at a time instead of colliding, while read-only agents may run in parallel with other agents.",
      "Server URL and password: explicit OpenCode service, where an empty URL means auto-discovery.",
      "Max parallel subagents: 1 to 8, default 3, concurrent sessions inside one job.",
      "Max concurrent jobs: 1 to 8, default 3, jobs from one project running at once via Start now or Run now. Queued jobs still start one at a time, only when nothing is running.",
      "Max subtasks per job: 1 to 12, default 6, the hard cap on the harness plan.",
      "Auto-run new jobs: start each project queue as soon as a job is added. Pause the queue to hold work.",
      "Auto-approve permissions: on by default, sessions get an allow-all ruleset. Off, edits and shell commands wait for your approval.",
      "Allow agent questions: let subagents and the verifier ask a blocking question instead of guessing. Off by default.",
      "Verify with a fresh session: when on, Relay appends a pre-verification subagent (the QA profile, or the default subagent when specialty agents are off) after the implementation subtasks. It runs the relevant checks itself, adds or updates tests where applicable, and must return a structured pass that reports its test coverage; then a separate verifier runs. Everything is skipped if any subtask, including pre-verification, failed.",
      "Stop queue on failure: pause the project queue after a failed or cancelled job.",
      "Telegram and app updates are also configured here, including a local folder or URL update feed and Check now.",
    ],
  },
  {
    id: "git",
    title: "Git status and pushing",
    component: "GitStatusButton",
    file: "src/components/GitStatus.tsx",
    paragraphs: [
      "Every job gets a relay/<task id> branch and worktree. A verified job is committed on the branch. Under Review before merge it waits for approval; under Auto-merge verified jobs it merges into the branch you had checked out when the job started, with your uncommitted edits set aside and restored around the merge. When the base branch advanced, Relay merges it into the job branch first; if that conflicts, Relay asks the job session to resolve the conflict and re-verifies before landing. If resolution fails, the job stays in review with the branch kept. After a successful merge, Relay removes the temporary worktree and deletes the relay/<task id> branch. Failed, unverified, or rejected work keeps its branch for review. A follow-up or retry after a merge starts in a new worktree created from the current HEAD.",
      "The top-bar git chip shows branch, ahead and behind counts, and changed files, and opens the full git status sheet with branch, upstream, position, remote, object format, and working tree changes, plus Refresh, Fetch, and Push.",
      "Push is only enabled on a branch with an upstream that is ahead and not behind, and it sends committed history only. It stays available while jobs run because each job works in its own worktree, but the server refuses a push while a merge is actually in progress or the checkout has unresolved conflicts.",
      "Relay never pushes automatically, so publish with the chip Push button when the branch is ahead. Opening a draft pull request from a job explicitly pushes that job branch to origin and uses GitHub CLI.",
      "On a job that ran in a worktree, the Changes card in the job detail shows the branch and its base branch plus the stored file and line counts. View changes opens a larger popup with the changed file list and side-by-side or unified diffs, available while the job is running and after a successful merge; older merged jobs whose branch was already deleted may report the diff as unavailable. Revert merge reverses a landed merge commit when the base checkout is clean and the revert does not conflict.",
    ],
  },
  {
    id: "terminal",
    title: "Built-in terminal",
    component: "TerminalPanel",
    file: "src/components/TerminalPanel.tsx",
    paragraphs: [
      "A resizable shell panel is docked at the bottom and toggled with Ctrl+J. Each project keeps its own terminal session, and switching projects does not stop it or the processes running in it.",
      "This is a real pseudo-terminal (ConPTY on Windows), so full-screen programs such as vim, less, and an interactive opencode session run inside the panel. Tab completes inside the shell itself, Ctrl+C copies a selection or interrupts the running command, and the panel resizes the shell as you resize it.",
      "Use the shell picker to switch between PowerShell, Command Prompt, Git Bash, and WSL. Switching shells or pressing the restart button starts a fresh shell in the project folder.",
    ],
  },
  {
    id: "telegram",
    title: "Telegram remote control",
    component: "SettingsSheet",
    file: "src/components/SettingsSheet.tsx",
    paragraphs: [
      "Relay can run as a Telegram bot over long polling, so no public URL, webhook, or open port is needed. Create a bot with BotFather, paste its token into Settings under Telegram remote control, then message the bot /id and add the returned chat ID to Allowed chat IDs.",
      "Only listed chats can do anything. With no chat IDs configured the bot just replies with its own ID, and there are no per-user roles.",
      "You can also just chat normally. In a private chat whose ID is allowed, plain text with no slash goes to the agent. Each allowed chat keeps one read-only agent session for the currently active project, and the session ID is saved with the bot resume state, so the conversation survives restarts. Switching the active project starts a fresh session for that project.",
      "Every chat turn is prompted with a fresh snapshot of Relay state, so the agent answers status and job questions from current state, pointing you to /status, /jobs, or /job with a seq when the snapshot lacks a detail, and answers code questions by reading files in the repository. The chat session itself cannot edit files or run commands.",
      "If you ask the chat agent to fix or change something, it starts a real job through the normal pipeline instead, starting now unless you ask to queue it. Requests to cancel, retry, delete, or follow up a job go through the existing bot flows, and cancel, retry, and delete still ask you to confirm with buttons before anything runs.",
      "Use /chat reset to forget the session, so your next plain message starts a fresh conversation. Slash commands are unchanged and still take precedence over plain text, and replying to an agent question still answers that question instead of starting a chat turn. Plain messages in group chats are ignored.",
      "Treat the token like a password, because anyone who can use the bot or read data/state.json can add jobs, approve permissions, and answer questions.",
    ],
    bullets: [
      "Plain text in an allowed private chat: ask a question, check status, or describe work to start a job.",
      "/chat reset: forget the chat session and start a fresh conversation.",
      "From an allowed chat: check /status and /jobs, add jobs with /new now or queue followed by the brief, run or pause the queue, switch projects, retry, cancel, delete, follow up, and rescan.",
      "Answer permission requests and agent questions with buttons or /allow, /always, /deny, and /answer.",
      "Test bot in Settings shows the exact API error when the bot is silent.",
    ],
  },
  {
    id: "attachments",
    title: "Attachments",
    component: "NewTaskSheet",
    file: "src/components/NewTaskSheet.tsx",
    paragraphs: [
      "Add screenshots, documents, or logs to a job, up to 10 files, 10 MB each, and 20 MB in total. The planner, subagents, and verifier all see them.",
      "Image attachments and pasted screenshots show previews, with a thumbnail plus an enlarged view, and you can paste a screenshot straight into the prompt box.",
      "Files are stored locally under data/attachments/<job id>/. Settings, under Attachment files, has Clear unused attachment files, which removes only unreferenced leftovers and never touches files used by existing jobs.",
    ],
  },
  {
    id: "shortcuts",
    title: "Keyboard shortcuts",
    component: "App",
    file: "src/App.tsx",
    paragraphs: [
      "Global shortcuts open a new job, open a quick shot, search jobs, cycle projects, and toggle the terminal panel. Press Ctrl+F to search jobs in the queue. Pressing plain n also opens a new job when you are not typing in a field and no dialog is open.",
      "The tables below are generated from the same shortcut definitions that handle the keys, for both the app and the terminal panel.",
      "In a browser, Chrome may reserve some of these, such as Ctrl+N. They work reliably in the desktop app.",
    ],
  },
  {
    id: "safety-data",
    title: "Safety and your data",
    component: "SettingsSheet",
    file: "src/components/SettingsSheet.tsx",
    paragraphs: [
      "Relay is local only. The server binds to 127.0.0.1, rejects non-loopback Host headers, validates Origin on changes, and requires a per-launch API token for API, SSE, terminal, and browser requests. Do not expose it to a network. The built-in terminal panel runs shell commands with your privileges in the project folder.",
      "Auto-approve is on by default, which gives agents file and shell access in the job worktree. New installs use Review before merge, so verified work waits for approval before it reaches your checkout. Only run Relay on repositories you can restore.",
      "State stays on your machine in data/state.json, with settings, queues, logs, cached briefs, templates, and any service password or Telegram token you entered. Job attachments live in data/attachments/<job id>/ beside it. Nothing leaves the machine except OpenCode calls, explicit GitHub CLI actions, and, if enabled, Telegram API calls.",
    ],
    bullets: [
      "Tokens are stored in plaintext in data/state.json, with no app-level encryption, because any key kept on the same machine would be readable by the same attackers.",
      "The server writes state.json owner-only, mode 0600 with the data directory 0700 on POSIX, so other local users cannot read it. Full-disk encryption and normal OS account isolation are the intended protection.",
      "Back up or copy state.json only to places you trust.",
      "Deleting a job removes its worktree and branch. Deleting a job or removing an attachment deletes its files.",
      "Removing a project deletes its Relay history but leaves the folder and OpenCode sessions untouched.",
    ],
  },
  {
    id: "troubleshooting",
    title: "Troubleshooting and limitations",
    component: "SettingsSheet",
    file: "src/components/SettingsSheet.tsx",
    paragraphs: [
      "Most failures explain themselves in the job log. Check the connection indicator and Settings Connection test first when the UI opens but jobs do not start, and remember that with auto-run on a job also needs an idle, unpaused queue.",
    ],
    bullets: [
      "OpenCode offline: run opencode.cmd service status, restart the service if needed, or set an explicit server URL and password in Settings. The Server URL is the OpenCode service, not an LLM endpoint, so LM Studio, Ollama, and other OpenAI-compatible servers at a /v1 address must be added as a provider in OpenCode own opencode.json instead, after which their models appear in the pickers. Clear the Server URL in Settings, where empty means auto-discover, if you pointed it at a model server.",
      "npm fails inside an agent on Windows: PowerShell may block the unsigned npm.ps1 shim, so use npm.cmd. This is a host configuration issue, not a Relay setting.",
      "A job hangs: it is probably waiting on a permission, approved on the job or in Telegram, or on an agent question, answered with the card on the job.",
      "My checkout is unchanged after a job finished: the branch was not merged, because verification failed, you switched branches, or the merge conflicted. The job log says why and the relay/<task id> branch is kept for review. If restoring your uncommitted edits conflicted after a merge, resolve the markers and drop the relay-autostash stash when satisfied.",
      "The remote is behind after a merge: Relay never pushes. Use the git chip Push, which sends committed history only, so commit remaining working-tree changes first.",
      "Push fails with a SHA-256 and SHA-1 mismatch: the local repository and the remote use different object formats. Relay probes the remote with a dry-run fetch (cached for a few minutes) and shows the SHA-256 notice only when the remote actually rejects the local format, while Fetch and Push are still attempted. Confirm with git rev-parse --show-object-format, unset a sha256 global init.defaultObjectFormat so future repositories are SHA-1, or convert an existing checkout manually outside Relay before pushing yourself.",
      "A normal job in a plain folder: Relay does not initialize Git silently. When the project is not a git repository, a banner previews the files and asks for confirmation. After you confirm, Relay runs git init on main and logs Initialized a git repository in <path> with an initial commit. Existing repositories, including a project folder inside a subdirectory of one, are used untouched. A detached HEAD or a bare repository is still an error and is never converted.",
      "A job stopped with Budget exceeded or Run stalled: a configured cost, token, wall-time, daily-cost, or stall limit stopped the run and left its branch unmerged. Raise or clear the limit in Settings, then retry or follow up.",
      "GitHub draft pull requests fail: install GitHub CLI, run gh auth login, and confirm the project has an origin remote that can receive the job branch. Relay shows the exact gh error on the job.",
      "Git is not installed or not on PATH: Relay cannot find the git executable, so it cannot check, initialize, or use a repository. Install Git or put it on PATH, then retry. This is distinct from Not a git repository, which the git status chip shows for a folder that simply is not inside a repository.",
      "Telegram bot is silent: check the token in Settings, confirm your chat ID is allowed, and that the machine can reach api.telegram.org. Test bot shows the exact API error.",
      "Limitations: single-user and local-only, with no cloud sync, multi-user auth, or remote deployment. GitHub handoff requires GitHub CLI; Relay does not run background cloud jobs.",
      "Jobs are isolated per job, not per subtask, so subtasks of one job share its worktree and the planner is told to avoid same-file parallelism. Concurrent jobs branch from the same HEAD. Relay checks the base branch at merge time. Relay merges an advanced base branch into the job branch before Relay merges the job branch into the base branch. Changes to the same files can conflict at merge time; Relay asks the job session to resolve the conflict and re-verifies, and leaves the branch in review if resolution fails.",
      "Relay does not push unless you click Push or Open draft PR, and it does not wait for remote CI automatically. Use Refresh checks and Send PR feedback on a job to route failed checks or new review comments into its session. Fork carries text context and copies attachments only, and Ask jobs are not forkable.",
    ],
  },
]

export const MANUAL_SECTION_IDS: ManualSectionId[] = [
  "what-why-how",
  "getting-started",
  "projects",
  "new-job",
  "queue",
  "job-detail",
  "follow-up-retry-fork",
  "permissions-questions",
  "settings",
  "git",
  "terminal",
  "telegram",
  "attachments",
  "shortcuts",
  "safety-data",
  "troubleshooting",
]

export function manualSectionById(
  id: string,
): ManualSection | undefined {
  return MANUAL_SECTIONS.find((section) => section.id === id)
}

export const MANUAL_SECTIONS_BY_ID: Record<string, ManualSection> =
  Object.fromEntries(MANUAL_SECTIONS.map((section) => [section.id, section]))
