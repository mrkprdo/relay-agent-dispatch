import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  Notification,
  shell,
  Tray,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
} from "electron"
import { spawn, type ChildProcess } from "node:child_process"
import { randomBytes } from "node:crypto"
import {
  createWriteStream,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
  type WriteStream,
} from "node:fs"
import { get } from "node:http"
import { join } from "node:path"
import { parseRememberedPort, selectServerPort } from "./server-port"
import { restartDelayForAttempt } from "./restart-backoff"
import { permissionGranted } from "./permissions"
import { autoUpdater } from "electron-updater"
import {
  WINDOW_CONTROL_CHANNELS,
  type RelayTrayState,
} from "../shared/window-controls"
import {
  UPDATE_CHANNELS,
  friendlyUpdateError,
  parseLatestVersion,
  shouldOfferHashUpdate,
  type UpdateHashPayload,
} from "../shared/updates"

let serverProcess: ChildProcess | null = null
let serverPort: number | null = null
let serverStarting: Promise<string> | null = null
let serverQuitStarted = false
let serverFailure: string | null = null
let serverSupervisorArmed = false
let serverRestartTimer: NodeJS.Timeout | null = null
let serverRestartAttempts = 0
let serverLogStreamInstance: WriteStream | null = null
let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let trayState: RelayTrayState = { active: 0, attention: 0, label: "Relay is idle" }
let lastURL: string | null = null
const API_TOKEN = randomBytes(24).toString("hex")

const APP_ROOT = app.getAppPath()
const SERVER_ENTRY = join(APP_ROOT, "dist-electron", "server.mjs")
const PRELOAD_ENTRY = join(APP_ROOT, "dist-electron", "preload.cjs")
const CLIENT_DIR = join(APP_ROOT, "dist", "client")

function probeOK(url: string): Promise<boolean> {
  return new Promise((resolvePromise) => {
    const request = get(url, (response) => {
      response.resume()
      resolvePromise(response.statusCode !== undefined && response.statusCode < 500)
    })
    request.on("error", () => resolvePromise(false))
    request.setTimeout(1500, () => {
      request.destroy()
      resolvePromise(false)
    })
  })
}

async function waitForHttp(
  url: string,
  timeoutMs: number,
  isDead: () => boolean,
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if (isDead()) throw new Error(serverFailure ?? "Relay server exited during startup")
    if (await probeOK(url)) return
    if (Date.now() > deadline) throw new Error(`Relay server did not start within 30 seconds`)
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 250))
  }
}

function dataDir(): string {
  const override = process.env.RELAY_DATA_DIR?.trim()
  return override ? override : join(app.getPath("userData"), "data")
}

function updatesDir(): string {
  const override = process.env.RELAY_UPDATE_DIR?.trim()
  return override ? override : join(app.getPath("userData"), "updates")
}

function rememberedPortFile(): string {
  return join(app.getPath("userData"), "server-port")
}

function rememberedPort(): number | null {
  try {
    return parseRememberedPort(readFileSync(rememberedPortFile(), "utf8"))
  } catch {
    return null
  }
}

function rememberPort(port: number): void {
  try {
    writeFileSync(rememberedPortFile(), String(port))
  } catch {
    // Port memory only keeps the renderer origin stable across launches.
  }
}

function serverLogStream(): WriteStream | null {
  if (serverLogStreamInstance) return serverLogStreamInstance
  try {
    const dir = join(app.getPath("userData"), "logs")
    mkdirSync(dir, { recursive: true })
    const file = join(dir, "server.log")
    try {
      if (statSync(file).size > 10 * 1024 * 1024) writeFileSync(file, "")
    } catch {
      // No existing log file yet.
    }
    serverLogStreamInstance = createWriteStream(file, { flags: "a" })
    return serverLogStreamInstance
  } catch {
    return null
  }
}

function scheduleServerRestart(): void {
  if (!serverSupervisorArmed || serverQuitStarted || serverRestartTimer) return
  const delay = restartDelayForAttempt(serverRestartAttempts)
  serverRestartAttempts += 1
  serverRestartTimer = setTimeout(() => {
    serverRestartTimer = null
    if (serverQuitStarted) return
    const previousURL = lastURL
    console.error(`[server] restarting after ${delay}ms (attempt ${serverRestartAttempts})`)
    void startServer()
      .then((url) => {
        serverRestartAttempts = 0
        if (mainWindow && !mainWindow.isDestroyed() && url !== previousURL) {
          void mainWindow.loadURL(url)
        }
      })
      .catch((error) => {
        console.error(
          `[server] restart failed: ${error instanceof Error ? error.message : String(error)}`,
        )
        scheduleServerRestart()
      })
  }, delay)
  serverRestartTimer.unref()
}

