import { useState } from "react"
import type { Task } from "../../shared/types"
import { buildAnalytics } from "../lib/analytics"
import { formatCost, formatTokenCount, plural, statusLabel } from "../lib/format"
import { Sheet } from "./Sheet"

export type AnalyticsView = "day" | "job" | "model"
export type AnalyticsSheetView = AnalyticsView

export interface AnalyticsSheetBodyProps {
  tasks: readonly Task[]
  view: AnalyticsView
  onViewChange: (view: AnalyticsView) => void
}

export interface AnalyticsSheetProps {
  open: boolean
  tasks: readonly Task[]
  onClose: () => void
  view?: AnalyticsView
  onViewChange?: (view: AnalyticsView) => void
}

interface BarDatum {
  key: string
  label: string
  value: number
  title: string
}

const VIEW_OPTIONS: Array<{ view: AnalyticsView; label: string }> = [
  { view: "day", label: "Day" },
  { view: "job", label: "Job" },
  { view: "model", label: "Model" },
]

function shortModelLabel(model: string): string {
  const parts = model.split("/")
  const last = parts[parts.length - 1] ?? model
  return last.length > 14 ? `${last.slice(0, 14)}…` : last
}

function formatPercent(ratio: number): string {
  return `${Math.round(ratio * 100)}%`
}

const GRID_FRACTIONS = [0.25, 0.5, 0.75, 1]

function AnalyticsBarChart({
  heading,
  bars,
  chartClassName,
  compact = false,
}: {
  heading: string
  bars: BarDatum[]
  chartClassName?: string
  compact?: boolean
}) {
  const maxValue = Math.max(1, ...bars.map((bar) => bar.value))
  const chartHeight = compact ? 64 : 112
  const baseline = chartHeight + 20
  const chartViewHeight = baseline + 26
  const step = 36
  const barWidth = 20
  const width = Math.max(320, bars.length * step + 40)
  return (
    <div className={`analytics-chart${chartClassName ? ` ${chartClassName}` : ""}`}>
      <div className="analytics-chart__scroll">
        <svg
          className="analytics-chart__svg"
          viewBox={`0 0 ${width} ${chartViewHeight}`}
          width={width}
          height={chartViewHeight}
          role="img"
          aria-label={heading}
        >
          <title>{heading}</title>
          {GRID_FRACTIONS.map((fraction) => {
            const y = baseline - chartHeight * fraction
            return (
              <line
                key={fraction}
                x1="20"
                y1={y}
                x2={width - 20}
                y2={y}
                className="analytics-chart__grid"
              />
            )
          })}
          <line x1="20" y1={baseline} x2={width - 20} y2={baseline} className="analytics-chart__axis" />
          {bars.map((bar, index) => {
            const height = (bar.value / maxValue) * chartHeight
            const x = 20 + index * step + (step - barWidth) / 2
            return (
              <g key={bar.key}>
                <rect
                  x={x}
                  y={baseline - height}
                  width={barWidth}
                  height={height}
                  className="analytics-chart__bar"
                >
                  <title>{bar.title}</title>
                </rect>
                <text
                  x={x + barWidth / 2}
                  y={baseline - height - 6}
                  textAnchor="middle"
                  className="analytics-chart__value"
                >
                  {formatTokenCount(bar.value)}
                </text>
                <text
                  x={x + barWidth / 2}
                  y={baseline + 20}
                  textAnchor="middle"
                  className="analytics-chart__label"
                >
                  {bar.label}
                </text>
              </g>
            )
          })}
        </svg>
      </div>
    </div>
  )
}

