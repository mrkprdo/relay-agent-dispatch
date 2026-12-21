import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"

const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8")

function mediaBlocks(maxWidth: number): string[] {
  const marker = `@media (max-width: ${maxWidth}px)`
  const blocks: string[] = []
  let from = 0
  while (true) {
    const start = css.indexOf(marker, from)
    if (start === -1) break
    const open = css.indexOf("{", start)
    let depth = 0
    let end = -1
    for (let i = open; i < css.length; i += 1) {
      if (css[i] === "{") depth += 1
      if (css[i] === "}") {
        depth -= 1
        if (depth === 0) {
          end = i
          break
        }
      }
    }
    assert.ok(end !== -1, `unterminated ${marker} block`)
    blocks.push(css.slice(open + 1, end))
    from = end + 1
  }
  assert.ok(blocks.length > 0, `expected ${marker} breakpoint to exist`)
  return blocks
}

function ruleBodies(blocks: string[], selector: string): string[] {
  const found: string[] = []
  for (const block of blocks) {
    let from = 0
    while (true) {
      const start = block.indexOf(selector, from)
      if (start === -1) break
      const next = block[start + selector.length]
      if (next !== undefined && /[A-Za-z0-9_-]/.test(next)) {
        from = start + selector.length
        continue
      }
      const open = block.indexOf("{", start)
      const close = open === -1 ? -1 : block.indexOf("}", open)
      assert.ok(open !== -1 && close !== -1, `unterminated ${selector} rule`)
      found.push(block.slice(open + 1, close))
      from = close + 1
    }
  }
  assert.ok(found.length > 0, `expected ${selector} rule in breakpoint`)
  return found
}

function hasDecl(body: string, prop: string, value: string): boolean {
  return body
    .split(";")
    .map((part) => part.trim())
    .includes(`${prop}: ${value}`)
}

test("narrow desktop breakpoint stacks the job header", () => {
  const blocks = mediaBlocks(1680)
  const header = ruleBodies(blocks, ".job-header")
  assert.ok(
    header.some((body) => hasDecl(body, "flex-direction", "column")),
    "header must stack vertically",
  )

  const main = ruleBodies(blocks, ".job-header__main")
  assert.ok(
    main.some((body) => hasDecl(body, "width", "100%")),
    "header main must take full width",
  )
  assert.ok(
    main.some((body) => hasDecl(body, "min-width", "0")),
    "header main must be allowed to shrink",
  )

  const actions = ruleBodies(blocks, ".job-header__actions")
  assert.ok(
    actions.some((body) => hasDecl(body, "width", "100%")),
    "actions must take full width",
  )
  assert.ok(
    actions.some((body) => hasDecl(body, "flex-wrap", "wrap")),
    "actions must wrap instead of squeezing the title",
  )
})

test("Electron default 1320px width stacks the job header instead of squeezing the title", () => {
  const widths = [
    ...new Set(
      [...css.matchAll(/@media \(max-width: (\d+)px\)/g)].map((match) => Number(match[1])),
    ),
  ]
  const stackingWidths = widths.filter((width) =>
    mediaBlocks(width).some((block) => /\.job-header\s*\{[^}]*flex-direction:\s*column/.test(block)),
  )
  assert.ok(
    stackingWidths.some((width) => width >= 1320),
    `a stacking breakpoint at or above the 1320px Electron default must exist: ${stackingWidths.join(", ")}`,
  )
  assert.ok(
    stackingWidths.every((width) => width < 1920),
    `stacking must not apply at maximized 1920px widths: ${stackingWidths.join(", ")}`,
  )
  const blocks = mediaBlocks(1680)
  const main = ruleBodies(blocks, ".job-header__main")
  assert.ok(
    main.some((body) => hasDecl(body, "flex", "0 1 auto")),
    "stacked header main must size to its content height",
  )
})

test("visual harness sweeps startup, breakpoint and maximized widths", () => {
  const harness = readFileSync(new URL("../scripts/visual-check.mjs", import.meta.url), "utf8")
  for (const size of ["920x620", "1240x800", "1320x880", "1680x900", "1681x900", "1920x1080"]) {
    assert.ok(harness.includes(size), `visual harness must capture ${size}`)
  }
  assert.ok(harness.includes(".track-card"), "visual harness must measure the pipeline card")
  assert.ok(harness.includes("headerActionButtons"), "visual harness must measure every header action")
  assert.ok(
    harness.includes("delete env.ELECTRON_RUN_AS_NODE"),
    "visual harness must launch the capture app outside Node mode",
  )
})

test("narrow desktop breakpoint bounds the job title", () => {
  const blocks = mediaBlocks(1680)
  const titles = ruleBodies(blocks, ".job-header__title")
  assert.ok(
    titles.some(
      (body) =>
        hasDecl(body, "max-width", "100%") ||
        hasDecl(body, "max-width", "none") ||
        /max-width:\s*min\([^;]*100%[^;]*\)/.test(body),
    ),
    "title must not be capped at a narrow ch width",
  )
  const sizes = titles.flatMap((body) =>
    [...body.matchAll(/font-size:[^;]*?([\d.]+)rem/g)].map((match) => Number(match[1])),
  )
  assert.ok(sizes.length > 0, "title must have a bounded font-size")
  assert.ok(
    sizes.every((size) => size <= 2),
    `title font-size exceeds 2rem: ${sizes.join(", ")}`,
  )
})

test("narrow desktop breakpoint hardens against horizontal overflow", () => {
  const blocks = mediaBlocks(1680)
  const metas = ruleBodies(blocks, ".job-header__meta")
  assert.ok(
    metas.some((body) => hasDecl(body, "flex-wrap", "wrap")),
    "header meta must wrap",
  )
  const scrolls = ruleBodies(blocks, ".detail__scroll")
  assert.ok(
    scrolls.some(
      (body) => hasDecl(body, "overflow-x", "clip") || hasDecl(body, "overflow-x", "hidden"),
    ),
    "detail scroll must clip horizontal overflow",
  )
})

test("base job title stays fluid outside breakpoints", () => {
  const firstMedia = css.indexOf("@media (max-width")
  const base = css.slice(0, firstMedia)
  const titles = ruleBodies([base], ".job-header__title")
  assert.ok(
    titles.some((body) => body.includes("100%")),
    "base title max-width must allow full width instead of a narrow ch cap",
  )
  assert.ok(
    titles.some((body) => body.includes("clamp(")),
    "base title font-size must scale fluidly instead of a fixed large size",
  )
})

test("wide desktop header row and mobile breakpoints are unchanged", () => {
  const firstMedia = css.indexOf("@media (max-width")
  const base = css.slice(0, firstMedia)
  const header = ruleBodies([base], ".job-header")
  assert.ok(
    header.some((body) => hasDecl(body, "display", "flex")),
    "base header must stay a flex row",
  )
  assert.ok(
    header.every((body) => !body.includes("flex-direction")),
    "base header must not set flex-direction",
  )
  assert.ok(
    header.some((body) => hasDecl(body, "flex-wrap", "wrap")),
    "base header must wrap actions below the title instead of starving it",
  )
  const main = ruleBodies([base], ".job-header__main")
  assert.ok(
    main.some((body) => hasDecl(body, "flex", "1 1 340px")),
    "base header main must keep a 340px flex basis",
  )
  assert.ok(
    main.some((body) => hasDecl(body, "min-width", "min(340px, 100%)")),
    "base header main must keep a 340px minimum that still fits narrow viewports",
  )

  const mobile = mediaBlocks(860)
  assert.ok(
    mobile.some((block) => block.includes(".job-header")),
    "860px mobile header rules must remain",
  )
  const small = mediaBlocks(560)
  assert.ok(
    small.some((block) => block.includes(".job-header__actions")),
    "560px mobile action rules must remain",
  )
})