function serverAlive(): boolean {
  return (
    serverProcess !== null &&
    serverProcess.exitCode === null &&
    serverProcess.signalCode === null
  )
}

async function startServer(): Promise<string> {
  if (serverAlive() && serverPort !== null) {
    return `http://127.0.0.1:${serverPort}`
  }
  if (serverStarting) return serverStarting
  const task = (async (): Promise<string> => {
    serverFailure = null
    const port = await selectServerPort({
      preferredPort: rememberedPort() ?? undefined,
    })
    serverPort = port
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      ELECTRON_RUN_AS_NODE: "1",
      PORT: String(port),
      HOST: "127.0.0.1",
      RELAY_CLIENT_DIR: CLIENT_DIR,
      RELAY_UPDATE_DIR: updatesDir(),
      RELAY_API_TOKEN: API_TOKEN,
    }
    if (app.isPackaged && !env.RELAY_DATA_DIR) {
      env.RELAY_DATA_DIR = dataDir()
    }
    const child = spawn(process.execPath, [SERVER_ENTRY], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    })
    serverProcess = child
    const logStream = serverLogStream()
    logStream?.write(`\n--- Relay server spawned ${new Date().toISOString()} ---\n`)
    child.stdout?.on("data", (chunk: Buffer) => {
      process.stdout.write(`[server] ${chunk}`)
      logStream?.write(chunk)
    })
    child.stderr?.on("data", (chunk: Buffer) => {
      process.stderr.write(`[server] ${chunk}`)
      logStream?.write(chunk)
    })
    let departureHandled = false
    const onDeparture = (message: string): void => {
      if (departureHandled) return
      departureHandled = true
      if (serverProcess === child) serverProcess = null
      serverFailure = message
      logStream?.write(`--- Relay server ${message} ${new Date().toISOString()} ---\n`)
      scheduleServerRestart()
    }
    child.on("error", (error) => {
      onDeparture(`Could not start the Relay server: ${error.message}`)
    })
    child.on("exit", (code, signal) => {
      if (serverProcess === child) serverProcess = null
      onDeparture(`Relay server exited (${signal ?? `code ${code ?? "unknown"}`})`)
    })
    const url = `http://127.0.0.1:${port}`
    await waitForHttp(`${url}/api/state`, 30_000, () => serverProcess === null)
    rememberPort(port)
    return url
  })()
  serverStarting = task
  try {
    return await task
  } finally {
    if (serverStarting === task) serverStarting = null
  }
}

const PROD_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src 'self' data: blob: https:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join("; ")

function createWindow(url: string, lockDownCsp: boolean): BrowserWindow {
  lastURL = url
  const win = new BrowserWindow({
    width: 1320,
    height: 880,
    minWidth: 920,
    minHeight: 620,
    title: "Relay",
    icon: join(APP_ROOT, "build", "icon.png"),
    show: false,
    frame: false,
    webPreferences: {
      preload: PRELOAD_ENTRY,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: !app.isPackaged,
    },
  })
  mainWindow = win
  const origin = new URL(url).origin
  win.webContents.setWindowOpenHandler(({ url }) => {
    let protocol: string | null = null
    try {
      protocol = new URL(url).protocol
    } catch {
      protocol = null
    }
    if (protocol === "https:") void shell.openExternal(url).catch(() => undefined)
    return { action: "deny" }
  })
  win.webContents.on("will-navigate", (event, target) => {
    if (new URL(target).origin !== origin) event.preventDefault()
  })
  win.webContents.session.setPermissionRequestHandler((_wc, permission, callback, details) => {
    callback(permissionGranted(permission, details, origin))
  })
  if (lockDownCsp) {
    win.webContents.session.webRequest.onHeadersReceived((details, callback) => {
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          "Content-Security-Policy": [PROD_CSP],
        },
      })
    })
  }
  const notifyMaximized = (): void => {
    if (!win.isDestroyed()) {
      win.webContents.send(
        WINDOW_CONTROL_CHANNELS.maximizedChanged,
        win.isMaximized(),
      )
    }
  }
  win.on("maximize", notifyMaximized)
  win.on("unmaximize", notifyMaximized)
  win.on("restore", notifyMaximized)
  win.once("ready-to-show", () => win.show())
  win.on("closed", () => {
    if (mainWindow === win) mainWindow = null
  })
  void win.loadURL(url)
  return win
}

