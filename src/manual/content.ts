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
      "Relay is a local dispatch queue for OpenCode agents. Queue up coding jobs and walk away: Relay scans your repository once, turns each job into a dependency-aware plan, runs the subtasks as parallel OpenCode sessions in an isolated git worktree, verifies the result in a fresh session, then commits and merges verified work back into the branch you had checked out.",
      "The pipeline goes queued, planning, running, reviewing, then done. A read-only recon session briefs the repo once and that brief is cached and reused for every job until you rescan. A harness then plans 1 to 12 subtasks with dependencies, files, and acceptance checks.",
      "Subagents run in parallel in a temporary worktree. When verification is on, a pre-verification subagent then runs the relevant checks itself and adds or updates tests where applicable — it must return a structured pass before anything lands — and a fresh verifier session reviews the real diff against the brief and each acceptance criterion, re-running a check only where its inspection finds a gap pre-verification could have missed, and fixes small gaps. Successful verified jobs merge into your checked-out branch. Failed or unverified work stays on its own relay/<task id> branch for review, and Relay never pushes on its own.",
    ],
    bullets: [
      "Queued jobs run in order, one at a time, or immediately with Start now.",
      "Different projects run in parallel, each in its own worktree.",
      "Nothing is pushed automatically.",
    ],
  },
  {
    id: "getting-started",
    title: "Getting started",
    component: "App",
    file: "src/App.tsx",
    paragraphs: [
      "Start OpenCode so its local service is running, then launch Relay in a browser or as the desktop app. Source runs need Node 22 or newer, OpenCode V2 installed and running, and Git on your PATH. The project folder does not need to be a git repository ahead of time: when a normal job starts, Relay checks for Git and, if the folder is not already inside a repository, runs git init there and makes an initial commit of the existing non-ignored files (or an empty commit when there is nothing to add), because every job runs in its own worktree and merges back into the checked-out branch. Quick shots run in their own worktree too, but are not merged automatically.",
      "Choose a project with the project chip in the top bar, check Settings if you want anything other than the defaults, then add a job. The first job scans the repository, and later jobs reuse the cached brief, so use Rescan after large changes.",
    ],
    bullets: [
      "Step 1: Start the local OpenCode service, then launch Relay.",
      "Step 2: Choose a project folder in the top bar; Relay initializes it as a git repository when the first normal job starts, if needed.",
      "Step 3: Review Settings, especially models, effort, and permissions.",
      "Step 4: Add a job with New job, then watch it run in the workspace.",
      "Step 5: Collect the result from your working tree, or review the kept branch if the job did not merge.",
    ],
  },
  {
    id: "projects",
    title: "Projects",
    component: "ProjectSwitcher",
    file: "src/components/ProjectSwitcher.tsx",
    paragraphs: [
      "Relay keeps a separate queue, history, and cached repo brief per project, and restores the last active project on startup. Switching projects only changes the view, and running jobs keep going in the background.",
      "A project folder does not need to be a git repository ahead of time. When a normal job starts, Relay checks for Git; if the folder is not already inside a repository, it runs git init in that folder (never in an ancestor folder, and never nested inside an existing repository) and makes one initial commit of the existing non-ignored files, or an empty commit when there is nothing to add. Existing repositories, including a project in a subdirectory of one, are used untouched. Every job runs in its own worktree and merges back into the branch that was checked out when the job started. A detached HEAD or a bare repository is reported as an error instead of being converted. Quick shots also initialize a plain folder this way so they can run in a worktree.",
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
      "Press Ctrl+Enter to start now. Press Alt+Enter to add the job to the queue.",
      "Tick Quick shot to talk directly to the agent, like a normal chat: it can read and edit files, run commands, and ask questions in its own worktree, with no scan, plan, or verification. Follow-ups continue in the same session. Press Ctrl+Shift+N to toggle Quick shot while the form is open.",
    ],
  },
  {
    id: "queue",
    title: "The queue",
    component: "QueuePanel",
    file: "src/components/QueuePanel.tsx",
    paragraphs: [
      "Jobs run in order, one queued job at a time, or immediately with Start now and Run now. Different projects run in parallel, each in its own worktree.",
      "The Active tab shows waiting and running jobs, and the History tab shows finished ones. Queued jobs can be moved up and down, and badges call out jobs that are waiting on a permission or an agent question.",
      "Run queue starts or resumes queued work, and pausing the queue or turning off Auto-run new jobs in Settings holds it. The queue footer shows whether Relay is connected to the local server.",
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
      "If a permission or agent question needs you, it surfaces on the job so you can answer it there.",
    ],
  },
  {
    id: "follow-up-retry-fork",
    title: "Follow up, retry, and fork",
    component: "TaskDetail",
    file: "src/components/TaskDetail.tsx",
    paragraphs: [
      "Steer a finished subagent session with a follow-up message. It keeps its transcript and edits, then re-verifies and re-merges, and Relay asks first when a follow-up needs a worktree on a job that has none.",
      "Retry a job now or in queue, from a fresh worktree or continuing the old one, to run its brief again without retyping it.",
      "Fork job starts a brand-new job from a finished done or failed job. Its brief carries the source brief, outcome, plan results, verification issues, and follow-ups, its attachments are copied, and its effort is inherited. It begins from the current HEAD in a fresh worktree with fresh sessions, pointing at the old branch when that was left unmerged, so inspect the source branch from the brief when you need the old changes.",
    ],
    bullets: [
      "Follow up continues a finished session with its transcript and edits intact.",
      "Retry runs the same job again, now or from the queue.",
      "Fork creates a new prefilled job and does not reuse the source sessions or worktree.",
      "Quick shots are not forkable.",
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
      "Defaults are up to 3 parallel subagents per job, 3 concurrent jobs per project, and 6 subtasks per job, with auto-run, auto-approve, and verification on.",
    ],
    bullets: [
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
      "Every job gets a relay/<task id> branch and worktree. A verified job is committed and merged into the branch you had checked out when the job started, with your uncommitted edits set aside and restored around the merge. After a successful merge, Relay removes the temporary worktree and deletes the relay/<task id> branch. Failed, unverified, or conflicted jobs keep both their worktree and branch for review. A follow-up or retry after a merge starts in a new worktree created from the current HEAD.",
      "The top-bar git chip shows branch, ahead and behind counts, and changed files, and opens the full git status sheet with branch, upstream, position, remote, object format, and working tree changes, plus Refresh, Fetch, and Push.",
      "Push is only enabled on a branch with an upstream that is ahead and not behind, and it sends committed history only. It stays available while jobs run because each job works in its own worktree, but the server refuses a push while a merge is actually in progress or the checkout has unresolved conflicts.",
      "Relay never pushes automatically, so publish with the chip Push button when the branch is ahead.",
      "On a job that ran in a worktree, the Changes card in the job detail shows the branch and its base branch plus the stored file and line counts. View changes opens a larger popup with the changed file list and side-by-side or unified diffs, available while the job is running and after a successful merge; older merged jobs whose branch was already deleted may report the diff as unavailable.",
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
      "Relay is local only. The server binds to 127.0.0.1 and has no authentication of its own, so do not expose it to a network. The built-in terminal panel runs shell commands with your privileges in the project folder.",
      "Auto-approve is on by default, which gives agents file and shell access in the job worktree, and verified work merges into your checkout automatically. Only run Relay on repositories you can restore.",
      "State stays on your machine in data/state.json, with settings, queues, logs, cached briefs, and any service password or Telegram token you entered. Job attachments live in data/attachments/<job id>/ beside it. Nothing leaves the machine except OpenCode calls and, if enabled, Telegram API calls.",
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
      "A normal job in a plain folder: Relay no longer fails these. When a normal (non-quick-shot) job starts, Relay checks for Git and, if the project folder is not already inside a git repository, runs git init there and makes one initial commit of the existing non-ignored files (or an empty commit when there is nothing to add), logging Initialized a git repository in <path> with an initial commit. Existing repositories, including a project folder inside a subdirectory of one, are used untouched. A detached HEAD or a bare repository is still an error and is never converted. Quick shots initialize a plain folder the same way so they can run in a worktree.",
      "Git is not installed or not on PATH: Relay cannot find the git executable, so it cannot check, initialize, or use a repository. Install Git or put it on PATH, then retry. This is distinct from Not a git repository, which the git status chip shows for a folder that simply is not inside a repository.",
      "Telegram bot is silent: check the token in Settings, confirm your chat ID is allowed, and that the machine can reach api.telegram.org. Test bot shows the exact API error.",
      "Limitations: single-user and local-only, with no cloud sync, multi-user auth, or remote deployment.",
      "Jobs are isolated per job, not per subtask, so subtasks of one job share its worktree and the planner is told to avoid same-file parallelism. Concurrent jobs branch from the same HEAD. Relay checks the base branch at merge time. Relay merges an advanced base branch into the job branch before Relay merges the job branch into the base branch. Changes to the same files can conflict at merge time, and Relay leaves the later job branch unmerged for review.",
      "Relay does not push and does not wait for remote CI. Fork carries text context and copies attachments only, and quick shots are not forkable.",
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
