interface StatusLampProps {
  tone: "live" | "good" | "bad" | "warn" | "idle"
  pulse?: boolean
  label?: string
}

export function StatusLamp({ tone, pulse = false, label }: StatusLampProps) {
  return (
    <span
      className={`lamp lamp--${tone}${pulse ? " lamp--pulse" : ""}`}
      role={label ? "img" : undefined}
      aria-label={label}
    />
  )
}
