import { useEffect, useState } from "react"
import type { DirectoryListing } from "../../shared/types"
import { api } from "../api"
import { Icon } from "./Icon"
import { Sheet } from "./Sheet"

interface FolderPickerProps {
  open: boolean
  initialPath: string
  onClose: () => void
  onSelect: (path: string) => void
}

export function FolderPicker({ open, initialPath, onClose, onSelect }: FolderPickerProps) {
  const [listing, setListing] = useState<DirectoryListing | null>(null)
  const [input, setInput] = useState("")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function load(path: string) {
    setLoading(true)
    setError(null)
    try {
      const result = await api.listDirectories(path)
      setListing(result)
      setInput(result.path)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not read this folder")
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (!open) return
    setListing(null)
    void load(initialPath)
  }, [open, initialPath])

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Choose project folder"
      meta="Choose the working tree every agent will share"
      size="lg"
      variant="dialog"
      footer={
        <>
          <span className="sheet__hint">
            {listing ? `${listing.entries.length} folders` : "Loading"}
          </span>
          <div className="sheet__actions">
            <button className="button button--ghost" onClick={onClose} type="button">
              Cancel
            </button>
            <button
              className="button button--primary"
              onClick={() => {
                if (listing) {
                  onSelect(listing.path)
                  onClose()
                }
              }}
              disabled={!listing || loading}
            >
              <Icon name="check" size={14} />
              Use this folder
            </button>
          </div>
        </>
      }
    >
      <div className="picker">
        <div className="picker__bar">
          <button
            className="icon-button"
            onClick={() => listing?.parent && void load(listing.parent)}
            disabled={!listing?.parent || loading}
            aria-label="Parent folder"
          >
            <Icon name="arrow-up" size={16} />
          </button>
          <form
            className="picker__path"
            onSubmit={(event) => {
              event.preventDefault()
              void load(input)
            }}
          >
            <Icon name="folder" size={14} />
            <input
              value={input}
              onChange={(event) => setInput(event.target.value)}
              spellCheck={false}
              aria-label="Folder path"
            />
            <button className="mini-button" type="submit" aria-label="Open path" disabled={loading}>
              Go
            </button>
          </form>
        </div>

        <div className="picker__roots">
          {listing?.roots.map((root) => (
            <button
              key={root.path}
              className="chip chip--button"
              onClick={() => void load(root.path)}
              disabled={loading}
            >
              {root.name}
            </button>
          ))}
        </div>

        <div className="picker__list">
          {loading ? (
            <div className="picker__state">
              <Icon name="loader" size={18} className="spin" />
              Reading folder…
            </div>
          ) : null}
          {error ? (
            <div className="picker__state picker__state--error">
              <Icon name="alert" size={18} />
              <span>{error}</span>
              <button className="text-button" onClick={() => void load(input)}>
                Retry
              </button>
            </div>
          ) : null}
          {!loading && listing
            ? listing.entries.map((entry) => (
                <button
                  key={entry.path}
                  className="picker__row"
                  onDoubleClick={() => void load(entry.path)}
                  onClick={() => setInput(entry.path)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault()
                      void load(entry.path)
                    }
                  }}
                >
                  <Icon name="folder" size={15} />
                  <span>{entry.name}</span>
                  <Icon name="chevron-right" size={13} className="picker__chevron" />
                </button>
              ))
            : null}
          {!loading && listing && listing.entries.length === 0 ? (
            <div className="picker__state">No subfolders here. You can select this folder.</div>
          ) : null}
        </div>
        <p className="picker__hint">
          Double-click a folder to open it. You can also type or paste an absolute path.
        </p>
      </div>
    </Sheet>
  )
}
