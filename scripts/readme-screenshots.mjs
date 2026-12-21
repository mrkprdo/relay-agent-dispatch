import { spawn, spawnSync } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { mkdtemp } from "node:fs/promises"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"
import { realpathSync } from "node:fs"

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const serverEntry = join(repoRoot, "dist-electron", "server.mjs")
const clientDir = join(repoRoot, "dist", "client")
const captureScript = join(repoRoot, "scripts", "visual-capture.cjs")
const screenshotsDir = join(repoRoot, "docs", "screenshots")
const metricsDir = join(repoRoot, "test-results", "readme-screenshots")

function electronExecutable() {
  const require = createRequire(import.meta.url)
  const resolved = require("electron")
  if (typeof resolved === "string" && resolved) return resolved
  return join(repoRoot, "node_modules", ".bin", "electron.cmd")
}

function freePort() {
  return new Promise((resolvePromise, reject) => {
    const probe = createServer()
    probe.on("error", reject)
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address()
      probe.close(() =>
        typeof address === "object" && address !== null
          ? resolvePromise(address.port)
          : reject(new Error("Could not find a free port")),
      )
    })
  })
}

function sleep(ms) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms))
}

function waitForExit(child, timeoutMs) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true)
  return new Promise((resolvePromise) => {
    const timer = setTimeout(() => resolvePromise(false), timeoutMs)
    child.once("exit", () => {
      clearTimeout(timer)
      resolvePromise(true)
    })
  })
}

async function stopServer(server) {
  if (!server) return
  const { child, port } = server
  if (child.exitCode === null && child.signalCode === null) {
    try {
      await fetch(`http://127.0.0.1:${port}/api/shutdown`, {
        method: "POST",
        headers: { "x-relay-token": "relay-visual-token" },
        signal: AbortSignal.timeout(3000),
      })
    } catch {
      // Fall through to kill.
    }
    if (!(await waitForExit(child, 5000))) {
      try {
        child.kill()
      } catch {
        // Already gone.
      }
    }
    if (!(await waitForExit(child, 3000)) && child.pid) {
      try {
        spawnSync("taskkill", ["/PID", String(child.pid), "/F", "/T"], {
          windowsHide: true,
        })
      } catch {
        // Already gone.
      }
    }
    await waitForExit(child, 3000)
  }
}

async function startServer(dataDir, updateDir) {
  const port = await freePort()
  const env = {
    ...process.env,
    PORT: String(port),
    HOST: "127.0.0.1",
    RELAY_DATA_DIR: dataDir,
    RELAY_UPDATE_DIR: updateDir,
    RELAY_CLIENT_DIR: clientDir,
    RELAY_API_TOKEN: "relay-visual-token",
  }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(process.execPath, [serverEntry], {
    env,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  })
  let tail = ""
  const note = (chunk) => {
    const text = chunk.toString()
    tail = `${tail}${text}`.slice(-4000)
    process.stdout.write(`[server] ${text}`)
  }
  child.stdout?.on("data", note)
  child.stderr?.on("data", note)
  const deadline = Date.now() + 30_000
  for (;;) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`Relay server exited during startup.\n${tail}`)
    }
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/state`, {
        headers: { "x-relay-token": "relay-visual-token" },
        signal: AbortSignal.timeout(2000),
      })
      if (response.status === 200) {
        await response.text()
        return { child, port, baseUrl: `http://127.0.0.1:${port}` }
      }
      await response.text().catch(() => undefined)
    } catch {
      // Not up yet.
    }
    if (Date.now() > deadline) {
      throw new Error(`Relay server did not answer /api/state within 30s.\n${tail}`)
    }
    await sleep(250)
  }
}

