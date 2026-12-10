import {
  Hct,
  MaterialDynamicColors,
  SchemeVibrant,
  argbFromHex,
  customColor,
  hexFromArgb,
  type DynamicColor,
} from "@material/material-color-utilities"
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react"

export type ThemeMode = "system" | "light" | "dark"

export interface ThemePreferences {
  mode: ThemeMode
  source: string
}

export interface SourceColor {
  name: string
  value: string
}

export const SOURCE_COLORS: SourceColor[] = [
  { name: "Teal", value: "#006A6A" },
  { name: "Cobalt", value: "#3D5AFE" },
  { name: "Ember", value: "#B02A00" },
  { name: "Violet", value: "#7C4DFF" },
  { name: "Lime", value: "#5B6C00" },
  { name: "Rose", value: "#B0005A" },
]

export const DEFAULT_THEME: ThemePreferences = {
  mode: "system",
  source: SOURCE_COLORS[0]?.value ?? "#006A6A",
}

export function normalizeSourceColor(value: unknown): string | null {
  if (typeof value !== "string") return null
  const hex = value.trim().replace(/^#/, "")
  if (!/^[0-9a-f]{6}$/i.test(hex)) return null
  return `#${hex.toLowerCase()}`
}

export function sameSourceColor(a: unknown, b: unknown): boolean {
  const normalizedA = normalizeSourceColor(a)
  return normalizedA !== null && normalizedA === normalizeSourceColor(b)
}

export function isCustomSourceColor(source: unknown): boolean {
  const normalized = normalizeSourceColor(source)
  if (!normalized) return false
  return !SOURCE_COLORS.some((preset) => sameSourceColor(preset.value, normalized))
}

const STORAGE_KEY = "relay.theme"
const themeCache = new Map<string, Record<string, string>>()

const STANDARD_ROLES: Array<[string, DynamicColor]> = [
  ["primary", MaterialDynamicColors.primary],
  ["on-primary", MaterialDynamicColors.onPrimary],
  ["primary-container", MaterialDynamicColors.primaryContainer],
  ["on-primary-container", MaterialDynamicColors.onPrimaryContainer],
  ["inverse-primary", MaterialDynamicColors.inversePrimary],
  ["primary-fixed", MaterialDynamicColors.primaryFixed],
  ["primary-fixed-dim", MaterialDynamicColors.primaryFixedDim],
  ["on-primary-fixed", MaterialDynamicColors.onPrimaryFixed],
  ["on-primary-fixed-variant", MaterialDynamicColors.onPrimaryFixedVariant],
  ["secondary", MaterialDynamicColors.secondary],
  ["on-secondary", MaterialDynamicColors.onSecondary],
  ["secondary-container", MaterialDynamicColors.secondaryContainer],
  ["on-secondary-container", MaterialDynamicColors.onSecondaryContainer],
  ["secondary-fixed", MaterialDynamicColors.secondaryFixed],
  ["secondary-fixed-dim", MaterialDynamicColors.secondaryFixedDim],
  ["on-secondary-fixed", MaterialDynamicColors.onSecondaryFixed],
  ["on-secondary-fixed-variant", MaterialDynamicColors.onSecondaryFixedVariant],
  ["tertiary", MaterialDynamicColors.tertiary],
  ["on-tertiary", MaterialDynamicColors.onTertiary],
  ["tertiary-container", MaterialDynamicColors.tertiaryContainer],
  ["on-tertiary-container", MaterialDynamicColors.onTertiaryContainer],
  ["tertiary-fixed", MaterialDynamicColors.tertiaryFixed],
  ["tertiary-fixed-dim", MaterialDynamicColors.tertiaryFixedDim],
  ["on-tertiary-fixed", MaterialDynamicColors.onTertiaryFixed],
  ["on-tertiary-fixed-variant", MaterialDynamicColors.onTertiaryFixedVariant],
  ["error", MaterialDynamicColors.error],
  ["on-error", MaterialDynamicColors.onError],
  ["error-container", MaterialDynamicColors.errorContainer],
  ["on-error-container", MaterialDynamicColors.onErrorContainer],
  ["surface", MaterialDynamicColors.surface],
  ["surface-dim", MaterialDynamicColors.surfaceDim],
  ["surface-bright", MaterialDynamicColors.surfaceBright],
  ["surface-container-lowest", MaterialDynamicColors.surfaceContainerLowest],
  ["surface-container-low", MaterialDynamicColors.surfaceContainerLow],
  ["surface-container", MaterialDynamicColors.surfaceContainer],
  ["surface-container-high", MaterialDynamicColors.surfaceContainerHigh],
  ["surface-container-highest", MaterialDynamicColors.surfaceContainerHighest],
  ["on-surface", MaterialDynamicColors.onSurface],
  ["on-surface-variant", MaterialDynamicColors.onSurfaceVariant],
  ["outline", MaterialDynamicColors.outline],
  ["outline-variant", MaterialDynamicColors.outlineVariant],
  ["inverse-surface", MaterialDynamicColors.inverseSurface],
  ["inverse-on-surface", MaterialDynamicColors.inverseOnSurface],
  ["scrim", MaterialDynamicColors.scrim],
  ["shadow", MaterialDynamicColors.shadow],
  ["surface-tint", MaterialDynamicColors.surfaceTint],
]

const CUSTOM_ROLES = [
  { name: "success", value: "#2E7D32" },
  { name: "warning", value: "#F9A825" },
  { name: "info", value: "#0288D1" },
]

function resolveDark(mode: ThemeMode): boolean {
  if (mode === "dark") return true
  if (mode === "light") return false
  if (typeof window === "undefined") return false
  return window.matchMedia("(prefers-color-scheme: dark)").matches
}

export function themeVars(source: string, dark: boolean): Record<string, string> {
  const key = `${source}:${dark ? "dark" : "light"}`
  const cached = themeCache.get(key)
  if (cached) return cached

  const sourceArgb = argbFromHex(source)
  const scheme = new SchemeVibrant(Hct.fromInt(sourceArgb), dark, 0)
  const vars: Record<string, string> = {}
  for (const [name, role] of STANDARD_ROLES) {
    vars[`--md-sys-color-${name}`] = hexFromArgb(role.getArgb(scheme))
  }
  vars["--md-sys-color-background"] = vars["--md-sys-color-surface"] ?? "#fbf8ff"
  vars["--md-sys-color-on-background"] = vars["--md-sys-color-on-surface"] ?? "#1b1b21"
  vars["--md-sys-color-surface-variant"] =
    vars["--md-sys-color-surface-container-highest"] ?? "#e4e1e9"

  for (const custom of CUSTOM_ROLES) {
    const group = customColor(sourceArgb, {
      name: custom.name,
      value: argbFromHex(custom.value),
      blend: true,
    })
    const roles = dark ? group.dark : group.light
    vars[`--md-sys-color-${custom.name}`] = hexFromArgb(roles.color)
    vars[`--md-sys-color-on-${custom.name}`] = hexFromArgb(roles.onColor)
    vars[`--md-sys-color-${custom.name}-container`] = hexFromArgb(roles.colorContainer)
    vars[`--md-sys-color-on-${custom.name}-container`] = hexFromArgb(roles.onColorContainer)
  }

  themeCache.set(key, vars)
  return vars
}

export function applyTheme(preferences: ThemePreferences): "light" | "dark" {
  if (typeof document === "undefined") return "light"
  const dark = resolveDark(preferences.mode)
  const vars = themeVars(preferences.source, dark)
  const root = document.documentElement
  for (const [name, value] of Object.entries(vars)) {
    root.style.setProperty(name, value)
  }
  root.dataset.theme = dark ? "dark" : "light"
  root.style.colorScheme = dark ? "dark" : "light"
  root.style.setProperty("--relay-source", preferences.source)
  const meta =
    document.querySelector<HTMLMetaElement>('meta[name="theme-color"]') ??
    document.head.appendChild(document.createElement("meta"))
  meta.name = "theme-color"
  meta.content = vars["--md-sys-color-surface"] ?? "#fbf8ff"
  return dark ? "dark" : "light"
}

function readPreferences(): ThemePreferences {
  if (typeof window === "undefined") return DEFAULT_THEME
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    const parsed = raw ? (JSON.parse(raw) as Partial<ThemePreferences>) : {}
    const query = new URLSearchParams(window.location.search)
    const queryMode = query.get("theme")
    const mode =
      queryMode === "light" || queryMode === "dark" || queryMode === "system"
        ? queryMode
        : parsed.mode === "light" || parsed.mode === "dark" || parsed.mode === "system"
          ? parsed.mode
          : DEFAULT_THEME.mode
    const querySource = query.get("source")
    const source = normalizeSourceColor(parsed.source) ?? DEFAULT_THEME.source
    return {
      mode,
      source: normalizeSourceColor(querySource) ?? source,
    }
  } catch {
    return DEFAULT_THEME
  }
}

