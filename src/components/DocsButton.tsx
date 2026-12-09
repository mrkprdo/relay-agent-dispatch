import { MANUAL_SECTIONS } from "../manual/content"
import { Icon } from "./Icon"

export interface DocsButtonProps {
  docs: string
  label?: string
  className?: string
}

export function DocsButton({ docs, label, className }: DocsButtonProps) {
  const section = MANUAL_SECTIONS.find((entry) => entry.id === docs)
  const accessibleLabel = label ?? `Open manual: ${section?.title ?? "Manual"}`
  const classes = className ? `icon-button ${className}` : "icon-button"
  return (
    <button
      type="button"
      className={classes}
      data-docs={docs}
      aria-label={accessibleLabel}
      title={accessibleLabel}
      onClick={() => {
        if (typeof window === "undefined") return
        window.dispatchEvent(
          new CustomEvent("relay:open-manual", { detail: { topic: docs } }),
        )
      }}
    >
      <Icon name="question" size={14} />
    </button>
  )
}
