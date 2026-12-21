import type { Subtask } from "../../shared/types"
import { tokenUsageTotal } from "../../shared/usage"
import {
  formatCost,
  formatDuration,
  formatTokens,
  statusLabel,
  statusTone,
  tokenBreakdown,
} from "../lib/format"
import { Icon, type IconName } from "./Icon"
import { MarkdownText } from "./MarkdownText"

interface SubtaskCardProps {
  subtask: Subtask
  now: number
  onTranscript: (sessionID: string, title: string) => void
  defaultReportOpen?: boolean
  agentLabel?: string | null
  onFollowUp?: (sessionID: string) => void
  followUpDisabled?: boolean
  followUpTitle?: string
}

function iconFor(subtask: Subtask): IconName {
  if (subtask.status === "done") return "check"
  if (subtask.status === "failed") return "alert"
  if (subtask.status === "blocked" || subtask.status === "cancelled") return "stop"
  if (subtask.status === "running") return "loader"
  return "clock"
}

export function SubtaskCard({
  subtask,
  now,
  onTranscript,
  defaultReportOpen,
  agentLabel,
  onFollowUp,
  followUpDisabled,
  followUpTitle,
}: SubtaskCardProps) {
  const tone = statusTone(subtask.status)
  const live = subtask.status === "running"
  const hasReport = Boolean(subtask.result || subtask.error)
  return (
    <article className={`subtask subtask--${tone}`}>
      <div className="subtask__head">
        <span className={`subtask__avatar subtask__avatar--${tone}`}>
          <Icon
            name={iconFor(subtask)}
            size={18}
            className={live ? "spin-slow" : ""}
          />
        </span>
        <div className="subtask__title">
          <span className="subtask__id">Task {subtask.id}</span>
          <h3>{subtask.title}</h3>
        </div>
        <span className={`status-chip status-chip--${tone}`}>
          {statusLabel(subtask.status)}
          {live ? (
            <span className="subtask__elapsed">{formatDuration(subtask.startedAt, now)}</span>
          ) : subtask.finishedAt && subtask.startedAt ? (
            <span className="subtask__elapsed">
              {formatDuration(subtask.startedAt, subtask.finishedAt)}
            </span>
          ) : null}
        </span>
      </div>

      <div className="subtask__meta">
        {agentLabel ? <span className="dep-chip">Agent · {agentLabel}</span> : null}
        {subtask.dependsOn.length > 0 ? (
          <span className="subtask__deps">
            after
            {subtask.dependsOn.map((dep) => (
              <span key={dep} className="dep-chip">
                {dep}
              </span>
            ))}
          </span>
        ) : (
          <span className="subtask__deps">Independent</span>
        )}
        {subtask.files.slice(0, 6).map((file) => (
          <code key={file} className="file-chip">
            {file}
          </code>
        ))}
        {subtask.files.length > 6 ? (
          <span className="file-chip">+{subtask.files.length - 6}</span>
        ) : null}
        {tokenUsageTotal(subtask.tokens) > 0 ? (
          <span className="subtask__deps" title={tokenBreakdown(subtask.tokens)}>
            {formatTokens(subtask.tokens)} tokens
          </span>
        ) : null}
        {subtask.cost > 0 ? (
          <span className="subtask__deps">{formatCost(subtask.cost)}</span>
        ) : null}
      </div>

      <MarkdownText text={subtask.instructions} className="subtask__instructions" />

      {subtask.acceptance ? (
        <p className="subtask__acceptance">
          <span>Done when</span> {subtask.acceptance}
        </p>
      ) : null}

      {live ? (
        <span className="progress progress--small subtask__progress" aria-hidden="true">
          <span />
        </span>
      ) : null}

      {hasReport ? (
        <details className="subtask__report" open={defaultReportOpen}>
          <summary>
            <Icon name="terminal" size={16} />
            Subagent report
            <span className="subtask__report-hint">
              {subtask.status === "failed" ? "failed" : "open"}
            </span>
          </summary>
          {subtask.error ? <div className="inline-error" role="alert">{subtask.error}</div> : null}
          {subtask.result ? (
            <div className="subtask__result">
              <MarkdownText text={subtask.result} />
            </div>
          ) : null}
        </details>
      ) : null}

      {subtask.sessionID ? (
        <div className="subtask__actions">
          <button
            className="button button--text button--small"
            onClick={() =>
              onTranscript(subtask.sessionID!, `Subagent ${subtask.id} · ${subtask.title}`)
            }
          >
            <Icon name="external" size={16} />
            View transcript
          </button>
          {onFollowUp ? (
            <button
              className="button button--text button--small"
              onClick={() => onFollowUp(subtask.sessionID!)}
              disabled={followUpDisabled}
              title={followUpTitle}
            >
              <Icon name="message" size={16} />
              Follow up
            </button>
          ) : null}
        </div>
      ) : null}
    </article>
  )
}
