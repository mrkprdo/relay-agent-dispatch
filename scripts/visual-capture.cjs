const { app, BrowserWindow } = require("electron")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")

app.setPath("userData", fs.mkdtempSync(path.join(os.tmpdir(), "relay-visual-electron-")))
app.disableHardwareAcceleration()
app.commandLine.appendSwitch("disable-gpu")
app.commandLine.appendSwitch("force-device-scale-factor", "1")

function collectMetrics() {
  const round = (value) => Math.round(value * 10) / 10
  const rectOf = (element) => {
    if (!element) return null
    const rect = element.getBoundingClientRect()
    return {
      left: round(rect.left),
      top: round(rect.top),
      right: round(rect.right),
      bottom: round(rect.bottom),
      width: round(rect.width),
      height: round(rect.height),
    }
  }
  const selectorRects = (selectors) => {
    const out = {}
    for (const selector of selectors) {
      out[selector] = rectOf(document.querySelector(selector))
    }
    return out
  }
  const tagOf = (element) => {
    const rawClass =
      element.className && typeof element.className === "object"
        ? element.className.baseVal ?? ""
        : String(element.className ?? "")
    const classes = rawClass.trim().split(/\s+/).filter(Boolean)
    return classes.length > 0
      ? `${element.tagName.toLowerCase()}.${classes.join(".")}`
      : element.tagName.toLowerCase()
  }
  const containers = new Set(["auto", "scroll", "hidden", "clip"])
  const findOverflowAncestor = (element) => {
    let node = element.parentElement
    while (node) {
      const overflowX = window.getComputedStyle(node).overflowX
      if (containers.has(overflowX)) {
        return { tag: tagOf(node), overflowX }
      }
      node = node.parentElement
    }
    return null
  }
  const doc = document.documentElement
  const innerWidth = window.innerWidth
  const overflowElements = []
  let unfilteredCount = 0
  for (const element of document.querySelectorAll("*")) {
    const rect = element.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) continue
    const style = window.getComputedStyle(element)
    if (style.display === "none" || style.visibility === "hidden") continue
    if (rect.right <= innerWidth + 1 && rect.left >= -1) continue
    const ancestor = findOverflowAncestor(element)
    const entry = {
      tag: tagOf(element),
      rect: rectOf(element),
      rightExcess: round(Math.max(0, rect.right - innerWidth)),
      leftExcess: round(Math.max(0, -rect.left)),
      hasOverflowAncestor: ancestor !== null,
      overflowAncestor: ancestor,
    }
    if (!ancestor) unfilteredCount += 1
    overflowElements.push(entry)
  }
  overflowElements.sort(
    (a, b) => b.rightExcess + b.leftExcess - (a.rightExcess + a.leftExcess),
  )
  const actionsElement = document.querySelector(".job-header__actions")
  const headerActionButtons = actionsElement
    ? [...actionsElement.querySelectorAll("button")].map((button) => ({
        text: (button.getAttribute("aria-label") || button.textContent || "")
          .trim()
          .replace(/\s+/g, " "),
        rect: rectOf(button),
      }))
    : []
  const titleElement = document.querySelector(".job-header__title")
  const titleStyle = titleElement ? window.getComputedStyle(titleElement) : null
  const appElement = document.querySelector(".app")
  const visibleModals = [...document.querySelectorAll(".sheet-backdrop")].filter((element) => {
    const rect = element.getBoundingClientRect()
    return rect.width > 0 && rect.height > 0
  }).length
  return {
    visibleModals,
    viewport: {
      innerWidth,
      innerHeight: window.innerHeight,
      devicePixelRatio: window.devicePixelRatio,
      scrollWidth: doc.scrollWidth,
      clientWidth: doc.clientWidth,
      scrollHeight: doc.scrollHeight,
      clientHeight: doc.clientHeight,
    },
    pageHorizontalOverflow: doc.scrollWidth > doc.clientWidth + 1,
    terminalDockOffset: appElement
      ? window.getComputedStyle(appElement).getPropertyValue("--terminal-dock-offset").trim()
      : null,
    rects: selectorRects([
      ".topbar",
      ".topbar .project-chip",
      ".topbar .git-chip",
      ".layout",
      ".queue",
      ".detail",
      ".detail__scroll",
      ".job-header",
      ".job-header__main",
      ".job-header__title",
      ".job-header__meta",
      ".job-header__chips",
      ".job-header__actions",
      ".job-actions",
      ".context-strip",
      ".track-card",
      ".fab",
      ".toasts",
      ".sheet",
      ".terminal-bar",
      ".terminal-dock",
    ]),
    headerActionButtons,
    titleLineHeightPx: titleStyle ? round(parseFloat(titleStyle.lineHeight) || 0) : null,
    overflowElementCount: overflowElements.length,
    unfilteredOverflowCount: unfilteredCount,
    overflowElements: overflowElements.slice(0, 50),
  }
}