test("fab still clears the terminal bar and toasts sit below the topbar at the upper right", () => {
  const fab = ruleBodies([css], ".fab")
  assert.ok(
    fab.some((body) =>
      hasDecl(body, "bottom", "calc(24px + var(--terminal-dock-offset, 0px))"),
    ),
    "base fab bottom must ride on --terminal-dock-offset",
  )

  const toasts = ruleBodies([css], ".toasts")
  assert.ok(
    toasts.some((body) => hasDecl(body, "top", "calc(64px + 12px)")),
    "base toasts top must sit just below the 64px topbar",
  )
  assert.ok(
    toasts.some((body) => hasDecl(body, "right", "16px")),
    "base toasts must sit at the upper right corner",
  )
  assert.ok(
    toasts.every((body) => !body.includes("bottom:")),
    "toasts must not use a bottom offset",
  )

  const bar = ruleBodies([css], ".terminal-bar")
  assert.ok(
    bar.some((body) => hasDecl(body, "height", "26px")),
    "terminal bar height must be 26px",
  )

  const app = readFileSync(new URL("./App.tsx", import.meta.url), "utf8")
  const barHeight = app.match(/TERMINAL_BAR_HEIGHT\s*=\s*(\d+)/)
  assert.ok(barHeight, "App.tsx must define TERMINAL_BAR_HEIGHT")
  assert.equal(Number(barHeight[1]), 26, "closed offset must equal the 26px bar height")
  assert.ok(
    app.includes("${TERMINAL_BAR_HEIGHT}px"),
    "closed --terminal-dock-offset must use the bar height",
  )
  assert.ok(
    app.includes("terminalHeight + TERMINAL_BAR_HEIGHT"),
    "open --terminal-dock-offset must stay terminalHeight + bar height",
  )

  const mobile = mediaBlocks(860)
  const mobileFab = ruleBodies(mobile, ".fab")
  assert.ok(
    mobileFab.some((body) => hasDecl(body, "display", "none")),
    "860px breakpoint must keep .fab hidden",
  )
})

test("D1: job title and body copy wrap long no-space tokens instead of clipping", () => {
  const selectors = [
    ".job-header__title",
    ".body-copy",
    ".brief",
    ".plan-context__text",
    ".subtask__instructions",
  ]
  for (const selector of selectors) {
    const bodies = ruleBodies([css], selector)
    assert.ok(
      bodies.some((body) => hasDecl(body, "overflow-wrap", "anywhere")),
      `${selector} must break long no-space tokens`,
    )
  }
})

test("D2: small-screen side cards shrink via minmax grid and min-width 0 chain at 860px", () => {
  const mobile = mediaBlocks(860)
  const side = ruleBodies(mobile, ".job-grid__side")
  assert.ok(
    side.some((body) => hasDecl(body, "display", "grid")),
    "side cards must use a shrinkable grid at 860px",
  )
  assert.ok(
    side.some((body) => hasDecl(body, "grid-template-columns", "minmax(0, 1fr)")),
    "side card column must allow shrink below min-content",
  )
  const chain = [".card", ".job-grid", ".job-grid__side", ".usage-list", ".usage-row"]
  for (const selector of chain) {
    const bodies = ruleBodies([css], selector)
    assert.ok(
      bodies.some((body) => hasDecl(body, "min-width", "0")),
      `${selector} must be allowed to shrink below min-content`,
    )
  }
})

test("D3: file chips stay within their card at small widths", () => {
  const bodies = ruleBodies([css], ".file-chip")
  assert.ok(
    bodies.some((body) => hasDecl(body, "max-width", "100%")),
    "file chips must not exceed their container",
  )
  assert.ok(
    bodies.some((body) => hasDecl(body, "min-width", "0")),
    "file chips must be allowed to shrink",
  )
  assert.ok(
    bodies.some((body) => hasDecl(body, "overflow-wrap", "anywhere")),
    "file chips must break long path segments",
  )
})

test("D4: project and git chips share the second topbar row at 860px", () => {
  const mobile = mediaBlocks(860)
  const topbar = ruleBodies(mobile, ".topbar")
  assert.ok(
    topbar.some((body) => hasDecl(body, "flex-wrap", "wrap")),
    "topbar must wrap at 860px",
  )
  const project = ruleBodies(mobile, ".project-chip")
  assert.ok(
    project.some((body) => hasDecl(body, "order", "3")),
    "project chip must sit on the shared second row",
  )
  assert.ok(
    project.some((body) => hasDecl(body, "flex", "1 1 auto")),
    "project chip must flex and truncate on the shared row",
  )
  assert.ok(
    project.some((body) => hasDecl(body, "min-width", "0")),
    "project chip must be allowed to shrink below its label",
  )
  const git = ruleBodies(mobile, ".git-chip")
  assert.ok(
    git.some((body) => hasDecl(body, "order", "3")),
    "git chip must share the second row instead of owning it",
  )
  assert.ok(
    git.some((body) => hasDecl(body, "min-width", "0")),
    "git chip must be allowed to shrink on the shared row",
  )
})

test("D4b: the desktop density topbar height does not override the wrapped mobile topbar", () => {
  const base = css.slice(0, css.indexOf("@media"))
  assert.ok(
    !ruleBodies([base], ".topbar").some((body) => hasDecl(body, "height", "44px")),
    "base topbar density must not fix height on mobile",
  )
  const desktopDensity = css.slice(css.indexOf("/* Density pass:"))
  const scopedAt = desktopDensity.indexOf("@media (min-width: 861px)")
  const unscopedDensity = scopedAt === -1 ? desktopDensity : desktopDensity.slice(0, scopedAt)
  const topbarRules = ruleBodies([unscopedDensity], ".topbar")
  assert.ok(
    topbarRules.every((body) => !hasDecl(body, "height", "44px")),
    "unscoped density topbar rule must not set height",
  )
  assert.match(
    css,
    /@media \(min-width: 861px\) \{\s*\.topbar \{ height: 44px; \}\s*\}/,
    "desktop topbar height must be scoped above the mobile breakpoint",
  )
})

test("D5: terminal dock stays pinned to the viewport bottom at 860px and toasts clear the wrapped topbar at 860px and 560px", () => {
  const mobile = mediaBlocks(860)
  const dock = ruleBodies(mobile, ".terminal-dock")
  assert.ok(
    dock.some((body) => hasDecl(body, "position", "sticky")),
    "terminal dock must stay visible at the viewport bottom on small screens",
  )
  assert.ok(
    dock.some((body) => hasDecl(body, "bottom", "0")),
    "terminal dock must stick to the viewport bottom",
  )
  const mobileToasts = ruleBodies(mobile, ".toasts")
  assert.ok(
    mobileToasts.some((body) => hasDecl(body, "top", "calc(114px + 12px)")),
    "toasts top must clear the wrapped topbar at 860px",
  )
  assert.ok(
    mobileToasts.every((body) => !body.includes("bottom:")),
    "toasts must not use a bottom offset at 860px",
  )
  const small = mediaBlocks(560)
  const toasts = ruleBodies(small, ".toasts")
  assert.ok(
    toasts.some((body) => hasDecl(body, "top", "calc(108px + 12px)")),
    "toasts top must clear the wrapped topbar at 560px",
  )
  assert.ok(
    toasts.every((body) => !body.includes("bottom:")),
    "toasts must not use a bottom offset at 560px",
  )
})

