import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactElement,
  type SyntheticEvent,
} from "react"
import type { ServerControl } from "../../shared/types"
import {
  clampHighlight,
  filterControls,
  findMentionToken,
  insertMention,
  moveHighlight,
} from "../lib/mentions"

export interface MentionMenuProps {
  controls: ServerControl[]
  highlight: number
  listboxId: string
  onSelect: (control: ServerControl) => void
  onHover?: (index: number) => void
}

export function MentionMenu({
  controls,
  highlight,
  listboxId,
  onSelect,
  onHover,
}: MentionMenuProps): ReactElement | null {
  if (controls.length === 0) return null
  const active = clampHighlight(highlight, controls.length)
  return (
    <ul className="mention-menu" role="listbox" id={listboxId}>
      {controls.map((control, index) => {
        const detail =
          control.description || (control.name !== control.id ? control.name : "")
        return (
          <li
            key={`${control.kind}:${control.id}:${index}`}
            id={`${listboxId}-option-${index}`}
            role="option"
            aria-selected={index === active}
            className={
              index === active ? "mention-menu__row is-active" : "mention-menu__row"
            }
            onMouseEnter={() => onHover?.(index)}
            onMouseDown={(event: MouseEvent<HTMLElement>) => event.preventDefault()}
            onClick={() => onSelect(control)}
          >
            <span className="mention-menu__kind">{control.kind}</span>
            <span className="mention-menu__name" title={`@${control.id}`}>@{control.id}</span>
            <span className="mention-menu__description">{detail}</span>
          </li>
        )
      })}
    </ul>
  )
}

export interface MentionFieldProps {
  controls: ServerControl[]
  mode?: "input" | "textarea"
  value: string
  onChange: (value: string) => void
  className?: string
  id?: string
  name?: string
  placeholder?: string
  autoFocus?: boolean
  maxLength?: number
  rows?: number
  disabled?: boolean
  ariaLabel?: string
  onKeyDown?: (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => void
  onPaste?: (event: ClipboardEvent<HTMLInputElement | HTMLTextAreaElement>) => void
  onFocus?: (event: FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => void
  onBlur?: (event: FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => void
}

export function MentionField({
  controls,
  mode = "input",
  value,
  onChange,
  className,
  id,
  name,
  placeholder,
  autoFocus,
  maxLength,
  rows,
  disabled,
  ariaLabel,
  onKeyDown,
  onPaste,
  onFocus,
  onBlur,
}: MentionFieldProps): ReactElement {
  const [cursor, setCursor] = useState<number | null>(null)
  const [focused, setFocused] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const [highlight, setHighlight] = useState(0)
  const fieldRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null)
  const pendingCursorRef = useRef<number | null>(null)
  const selectionLockRef = useRef(false)
  const rawID = useId()
  const listboxId = `${rawID.replace(/[^A-Za-z0-9_-]/g, "")}-mention-listbox`

  const token = cursor === null ? null : findMentionToken(value, cursor)
  const filtered = token ? filterControls(controls, token.query) : []
  const open = focused && !dismissed && token !== null && filtered.length > 0
  const active = clampHighlight(highlight, filtered.length)

  useEffect(() => {
    setHighlight(0)
  }, [token?.query])

  useEffect(() => {
    if (!open) return
    const onDocumentKeyDown = (event: {
      key: string
      preventDefault: () => void
      stopPropagation: () => void
    }) => {
      if (event.key !== "Escape") return
      event.preventDefault()
      event.stopPropagation()
      setDismissed(true)
    }
    document.addEventListener("keydown", onDocumentKeyDown, true)
    return () => {
      document.removeEventListener("keydown", onDocumentKeyDown, true)
    }
  }, [open])

  useEffect(() => {
    if (pendingCursorRef.current === null) return
    const pending = pendingCursorRef.current
    pendingCursorRef.current = null
    const element = fieldRef.current
    if (!element) return
    element.focus({ preventScroll: true })
    element.setSelectionRange(pending, pending)
    setCursor(pending)
  }, [value])

  function selectControl(control: ServerControl): void {
    if (!token || selectionLockRef.current) return
    selectionLockRef.current = true
    const result = insertMention(value, token, control.id)
    pendingCursorRef.current = result.cursor
    setCursor(result.cursor)
    setDismissed(true)
    onChange(result.value)
  }

  function handleChange(
    event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
  ): void {
    selectionLockRef.current = false
    setDismissed(false)
    setCursor(event.target.selectionStart ?? event.target.value.length)
    onChange(event.target.value)
  }

  function handleSelect(
    event: SyntheticEvent<HTMLInputElement | HTMLTextAreaElement>,
  ): void {
    setCursor(event.currentTarget.selectionStart ?? event.currentTarget.value.length)
  }

  function handleFocus(
    event: FocusEvent<HTMLInputElement | HTMLTextAreaElement>,
  ): void {
    setFocused(true)
    setCursor(event.target.selectionStart ?? event.target.value.length)
    onFocus?.(event)
  }

  function handleBlur(
    event: FocusEvent<HTMLInputElement | HTMLTextAreaElement>,
  ): void {
    setFocused(false)
    onBlur?.(event)
  }

  function handleKeyDown(
    event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>,
  ): void {
    const submitKey =
      event.key === "Enter" && (event.ctrlKey || event.metaKey || event.altKey)
    if (open && !submitKey) {
      if (event.key === "ArrowDown") {
        event.preventDefault()
        setHighlight(moveHighlight(active, 1, filtered.length))
        return
      }
      if (event.key === "ArrowUp") {
        event.preventDefault()
        setHighlight(moveHighlight(active, -1, filtered.length))
        return
      }
      if (event.key === "Escape") {
        event.preventDefault()
        event.stopPropagation()
        setDismissed(true)
        return
      }
      if (event.key === "Enter" || event.key === "Tab") {
        const control = filtered[active]
        if (control) {
          event.preventDefault()
          selectControl(control)
          return
        }
      }
    }
    onKeyDown?.(event)
  }

  const sharedProps = {
    id,
    name,
    className: className ?? (mode === "textarea" ? "textarea" : "input"),
    value,
    placeholder,
    autoFocus,
    maxLength,
    disabled,
    onChange: handleChange,
    onSelect: handleSelect,
    onKeyDown: handleKeyDown,
    onPaste,
    onFocus: handleFocus,
    onBlur: handleBlur,
    "aria-label": ariaLabel,
    role: "combobox",
    "aria-expanded": open,
    "aria-controls": open ? listboxId : undefined,
    "aria-autocomplete": "list" as const,
    "aria-activedescendant": open ? `${listboxId}-option-${active}` : undefined,
  }

  return (
    <div className="mention-field">
      {mode === "textarea" ? (
        <textarea
          {...sharedProps}
          rows={rows}
          ref={(element) => {
            fieldRef.current = element
          }}
        />
      ) : (
        <input
          {...sharedProps}
          ref={(element) => {
            fieldRef.current = element
          }}
        />
      )}
      {open ? (
        <MentionMenu
          controls={filtered}
          highlight={active}
          listboxId={listboxId}
          onSelect={selectControl}
          onHover={setHighlight}
        />
      ) : null}
    </div>
  )
}
