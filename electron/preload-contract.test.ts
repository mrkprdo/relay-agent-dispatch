import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { UPDATE_CHANNELS } from "../shared/updates"
import { WINDOW_CONTROL_CHANNELS } from "../shared/window-controls"

const mainSource = readFileSync(new URL("./main.ts", import.meta.url), "utf8")
const preloadSource = readFileSync(new URL("./preload.ts", import.meta.url), "utf8")
const windowControlsSource = readFileSync(
  new URL("../shared/window-controls.ts", import.meta.url),
  "utf8",
)
const updatesSource = readFileSync(
  new URL("../shared/updates.ts", import.meta.url),
  "utf8",
)

function referencedKeys(source: string, constantName: string): string[] {
  const keys = [...source.matchAll(new RegExp(`${constantName}\\.(\\w+)`, "g"))].flatMap(
    (match) => (match[1] ? [match[1]] : []),
  )
  return [...new Set(keys)].sort()
}

function callKeys(source: string, call: string, constantName: string): string[] {
  const pattern = new RegExp(`${call}\\(${constantName}\\.(\\w+)`, "g")
  const keys = [...source.matchAll(pattern)].flatMap((match) =>
    match[1] ? [match[1]] : [],
  )
  return [...new Set(keys)].sort()
}

function sortedKeys(record: object): string[] {
  return Object.keys(record).sort()
}

test("channel constants are the single source used by main and preload", () => {
  assert.ok(windowControlsSource.includes("export const WINDOW_CONTROL_CHANNELS = {"))
  assert.ok(updatesSource.includes("export const UPDATE_CHANNELS = {"))
  for (const source of [mainSource, preloadSource]) {
    assert.ok(!source.includes('"relay-window:'), "raw window channel literals must not leak into electron sources")
    assert.ok(!source.includes('"relay-update:'), "raw update channel literals must not leak into electron sources")
  }
  assert.ok(mainSource.includes('from "../shared/window-controls"'))
  assert.ok(mainSource.includes('from "../shared/updates"'))
  assert.ok(preloadSource.includes('from "../shared/window-controls"'))
  assert.ok(preloadSource.includes('from "../shared/updates"'))
})

test("every window-control channel is referenced in both main and preload, with no extras", () => {
  assert.deepEqual(referencedKeys(mainSource, "WINDOW_CONTROL_CHANNELS"), sortedKeys(WINDOW_CONTROL_CHANNELS))
  assert.deepEqual(referencedKeys(preloadSource, "WINDOW_CONTROL_CHANNELS"), sortedKeys(WINDOW_CONTROL_CHANNELS))
})

test("every update channel is referenced in both main and preload, with no extras", () => {
  assert.deepEqual(referencedKeys(mainSource, "UPDATE_CHANNELS"), sortedKeys(UPDATE_CHANNELS))
  assert.deepEqual(referencedKeys(preloadSource, "UPDATE_CHANNELS"), sortedKeys(UPDATE_CHANNELS))
})

