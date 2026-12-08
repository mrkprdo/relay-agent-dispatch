export interface FollowUpTarget {
  sessionID?: string | null
  finishedAt?: number | null
}

export function pickFollowUpSession(
  targets: readonly FollowUpTarget[],
  initialSessionID?: string | null,
): string {
  if (initialSessionID) {
    const match = targets.find((target) => target.sessionID === initialSessionID)
    if (match) return initialSessionID
  }
  let latest: FollowUpTarget | undefined
  for (const target of targets) {
    if (!latest || (target.finishedAt ?? 0) > (latest.finishedAt ?? 0)) {
      latest = target
    }
  }
  return latest?.sessionID ?? ""
}