interface FeedSettings {
  updateFeedType?: unknown
  updateFeedUrl?: unknown
}

function fetchFeedSettings(port: number): Promise<FeedSettings> {
  return new Promise((resolvePromise) => {
    const request = get(
      `http://127.0.0.1:${port}/api/state`,
      { headers: { "x-relay-token": API_TOKEN } },
      (response) => {
        const chunks: Buffer[] = []
        response.on("data", (chunk: Buffer) => chunks.push(chunk))
        response.on("end", () => {
          try {
            const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
              settings?: FeedSettings
            }
            resolvePromise(parsed.settings ?? {})
          } catch {
            resolvePromise({})
          }
        })
      },
    )
    request.on("error", () => resolvePromise({}))
    request.setTimeout(3000, () => {
      request.destroy()
      resolvePromise({})
    })
  })
}

function feedUrlFor(port: number, settings: FeedSettings): string {
  const remote =
    typeof settings.updateFeedUrl === "string"
      ? settings.updateFeedUrl.trim().replace(/\/+$/, "")
      : ""
  return settings.updateFeedType === "remote" && remote
    ? remote
    : `http://127.0.0.1:${port}/updates`
}

function setupAutoUpdate(port: number): void {
  if (!app.isPackaged) {
    ipcMain.on(UPDATE_CHANNELS.checkRequest, (event) => {
      const win = windowFromSender(event)
      if (!win) return
      win.webContents.send(UPDATE_CHANNELS.error, {
        message: "Update checks are only available in the installed Relay app.",
      })
    })
    return
  }
  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = true
  const sendToRenderer = (channel: string, payload: unknown): void => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send(channel, payload)
    }
  }
  let lastHashStatus: UpdateHashPayload | null = null
  autoUpdater.on("update-available", (info) => {
    console.log(`[update] available ${info.version}`)
    sendToRenderer(UPDATE_CHANNELS.available, {
      version: info.version,
      currentHash: lastHashStatus?.currentHash ?? null,
      feedHash: lastHashStatus?.feedHash ?? null,
    })
  })
  autoUpdater.on("download-progress", (progress) => {
    sendToRenderer(UPDATE_CHANNELS.progress, progress.percent)
  })
  autoUpdater.on("update-downloaded", (info) => {
    console.log(`[update] downloaded ${info.version}`)
    sendToRenderer(UPDATE_CHANNELS.downloaded, { version: info.version })
  })
  ipcMain.on(UPDATE_CHANNELS.downloadRequest, (event) => {
    if (!windowFromSender(event)) return
    void autoUpdater
      .downloadUpdate()
      .catch((error) => console.error("[update]", error))
  })
  ipcMain.on(UPDATE_CHANNELS.installRequest, (event) => {
    if (!windowFromSender(event)) return
    autoUpdater.quitAndInstall()
  })
  autoUpdater.on("update-not-available", (info) => {
    console.log(`[update] up to date (${info.version})`)
    sendToRenderer(UPDATE_CHANNELS.notAvailable, {
      version: info.version,
      currentHash: lastHashStatus?.currentHash ?? null,
      feedHash: lastHashStatus?.feedHash ?? null,
    })
  })
  autoUpdater.on("error", (error) => {
    console.error("[update]", error.message)
    sendToRenderer(UPDATE_CHANNELS.error, {
      message: friendlyUpdateError(error.message),
    })
  })
  let currentFeed = ""
  const applyFeed = async (): Promise<boolean> => {
    const url = feedUrlFor(port, await fetchFeedSettings(port))
    if (url === currentFeed) return false
    currentFeed = url
    autoUpdater.setFeedURL({ provider: "generic", url })
    console.log(`[update] feed ${url}`)
    return true
  }
  const buildInfo = ((): { payloadSha256: string | null; version: string | null } => {
    try {
      const parsed = JSON.parse(
        readFileSync(join(APP_ROOT, "dist-electron", "build-info.json"), "utf8"),
      ) as { payloadSha256?: unknown; version?: unknown }
      return {
        payloadSha256:
          typeof parsed.payloadSha256 === "string" ? parsed.payloadSha256 : null,
        version:
          typeof parsed.version === "string" && parsed.version ? parsed.version : null,
      }
    } catch {
      return { payloadSha256: null, version: null }
    }
  })()
  const embeddedHash = buildInfo.payloadSha256
  const currentVersion = buildInfo.version ?? app.getVersion()
  const fetchFeedText = async (path: string): Promise<string | null> => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 5000)
    timer.unref()
    try {
      const response = await fetch(
        `${currentFeed.replace(/\/+$/, "")}/${path}`,
        { signal: controller.signal },
      )
      if (!response.ok) return null
      return await response.text()
    } catch {
      return null
    } finally {
      clearTimeout(timer)
    }
  }
  const check = async (): Promise<void> => {
    await applyFeed()
    let forced = false
    if (embeddedHash && currentFeed) {
      const [latestYml, feedHashText] = await Promise.all([
        fetchFeedText("latest.yml"),
        fetchFeedText("build-hash.json"),
      ])
      let feedHash: string | null = null
      if (feedHashText) {
        try {
          const parsed = JSON.parse(feedHashText) as { payloadSha256?: unknown }
          feedHash = typeof parsed.payloadSha256 === "string" ? parsed.payloadSha256 : null
        } catch {
          feedHash = null
        }
      }
      const latestVersion = latestYml ? parseLatestVersion(latestYml) : null
      lastHashStatus = { currentHash: embeddedHash, feedHash, latestVersion }
      sendToRenderer(UPDATE_CHANNELS.hashStatus, lastHashStatus)
      if (
        shouldOfferHashUpdate({
          latestVersion,
          currentVersion,
          embeddedHash,
          feedHash,
        })
      ) {
        console.log("[update] same version with a different payload hash; offering update")
        ;(autoUpdater as unknown as { isUpdateAvailable: unknown }).isUpdateAvailable =
          async () => true
        forced = true
      }
    }
    try {
      await autoUpdater.checkForUpdates()
    } catch {
      // The autoUpdater "error" event reports this to the renderer.
    } finally {
      if (forced) {
        delete (autoUpdater as unknown as { isUpdateAvailable?: unknown })
          .isUpdateAvailable
      }
    }
  }
  ipcMain.on(UPDATE_CHANNELS.checkRequest, (event) => {
    if (!windowFromSender(event)) return
    void check()
  })
  setTimeout(() => void check(), 5000).unref()
  const feedTimer = setInterval(() => {
    void applyFeed().then((changed) => {
      if (changed) void check()
    })
  }, 60_000)
  feedTimer.unref()
  const checkTimer = setInterval(() => void check(), 6 * 60 * 60 * 1000)
  checkTimer.unref()
}

