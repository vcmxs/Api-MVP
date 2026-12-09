"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import {
  ChevronLeft,
  ChevronRight,
  List,
  Minus,
  TrendingDown,
  TrendingUp,
  X,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { formatLoad } from "@/lib/format"
import { formatEffort, rirColor, rpeColor } from "@/lib/intensity"
import { formatSetReps } from "@/lib/unilateral"
import { useLanguage, useT } from "@/lib/i18n"
import {
  buildChartData,
  buildWeeklySummary,
  countPeriodSessions,
  decorateLogs,
  formatClock,
  isCurrentPeriod,
  lastDaysPeriod,
  monthPeriod,
  normalizeSets,
  periodMode,
  periodReferenceDate,
  pickMassUnit,
  shiftPeriod,
  yearPeriod,
  type ChartDatum,
  type ChartPeriod,
  type DecoratedLog,
  type ProgressionSetRow,
  type RangeMode,
  type WeeklyState,
  type WeeklySummary,
} from "@/lib/progression-analytics"
import { PeriodLabelTrigger } from "./progression-period-picker"

type MetricKey = "oneRm" | "maxWeight" | "volume" | "reps" | "effort"

const METRIC_ORDER: MetricKey[] = ["oneRm", "maxWeight", "volume", "reps", "effort"]

const METRIC_COLORS: Record<MetricKey, string> = {
  oneRm: "#00ffff",
  maxWeight: "#3b82f6",
  volume: "#00ff88",
  reps: "#ff7a45",
  effort: "#ffd700",
}

/** 1RM is the only series enabled out of the box; the rest are opt-in. */
const DEFAULT_METRICS: Record<MetricKey, boolean> = {
  oneRm: true,
  maxWeight: false,
  volume: false,
  reps: false,
  effort: false,
}

export interface ProgressionAnalysisProps {
  exerciseName: string
  /** Raw per-set rows (same shape the progression endpoint returns). */
  rows: ProgressionSetRow[]
  /** Reference date for the weekly comparison. Defaults to today. */
  today?: Date
  /**
   * Chart period the panel opens with. Defaults to the trailing 30 days so a
   * coach landing on the 1st does not stare at a single-point chart.
   */
  initialRangeMode?: RangeMode
}

function formatPointDate(when: Date, dateLocale: string): string {
  return when.toLocaleDateString(dateLocale, {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  })
}

function formatSigned(value: number, decimals = 0): string {
  const fixed = Number.isInteger(value) ? String(value) : value.toFixed(decimals)
  return `${value > 0 ? "+" : ""}${fixed}`
}

function formatPct(pct: number | null): string {
  if (pct === null || Math.abs(pct) < 0.05) return "0%"
  return `${pct > 0 ? "+" : ""}${pct.toFixed(1)}%`
}

// Epley formula explainer, same copy the production chart uses.
function InfoModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useT()
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="w-full max-w-md rounded-2xl border border-[#00ffff]/30 bg-[#161b22] p-6">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-lg font-bold text-white">{t.progressionView.infoTitle}</h3>
          <button
            onClick={onClose}
            aria-label={t.common.close}
            className="text-[#888888] hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <p className="mb-3 text-sm leading-relaxed text-[#aaaaaa]">
          {t.progressionView.infoIntroPre}
          <span className="font-bold text-[#00ffff]">{t.progressionView.infoIntroStrong}</span>
          {t.progressionView.infoIntroPost}
        </p>
        <p className="mb-2 text-sm leading-relaxed text-[#888888]">
          <span className="font-bold text-[#00ffff]">{t.progressionView.infoStep1Strong}</span>
          {t.progressionView.infoStep1Text}
        </p>
        <p className="mb-2 text-sm leading-relaxed text-[#888888]">
          <span className="font-bold text-[#00ffff]">{t.progressionView.infoStep2Strong}</span>
          {t.progressionView.infoStep2Text}
        </p>
        <div className="my-3 rounded-xl border border-white/[0.08] bg-[#0a0a0f] px-4 py-3 text-center font-mono text-sm text-white">
          1RM = weight × (1 + reps / 30)
        </div>
        <p className="text-sm leading-relaxed text-[#888888]">
          <span className="font-bold text-[#00ffff]">{t.progressionView.infoStep3Strong}</span>
          {t.progressionView.infoStep3Text}
        </p>
      </div>
    </div>
  )
}

