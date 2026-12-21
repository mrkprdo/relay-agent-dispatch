import { randomBytes } from "node:crypto"
import type { IncomingHttpHeaders } from "node:http"

export const RELAY_TOKEN_HEADER = "x-relay-token"
export const RELAY_TOKEN_COOKIE = "relay_token"
export const RELAY_TOKEN_META = "relay-api-token"

export function createApiToken(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.RELAY_API_TOKEN?.trim()
  if (configured) return configured
  return randomBytes(24).toString("hex")
}

function hostnameOf(value: string): string | null {
  const trimmed = value.trim().toLowerCase()
  if (!trimmed) return null
  try {
    return new URL(`http://${trimmed}`).hostname.replace(/^\[|\]$/g, "")
  } catch {
    return null
  }
}

export function isLoopbackHostHeader(
  hostHeader: string | undefined,
  extraHosts: readonly string[] = [],
): boolean {
  if (!hostHeader) return false
  const hostname = hostnameOf(hostHeader)
  if (!hostname) return false
  const allowed = new Set(["127.0.0.1", "localhost", "::1"])
  for (const extra of extraHosts) {
    const normalized = hostnameOf(extra)
    if (normalized) allowed.add(normalized)
  }
  return allowed.has(hostname)
}

export function isAllowedOrigin(
  originHeader: string | undefined,
  hostHeader: string | undefined,
  extraOrigins: readonly string[] = [],
): boolean {
  if (!originHeader) return true
  if (!hostHeader) return false
  const expected = new Set<string>()
  for (const scheme of ["http", "https"]) {
    const value = `${scheme}://${hostHeader.trim().toLowerCase()}`
    try {
      expected.add(new URL(value).origin)
    } catch {
      return false
    }
  }
  for (const extra of extraOrigins) {
    try {
      expected.add(new URL(extra).origin)
    } catch {
      // Ignore malformed configuration entries.
    }
  }
  try {
    return expected.has(new URL(originHeader).origin)
  } catch {
    return false
  }
}

export function isAllowedFetchSite(value: string | undefined): boolean {
  if (!value) return true
  const normalized = value.trim().toLowerCase()
  return normalized === "same-origin" || normalized === "none"
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {}
  if (!header) return cookies
  for (const part of header.split(";")) {
    const index = part.indexOf("=")
    if (index === -1) continue
    const name = part.slice(0, index).trim()
    const value = part.slice(index + 1).trim()
    if (name) cookies[name] = value
  }
  return cookies
}

export function requestAuthToken(headers: IncomingHttpHeaders): string | null {
  const rawHeader = headers[RELAY_TOKEN_HEADER]
  const header = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader
  if (typeof header === "string" && header.trim()) return header.trim()
  const cookie = parseCookies(
    typeof headers.cookie === "string" ? headers.cookie : undefined,
  )[RELAY_TOKEN_COOKIE]
  return cookie?.trim() || null
}

export function isAuthorizedToken(
  headers: IncomingHttpHeaders,
  expected: string,
): boolean {
  const actual = requestAuthToken(headers)
  if (!actual || !expected) return false
  if (actual.length !== expected.length) return false
  let mismatch = 0
  for (let index = 0; index < actual.length; index += 1) {
    mismatch |= actual.charCodeAt(index) ^ expected.charCodeAt(index)
  }
  return mismatch === 0
}

export function relayCookie(token: string): string {
  return `${RELAY_TOKEN_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/`
}

export function injectClientToken(html: string, token: string): string {
  if (!token) return html
  const meta = `<meta name="${RELAY_TOKEN_META}" content="${token}" />`
  if (html.includes(`name="${RELAY_TOKEN_META}"`)) return html
  return html.replace("</head>", `    ${meta}\n  </head>`)
}

export function parseAllowedHosts(value: string | undefined): string[] {
  if (!value) return []
  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
}

export function parseAllowedOrigins(value: string | undefined): string[] {
  if (!value) return []
  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
}