async function bootstrap(): Promise<void> {
  const forceSpawn = process.argv.includes("--spawn-server")
  const devURL = forceSpawn
    ? null
    : (process.env.RELAY_DEV_URL ??
      (app.isPackaged ? null : "http://localhost:4311"))
  if (devURL) {
    const reachable = await probeOK(`${devURL}/api/state`)
    if (reachable) {
      createWindow(devURL, false)
      return
    }
    if (process.env.RELAY_DEV_URL) {
      createWindow(devURL, false)
      return
    }
  }
  const url = await startServer()
  serverSupervisorArmed = true
  createWindow(url, true)
  setupAutoUpdate(Number(new URL(url).port))
}

function windowFromSender(
  event: IpcMainEvent | IpcMainInvokeEvent,
): BrowserWindow | null {
  return mainWindow && event.sender === mainWindow.webContents ? mainWindow : null
}

function lockDownProductionFeatures(): void {
  app.on("browser-window-created", (_event, win) => {
    win.webContents.on("before-input-event", (event, input) => {
      if (input.type !== "keyDown") return
      const key = input.key.toLowerCase()
      const reload = key === "f5" || (input.control && key === "r")
      if (reload) event.preventDefault()
    })
    if (!app.isPackaged) return
    win.webContents.on("devtools-opened", () => win.webContents.closeDevTools())
  })
}

function focusMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

function trayMenu(): Menu {
  const header =
    trayState.active > 0
      ? `${trayState.active} active job${trayState.active === 1 ? "" : "s"}`
      : "No active jobs"
  const attention =
    trayState.attention > 0
      ? `${trayState.attention} need${trayState.attention === 1 ? "s" : ""} attention`
      : "Nothing needs attention"
  return Menu.buildFromTemplate([
    { label: "Open Relay", click: () => focusMainWindow() },
    { type: "separator" },
    { label: header, enabled: false },
    { label: attention, enabled: false },
    { label: trayState.label || "Ready", enabled: false },
    { type: "separator" },
    {
      label: "Quit Relay",
      click: () => {
        app.quit()
      },
    },
  ])
}

function updateTray(): void {
  if (!tray) return
  const tooltip =
    trayState.active > 0 || trayState.attention > 0
      ? `Relay — ${trayState.active} active, ${trayState.attention} need attention`
      : "Relay — idle"
  tray.setToolTip(tooltip)
  tray.setContextMenu(trayMenu())
}