function sleep(ms) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms))
}

let manualSeeded = false

function parseConfig() {
  const raw = process.env.VISUAL_CAPTURE_CONFIG ?? ""
  if (!raw.trim()) throw new Error("VISUAL_CAPTURE_CONFIG is not set")
  const parsed = JSON.parse(raw)
  const captures = Array.isArray(parsed) ? parsed : parsed.captures
  if (!Array.isArray(captures) || captures.length === 0) {
    throw new Error("VISUAL_CAPTURE_CONFIG must contain a non-empty captures array")
  }
  for (const capture of captures) {
    if (
      typeof capture.name !== "string" ||
      typeof capture.url !== "string" ||
      typeof capture.png !== "string" ||
      typeof capture.metrics !== "string" ||
      !Number.isFinite(capture.width) ||
      !Number.isFinite(capture.height)
    ) {
      throw new Error(`Invalid capture entry: ${JSON.stringify(capture)}`)
    }
    if (capture.localStorage !== undefined) {
      const entries = capture.localStorage
      const valid =
        entries !== null &&
        typeof entries === "object" &&
        !Array.isArray(entries) &&
        Object.values(entries).every((value) => typeof value === "string")
      if (!valid) {
        throw new Error(`Invalid localStorage seed in capture entry: ${JSON.stringify(capture)}`)
      }
    }
    if (capture.actions !== undefined) {
      const validTypes = new Set([
        "click",
        "fill",
        "submitLine",
        "wait",
        "waitForSelector",
        "waitForText",
      ])
      const validActions =
        Array.isArray(capture.actions) &&
        capture.actions.every((action) => {
          if (!action || typeof action !== "object" || !validTypes.has(action.type)) return false
          if (action.type === "wait") return action.ms === undefined || Number.isFinite(action.ms)
          if (typeof action.selector !== "string" || !action.selector) return false
          if (action.type === "fill" || action.type === "submitLine") {
            return typeof action.value === "string"
          }
          if (action.type === "waitForText") return typeof action.text === "string"
          return true
        })
      if (!validActions) {
        throw new Error(`Invalid actions in capture entry: ${JSON.stringify(capture)}`)
      }
    }
    if (capture.expectModal !== undefined && typeof capture.expectModal !== "boolean") {
      throw new Error(`Invalid expectModal for capture ${capture.name}`)
    }
    if (capture.scroll !== undefined) {
      const scroll = capture.scroll
      const validScroll =
        scroll === true ||
        scroll === "max" ||
        Number.isFinite(scroll) ||
        (scroll !== null &&
          typeof scroll === "object" &&
          (Number.isFinite(scroll.offset) ||
            Number.isFinite(scroll.scrollTop) ||
            Number.isFinite(scroll.top) ||
            scroll.offset === "max" ||
            scroll.scrollTop === "max" ||
            scroll.top === "max"))
      if (!validScroll) {
        throw new Error(`Invalid scroll value in capture entry: ${JSON.stringify(capture)}`)
      }
    }
  }
  return captures
}

async function waitForReady(win, url) {
  let needsSheet = false
  try {
    needsSheet = new URL(url).searchParams.get("sheet") !== null
  } catch {
    needsSheet = url.includes("sheet=")
  }
  const deadline = Date.now() + 20_000
  for (;;) {
    try {
      const ready = await win.webContents.executeJavaScript(
        `(async () => {
          await document.fonts.ready
          return {
            queue: !!document.querySelector(".queue"),
            sheet: !!document.querySelector(".sheet"),
          }
        })()`,
      )
      if (ready.queue && (!needsSheet || ready.sheet)) return
    } catch {
      // The page may still be navigating.
    }
    if (Date.now() > deadline) {
      throw new Error(`Timed out waiting for .queue (and fonts) for ${url}`)
    }
    await sleep(250)
  }
}

