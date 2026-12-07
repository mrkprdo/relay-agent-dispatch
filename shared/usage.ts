import type { SessionUsage, TokenUsage } from "./types"

export function zeroTokenUsage(): TokenUsage {
  return { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 }
}

export function zeroSessionUsage(): SessionUsage {
  return { cost: 0, tokens: zeroTokenUsage() }
}

export function tokenUsageTotal(tokens: TokenUsage): number {
  return tokens.input + tokens.output + tokens.reasoning + tokens.cacheRead + tokens.cacheWrite
}

export function addTokenUsage(into: TokenUsage, delta: TokenUsage): TokenUsage {
  into.input += delta.input
  into.output += delta.output
  into.reasoning += delta.reasoning
  into.cacheRead += delta.cacheRead
  into.cacheWrite += delta.cacheWrite
  return into
}

export function diffTokenUsage(next: TokenUsage, previous: TokenUsage): TokenUsage {
  return {
    input: Math.max(0, next.input - previous.input),
    output: Math.max(0, next.output - previous.output),
    reasoning: Math.max(0, next.reasoning - previous.reasoning),
    cacheRead: Math.max(0, next.cacheRead - previous.cacheRead),
    cacheWrite: Math.max(0, next.cacheWrite - previous.cacheWrite),
  }
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0
}

export function normalizeTokenUsage(raw: unknown): TokenUsage {
  if (!raw || typeof raw !== "object") return zeroTokenUsage()
  const value = raw as Partial<TokenUsage> & { cache?: { read?: unknown; write?: unknown } }
  return {
    input: count(value.input),
    output: count(value.output),
    reasoning: count(value.reasoning),
    cacheRead: count(value.cacheRead ?? value.cache?.read),
    cacheWrite: count(value.cacheWrite ?? value.cache?.write),
  }
}

export function normalizeSessionUsage(raw: unknown): SessionUsage | undefined {
  if (!raw || typeof raw !== "object") return undefined
  const value = raw as Partial<SessionUsage>
  return { cost: count(value.cost), tokens: normalizeTokenUsage(value.tokens) }
}
