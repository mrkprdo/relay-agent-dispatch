import { spawn, spawnSync } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { mkdtemp } from "node:fs/promises"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const outDir = join(repoRoot, "test-results", "visual")
const serverEntry = join(repoRoot, "dist-electron", "server.mjs")
const clientDir = join(repoRoot, "dist", "client")
const captureScript = join(repoRoot, "scripts", "visual-capture.cjs")

const SIZES = [
  { label: "390x844", width: 390, height: 844 },
  { label: "920x620", width: 920, height: 620 },
  { label: "1240x800", width: 1240, height: 800 },
  { label: "1320x880", width: 1320, height: 880 },
  { label: "1920x1080", width: 1920, height: 1080 },
]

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
    delete env.ELECTRON_RUN_AS_NODE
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

function makeCaptures(baseUrl, specs) {
  return specs.map((spec) => ({
    name: spec.name,
    url: `${baseUrl}${spec.path}${spec.path.includes("?") ? "&" : "?"}theme=light`,
    width: spec.width,
    height: spec.height,
    expectModal: Boolean(spec.expectModal || spec.path.includes("sheet=")),
    png: join(outDir, `${spec.name}.png`),
    metrics: join(outDir, `${spec.name}.json`),
    ...(spec.scroll !== undefined ? { scroll: spec.scroll } : {}),
  }))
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

function seedStateFile(dataDir) {
  const now = Date.now()
  const repo = repoRoot
  const longToken =
    "layout-responsiveness-0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ-nospace-token-through-0123456789"
  const longPath = `${repo}\\src\\components\\a-very-long-directory-name-that-keeps-going\\AnotherLongDirectory\\visual-layout-audit-fixture-module.test.tsx`
  const longUrl =
    "https://example.com/very/long/path/to/a/visual/layout/audit/report?breadcrumb=small-medium-maximized&token=0123456789abcdefghijklmnopqrstuvwxyz"

  const planSubtask = (id, title, instructions, acceptance, files, dependsOn, agentId) => ({
    id,
    title,
    instructions,
    acceptance,
    files,
    dependsOn,
    ...(agentId ? { agentId } : {}),
  })
  const subtask = (plan, status, extra = {}) => ({
    ...plan,
    status,
    sessionID: extra.sessionID ?? null,
    result: extra.result ?? null,
    error: extra.error ?? null,
    cost: extra.cost ?? 0,
    tokens: extra.tokens ?? zeroTokens(),
    startedAt: extra.startedAt ?? null,
    finishedAt: extra.finishedAt ?? null,
  })

  const s1 = planSubtask(
    "sub_visual_1",
    `Audit the queue pane and detail pane at every window size ${longToken}`,
    `Open Relay at 390, 920, 1240 and 1920 widths and record exactly how the queue, the detail scroll region, the job header and the pipeline card wrap, stack or clip. Reference file: ${longPath} and report: ${longUrl}.`,
    "Every size is captured, measured and reviewed against the viewport with no clipped commands.",
    [longPath, "src/components/QueuePanel.tsx", "src/components/TaskDetail.tsx"],
    [],
    "investigator",
  )
  const s2 = planSubtask(
    "sub_visual_2",
    "Check the top bar chips and the terminal dock offsets",
    `Verify that the project chip, the git chip and the connection chip never push the window actions out of view, and that the FAB and toasts clear the 26px terminal bar. Long reference token: ${longToken}.`,
    "Top bar actions stay reachable and the FAB/toasts clear the terminal bar at every size.",
    ["src/components/Topbar.tsx", "src/App.tsx", longPath],
    ["sub_visual_1"],
  )
  const s3 = planSubtask(
    "sub_visual_3",
    "Review empty, populated and settings-sheet states",
    `Capture the empty state, a populated job with a long plan context and the full-screen settings sheet, then confirm nothing overflows horizontally. Evidence URL: ${longUrl}.`,
    "All ten captures exist and every horizontal-overflow verdict is recorded in the audit.",
    ["src/styles.css", "docs/visual-layout-audit.md"],
    ["sub_visual_2"],
  )
  const s4 = planSubtask(
    "sub_visual_4",
    "Pending follow-up pass that has not run yet",
    "This subtask is deliberately left pending so the plan list shows a mixed done, failed and pending state in the screenshots.",
    "The pending row renders without pushing the failed row or the verification card off-screen.",
    ["src/lib/format.ts"],
    ["sub_visual_3"],
  )

  const richTask = {
    id: "tsk_visualrich001",
    seq: 1,
    title: `Improve UI layout responsiveness across small medium and maximized sizes ${longToken}`,
    brief: `Relay needs a visual pass over every window size. This brief deliberately mixes ordinary wrapping prose with stress tokens that must not force horizontal scrolling: ${longToken} and ${longPath} and ${longUrl}. The queue, the detail pane, the pipeline and the settings sheet all have to stay inside the viewport at 390 pixels wide as well as at 1920 pixels wide.`,
    attachments: [],
    effort: {},
    quickShot: false,
    status: "done",
    createdAt: now - 3_600_000,
    startedAt: now - 3_500_000,
    finishedAt: now - 600_000,
    harnessSessionID: "ses_visual_harness_001",
    worktree: {
      repoRoot: repo,
      path: `${repo}\\..\\relay-visual-worktree-with-a-long-name-0123456789`,
      workspace: `${repo}\\..\\relay-visual-worktree-with-a-long-name-0123456789`,
      branch: "relay/tsk_visualrich001/very-long-branch-name-for-layout-audit",
      baseBranch: "main",
      status: "ready",
      error: null,
      warning: null,
    },
    plan: {
      task: "Audit and fix responsive layout behaviour at every window size",
      context: `The Relay shell is exercised at small, medium and maximized sizes so layout defects are visible in screenshots rather than guessed from CSS alone. The long plan context is deliberately longer than the five-line clamp so the Show full context control appears: files under ${longPath} plus evidence at ${longUrl} and the stress token ${longToken} all show up in the plan, the pipeline and the event log.`,
      subtasks: [s1, s2, s3, s4],
      verify: `Run the visual harness and confirm the populated and settings-sheet captures. Verification notes reference ${longPath} and ${longUrl}.`,
    },
    subtasks: [
      subtask(s1, "done", {
        sessionID: "ses_visual_sub_1",
        result: `Captured all four sizes. Long path checked: ${longPath}.`,
        cost: 0.31,
        tokens: { input: 12000, output: 3400, reasoning: 800, cacheRead: 2000, cacheWrite: 120 },
        startedAt: now - 3_500_000,
        finishedAt: now - 2_900_000,
      }),
      subtask(s2, "done", {
        sessionID: "ses_visual_sub_2",
        result: "Top bar and dock offsets recorded at every size.",
        cost: 0.27,
        tokens: { input: 9800, output: 2600, reasoning: 410, cacheRead: 1400, cacheWrite: 90 },
        startedAt: now - 2_900_000,
        finishedAt: now - 2_200_000,
      }),
      subtask(s3, "failed", {
        sessionID: "ses_visual_sub_3",
        error: `Screenshot review failed on a long token: ${longToken} at ${longUrl}`,
        cost: 0.12,
        tokens: { input: 6400, output: 1100, reasoning: 220, cacheRead: 700, cacheWrite: 40 },
        startedAt: now - 2_200_000,
        finishedAt: now - 1_500_000,
      }),
      subtask(s4, "pending"),
    ],
    followUps: [],
    verification: {
      status: "passed",
      sessionID: "ses_visual_verify_001",
      summary: `Verification passed for the layout audit. Evidence: ${longUrl} with workspace file ${longPath}. Typecheck and the responsive contract tests stayed green.`,
      error: null,
      cost: 0.19,
      tokens: { input: 5200, output: 1500, reasoning: 300, cacheRead: 900, cacheWrite: 60 },
      startedAt: now - 1_400_000,
      finishedAt: now - 900_000,
    },
    summary: `Outcome: all target sizes were captured and reviewed. The dossier lives at ${longPath} and the report URL is ${longUrl}. Stress token ${longToken} was checked in the title, the brief, the plan, the verification summary, this outcome and the event log below.`,
    error: null,
    logs: [
      { id: "log_visual_1", at: now - 3_500_000, level: "info", message: "Run started for the visual layout audit." },
      { id: "log_visual_2", at: now - 3_100_000, level: "success", message: `First capture set written under ${longPath}.` },
      { id: "log_visual_3", at: now - 2_400_000, level: "warn", message: `Narrow sizes need a closer look at the long token ${longToken}.` },
      { id: "log_visual_4", at: now - 1_800_000, level: "error", message: `One subtask failed while rendering ${longUrl} in the detail pane.` },
      { id: "log_visual_5", at: now - 900_000, level: "success", message: "Verification passed and the outcome summary was recorded." },
    ],
    cost: 1.23,
    tokens: { input: 42000, output: 9800, reasoning: 1730, cacheRead: 6900, cacheWrite: 370 },
  }

  const queuedTask = {
    id: "tsk_visualqueue02",
    seq: 2,
    title: "Follow-up formatting pass for the maximized layout summary",
    brief: "Queued behind the audit run. This entry exists so the Active queue shows a queued row next to the finished audit job while auto-run stays off.",
    attachments: [],
    effort: {},
    quickShot: false,
    status: "queued",
    createdAt: now - 300_000,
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
      { id: "log_visual_6", at: now - 300_000, level: "info", message: "Job queued and waiting for a free slot." },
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
        tasks: [richTask, queuedTask],
        project: {
          path: repo,
          brief: `Relay local dispatch queue for OpenCode agents. Audit workspace file: ${longPath}.`,
          scannedAt: now - 3_600_000,
          reconSessionID: null,
          scanning: false,
          error: null,
        },
        runner: { running: false, currentTaskID: null, paused: false },
        lastActiveAt: now - 300_000,
        repo: null,
      },
    },
    pendingPermissions: [],
    pendingInquiries: [],
    connection: {
      ok: false,
      url: null,
      version: null,
      source: null,
      error: null,
      checkedAt: null,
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

const HEADER_MIN_WIDTH_PX = 300
const TITLE_MAX_LINES = 10
const META_MAX_HEIGHT_PX = 24
const CONTEXT_STRIP_EDGE_TOLERANCE_PX = 4
const PIPELINE_MAX_GAP_PX = 200
const STICKY_TOP_OFFSET_PX = 12
const STICKY_TOP_TOLERANCE_PX = 2

function verdictFor(capture) {
  const metrics = JSON.parse(readFileSync(capture.metrics, "utf8"))
  const pageOverflow = metrics.pageHorizontalOverflow === true
  const unfiltered =
    typeof metrics.unfilteredOverflowCount === "number"
      ? metrics.unfilteredOverflowCount
      : (metrics.overflowElements ?? []).filter((entry) => !entry.hasOverflowAncestor).length
  const headerMain = metrics.rects?.[".job-header__main"] ?? null
  const headerTitle = metrics.rects?.[".job-header__title"] ?? null
  const headerActions = metrics.rects?.[".job-header__actions"] ?? null
  const jobActions = metrics.rects?.[".job-actions"] ?? headerActions
  const detail = metrics.rects?.[".detail"] ?? null
  const isScrolled =
    (capture.scroll !== undefined && capture.scroll !== null && capture.scroll !== false) ||
    (metrics.scroll !== undefined && metrics.scroll !== null && metrics.scroll !== false) ||
    capture.name.includes("scrolled")
  const isNarrowSwipeable = metrics.viewport.innerWidth <= 860
  const populated = capture.name.startsWith("populated-")
  const populatedDesktop = populated && metrics.viewport.innerWidth >= 920
  const headerSqueezed =
    populatedDesktop &&
    (!headerMain ||
      !headerTitle ||
      headerMain.width < HEADER_MIN_WIDTH_PX ||
      headerTitle.width < HEADER_MIN_WIDTH_PX)
  const header = metrics.rects?.[".job-header"] ?? null
  const headerMeta = metrics.rects?.[".job-header__meta"] ?? null
  const detailScroll = metrics.rects?.[".detail__scroll"] ?? null
  const headerChips = metrics.rects?.[".job-header__chips"] ?? null
  const contextStrip = metrics.rects?.[".context-strip"] ?? null
  const pipelineCard = metrics.rects?.[".track-card"] ?? null
  const actionButtons = metrics.headerActionButtons ?? []
  const titleLineHeightPx = metrics.titleLineHeightPx ?? null
  const titleLines =
    headerTitle && titleLineHeightPx ? headerTitle.height / titleLineHeightPx : null
  const gapAnchor = jobActions ?? headerActions
  const contextEdgeAnchor = headerChips ?? headerMain ?? header
  const contextStripRightDelta =
    contextEdgeAnchor && contextStrip ? Math.abs(contextStrip.right - contextEdgeAnchor.right) : null
  const pipelineGap = gapAnchor && pipelineCard ? pipelineCard.top - gapAnchor.bottom : null
  const stickyDelta =
    isScrolled && jobActions && detail
      ? Math.abs(jobActions.top - (detail.top + STICKY_TOP_OFFSET_PX))
      : null
  const headerIssues = []
  if (headerSqueezed) {
    headerIssues.push(
      `squeezed job header: main width ${headerMain?.width ?? "missing"}, title width ${headerTitle?.width ?? "missing"} (minimum ${HEADER_MIN_WIDTH_PX}px)`,
    )
  }
  if (populatedDesktop) {
    if (!actionButtons.length) {
      headerIssues.push("no header action buttons found")
    }
    if (isScrolled) {
      if (!jobActions || jobActions.width <= 0 || jobActions.height <= 0) {
        headerIssues.push("scrolled capture has no visible .job-actions bar")
      } else if (!detail) {
        headerIssues.push("scrolled capture has no .detail rect to compare the sticky bar against")
      } else if (stickyDelta === null || stickyDelta > STICKY_TOP_TOLERANCE_PX) {
        headerIssues.push(
          `job actions bar is not stuck at detail top + ${STICKY_TOP_OFFSET_PX}px after scrolling: top=${jobActions.top} detailTop=${detail.top} expected=${detail.top + STICKY_TOP_OFFSET_PX} delta=${stickyDelta ?? "missing"}px (tolerance ${STICKY_TOP_TOLERANCE_PX}px)`,
        )
      }
      for (const button of actionButtons) {
        const label = button.text || "(unlabeled)"
        if (!button.rect || button.rect.width <= 0 || button.rect.height <= 0) {
          headerIssues.push(`header action "${label}" has no visible rect`)
        } else if (
          button.rect.left < -1 ||
          button.rect.right > metrics.viewport.innerWidth + 1 ||
          button.rect.top < -1 ||
          button.rect.bottom > metrics.viewport.innerHeight + 1 ||
          (detail && button.rect.left < detail.left - 1) ||
          (detail && button.rect.right > detail.right + 1) ||
          (detail && button.rect.top < detail.top - 1) ||
          (detail && button.rect.bottom > detail.bottom + 1)
        ) {
          headerIssues.push(
            `header action "${label}" is not fully inside the viewport and detail after scrolling: rect=${JSON.stringify(button.rect)} viewport=${metrics.viewport.innerWidth}x${metrics.viewport.innerHeight} detail=${JSON.stringify(detail)}`,
          )
        }
      }
    } else if (isNarrowSwipeable) {
      const bar = jobActions ?? headerActions
      if (!bar || bar.width <= 0 || bar.height <= 0) {
        headerIssues.push("job actions bar has no visible rect")
      } else if (
        bar.right > metrics.viewport.innerWidth + 1 ||
        (detail && bar.right > detail.right + 1) ||
        (detail && bar.left < detail.left - 1) ||
        (detailScroll && bar.right > detailScroll.right + 1) ||
        (detailScroll && bar.left < detailScroll.left - 1)
      ) {
        headerIssues.push(
          `job actions bar is clipped horizontally: rect=${JSON.stringify(bar)} detailScrollRight=${detailScroll?.right ?? "n/a"}`,
        )
      }
    } else {
      for (const button of actionButtons) {
        const label = button.text || "(unlabeled)"
        if (!button.rect || button.rect.width <= 0 || button.rect.height <= 0) {
          headerIssues.push(`header action "${label}" has no visible rect`)
        } else if (
          button.rect.right > metrics.viewport.innerWidth + 1 ||
          (detailScroll && button.rect.right > detailScroll.right + 1) ||
          (detailScroll && button.rect.left < detailScroll.left - 1)
        ) {
          headerIssues.push(
            `header action "${label}" is clipped horizontally: rect=${JSON.stringify(button.rect)} detailScrollRight=${detailScroll?.right ?? "n/a"}`,
          )
        }
      }
    }
    if (titleLines !== null && titleLines > TITLE_MAX_LINES) {
      headerIssues.push(
        `job title wraps onto ~${Math.round(titleLines)} lines (maximum ${TITLE_MAX_LINES})`,
      )
    }
    if (!headerMeta || headerMeta.height > META_MAX_HEIGHT_PX) {
      headerIssues.push(
        `job meta is squeezed or missing: height ${headerMeta?.height ?? "missing"} (maximum ${META_MAX_HEIGHT_PX}px)`,
      )
    }
    if (!isScrolled) {
      if (!contextStrip || contextStrip.width <= 0 || contextStrip.height <= 0) {
        headerIssues.push("context strip is missing from the job header chips row")
      } else {
        if (
          contextStripRightDelta === null ||
          contextStripRightDelta > CONTEXT_STRIP_EDGE_TOLERANCE_PX
        ) {
          headerIssues.push(
            `context strip right edge does not align with the job header chips row: delta ${contextStripRightDelta ?? "missing"}px (maximum ${CONTEXT_STRIP_EDGE_TOLERANCE_PX}px)`,
          )
        }
        const contextInsideHeader =
          !header || contextStrip.bottom <= header.bottom + CONTEXT_STRIP_EDGE_TOLERANCE_PX
        const contextAboveJobActions = !jobActions || contextStrip.top < jobActions.top
        if (!contextInsideHeader || !contextAboveJobActions) {
          headerIssues.push(
            `context strip is not inside the job header above the job actions bar: contextStrip=${JSON.stringify(contextStrip)} header=${JSON.stringify(header)} jobActions=${JSON.stringify(jobActions)}`,
          )
        }
      }
      if (pipelineGap === null || pipelineGap < 0 || pipelineGap > PIPELINE_MAX_GAP_PX) {
        headerIssues.push(
          `pipeline card is pushed too far below the job actions bar: gap ${pipelineGap ?? "missing"}px (maximum ${PIPELINE_MAX_GAP_PX}px)`,
        )
      }
    }
  } else if (populated && isNarrowSwipeable && !isScrolled) {
    const bar = jobActions ?? headerActions
    if (!bar || bar.width <= 0 || bar.height <= 0) {
      headerIssues.push("job actions bar has no visible rect")
    } else if (
      bar.right > metrics.viewport.innerWidth + 1 ||
      (detail && bar.right > detail.right + 1) ||
      (detail && bar.left < detail.left - 1) ||
      (detailScroll && bar.right > detailScroll.right + 1) ||
      (detailScroll && bar.left < detailScroll.left - 1)
    ) {
      headerIssues.push(
        `job actions bar is clipped horizontally: rect=${JSON.stringify(bar)} detailScrollRight=${detailScroll?.right ?? "n/a"}`,
      )
    }
  }
  const topbar = metrics.rects?.[".topbar"] ?? null
  const projectChip = metrics.rects?.[".topbar .project-chip"] ?? null
  const gitChip = metrics.rects?.[".topbar .git-chip"] ?? null
  const topbarChipIssues = []
  const chipsInsideTopbar = (chip, label) => {
    if (!chip || chip.width <= 0 || chip.height <= 0) {
      topbarChipIssues.push(`${label} is not visible`)
      return
    }
    if (topbar && (chip.top < topbar.top - 1 || chip.bottom > topbar.bottom + 1)) {
      topbarChipIssues.push(
        `${label} is outside the topbar: chip=${JSON.stringify(chip)} topbar=${JSON.stringify(topbar)}`,
      )
    }
    if (chip.left < -1 || chip.right > metrics.viewport.innerWidth + 1) {
      topbarChipIssues.push(`${label} is clipped horizontally: ${JSON.stringify(chip)}`)
    }
  }
  chipsInsideTopbar(projectChip, "project chip")
  if (populated) chipsInsideTopbar(gitChip, "git chip")
  headerIssues.push(...topbarChipIssues)
  return {
    capture,
    metrics,
    pageOverflow,
    unfiltered,
    topbarChipIssues,
    headerMain,
    headerTitle,
    headerActions,
    jobActions,
    detail,
    isScrolled,
    stickyDelta,
    headerMeta,
    contextStrip,
    pipelineCard,
    actionButtons,
    titleLines,
    contextStripRightDelta,
    pipelineGap,
    headerSqueezed,
    headerIssues,
    failed: pageOverflow || unfiltered > 0 || headerSqueezed || headerIssues.length > 0,
  }
}

let exitCode = 0
let server = null
const tempRoots = []
const allCaptures = []

try {
  if (!existsSync(join(clientDir, "index.html")) || !existsSync(serverEntry)) {
    throw new Error(
      "Built Relay output is missing (dist/client or dist-electron/server.mjs). Run npm run build first, then node scripts/visual-check.mjs.",
    )
  }
  mkdirSync(outDir, { recursive: true })

  const emptyDir = await mkdtemp(join(tmpdir(), "relay-visual-empty-"))
  const emptyUpdates = await mkdtemp(join(tmpdir(), "relay-visual-updates-"))
  tempRoots.push(emptyDir, emptyUpdates)
  server = await startServer(emptyDir, emptyUpdates)
  const emptyCaptures = makeCaptures(server.baseUrl, [
    ...SIZES.map((size) => ({
      name: `empty-${size.label}`,
      path: "/",
      width: size.width,
      height: size.height,
    })),
  ])
  allCaptures.push(...emptyCaptures)
  await runCaptures(emptyCaptures)
  await stopServer(server)
  server = null

  const populatedDir = await mkdtemp(join(tmpdir(), "relay-visual-populated-"))
  const populatedUpdates = await mkdtemp(join(tmpdir(), "relay-visual-updates-"))
  tempRoots.push(populatedDir, populatedUpdates)
  seedStateFile(populatedDir)
  server = await startServer(populatedDir, populatedUpdates)
  const populatedCaptures = makeCaptures(server.baseUrl, [
    ...SIZES.map((size) => ({
      name: `populated-${size.label}`,
      path: "/",
      width: size.width,
      height: size.height,
    })),
    { name: "populated-1680x900", path: "/", width: 1680, height: 900 },
    { name: "populated-1681x900", path: "/", width: 1681, height: 900 },
    { name: "populated-scrolled-1320x880", path: "/", width: 1320, height: 880, scroll: 900 },
    { name: "populated-settings-390x844", path: "/?sheet=settings", width: 390, height: 844 },
    { name: "populated-settings-1240x800", path: "/?sheet=settings", width: 1240, height: 800 },
    { name: "populated-manual-390x844", path: "/?sheet=manual", width: 390, height: 844 },
    { name: "populated-manual-1240x800", path: "/?sheet=manual", width: 1240, height: 800 },
  ])
  allCaptures.push(...populatedCaptures)
  await runCaptures(populatedCaptures)
  await stopServer(server)
  server = null

  let failures = 0
  for (const capture of allCaptures) {
    const verdict = verdictFor(capture)
    const m = verdict.metrics
    const status = verdict.failed ? "FAIL" : "PASS"
    if (verdict.failed) failures += 1
    console.log(
      `[visual-check] ${status} ${capture.name}: viewport=${m.viewport.innerWidth}x${m.viewport.innerHeight} (requested ${m.requestedWidth}x${m.requestedHeight}) ` +
        `scrollWidth=${m.viewport.scrollWidth} clientWidth=${m.viewport.clientWidth} ` +
        `overflowElements=${m.overflowElementCount} unfiltered=${verdict.unfiltered} ` +
        `headerMain=${verdict.headerMain?.width ?? "n/a"} headerTitle=${verdict.headerTitle?.width ?? "n/a"} headerActions=${verdict.headerActions?.width ?? "n/a"} jobActions=${verdict.jobActions?.width ?? "n/a"} jobActionsTop=${verdict.jobActions?.top ?? "n/a"} detailTop=${verdict.detail?.top ?? "n/a"} stickyDelta=${verdict.stickyDelta ?? "n/a"} ` +
        `metaH=${verdict.headerMeta?.height ?? "n/a"} titleLines=${verdict.titleLines === null ? "n/a" : verdict.titleLines.toFixed(1)} ` +
        `actions=${verdict.actionButtons.length} contextRightDelta=${verdict.contextStripRightDelta ?? "n/a"} pipelineGap=${verdict.pipelineGap ?? "n/a"} png=${capture.png}`,
    )
    for (const issue of verdict.headerIssues) {
      console.log(`[visual-check]   ${issue}`)
    }
    if (verdict.failed) {
      for (const entry of (m.overflowElements ?? []).filter((item) => !item.hasOverflowAncestor).slice(0, 10)) {
        console.log(`[visual-check]   unfiltered ${entry.tag} rect=${JSON.stringify(entry.rect)} rightExcess=${entry.rightExcess} leftExcess=${entry.leftExcess}`)
      }
    }
  }
  if (failures > 0) {
    console.error(`[visual-check] ${failures} capture(s) fail the overflow or squeezed-header check`)
    exitCode = 1
  } else {
    console.log("[visual-check] all captures pass the overflow and squeezed-header checks")
  }
} catch (error) {
  exitCode = 1
  console.error(`[visual-check] ${error instanceof Error ? error.message : String(error)}`)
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
