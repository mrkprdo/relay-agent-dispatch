import { useEffect, useState } from "react"
import { isPreviewableImage } from "../../shared/types"
import { Icon } from "./Icon"

interface AttachmentPreviewProps {
  src: string
  name: string
  mime: string
}

export function AttachmentPreview({ src, name, mime }: AttachmentPreviewProps) {
  const [open, setOpen] = useState(false)
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const failed = failedSrc === src

  useEffect(() => {
    if (!open) return
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
    }
    window.addEventListener("keydown", onKeyDown, true)
    return () => window.removeEventListener("keydown", onKeyDown, true)
  }, [open])

  useEffect(() => {
    setOpen(false)
  }, [src])

  if (!isPreviewableImage(mime)) return null

  if (failed) {
    return (
      <span className="attachment-preview attachment-preview--fallback" title={name}>
        <Icon name="paperclip" size={14} />
      </span>
    )
  }

  return (
    <>
      <button
        type="button"
        className="attachment-preview"
        aria-label={`Preview ${name}`}
        title={name}
        onClick={() => setOpen(true)}
      >
        <img src={src} alt="" onError={() => setFailedSrc(src)} />
      </button>
      {open ? (
        <div
          className="attachment-preview-overlay"
          role="dialog"
          aria-modal="true"
          aria-label={`Preview ${name}`}
          onClick={() => setOpen(false)}
        >
          <figure
            className="attachment-preview-overlay__figure"
            onClick={(event) => event.stopPropagation()}
          >
            <img
              className="attachment-preview-overlay__image"
              src={src}
              alt=""
              onError={() => {
                setFailedSrc(src)
                setOpen(false)
              }}
            />
            <figcaption className="attachment-preview-overlay__caption">{name}</figcaption>
          </figure>
        </div>
      ) : null}
    </>
  )
}
