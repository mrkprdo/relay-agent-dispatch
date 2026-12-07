export function isTelegramToken(value: string | null | undefined): boolean {
  return typeof value === "string" && /^\d{5,}:[A-Za-z0-9_-]{30,}$/.test(value.trim())
}
