"use client"

/**
 * Summary screen (the tab formerly called Insights).
 *
 * Answers two questions for the selected period, and compares each against the
 * period immediately before it:
 *
 *   1. Your performance — the coach's own reps, volume, sessions, sets and
 *      per-exercise progression, collapsed into a row (`CoachSummaryRow`) that
 *      opens just like a client row. Its window is read from the same
 *      progression-summary endpoint the client rows use.
 *   2. Client performance — total / active clients, routines completed vs
 *      scheduled per client, with expandable rows that lazily load that client's
 *      per-exercise progression.
 *
 * Nothing financial is shown here: money lives on the Revenue screen and on the
 * Overview card, which owns the eye toggle (`lib/revenue-privacy.ts`). This
 * screen therefore never calls `/history` nor `/coaches/:id/monthly-revenue`.
 *
 * The period picker behaves like the one in Progression: week / month / year /
 * free range, shifted with the arrows. Every period request travels as one
 * window covering both the selected period and the one it is compared with
 * (`comparisonDayParams`), so each user costs a single round-trip.
 */

import { useEffect, useMemo, useState } from "react"
import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react"
import { apiFetch, getUserInfo } from "@/lib/api"
import { cn } from "@/lib/utils"
import { useLanguage, useT } from "@/lib/i18n"
import { useProgressionSummary } from "@/lib/use-progression-summary"
import {
  comparisonDayParams,
  containsDate,
  formatPeriodLabel,
  isCurrentPeriod,
  lastDaysPeriod,
  monthPeriod,
  normalizeSummarySets,
  parseSetDate,
  periodReferenceDate,
  pickMassUnit,
  previousPeriod,
  shiftPeriod,
  startOfLocalDay,
  summarizeSets,
  weekPeriod,
  yearPeriod,
  type ChartPeriod,
} from "@/lib/progression-analytics"
import { PeriodLabelTrigger } from "./progression-period-picker"
import { ClientSummaryRow } from "./client-summary-row"
import { CoachSummaryRow } from "./coach-summary-row"
import { StatCard } from "./summary-stat-card"

type SummaryMode = "week" | "month" | "year" | "range"

const MODES: SummaryMode[] = ["week", "month", "year", "range"]

interface Trainee {
  id: number
  name: string
}

/** Shape of `GET /trainees/:id/workout-plans` rows that this screen reads. */
interface ApiPlan {
  id: string | number
  status?: string | null
  scheduledDate?: string | null
  completedAt?: string | null
}

/** The local day a routine belongs to: its schedule, or when it was completed. */
function planDay(plan: ApiPlan): Date | null {
  const raw = plan.scheduledDate || plan.completedAt
  return raw ? parseSetDate(raw) : null
}

function SectionTitle({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <h3 className="text-xs font-semibold uppercase tracking-wider text-[#555555]">{title}</h3>
      {hint && <span className="text-[11px] text-[#555555]">{hint}</span>}
    </div>
  )
}

function PeriodToolbar({
  mode,
  period,
  today,
  dateLocale,
  minYear,
  onPickMode,
  onShift,
  onChange,
}: {
  mode: SummaryMode
  period: ChartPeriod
  today: Date
  dateLocale: string
  minYear: number
  onPickMode: (mode: SummaryMode) => void
  onShift: (direction: -1 | 1) => void
  onChange: (period: ChartPeriod) => void
}) {
  const { t } = useT()
  const atNow = isCurrentPeriod(period, today)

  const arrowClass =
    "rounded-full border border-white/[0.08] bg-[#161b22] p-1.5 text-[#888888] transition-colors hover:border-[#00ffff]/40 hover:text-[#00ffff] disabled:opacity-30 disabled:hover:border-white/[0.08] disabled:hover:text-[#888888]"

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="inline-flex rounded-full border border-white/[0.08] bg-[#161b22] p-0.5">
        {MODES.map((item) => (
          <button
            key={item}
            type="button"
            onClick={() => onPickMode(item)}
            aria-pressed={mode === item}
            className={cn(
              "rounded-full px-3 py-1 text-[11px] font-semibold transition-colors",
              mode === item ? "bg-[#00ffff]/15 text-[#00ffff]" : "text-[#888888] hover:text-white",
            )}
          >
            {t.summary.periods[item]}
          </button>
        ))}
      </div>

      <button
        type="button"
        onClick={() => onShift(-1)}
        aria-label={t.summary.prevPeriod}
        title={t.summary.prevPeriod}
        className={arrowClass}
      >
        <ChevronLeft className="h-4 w-4" />
      </button>

      <PeriodLabelTrigger
        period={period}
        today={today}
        dateLocale={dateLocale}
        minYear={minYear}
        onChange={onChange}
      />

      <button
        type="button"
        onClick={() => onShift(1)}
        disabled={atNow}
        aria-label={t.summary.nextPeriod}
        title={t.summary.nextPeriod}
        className={arrowClass}
      >
        <ChevronRight className="h-4 w-4" />
      </button>
    </div>
  )
}

