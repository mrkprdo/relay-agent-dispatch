import { Sheet } from "./Sheet"

interface ConfirmDialogProps {
  open: boolean
  title: string
  message: string
  confirmLabel: string
  tone?: "danger" | "primary"
  onClose: () => void
  onConfirm: () => void
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  tone = "primary",
  onClose,
  onConfirm,
}: ConfirmDialogProps) {
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title}
      size="md"
      variant="dialog"
      footer={
        <div className="confirm-actions">
          <button className="button button--outlined" onClick={onClose}>
            Cancel
          </button>
          <button
            className={`button ${tone === "danger" ? "button--danger" : "button--filled"}`}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      }
    >
      <p className="confirm-copy">{message}</p>
    </Sheet>
  )
}
