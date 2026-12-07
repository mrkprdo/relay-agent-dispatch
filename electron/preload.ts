import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron"
import {
  WINDOW_CONTROL_CHANNELS,
  type RelayWindowControls,
} from "../shared/window-controls"
import {
  UPDATE_CHANNELS,
  type RelayUpdatesApi,
  type UpdateErrorPayload,
  type UpdateHashPayload,
  type UpdateInfoPayload,
} from "../shared/updates"

const controls: RelayWindowControls = {
  minimize: () => ipcRenderer.send(WINDOW_CONTROL_CHANNELS.minimize),
  toggleMaximize: () => ipcRenderer.send(WINDOW_CONTROL_CHANNELS.toggleMaximize),
  close: () => ipcRenderer.send(WINDOW_CONTROL_CHANNELS.close),
  isMaximized: () => ipcRenderer.invoke(WINDOW_CONTROL_CHANNELS.isMaximized),
  onMaximizedChange: (callback) => {
    const listener = (_event: IpcRendererEvent, maximized: boolean) =>
      callback(maximized === true)
    ipcRenderer.on(WINDOW_CONTROL_CHANNELS.maximizedChanged, listener)
    return () =>
      ipcRenderer.removeListener(WINDOW_CONTROL_CHANNELS.maximizedChanged, listener)
  },
}

contextBridge.exposeInMainWorld("relayWindow", controls)

function onInfo(
  channel: string,
  callback: (info: UpdateInfoPayload) => void,
): () => void {
  const listener = (_event: IpcRendererEvent, info: UpdateInfoPayload) =>
    callback({
      version: String(info?.version ?? ""),
      currentHash: typeof info?.currentHash === "string" ? info.currentHash : null,
      feedHash: typeof info?.feedHash === "string" ? info.feedHash : null,
    })
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

function onHashStatus(
  callback: (info: UpdateHashPayload) => void,
): () => void {
  const listener = (_event: IpcRendererEvent, info: UpdateHashPayload) =>
    callback({
      currentHash: typeof info?.currentHash === "string" ? info.currentHash : null,
      feedHash: typeof info?.feedHash === "string" ? info.feedHash : null,
      latestVersion:
        typeof info?.latestVersion === "string" ? info.latestVersion : null,
    })
  ipcRenderer.on(UPDATE_CHANNELS.hashStatus, listener)
  return () => ipcRenderer.removeListener(UPDATE_CHANNELS.hashStatus, listener)
}

function onError(
  callback: (info: UpdateErrorPayload) => void,
): () => void {
  const listener = (_event: IpcRendererEvent, info: UpdateErrorPayload) =>
    callback({
      message: String(info?.message ?? "Update check failed"),
    })
  ipcRenderer.on(UPDATE_CHANNELS.error, listener)
  return () => ipcRenderer.removeListener(UPDATE_CHANNELS.error, listener)
}

const updates: RelayUpdatesApi = {
  onUpdateAvailable: (callback) => onInfo(UPDATE_CHANNELS.available, callback),
  onUpdateNotAvailable: (callback) => onInfo(UPDATE_CHANNELS.notAvailable, callback),
  onUpdateDownloaded: (callback) => onInfo(UPDATE_CHANNELS.downloaded, callback),
  onUpdateHashStatus: onHashStatus,
  onUpdateError: onError,
  checkNow: () => ipcRenderer.send(UPDATE_CHANNELS.checkRequest),
  onDownloadProgress: (callback) => {
    const listener = (_event: IpcRendererEvent, percent: number) =>
      callback(typeof percent === "number" && Number.isFinite(percent) ? percent : 0)
    ipcRenderer.on(UPDATE_CHANNELS.progress, listener)
    return () => ipcRenderer.removeListener(UPDATE_CHANNELS.progress, listener)
  },
  download: () => ipcRenderer.send(UPDATE_CHANNELS.downloadRequest),
  install: () => ipcRenderer.send(UPDATE_CHANNELS.installRequest),
}

contextBridge.exposeInMainWorld("relayUpdates", updates)