export function AnalyticsSheetBody({ tasks, view, onViewChange }: AnalyticsSheetBodyProps) {
  const analytics = buildAnalytics(tasks)
  const { totals, insights, perDay, perJob, perModel } = analytics
  const empty = tasks.length === 0

  return (
    <div className="analytics" data-analytics-view={view}>
      <div className="analytics__views segmented" role="group" aria-label="Analytics view">
        {VIEW_OPTIONS.map((option) => (
          <button
            key={option.view}
            type="button"
            className={`segmented__item${view === option.view ? " is-selected" : ""}`}
            aria-pressed={view === option.view}
            onClick={() => onViewChange(option.view)}
          >
            {option.label}
          </button>
        ))}
      </div>

      <div className="analytics__totals" aria-label="Analytics totals">
        <div className="analytics__total">
          <span className="analytics__total-label">Total tokens</span>
          <span className="analytics__total-value">{formatTokenCount(totals.totalTokens)}</span>
        </div>
        <div className="analytics__total">
          <span className="analytics__total-label">Cost</span>
          <span className="analytics__total-value">{formatCost(totals.cost)}</span>
        </div>
        <div className="analytics__total">
          <span className="analytics__total-label">Jobs</span>
          <span className="analytics__total-value">{totals.jobCount}</span>
        </div>
        <div className="analytics__total">
          <span className="analytics__total-label">Events</span>
          <span className="analytics__total-value">{totals.eventCount}</span>
        </div>
      </div>

      {empty ? (
        <div className="analytics__empty" role="status">
          <svg
            className="analytics__empty-icon"
            viewBox="0 0 48 48"
            aria-hidden="true"
            focusable="false"
          >
            <path className="analytics__empty-axis" d="M8 8v32h32" />
            <polyline className="analytics__empty-spark" points="13,32 21,24 28,28 38,15" />
            <circle className="analytics__empty-dot" cx="13" cy="32" r="2.5" />
            <circle className="analytics__empty-dot" cx="21" cy="24" r="2.5" />
            <circle className="analytics__empty-dot" cx="28" cy="28" r="2.5" />
            <circle className="analytics__empty-dot" cx="38" cy="15" r="2.5" />
          </svg>
          <h3 className="analytics__empty-title">No analytics yet</h3>
          <p className="analytics__empty-copy">
            No jobs yet. Token usage and job counts will show here after a job runs.
          </p>
          <p className="analytics__empty-hint">
            Run a job to see token and cost totals, cache hit rate, and per-model usage.
          </p>
        </div>
      ) : (
        <div className="analytics__insights" aria-label="Usage insights">
          <div className="analytics__insight">
            <span className="analytics__insight-label">Cache hit</span>
            <span className="analytics__insight-value">{formatPercent(insights.cacheHitRate)}</span>
          </div>
          <div className="analytics__insight">
            <span className="analytics__insight-label">Avg tokens per job</span>
            <span className="analytics__insight-value">
              {formatTokenCount(insights.averageTokensPerJob)}
            </span>
          </div>
          <div className="analytics__insight">
            <span className="analytics__insight-label">Avg cost per job</span>
            <span className="analytics__insight-value">{formatCost(insights.averageCostPerJob)}</span>
          </div>
          <div className="analytics__insight">
            <span className="analytics__insight-label">Busiest day</span>
            <span className="analytics__insight-value">{insights.busiestDate ?? "—"}</span>
          </div>
          <div className="analytics__insight">
            <span className="analytics__insight-label">Top model</span>
            <span className="analytics__insight-value" title={insights.topModel ?? undefined}>
              {insights.topModel ? shortModelLabel(insights.topModel) : "—"}
            </span>
          </div>
        </div>
      )}

      {empty ? null : view === "day" ? (
        <>
          <section className="analytics__section" aria-label="Tokens per day">
            <h3 className="analytics__heading">Tokens per day</h3>
            <AnalyticsBarChart
              heading="Tokens per day"
              bars={perDay.map((row) => ({
                key: row.date,
                label: row.date.slice(5),
                value: row.totalTokens,
                title: `${row.date}: ${formatTokenCount(row.totalTokens)} tokens (${row.totalTokens})`,
              }))}
            />
          </section>
          <section className="analytics__section" aria-label="Jobs per day">
            <h3 className="analytics__heading">Jobs per day</h3>
            <AnalyticsBarChart
              heading="Jobs per day"
              chartClassName="analytics-chart--jobs"
              compact
              bars={perDay.map((row) => ({
                key: row.date,
                label: row.date.slice(5),
                value: row.jobCount,
                title: `${row.date}: ${plural(row.jobCount, "job")}`,
              }))}
            />
          </section>
        </>
      ) : view === "job" ? (
        <>
          <section className="analytics__section" aria-label="Tokens per job">
            <h3 className="analytics__heading">Tokens per job</h3>
            <AnalyticsBarChart
              heading="Tokens per job"
              bars={perJob.map((row) => ({
                key: row.jobId,
                label: `#${row.seq}`,
                value: row.totalTokens,
                title: `#${row.seq} ${row.title}: ${formatTokenCount(row.totalTokens)} tokens (${row.totalTokens})`,
              }))}
            />
          </section>
          <section className="analytics__section" aria-label="Job usage table">
            <h3 className="analytics__heading">Jobs</h3>
            <div className="analytics__table-wrap">
              <table className="analytics__table">
                <thead>
                  <tr>
                    <th scope="col">Job</th>
                    <th scope="col">Status</th>
                    <th scope="col" className="analytics__numeric">Tokens</th>
                    <th scope="col" className="analytics__numeric">Cost</th>
                    <th scope="col" className="analytics__numeric">Events</th>
                    <th scope="col">Models</th>
                  </tr>
                </thead>
                <tbody>
                  {perJob.map((row) => (
                    <tr key={row.jobId}>
                      <td title={row.title}>
                        #{row.seq} {row.title}
                      </td>
                      <td>{statusLabel(row.status)}</td>
                      <td className="analytics__numeric" title={String(row.totalTokens)}>
                        {formatTokenCount(row.totalTokens)}
                      </td>
                      <td className="analytics__numeric">{formatCost(row.cost)}</td>
                      <td className="analytics__numeric">{row.eventCount}</td>
                      <td>{row.models.length > 0 ? row.models.join(", ") : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : (
        <>
          <section className="analytics__section" aria-label="Tokens per model">
            <h3 className="analytics__heading">Tokens per model</h3>
            {perModel.length === 0 ? (
              <p className="analytics__empty-copy">No token usage yet.</p>
            ) : (
              <AnalyticsBarChart
                heading="Tokens per model"
                bars={perModel.map((row) => ({
                  key: row.model,
                  label: shortModelLabel(row.model),
                  value: row.totalTokens,
                  title: `${row.model}: ${formatTokenCount(row.totalTokens)} tokens (${row.totalTokens})`,
                }))}
              />
            )}
          </section>
          {perModel.length > 0 ? (
            <section className="analytics__section" aria-label="Model usage table">
              <h3 className="analytics__heading">Models</h3>
              <div className="analytics__table-wrap">
                <table className="analytics__table">
                  <thead>
                    <tr>
                      <th scope="col">Model</th>
                      <th scope="col" className="analytics__numeric">Tokens</th>
                      <th scope="col" className="analytics__numeric">Cost</th>
                      <th scope="col" className="analytics__numeric">Jobs</th>
                      <th scope="col" className="analytics__numeric">Events</th>
                    </tr>
                  </thead>
                  <tbody>
                    {perModel.map((row) => (
                      <tr key={row.model}>
                        <td title={row.model}>{row.model}</td>
                        <td className="analytics__numeric" title={String(row.totalTokens)}>
                          {formatTokenCount(row.totalTokens)}
                        </td>
                        <td className="analytics__numeric">{formatCost(row.cost)}</td>
                        <td className="analytics__numeric">{row.jobCount}</td>
                        <td className="analytics__numeric">{row.eventCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}
        </>
      )}
    </div>
  )
}

export function AnalyticsSheet({
  open,
  tasks,
  onClose,
  view: viewProp,
  onViewChange: onViewChangeProp,
}: AnalyticsSheetProps) {
  const [internalView, setInternalView] = useState<AnalyticsView>("day")
  const view = viewProp ?? internalView

  function handleViewChange(next: AnalyticsView) {
    setInternalView(next)
    if (onViewChangeProp) onViewChangeProp(next)
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Analytics"
      meta="Token usage, cost, and job counts for this project"
      size="xl"
      variant="dialog"
    >
      <AnalyticsSheetBody tasks={tasks} view={view} onViewChange={handleViewChange} />
    </Sheet>
  )
}
