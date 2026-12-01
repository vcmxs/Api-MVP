"use client"

import { useState, useEffect, useMemo } from "react"
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts"
import { Dumbbell, X, ChevronDown, ChevronLeft, ChevronRight, Loader2, Weight, User, Users, List } from "lucide-react"
import { apiFetch, getUserInfo } from "@/lib/api"
import { cn } from "@/lib/utils"
import { formatLoad } from "@/lib/format"
import { rirColor, rpeColor } from "@/lib/intensity"
import { useLanguage, useT } from "@/lib/i18n"

interface ProgressionPoint {
  date?: string
  completed_at?: string
  weight?: number
  weightUnit?: string
  weight_unit?: string
  reps?: number
  setNumber?: number
  set_number?: number
  rpe?: number | null
  rir?: number | null
  /** Null for plate-stack loads: Epley only applies to kilograms. */
  oneRepMax?: number | null
  one_rep_max?: number | null
}

interface WeightLog {
  logged_at?: string
  date?: string
  weight: number | string
}

interface Trainee {
  id: number
  name: string
}

/**
 * One plotted 1RM point plus the set that produced it, so the tooltip can show
 * "120kg × 10" instead of a bare number. Every row the API returns is a single
 * logged set, so nothing has to be guessed here.
 */
interface ChartPoint {
  /** X axis label: `d/M` in month mode, short month name in year mode. */
  label: string
  "1RM": number
  when: Date
  weight?: number
  unit?: string
  reps?: number
  setNumber?: number
  rpe?: number | null
  rir?: number | null
}

/** Long, locale aware date used by the tooltip and the pinned detail row. */
function formatPointDate(when: Date, dateLocale: string): string {
  return when.toLocaleDateString(dateLocale, {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  })
}

/** A logged set flattened with its parsed date and its Epley estimate. */
interface ProgressedSet {
  point: ProgressionPoint
  when: Date
  orm: number | null | undefined
}

function toChartPoint(entry: ProgressedSet, label: string): ChartPoint {
  return {
    label,
    "1RM": entry.orm ?? 0,
    when: entry.when,
    weight: entry.point.weight,
    unit: entry.point.weightUnit ?? entry.point.weight_unit,
    reps: entry.point.reps,
    setNumber: entry.point.setNumber ?? entry.point.set_number,
    rpe: entry.point.rpe,
    rir: entry.point.rir,
  }
}

// Epley formula tooltip
function InfoModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useT()
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="w-full max-w-md rounded-2xl border border-[#00ffff]/30 bg-[#161b22] p-6">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-lg font-bold text-white">{t.progressionView.infoTitle}</h3>
          <button onClick={onClose} aria-label={t.common.close} className="text-[#888888] hover:text-white"><X className="h-5 w-5" /></button>
        </div>
        <p className="mb-3 text-sm text-[#aaaaaa] leading-relaxed">
          {t.progressionView.infoIntroPre}
          <span className="font-bold text-[#00ffff]">{t.progressionView.infoIntroStrong}</span>
          {t.progressionView.infoIntroPost}
        </p>
        <p className="mb-2 text-sm text-[#888888] leading-relaxed">
          <span className="font-bold text-[#00ffff]">{t.progressionView.infoStep1Strong}</span>
          {t.progressionView.infoStep1Text}
        </p>
        <p className="mb-2 text-sm text-[#888888] leading-relaxed">
          <span className="font-bold text-[#00ffff]">{t.progressionView.infoStep2Strong}</span>
          {t.progressionView.infoStep2Text}
        </p>
        <div className="my-3 rounded-xl border border-white/[0.08] bg-[#0a0a0f] px-4 py-3 text-center font-mono text-sm text-white">
          1RM = weight × (1 + reps / 30)
        </div>
        <p className="text-sm text-[#888888] leading-relaxed">
          <span className="font-bold text-[#00ffff]">{t.progressionView.infoStep3Strong}</span>
          {t.progressionView.infoStep3Text}
        </p>
      </div>
    </div>
  )
}