test("D6: 1100px block only refines the title and dead fab rules are removed", () => {
  const blocks1100 = mediaBlocks(1100)
  const titles = ruleBodies(blocks1100, ".job-header__title")
  assert.ok(
    titles.some((body) => hasDecl(body, "font-size", "1.7rem")),
    "1100px block must keep the flat title size refinement",
  )
  for (const selector of [
    ".job-header__actions",
    ".job-header__main",
    ".job-header__meta",
    ".job-header__chips",
    ".detail__scroll",
  ]) {
    assert.ok(
      blocks1100.every((block) => !block.includes(selector)),
      `1100px block must not duplicate the 1680px ${selector} rules`,
    )
  }
  const mobile = mediaBlocks(860)
  const fab = ruleBodies(mobile, ".fab")
  assert.ok(
    fab.some((body) => hasDecl(body, "display", "none")),
    "860px breakpoint must keep .fab hidden",
  )
  assert.ok(
    fab.every((body) => !body.includes("18px")),
    "dead 860px fab offset rules must stay removed",
  )
  assert.equal(mediaBlocks(1080).length, 1, "1080px rules must live in one consolidated block")
  assert.equal(mediaBlocks(860).length, 1, "860px rules must live in one consolidated block")
  assert.equal(mediaBlocks(560).length, 1, "560px rules must live in one consolidated block")
  const small = mediaBlocks(560)
  assert.ok(
    small.every((block) => !block.includes(".fab")),
    "560px block must not resurrect dead fab sizing",
  )
  assert.ok(
    small.some((block) => block.includes(".git-chip")),
    "560px git chip rules must live in the main 560px block",
  )
  assert.ok(
    small.some((block) => block.includes(".terminal-head__statuslabel")),
    "560px terminal head rules must live in the main 560px block",
  )
})

test("D7: desktop shell keeps its 920px minimum so small layouts are browser-only", () => {
  const main = readFileSync(new URL("../electron/main.ts", import.meta.url), "utf8")
  assert.ok(main.includes("minWidth: 920"), "desktop shell minimum width must stay 920px")
  assert.ok(main.includes("minHeight: 620"), "desktop shell minimum height must stay 620px")
})

test("D8: maximized detail content is capped and centered and the empty state stays capped", () => {
  assert.ok(css.includes("--content-max: 1440px"), "content cap token must stay 1440px")
  const firstMedia = css.indexOf("@media (max-width")
  const base = css.slice(0, firstMedia)
  const scrolls = ruleBodies([base], ".detail__scroll")
  assert.ok(
    scrolls.some((body) => hasDecl(body, "max-width", "var(--content-max)")),
    "detail content must stay capped at maximized widths",
  )
  assert.ok(
    scrolls.some((body) => hasDecl(body, "margin", "0 auto")),
    "detail content must stay centered under the cap",
  )
  const empty = ruleBodies([base], ".empty")
  assert.ok(
    empty.some((body) => hasDecl(body, "max-width", "1240px")),
    "empty state must stay capped at maximized widths",
  )
  assert.ok(
    empty.some((body) => hasDecl(body, "margin", "0 auto")),
    "empty state must stay centered under its cap",
  )
})

test("sticky job actions bar sticks to the top of the detail scroller", () => {
  const firstMedia = css.indexOf("@media (max-width")
  const base = css.slice(0, firstMedia)
  const actions = ruleBodies([base], ".job-actions")
  assert.ok(
    actions.some((body) => hasDecl(body, "position", "sticky")),
    "job actions must stick while the session is scrolled",
  )
  assert.ok(
    actions.some((body) => hasDecl(body, "top", "12px")),
    "job actions must stick below the top of the detail scroller",
  )
  assert.ok(
    actions.some((body) => hasDecl(body, "z-index", "30")),
    "job actions must layer above scrolled content and below sheets",
  )
  assert.ok(
    actions.some((body) =>
      hasDecl(
        body,
        "background",
        "color-mix(in srgb, var(--md-sys-color-surface-container-lowest) 94%, transparent)",
      ),
    ),
    "job actions must keep an opaque bar background while stuck",
  )
  assert.ok(
    actions.some((body) => hasDecl(body, "padding", "8px 10px")),
    "job actions must keep bar padding while stuck",
  )
})

test("860px and 560px rules let sticky job actions wrap so every button stays visible", () => {
  const mobile = mediaBlocks(860)
  const actions = ruleBodies(mobile, ".job-header__actions")
  assert.ok(
    actions.some((body) => hasDecl(body, "flex-wrap", "wrap")),
    "job actions must wrap at 860px instead of hiding buttons off-screen",
  )
  assert.ok(
    actions.some((body) => hasDecl(body, "overflow-x", "visible")),
    "job actions must not clip or hide wrapped buttons at 860px",
  )
  const stuck = ruleBodies(mobile, ".job-actions")
  assert.ok(
    stuck.some((body) => hasDecl(body, "top", "8px")),
    "job actions must stick closer to the top at 860px",
  )

  const small = mediaBlocks(560)
  const smallActions = ruleBodies(small, ".job-header__actions")
  assert.ok(
    smallActions.some((body) => hasDecl(body, "display", "flex")),
    "job actions must stay a flex row at 560px instead of a stacked grid",
  )
  assert.ok(
    smallActions.some((body) => hasDecl(body, "flex-wrap", "wrap")),
    "job actions must wrap at 560px",
  )
  assert.ok(
    smallActions.every((body) => !body.includes("grid-template-columns")),
    "job actions must not stack into a single-column grid at 560px",
  )
})

test("TaskDetail renders exactly one job actions bar after the job header", () => {
  const source = readFileSync(new URL("./components/TaskDetail.tsx", import.meta.url), "utf8")
  assert.equal(
    (source.match(/job-header__actions/g) ?? []).length,
    1,
    "exactly one job actions bar must exist for the visual harness",
  )
  const headerOpen = source.indexOf('<header className="job-header">')
  const headerClose = source.indexOf("</header>", headerOpen)
  const actionsIndex = source.indexOf("job-header__actions job-actions")
  assert.ok(headerOpen !== -1 && headerClose !== -1, "job header must exist")
  assert.ok(actionsIndex !== -1, "job actions must carry both classes")
  assert.ok(
    actionsIndex > headerClose,
    "job actions must be a direct child of the detail scroller after the header",
  )
  assert.ok(
    !source.slice(headerOpen, headerClose).includes("job-header__actions"),
    "job actions must not stay inside the job header",
  )
  assert.ok(source.includes("showJobActions"), "job actions must keep the empty-bar guard")

  const actionsEnd = source.indexOf("{transcriptError ?", actionsIndex)
  assert.ok(actionsEnd !== -1, "job actions must end before the transcript error")
  const actionsBlock = source.slice(actionsIndex, actionsEnd)
  const actionLines = actionsBlock.split("\n").map((line) => line.trim())
  for (const label of [
    "Download transcript",
    "Run now",
    "Cancel job",
    "Follow up",
    "Fork job",
    "Retry in queue",
    "Retry now",
  ]) {
    assert.equal(
      actionLines.filter((line) => line === label || line.includes(`"${label}"`)).length,
      1,
      `${label} must appear exactly once in the job actions`,
    )
  }
  assert.ok(
    actionsBlock.includes('aria-label="Delete job"'),
    "delete action must stay in the job actions",
  )
  assert.equal(
    (source.match(/docs="job-detail"/g) ?? []).length,
    0,
    "job-detail DocsButton must stay removed from TaskDetail",
  )
  assert.equal(
    (source.match(/docs="follow-up-retry-fork"/g) ?? []).length,
    1,
    "follow-up-retry-fork DocsButton must appear exactly once in TaskDetail",
  )
})

