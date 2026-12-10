export const INITIAL_SERVER_RESTART_DELAY_MS = 1000
export const MAX_SERVER_RESTART_DELAY_MS = 30_000

export function restartDelayForAttempt(attempt: number): number {
  const exponent = Math.max(0, Math.floor(attempt))
  return Math.min(
    INITIAL_SERVER_RESTART_DELAY_MS * 2 ** exponent,
    MAX_SERVER_RESTART_DELAY_MS,
  )
}