async function applyScroll(win, scrollSpec) {
  let target = 900
  if (typeof scrollSpec === "number" && Number.isFinite(scrollSpec)) {
    target = scrollSpec
  } else if (scrollSpec === "max") {
    target = "max"
  } else if (scrollSpec !== null && typeof scrollSpec === "object") {
    const rawTarget = scrollSpec.offset ?? scrollSpec.scrollTop ?? scrollSpec.top ?? 900
    target = rawTarget === "max" ? "max" : Number(rawTarget)
  }
  const targetLiteral = target === "max" ? '"max"' : String(target)
  return win.webContents.executeJavaScript(
    `(() => {
      const target = ${targetLiteral}
      const resolveTarget = (scrollHeight, clientHeight) => {
        const max = Math.max(0, scrollHeight - clientHeight)
        return target === "max" ? max : Math.min(target, max > 0 ? max : target)
      }
      const detail = document.querySelector(".detail")
      if (detail && detail.scrollHeight > detail.clientHeight + 1) {
        detail.style.scrollBehavior = "auto"
        detail.scrollTop = resolveTarget(detail.scrollHeight, detail.clientHeight)
        return {
          scroller: "detail",
          scrollTop: detail.scrollTop,
          scrollHeight: detail.scrollHeight,
          clientHeight: detail.clientHeight,
        }
      }
      const root = document.documentElement
      root.style.scrollBehavior = "auto"
      if (document.body) document.body.style.scrollBehavior = "auto"
      window.scrollTo(0, resolveTarget(root.scrollHeight, root.clientHeight))
      return {
        scroller: "window",
        scrollTop: window.scrollY,
        scrollHeight: root.scrollHeight,
        clientHeight: root.clientHeight,
      }
    })()`,
  )
}

async function runActions(win, actions) {
  for (const action of actions) {
    if (action.type === "wait") {
      await sleep(action.ms ?? 500)
      continue
    }
    if (action.type === "waitForSelector" || action.type === "waitForText") {
      const deadline = Date.now() + 15_000
      for (;;) {
        const found = await win.webContents.executeJavaScript(
          `(() => {
            const el = document.querySelector(${JSON.stringify(action.selector)})
            if (!el) return false
            const rect = el.getBoundingClientRect()
            if (rect.width <= 0 || rect.height <= 0) return false
            ${
              action.type === "waitForText"
                ? `return (el.textContent ?? "").includes(${JSON.stringify(action.text)})`
                : "return true"
            }
          })()`,
        )
        if (found) break
        if (Date.now() > deadline) {
          throw new Error(
            `Timed out waiting for ${action.type === "waitForText" ? `text "${action.text}" in ` : ""}selector ${action.selector}`,
          )
        }
        await sleep(250)
      }
      continue
    }
    const selectorLiteral = JSON.stringify(action.selector)
    let done = false
    if (action.type === "click") {
      done = await win.webContents.executeJavaScript(
        `(() => {
          const el = document.querySelector(${selectorLiteral})
          if (!el) return false
          el.click()
          return true
        })()`,
      )
    } else if (action.type === "fill") {
      done = await win.webContents.executeJavaScript(
        `(() => {
          const el = document.querySelector(${selectorLiteral})
          if (!el) return false
          const proto =
            el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
          const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set
          if (!setter) return false
          setter.call(el, ${JSON.stringify(action.value)})
          el.dispatchEvent(new Event("input", { bubbles: true }))
          el.dispatchEvent(new Event("change", { bubbles: true }))
          return true
        })()`,
      )
    } else if (action.type === "submitLine") {
      done = await win.webContents.executeJavaScript(
        `(() => {
          const el = document.querySelector(${selectorLiteral})
          if (!el) return false
          el.focus()
          const inserted = document.execCommand("insertText", false, ${JSON.stringify(action.value)})
          if (!inserted) {
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set
            if (setter) {
              setter.call(el, ${JSON.stringify(action.value)})
              el.dispatchEvent(new Event("input", { bubbles: true }))
            }
          }
          el.form?.requestSubmit()
          return true
        })()`,
      )
    }
    if (!done) {
      throw new Error(`Action ${action.type} could not run for selector ${action.selector}`)
    }
  }
}