test("context strip sits next to the harness transcript chip inside the job header", () => {
  const source = readFileSync(new URL("./components/TaskDetail.tsx", import.meta.url), "utf8")
  assert.equal(
    (source.match(/className="context-strip"/g) ?? []).length,
    1,
    "exactly one context strip must exist in TaskDetail",
  )
  assert.equal(
    (source.match(/onClick=\{onRescan\}/g) ?? []).length,
    1,
    "exactly one Rescan button must exist in TaskDetail",
  )
  const headerOpen = source.indexOf('<header className="job-header">')
  const headerClose = source.indexOf("</header>", headerOpen)
  const harnessIndex = source.indexOf("Harness transcript")
  const contextIndex = source.indexOf('className="context-strip"')
  const actionsIndex = source.indexOf("job-header__actions job-actions")
  assert.ok(headerOpen !== -1 && headerClose !== -1, "job header must exist")
  assert.ok(harnessIndex !== -1, "harness transcript chip must exist")
  assert.ok(contextIndex !== -1, "context strip must exist")
  assert.ok(actionsIndex !== -1, "job actions must exist")
  assert.ok(harnessIndex < contextIndex, "context strip must follow the harness transcript chip")
  assert.ok(contextIndex < headerClose, "context strip must stay inside the job header")
  assert.ok(contextIndex < actionsIndex, "context strip must not sit below the job actions bar")
})

test("base context strip right-aligns beside the header chips and can shrink", () => {
  const firstMedia = css.indexOf("@media (max-width")
  const base = css.slice(0, firstMedia)
  const strip = ruleBodies([base], ".context-strip")
  assert.ok(
    strip.some((body) => hasDecl(body, "margin-left", "auto")),
    "base context strip must right-align via margin-left auto",
  )
  assert.ok(
    strip.some((body) => hasDecl(body, "min-width", "0")),
    "base context strip must be allowed to shrink",
  )
  assert.ok(
    strip.some((body) => hasDecl(body, "max-width", "100%")),
    "base context strip must not exceed the chips row",
  )
  assert.ok(
    strip.some((body) => hasDecl(body, "justify-content", "flex-end")),
    "base context strip content must hug the right edge",
  )
  assert.ok(
    strip.some((body) => hasDecl(body, "flex", "0 1 auto")),
    "base context strip must size to its content while staying shrinkable",
  )
  assert.ok(
    strip.some((body) => hasDecl(body, "flex", "0 0 auto")),
    "context strip icon and Rescan button must not be squished",
  )

  const text = ruleBodies([base], ".context-strip__text")
  assert.ok(
    text.some((body) => hasDecl(body, "flex", "0 1 auto")),
    "context strip text must hug its content and shrink when needed",
  )
  assert.ok(
    text.some((body) => hasDecl(body, "min-width", "0")),
    "context strip text must be allowed to shrink below its content",
  )

  const error = ruleBodies([base], ".context-strip__error")
  assert.ok(
    error.some((body) => hasDecl(body, "min-width", "0")),
    "context strip error must be allowed to shrink",
  )
  assert.ok(
    error.some((body) => hasDecl(body, "overflow-wrap", "anywhere")),
    "context strip error must wrap long project errors instead of overflowing",
  )
})

test("860px and 560px context strip wraps full-width yet stays right-aligned and visible", () => {
  const mobile = mediaBlocks(860)
  const mobileStrip = ruleBodies(mobile, ".context-strip")
  assert.ok(
    mobileStrip.some((body) => hasDecl(body, "flex", "1 1 100%")),
    "860px context strip must drop to its own full-width line below the chips",
  )
  assert.ok(
    mobileStrip.some((body) => hasDecl(body, "justify-content", "flex-end")),
    "860px context strip must stay right-aligned on its own line",
  )
  assert.ok(
    mobileStrip.some((body) => hasDecl(body, "flex-wrap", "wrap")),
    "860px context strip must wrap its error below the text",
  )
  assert.ok(
    mobileStrip.every((body) => !hasDecl(body, "display", "none")),
    "860px context strip must never be hidden",
  )
  const mobileError = ruleBodies(mobile, ".context-strip__error")
  assert.ok(
    mobileError.some((body) => hasDecl(body, "flex-basis", "100%")),
    "860px context strip error must take its own line",
  )
  assert.ok(
    mobileError.some((body) => hasDecl(body, "overflow-wrap", "anywhere")),
    "860px context strip error must wrap long text",
  )

  const small = mediaBlocks(560)
  const smallStrip = ruleBodies(small, ".context-strip")
  assert.ok(
    smallStrip.some((body) => hasDecl(body, "flex", "1 1 100%")),
    "560px context strip must take the full width of its own line",
  )
  assert.ok(
    smallStrip.some((body) => hasDecl(body, "justify-content", "flex-end")),
    "560px context strip must stay right-aligned",
  )
  assert.ok(
    smallStrip.some((body) => hasDecl(body, "flex-wrap", "wrap")),
    "560px context strip must wrap instead of overflowing",
  )
  assert.ok(
    smallStrip.some((body) => hasDecl(body, "max-width", "100%")),
    "560px context strip must stay within the viewport",
  )
  assert.ok(
    smallStrip.every((body) => !hasDecl(body, "display", "none")),
    "560px context strip must never be hidden",
  )

  const smallText = ruleBodies(small, ".context-strip__text")
  assert.ok(
    smallText.some((body) => hasDecl(body, "flex", "1 1 auto")),
    "560px context strip text must shrink and wrap within the strip",
  )
  assert.ok(
    smallText.some((body) => hasDecl(body, "min-width", "0")),
    "560px context strip text must be allowed to shrink",
  )

  const smallError = ruleBodies(small, ".context-strip__error")
  assert.ok(
    smallError.some((body) => hasDecl(body, "flex-basis", "100%")),
    "560px context strip error must take its own line",
  )
  assert.ok(
    smallError.some((body) => hasDecl(body, "text-align", "right")),
    "560px context strip error must stay right-aligned on its own line",
  )
  assert.ok(
    smallError.some((body) => hasDecl(body, "overflow-wrap", "anywhere")),
    "560px context strip error must wrap long text",
  )

  const smallButtons = ruleBodies(small, ".context-strip .button")
  assert.ok(
    smallButtons.some((body) => hasDecl(body, "flex", "0 0 auto")),
    "560px Rescan button must keep its natural width and stay visible",
  )
})