/** Metric rows shared by the floating tooltip and the pinned detail card. */
function MetricValueRows({
  datum,
  activeMetrics,
  unit,
}: {
  datum: ChartDatum
  activeMetrics: Record<MetricKey, boolean>
  unit: string
}) {
  const { t } = useT()
  const pv = t.progressionView

  const items: Array<{ key: MetricKey; label: string; value: string }> = []
  if (activeMetrics.oneRm && datum.oneRm !== null) {
    items.push({
      key: "oneRm",
      label: pv.metricOneRmLabel,
      value: formatLoad(datum.oneRm, unit, t.workouts.loadPlates),
    })
  }
  if (activeMetrics.maxWeight && datum.maxWeight !== null) {
    items.push({
      key: "maxWeight",
      label: pv.metricMaxWeightLabel,
      value: formatLoad(datum.maxWeight, unit, t.workouts.loadPlates),
    })
  }
  if (activeMetrics.volume && datum.volume !== null) {
    items.push({
      key: "volume",
      label: pv.metricVolumeLabel,
      value: formatLoad(Math.round(datum.volume), unit, t.workouts.loadPlates),
    })
  }
  if (activeMetrics.reps && datum.reps !== null) {
    // A unilateral bucket also reports the two sides, so `17 (10/7)` reads as
    // "ten reps on the left plus seven on the right".
    const sides =
      datum.repsLeft !== null && datum.repsRight !== null
        ? ` (${datum.repsLeft}/${datum.repsRight})`
        : ""
    items.push({
      key: "reps",
      label: pv.metricRepsLabel,
      value: `${datum.reps}${sides}`,
    })
  }
  if (activeMetrics.effort && datum.effort !== null) {
    items.push({
      key: "effort",
      label: pv.metricEffortLabel,
      value: datum.effortKind === "rir" ? `RIR ${datum.effort}` : `RPE ${datum.effort}`,
    })
  }

  if (items.length === 0) {
    return <p className="mt-1.5 text-[11px] text-[#555555]">{pv.noMetricsSelected}</p>
  }

  return (
    <div className="mt-1.5 space-y-1">
      {items.map((item) => (
        <div key={item.key} className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-[#888888]">
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{ backgroundColor: METRIC_COLORS[item.key] }}
            />
            {item.label}
          </span>
          <span className="font-bold text-white">{item.value}</span>
        </div>
      ))}
    </div>
  )
}

/** Best set of the day, rendered identically in the tooltip and pinned card. */
function BestSetLine({ datum, dateLocale }: { datum: ChartDatum; dateLocale: string }) {
  const { t } = useT()
  const best = datum.bestSet
  if (!best) return null

  return (
    <p className="mt-1 text-[11px] text-[#aaaaaa]">
      <span className="text-[#555555]">{t.progressionView.bestSetLabel}: </span>
      {formatLoad(best.weight, best.unit, t.workouts.loadPlates)} × {formatSetReps(best)}
      {best.setNumber !== null
        ? ` · ${t.progressionView.setLabel.replace("{number}", String(best.setNumber))}`
        : ""}
      <span className="text-[#444444]"> · {formatClock(best.when, dateLocale)}</span>
    </p>
  )
}

function ChartTooltipContent({
  active,
  payload,
  unit,
  dateLocale,
  activeMetrics,
}: {
  active?: boolean
  payload?: Array<{ payload?: ChartDatum }>
  unit: string
  dateLocale: string
  activeMetrics: Record<MetricKey, boolean>
}) {
  const datum = payload?.[0]?.payload
  if (!active || !datum) return null

  return (
    <div className="min-w-[190px] rounded-lg border border-[#00ffff]/20 bg-[#0a0a0f]/95 px-3 py-2 text-xs shadow-xl">
      <p className="font-semibold text-white">{formatPointDate(datum.when, dateLocale)}</p>
      <BestSetLine datum={datum} dateLocale={dateLocale} />
      <MetricValueRows datum={datum} activeMetrics={activeMetrics} unit={unit} />
    </div>
  )
}

