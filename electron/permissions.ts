export interface PermissionRequestDetails {
  requestingUrl: string
  isMainFrame: boolean
}

export function permissionGranted(
  permission: string,
  details: PermissionRequestDetails,
  appOrigin: string,
): boolean {
  if (permission !== "clipboard-sanitized-write") return false
  if (!details.isMainFrame) return false
  try {
    return new URL(details.requestingUrl).origin === appOrigin
  } catch {
    return false
  }
}