test("queue job cards have no fixed height with a one-line ellipsis title and nowrap meta", () => {
  const firstMedia = css.indexOf("@media (max-width")
  const base = css.slice(0, firstMedia)
  const cards = ruleBodies([base], ".job-card")
  assert.ok(
    cards.every((body) => !hasDecl(body, "height", "78px")),
    "base job card must not be fixed at 78px",
  )
  assert.ok(
    cards.every((body) => !/(^|[\s;])height\s*:/.test(body)),
    "base job card must not declare a height",
  )
  const allCards = ruleBodies([css], ".job-card")
  assert.ok(
    allCards.every((body) => !/(^|[\s;-])(min-)?height\s*:/.test(body)),
    "job card must not declare a height or min-height at any breakpoint",
  )
  assert.ok(
    cards.some((body) => hasDecl(body, "flex", "0 0 auto")),
    "base job card must not shrink in the scrolling queue list",
  )
  const titles = ruleBodies([base], ".job-card__title")
  assert.ok(
    titles.some((body) => hasDecl(body, "white-space", "nowrap")),
    "job card title must stay on one line at rest",
  )
  assert.ok(
    titles.some((body) => hasDecl(body, "text-overflow", "ellipsis")),
    "job card title must ellipsize at rest",
  )
  assert.ok(
    titles.every((body) => !hasDecl(body, "-webkit-line-clamp", "2")),
    "job card title must not keep the two-line clamp",
  )
  const metas = ruleBodies([base], ".job-card__meta")
  assert.ok(
    metas.some((body) => hasDecl(body, "flex-wrap", "nowrap")),
    "job card meta must stay on one line",
  )
})

test("hovered or focused queue job cards scroll the title horizontally", () => {
  const hoveredCards = ruleBodies([css], ".job-card:hover")
  assert.ok(
    hoveredCards.every((body) => !hasDecl(body, "height", "auto")),
    "hovered job card must not grow to fit the full title",
  )
  assert.ok(
    hoveredCards.every((body) => !/(^|[\s;])height\s*:/.test(body)),
    "hovered job card must not declare a height",
  )
  const hoveredTitles = ruleBodies([css], ".job-card:hover .job-card__title")
  assert.ok(
    hoveredTitles.some((body) => hasDecl(body, "overflow-x", "auto")),
    "hovered job card title must scroll horizontally",
  )
  assert.ok(
    hoveredTitles.some((body) => hasDecl(body, "overflow-y", "hidden")),
    "hovered job card title must hide vertical overflow",
  )
  assert.ok(
    hoveredTitles.some((body) => hasDecl(body, "white-space", "nowrap")),
    "hovered job card title must stay on one line",
  )
  assert.ok(
    hoveredTitles.some((body) => hasDecl(body, "text-overflow", "clip")),
    "hovered job card title must clip instead of ellipsize",
  )
  assert.ok(
    hoveredTitles.some((body) => hasDecl(body, "scrollbar-width", "none")),
    "hovered job card title must hide the scrollbar",
  )
  assert.ok(
    hoveredTitles.every((body) => !hasDecl(body, "white-space", "normal")),
    "hovered job card title must not wrap",
  )
  assert.ok(
    hoveredTitles.every((body) => !hasDecl(body, "overflow-wrap", "anywhere")),
    "hovered job card title must not break long no-space tokens",
  )
  const focusedTitles = ruleBodies([css], ".job-card:focus-within .job-card__title")
  assert.ok(
    focusedTitles.some((body) => hasDecl(body, "overflow-x", "auto")),
    "focused job card title must scroll horizontally",
  )
  assert.ok(
    focusedTitles.some((body) => hasDecl(body, "overflow-y", "hidden")),
    "focused job card title must hide vertical overflow",
  )
  assert.ok(
    focusedTitles.some((body) => hasDecl(body, "white-space", "nowrap")),
    "focused job card title must stay on one line",
  )
  assert.ok(
    focusedTitles.some((body) => hasDecl(body, "text-overflow", "clip")),
    "focused job card title must clip instead of ellipsize",
  )
  assert.ok(
    focusedTitles.some((body) => hasDecl(body, "scrollbar-width", "none")),
    "focused job card title must hide the scrollbar",
  )
  assert.ok(
    focusedTitles.every((body) => !hasDecl(body, "white-space", "normal")),
    "focused job card title must not wrap",
  )
  assert.ok(
    focusedTitles.every((body) => !hasDecl(body, "overflow-wrap", "anywhere")),
    "focused job card title must not break long no-space tokens",
  )
  const scrollbars = ruleBodies([css], ".job-card__title::-webkit-scrollbar")
  assert.ok(
    scrollbars.some((body) => hasDecl(body, "display", "none")),
    "hovered or focused job card title must hide the webkit scrollbar",
  )
  const focusedCards = ruleBodies([css], ".job-card:focus-within")
  assert.ok(
    focusedCards.every((body) => !hasDecl(body, "height", "auto")),
    "focused job card must not grow to fit the full title",
  )
  assert.ok(
    focusedCards.every((body) => !/(^|[\s;])height\s*:/.test(body)),
    "focused job card must not declare a height",
  )
})

test("small-screen queue job cards have no fixed height for their smaller padding", () => {
  const small = mediaBlocks(560)
  const cards = ruleBodies(small, ".job-card")
  assert.ok(
    cards.every((body) => !hasDecl(body, "height", "74px")),
    "560px job card must not be fixed at 74px",
  )
  assert.ok(
    cards.every((body) => !/(^|[\s;])height\s*:/.test(body)),
    "560px job card must not declare a height",
  )
  assert.ok(
    cards.some((body) => hasDecl(body, "flex", "0 0 auto")),
    "560px job card must not shrink in the scrolling queue list",
  )
  assert.ok(
    cards.some((body) => hasDecl(body, "padding", "10px")),
    "560px job card must keep the smaller padding",
  )
})

test("D9: delete icon-button aligns right when header actions wrap at 1680px and resets at 560px", () => {
  const narrow = mediaBlocks(1680)
  const narrowButton = ruleBodies(narrow, ".job-header__actions .icon-button")
  assert.ok(
    narrowButton.some((body) => hasDecl(body, "margin-left", "auto")),
    "wrapped delete button must align to the right edge",
  )
  const small = mediaBlocks(560)
  const smallButton = ruleBodies(small, ".job-header__actions .icon-button")
  assert.ok(
    smallButton.some((body) => hasDecl(body, "margin-left", "0")),
    "delete button must reset in the nowrap 560px row",
  )
  assert.ok(
    smallButton.some((body) => hasDecl(body, "justify-self", "start")),
    "delete button must keep start alignment at 560px",
  )
})

