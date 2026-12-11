import { useEffect, useRef, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { Icon } from "./Icon"

interface SheetProps {
  open: boolean
  onClose: () => void
  title: string
  meta?: string
  children: ReactNode
  footer?: ReactNode
  size?: "md" | "lg" | "xl"
  variant?: "side" | "dialog"
  disableEscape?: boolean
}

export function Sheet({
  open,
  onClose,
  title,
  meta,
  children,
  footer,
  size = "md",
  variant = "side",
  disableEscape = false,
}: SheetProps) {
  const panelRef = useRef<HTMLDivElement>(null)
  const previousFocus = useRef<HTMLElement | null>(null)
  const onCloseRef = useRef(onClose)
  const disableEscapeRef = useRef(disableEscape)

  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  useEffect(() => {
    disableEscapeRef.current = disableEscape
  }, [disableEscape])

  useEffect(() => {
    if (!open) return
    previousFocus.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !disableEscapeRef.current) {
        onCloseRef.current()
        return
      }
      if (event.key !== "Tab" || !panelRef.current) return
      const focusable = panelRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      )
      if (focusable.length === 0) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (!first || !last) return
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener("keydown", onKeyDown)
    const previous = document.body.style.overflow
    document.body.style.overflow = "hidden"
    const frame = window.requestAnimationFrame(() => {
      const panel = panelRef.current
      if (!panel) return
      const active = document.activeElement
      if (active instanceof HTMLElement && active !== panel && panel.contains(active)) return
      const field = panel.querySelector<HTMLElement>(
        'input:not([type="hidden"]), textarea, select',
      )
      ;(field ?? panel).focus()
    })
    return () => {
      window.cancelAnimationFrame(frame)
      document.removeEventListener("keydown", onKeyDown)
      document.body.style.overflow = previous
      if (previousFocus.current?.isConnected) previousFocus.current.focus()
    }
  }, [open])

  if (!open) return null

  return createPortal(
    <div
      className={`sheet-backdrop sheet-backdrop--${variant}`}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        className={`sheet sheet--${size} sheet--${variant}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        ref={panelRef}
      >
        <header className="sheet__head">
          <div className="sheet__heading">
            <h2 className="sheet__title">{title}</h2>
            {meta ? <p className="sheet__meta">{meta}</p> : null}
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Close">
            <Icon name="x" size={22} />
          </button>
        </header>
        <div className="sheet__body">{children}</div>
        {footer ? <footer className="sheet__foot">{footer}</footer> : null}
      </div>
    </div>,
    document.body,
  )
}