function runCaptures(captures) {
  return new Promise((resolvePromise, reject) => {
    const env = {
      ...process.env,
      VISUAL_CAPTURE_CONFIG: JSON.stringify({ captures }),
    }
    const child = spawn(electronExecutable(), [captureScript], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    })
    let tail = ""
    const note = (chunk) => {
      const text = chunk.toString()
      tail = `${tail}${text}`.slice(-8000)
      process.stdout.write(text)
    }
    child.stdout?.on("data", note)
    child.stderr?.on("data", note)
    child.on("error", reject)
    child.on("exit", (code) => {
      if (code === 0) resolvePromise()
      else reject(new Error(`visual-capture exited with code ${code}.\n${tail}`))
    })
  })
}

function git(cwd, args) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8", windowsHide: true })
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed in ${cwd}: ${result.stderr || result.stdout}`)
  }
}

function makeDemoRepo(parentDir) {
  const repo = join(parentDir, "relay-readme-demo", "my-app")
  mkdirSync(join(repo, "src"), { recursive: true })
  writeFileSync(
    join(repo, "package.json"),
    `${JSON.stringify({ name: "my-app", private: true, version: "0.1.0" }, null, 2)}\n`,
  )
  writeFileSync(join(repo, "README.md"), "# my-app\n\nA small demo app used for Relay screenshots.\n")
  writeFileSync(
    join(repo, "src", "theme.ts"),
    "export type ThemeMode = \"system\" | \"light\" | \"dark\"\n",
  )
  git(repo, ["init", "-b", "dev"])
  git(repo, ["config", "user.email", "demo@relay.local"])
  git(repo, ["config", "user.name", "Relay Demo"])
  git(repo, ["add", "-A"])
  git(repo, ["commit", "-m", "Initial commit"])
  return repo
}

function projectKeyFor(pathValue) {
  let canonical = resolve(pathValue)
  try {
    canonical = realpathSync.native(pathValue)
  } catch {
    canonical = resolve(pathValue)
  }
  return process.platform === "win32" ? canonical.toLowerCase() : canonical
}

function zeroTokens() {
  return { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 }
}

const MINUTE = 60_000
const HOUR = 3_600_000

function planSubtask(id, title, instructions, acceptance, files, dependsOn) {
  return { id, title, instructions, acceptance, files, dependsOn }
}

function subtask(plan, status, extra = {}) {
  return {
    ...plan,
    status,
    sessionID: extra.sessionID ?? null,
    result: extra.result ?? null,
    error: extra.error ?? null,
    cost: extra.cost ?? 0,
    tokens: extra.tokens ?? zeroTokens(),
    startedAt: extra.startedAt ?? null,
    finishedAt: extra.finishedAt ?? null,
  }
}

function worktreeFor(repo, id, status, error = null) {
  return {
    repoRoot: repo,
    path: join(dirname(repo), "my-app-worktrees", id),
    workspace: join(dirname(repo), "my-app-worktrees", id),
    branch: `relay/${id}`,
    baseBranch: "dev",
    status,
    error,
    warning: null,
  }
}

function historyTask(repo, spec) {
  const plans = spec.subtasks.map((entry, index) =>
    planSubtask(
      `s${index + 1}`,
      entry.title,
      entry.instructions,
      entry.acceptance,
      entry.files,
      index === 0 ? [] : [`s${index}`],
    ),
  )
  const startedAt = spec.finishedAt - spec.subtasks.length * 8 * MINUTE
  return {
    id: spec.id,
    seq: spec.seq,
    title: spec.title,
    brief: spec.brief,
    attachments: [],
    effort: {},
    quickShot: false,
    status: spec.status,
    createdAt: spec.createdAt,
    startedAt: spec.status === "cancelled" ? null : startedAt,
    finishedAt: spec.finishedAt,
    harnessSessionID: `ses_${spec.id}_harness`,
    worktree: spec.worktreeStatus ? worktreeFor(repo, spec.id, spec.worktreeStatus) : null,
    plan: {
      task: spec.title,
      context: spec.context,
      subtasks: plans,
      verify: "Run the test suite and confirm no regressions.",
    },
    subtasks: plans.map((plan, index) =>
      subtask(plan, spec.subtasks[index].status ?? "done", {
        sessionID: `ses_${spec.id}_sub_${index + 1}`,
        result: spec.subtasks[index].result ?? null,
        error: spec.subtasks[index].error ?? null,
        cost: spec.subtasks[index].cost ?? 0.2,
        tokens: {
          input: 12000,
          output: 2400,
          reasoning: 500,
          cacheRead: 900,
          cacheWrite: 60,
        },
        startedAt:
          (spec.subtasks[index].status ?? "done") === "pending"
            ? null
            : startedAt + index * 8 * MINUTE,
        finishedAt:
          (spec.subtasks[index].status ?? "done") === "pending"
            ? null
            : startedAt + (index + 1) * 8 * MINUTE,
      }),
    ),
    followUps: [],
    verification:
      spec.status === "done"
        ? {
            status: "passed",
            sessionID: `ses_${spec.id}_verify`,
            summary: spec.verification,
            error: null,
            cost: 0.11,
            tokens: { input: 5400, output: 1200, reasoning: 300, cacheRead: 800, cacheWrite: 40 },
            startedAt: spec.finishedAt - 4 * MINUTE,
            finishedAt: spec.finishedAt - 2 * MINUTE,
          }
        : {
            status: "skipped",
            sessionID: null,
            summary: null,
            error: null,
            cost: 0,
            tokens: zeroTokens(),
            startedAt: null,
            finishedAt: null,
          },
    summary: spec.summary,
    error: spec.error ?? null,
    logs: [
      { id: `${spec.id}_log_1`, at: spec.createdAt, level: "info", message: `Run started for job ${String(spec.seq).padStart(2, "0")}.` },
      { id: `${spec.id}_log_2`, at: spec.finishedAt - 2 * MINUTE, level: spec.status === "done" ? "success" : "info", message: spec.logEnd },
    ],
    cost: spec.cost,
    tokens: { input: 42000, output: 8600, reasoning: 1400, cacheRead: 2600, cacheWrite: 140 },
  }
}

function seedStateFile(dataDir, repo) {
  const now = Date.now()
  const heroPlans = [
    planSubtask(
      "s1",
      "Add a theme provider with a persisted preference",
      "Create a ThemeProvider that reads the saved preference from localStorage, defaults to the system theme on first run, and exposes light, dark, and system modes.",
      "The provider persists the choice across restarts and defaults to the system theme.",
      ["src/theme.ts"],
      [],
    ),
    planSubtask(
      "s2",
      "Add the Settings toggle and appearance section",
      "Add an Appearance section to the settings sheet with Light / Dark / System controls wired to the theme provider.",
      "Settings shows the appearance section and switching modes restyles the app without a reload.",
      ["src/components/SettingsSheet.tsx"],
      ["s1"],
    ),
    planSubtask(
      "s3",
      "Restyle components with data-theme variables",
      "Move component colors to CSS custom properties keyed off the data-theme attribute so both themes render correctly.",
      "Queue, job detail, and sheets render correctly in light and dark themes.",
      ["src/styles.css"],
      ["s2"],
    ),
  ]
  const heroStartedAt = now - 2 * HOUR - 24 * MINUTE
  const hero = {
    id: "tsk_demohero05",
    seq: 5,
    title: "Add a dark-mode toggle to Settings",
    brief:
      "Add a light/dark theme toggle in Settings. The choice should persist across restarts, default to the operating system setting on first run, and apply everywhere without a page reload.",
    attachments: [],
    effort: {},
    quickShot: false,
    status: "done",
    createdAt: now - 3 * HOUR,
    startedAt: heroStartedAt,
    finishedAt: now - 2 * HOUR,
    harnessSessionID: "ses_demohero_harness",
    worktree: worktreeFor(repo, "tsk_demohero05", "merged"),
    plan: {
      task: "Add a dark-mode toggle to Settings",
      context:
        "Repo: my-app, React 19 + Vite + TypeScript. Theme handling lives in src/theme.ts; Settings is a slide-over sheet in src/components/SettingsSheet.tsx. Styles use CSS custom properties, so a data-theme attribute on <html> is enough to restyle the app.",
      subtasks: heroPlans,
      verify:
        "Run npm run typecheck and npm test; confirm the toggle persists across a reload and defaults to the system theme.",
    },
    subtasks: [
      subtask(heroPlans[0], "done", {
        sessionID: "ses_demohero_sub_1",
        result: "Added a ThemeProvider in src/theme.ts with localStorage persistence and a system default.",
        cost: 0.62,
        tokens: { input: 58400, output: 9800, reasoning: 2600, cacheRead: 1800, cacheWrite: 210 },
        startedAt: heroStartedAt + 2 * MINUTE,
        finishedAt: heroStartedAt + 11 * MINUTE,
      }),
      subtask(heroPlans[1], "done", {
        sessionID: "ses_demohero_sub_2",
        result: "Added the Appearance section to Settings with Light / Dark / System controls.",
        cost: 0.58,
        tokens: { input: 51200, output: 8400, reasoning: 2100, cacheRead: 1500, cacheWrite: 180 },
        startedAt: heroStartedAt + 11 * MINUTE,
        finishedAt: heroStartedAt + 19 * MINUTE,
      }),
      subtask(heroPlans[2], "done", {
        sessionID: "ses_demohero_sub_3",
        result: "Restyled the queue, job detail, and sheets with data-theme CSS variables for both themes.",
        cost: 0.4,
        tokens: { input: 41800, output: 6100, reasoning: 1600, cacheRead: 1100, cacheWrite: 150 },
        startedAt: heroStartedAt + 19 * MINUTE,
        finishedAt: heroStartedAt + 22 * MINUTE,
      }),
    ],
    followUps: [],
    verification: {
      status: "passed",
      sessionID: "ses_demohero_verify",
      summary:
        "Verified: the toggle persists across restarts, first run follows the system theme, and typecheck plus tests pass. No regressions in the queue or job views.",
      error: null,
      cost: 0.24,
      tokens: { input: 11000, output: 4600, reasoning: 800, cacheRead: 400, cacheWrite: 60 },
      startedAt: now - 2 * HOUR - 3 * MINUTE,
      finishedAt: now - 2 * HOUR - 1 * MINUTE,
    },
    summary: "Theme toggle added to Settings, persisted in localStorage, defaults to the system theme.",
    error: null,
    logs: [
      { id: "log_demohero_1", at: heroStartedAt, level: "info", message: "Run started for job 05." },
      { id: "log_demohero_2", at: heroStartedAt + 2 * MINUTE, level: "success", message: "Plan ready: 3 subtasks." },
      { id: "log_demohero_3", at: heroStartedAt + 3 * MINUTE, level: "info", message: "Dispatched 3 subtasks in a fresh worktree." },
      { id: "log_demohero_4", at: now - 2 * HOUR - 3 * MINUTE, level: "success", message: "Verification passed." },
      { id: "log_demohero_5", at: now - 2 * HOUR - 1 * MINUTE, level: "success", message: "Merged relay/tsk_demohero05 into dev." },
    ],
    cost: 1.84,
    tokens: { input: 162400, output: 28900, reasoning: 7100, cacheRead: 4800, cacheWrite: 600 },
  }

  const t4 = historyTask(repo, {
    id: "tsk_demo04",
    seq: 4,
    title: "Fix date formatting in the reports table",
    brief: "Dates in the reports table ignore the viewer's locale. Format them with Intl.DateTimeFormat and add a regression test.",
    context: "Reports table lives in src/components/ReportsTable.tsx; date helpers in src/lib/format.ts.",
    status: "done",
    createdAt: now - 6 * HOUR,
    finishedAt: now - 5 * HOUR,
    worktreeStatus: "merged",
    cost: 0.93,
    subtasks: [
      { title: "Switch date cells to Intl.DateTimeFormat", instructions: "Format report dates with the viewer's locale.", acceptance: "Dates follow the viewer locale.", files: ["src/components/ReportsTable.tsx"], result: "Date cells now use Intl.DateTimeFormat." },
      { title: "Add a locale regression test", instructions: "Cover at least two locales in the format tests.", acceptance: "The new test passes in CI.", files: ["src/lib/format.test.ts"], result: "Added locale coverage to the format tests." },
    ],
    verification: "Verified: dates render in the viewer locale and the format tests pass.",
    summary: "Reports table dates now follow the viewer's locale, with regression coverage.",
    logEnd: "Merged relay/tsk_demo04 into dev.",
  })

  const t3 = historyTask(repo, {
    id: "tsk_demo03",
    seq: 3,
    title: "Migrate the API client to typed fetch",
    brief: "Replace the axios calls in the API client with a typed fetch wrapper and migrate the call sites.",
    context: "API client in src/lib/api.ts with a dozen call sites across the app.",
    status: "failed",
    createdAt: now - 10 * HOUR,
    finishedAt: now - 9 * HOUR,
    worktreeStatus: "ready",
    cost: 0.93,
    error: "Subtask 2 failed: the dev server never answered within the timeout.",
    subtasks: [
      { title: "Add a typed fetch wrapper", instructions: "Implement request helpers with typed responses.", acceptance: "The wrapper compiles and handles errors.", files: ["src/lib/api.ts"], status: "done", result: "Typed fetch wrapper added in src/lib/api.ts." },
      { title: "Migrate call sites to the wrapper", instructions: "Move every axios call site onto the new wrapper.", acceptance: "No axios imports remain and the suite passes.", files: ["src/lib/api.ts"], status: "failed", error: "Timed out waiting for the dev server to start." },
    ],
    verification: null,
    summary: null,
    logEnd: "Subtask 2 failed; branch relay/tsk_demo03 kept for review.",
  })

  const t2 = historyTask(repo, {
    id: "tsk_demo02",
    seq: 2,
    title: "Add an empty state to search results",
    brief: "Search with no matches shows a blank page. Add an empty state with a clear-search action.",
    context: "Search results render in src/components/SearchResults.tsx.",
    status: "done",
    createdAt: now - 26 * HOUR,
    finishedAt: now - 25 * HOUR,
    worktreeStatus: "merged",
    cost: 0.93,
    subtasks: [
      { title: "Add the empty state to search results", instructions: "Show a helpful empty state with a clear action.", acceptance: "No-match searches show the empty state.", files: ["src/components/SearchResults.tsx"], result: "Empty state added with a clear-search action." },
    ],
    verification: "Verified: empty searches explain themselves and offer a way out.",
    summary: "Search results now have an empty state with a clear-search action.",
    logEnd: "Merged relay/tsk_demo02 into dev.",
  })

  const t1 = historyTask(repo, {
    id: "tsk_demo01",
    seq: 1,
    title: "Prototype offline mode",
    brief: "Spike offline mode: cache the last search results and replay them without a network.",
    context: "Search already fetches through src/lib/api.ts.",
    status: "cancelled",
    createdAt: now - 50 * HOUR,
    finishedAt: now - 49 * HOUR,
    worktreeStatus: null,
    cost: 0,
    subtasks: [
      { title: "Spike an offline cache for search results", instructions: "Cache the last results and replay them offline.", acceptance: "Offline replay works in the prototype.", files: ["src/lib/api.ts"], status: "pending" },
    ],
    verification: null,
    summary: null,
    logEnd: "Job cancelled before dispatch.",
  })

  const queuedTask = {
    id: "tsk_demo06",
    seq: 6,
    title: "Document the release process in the README",
    brief: "Write up how releases are cut: version bump, package build, and where the installer is published.",
    attachments: [],
    effort: {},
    quickShot: false,
    status: "queued",
    createdAt: now - 20 * MINUTE,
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
      tokens: zeroTokens(),
      startedAt: null,
      finishedAt: null,
    },
    summary: null,
    error: null,
    logs: [
      { id: "log_demo06_1", at: now - 20 * MINUTE, level: "info", message: "Job queued and waiting for a free slot." },
    ],
    cost: 0,
    tokens: zeroTokens(),
  }

  const settings = {
    updateFeedType: "local",
    updateFeedDir: "",
    updateFeedUrl: "",
    serverUrl: null,
    serverPassword: null,
    projectPath: repo,
    maxParallel: 3,
    maxConcurrentJobs: 3,
    maxSubtasks: 6,
    harnessModel: null,
    subagentModel: null,
    harnessEffort: null,
    subagentEffort: null,
    harnessAgent: "plan",
    subagentAgent: "build",
    verifierModel: null,
    verifierEffort: null,
    verifierAgent: "",
    useSpecialtySubagents: true,
    specialtyAgents: [
      {
        id: "investigator",
        name: "Investigator",
        role: "Read-only investigator: search and read code, trace behaviour, and report concrete findings with file paths; never edits files or runs mutating commands. Use before coding when facts are missing, or in parallel to gather context.",
        model: null,
        effort: null,
        agent: "",
        readOnly: true,
      },
      {
        id: "coder",
        name: "Coder",
        role: "Coder: implements the subtask in the worktree touching only its owned files and runs the relevant checks. Use for code changes once the facts are known.",
        model: null,
        effort: null,
        agent: "",
        readOnly: false,
      },
      {
        id: "qa",
        name: "QA/tester",
        role: "QA/tester: writes or runs tests, reproduces failures, and reports exact failing cases; edits only test files unless the subtask says otherwise.",
        model: null,
        effort: null,
        agent: "",
        readOnly: false,
      },
    ],
    autoApprove: true,
    autoRun: false,
    allowQuestions: false,
    verify: true,
    stopOnFailure: false,
    telegramToken: null,
    telegramChatIDs: [],
    telegramNotify: true,
  }

  const state = {
    settings,
    projects: {
      [projectKeyFor(repo)]: {
        path: repo,
        tasks: [hero, t4, t3, t2, t1, queuedTask],
        project: {
          path: repo,
          brief:
            "my-app is a React 19 + Vite + TypeScript sandbox app. Entry point src/main.tsx renders src/App.tsx; theme code lives in src/theme.ts and the settings UI in src/components/SettingsSheet.tsx.",
          scannedAt: now - 2 * HOUR,
          reconSessionID: "ses_demo_recon",
          scanning: false,
          error: null,
        },
        runner: { running: false, currentTaskID: null, paused: false },
        lastActiveAt: now - 20 * MINUTE,
        repo: null,
      },
    },
    pendingPermissions: [],
    pendingInquiries: [],
    connection: {
      ok: true,
      url: "http://127.0.0.1:4096",
      version: "2.4.5",
      source: "auto",
      error: null,
      checkedAt: now - 5 * MINUTE,
    },
    telegram: {
      enabled: false,
      running: false,
      botUsername: null,
      lastError: null,
      updatedAt: null,
    },
    telegramResume: { offset: 0, actionCounter: 0, actions: [] },
    orphanedSessionIDs: [],
    revision: 1,
  }

  writeFileSync(join(dataDir, "state.json"), `${JSON.stringify(state, null, 2)}\n`)
}

function makeCaptures(baseUrl) {
  const specs = [
    {
      name: "queue-light",
      path: "/?theme=light",
      width: 1440,
      height: 960,
      actions: [{ type: "waitForText", selector: ".git-chip__branch", text: "dev" }],
    },
    {
      name: "queue-dark",
      path: "/?theme=dark",
      width: 1440,
      height: 960,
      actions: [{ type: "waitForText", selector: ".git-chip__branch", text: "dev" }],
    },
    {
      name: "new-job",
      path: "/?theme=light&sheet=new",
      width: 1440,
      height: 960,
      actions: [
        { type: "waitForSelector", selector: ".sheet textarea.textarea" },
        { type: "fill", selector: ".sheet .form .input", value: "Fix the login redirect loop" },
        {
          type: "fill",
          selector: ".sheet textarea.textarea",
          value:
            "Users are bounced between /login and /dashboard after signing in.\n\n- Reproduce the loop\n- Fix the cookie/session handling\n- Add a regression test\n\nDone when a fresh login reaches the dashboard and the suite passes.",
        },
        { type: "wait", ms: 900 },
      ],
    },
    {
      name: "settings",
      path: "/?theme=light&sheet=settings",
      width: 1440,
      height: 960,
      actions: [
        { type: "waitForSelector", selector: ".settings__section" },
        { type: "waitForText", selector: ".git-chip__branch", text: "dev" },
        { type: "wait", ms: 1200 },
      ],
    },
    {
      name: "manual",
      path: "/?theme=light&sheet=manual",
      width: 1440,
      height: 960,
      actions: [
        { type: "waitForSelector", selector: "[data-manual-section]" },
        { type: "wait", ms: 700 },
      ],
    },
    {
      name: "git-status",
      path: "/?theme=light",
      width: 1440,
      height: 960,
      actions: [
        { type: "waitForText", selector: ".git-chip__branch", text: "dev" },
        { type: "click", selector: ".git-chip" },
        { type: "waitForSelector", selector: ".git-sheet .git-fact" },
        { type: "wait", ms: 1500 },
      ],
    },
    {
      name: "mobile",
      path: "/?theme=light",
      width: 390,
      height: 844,
      scroll: 680,
      actions: [{ type: "waitForText", selector: ".git-chip__branch", text: "dev" }],
    },
    {
      name: "terminal",
      path: "/?theme=light",
      width: 1440,
      height: 960,
      actions: [
        { type: "waitForSelector", selector: ".terminal-bar__toggle" },
        { type: "click", selector: ".terminal-bar__toggle" },
        { type: "waitForSelector", selector: ".terminal-panel .xterm-screen" },
        { type: "wait", ms: 2500 },
      ],
    },
  ]
  return specs.map((spec) => ({
    name: spec.name,
    url: `${baseUrl}${spec.path}`,
    width: spec.width,
    height: spec.height,
    expectModal: Boolean(spec.expectModal || spec.path.includes("sheet=") || spec.name === "git-status"),
    png: join(screenshotsDir, `${spec.name}.png`),
    metrics: join(metricsDir, `${spec.name}.json`),
    ...(spec.localStorage ? { localStorage: spec.localStorage } : {}),
    ...(spec.actions ? { actions: spec.actions } : {}),
    ...(spec.scroll !== undefined ? { scroll: spec.scroll } : {}),
  }))
}

let exitCode = 0
let server = null
const tempRoots = []

try {
  if (!existsSync(join(clientDir, "index.html")) || !existsSync(serverEntry)) {
    throw new Error(
      "Built Relay output is missing (dist/client or dist-electron/server.mjs). Run npm run build first, then npm run screenshots.",
    )
  }
  mkdirSync(screenshotsDir, { recursive: true })
  mkdirSync(metricsDir, { recursive: true })

  const demoParent = await mkdtemp(join(tmpdir(), "relay-readme-"))
  const dataDir = await mkdtemp(join(tmpdir(), "relay-readme-data-"))
  const updatesDir = await mkdtemp(join(tmpdir(), "relay-readme-updates-"))
  tempRoots.push(demoParent, dataDir, updatesDir)

  const repo = makeDemoRepo(demoParent)
  seedStateFile(dataDir, repo)

  server = await startServer(dataDir, updatesDir)
  await runCaptures(makeCaptures(server.baseUrl))
  await stopServer(server)
  server = null
  console.log("[readme-screenshots] done: screenshots written to docs/screenshots/")
} catch (error) {
  exitCode = 1
  console.error(`[readme-screenshots] ${error instanceof Error ? error.message : String(error)}`)
} finally {
  await stopServer(server).catch(() => undefined)
  server = null
  for (const dir of tempRoots) {
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {
      // Best-effort temp cleanup.
    }
  }
}

process.exit(exitCode)