interface ThemeContextValue {
  mode: ThemeMode
  source: string
  resolved: "light" | "dark"
  setMode: (mode: ThemeMode) => void
  setSource: (source: string) => void
  toggle: () => void
}

const ThemeContext = createContext<ThemeContextValue | null>(null)

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preferences, setPreferences] = useState<ThemePreferences>(readPreferences)
  const [resolved, setResolved] = useState<"light" | "dark">(() =>
    resolveDark(preferences.mode) ? "dark" : "light",
  )

  useEffect(() => {
    setResolved(applyTheme(preferences))
    if (!window.location.search.match(/[?&](theme|source)=/)) {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences))
    }
    if (preferences.mode !== "system") return
    const media = window.matchMedia("(prefers-color-scheme: dark)")
    const onChange = () => setResolved(applyTheme(preferences))
    media.addEventListener("change", onChange)
    return () => media.removeEventListener("change", onChange)
  }, [preferences])

  const setMode = useCallback((mode: ThemeMode) => {
    setPreferences((current) => ({ ...current, mode }))
  }, [])

  const setSource = useCallback((source: string) => {
    const normalized = normalizeSourceColor(source)
    if (!normalized) return
    setPreferences((current) => ({ ...current, source: normalized }))
  }, [])

  const toggle = useCallback(() => {
    setPreferences((current) => {
      const dark = resolveDark(current.mode)
      return { ...current, mode: dark ? "light" : "dark" }
    })
  }, [])

  const value = useMemo<ThemeContextValue>(
    () => ({
      mode: preferences.mode,
      source: preferences.source,
      resolved,
      setMode,
      setSource,
      toggle,
    }),
    [preferences.mode, preferences.source, resolved, setMode, setSource, toggle],
  )

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function useTheme(): ThemeContextValue {
  const value = useContext(ThemeContext)
  if (!value) throw new Error("useTheme must be used inside ThemeProvider")
  return value
}

const initialPreferences = readPreferences()
applyTheme(initialPreferences)