test("manual dialog is 60vw wide on desktop, floored at 640px, and full-width at 860px", () => {
  const firstMedia = css.indexOf("@media (max-width")
  const base = css.slice(0, firstMedia)
  const xl = ruleBodies([base], ".sheet--dialog.sheet--xl")
  assert.ok(
    xl.some((body) => hasDecl(body, "width", "min(max(60vw, 640px), calc(100vw - 32px))")),
    "base xl dialog must be 60vw with a 640px floor capped at the viewport gutter",
  )
  const lg = ruleBodies([base], ".sheet--dialog.sheet--lg")
  assert.ok(
    lg.some((body) => hasDecl(body, "width", "min(640px, calc(100vw - 32px))")),
    "base lg dialog must keep its 640px width for other dialogs",
  )
  const mobile = mediaBlocks(860)
  const mobileXl = ruleBodies(mobile, ".sheet--dialog.sheet--xl")
  assert.ok(
    mobileXl.some((body) => hasDecl(body, "width", "100%")),
    "860px xl dialog must take full width like lg",
  )
  const manual = readFileSync(new URL("./components/ManualSheet.tsx", import.meta.url), "utf8")
  assert.ok(manual.includes('size="xl"'), "manual must use the xl sheet size")
})

test("circular icon buttons keep a square hit area with the circle on a pseudo-element", () => {
  const firstMedia = css.indexOf("@media (max-width")
  const base = css.slice(0, firstMedia)
  const iconButton = ruleBodies([base], ".icon-button")
  assert.ok(
    iconButton.some(
      (body) => hasDecl(body, "width", "44px") && !body.includes("border-radius"),
    ),
    "icon-button itself must carry no border-radius so the full 44px box stays clickable",
  )
  const circle = ruleBodies([base], ".icon-button::before")
  assert.ok(
    circle.some((body) => hasDecl(body, "border-radius", "var(--md-sys-shape-corner-full)")),
    "icon-button circle must be drawn on ::before",
  )
  assert.ok(
    circle.some((body) => hasDecl(body, "position", "absolute")),
    "icon-button circle must be positioned on ::before",
  )
  const activeCircle = ruleBodies([base], ".icon-button:active::before")
  assert.ok(
    activeCircle.some((body) => hasDecl(body, "transform", "scale(0.94)")),
    "press shrink must apply to ::before so it cannot move the hit area off the cursor",
  )
  assert.ok(
    !base.includes(".icon-button:active {"),
    "icon-button itself must not scale on :active",
  )
  const focusCircle = ruleBodies([base], ".icon-button:focus-visible::before")
  assert.ok(
    focusCircle.some((body) => body.includes("box-shadow: inset 0 0 0 3px")),
    "icon-button focus ring must be drawn on ::before",
  )
  const windowClose = ruleBodies([base], ".topbar .icon-button.window-control--close:hover::before")
  assert.ok(
    windowClose.some((body) => hasDecl(body, "background", "#e81123")),
    "window close hover red must be drawn on ::before",
  )
  const toastClose = ruleBodies([base], ".toast__close")
  assert.ok(
    toastClose.some(
      (body) => hasDecl(body, "width", "32px") && !body.includes("border-radius"),
    ),
    "toast close must carry no border-radius so its full box stays clickable",
  )
  const toastCircle = ruleBodies([base], ".toast__close::before")
  assert.ok(
    toastCircle.some((body) => hasDecl(body, "border-radius", "var(--md-sys-shape-corner-full)")),
    "toast close circle must be drawn on ::before",
  )
})

test("job diff popup lays out the file list beside a scrolling pane", () => {
  const firstMedia = css.indexOf("@media (max-width")
  const base = css.slice(0, firstMedia)
  const layout = ruleBodies([base], ".job-diff-layout")
  assert.ok(
    layout.some((body) => hasDecl(body, "display", "grid")),
    "job diff layout must be a grid",
  )
  assert.ok(
    layout.some((body) => hasDecl(body, "grid-template-columns", "280px minmax(0, 1fr)")),
    "job diff layout must keep a 280px file list beside a shrinkable pane",
  )
  assert.ok(
    layout.some((body) => hasDecl(body, "min-height", "0")),
    "job diff layout must be allowed to shrink",
  )
  const list = ruleBodies([base], ".job-diff-file-list")
  assert.ok(
    list.some((body) => hasDecl(body, "overflow-y", "auto")),
    "job diff file list must scroll internally",
  )
  const pane = ruleBodies([base], ".job-diff-pane")
  assert.ok(
    pane.some((body) => hasDecl(body, "min-width", "0")),
    "job diff pane must be allowed to shrink",
  )
  assert.ok(
    pane.some((body) => hasDecl(body, "overflow", "hidden")),
    "job diff pane must clip to its scrolling split and unified views",
  )
  const split = ruleBodies([base], ".job-diff-split")
  assert.ok(
    split.some((body) => hasDecl(body, "overflow-x", "auto")),
    "job diff split view must scroll horizontally for long lines",
  )
  assert.ok(
    split.some((body) => hasDecl(body, "overflow-y", "auto")),
    "job diff split view must scroll vertically",
  )
  const hunk = ruleBodies([base], ".job-diff-hunk")
  assert.ok(
    hunk.some((body) => hasDecl(body, "width", "max-content")),
    "job diff hunks must grow to fit their longest line",
  )
  assert.ok(
    hunk.some((body) => hasDecl(body, "min-width", "max(680px, 100%)")),
    "job diff hunks must fill the viewport and keep the 680px minimum",
  )
  const splitRow = ruleBodies([base], ".job-diff-split .job-diff-row:not(.job-diff-row--header)")
  assert.ok(
    splitRow.some((body) => hasDecl(body, "grid-template-columns", "repeat(2, minmax(max-content, 1fr))")),
    "split diff columns must be wide enough for their text so long lines do not overlap",
  )
  const add = ruleBodies([base], ".job-diff-line-add")
  assert.ok(
    add.some((body) => body.includes("var(--md-sys-color-success-container)")),
    "added diff lines must use the success container tint",
  )
  const del = ruleBodies([base], ".job-diff-line-del")
  assert.ok(
    del.some((body) => body.includes("var(--md-sys-color-error-container)")),
    "deleted diff lines must use the error container tint",
  )
})

test("860px breakpoint stacks the job diff popup", () => {
  const mobile = mediaBlocks(860)
  assert.equal(mobile.length, 1, "860px rules must live in one consolidated block")
  const layout = ruleBodies(mobile, ".job-diff-layout")
  assert.ok(
    layout.some((body) => hasDecl(body, "grid-template-columns", "minmax(0, 1fr)")),
    "job diff layout must stack to one column at 860px",
  )
  const list = ruleBodies(mobile, ".job-diff-file-list")
  assert.ok(
    list.some((body) => hasDecl(body, "overflow-x", "auto")),
    "stacked job diff file list must scroll horizontally",
  )
  assert.ok(
    list.some((body) => hasDecl(body, "max-height", "48px")),
    "stacked job diff file list must be height-capped above the pane",
  )
  const pane = ruleBodies(mobile, ".job-diff-pane")
  assert.ok(
    pane.some((body) => hasDecl(body, "min-width", "0")),
    "stacked job diff pane must be allowed to shrink",
  )
  assert.ok(
    pane.some((body) => hasDecl(body, "overflow-x", "auto")),
    "stacked job diff pane must scroll horizontally",
  )
  const split = ruleBodies(mobile, ".job-diff-split")
  assert.ok(
    split.some((body) => hasDecl(body, "min-width", "0")),
    "split view must stay shrinkable inside the stacked pane",
  )
})

