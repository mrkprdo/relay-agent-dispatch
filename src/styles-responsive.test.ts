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
  const blocks = mediaBlocks(1100)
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

test("narrow desktop breakpoint bounds the job title", () => {
  const blocks = mediaBlocks(1100)
  const titles = ruleBodies(blocks, ".job-header__title")
  assert.ok(
    titles.some(
      (body) => hasDecl(body, "max-width", "100%") || hasDecl(body, "max-width", "none"),
    ),
    "title must not be capped at a narrow ch width",
  )
  const size = titles.map((body) => body.match(/font-size:\s*([\d.]+)rem/)).find(Boolean)
  assert.ok(size, "title must have a bounded font-size")
  assert.ok(Number(size[1]) <= 1.8, `title font-size ${size[1]}rem exceeds 1.8rem`)
})

test("narrow desktop breakpoint hardens against horizontal overflow", () => {
  const blocks = mediaBlocks(1100)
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

test("intermediate breakpoint stacks the job header at 1260px", () => {
  const blocks = mediaBlocks(1260)
  const header = ruleBodies(blocks, ".job-header")
  assert.ok(
    header.some((body) => hasDecl(body, "flex-direction", "column")),
    "header must stack vertically below 1260px",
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

test("intermediate breakpoint keeps the job title fluid at 1260px", () => {
  const blocks = mediaBlocks(1260)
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

test("intermediate breakpoint hardens against horizontal overflow at 1260px", () => {
  const blocks = mediaBlocks(1260)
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

test("closed terminal still clears the terminal bar for fab and toasts", () => {
  const fab = ruleBodies([css], ".fab")
  assert.ok(
    fab.some((body) =>
      hasDecl(body, "bottom", "calc(24px + var(--terminal-dock-offset, 0px))"),
    ),
    "base fab bottom must ride on --terminal-dock-offset",
  )

  const toasts = ruleBodies([css], ".toasts")
  assert.ok(
    toasts.some((body) =>
      hasDecl(body, "bottom", "calc(24px + var(--terminal-dock-offset, 0px))"),
    ),
    "base toasts bottom must ride on --terminal-dock-offset",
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
