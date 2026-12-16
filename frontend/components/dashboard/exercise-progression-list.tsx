"use client"

/**
 * Per-exercise progression for the Summary screen.
 *
 * Fed with the raw set rows of one user (coach or expanded client), it splits
 * them by exercise, compares the selected period with the one before it
 * (`compareSummaries`) and lists the training days of the current period grouped
 * by week (`buildDailySeries` + `bucketByWeek`). All the maths lives in
 * `lib/progression-analytics.ts`; this file only paints it.
 *
 * Every exercise carries the reference thumbnail + dialog
 * (`ExerciseReferenceButton`) so the coach can check technique without leaving
 * the summary.
 */

import { useMemo, type ReactNode } from "react"
import { ArrowDownRight, ArrowUpRight, Loader2, Minus, RefreshCw } from "lucide-react"
import { useT } from "@/lib/i18n"
import { formatDecimal } from "@/lib/format"
import {
  bucketByWeek,
  buildDailySeries,
  compareSummaries,
  containsDate,
  formatPeriodLabel,
  groupSetsByExercise,
  normalizeSummarySets,
  pickMassUnit,
  previousPeriod,
  summarizeSets,
  type ChartPeriod,
  type DaySeriesEntry,
  type ExerciseGroup,
  type MetricDelta,
  type NormalizedSet,
  type PeriodSummary,
  type ProgressionSetRow,
  type SummaryMetricKey,
} from "@/lib/progression-analytics"
import { ExerciseReferenceButton } from "./exercise-reference-dialog"

/** Metrics shown per exercise, in display order. */
const METRIC_ORDER: SummaryMetricKey[] = ["reps", "weight", "volume", "oneRm", "rir", "rpe"]

/** A lower RIR/RPE for the same work is an improvement, not a decline. */
const LOWER_IS_BETTER = new Set<SummaryMetricKey>(["rir", "rpe"])

const TONE_COLOR: Record<"better" | "worse" | "same", string> = {
  better: "#00ff88",
  worse: "#ff4444",
  same: "#888888",
}

type Tone = "better" | "worse" | "same"

/** Tone of an explicit change, or `null` when there is nothing to compare. */
function toneFor(key: SummaryMetricKey, delta: number | null): Tone | null {
  if (delta === null) return null
  if (delta === 0) return "same"
  const higher = delta > 0
  return higher !== LOWER_IS_BETTER.has(key) ? "better" : "worse"
}

function hasMassUnit(key: SummaryMetricKey): boolean {
  return key === "weight" || key === "volume" || key === "oneRm"
}

function deltaDecimals(key: SummaryMetricKey): number {
  return key === "reps" || key === "volume" ? 0 : 1
}

/** `+4`, `-2.5kg`, `+120kg` — absolute change with the metric's own unit. */
function formatDelta(key: SummaryMetricKey, delta: number, massUnit: string): string {
  const sign = delta > 0 ? "+" : delta < 0 ? "-" : "="
  const amount = formatDecimal(Math.abs(delta), deltaDecimals(key))
  return `${sign}${amount}${hasMassUnit(key) ? massUnit : ""}`
}

/** Value of one metric for a period: `—` when the period has nothing for it. */
function formatMetric(key: SummaryMetricKey, summary: PeriodSummary, massUnit: string): string {
  switch (key) {
    case "reps":
      return summary.totalReps === null ? "—" : String(Math.round(summary.totalReps))
    case "weight":
      return summary.avgWeight === null ? "—" : `${formatDecimal(summary.avgWeight, 1)}${massUnit}`
    case "volume":
      return summary.setCount === 0 ? "—" : `${formatDecimal(summary.totalVolume, 0)}${massUnit}`
    case "oneRm":
      return summary.bestOneRm === null ? "—" : `${formatDecimal(summary.bestOneRm, 1)}${massUnit}`
    case "rir":
      return summary.avgRir === null ? "—" : formatDecimal(summary.avgRir, 1)
    case "rpe":
      return summary.avgRpe === null ? "—" : formatDecimal(summary.avgRpe, 1)
  }
}

/** Small coloured "what moved" badge used on both the tiles and the day rows. */
function DeltaBadge({ change, tone, title }: { change: string; tone: Tone; title?: string }) {
  const Icon = tone === "same" ? Minus : change.startsWith("-") ? ArrowDownRight : ArrowUpRight
  return (
    <span
      title={title}
      className="inline-flex items-center gap-0.5 text-[10px] font-bold tabular-nums"
      style={{ color: TONE_COLOR[tone] }}
    >
      <Icon className="h-3 w-3 shrink-0" />
      {change}
    </span>
  )
}