test("new job form is xl wide with a prompt-first column and a three-up effort row", () => {
  const source = readFileSync(new URL("./components/NewTaskSheet.tsx", import.meta.url), "utf8")
  assert.ok(source.includes('size="xl"'), "new job form must use the xl sheet size")
  assert.ok(!source.includes('size="lg"'), "new job form must not use the lg sheet size")
  assert.ok(source.includes('className="new-task-form"'), "new job form must carry the form class")
  assert.ok(
    source.includes('className="new-task-form__main"'),
    "new job form must carry the main area class",
  )
  assert.ok(
    source.includes('className="new-task-form__efforts"'),
    "new job form must carry the efforts area class",
  )
  const mainIndex = source.indexOf("new-task-form__main")
  const effortsIndex = source.indexOf("new-task-form__efforts")
  assert.ok(mainIndex !== -1, "main area must exist in the new job form")
  assert.ok(effortsIndex !== -1, "efforts area must exist in the new job form")
  assert.ok(mainIndex < effortsIndex, "main area must precede the efforts area in DOM order")
  const titleIndex = source.indexOf(">Title (optional)<")
  const harnessIndex = source.indexOf("Harness effort")
  assert.ok(titleIndex !== -1, "Title field must exist in the new job form")
  assert.ok(harnessIndex !== -1, "Harness effort field must exist in the new job form")
  assert.ok(titleIndex < harnessIndex, "Title field must precede the effort fields in DOM order")
  const mainSlice = source.slice(mainIndex, effortsIndex)
  for (const label of ["Title (optional)", "Prompt", "AttachmentInput", "Job mode"]) {
    assert.ok(mainSlice.includes(label), `main area must contain ${label}`)
  }
  const effortsSlice = source.slice(effortsIndex, source.indexOf("</form>", effortsIndex))
  for (const label of ["Harness effort", "Subagent effort", "Verifier effort"]) {
    assert.ok(effortsSlice.includes(label), `efforts area must contain ${label}`)
  }

  const firstMedia = css.indexOf("@media (max-width")
  const base = css.slice(0, firstMedia)
  const form = ruleBodies([base], ".new-task-form")
  assert.ok(
    form.some((body) => hasDecl(body, "display", "flex")),
    "new job form must flow as a column on desktop",
  )
  assert.ok(
    form.some((body) => hasDecl(body, "flex-direction", "column")),
    "new job form fields must read top to bottom",
  )
  const main = ruleBodies([base], ".new-task-form__main")
  assert.ok(
    main.some((body) => hasDecl(body, "flex-direction", "column")),
    "main area must stack its fields",
  )
  const top = ruleBodies([base], ".new-task-form__top")
  assert.ok(
    top.some((body) => hasDecl(body, "display", "grid")),
    "title and quick shot must share a compact row",
  )
  assert.ok(
    top.some((body) => hasDecl(body, "align-items", "start")),
    "the top row fields must align from the top so labels and controls line up",
  )
  const topLabels = ruleBodies([base], ".new-task-form__top .field__label")
  assert.ok(
    topLabels.some((body) => hasDecl(body, "align-items", "center")),
    "the top row field labels must align center beside the mode help button",
  )
  const mode = ruleBodies([base], ".new-task-mode")
  assert.ok(
    mode.some((body) => hasDecl(body, "flex-direction", "column")),
    "template and mode fields must stack as standard form fields",
  )
  const quickRow = ruleBodies([base], ".check-row--compact")
  assert.ok(
    quickRow.some((body) => hasDecl(body, "height", "44px")),
    "quick shot must match the title input height",
  )
  const titleInput = ruleBodies([base], ".new-task-form .input")
  assert.ok(
    titleInput.some((body) => hasDecl(body, "height", "44px")),
    "the title input must be 44px so quick shot matches it",
  )
  const efforts = ruleBodies([base], ".new-task-form__efforts")
  assert.ok(
    efforts.some((body) => hasDecl(body, "grid-template-columns", "repeat(3, minmax(0, 1fr))")),
    "effort fields must sit three-up under the prompt",
  )
})

test("860px new job form stacks the top row and effort row into one column", () => {
  const mobile = mediaBlocks(860)
  assert.equal(mobile.length, 1, "860px rules must live in one consolidated block")
  const top = ruleBodies(mobile, ".new-task-form__top")
  assert.ok(
    top.some((body) => hasDecl(body, "grid-template-columns", "minmax(0, 1fr)")),
    "title and quick shot must stack at 860px",
  )
  const efforts = ruleBodies(mobile, ".new-task-form__efforts")
  assert.ok(
    efforts.some((body) => hasDecl(body, "grid-template-columns", "minmax(0, 1fr)")),
    "effort fields must stack at 860px",
  )
})

test("open sheet overlays disable the topbar drag region so their close buttons stay clickable", () => {
  const firstMedia = css.indexOf("@media (max-width")
  const base = css.slice(0, firstMedia)
  const drag = ruleBodies([base], ".topbar.is-electron")
  assert.ok(
    drag.some((body) => hasDecl(body, "-webkit-app-region", "drag")),
    "frameless topbar must stay draggable when no overlay is open",
  )
  const overlay = ruleBodies(
    [base],
    "body:has(.sheet-backdrop, .attachment-preview-overlay) .topbar.is-electron",
  )
  assert.ok(
    overlay.some((body) => hasDecl(body, "-webkit-app-region", "no-drag")),
    "topbar drag must switch off while a sheet or preview overlay is open",
  )
})

test("dialog entrance uses opacity and translate only and diff load state shares diff font metrics", () => {
  const dialogStart = css.indexOf("@keyframes dialog-in")
  assert.ok(dialogStart !== -1, "dialog-in keyframes must exist")
  const dialogEnd = css.indexOf("@keyframes", dialogStart + 1)
  assert.ok(dialogEnd !== -1, "dialog-in keyframes must end before the next keyframes rule")
  const dialogIn = css.slice(dialogStart, dialogEnd)
  assert.ok(!dialogIn.includes("scale("), "dialog-in must not scale dialog content")
  assert.ok(dialogIn.includes("opacity: 0"), "dialog-in must fade dialog content in")
  assert.ok(
    dialogIn.includes("translateY(10px)"),
    "dialog-in must translate dialog content in without a scale change",
  )
  const sheetStart = css.indexOf("@keyframes sheet-in")
  assert.ok(sheetStart !== -1, "sheet-in keyframes must exist")
  const sheetEnd = css.indexOf("@keyframes", sheetStart + 1)
  const sheetIn = css.slice(sheetStart, sheetEnd)
  assert.ok(sheetIn.includes("translateX(28px) scale(0.99)"), "side sheet entrance must stay unchanged")

  const firstMedia = css.indexOf("@media (max-width")
  const base = css.slice(0, firstMedia)
  const state = ruleBodies([base], ".job-diff-state")
  const split = ruleBodies([base], ".job-diff-split")
  const unified = ruleBodies([base], ".job-diff-unified")
  for (const [prop, value] of [
    ["font-family", "var(--font-mono)"],
    ["font-size", "0.75rem"],
    ["line-height", "1.5"],
  ] as const) {
    assert.ok(
      state.some((body) => hasDecl(body, prop, value)),
      `job diff load state must use ${prop}: ${value}`,
    )
    assert.ok(
      split.some((body) => hasDecl(body, prop, value)),
      `job diff view must use ${prop}: ${value}`,
    )
    assert.ok(
      unified.some((body) => hasDecl(body, prop, value)),
      `job diff unified view must use ${prop}: ${value}`,
    )
  }
})