export function SummaryView() {
  const { t } = useT()
  const { language } = useLanguage()
  const dateLocale = language === "es" ? "es-ES" : "en-US"

  const [today] = useState(() => startOfLocalDay(new Date()))
  const minYear = today.getFullYear() - 5

  const [mode, setMode] = useState<SummaryMode>("week")
  const [period, setPeriod] = useState<ChartPeriod>(() => weekPeriod(today))

  // The viewer is read inside an effect: localStorage does not exist while the
  // page is prerendered, and reading it during render would make the server and
  // the first client render disagree.
  const [userId, setUserId] = useState<number | null>(null)
  const [coachName, setCoachName] = useState("")
  useEffect(() => {
    const user = getUserInfo()
    setUserId(user?.id != null ? Number(user.id) : null)
    setCoachName(user?.name ?? "")
  }, [])

  // ── Roster ────────────────────────────────────────────────────────────────
  const [trainees, setTrainees] = useState<Trainee[] | null>(null)
  useEffect(() => {
    if (userId == null) {
      setTrainees([])
      return
    }
    let cancelled = false
    apiFetch<{ trainees?: Trainee[] }>(`/coaches/${userId}/trainees`)
      .then((data) => {
        if (!cancelled) setTrainees(Array.isArray(data?.trainees) ? data.trainees : [])
      })
      .catch(() => {
        if (!cancelled) setTrainees([])
      })
    return () => {
      cancelled = true
    }
  }, [userId])

  // ── Routine counters (independent of the selected period) ────────────────
  const [plans, setPlans] = useState<Record<number, ApiPlan[]>>({})
  const [plansLoading, setPlansLoading] = useState(true)
  useEffect(() => {
    if (trainees === null) return
    if (trainees.length === 0) {
      setPlans({})
      setPlansLoading(false)
      return
    }
    let cancelled = false
    setPlansLoading(true)
    Promise.allSettled(
      trainees.map((trainee) =>
        apiFetch<{ workoutPlans?: ApiPlan[] }>(`/trainees/${trainee.id}/workout-plans`).then(
          (data) => [trainee.id, Array.isArray(data?.workoutPlans) ? data.workoutPlans : []] as const,
        ),
      ),
    ).then((results) => {
      if (cancelled) return
      const map: Record<number, ApiPlan[]> = {}
      for (const result of results) {
        if (result.status === "fulfilled") map[result.value[0]] = result.value[1]
      }
      setPlans(map)
      setPlansLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [trainees])

  // ── Derived values ────────────────────────────────────────────────────────
  const previous = useMemo(() => previousPeriod(period), [period])
  const label = useMemo(() => formatPeriodLabel(period, dateLocale), [period, dateLocale])
  const previousLabel = useMemo(
    () => formatPeriodLabel(previous, dateLocale),
    [previous, dateLocale],
  )
  const comparedWith = t.summary.comparedWith.replace("{period}", previousLabel)

  // One window covering both periods: the current one and the one it is
  // compared against travel together, so the coach pays a single request.
  const { from, to } = useMemo(() => comparisonDayParams(period), [period])
  const coachWindow = useProgressionSummary(userId, from, to, userId != null)

  const coachStats = useMemo(() => {
    if (!coachWindow.rows) return null
    const sets = normalizeSummarySets(coachWindow.rows)
    const massUnit = pickMassUnit(sets)
    const current = sets.filter((set) => containsDate(period, set.when))
    return { summary: summarizeSets(current, massUnit), massUnit }
  }, [coachWindow.rows, period])

  const clientStats = useMemo(() => {
    if (trainees === null) return null
    let completedTotal = 0
    let scheduledTotal = 0
    let active = 0
    const rows = trainees.map((trainee) => {
      let completed = 0
      let scheduled = 0
      for (const plan of plans[trainee.id] ?? []) {
        const day = planDay(plan)
        if (!day || !containsDate(period, day)) continue
        scheduled += 1
        if ((plan.status ?? "").toLowerCase() === "completed") completed += 1
      }
      completedTotal += completed
      scheduledTotal += scheduled
      if (completed > 0) active += 1
      return { trainee, completed, total: scheduled }
    })
    rows.sort(
      (a, b) =>
        b.completed - a.completed ||
        b.total - a.total ||
        a.trainee.name.localeCompare(b.trainee.name),
    )
    return { completed: completedTotal, total: scheduledTotal, active, rows }
  }, [trainees, plans, period])

  // ── Period handlers ───────────────────────────────────────────────────────
  const pickMode = (next: SummaryMode) => {
    if (next === mode) return
    const reference = periodReferenceDate(period, today)
    setMode(next)
    if (next === "week") setPeriod(weekPeriod(reference))
    else if (next === "month") setPeriod(monthPeriod(reference))
    else if (next === "year") setPeriod(yearPeriod(reference.getFullYear()))
    else setPeriod(lastDaysPeriod(today, 30))
  }

  const shift = (direction: -1 | 1) => setPeriod((value) => shiftPeriod(value, direction))

  const adoptPeriod = (next: ChartPeriod) => {
    setPeriod(next)
    setMode(next.kind)
  }

  const coachLoading = userId === null || coachWindow.loading
  const statsLoading = clientStats === null || plansLoading

  return (
    <div className="space-y-8">
      <PeriodToolbar
        mode={mode}
        period={period}
        today={today}
        dateLocale={dateLocale}
        minYear={minYear}
        onPickMode={pickMode}
        onShift={shift}
        onChange={adoptPeriod}
      />

      {/* 1. Coach's own performance (dropdown, same row as a client) ─────── */}
      <section>
        <SectionTitle
          title={t.summary.sections.coach}
          hint={t.summary.periodTotals.replace("{period}", label)}
        />
        <CoachSummaryRow
          name={coachName}
          summary={coachStats ? coachStats.summary : null}
          massUnit={coachStats?.massUnit ?? ""}
          rows={coachWindow.rows}
          period={period}
          dateLocale={dateLocale}
          loading={coachLoading}
          error={coachWindow.error}
          onRetry={coachWindow.retry}
          targetUserId={userId ?? undefined}
        />
      </section>

      {/* 2. Client performance ───────────────────────────────────────────── */}
      <section>
        <SectionTitle
          title={t.summary.sections.clients}
          hint={t.summary.periodTotals.replace("{period}", label)}
        />
        <div className="mb-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <StatCard
            label={t.summary.clients.total}
            value={trainees === null ? "—" : String(trainees.length)}
            accent="#00ffff"
            loading={trainees === null}
          />
          <StatCard
            label={t.summary.clients.active}
            value={clientStats ? String(clientStats.active) : "—"}
            hint={comparedWith}
            accent="#ffd700"
            loading={statsLoading}
          />
          <StatCard
            label={t.summary.clients.routines}
            value={
              clientStats
                ? t.summary.clients.routinesValue
                    .replace("{completed}", String(clientStats.completed))
                    .replace("{total}", String(clientStats.total))
                : "—"
            }
            hint={
              clientStats
                ? t.summary.clients.routinesHint
                    .replace("{completed}", String(clientStats.completed))
                    .replace("{total}", String(clientStats.total))
                : undefined
            }
            accent="#00ff88"
            loading={statsLoading}
          />
        </div>

        <div className="mb-2 flex flex-wrap items-baseline gap-x-2">
          <h4 className="text-[11px] font-bold uppercase tracking-wider text-[#666666]">
            {t.summary.clients.listTitle}
          </h4>
          <span className="text-[11px] text-[#555555]">{t.summary.clients.listHint}</span>
        </div>

        {statsLoading ? (
          <div className="flex items-center justify-center gap-2 rounded-2xl border border-white/[0.08] bg-[#161b22] py-10 text-xs text-[#777777]">
            <Loader2 className="h-4 w-4 animate-spin text-[#00ffff]" />
            {t.common.loading}
          </div>
        ) : clientStats && clientStats.rows.length > 0 ? (
          <div className="space-y-2">
            {clientStats.rows.map((row) => (
              <ClientSummaryRow
                key={row.trainee.id}
                trainee={row.trainee}
                completed={row.completed}
                total={row.total}
                period={period}
                dateLocale={dateLocale}
              />
            ))}
          </div>
        ) : (
          <div className="rounded-2xl border border-white/[0.08] bg-[#161b22] py-10 text-center">
            <p className="text-xs italic text-[#555555]">{t.summary.clients.empty}</p>
          </div>
        )}
      </section>
    </div>
  )
}