const WEEKLY_BADGE_STYLES: Record<WeeklyState, string> = {
  improving: "border-[#00ff88]/30 bg-[#00ff88]/10 text-[#00ff88]",
  maintaining: "border-[#3b82f6]/30 bg-[#3b82f6]/10 text-[#3b82f6]",
  stagnant: "border-[#ffd700]/30 bg-[#ffd700]/10 text-[#ffd700]",
  fatigued: "border-[#ffd700]/40 bg-[#ffd700]/10 text-[#ffd700]",
  insufficient: "border-white/[0.08] bg-white/[0.04] text-[#888888]",
}

function PctIndicator({ label, pct }: { label: string; pct: number | null }) {
  const flat = pct === null || Math.abs(pct) < 0.05
  const up = !flat && (pct as number) > 0
  const Icon = flat ? Minus : up ? TrendingUp : TrendingDown
  const color = flat ? "#888888" : up ? "#00ff88" : "#ff6b6b"

  return (
    <div className="rounded-xl border border-white/[0.06] bg-[#0a0a0f] px-2.5 py-2">
      <p className="truncate text-[9px] font-bold uppercase tracking-wider text-[#555555]">
        {label}
      </p>
      <p className="mt-1 flex items-center gap-1 text-sm font-bold" style={{ color }}>
        <Icon className="h-3.5 w-3.5 shrink-0" />
        {formatPct(pct)}
      </p>
    </div>
  )
}

/**
 * Weekly diagnostic: a badge with the classified state, a human readable
 * explanation and the three headline percentages (1RM, max load, volume).
 */
function WeeklyPanel({ summary }: { summary: WeeklySummary }) {
  const { t } = useT()
  const pv = t.progressionView

  let badgeLabel: string = pv.weeklyNoDataBadge
  let description: string = pv.weeklyNoDataText

  if (summary.state === "improving") {
    badgeLabel = pv.weeklyImproveBadge
    description = pv.weeklyImproveText.replace(
      "{pct}",
      Math.abs(summary.deltas.oneRm.pct ?? 0).toFixed(1),
    )
  } else if (summary.state === "maintaining") {
    badgeLabel = pv.weeklyMaintainBadge
    description = pv.weeklyMaintainText
  } else if (summary.state === "stagnant") {
    badgeLabel = pv.weeklyStagnantBadge.replace("{weeks}", String(summary.weeks))
    description = pv.weeklyStagnantText.replace("{weeks}", String(summary.weeks))
  } else if (summary.state === "fatigued") {
    badgeLabel = pv.weeklyFatigueBadge
    description = pv.weeklyFatigueText
      .replace("{from}", summary.rpeFrom !== null ? String(Math.round(summary.rpeFrom)) : "—")
      .replace("{to}", summary.rpeTo !== null ? String(Math.round(summary.rpeTo)) : "—")
  }

  const indicators = [
    { label: pv.weeklyOneRmIndicator, pct: summary.deltas.oneRm.pct },
    { label: pv.weeklyMaxWeightIndicator, pct: summary.deltas.maxWeight.pct },
    { label: pv.weeklyVolumeIndicator, pct: summary.deltas.volume.pct },
  ]

  return (
    <div className="rounded-2xl border border-white/[0.08] bg-[#161b22] p-5">
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="text-xs font-bold uppercase tracking-wider text-[#555555]">
          {pv.weeklyTitle}
        </p>
        <span className="text-[10px] uppercase tracking-wider text-[#444444]">
          {pv.weeklyVsPrevious}
        </span>
      </div>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0 flex-1">
          <span
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide",
              WEEKLY_BADGE_STYLES[summary.state],
            )}
          >
            <span className="h-1.5 w-1.5 rounded-full bg-current" />
            {badgeLabel}
          </span>
          <p className="mt-2 text-sm leading-relaxed text-[#aaaaaa]">{description}</p>
        </div>
        <div className="grid grid-cols-3 gap-2 lg:w-[300px]">
          {indicators.map((indicator) => (
            <PctIndicator key={indicator.label} label={indicator.label} pct={indicator.pct} />
          ))}
        </div>
      </div>
    </div>
  )
}

/**
 * One enriched log entry: date + time, load × reps, estimated 1RM, effort chips
 * and either a PR badge, the delta against the previous set, or the "equal" tag.
 */
