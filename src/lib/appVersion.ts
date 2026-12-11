export const FALLBACK_APP_VERSION = "0.0.0-dev"

export function resolveAppVersion(value: unknown): string {
  return typeof value === "string" && value.trim() ? value.trim() : FALLBACK_APP_VERSION
}

export const APP_VERSION = resolveAppVersion(
  import.meta.env && import.meta.env.VITE_APP_VERSION,
)
