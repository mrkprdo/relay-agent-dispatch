import { useEffect, useState } from "react"
import { formatDisplayVersion, shortHash } from "../../shared/updates"
import { useRelayUpdates } from "../lib/useRelayUpdates"
import { Icon } from "./Icon"
import { Sheet } from "./Sheet"

type PromptState =
  | {
      kind: "available"
      version: string
      currentHash?: string | null
      feedHash?: string | null
    }
  | { kind: "downloading"; version: string; percent: number | null }
  | { kind: "downloaded"; version: string }

export function UpdatePrompt() {
  const [prompt, setPrompt] = useState<PromptState | null>(null)
  const updates = useRelayUpdates()

  useEffect(() => {
    if (!updates) return
    const api = updates
    const offAvailable = api.onUpdateAvailable((info) => {
      setPrompt({
        kind: "available",
        version: info.version,
        currentHash: info.currentHash ?? null,
        feedHash: info.feedHash ?? null,
      })
    })
    const offDownloaded = api.onUpdateDownloaded((info) => {
      setPrompt({ kind: "downloaded", version: info.version })
    })
    const offProgress = api.onDownloadProgress((percent) => {
      setPrompt((current) =>
        current?.kind === "downloading" ? { ...current, percent } : current,
      )
    })
    return () => {
      offAvailable()
      offDownloaded()
      offProgress()
    }
  }, [updates])

  if (!prompt) return null

  const dismiss = () => setPrompt(null)

  if (prompt.kind === "downloading") {
    return (
      <Sheet
        open
        onClose={dismiss}
        title="Downloading update"
        size="md"
        variant="dialog"
        footer={
          <div className="confirm-actions">
            <button className="button button--outlined" onClick={dismiss}>
              Later
            </button>
          </div>
        }
      >
        <p className="confirm-copy">
          Downloading Relay {formatDisplayVersion(prompt.version)}…
          {prompt.percent !== null ? ` ${Math.round(prompt.percent)}%` : ""}
        </p>
        <span className="progress update-progress" aria-hidden="true">
          <span
            style={
              prompt.percent !== null ? { width: `${prompt.percent}%` } : undefined
            }
          />
        </span>
      </Sheet>
    )
  }

  if (prompt.kind === "downloaded") {
    return (
      <Sheet
        open
        onClose={dismiss}
        title="Update ready"
        size="md"
        variant="dialog"
        footer={
          <div className="confirm-actions">
            <button className="button button--outlined" onClick={dismiss}>
              Install on quit
            </button>
            <button
              className="button button--filled"
              onClick={() => updates?.install()}
            >
              Restart to install
            </button>
          </div>
        }
      >
        <p className="confirm-copy">
          Relay {formatDisplayVersion(prompt.version)} is ready to install. Restart now to finish updating, or it will
          install when you quit Relay.
        </p>
      </Sheet>
    )
  }

  return (
    <Sheet
      open
      onClose={dismiss}
      title="Update available"
      size="md"
      variant="dialog"
      footer={
        <div className="confirm-actions">
          <button className="button button--outlined" onClick={dismiss}>
            Later
          </button>
          <button
            className="button button--filled"
            onClick={() => {
              updates?.download()
              setPrompt({ kind: "downloading", version: prompt.version, percent: null })
            }}
          >
            Download
          </button>
        </div>
      }
    >
      <p className="confirm-copy">
        Relay {formatDisplayVersion(prompt.version)} is available. Download it now? It will install when you restart
        Relay.
      </p>
      {prompt.currentHash && prompt.feedHash ? (
        <p className="update-hash">
          <span className="update-hash__label">Build hash</span>
          <code className="update-hash__code" title={prompt.currentHash}>
            {shortHash(prompt.currentHash)}
          </code>
          <Icon name="arrow-right" size={14} className="update-hash__arrow" />
          <code className="update-hash__code" title={prompt.feedHash}>
            {shortHash(prompt.feedHash)}
          </code>
        </p>
      ) : null}
    </Sheet>
  )
}
