import { useCallback, useEffect, useState } from "react"
import type { GitStatus } from "../../shared/types"
import { api } from "../api"
import { Icon } from "./Icon"
import { Sheet } from "./Sheet"

const REFRESH_MS = 30_000

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "Git command failed"
}

function changeLabel(status: string): string {
  switch (status) {
    case "??":
      return "Untracked"
    case "M":
      return "Modified"
    case "A":
      return "Added"
    case "D":
      return "Deleted"
    case "R":
      return "Renamed"
    case "C":
      return "Copied"
    case "T":
      return "Type changed"
    case "UU":
    case "AA":
    case "DD":
    case "AU":
    case "UA":
    case "DU":
    case "UD":
      return "Conflict"
    default:
      return "Changed"
  }
}

function position(status: GitStatus): string {
  if (!status.upstream) return "No upstream configured"
  if (status.ahead === 0 && status.behind === 0) {
    return `Up to date with ${status.upstream}`
  }
  const parts: string[] = []
  if (status.ahead > 0) parts.push(`${status.ahead} ahead`)
  if (status.behind > 0) parts.push(`${status.behind} behind`)
  return `${parts.join(", ")} of ${status.upstream}`
}

function isHashFormatNotice(text: string): boolean {
  return /sha-?256|object[- ]format|hash algorithm|mismatched algorithm/i.test(text)
}

interface GitStatusButtonProps {
  projectPath: string
  active: boolean
}