async function captureOne(capture) {
  const win = new BrowserWindow({
    width: capture.width,
    height: capture.height,
    useContentSize: true,
    frame: false,
    show: false,
    backgroundColor: "#eefcfb",
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      backgroundThrottling: false,
    },
  })
  try {
    const loadPromise = new Promise((resolvePromise, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`Timed out loading ${capture.url}`)),
        30_000,
      )
      win.webContents.once("did-finish-load", () => {
        clearTimeout(timer)
        resolvePromise()
      })
      win.webContents.once("did-fail-load", (_event, code, description) => {
        clearTimeout(timer)
        reject(new Error(`Failed to load ${capture.url}: ${code} ${description}`))
      })
    })
    void win.loadURL(capture.url).catch(() => undefined)
    await loadPromise
    const seedEntries = {}
    if (!manualSeeded && !capture.url.includes("sheet=manual")) {
      // Seed seen=1 and reload so the first-launch auto-open cannot cover non-manual captures.
      seedEntries["relay-manual-seen"] = "1"
    }
    if (capture.localStorage) Object.assign(seedEntries, capture.localStorage)
    if (Object.keys(seedEntries).length > 0) {
      if (seedEntries["relay-manual-seen"] !== undefined) manualSeeded = true
      try {
        await win.webContents.executeJavaScript(
          `(() => {
            for (const [key, value] of Object.entries(${JSON.stringify(seedEntries)})) {
              localStorage.setItem(key, value)
            }
          })()`,
        )
      } catch {
        // Best-effort seed; the reload still gives the app a chance to read it.
      }
      const reloadPromise = new Promise((resolvePromise, reject) => {
        const timer = setTimeout(
          () => reject(new Error(`Timed out reloading ${capture.url}`)),
          30_000,
        )
        win.webContents.once("did-finish-load", () => {
          clearTimeout(timer)
          resolvePromise()
        })
      })
      win.webContents.reload()
      await reloadPromise
    }
    await waitForReady(win, capture.url)
    try {
      await win.webContents.insertCSS(
        "* { animation-duration: 0.001s !important; animation-delay: 0s !important; transition-duration: 0.001s !important; transition-delay: 0s !important; }",
      )
    } catch {
      // Best-effort: captures still work if CSS injection is unavailable.
    }
    await sleep(800)
    if (Array.isArray(capture.actions) && capture.actions.length > 0) {
      await runActions(win, capture.actions)
      await sleep(300)
    }
    const modalCheck = await win.webContents.executeJavaScript(
      `(() => {
        const visible = [...document.querySelectorAll(".sheet-backdrop")].filter((element) => {
          const rect = element.getBoundingClientRect()
          return rect.width > 0 && rect.height > 0
        })
        return {
          count: visible.length,
          titles: visible.map((element) => element.querySelector(".sheet__title")?.textContent?.trim() ?? ""),
        }
      })()`,
    )
    const expectModal = capture.expectModal === true
    if (!expectModal && modalCheck.count > 0) {
      throw new Error(
        `Unexpected modal/sheet is open for ${capture.name}: ${modalCheck.titles.join(", ")}`,
      )
    }
    if (expectModal && modalCheck.count === 0) {
      throw new Error(`Expected a modal/sheet for ${capture.name}, but none is open`)
    }
    let appliedScroll = null
    const hasScroll = capture.scroll !== undefined && capture.scroll !== false
    if (hasScroll) {
      appliedScroll = await applyScroll(win, capture.scroll)
      await sleep(300)
    }
    const metrics = await win.webContents.executeJavaScript(
      `(${collectMetrics.toString()})()`,
    )
    if (hasScroll) {
      win.showInactive()
      appliedScroll = await applyScroll(win, capture.scroll)
      await sleep(300)
      await win.webContents.executeJavaScript(
        `(async () => {
          await Promise.race([
            new Promise((resolvePromise) =>
              requestAnimationFrame(() => requestAnimationFrame(resolvePromise)),
            ),
            new Promise((resolvePromise) => setTimeout(resolvePromise, 1000)),
          ])
          return true
        })()`,
      )
    }
    if (Array.isArray(capture.actions) && capture.actions.length > 0) {
      win.showInactive()
      await sleep(400)
    }
    const image = await win.webContents.capturePage()
    if (image.isEmpty()) throw new Error(`capturePage returned an empty image for ${capture.name}`)
    fs.mkdirSync(path.dirname(capture.png), { recursive: true })
    fs.mkdirSync(path.dirname(capture.metrics), { recursive: true })
    fs.writeFileSync(capture.png, image.toPNG())
    const out = {
      name: capture.name,
      url: capture.url,
      requestedWidth: capture.width,
      requestedHeight: capture.height,
      capturedAt: new Date().toISOString(),
      ...metrics,
      scroll: capture.scroll ?? null,
      appliedScroll,
    }
    fs.writeFileSync(capture.metrics, `${JSON.stringify(out, null, 2)}\n`)
    console.log(
      `[visual-capture] ${capture.name}: ${metrics.viewport.innerWidth}x${metrics.viewport.innerHeight} ` +
        `scrollWidth=${metrics.viewport.scrollWidth} clientWidth=${metrics.viewport.clientWidth} ` +
        `overflow=${metrics.overflowElementCount} unfiltered=${metrics.unfilteredOverflowCount} -> ${capture.png}`,
    )
  } finally {
    if (!win.isDestroyed()) win.close()
  }
}

async function main() {
  const captures = parseConfig()
  let failures = 0
  for (const capture of captures) {
    try {
      await captureOne(capture)
    } catch (error) {
      failures += 1
      const message = error instanceof Error ? error.message : String(error)
      console.error(`[visual-capture] ${capture.name} failed: ${message}`)
    }
  }
  return failures > 0 ? 1 : 0
}

app.whenReady().then(async () => {
  let code = 1
  try {
    code = await main()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`[visual-capture] ${message}`)
    code = 1
  }
  app.exit(code)
})