function LogRow({ log, dateLocale }: { log: DecoratedLog; dateLocale: string }) {
  const { t } = useT()
  const pv = t.progressionView
  const { set } = log

  const meta: Array<{ key: string; label: string; color?: string }> = []
  if (set.setNumber !== null) {
    meta.push({ key: "set", label: pv.setLabel.replace("{number}", String(set.setNumber)) })
  }
  if (set.rpe !== null) {
    meta.push({ key: "rpe", label: `RPE ${formatEffort("rpe", set.rpe)}`, color: rpeColor(set.rpe) })
  }
  if (set.rir !== null) {
    meta.push({ key: "rir", label: `RIR ${formatEffort("rir", set.rir)}`, color: rirColor(set.rir) })
  }

  const deltas: string[] = []
  if (log.deltaWeight !== null && log.deltaWeight !== 0) {
    deltas.push(
      `${log.deltaWeight > 0 ? "+" : "-"}${formatLoad(
        Math.abs(log.deltaWeight),
        set.unit,
        t.workouts.loadPlates,
      )}`,
    )
  }
  if (log.deltaReps !== null && log.deltaReps !== 0) {
    deltas.push(
      `${formatSigned(log.deltaReps)} ${
        Math.abs(log.deltaReps) === 1 ? pv.repSingular : pv.repPlural
      }`,
    )
  }
  if (log.deltaRpe !== null && log.deltaRpe !== 0) {
    deltas.push(`${formatSigned(log.deltaRpe)} RPE`)
  }

  const nonZero = [log.deltaWeight, log.deltaReps, log.deltaRpe].filter(
    (value): value is number => value !== null && value !== 0,
  )
  const hasPositive = nonZero.some((value) => value > 0)
  const hasNegative = nonZero.some((value) => value < 0)
  const deltaColor =
    hasPositive && !hasNegative ? "#00ff88" : hasNegative && !hasPositive ? "#ff6b6b" : "#aaaaaa"

  return (
    <div
      className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-lg px-3 py-2.5"
      style={{ backgroundColor: "rgba(255,255,255,0.03)" }}
    >
      <div className="min-w-0">
        <p className="text-sm text-[#cccccc]">
          {set.when.toLocaleDateString(dateLocale)}
          <span className="text-[#555555]"> · {formatClock(set.when, dateLocale)}</span>
        </p>
        {meta.length > 0 && (
          <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[#555555]">
            {meta.map((chip, index) => (
              <span key={chip.key} className="flex items-center gap-1.5">
                {index > 0 && <span className="text-[#333333]">·</span>}
                <span
                  className={chip.color ? "font-bold" : undefined}
                  style={chip.color ? { color: chip.color } : undefined}
                >
                  {chip.label}
                </span>
              </span>
            ))}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2.5">
        <span className="text-sm font-medium text-white">
          {formatLoad(set.weight, set.unit, t.workouts.loadPlates)} × {formatSetReps(set)}
        </span>
        {set.orm !== null && (
          <span className="text-xs font-bold text-[#00ffff]">
            1RM: {formatLoad(set.orm, set.unit, t.workouts.loadPlates)}
          </span>
        )}
        {log.pr ? (
          <span className="rounded border border-[#00ffff]/40 bg-[#00ffff]/10 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#00ffff]">
            {pv.prBadge}
          </span>
        ) : log.equal ? (
          <span className="text-[11px] font-medium text-[#555555]">{pv.equalLabel}</span>
        ) : deltas.length > 0 ? (
          <span className="text-[11px] font-medium" style={{ color: deltaColor }}>
            {deltas.join(" · ")}
          </span>
        ) : null}
      </div>
    </div>
  )
}

function AllLogsDialog({
  open,
  onClose,
  exercise,
  logs,
  dateLocale,
}: {
  open: boolean
  onClose: () => void
  exercise: string
  logs: DecoratedLog[]
  dateLocale: string
}) {
  const { t } = useT()
  if (!open) return null

  const subtitle = t.progressionView.allLogsSubtitle
    .replace("{exercise}", exercise)
    .replace("{count}", String(logs.length))

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 sm:items-center"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t.progressionView.allLogsTitle}
        onClick={(event) => event.stopPropagation()}
        className="flex max-h-[85vh] w-full max-w-lg flex-col rounded-2xl border border-[#00ffff]/30 bg-[#161b22]"
      >
        <div className="flex items-start justify-between gap-4 border-b border-white/[0.08] px-5 py-4">
          <div className="min-w-0">
            <h3 className="text-lg font-bold text-white">{t.progressionView.allLogsTitle}</h3>
            <p className="mt-0.5 truncate text-xs text-[#888888]">{subtitle}</p>
          </div>
          <button
            onClick={onClose}
            aria-label={t.common.close}
            className="shrink-0 text-[#888888] hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="space-y-2 overflow-y-auto p-3">
          {logs.length === 0 ? (
            <p className="px-2 py-8 text-center text-sm text-[#555555]">
              {t.progressionView.noLogs}
            </p>
          ) : (
            logs.map((log, index) => (
              <LogRow
                key={`${log.set.when.getTime()}-${index}`}
                log={log}
                dateLocale={dateLocale}
              />
            ))
          )}
        </div>
      </div>
    </div>
  )
}

/**
 * Redesigned "Progression" analysis section: multi-metric chart, weekly
 * diagnostic and enriched recent logs. Data-source agnostic: it only needs the
 * raw sets, so the same component can back the demo route and the real view.
 */
export function ProgressionAnalysis({
  exerciseName,
  rows,
  today,
  initialRangeMode = "range",
}: ProgressionAnalysisProps) {
  const { t } = useT()
  const { language } = useLanguage()
  const dateLocale = language === "es" ? "es-ES" : "en-US"
  const pv = t.progressionView

  const todayDate = useMemo(() => today ?? new Date(), [today])

  const sets = useMemo(() => normalizeSets(rows), [rows])
  const massUnit = useMemo(() => pickMassUnit(sets), [sets])

  const latestMassSet = useMemo(() => {
    for (let index = sets.length - 1; index >= 0; index -= 1) {
      const set = sets[index]
      if (set.isMass && set.orm !== null) return set
    }
    return sets[sets.length - 1] ?? null
  }, [sets])

  const [period, setPeriod] = useState<ChartPeriod>(() => {
    if (initialRangeMode === "range") return lastDaysPeriod(todayDate, 30)
    if (initialRangeMode === "year") {
      return yearPeriod(latestMassSet ? latestMassSet.when.getFullYear() : todayDate.getFullYear())
    }
    return monthPeriod(latestMassSet ? latestMassSet.when : todayDate)
  })
  const anchored = useRef(latestMassSet !== null)

  const [metrics, setMetrics] = useState<Record<MetricKey, boolean>>(DEFAULT_METRICS)
  const [pinned, setPinned] = useState<ChartDatum | null>(null)
  const [showInfo, setShowInfo] = useState(false)
  const [showAllLogs, setShowAllLogs] = useState(false)

  /**
   * An exercise logged without load — bodyweight work, a machine with no weight
   * reference, a unilateral set entered at 0 kg — has no mass to plot: 1RM, max
   * weight and volume would all be a flat zero. Reps are the only thing that
   * actually moved, so that series switches itself on and 1RM steps aside until
   * a load shows up. Both stay manually toggleable.
   */
  useEffect(() => {
    if (sets.length === 0) return
    const hasLoad = sets.some((set) => set.isMass && (set.weight ?? 0) > 0)
    if (hasLoad) return
    setMetrics((current) =>
      current.reps && !current.oneRm ? current : { ...current, reps: true, oneRm: false },
    )
  }, [sets])

  // In the real view rows arrive asynchronously; re-anchor once they land.
  useEffect(() => {
    if (anchored.current || !latestMassSet) return
    anchored.current = true
    setPeriod((current) => {
      if (current.kind === "month") return monthPeriod(latestMassSet.when)
      if (current.kind === "year") return yearPeriod(latestMassSet.when.getFullYear())
      return current
    })
  }, [latestMassSet])

  const chartData = useMemo(
    () => buildChartData(sets, { period, dateLocale, massUnit }),
    [sets, period, dateLocale, massUnit],
  )

  const periodSessions = useMemo(() => countPeriodSessions(sets, period), [sets, period])

  const weekly = useMemo(
    () => buildWeeklySummary(sets, todayDate, massUnit),
    [sets, todayDate, massUnit],
  )

  const logs = useMemo(() => decorateLogs(sets), [sets])

  const mode = periodMode(period)
  const atCurrentPeriod = isCurrentPeriod(period, todayDate)

  // Presets are plain trailing windows, so they always end today.
  const last30 = useMemo(() => lastDaysPeriod(todayDate, 30), [todayDate])
  const last90 = useMemo(() => lastDaysPeriod(todayDate, 90), [todayDate])

  /** Oldest year worth browsing in the year picker. */
  const oldestYear = useMemo(() => {
    const first = sets[0]
    return first ? first.when.getFullYear() : todayDate.getFullYear() - 5
  }, [sets, todayDate])

  const isPresetActive = (preset: ChartPeriod) =>
    period.kind === "range" &&
    preset.kind === "range" &&
    period.start.getTime() === preset.start.getTime() &&
    period.end.getTime() === preset.end.getTime()

  const changePeriod = (next: ChartPeriod) => {
    setPinned(null)
    setPeriod(next)
  }

  const switchMode = (nextMode: RangeMode) => {
    if (nextMode === mode) return
    setPinned(null)
    if (nextMode === "range") {
      setPeriod(lastDaysPeriod(todayDate, 30))
      return
    }
    // Keep the user on the same point in time when the granularity changes.
    const reference = periodReferenceDate(period, todayDate)
    setPeriod(nextMode === "month" ? monthPeriod(reference) : yearPeriod(reference.getFullYear()))
  }

  const toggleMetric = (key: MetricKey) =>
    setMetrics((current) => ({ ...current, [key]: !current[key] }))

  // Dots are clickable so touch users can pin the set details (no hover).
  const renderDot =
    (color: string) =>
    (dotProps: { key?: string; cx?: number; cy?: number; payload?: ChartDatum }) => (
      <circle
        key={dotProps.key}
        cx={dotProps.cx}
        cy={dotProps.cy}
        r={3.5}
        fill={color}
        stroke="#0a0a0f"
        strokeWidth={1}
        className="cursor-pointer"
        onClick={() => setPinned(dotProps.payload ?? null)}
      />
    )

  const metricLabels: Record<MetricKey, string> = {
    oneRm: pv.metricOneRmLabel,
    maxWeight: pv.metricMaxWeightLabel,
    volume: pv.metricVolumeLabel,
    reps: pv.metricRepsLabel,
    effort: pv.metricEffortLabel,
  }

  if (sets.length === 0) {
    return (
      <div className="rounded-2xl border border-white/[0.08] bg-[#161b22] py-16 text-center">
        <p className="text-sm italic text-[#555555]">{pv.noProgression}</p>
      </div>
    )
  }
  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-white/[0.08] bg-[#161b22] p-5">
        <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <p className="font-semibold text-white">
              {pv.analysisTitle.replace("{exercise}", exerciseName)}
            </p>
            <button
              onClick={() => setShowInfo(true)}
              aria-label={pv.infoTitle}
              className="flex h-5 w-5 items-center justify-center rounded-full border border-[#00ffff]/40 text-[10px] font-bold italic text-[#00ffff]"
            >
              i
            </button>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex gap-0.5 rounded-lg bg-white/[0.04] p-0.5">
              {(["month", "year", "range"] as const).map((option) => (
                <button
                  key={option}
                  onClick={() => switchMode(option)}
                  aria-pressed={mode === option}
                  className={cn(
                    "rounded-md px-2.5 py-1 text-xs font-semibold transition-all",
                    mode === option
                      ? "bg-[#00ffff]/15 text-[#00ffff]"
                      : "text-[#888888] hover:text-white",
                  )}
                >
                  {option === "month"
                    ? pv.rangeMonth
                    : option === "year"
                      ? pv.rangeYear
                      : pv.rangeCustom}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-0.5">
              <button
                onClick={() => changePeriod(shiftPeriod(period, -1))}
                aria-label={pv.prevPeriod}
                className="rounded-md p-1 text-[#555555] transition-colors hover:text-white"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                onClick={() => changePeriod(shiftPeriod(period, 1))}
                disabled={atCurrentPeriod}
                aria-label={pv.nextPeriod}
                className="rounded-md p-1 text-[#555555] transition-colors hover:text-white disabled:opacity-30"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>

        <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
            <PeriodLabelTrigger
              period={period}
              today={todayDate}
              dateLocale={dateLocale}
              minYear={oldestYear}
              onChange={changePeriod}
            />
            {periodSessions > 0 && (
              <span className="text-[11px] font-medium text-[#444444]">
                {pv.periodSessions.replace("{count}", String(periodSessions))}
              </span>
            )}
            <div className="flex items-center gap-1">
              {[
                { preset: last30, label: pv.rangeLast30 },
                { preset: last90, label: pv.rangeLast90 },
              ].map(({ preset, label }) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => changePeriod(preset)}
                  aria-pressed={isPresetActive(preset)}
                  className={cn(
                    "rounded-full border px-2 py-[3px] text-[10px] font-bold uppercase tracking-wide transition-colors",
                    isPresetActive(preset)
                      ? "border-[#00ffff]/40 bg-[#00ffff]/10 text-[#00ffff]"
                      : "border-white/[0.08] text-[#777777] hover:border-white/[0.16] hover:text-white",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div
            role="group"
            aria-label={pv.analysisTitle.replace("{exercise}", exerciseName)}
            className="flex flex-wrap items-center gap-1.5"
          >
            {METRIC_ORDER.map((key) => {
              const active = metrics[key]
              return (
                <button
                  key={key}
                  type="button"
                  role="checkbox"
                  aria-checked={active}
                  onClick={() => toggleMetric(key)}
                  className={cn(
                    "flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors",
                    active
                      ? "border-white/[0.16] bg-white/[0.06] text-white"
                      : "border-white/[0.06] text-[#777777] hover:border-white/[0.12] hover:text-white",
                  )}
                >
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{
                      backgroundColor: METRIC_COLORS[key],
                      opacity: active ? 1 : 0.35,
                    }}
                  />
                  {metricLabels[key]}
                </button>
              )
            })}
          </div>
        </div>

        {chartData.length === 0 ? (
          <div className="py-12 text-center">
            <p className="text-sm italic text-[#555555]">{pv.noDataInPeriod}</p>
            {!isPresetActive(last30) && (
              <button
                type="button"
                onClick={() => changePeriod(last30)}
                className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-[#00ffff]/30 px-3 py-1.5 text-xs font-semibold text-[#00ffff] transition-colors hover:bg-[#00ffff]/10"
              >
                {pv.jumpToLast30}
              </button>
            )}
          </div>
        ) : (
          <>
            <ResponsiveContainer width="100%" height={240}>
              <LineChart
                data={chartData}
                margin={{ top: 5, right: metrics.volume || metrics.reps ? 6 : 2, left: 0, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.04)" />
                <XAxis
                  dataKey="label"
                  tick={{ fill: "#555", fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  yAxisId="weight"
                  // Both mass series can be off (a 0 kg exercise turns 1RM off
                  // automatically): with nothing to scale, the axis would only
                  // label an empty range and eat 46px.
                  hide={!(metrics.oneRm || metrics.maxWeight)}
                  tick={{ fill: "#555", fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  unit={massUnit}
                  width={metrics.oneRm || metrics.maxWeight ? 46 : 0}
                />
                {metrics.volume && (
                  <YAxis
                    yAxisId="volume"
                    orientation="right"
                    tick={{ fill: "#555", fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    unit={massUnit}
                    width={56}
                  />
                )}
                {metrics.reps && (
                  <YAxis
                    yAxisId="reps"
                    orientation="right"
                    // Volume already owns the right edge: two scales stacked on
                    // the same side would overlap, so reps hides its axis then.
                    hide={metrics.volume}
                    tick={{ fill: "#555", fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    allowDecimals={false}
                    width={metrics.volume ? 0 : 40}
                  />
                )}
                {metrics.effort && <YAxis yAxisId="effort" hide domain={[0, 10]} />}
                <Tooltip
                  cursor={{ stroke: "rgba(255,255,255,0.12)" }}
                  content={
                    <ChartTooltipContent
                      unit={massUnit}
                      dateLocale={dateLocale}
                      activeMetrics={metrics}
                    />
                  }
                />
                {metrics.oneRm && (
                  <Line
                    yAxisId="weight"
                    type="monotone"
                    dataKey="oneRm"
                    name={pv.metricOneRmLabel}
                    stroke={METRIC_COLORS.oneRm}
                    strokeWidth={2}
                    dot={renderDot(METRIC_COLORS.oneRm)}
                    activeDot={{ r: 5 }}
                    connectNulls={false}
                    isAnimationActive={false}
                  />
                )}
                {metrics.maxWeight && (
                  <Line
                    yAxisId="weight"
                    type="monotone"
                    dataKey="maxWeight"
                    name={pv.metricMaxWeightLabel}
                    stroke={METRIC_COLORS.maxWeight}
                    strokeWidth={2}
                    dot={renderDot(METRIC_COLORS.maxWeight)}
                    activeDot={{ r: 5 }}
                    connectNulls={false}
                    isAnimationActive={false}
                  />
                )}
                {metrics.volume && (
                  <Line
                    yAxisId="volume"
                    type="monotone"
                    dataKey="volume"
                    name={pv.metricVolumeLabel}
                    stroke={METRIC_COLORS.volume}
                    strokeWidth={2}
                    dot={renderDot(METRIC_COLORS.volume)}
                    activeDot={{ r: 5 }}
                    connectNulls={false}
                    isAnimationActive={false}
                  />
                )}
                {metrics.reps && (
                  <Line
                    yAxisId="reps"
                    type="monotone"
                    dataKey="reps"
                    name={pv.metricRepsLabel}
                    stroke={METRIC_COLORS.reps}
                    strokeWidth={2}
                    dot={renderDot(METRIC_COLORS.reps)}
                    activeDot={{ r: 5 }}
                    connectNulls={false}
                    isAnimationActive={false}
                  />
                )}
                {metrics.effort && (
                  <Line
                    yAxisId="effort"
                    type="monotone"
                    dataKey="effort"
                    name={pv.metricEffortLabel}
                    stroke={METRIC_COLORS.effort}
                    strokeWidth={2}
                    strokeDasharray="4 4"
                    dot={renderDot(METRIC_COLORS.effort)}
                    activeDot={{ r: 5 }}
                    connectNulls={false}
                    isAnimationActive={false}
                  />
                )}
              </LineChart>
            </ResponsiveContainer>

            {pinned && (
              <div className="mt-3 rounded-xl border border-[#00ffff]/20 bg-[#0a0a0f] px-3 py-2.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-white">
                      {formatPointDate(pinned.when, dateLocale)}
                    </p>
                    <BestSetLine datum={pinned} dateLocale={dateLocale} />
                  </div>
                  <button
                    onClick={() => setPinned(null)}
                    aria-label={t.common.close}
                    className="shrink-0 text-[#555555] transition-colors hover:text-white"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <MetricValueRows datum={pinned} activeMetrics={metrics} unit={massUnit} />
              </div>
            )}
          </>
        )}
      </div>

      <WeeklyPanel summary={weekly} />

      {logs.length > 0 && (
        <div className="rounded-2xl border border-white/[0.08] bg-[#161b22] p-5">
          <div className="mb-4 flex items-center justify-between gap-3">
            <p className="text-xs font-bold uppercase tracking-wider text-[#555555]">
              {pv.recentLogs}
            </p>
            <button
              onClick={() => setShowAllLogs(true)}
              className="flex shrink-0 items-center gap-1.5 text-xs font-semibold text-[#00ffff] transition-colors hover:text-[#66ffff]"
            >
              <List className="h-3.5 w-3.5" />
              {pv.viewAllLogs.replace("{count}", String(logs.length))}
            </button>
          </div>
          <div className="space-y-2">
            {logs.slice(0, 5).map((log, index) => (
              <LogRow
                key={`${log.set.when.getTime()}-${index}`}
                log={log}
                dateLocale={dateLocale}
              />
            ))}
          </div>
        </div>
      )}

      <InfoModal open={showInfo} onClose={() => setShowInfo(false)} />

      <AllLogsDialog
        open={showAllLogs}
        onClose={() => setShowAllLogs(false)}
        exercise={exerciseName}
        logs={logs}
        dateLocale={dateLocale}
      />
    </div>
  )
}