export function GitStatusButton({ projectPath, active }: GitStatusButtonProps) {
  const [status, setStatus] = useState<GitStatus | null>(null)
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState<"fetch" | "push" | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      setStatus(await api.gitStatus())
      setError(null)
    } catch (caught) {
      setError(errorText(caught))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    setStatus(null)
    setError(null)
    setMessage(null)
    setOpen(false)
    void load()
    const focus = () => void load()
    window.addEventListener("focus", focus)
    return () => {
      window.removeEventListener("focus", focus)
    }
  }, [projectPath, load])

  useEffect(() => {
    if (busy) return
    const timer = window.setInterval(() => void load(), REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [busy, load])

  useEffect(() => {
    if (!active) void load()
  }, [active, load])

  useEffect(() => {
    if (!open) return
    setMessage(null)
    void load()
  }, [open, load])

  async function fetchRemote() {
    if (busy) return
    setBusy("fetch")
    setError(null)
    setMessage(null)
    try {
      setStatus(await api.gitFetch())
      setMessage("Fetched remote updates.")
    } catch (caught) {
      setError(errorText(caught))
    } finally {
      setBusy(null)
    }
  }

  async function push() {
    if (busy) return
    setBusy("push")
    setError(null)
    setMessage(null)
    try {
      const result = await api.gitPush()
      setStatus(result.status)
      setMessage(`Pushed ${result.branch} to ${result.upstream}.`)
    } catch (caught) {
      setError(errorText(caught))
    } finally {
      setBusy(null)
    }
  }

  const dirty = status?.changeCount ?? 0
  const ahead = status?.ahead ?? 0
  const behind = status?.behind ?? 0
  const isSha256 = (status?.objectFormat ?? "").toLowerCase() === "sha256"
  const statusErrorIsHashNotice = status?.error
    ? isHashFormatNotice(status.error)
    : false
  const remoteHashMismatch =
    isSha256 && status?.remoteHashCompatible === false
  const blockingError =
    status?.error && !statusErrorIsHashNotice ? status.error : null
  const showShaNotice =
    Boolean(status) && (remoteHashMismatch || statusErrorIsHashNotice)
  const canPush = Boolean(
    status &&
      !blockingError &&
      !status.detached &&
      status.branch &&
      status.upstream &&
      ahead > 0 &&
      behind === 0,
  )
  const pushHint = !status
      ? "Read the git status first"
      : blockingError
        ? blockingError
        : status.detached
          ? "The checkout is detached. Check out a branch first."
          : !status.upstream
            ? "No upstream is configured for this branch."
            : behind > 0
              ? "The remote has commits you do not have. Fetch and integrate them before pushing."
              : ahead === 0
                ? "Nothing to push."
                : `Push ${status.branch} to ${status.upstream}`

  return (
    <>
      <button
        className={`git-chip${dirty ? " is-dirty" : ""}`}
        onClick={() => setOpen(true)}
        title={
          status
            ? blockingError ??
              `${position(status)}${dirty ? ` · ${dirty} changed file(s)` : ""}`
            : "Git status"
        }
        aria-label="Project git status"
      >
        <Icon
          name={loading && !status ? "loader" : blockingError ? "alert" : "git"}
          size={16}
          className={loading && !status ? "spin" : ""}
        />
        <span className="git-chip__branch">
          {status?.branch ?? (status?.detached ? "Detached" : "Git")}
        </span>
        {ahead > 0 ? (
          <span className="git-chip__count" title={`${ahead} commit(s) ahead`}>
            <Icon name="arrow-up" size={11} />
            {ahead}
          </span>
        ) : null}
        {behind > 0 ? (
          <span className="git-chip__count" title={`${behind} commit(s) behind`}>
            <Icon name="arrow-down" size={11} />
            {behind}
          </span>
        ) : null}
        {dirty > 0 ? (
          <span className="git-chip__dirty" title={`${dirty} changed file(s)`}>
            {dirty > 99 ? "99+" : dirty}
          </span>
        ) : null}
      </button>

      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title="Git status"
        meta={status?.repoRoot ?? projectPath}
        variant="dialog"
        footer={
          <>
            <span className="sheet__hint">
              {status ? `Checked ${new Date(status.checkedAt).toLocaleTimeString()}` : "Reading status…"}
            </span>
            <div className="sheet__actions">
              <button
                className="button button--ghost"
                type="button"
                onClick={() => void load()}
                disabled={loading || Boolean(busy)}
              >
                <Icon
                  name={loading ? "loader" : "retry"}
                  size={14}
                  className={loading ? "spin" : ""}
                />
                Refresh
              </button>
              {status?.remoteUrl ? (
                <button
                  className="button button--ghost"
                  type="button"
                  onClick={() => void fetchRemote()}
                  disabled={Boolean(busy)}
                >
                  <Icon
                    name={busy === "fetch" ? "loader" : "arrow-down"}
                    size={14}
                    className={busy === "fetch" ? "spin" : ""}
                  />
                  Fetch
                </button>
              ) : null}
              <button
                className="button button--primary"
                type="button"
                onClick={() => void push()}
                disabled={!canPush || Boolean(busy)}
                title={pushHint}
              >
                <Icon
                  name={busy === "push" ? "loader" : "arrow-up"}
                  size={14}
                  className={busy === "push" ? "spin" : ""}
                />
                Push {status?.branch ?? "branch"}
              </button>
            </div>
          </>
        }
      >
        <div className="git-sheet">
          {error ? (
            <div className="inline-error" role="alert">
              <Icon name="alert" size={15} />
              {error}
            </div>
          ) : null}
          {message ? (
            <div className="inline-ok">
              <Icon name="check-circle" size={15} />
              {message}
            </div>
          ) : null}

          {!status ? (
            <div className="git-clean">
              <Icon name="loader" size={16} className="spin" />
              Reading git status…
            </div>
          ) : blockingError ? (
            <div className="inline-warn">
              <Icon name="alert" size={15} />
              {blockingError}
            </div>
          ) : (
            <>
              {showShaNotice ? (
                <div className="inline-warn">
                  <Icon name="alert" size={15} />
                  {statusErrorIsHashNotice && status?.error
                    ? status.error
                    : "This repository uses the SHA-256 object format, but the remote does not accept it. Fetch and push will fail until the repository is converted to SHA-1 or the remote supports SHA-256."}
                </div>
              ) : null}
              <div className="git-facts">
                <div className="git-fact">
                  <span className="git-fact__label">Branch</span>
                  <span className="git-fact__value">
                    {status.branch ?? "Detached HEAD"}
                  </span>
                </div>
                <div className="git-fact">
                  <span className="git-fact__label">Upstream</span>
                  <span className="git-fact__value">
                    {status.upstream ?? "None"}
                  </span>
                </div>
                <div className="git-fact">
                  <span className="git-fact__label">Position</span>
                  <span className="git-fact__value">{position(status)}</span>
                </div>
                <div className="git-fact">
                  <span className="git-fact__label">Remote</span>
                  <span className="git-fact__value git-fact__url">
                    {status.remoteUrl ?? "None"}
                  </span>
                </div>
                <div className="git-fact">
                  <span className="git-fact__label">Object format</span>
                  <span className="git-fact__value">
                    {isSha256 ? "SHA-256" : "SHA-1"}
                    {status.remoteHashCompatible === true
                      ? " · remote compatible"
                      : status.remoteHashCompatible === false
                        ? " · remote incompatible"
                        : ""}
                  </span>
                </div>
              </div>

              {behind > 0 ? (
                <div className="inline-warn">
                  <Icon name="arrow-down" size={15} />
                  The remote has {behind} commit{behind === 1 ? "" : "s"} you do not
                  have. Fetch and integrate them before pushing.
                </div>
              ) : null}
              {!status.upstream ? (
                <div className="inline-warn">
                  <Icon name="git" size={15} />
                  This branch has no upstream. Set one with{" "}
                  <code>git push -u &lt;remote&gt; &lt;branch&gt;</code> before using the
                  push button.
                </div>
              ) : null}

              <section className="git-changes">
                <header className="git-changes__head">
                  <h3>Working tree</h3>
                  <span>
                    {dirty === 0
                      ? "Clean"
                      : `${dirty} change${dirty === 1 ? "" : "s"}`}
                  </span>
                </header>
                {dirty === 0 ? (
                  <div className="git-clean">
                    <Icon name="check-circle" size={16} />
                    No uncommitted changes.
                  </div>
                ) : (
                  <>
                    <ul className="git-change-list">
                      {status.changes.map((change) => (
                        <li
                          key={`${change.status}:${change.path}`}
                          className="git-change"
                        >
                          <span
                            className="git-change__code"
                            title={changeLabel(change.status)}
                          >
                            {change.status}
                          </span>
                          <span className="git-change__path">{change.path}</span>
                        </li>
                      ))}
                    </ul>
                    {status.changes.length < dirty ? (
                      <p className="mono-note">
                        Showing the first {status.changes.length} of {dirty} changes.
                      </p>
                    ) : null}
                    <div className="inline-warn">
                      <Icon name="alert" size={15} />
                      Push sends committed history only. Commit or discard these
                      changes before they can reach the remote.
                    </div>
                  </>
                )}
              </section>
            </>
          )}
        </div>
      </Sheet>
    </>
  )
}
