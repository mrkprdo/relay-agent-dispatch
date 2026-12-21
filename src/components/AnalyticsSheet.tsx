import { useState } from "react"
import type { Task, TokenUsage } from "../../shared/types"
import { tokenUsageTotal } from "../../shared/usage"
import { buildAnalytics } from "../lib/analytics"
import { formatCost, formatTokenCount, plural, statusLabel, statusTone, tokenBreakdown } from "../lib/format"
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

function share(part: number, whole: number): number {
  return whole > 0 ? part / whole : 0
}

function cacheHitRate(
  tokens: Pick<TokenUsage, "input" | "cacheRead" | "cacheWrite">,
): number {
  const cacheable = tokens.input + tokens.cacheRead + tokens.cacheWrite
  return cacheable > 0 ? tokens.cacheRead / cacheable : 0
}

function average(values: readonly number[]): number {
  if (values.length === 0) return 0
  return values.reduce((sum, value) => sum + value, 0) / values.length
}

function peak(values: readonly number[]): number {
  return values.reduce((max, value) => Math.max(max, value), 0)
}

function barSummary(values: readonly number[]): string | undefined {
  if (peak(values) === 0) return undefined
  return `avg ${formatTokenCount(average(values))} · peak ${formatTokenCount(peak(values))}`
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
                  rx="3"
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

function AnalyticsTotal({
  label,
  value,
  hint,
}: {
  label: string
  value: string
  hint?: string
}) {
  return (
    <div className="analytics__total">
      <span className="analytics__total-label">{label}</span>
      <span className="analytics__total-value">{value}</span>
      {hint ? <span className="analytics__total-hint">{hint}</span> : null}
    </div>
  )
}

function AnalyticsInsight({
  label,
  value,
  hint,
  title,
}: {
  label: string
  value: string
  hint?: string
  title?: string
}) {
  return (
    <div className="analytics__insight">
      <span className="analytics__insight-label">{label}</span>
      <span className="analytics__insight-value" title={title}>
        {value}
      </span>
      {hint ? <span className="analytics__insight-hint">{hint}</span> : null}
    </div>
  )
}

function SectionHead({ title, meta }: { title: string; meta?: string }) {
  return (
    <div className="analytics__section-head">
      <h3 className="analytics__heading">{title}</h3>
      {meta ? <span className="analytics__section-meta">{meta}</span> : null}
    </div>
  )
}

function ShareCell({ part, whole }: { part: number; whole: number }) {
  const ratio = share(part, whole)
  return (
    <td className="analytics__numeric">
      <span className="analytics__share">
        <span className="analytics__share-value">{formatPercent(ratio)}</span>
        <span className="analytics__share-meter" aria-hidden="true">
          <span className="analytics__share-fill" style={{ width: `${ratio * 100}%` }} />
        </span>
      </span>
    </td>
  )
}

function StatusCell({ status }: { status: Task["status"] }) {
  return (
    <td>
      <span className={`analytics__status analytics__status--${statusTone(status)}`}>
        <span className="analytics__status-dot" aria-hidden="true" />
        {statusLabel(status)}
      </span>
    </td>
  )
}

function TokenMix({ tokens }: { tokens: TokenUsage }) {
  const counted = tokenUsageTotal(tokens)
  const segments = [
    { key: "input", label: "Input", value: tokens.input },
    { key: "output", label: "Output", value: tokens.output },
    { key: "reasoning", label: "Reasoning", value: tokens.reasoning },
    { key: "cache-read", label: "Cache read", value: tokens.cacheRead },
    { key: "cache-write", label: "Cache write", value: tokens.cacheWrite },
  ]
  return (
    <section className="analytics__mix" aria-label="Token mix">
      <div className="analytics__mix-head">
        <h3 className="analytics__heading">Token mix</h3>
        <span className="analytics__mix-total">{formatTokenCount(counted)} counted</span>
      </div>
      <div className="analytics__mix-bar" aria-hidden="true">
        {segments.map((entry) =>
          entry.value > 0 ? (
            <span
              key={entry.key}
              className={`analytics__mix-seg analytics__mix-seg--${entry.key}`}
              style={{ flexGrow: entry.value }}
            />
          ) : null,
        )}
        {counted === 0 ? <span className="analytics__mix-seg analytics__mix-seg--empty" /> : null}
      </div>
      <ul className="analytics__mix-legend">
        {segments.map((entry) => (
          <li
            key={entry.key}
            className={`analytics__mix-item${
              entry.key === "input" || entry.key === "output"
                ? ""
                : " analytics__mix-item--muted"
            }`}
          >
            <span
              className={`analytics__mix-dot analytics__mix-dot--${entry.key}`}
              aria-hidden="true"
            />
            {entry.label} <strong>{formatTokenCount(entry.value)}</strong>
          </li>
        ))}
      </ul>
    </section>
  )
}

function formatSpan(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "-"
  const minutes = Math.round(ms / 60_000)
  if (minutes < 1) return "<1m"
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest > 0 ? `${hours}h ${rest}m` : `${hours}h`
}

const RANGE_OPTIONS: Array<{ value: "all" | "7" | "30"; label: string; days: number | null }> = [
  { value: "all", label: "All time", days: null },
  { value: "7", label: "Last 7 days", days: 7 },
  { value: "30", label: "Last 30 days", days: 30 },
]

export function AnalyticsSheetBody({ tasks, view, onViewChange }: AnalyticsSheetBodyProps) {
  const [range, setRange] = useState<"all" | "7" | "30">("all")
  const rangeDays = RANGE_OPTIONS.find((option) => option.value === range)?.days ?? null
  const scopedTasks =
    rangeDays === null
      ? tasks
      : tasks.filter((task) => {
          const stamp = task.finishedAt ?? task.startedAt ?? task.createdAt
          return stamp >= Date.now() - rangeDays * 24 * 60 * 60 * 1000
        })
  const analytics = buildAnalytics(scopedTasks)
  const { totals, insights, outcomes, perDay, perJob, perModel } = analytics
  const empty = scopedTasks.length === 0
  const activeJobCount = perJob.filter((row) => row.eventCount > 0).length
  const topModel = perModel[0] ?? null
  const busiestDay = insights.busiestDate
    ? perDay.find((row) => row.date === insights.busiestDate) ?? null
    : null
  const activityDays = perDay.filter(
    (row) => row.eventCount > 0 || row.jobCount > 0 || row.totalTokens > 0 || row.cost > 0,
  )
  const counts: Record<AnalyticsView, number> = {
    day: perDay.length,
    job: perJob.length,
    model: perModel.length,
  }
  const firstDay = perDay[0]?.date
  const lastDay = perDay[perDay.length - 1]?.date
  const rangeLabel = firstDay && lastDay ? `${firstDay} – ${lastDay}` : null

  return (
    <div
      className={`analytics${empty ? " analytics--empty" : ""}`}
      data-analytics-view={view}
    >
      <div className="analytics__toolbar">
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
              {counts[option.view] > 0 ? (
                <span className="segmented__count">{counts[option.view]}</span>
              ) : null}
            </button>
          ))}
        </div>
        <label className="analytics__range-control">
          <select
            className="select select--small"
            aria-label="Analytics time range"
            value={range}
            onChange={(event) => setRange(event.target.value as "all" | "7" | "30")}
          >
            {RANGE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        {rangeLabel ? <span className="analytics__range">{rangeLabel}</span> : null}
      </div>

      <div className="analytics__totals" aria-label="Analytics totals">
        <AnalyticsTotal
          label="Total tokens"
          value={formatTokenCount(totals.totalTokens)}
          hint={tokenBreakdown(totals.tokens) || "0 in · 0 out"}
        />
        <AnalyticsTotal
          label="Cost"
          value={formatCost(totals.cost)}
          hint={`${formatCost(insights.averageCostPerJob)} / job`}
        />
        <AnalyticsTotal
          label="Jobs"
          value={String(totals.jobCount)}
          hint={`${activeJobCount} with usage`}
        />
        <AnalyticsTotal
          label="Events"
          value={String(totals.eventCount)}
          hint={`${totals.leafEventCount} tracked · ${totals.residualEventCount} untracked`}
        />
        <AnalyticsTotal
          label="Cache hit"
          value={formatPercent(insights.cacheHitRate)}
          hint={`${formatTokenCount(totals.tokens.cacheRead)} read`}
        />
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
          <p className="analytics__empty-copy">Analytics appear after the first job runs.</p>
          <p className="analytics__empty-hint">
            You will see token and cost totals, merge rate, cost per merged job, verification
            pass rate, and per-day, per-job, and per-model breakdowns.
          </p>
        </div>
      ) : (
        <>
          <TokenMix tokens={totals.tokens} />
          <div className="analytics__outcomes" aria-label="Outcome insights">
            <AnalyticsInsight
              label="Merge rate"
              value={formatPercent(outcomes.mergeRate)}
              hint={`${outcomes.mergedJobs} merged, ${outcomes.failedJobs} failed, ${outcomes.cancelledJobs} cancelled`}
            />
            <AnalyticsInsight
              label="Cost per merged job"
              value={outcomes.mergedJobs > 0 ? formatCost(outcomes.costPerMergedJob) : "-"}
              hint={outcomes.reviewJobs > 0 ? `${outcomes.reviewJobs} waiting for review` : undefined}
            />
            <AnalyticsInsight
              label="Verification pass rate"
              value={formatPercent(outcomes.verificationPassRate)}
              hint="Passed among decided verifications"
            />
            <AnalyticsInsight
              label="Human touches per job"
              value={outcomes.interventionsPerJob.toFixed(2)}
              hint={`${outcomes.totalInterventions} follow-ups, reviews, and reverts`}
            />
            <AnalyticsInsight
              label="Test files touched"
              value={String(outcomes.testFilesTouched)}
              hint="Unique test paths referenced by job plans"
            />
            <AnalyticsInsight
              label="Avg time to land"
              value={formatSpan(outcomes.averageTimeToLandMs)}
              hint="Created to merged, for landed jobs"
            />
          </div>
          <div className="analytics__insights" aria-label="Usage insights">
            <AnalyticsInsight
              label="Avg tokens per job"
              value={formatTokenCount(insights.averageTokensPerJob)}
            />
            <AnalyticsInsight
              label="Avg cost per job"
              value={formatCost(insights.averageCostPerJob)}
            />
            <AnalyticsInsight
              label="Busiest day"
              value={insights.busiestDate ?? "—"}
              hint={busiestDay ? `${formatTokenCount(busiestDay.totalTokens)} tokens` : undefined}
            />
            <AnalyticsInsight
              label="Top model"
              value={topModel ? shortModelLabel(topModel.model) : "—"}
              title={topModel?.model}
              hint={
                topModel
                  ? `${formatPercent(share(topModel.totalTokens, totals.totalTokens))} of tokens`
                  : undefined
              }
            />
            <AnalyticsInsight
              label="Untracked"
              value={formatPercent(insights.residualShare)}
              hint={`${formatTokenCount(Math.round(totals.totalTokens * insights.residualShare))} tokens`}
              title="Tokens with no recorded model, grouped under Unknown."
            />
          </div>
        </>
      )}

      {empty ? null : (
        <div className="analytics__split">
          <div className="analytics__main">
            {view === "day" ? (
              <>
                <section className="analytics__section" aria-label="Tokens per day">
                  <SectionHead
                    title="Tokens per day"
                    meta={barSummary(perDay.map((row) => row.totalTokens))}
                  />
                  <AnalyticsBarChart
                    heading="Tokens per day"
                    bars={perDay.map((row) => ({
                      key: row.date,
                      label: row.date.slice(5),
                      value: row.totalTokens,
                      title: `${row.date}: ${formatTokenCount(row.totalTokens)} tokens · ${formatCost(row.cost)}`,
                    }))}
                  />
                </section>
                <section className="analytics__section" aria-label="Jobs per day">
                  <SectionHead
                    title="Jobs per day"
                    meta={barSummary(perDay.map((row) => row.jobCount))}
                  />
                  <AnalyticsBarChart
                    heading="Jobs per day"
                    chartClassName="analytics-chart--jobs"
                    compact
                    bars={perDay.map((row) => ({
                      key: row.date,
                      label: row.date.slice(5),
                      value: row.jobCount,
                      title: `${row.date}: ${plural(row.jobCount, "job")} · ${plural(row.activeJobCount, "active job")}`,
                    }))}
                  />
                </section>
              </>
            ) : view === "job" ? (
              <section className="analytics__section" aria-label="Tokens per job">
                <SectionHead
                  title="Tokens per job"
                  meta={barSummary(perJob.map((row) => row.totalTokens))}
                />
                <AnalyticsBarChart
                  heading="Tokens per job"
                  bars={perJob.map((row) => ({
                    key: row.jobId,
                    label: `#${row.seq}`,
                    value: row.totalTokens,
                    title: `#${row.seq} ${row.title}: ${formatTokenCount(row.totalTokens)} tokens · ${formatCost(row.cost)}`,
                  }))}
                />
              </section>
            ) : (
              <section className="analytics__section" aria-label="Tokens per model">
                <SectionHead
                  title="Tokens per model"
                  meta={barSummary(perModel.map((row) => row.totalTokens))}
                />
                {perModel.length === 0 ? (
                  <p className="analytics__empty-copy">No token usage yet.</p>
                ) : (
                  <AnalyticsBarChart
                    heading="Tokens per model"
                    bars={perModel.map((row) => ({
                      key: row.model,
                      label: shortModelLabel(row.model),
                      value: row.totalTokens,
                      title: `${row.model}: ${formatTokenCount(row.totalTokens)} tokens · ${formatCost(row.cost)}`,
                    }))}
                  />
                )}
              </section>
            )}
          </div>
          <div className="analytics__side">
            {view === "day" ? (
              activityDays.length > 0 ? (
                <section className="analytics__section" aria-label="Daily detail">
                  <SectionHead
                    title="Daily detail"
                    meta={plural(activityDays.length, "active day")}
                  />
                  <div className="analytics__table-wrap">
                    <table className="analytics__table">
                      <thead>
                        <tr>
                          <th scope="col">Day</th>
                          <th scope="col" className="analytics__numeric">Jobs</th>
                          <th scope="col" className="analytics__numeric">Active</th>
                          <th scope="col" className="analytics__numeric">Tokens</th>
                          <th scope="col" className="analytics__numeric">Cost</th>
                          <th scope="col" className="analytics__numeric">Cache</th>
                        </tr>
                      </thead>
                      <tbody>
                        {activityDays.map((row) => (
                          <tr key={row.date}>
                            <td>{row.date}</td>
                            <td className="analytics__numeric">{row.jobCount}</td>
                            <td className="analytics__numeric">{row.activeJobCount}</td>
                            <td className="analytics__numeric" title={String(row.totalTokens)}>
                              {formatTokenCount(row.totalTokens)}
                            </td>
                            <td className="analytics__numeric">{formatCost(row.cost)}</td>
                            <td className="analytics__numeric">
                              {formatPercent(cacheHitRate(row.tokens))}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              ) : null
            ) : view === "job" ? (
              <section className="analytics__section" aria-label="Job usage table">
                <SectionHead title="Jobs" meta={plural(perJob.length, "job")} />
                <div className="analytics__table-wrap">
                  <table className="analytics__table">
                    <thead>
                      <tr>
                        <th scope="col">Job</th>
                        <th scope="col">Status</th>
                        <th scope="col" className="analytics__numeric">Tokens</th>
                        <th scope="col" className="analytics__numeric">Share</th>
                        <th scope="col" className="analytics__numeric">Cost</th>
                        <th scope="col" className="analytics__numeric">Cache</th>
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
                          <StatusCell status={row.status} />
                          <td className="analytics__numeric" title={String(row.totalTokens)}>
                            {formatTokenCount(row.totalTokens)}
                          </td>
                          <ShareCell part={row.totalTokens} whole={totals.totalTokens} />
                          <td className="analytics__numeric">{formatCost(row.cost)}</td>
                          <td className="analytics__numeric">
                            {formatPercent(cacheHitRate(row.tokens))}
                          </td>
                          <td className="analytics__numeric">{row.eventCount}</td>
                          <td>{row.models.length > 0 ? row.models.join(", ") : "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            ) : perModel.length > 0 ? (
              <section className="analytics__section" aria-label="Model usage table">
                <SectionHead title="Models" meta={plural(perModel.length, "model")} />
                <div className="analytics__table-wrap">
                  <table className="analytics__table">
                    <thead>
                      <tr>
                        <th scope="col">Model</th>
                        <th scope="col" className="analytics__numeric">Tokens</th>
                        <th scope="col" className="analytics__numeric">Share</th>
                        <th scope="col" className="analytics__numeric">Cost</th>
                        <th scope="col" className="analytics__numeric">Jobs</th>
                        <th scope="col" className="analytics__numeric">Cache</th>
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
                          <ShareCell part={row.totalTokens} whole={totals.totalTokens} />
                          <td className="analytics__numeric">{formatCost(row.cost)}</td>
                          <td className="analytics__numeric">{row.jobCount}</td>
                          <td className="analytics__numeric">
                            {formatPercent(cacheHitRate(row.tokens))}
                          </td>
                          <td className="analytics__numeric">{row.eventCount}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            ) : null}
          </div>
        </div>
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
      meta="Token usage, cost, cache, and job breakdown for this project"
      size="xl"
      variant="dialog"
    >
      <AnalyticsSheetBody tasks={tasks} view={view} onViewChange={handleViewChange} />
    </Sheet>
  )
}