test("mention name keeps full text with flex 0 0 auto and max-width 60%", () => {
  const firstMedia = css.indexOf("@media (max-width")
  const base = css.slice(0, firstMedia)
  const names = ruleBodies([base], ".mention-menu__name")
  assert.ok(
    names.some((body) => hasDecl(body, "flex", "0 0 auto")),
    "mention name must keep full text with flex 0 0 auto",
  )
  assert.ok(
    names.some((body) => hasDecl(body, "max-width", "60%")),
    "mention name must cap width at max-width 60%",
  )
})

test("mention name has no min-width 0 and description has flex 1 1 0px", () => {
  const firstMedia = css.indexOf("@media (max-width")
  const base = css.slice(0, firstMedia)
  const names = ruleBodies([base], ".mention-menu__name")
  assert.ok(
    names.every((body) => !hasDecl(body, "min-width", "0")),
    "mention name must not shrink below full text with min-width 0",
  )
  const descriptions = ruleBodies([base], ".mention-menu__description")
  assert.ok(
    descriptions.some((body) => hasDecl(body, "flex", "1 1 0px")),
    "mention description must shrink with flex 1 1 0px",
  )
})

test("analytics chart svg keeps natural width centered with no stretch rules", () => {
  const firstMedia = css.indexOf("@media (max-width")
  const base = css.slice(0, firstMedia)
  const svgs = ruleBodies([base], ".analytics-chart__svg")
  assert.ok(
    svgs.some((body) => hasDecl(body, "width", "auto")),
    "base chart svg must give width auto",
  )
  assert.ok(
    svgs.some((body) => hasDecl(body, "margin-inline", "auto")),
    "base chart svg must give margin-inline auto",
  )
  const allSvgs = ruleBodies([css], ".analytics-chart__svg")
  for (const body of allSvgs) {
    assert.ok(!hasDecl(body, "width", "100%"), "chart svg must not give width 100%")
    assert.ok(!hasDecl(body, "min-width", "320px"), "chart svg must not give min-width 320px")
    assert.ok(!hasDecl(body, "min-width", "480px"), "chart svg must not give min-width 480px")
  }
  const mobile = mediaBlocks(860)
  assert.ok(
    mobile.every((block) => !block.includes(".analytics-chart__svg")),
    "860px block must not give a chart svg stretch rule",
  )
})

test("new analytics insight, chart annotation and empty scene classes have base rules", () => {
  const firstMedia = css.indexOf("@media (max-width")
  const base = css.slice(0, firstMedia)
  for (const selector of [
    ".analytics__toolbar",
    ".analytics__split",
    ".analytics__main",
    ".analytics__side",
    ".analytics__range",
    ".analytics__total-hint",
    ".analytics__mix",
    ".analytics__mix-bar",
    ".analytics__mix-seg",
    ".analytics__mix-legend",
    ".analytics__mix-item",
    ".analytics__mix-dot",
    ".analytics__insights",
    ".analytics__insight",
    ".analytics__insight-label",
    ".analytics__insight-value",
    ".analytics__insight-hint",
    ".analytics__numeric",
    ".analytics__section-head",
    ".analytics__section-meta",
    ".analytics__share",
    ".analytics__share-meter",
    ".analytics__share-fill",
    ".analytics__status",
    ".analytics__status-dot",
    ".analytics__empty-icon",
    ".analytics__empty-axis",
    ".analytics__empty-spark",
    ".analytics__empty-dot",
    ".analytics__empty-hint",
    ".analytics-chart__grid",
    ".analytics-chart__value",
  ]) {
    assert.ok(ruleBodies([base], selector).length > 0, `${selector} must have a base rule`)
  }
})

test("860px analytics collapses insights to two columns while charts and tables keep scrolling", () => {
  const mobile = mediaBlocks(860)
  const insights = ruleBodies(mobile, ".analytics__insights")
  assert.ok(
    insights.some((body) => hasDecl(body, "grid-template-columns", "repeat(2, minmax(0, 1fr))")),
    "insight strip must collapse to two columns at 860px",
  )
  const chartScroll = ruleBodies(mobile, ".analytics-chart__scroll")
  assert.ok(
    chartScroll.some((body) => hasDecl(body, "overflow-x", "auto")),
    "charts must keep horizontal scrolling at 860px",
  )
  const tableWrap = ruleBodies(mobile, ".analytics__table-wrap")
  assert.ok(
    tableWrap.some((body) => hasDecl(body, "overflow-x", "auto")),
    "tables must keep horizontal scrolling at 860px",
  )
  const table = ruleBodies(mobile, ".analytics__table")
  assert.ok(
    table.some((body) => hasDecl(body, "min-width", "640px")),
    "tables must keep their scrollable minimum width at 860px",
  )
})

test("analytics numeric columns use tabular right-aligned figures and chart annotations stay tonal", () => {
  const firstMedia = css.indexOf("@media (max-width")
  const base = css.slice(0, firstMedia)
  const numericCells = ruleBodies([base], ".analytics__table .analytics__numeric")
  assert.ok(
    numericCells.some((body) => hasDecl(body, "text-align", "right")),
    "numeric table columns must align right",
  )
  assert.ok(
    numericCells.some((body) => hasDecl(body, "white-space", "nowrap")),
    "numeric table columns must not wrap their figures",
  )
  const numeric = ruleBodies([base], ".analytics__numeric")
  assert.ok(
    numeric.some((body) => hasDecl(body, "font-variant-numeric", "tabular-nums")),
    "numeric columns must use tabular figures",
  )
  const grid = ruleBodies([base], ".analytics-chart__grid")
  assert.ok(
    grid.some((body) => body.includes("var(--md-sys-color-outline-variant)")),
    "chart gridlines must use the outline variant token",
  )
  const values = ruleBodies([base], ".analytics-chart__value")
  assert.ok(
    values.some((body) => hasDecl(body, "font-variant-numeric", "tabular-nums")),
    "chart value labels must use tabular figures",
  )
})

test("analytics fixes its height on desktop and stacks the graph and table columns at 860px", () => {
  const firstMedia = css.indexOf("@media (max-width")
  const base = css.slice(0, firstMedia)
  const root = ruleBodies([base], ".analytics")
  assert.ok(
    root.some((body) => hasDecl(body, "height", "min(78vh, 800px)")),
    "desktop analytics must use a fixed height",
  )
  const side = ruleBodies([base], ".analytics__side")
  assert.ok(
    side.some((body) => hasDecl(body, "overflow", "hidden")),
    "the side column must clip so its table scrolls instead of the popup growing",
  )
  const mobile = mediaBlocks(860)
  const split = ruleBodies(mobile, ".analytics__split")
  assert.ok(
    split.some((body) => hasDecl(body, "grid-template-columns", "minmax(0, 1fr)")),
    "860px must stack the split into one column",
  )
  const rootMobile = ruleBodies(mobile, ".analytics")
  assert.ok(
    rootMobile.some((body) => hasDecl(body, "height", "auto")),
    "860px must release the fixed height for the full-screen sheet",
  )
})
