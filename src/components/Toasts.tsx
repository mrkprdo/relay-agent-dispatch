import { Icon } from "./Icon"

export interface ToastItem {
  id: string
  kind: "error" | "info" | "success" | "warning"
  message: string
}

interface ToastsProps {
  items: ToastItem[]
  onDismiss: (id: string) => void
}

export function Toasts({ items, onDismiss }: ToastsProps) {
  return (
    <div className="toasts" role="status" aria-live="polite">
      {items.map((item) => (
        <div key={item.id} className={`toast toast--${item.kind}`}>
          <span className="toast__icon">
            <Icon
              name={
                item.kind === "error"
                  ? "alert"
                  : item.kind === "success"
                    ? "check"
                    : "dot"
              }
              size={14}
            />
          </span>
          <span className="toast__text">{item.message}</span>
          <button
            className="toast__close"
            onClick={() => onDismiss(item.id)}
            aria-label="Dismiss notification"
          >
            <Icon name="x" size={13} />
          </button>
        </div>
      ))}
    </div>
  )
}