function MetricTile({
  metric,
  current,
  massUnit,
  compareTitle,
}: {
  metric: MetricDelta
  current: PeriodSummary
  massUnit: string
  compareTitle: string
}) {
  const { t } = useT()
  const st = t.summary.exercise

  const labels: Record<SummaryMetricKey, string> = {
    reps: st.metricReps,
    weight: st.metricWeight,
    volume: st.metricVolume,
    oneRm: st.metricOneRm,
    rir: st.metricRir,
    rpe: st.metricRpe,
  }

  let badge: ReactNode = null
  if (metric.direction === "new") {
    badge = <span className="text-[10px] text-[#555555]">{st.noComparison}</span>
  } else if (metric.direction === "same") {
    badge = <DeltaBadge change={t.progressionView.equalLabel} tone="same" title={compareTitle} />
  } else if (metric.direction !== "none" && metric.delta !== null) {
    const tone: Tone = metric.direction === "better" ? "better" : "worse"
    const pct =
      metric.pct !== null ? ` (${metric.pct > 0 ? "+" : ""}${formatDecimal(metric.pct, 1)}%)` : ""
    badge = (
      <DeltaBadge
        change={`${formatDelta(metric.key, metric.delta, massUnit)}${pct}`}
        tone={tone}
        title={compareTitle}
      />
    )
  }

  return (
    <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2">
      <p className="text-[10px] font-medium uppercase tracking-wide text-[#666666]">{labels[metric.key]}</p>
      <p className="mt-0.5 text-base font-bold tabular-nums text-white">
        {formatMetric(metric.key, current, massUnit)}
      </p>
      <div className="mt-0.5 min-h-[14px]">{badge}</div>
    </div>
  )
}

function DayRow({
  day,
  massUnit,
  dateLocale,
}: {
  day: DaySeriesEntry
  massUnit: string
  dateLocale: string
}) {
  const { t } = useT()
  const st = t.summary.exercise
  const { summary } = day

  const dateLabel = day.date.toLocaleDateString(dateLocale, {
    weekday: "short",
    day: "numeric",
    month: "short",
  })

  const cells: { key: SummaryMetricKey; label: string; value: string; delta: number | null }[] = [
    {
      key: "reps",
      label: st.metricReps,
      value: summary.totalReps === null ? "—" : String(Math.round(summary.totalReps)),
      delta: day.deltaReps,
    },
    {
      key: "weight",
      label: st.metricWeight,
      value: summary.maxWeight === null ? "—" : `${formatDecimal(summary.maxWeight, 1)}${massUnit}`,
      delta: day.deltaWeight,
    },
    {
      key: "oneRm",
      label: st.metricOneRm,
      value: summary.bestOneRm === null ? "—" : `${formatDecimal(summary.bestOneRm, 1)}${massUnit}`,
      delta: null,
    },
    {
      key: "rir",
      label: st.metricRir,
      value: summary.avgRir === null ? "—" : formatDecimal(summary.avgRir, 1),
      delta: day.deltaRir,
    },
    {
      key: "rpe",
      label: st.metricRpe,
      value: summary.avgRpe === null ? "—" : formatDecimal(summary.avgRpe, 1),
      delta: day.deltaRpe,
    },
  ]

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg bg-white/[0.03] px-3 py-2">
      <span className="w-[92px] shrink-0 text-[11px] font-semibold capitalize text-white">{dateLabel}</span>
      <span className="w-16 shrink-0 text-[10px] text-[#666666]">
        {st.setsCount.replace("{count}", String(summary.setCount))}
      </span>
      {cells.map((cell) => {
        const tone = toneFor(cell.key, cell.delta)
        return (
          <span key={cell.key} className="inline-flex items-baseline gap-1 text-[11px] text-[#aaaaaa]">
            <span className="text-[9px] font-bold uppercase tracking-wide text-[#555555]">{cell.label}</span>
            <span className="font-semibold tabular-nums text-white">{cell.value}</span>
            {tone && cell.delta !== null && (
              <DeltaBadge
                change={formatDelta(cell.key, cell.delta, massUnit)}
                tone={tone}
                title={st.previousDay}
              />
            )}
          </span>
        )
      })}
    </div>
  )
}

interface PeriodGroup extends ExerciseGroup {
  /** Sets of the selected period. */
  current: NormalizedSet[]
  /** Sets of the period right before it, for the comparison. */
  previous: NormalizedSet[]
}

