import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"

export const UNKNOWN_VERSION = "0.0.0-unknown"
export const FALLBACK_VERSION = UNKNOWN_VERSION

function dateParts(value) {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) throw new TypeError("Invalid date")
  return {
    year: String(date.getUTCFullYear()).padStart(4, "0"),
    month: String(date.getUTCMonth() + 1).padStart(2, "0"),
    day: String(date.getUTCDate()).padStart(2, "0"),
  }
}

function hashSegment(segment) {
  if (typeof segment !== "string") return "unknown"
  const value = segment.trim().toLowerCase()
  if (value === "unknown") return "unknown"
  return /^[0-9a-f]+$/.test(value) ? value.slice(0, 6) : value
}

export function isCommitHash(value) {
  return typeof value === "string" && /^[0-9a-f]{6,}$/i.test(value.trim())
}

export function shortHash(commitHash) {
  if (typeof commitHash !== "string") return "unknown"
  const value = commitHash.trim().toLowerCase()
  if (value === "unknown") return "unknown"
  return /^[0-9a-f]{6,}$/.test(value) ? value.slice(0, 6) : "unknown"
}

export function makeBuildVersion(date, commitHash) {
  const { year, month, day } = dateParts(date)
  return `${year}.${month}.${day}-${shortHash(commitHash)}`
}

export function makeDisplayVersion(date, commitHash) {
  const { year, month, day } = dateParts(date)
  return `${year}-${month}-${day}-${shortHash(commitHash)}`
}

export function normalizeVersion(version) {
  if (typeof version !== "string" || !version.trim()) return UNKNOWN_VERSION
  const value = version.trim()
  const display = value.match(/^(\d{4})-(\d{2})-(\d{2})-([0-9a-f]+|unknown)$/i)
  if (display)
    return `${display[1]}.${display[2]}.${display[3]}-${hashSegment(display[4])}`
  const semver = value.match(/^(\d{4})\.(\d{2})\.(\d{2})-([0-9a-f]+|unknown)$/i)
  if (semver)
    return `${semver[1]}.${semver[2]}.${semver[3]}-${hashSegment(semver[4])}`
  return value
}

export const normalizeBuildVersion = normalizeVersion
export const toSemverVersion = normalizeVersion

export function toDisplayVersion(version) {
  if (typeof version !== "string" || !version.trim()) return UNKNOWN_VERSION
  const value = version.trim()
  const semver = value.match(/^(\d{4})\.(\d{2})\.(\d{2})-(.+)$/)
  if (semver)
    return `${semver[1]}-${semver[2]}-${semver[3]}-${hashSegment(semver[4])}`
  const display = value.match(/^(\d{4})-(\d{2})-(\d{2})-([0-9a-f]+|unknown)$/i)
  if (display)
    return `${display[1]}-${display[2]}-${display[3]}-${hashSegment(display[4])}`
  return value
}

export function displayVersion(versionOrDate, commitHash) {
  if (commitHash !== undefined) return makeDisplayVersion(versionOrDate, commitHash)
  return toDisplayVersion(versionOrDate)
}

export function headCommitHash(rootDir) {
  try {
    const output = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: rootDir ?? process.cwd(),
      encoding: "utf8",
      windowsHide: true,
      stdio: ["ignore", "pipe", "ignore"],
    })
    const hash = output.trim().toLowerCase()
    return /^[0-9a-f]{6,}$/.test(hash) ? hash : null
  } catch {
    return null
  }
}

export const gitHeadHash = headCommitHash

export function currentBuildVersion(rootDir, env, options) {
  const dir = rootDir ?? process.cwd()
  const environment = env ?? process.env
  const date = options?.date ?? options?.now ?? new Date()
  const head = headCommitHash(dir)
  if (head) return makeBuildVersion(date, head)
  const envVersion =
    typeof environment?.RELAY_BUILD_VERSION === "string"
      ? environment.RELAY_BUILD_VERSION.trim()
      : ""
  if (envVersion) {
    if (/^[0-9a-f]{6,}$/i.test(envVersion)) return makeBuildVersion(date, envVersion)
    return normalizeVersion(envVersion)
  }
  try {
    const parsed = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"))
    if (typeof parsed?.version === "string" && parsed.version.trim())
      return normalizeVersion(parsed.version)
  } catch {
    return UNKNOWN_VERSION
  }
  return UNKNOWN_VERSION
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(currentBuildVersion(process.cwd(), process.env))
}