// Full history for the selected exercise. The progression endpoint already
// returns every logged set; the "Recent logs" card only paints the last five,
// so this modal is where the trainee can review the exercise's whole log.
function AllLogsModal({
  open,
  onClose,
  exercise,
  logs,
  dateLocale,
}: {
  open: boolean
  onClose: () => void
  exercise: string | null
  /** Newest first. */
  logs: ProgressionPoint[]
  dateLocale: string
}) {
  const { t } = useT()
  if (!open) return null

  const subtitle = t.progressionView.allLogsSubtitle
    .replace("{exercise}", exercise ?? "")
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
        onClick={e => e.stopPropagation()}
        className="flex max-h-[85vh] w-full max-w-lg flex-col rounded-2xl border border-[#00ffff]/30 bg-[#161b22]"
      >
        <div className="flex items-start justify-between gap-4 border-b border-white/[0.08] px-5 py-4">
          <div className="min-w-0">
            <h3 className="text-lg font-bold text-white">{t.progressionView.allLogsTitle}</h3>
            <p className="mt-0.5 truncate text-xs text-[#888888]">{subtitle}</p>
          </div>
          <button onClick={onClose} aria-label={t.common.close} className="shrink-0 text-[#888888] hover:text-white">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="divide-y divide-white/[0.05] overflow-y-auto">
          {logs.length === 0 ? (
            <p className="px-5 py-8 text-center text-sm text-[#555555]">{t.progressionView.noLogs}</p>
          ) : (
            logs.map((log, i) => {
              const date = new Date(log.date || log.completed_at || "")
              const orm = log.oneRepMax ?? log.one_rep_max
              const setNumber = log.setNumber ?? log.set_number
              const unit = log.weightUnit ?? log.weight_unit
              // Chips instead of one joined string, so the effort numbers wear the
              // same scale as the session table (`lib/intensity`).
              const metaChips = [
                setNumber != null
                  ? <span key="set">{t.progressionView.setLabel.replace("{number}", String(setNumber))}</span>
                  : null,
                log.rpe != null
                  ? <span key="rpe" className="font-bold" style={{ color: rpeColor(log.rpe) }}>RPE {log.rpe}</span>
                  : null,
                log.rir != null
                  ? <span key="rir" className="font-bold" style={{ color: rirColor(log.rir) }}>RIR {log.rir}</span>
                  : null,
              ].filter(Boolean)
              return (
                <div key={i} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
                  <div className="min-w-0">
                    <p className="text-sm text-[#cccccc]">{date.toLocaleString(dateLocale)}</p>
                    {metaChips.length > 0 && (
                      <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-[#555555]">
                        {metaChips.map((chip, index) => (
                          <span key={index} className="flex items-center gap-1.5">
                            {index > 0 && <span className="text-[#333333]">·</span>}
                            {chip}
                          </span>
                        ))}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-sm font-medium text-white">
                      {formatLoad(log.weight, unit, t.workouts.loadPlates)} × {log.reps}
                    </span>
                    {orm != null && (
                      <span className="text-sm font-bold text-[#00ffff]">
                        1RM: {formatLoad(orm, unit, t.workouts.loadPlates)}
                      </span>
                    )}
                  </div>
                </div>
              )
            })
          )}
        </div>
      </div>
    </div>
  )
}

/**
 * Recharts passes its own props into the `content` element, so only the fields
 * actually used here are declared. Everything else (unit, locale) is ours.
 */
function ChartTooltip({
  active,
  payload,
  unit,
  dateLocale,
}: {
  active?: boolean
  payload?: Array<{ payload?: ChartPoint }>
  unit: string
  dateLocale: string
}) {
  const { t } = useT()
  const point = payload?.[0]?.payload
  if (!active || !point) return null

  const meta = [
    point.setNumber != null ? t.progressionView.setLabel.replace("{number}", String(point.setNumber)) : null,
    point.rpe != null ? `RPE ${point.rpe}` : null,
    point.rir != null ? `RIR ${point.rir}` : null,
  ].filter(Boolean).join(" · ")

  return (
    <div className="rounded-lg border border-[#00ffff]/20 bg-[#0a0a0f] px-3 py-2 text-xs shadow-lg">
      <p className="font-semibold text-white">{formatPointDate(point.when, dateLocale)}</p>
      <p className="mt-1 text-[#00ffff]">
        {t.progressionView.chartTooltip}:{" "}
        <span className="font-bold">{formatLoad(point["1RM"], unit)}</span>
      </p>
      <p className="mt-0.5 text-[#aaaaaa]">
        {formatLoad(point.weight, point.unit, t.workouts.loadPlates)} × {point.reps ?? "—"}
      </p>
      {meta && <p className="mt-0.5 text-[#555555]">{meta}</p>}
    </div>
  )
}

/** Same info as the tooltip, pinned under the chart after tapping a dot. */
function ChartPointDetail({
  point,
  unit,
  dateLocale,
  onClose,
}: {
  point: ChartPoint
  unit: string
  dateLocale: string
  onClose: () => void
}) {
  const { t } = useT()
  const meta = [
    point.setNumber != null ? t.progressionView.setLabel.replace("{number}", String(point.setNumber)) : null,
    point.rpe != null ? `RPE ${point.rpe}` : null,
    point.rir != null ? `RIR ${point.rir}` : null,
  ].filter(Boolean).join(" · ")

  return (
    <div className="mt-3 flex items-start justify-between gap-3 rounded-xl border border-[#00ffff]/20 bg-[#0a0a0f] px-3 py-2.5">
      <div className="min-w-0">
        <p className="text-xs font-semibold text-white">{formatPointDate(point.when, dateLocale)}</p>
        <p className="mt-0.5 text-xs text-[#aaaaaa]">
          {formatLoad(point.weight, point.unit, t.workouts.loadPlates)} × {point.reps ?? "—"}
          {meta ? ` · ${meta}` : ""}
        </p>
      </div>
      <div className="shrink-0 text-right">
        <p className="text-[10px] uppercase tracking-wider text-[#555555]">{t.progressionView.chartTooltip}</p>
        <p className="text-sm font-bold text-[#00ffff]">{formatLoad(point["1RM"], unit)}</p>
      </div>
      <button
        onClick={onClose}
        aria-label={t.common.close}
        className="shrink-0 text-[#555555] transition-colors hover:text-white"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  )
}

export function ProgressionView({ defaultSubject }: { defaultSubject?: Trainee | null }) {
  const user = getUserInfo()
  const { t } = useT()
  const { language } = useLanguage()
  const dateLocale = language === "es" ? "es-ES" : "en-US"

  // Subject selection (null = viewing own progression)
  const [trainees, setTrainees] = useState<Trainee[]>([])
  const [loadingTrainees, setLoadingTrainees] = useState(true)
  const [selectedSubject, setSelectedSubject] = useState<Trainee | null>(defaultSubject ?? null)
  const [showSubjectPicker, setShowSubjectPicker] = useState(false)
  const [subjectSearch, setSubjectSearch] = useState("")

  const targetUserId = selectedSubject?.id ?? user?.id

  const [activeTab, setActiveTab] = useState<"1RM" | "weight">("1RM")

  // 1RM tab
  const [loadingExercises, setLoadingExercises] = useState(false)
  const [exercises, setExercises] = useState<string[]>([])
  const [selectedExercise, setSelectedExercise] = useState<string | null>(null)
  const [progressionData, setProgressionData] = useState<ProgressionPoint[]>([])
  const [loadingProgression, setLoadingProgression] = useState(false)
  const [showExercisePicker, setShowExercisePicker] = useState(false)
  const [showInfo, setShowInfo] = useState(false)
  const [showAllLogs, setShowAllLogs] = useState(false)
  const [exerciseSearch, setExerciseSearch] = useState("")

  // 1RM chart period filter. Chart only: Recent Logs and the "view all" modal
  // keep showing the full history.
  const [rangeMode, setRangeMode] = useState<"month" | "year">("month")
  const [monthAnchor, setMonthAnchor] = useState<Date>(() => new Date())
  const [yearAnchor, setYearAnchor] = useState<number>(() => new Date().getFullYear())
  const [pinnedPoint, setPinnedPoint] = useState<ChartPoint | null>(null)

  // Body weight tab
  const [weightHistory, setWeightHistory] = useState<WeightLog[]>([])
  const [loadingWeight, setLoadingWeight] = useState(false)

  // Load trainees list for subject picker
  useEffect(() => {
    if (!user?.id) return
    apiFetch<{ trainees: Trainee[] }>(`/coaches/${user.id}/trainees`)
      .then(d => setTrainees(d.trainees ?? []))
      .catch(() => setTrainees([]))
      .finally(() => setLoadingTrainees(false))
  }, [user?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // When subject changes, reset all data and reload exercises
  useEffect(() => {
    if (!targetUserId) return
    setExercises([])
    setSelectedExercise(null)
    setProgressionData([])
    setWeightHistory([])
    setShowAllLogs(false)
    setLoadingExercises(true)
    apiFetch<{ exercises: string[] }>(`/workout-plans/users/${targetUserId}/exercises`)
      .then(d => {
        const list = d.exercises ?? []
        setExercises(list)
        if (list.length > 0) setSelectedExercise(list[0])
        else setLoadingExercises(false)
      })
      .catch(() => setLoadingExercises(false))
  }, [targetUserId]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!selectedExercise || !targetUserId) return
    setLoadingProgression(true)
    apiFetch<{ progression: ProgressionPoint[] }>(
      `/workout-plans/users/${targetUserId}/progression?exercise=${encodeURIComponent(selectedExercise)}`
    )
      .then(d => {
        const sorted = (d.progression ?? []).sort(
          (a, b) => new Date(a.date || a.completed_at || "").getTime() - new Date(b.date || b.completed_at || "").getTime()
        )
        setProgressionData(sorted)
        // Open on the most recent period that actually has a 1RM estimate, so a
        // long-idle exercise does not land on an empty month.
        const latest = [...sorted].reverse().find(p => (p.oneRepMax ?? p.one_rep_max) != null)
        const anchor = new Date(latest?.date || latest?.completed_at || "")
        if (!Number.isNaN(anchor.getTime())) {
          setMonthAnchor(new Date(anchor.getFullYear(), anchor.getMonth(), 1))
          setYearAnchor(anchor.getFullYear())
        }
        setPinnedPoint(null)
      })
      .catch(() => setProgressionData([]))
      .finally(() => { setLoadingProgression(false); setLoadingExercises(false) })
  }, [selectedExercise, targetUserId]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (activeTab !== "weight" || !targetUserId || weightHistory.length > 0) return
    setLoadingWeight(true)
    apiFetch<{ history?: WeightLog[]; data?: WeightLog[] }>(`/users/${targetUserId}/weight-history`)
      .then(d => setWeightHistory(d.history ?? d.data ?? []))
      .catch(() => setWeightHistory([]))
      .finally(() => setLoadingWeight(false))
  }, [activeTab, targetUserId]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── 1RM chart data ─────────────────────────────────────────────────────────
  // Flatten the API rows into plottable sets. Plate-stack sets come back with
  // `oneRepMax: null`; plotting them as 0 would fake a strength drop, so they
  // are left out of the 1RM series entirely (they still show in the logs below).
  const oneRmPoints = useMemo<ProgressedSet[]>(
    () =>
      progressionData
        .map(p => ({
          point: p,
          when: new Date(p.date || p.completed_at || ""),
          orm: p.oneRepMax ?? p.one_rep_max,
        }))
        .filter(entry => entry.orm != null && !Number.isNaN(entry.when.getTime()))
        .sort((a, b) => a.when.getTime() - b.when.getTime()),
    [progressionData]
  )

  const chartPoints: ChartPoint[] = useMemo(() => {
    if (rangeMode === "month") {
      const inMonth = oneRmPoints.filter(
        entry =>
          entry.when.getFullYear() === monthAnchor.getFullYear() &&
          entry.when.getMonth() === monthAnchor.getMonth()
      )
      // One point per session date, keeping the set with the highest estimate:
      // that is what the "i" explainer describes and what the tooltip shows.
      const bestByDay = new Map<string, ProgressedSet>()
      for (const entry of inMonth) {
        const key = `${entry.when.getFullYear()}-${entry.when.getMonth()}-${entry.when.getDate()}`
        const previous = bestByDay.get(key)
        if (!previous || (entry.orm ?? 0) >= (previous.orm ?? 0)) bestByDay.set(key, entry)
      }
      return [...bestByDay.values()].map(entry =>
        toChartPoint(entry, `${entry.when.getDate()}/${entry.when.getMonth() + 1}`)
      )
    }

    // Year view: the peak estimate of each month. Months without data are
    // skipped instead of plotted as zero.
    const inYear = oneRmPoints.filter(entry => entry.when.getFullYear() === yearAnchor)
    const bestByMonth = new Map<number, ProgressedSet>()
    for (const entry of inYear) {
      const month = entry.when.getMonth()
      const previous = bestByMonth.get(month)
      if (!previous || (entry.orm ?? 0) >= (previous.orm ?? 0)) bestByMonth.set(month, entry)
    }
    return [...bestByMonth.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([month, entry]) =>
        toChartPoint(entry, new Date(yearAnchor, month, 1).toLocaleDateString(dateLocale, { month: "short" }))
      )
  }, [oneRmPoints, rangeMode, monthAnchor, yearAnchor, dateLocale])

  // Axis unit follows the plotted sets instead of assuming kilograms. One
  // exercise almost always uses a single unit; if it ever mixes, the most
  // frequent one wins.
  const chartUnit = useMemo(() => {
    const counts = new Map<string, number>()
    for (const point of chartPoints) {
      const unit = point.unit ?? "kg"
      counts.set(unit, (counts.get(unit) ?? 0) + 1)
    }
    let best = chartPoints[chartPoints.length - 1]?.unit ?? "kg"
    let bestCount = 0
    for (const [unit, count] of counts) {
      if (count >= bestCount) {
        best = unit
        bestCount = count
      }
    }
    return best
  }, [chartPoints])

  // Raw sets in the period. In month mode the chart draws one point per session
  // date, so this is deliberately not `chartPoints.length`.
  const periodSetCount = oneRmPoints.filter(entry =>
    rangeMode === "month"
      ? entry.when.getFullYear() === monthAnchor.getFullYear() && entry.when.getMonth() === monthAnchor.getMonth()
      : entry.when.getFullYear() === yearAnchor
  ).length

  const periodLabel =
    rangeMode === "month"
      ? monthAnchor.toLocaleDateString(dateLocale, { month: "long", year: "numeric" })
      : String(yearAnchor)

  const now = new Date()
  const atCurrentPeriod =
    rangeMode === "month"
      ? monthAnchor.getFullYear() > now.getFullYear() ||
        (monthAnchor.getFullYear() === now.getFullYear() && monthAnchor.getMonth() >= now.getMonth())
      : yearAnchor >= now.getFullYear()

  const shiftPeriod = (direction: -1 | 1) => {
    setPinnedPoint(null)
    if (rangeMode === "month") setMonthAnchor(d => new Date(d.getFullYear(), d.getMonth() + direction, 1))
    else setYearAnchor(y => y + direction)
  }

  const switchRangeMode = (mode: "month" | "year") => {
    setPinnedPoint(null)
    setRangeMode(mode)
    // Keep the user on the same point in time when the granularity changes.
    if (mode === "year") setYearAnchor(monthAnchor.getFullYear())
    else setMonthAnchor(new Date(yearAnchor, monthAnchor.getMonth(), 1))
  }

  // Dots are clickable so touch users can pin the set details (no hover).
  // Recharts passes `key`/`cx`/`cy`/`payload` to a custom dot renderer; the key
  // has to be forwarded because the dots are rendered as an array.
  const renderDot = (dotProps: { key?: string; cx?: number; cy?: number; payload?: ChartPoint }) => (
    <circle
      key={dotProps.key}
      cx={dotProps.cx}
      cy={dotProps.cy}
      r={4}
      fill="#00ffff"
      className="cursor-pointer"
      onClick={() => setPinnedPoint(dotProps.payload ?? null)}
    />
  )

  const weightChartPoints = weightHistory.slice(-10).map(w => ({
    date: (() => {
      const d = new Date(w.logged_at || w.date || "")
      return `${d.getDate()}/${d.getMonth() + 1}`
    })(),
    kg: parseFloat(String(w.weight)),
  }))

  const filteredExercises = exercises.filter(e =>
    e.toLowerCase().includes(exerciseSearch.toLowerCase())
  )

  const filteredSubjects = trainees.filter(trainee =>
    trainee.name.toLowerCase().includes(subjectSearch.toLowerCase())
  )

  const subjectLabel = selectedSubject ? selectedSubject.name : t.progressionView.myProgression

  return (
    <div className="space-y-6">
      {/* Subject picker */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#161b22] p-4">
        <p className="mb-2 text-xs font-bold uppercase tracking-widest text-[#555555]">{t.progressionView.viewing}</p>
        <button
          onClick={() => setShowSubjectPicker(true)}
          className="flex w-full items-center justify-between rounded-xl border border-white/[0.08] bg-[#0a0a0f] px-4 py-3 text-left transition-colors hover:border-[#00ffff]/40"
        >
          <span className="flex items-center gap-2.5">
            {selectedSubject ? (
              <Users className="h-4 w-4 text-[#00ffff]" />
            ) : (
              <User className="h-4 w-4 text-[#00ffff]" />
            )}
            <span className="text-sm font-semibold text-white">{subjectLabel}</span>
          </span>
          <ChevronDown className="h-4 w-4 text-[#555555]" />
        </button>
      </div>

      {/* Tab switcher */}
      <div className="flex gap-1 rounded-xl bg-white/[0.04] p-1">
        {(["1RM", "weight"] as const).map(tab => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            className={cn(
              "flex-1 rounded-lg py-2.5 text-sm font-semibold transition-all",
              activeTab === tab
                ? "bg-[#00ffff]/15 text-[#00ffff]"
                : "text-[#888888] hover:text-white"
            )}
          >
            {tab === "1RM" ? t.progressionView.tab1RM : t.progressionView.tabWeight}
          </button>
        ))}
      </div>

      {/* ── 1RM Tab ── */}
      {activeTab === "1RM" && (
        <div className="space-y-4">
          {/* Exercise selector */}
          <div>
            <p className="mb-2 text-sm text-[#888888]">{t.progressionView.selectExercise}</p>
            <button
              onClick={() => setShowExercisePicker(true)}
              className="flex w-full items-center justify-between rounded-xl border border-white/[0.08] bg-[#161b22] px-4 py-3 text-left text-sm font-semibold text-white transition-colors hover:border-[#00ffff]/40"
            >
              <span className="flex items-center gap-2">
                <Dumbbell className="h-4 w-4 text-[#555555]" />
                {loadingExercises ? t.progressionView.loadingExercises : (selectedExercise ?? t.progressionView.noExercises)}
              </span>
              <ChevronDown className="h-4 w-4 text-[#555555]" />
            </button>
          </div>

          {/* Chart */}
          {loadingProgression ? (
            <div className="flex items-center justify-center py-20">
              <Loader2 className="h-6 w-6 animate-spin text-[#00ffff]" />
            </div>
          ) : oneRmPoints.length > 0 ? (
            <div className="rounded-2xl border border-white/[0.08] bg-[#161b22] p-5">
              <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-center gap-2">
                  <p className="font-semibold text-white">
                    {t.progressionView.historyTitle.replace("{exercise}", selectedExercise ?? "")}
                  </p>
                  <button
                    onClick={() => setShowInfo(true)}
                    aria-label={t.progressionView.infoTitle}
                    className="flex h-5 w-5 items-center justify-center rounded-full border border-[#00ffff]/40 text-[10px] font-bold italic text-[#00ffff]"
                  >
                    i
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <div className="flex gap-0.5 rounded-lg bg-white/[0.04] p-0.5">
                    {(["month", "year"] as const).map(mode => (
                      <button
                        key={mode}
                        onClick={() => switchRangeMode(mode)}
                        aria-pressed={rangeMode === mode}
                        className={cn(
                          "rounded-md px-2.5 py-1 text-xs font-semibold transition-all",
                          rangeMode === mode ? "bg-[#00ffff]/15 text-[#00ffff]" : "text-[#888888] hover:text-white"
                        )}
                      >
                        {mode === "month" ? t.progressionView.rangeMonth : t.progressionView.rangeYear}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-0.5">
                    <button
                      onClick={() => shiftPeriod(-1)}
                      aria-label={t.progressionView.prevPeriod}
                      className="rounded-md p-1 text-[#555555] transition-colors hover:text-white"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                    <button
                      onClick={() => shiftPeriod(1)}
                      disabled={atCurrentPeriod}
                      aria-label={t.progressionView.nextPeriod}
                      className="rounded-md p-1 text-[#555555] transition-colors hover:text-white disabled:opacity-30"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>
              <p className="mb-3 text-[11px] font-bold uppercase tracking-wider text-[#555555]">
                {periodLabel}
                {periodSetCount > 0 && (
                  <span className="ml-2 font-medium normal-case tracking-normal text-[#444444]">
                    {t.workouts.loggedSets.replace("{count}", String(periodSetCount))}
                  </span>
                )}
              </p>
              {chartPoints.length === 0 ? (
                <p className="py-12 text-center text-sm italic text-[#555555]">{t.progressionView.noDataInPeriod}</p>
              ) : (
                <>
                  <ResponsiveContainer width="100%" height={220}>
                    <LineChart data={chartPoints}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.04)" />
                      <XAxis dataKey="label" tick={{ fill: "#555", fontSize: 11 }} axisLine={false} tickLine={false} />
                      <YAxis
                        tick={{ fill: "#555", fontSize: 11 }}
                        axisLine={false}
                        tickLine={false}
                        unit={chartUnit}
                        width={45}
                      />
                      <Tooltip content={<ChartTooltip unit={chartUnit} dateLocale={dateLocale} />} />
                      <Line
                        type="monotone"
                        dataKey="1RM"
                        stroke="#00ffff"
                        strokeWidth={2}
                        dot={renderDot}
                        activeDot={{ r: 5 }}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                  {pinnedPoint && (
                    <ChartPointDetail
                      point={pinnedPoint}
                      unit={chartUnit}
                      dateLocale={dateLocale}
                      onClose={() => setPinnedPoint(null)}
                    />
                  )}
                </>
              )}
            </div>
          ) : (
            !loadingExercises && (
              <div className="rounded-2xl border border-white/[0.08] bg-[#161b22] py-16 text-center">
                <Dumbbell className="mx-auto mb-3 h-8 w-8 text-[#333]" />
                <p className="text-sm italic text-[#555555]">{t.progressionView.noProgression}</p>
              </div>
            )
          )}

          {/* Recent logs */}
          {progressionData.length > 0 && (
            <div className="rounded-2xl border border-white/[0.08] bg-[#161b22] p-5">
              <div className="mb-4 flex items-center justify-between gap-3">
                <p className="text-xs font-bold uppercase tracking-wider text-[#555555]">{t.progressionView.recentLogs}</p>
                <button
                  onClick={() => setShowAllLogs(true)}
                  className="flex shrink-0 items-center gap-1.5 text-xs font-semibold text-[#00ffff] transition-colors hover:text-[#66ffff]"
                >
                  <List className="h-3.5 w-3.5" />
                  {t.progressionView.viewAllLogs.replace("{count}", String(progressionData.length))}
                </button>
              </div>
              <div className="space-y-2">
                {progressionData.slice().reverse().slice(0, 5).map((log, i) => {
                  const date = new Date(log.date || log.completed_at || "")
                  const orm = log.oneRepMax ?? log.one_rep_max
                  const unit = log.weightUnit ?? log.weight_unit
                  return (
                    <div key={i} className="flex items-center justify-between rounded-lg px-3 py-2.5" style={{ backgroundColor: "rgba(255,255,255,0.03)" }}>
                      <span className="text-sm text-[#888888]">{date.toLocaleDateString(dateLocale)}</span>
                      <div className="flex items-center gap-4">
                        <span className="text-sm font-medium text-white">{formatLoad(log.weight, unit, t.workouts.loadPlates)} × {log.reps}</span>
                        {orm != null && (
                          <span className="text-sm font-bold text-[#00ffff]">1RM: {formatLoad(orm, unit, t.workouts.loadPlates)}</span>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── Body Weight Tab ── */}
      {activeTab === "weight" && (
        <div className="space-y-4">
          {loadingWeight ? (
            <div className="flex items-center justify-center py-20">
              <Loader2 className="h-6 w-6 animate-spin text-[#00ffff]" />
            </div>
          ) : weightChartPoints.length > 0 ? (
            <>
              <div className="rounded-2xl border border-white/[0.08] bg-[#161b22] p-5">
                <p className="mb-4 font-semibold text-white">{t.progressionView.bodyWeightHistory}</p>
                <ResponsiveContainer width="100%" height={220}>
                  <LineChart data={weightChartPoints}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.04)" />
                    <XAxis dataKey="date" tick={{ fill: "#555", fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fill: "#555", fontSize: 11 }} axisLine={false} tickLine={false} unit="kg" width={45} />
                    <Tooltip
                      contentStyle={{ backgroundColor: "#0a0a0f", border: "1px solid rgba(0,255,255,0.2)", borderRadius: 8, color: "#fff" }}
                      formatter={(v: number) => [`${v}kg`, t.progressionView.weightTooltip]}
                    />
                    <Line type="monotone" dataKey="kg" stroke="#00ffff" strokeWidth={2} dot={{ r: 4, fill: "#00ffff", strokeWidth: 0 }} activeDot={{ r: 5 }} />
                  </LineChart>
                </ResponsiveContainer>
              </div>

              <div className="rounded-2xl border border-white/[0.08] bg-[#161b22] p-5">
                <p className="mb-4 text-xs font-bold uppercase tracking-wider text-[#555555]">{t.progressionView.recentLogs}</p>
                <div className="space-y-2">
                  {weightHistory.slice().reverse().slice(0, 10).map((w, i) => {
                    const date = new Date(w.logged_at || w.date || "")
                    return (
                      <div key={i} className="flex items-center justify-between rounded-lg px-3 py-2.5" style={{ backgroundColor: "rgba(255,255,255,0.03)" }}>
                        <span className="text-sm text-[#888888]">{date.toLocaleDateString(dateLocale)}</span>
                        <span className="text-sm font-bold text-white">{w.weight} kg</span>
                      </div>
                    )
                  })}
                </div>
              </div>
            </>
          ) : (
            <div className="rounded-2xl border border-white/[0.08] bg-[#161b22] py-16 text-center">
              <Weight className="mx-auto mb-3 h-8 w-8 text-[#333]" />
              <p className="text-sm italic text-[#555555]">{t.progressionView.noBodyWeight}</p>
            </div>
          )}
        </div>
      )}

      {/* Subject picker modal */}
      {showSubjectPicker && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 sm:items-center">
          <div className="w-full max-w-md rounded-2xl border border-[#00ffff]/30 bg-[#161b22]">
            <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-4">
              <h3 className="text-lg font-bold text-white">{t.progressionView.viewProgression}</h3>
              <button onClick={() => { setShowSubjectPicker(false); setSubjectSearch("") }} className="text-[#ff4444] hover:text-[#ff6666]">
                {t.common.close}
              </button>
            </div>
            <div className="p-3">
              <input
                type="text"
                value={subjectSearch}
                onChange={e => setSubjectSearch(e.target.value)}
                placeholder={t.progressionView.searchTrainees}
                className="w-full rounded-lg border border-white/[0.08] bg-[#0a0a0f] px-3 py-2 text-sm text-white placeholder:text-[#555] focus:border-[#00ffff]/40 focus:outline-none"
              />
            </div>
            <div className="max-h-72 overflow-y-auto divide-y divide-white/[0.05]">
              {/* Myself option */}
              <button
                onClick={() => { setSelectedSubject(null); setShowSubjectPicker(false); setSubjectSearch("") }}
                className="flex w-full items-center justify-between px-5 py-3.5 text-left transition-colors hover:bg-white/[0.04]"
              >
                <span className={cn("flex items-center gap-2.5 text-sm", selectedSubject === null ? "font-bold text-[#00ffff]" : "text-[#cccccc]")}>
                  <User className="h-4 w-4" />
                  {t.progressionView.myProgression}
                </span>
                {selectedSubject === null && <span className="text-[#00ffff]">✓</span>}
              </button>

              {loadingTrainees ? (
                <div className="flex items-center justify-center py-8">
                  <Loader2 className="h-5 w-5 animate-spin text-[#555555]" />
                </div>
              ) : filteredSubjects.length === 0 && subjectSearch ? (
                <p className="px-5 py-6 text-center text-sm text-[#555555]">{t.progressionView.noTrainees}</p>
              ) : (
                filteredSubjects.map(trainee => (
                  <button
                    key={trainee.id}
                    onClick={() => { setSelectedSubject(trainee); setShowSubjectPicker(false); setSubjectSearch("") }}
                    className="flex w-full items-center justify-between px-5 py-3.5 text-left transition-colors hover:bg-white/[0.04]"
                  >
                    <span className={cn("flex items-center gap-2.5 text-sm", selectedSubject?.id === trainee.id ? "font-bold text-[#00ffff]" : "text-[#cccccc]")}>
                      <Users className="h-4 w-4" />
                      {trainee.name}
                    </span>
                    {selectedSubject?.id === trainee.id && <span className="text-[#00ffff]">✓</span>}
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Exercise picker modal */}
      {showExercisePicker && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 sm:items-center">
          <div className="w-full max-w-md rounded-2xl border border-[#00ffff]/30 bg-[#161b22]">
            <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-4">
              <h3 className="text-lg font-bold text-white">{t.progressionView.chooseExercise}</h3>
              <button onClick={() => setShowExercisePicker(false)} className="text-[#ff4444] hover:text-[#ff6666]">
                {t.common.close}
              </button>
            </div>
            <div className="p-3">
              <input
                type="text"
                value={exerciseSearch}
                onChange={e => setExerciseSearch(e.target.value)}
                placeholder={t.progressionView.searchExercises}
                className="w-full rounded-lg border border-white/[0.08] bg-[#0a0a0f] px-3 py-2 text-sm text-white placeholder:text-[#555] focus:border-[#00ffff]/40 focus:outline-none"
              />
            </div>
            <div className="max-h-72 overflow-y-auto divide-y divide-white/[0.05]">
              {filteredExercises.map(ex => (
                <button
                  key={ex}
                  onClick={() => { setSelectedExercise(ex); setShowExercisePicker(false); setExerciseSearch("") }}
                  className="flex w-full items-center justify-between px-5 py-3.5 text-left transition-colors hover:bg-white/[0.04]"
                >
                  <span className={cn("text-sm", selectedExercise === ex ? "font-bold text-[#00ffff]" : "text-[#cccccc]")}>{ex}</span>
                  {selectedExercise === ex && <span className="text-[#00ffff]">✓</span>}
                </button>
              ))}
              {filteredExercises.length === 0 && (
                <p className="px-5 py-6 text-center text-sm text-[#555555]">{t.progressionView.noExercisesFound}</p>
              )}
            </div>
          </div>
        </div>
      )}

      <InfoModal open={showInfo} onClose={() => setShowInfo(false)} />

      <AllLogsModal
        open={showAllLogs}
        onClose={() => setShowAllLogs(false)}
        exercise={selectedExercise}
        logs={progressionData.slice().reverse()}
        dateLocale={dateLocale}
      />
    </div>
  )
}