function ExerciseCard({
  group,
  massUnit,
  dateLocale,
  compareTitle,
  targetUserId,
}: {
  group: PeriodGroup
  massUnit: string
  dateLocale: string
  compareTitle: string
  targetUserId?: number
}) {
  const { t } = useT()
  const st = t.summary.exercise

  const current = useMemo(() => summarizeSets(group.current, massUnit), [group.current, massUnit])
  const previous = useMemo(
    () => (group.previous.length > 0 ? summarizeSets(group.previous, massUnit) : null),
    [group.previous, massUnit],
  )
  const deltas = useMemo(() => compareSummaries(current, previous), [current, previous])

  const byMetric = useMemo(() => {
    const map = new Map<SummaryMetricKey, MetricDelta>()
    for (const delta of deltas) map.set(delta.key, delta)
    return map
  }, [deltas])

  const weeks = useMemo(
    () => bucketByWeek(buildDailySeries(group.current, massUnit)),
    [group.current, massUnit],
  )

  return (
    <div className="rounded-2xl border border-white/[0.08] bg-[#161b22] p-4">
      <div className="flex items-start gap-3">
        <ExerciseReferenceButton
          exerciseName={group.canonicalName || group.name}
          targetUserId={targetUserId}
          variant="compact"
        />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-white">{group.name}</p>
          <p className="mt-0.5 text-[11px] text-[#777777]">
            {st.setsCount.replace("{count}", String(current.setCount))}
          </p>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
        {METRIC_ORDER.map((key) => {
          const metric = byMetric.get(key)
          return metric ? (
            <MetricTile
              key={key}
              metric={metric}
              current={current}
              massUnit={massUnit}
              compareTitle={compareTitle}
            />
          ) : null
        })}
      </div>

      <div className="mt-4 space-y-3">
        {weeks.map((week) => (
          <div key={week.weekStart.getTime()}>
            <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-[#555555]">
              {st.weekOf.replace(
                "{date}",
                week.weekStart.toLocaleDateString(dateLocale, { day: "numeric", month: "short" }),
              )}
            </p>
            <div className="space-y-1">
              {week.days.map((day) => (
                <DayRow key={day.date.getTime()} day={day} massUnit={massUnit} dateLocale={dateLocale} />
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

export interface ExerciseProgressionListProps {
  /** Raw rows of the current + previous period; `null` until they land. */
  rows: ProgressionSetRow[] | null
  period: ChartPeriod
  dateLocale: string
  loading: boolean
  error: boolean
  onRetry: () => void
  /** Whose history the reference dialog should open (trainee id for a coach). */
  targetUserId?: number
}

export function ExerciseProgressionList({
  rows,
  period,
  dateLocale,
  loading,
  error,
  onRetry,
  targetUserId,
}: ExerciseProgressionListProps) {
  const { t } = useT()
  const st = t.summary.exercise

  const sets = useMemo(() => (rows ? normalizeSummarySets(rows) : []), [rows])
  const massUnit = useMemo(() => pickMassUnit(sets), [sets])

  const groups = useMemo<PeriodGroup[]>(() => {
    if (!rows || rows.length === 0) return []
    const before = previousPeriod(period)

    return groupSetsByExercise(rows)
      .map((group) => ({
        ...group,
        current: group.sets.filter((set) => containsDate(period, set.when)),
        previous: group.sets.filter((set) => containsDate(before, set.when)),
      }))
      .filter((group) => group.current.length > 0)
  }, [rows, period])

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 rounded-2xl border border-white/[0.08] bg-[#161b22] py-10 text-xs text-[#777777]">
        <Loader2 className="h-4 w-4 animate-spin text-[#00ffff]" />
        {st.loading}
      </div>
    )
  }

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-white/[0.08] bg-[#161b22] py-10 text-center">
        <p className="text-xs text-[#888888]">{st.loadError}</p>
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.1] px-3 py-1 text-[11px] font-semibold text-white transition-colors hover:border-[#00ffff]/50 hover:text-[#00ffff]"
        >
          <RefreshCw className="h-3 w-3" />
          {t.common.retry}
        </button>
      </div>
    )
  }

  if (groups.length === 0) {
    return (
      <div className="rounded-2xl border border-white/[0.08] bg-[#161b22] py-10 text-center">
        <p className="text-xs italic text-[#555555]">{st.noSets}</p>
      </div>
    )
  }

  return (
    <div className="space-y-3">
      {groups.map((group) => (
        <ExerciseCard
          key={group.key}
          group={group}
          massUnit={massUnit}
          dateLocale={dateLocale}
          compareTitle={t.summary.comparedWith.replace(
            "{period}",
            formatPeriodLabel(previousPeriod(period), dateLocale),
          )}
          targetUserId={targetUserId}
        />
      ))}
    </div>
  )
}
