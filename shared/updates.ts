export interface UpdateInfoPayload {
  version: string
  currentHash?: string | null
  feedHash?: string | null
}

export interface UpdateHashPayload {
  currentHash: string | null
  feedHash: string | null
  latestVersion: string | null
}

export function shortHash(hash: string | null | undefined): string {
  if (!hash) return "—"
  return hash.length > 14 ? `${hash.slice(0, 8)}…${hash.slice(-6)}` : hash
}

export interface UpdateErrorPayload {
  message: string
}

export interface RelayUpdatesApi {
  onUpdateAvailable: (callback: (info: UpdateInfoPayload) => void) => () => void
  onUpdateNotAvailable: (callback: (info: UpdateInfoPayload) => void) => () => void
  onUpdateHashStatus: (callback: (info: UpdateHashPayload) => void) => () => void
  onUpdateDownloaded: (callback: (info: UpdateInfoPayload) => void) => () => void
  onDownloadProgress: (callback: (percent: number) => void) => () => void
  onUpdateError: (callback: (info: UpdateErrorPayload) => void) => () => void
  checkNow: () => void
  download: () => void
  install: () => void
}

export function parseLatestVersion(yml: string): string | null {
  const match = /^version:\s*([^\s#]+)\s*$/m.exec(yml)
  return match?.[1] ?? null
}

export interface HashUpdateInput {
  latestVersion: string | null
  currentVersion: string
  embeddedHash: string | null
  feedHash: string | null
}

export function formatDisplayVersion(version: string): string {
  const match = /^(\d{4})\.(\d{2})\.(\d{2})-(.+)$/.exec(version)
  if (!match) return version
  return `${match[1]}-${match[2]}-${match[3]}-${match[4] ?? ""}`
}

function versionDatePrefix(version: string | null): string | null {
  if (!version) return null
  const match =
    /^(\d{4})\.(\d{2})\.(\d{2})-/.exec(version) ?? /^(\d{4})-(\d{2})-(\d{2})-/.exec(version)
  if (!match) return null
  const month = Number(match[2])
  const day = Number(match[3])
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  return `${match[1]}${match[2]}${match[3]}`
}

export function shouldOfferHashUpdate(input: HashUpdateInput): boolean {
  if (
    !input.latestVersion ||
    !input.embeddedHash ||
    !input.feedHash ||
    input.embeddedHash === input.feedHash
  ) {
    return false
  }
  if (input.latestVersion === input.currentVersion) return true
  const latestDate = versionDatePrefix(input.latestVersion)
  const currentDate = versionDatePrefix(input.currentVersion)
  return latestDate !== null && latestDate === currentDate
}

export function friendlyUpdateError(message: string): string {
  if (/latest\.yml/i.test(message) && /\b404\b/.test(message)) {
    return "latest.yml was not found in the update feed. Point the feed folder at the folder containing latest.yml (the release folder created by packaging) and try again."
  }
  const firstLine = message.split(/\r?\n/)[0]?.trim() ?? message
  return firstLine.length > 300 ? `${firstLine.slice(0, 297)}...` : firstLine
}

export const UPDATE_CHANNELS = {
  available: "relay-update:available",
  notAvailable: "relay-update:not-available",
  hashStatus: "relay-update:hash-status",
  downloaded: "relay-update:downloaded",
  progress: "relay-update:progress",
  error: "relay-update:error",
  checkRequest: "relay-update:check-request",
  downloadRequest: "relay-update:download-request",
  installRequest: "relay-update:install-request",
} as const