function createTray(): void {
  if (tray) return
  try {
    const iconPath = join(APP_ROOT, "build", "icon.png")
    const image = nativeImage.createFromPath(iconPath)
    tray = new Tray(image.isEmpty() ? nativeImage.createEmpty() : image.resize({ width: 16, height: 16 }))
    tray.on("click", () => focusMainWindow())
    updateTray()
  } catch (error) {
    console.error("[tray]", error)
  }
}

function registerWindowControlHandlers(): void {
  ipcMain.on(WINDOW_CONTROL_CHANNELS.notify, (event, payload: unknown) => {
    if (!windowFromSender(event)) return
    if (!Notification.isSupported()) return
    const record =
      payload && typeof payload === "object"
        ? (payload as Record<string, unknown>)
        : {}
    const title = typeof record.title === "string" ? record.title.slice(0, 120) : "Relay"
    const body = typeof record.body === "string" ? record.body.slice(0, 500) : ""
    const jobID = typeof record.jobID === "string" ? record.jobID : null
    const projectPath = typeof record.projectPath === "string" ? record.projectPath : null
    const notification = new Notification({ title, body })
    notification.on("click", () => {
      focusMainWindow()
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(WINDOW_CONTROL_CHANNELS.focusTask, { jobID, projectPath })
      }
    })
    notification.show()
  })
  ipcMain.on(WINDOW_CONTROL_CHANNELS.trayState, (event, payload: unknown) => {
    if (!windowFromSender(event)) return
    const record =
      payload && typeof payload === "object"
        ? (payload as Record<string, unknown>)
        : {}
    const active = Number(record.active)
    const attention = Number(record.attention)
    trayState = {
      active: Number.isFinite(active) ? Math.max(0, Math.round(active)) : 0,
      attention: Number.isFinite(attention) ? Math.max(0, Math.round(attention)) : 0,
      label: typeof record.label === "string" ? record.label.slice(0, 160) : "",
    }
    updateTray()
  })
  ipcMain.on(WINDOW_CONTROL_CHANNELS.minimize, (event) => {
    windowFromSender(event)?.minimize()
  })
  ipcMain.on(WINDOW_CONTROL_CHANNELS.toggleMaximize, (event) => {
    const win = windowFromSender(event)
    if (!win) return
    if (win.isMaximized()) win.unmaximize()
    else win.maximize()
  })
  ipcMain.on(WINDOW_CONTROL_CHANNELS.close, (event) => {
    windowFromSender(event)?.close()
  })
  ipcMain.handle(WINDOW_CONTROL_CHANNELS.isMaximized, (event) => {
    return windowFromSender(event)?.isMaximized() ?? false
  })
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  registerWindowControlHandlers()
  lockDownProductionFeatures()
  app.on("second-instance", () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  })
  void app.whenReady().then(async () => {
    createTray()
    try {
      await bootstrap()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      dialog.showErrorBox("Relay failed to start", serverFailure ?? message)
      app.quit()
    }
  })
  app.on("activate", () => {
    if (mainWindow === null && lastURL) createWindow(lastURL, true)
  })
  app.on("window-all-closed", () => {
    app.quit()
  })
  app.on("before-quit", (event) => {
    if (serverRestartTimer) {
      clearTimeout(serverRestartTimer)
      serverRestartTimer = null
    }
    const child = serverProcess
    if (!child || serverQuitStarted) return
    if (child.exitCode !== null || child.signalCode !== null) {
      if (serverProcess === child) serverProcess = null
      return
    }
    serverQuitStarted = true
    event.preventDefault()
    let finished = false
    const finish = (): void => {
      if (finished) return
      finished = true
      clearTimeout(forceTimer)
      if (serverProcess === child) serverProcess = null
      app.quit()
    }
    const forceTimer = setTimeout(() => {
      try {
        child.kill()
      } catch {
        // Already gone.
      }
      finish()
    }, 3000)
    forceTimer.unref()
    child.once("exit", finish)
    if (serverPort) {
      const controller = new AbortController()
      const abortTimer = setTimeout(() => controller.abort(), 2500)
      abortTimer.unref()
      void fetch(`http://127.0.0.1:${serverPort}/api/shutdown`, {
        method: "POST",
        headers: { "x-relay-token": API_TOKEN },
        signal: controller.signal,
      })
        .catch(() => {
          try {
            child.kill()
          } catch {
            finish()
          }
        })
        .finally(() => clearTimeout(abortTimer))
    } else {
      try {
        child.kill()
      } catch {
        finish()
      }
    }
  })
}