test("window controls use send/on for actions, invoke/handle for isMaximized, and send/on for maximized changes", () => {
  assert.deepEqual(callKeys(preloadSource, "ipcRenderer.send", "WINDOW_CONTROL_CHANNELS"), ["close", "minimize", "notify", "toggleMaximize", "trayState"])
  assert.deepEqual(callKeys(preloadSource, "ipcRenderer.invoke", "WINDOW_CONTROL_CHANNELS"), ["isMaximized"])
  assert.deepEqual(callKeys(mainSource, "ipcMain.on", "WINDOW_CONTROL_CHANNELS"), ["close", "minimize", "notify", "toggleMaximize", "trayState"])
  assert.deepEqual(callKeys(mainSource, "ipcMain.handle", "WINDOW_CONTROL_CHANNELS"), ["isMaximized"])
  assert.ok(preloadSource.includes("ipcRenderer.on(WINDOW_CONTROL_CHANNELS.maximizedChanged, listener)"))
  assert.ok(preloadSource.includes("ipcRenderer.removeListener(WINDOW_CONTROL_CHANNELS.maximizedChanged, listener)"))
  assert.ok(preloadSource.includes("ipcRenderer.on(WINDOW_CONTROL_CHANNELS.focusTask, listener)"))
  assert.ok(preloadSource.includes("ipcRenderer.removeListener(WINDOW_CONTROL_CHANNELS.focusTask, listener)"))
  assert.match(mainSource, /webContents\.send\(\s*WINDOW_CONTROL_CHANNELS\.maximizedChanged/)
  for (const eventName of ["maximize", "unmaximize", "restore"]) {
    assert.ok(mainSource.includes(`win.on("${eventName}", notifyMaximized)`), `main must notify maximized changes on ${eventName}`)
  }
  assert.ok(preloadSource.includes("maximized === true"), "preload must coerce maximized payloads with === true")
})

test("preload exposes relayWindow and relayUpdates bridges", () => {
  assert.ok(preloadSource.includes('contextBridge.exposeInMainWorld("relayWindow", controls)'))
  assert.ok(preloadSource.includes('contextBridge.exposeInMainWorld("relayUpdates", updates)'))
})

test("packaged builds disable devtools and close them if opened", () => {
  assert.ok(
    mainSource.includes("devTools: !app.isPackaged"),
    "webPreferences must disable devtools outside development",
  )
  assert.ok(
    mainSource.includes(
      'win.webContents.on("devtools-opened", () => win.webContents.closeDevTools())',
    ),
    "packaged builds must close devtools if something opens them",
  )
  assert.ok(
    mainSource.includes("if (!app.isPackaged) return"),
    "the devtools guard must only apply to packaged builds",
  )
})

test("reload shortcuts are blocked before the page sees them", () => {
  assert.ok(
    mainSource.includes('win.webContents.on("before-input-event"'),
    "main must intercept reload keys with before-input-event",
  )
  assert.ok(
    mainSource.includes('key === "f5" || (input.control && key === "r")'),
    "F5 and Ctrl+R (which also covers Ctrl+Shift+R) must be matched",
  )
  assert.ok(
    mainSource.includes("if (reload) event.preventDefault()"),
    "reload keys must be prevented, not just observed",
  )
})

test("update requests flow preload send to main on, with no handle registrations", () => {
  assert.deepEqual(callKeys(preloadSource, "ipcRenderer.send", "UPDATE_CHANNELS"), ["checkRequest", "downloadRequest", "installRequest"])
  assert.deepEqual(callKeys(mainSource, "ipcMain.on", "UPDATE_CHANNELS"), ["checkRequest", "downloadRequest", "installRequest"])
  assert.deepEqual(callKeys(mainSource, "ipcMain.handle", "UPDATE_CHANNELS"), [])
  assert.deepEqual(callKeys(preloadSource, "ipcRenderer.invoke", "UPDATE_CHANNELS"), [])
})

test("update notifications flow main to preload listeners, each with a matching unsubscribe", () => {
  const mainSends = [
    ...callKeys(mainSource, "sendToRenderer", "UPDATE_CHANNELS"),
    ...callKeys(mainSource, "webContents.send", "UPDATE_CHANNELS"),
  ]
  assert.deepEqual([...new Set(mainSends)].sort(), ["available", "downloaded", "error", "hashStatus", "notAvailable", "progress"])
  assert.deepEqual(callKeys(preloadSource, "ipcRenderer.on", "UPDATE_CHANNELS"), ["error", "hashStatus", "progress"])
  assert.deepEqual(callKeys(preloadSource, "ipcRenderer.removeListener", "UPDATE_CHANNELS"), ["error", "hashStatus", "progress"])
  for (const key of ["available", "notAvailable", "downloaded"]) {
    assert.ok(
      preloadSource.includes(`onInfo(UPDATE_CHANNELS.${key}, callback)`),
      `preload must subscribe to ${key} through onInfo`,
    )
  }
  assert.ok(preloadSource.includes("ipcRenderer.removeListener(channel, listener)"), "onInfo subscriptions must unsubscribe on the same dynamic channel")
})

test("preload coerces update payloads before invoking callbacks", () => {
  assert.ok(preloadSource.includes('String(info?.version ?? "")'))
  assert.ok(preloadSource.includes('typeof info?.currentHash === "string" ? info.currentHash : null'))
  assert.ok(preloadSource.includes('typeof info?.feedHash === "string" ? info.feedHash : null'))
  assert.ok(preloadSource.includes('typeof info?.latestVersion === "string" ? info.latestVersion : null'))
  assert.ok(preloadSource.includes('String(info?.message ?? "Update check failed")'))
  assert.ok(
    preloadSource.includes(
      'typeof percent === "number" && Number.isFinite(percent) ? percent : 0',
    ),
    "download progress must be coerced to 0 for non-finite or non-number payloads",
  )
})
