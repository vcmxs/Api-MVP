"use client"

/**
 * "Rachas" panel for the trainee dashboard.
 *
 * Opened from the streak stat. It answers the question the stat raises on its
 * own: *why* did the streak survive last Tuesday? Because Tuesday is a rest day.
 *
 * The panel lets the trainee declare which weekdays they train (stored in
 * `users.training_days`) and previews the resulting streak from attendance that
 * came with the same request — flipping a day instantly shows whether the rest
 * days were what kept the streak alive, before anything is saved.
 *
 * Attendance comes from `GET /users/:id/streak`, which unions completed plans
 * with logged sets and returns dates already bucketed in the browser's timezone
 * (`tz` is sent explicitly, since the API session runs in UTC).
 */

import { useCallback, useEffect, useMemo, useState } from "react"
import { AlertTriangle, Check, Flame, Loader2, RefreshCw } from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { WheelScrollArea } from "@/components/ui/wheel-scroll-area"
import { apiFetch } from "@/lib/api"
import { useLanguage, useT } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import {
  TRAINING_DAY_ORDER,
  buildStreakDays,
  computeStreak,
  normalizeTrainingDays,
  type StreakDay,
  type StreakSummary,
} from "@/lib/streaks"

/** Rows of the status grid: four weeks. */
const GRID_DAYS = 28
/** Window asked of the API: enough history for the longest-streak record. */
const WINDOW_DAYS = 120

const PRESETS: { key: "presetAll" | "presetWeekdays" | "presetMonWedFri"; days: number[] }[] = [
  { key: "presetAll", days: [1, 2, 3, 4, 5, 6, 7] },
  { key: "presetWeekdays", days: [1, 2, 3, 4, 5] },
  { key: "presetMonWedFri", days: [1, 3, 5] },
]

const STATUS_STYLE: Record<StreakDay["status"], string> = {
  trained: "bg-[#00ffff]/80 text-black",
  missed: "bg-red-500/50 text-white",
  rest: "bg-white/[0.06] text-[#666]",
  pending: "border border-dashed border-[#00ffff]/60 bg-[#00ffff]/5 text-[#00ffff]",
}

interface StreaksModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  userId: number
  /** Fired after a successful save so the dashboard stat can update in place. */
  onSaved?: (trainingDays: number[]) => void
}

export function StreaksModal({ open, onOpenChange, userId, onSaved }: StreaksModalProps) {
  const { t } = useT()
  const { language } = useLanguage()

  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState(false)
  const [saved, setSaved] = useState(false)

  const [savedDays, setSavedDays] = useState<number[]>([])
  const [draftDays, setDraftDays] = useState<number[]>([])
  const [trainedDates, setTrainedDates] = useState<string[]>([])

  const load = useCallback(async () => {
    if (!userId) return
    setLoading(true)
    setLoadError(false)
    setSaveError(false)
    setSaved(false)

    try {
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
      // Independent requests: the selection lives on `users`, the attendance in
      // the workout tables.
      const [daysRes, streakRes] = await Promise.all([
        apiFetch<{ trainingDays?: number[] }>(`/users/${userId}/training-days`),
        apiFetch<{ trainingDays?: number[]; trainedDates?: string[] }>(
          `/users/${userId}/streak?days=${WINDOW_DAYS}&tz=${encodeURIComponent(timeZone)}`
        ),
      ])

      const next = normalizeTrainingDays(daysRes?.trainingDays ?? streakRes?.trainingDays)
      setSavedDays(next)
      setDraftDays(next)
      setTrainedDates(
        (streakRes?.trainedDates ?? []).filter(
          (key): key is string => typeof key === "string" && key.length > 0
        )
      )
    } catch {
      setLoadError(true)
    } finally {
      setLoading(false)
    }
  }, [userId])

  useEffect(() => {
    if (open) load()
  }, [open, load])

  const previewDays = useMemo(
    () =>
      buildStreakDays({
        trainedDayKeys: trainedDates,
        trainingDays: draftDays.length > 0 ? draftDays : savedDays,
        windowDays: WINDOW_DAYS,
      }),
    [trainedDates, draftDays, savedDays]
  )

  const summary: StreakSummary = useMemo(() => computeStreak(previewDays), [previewDays])
  const gridDays = useMemo(() => previewDays.slice(-GRID_DAYS), [previewDays])
  const recentDays = useMemo(
    () => [...previewDays].reverse().filter(day => day.status === "trained").slice(0, 5),
    [previewDays]
  )

  const selectionChanged =
    draftDays.length !== savedDays.length || draftDays.some(day => !savedDays.includes(day))
  const canSave = draftDays.length > 0 && selectionChanged && !saving

  const toggleDay = (weekday: number) => {
    setSaved(false)
    setDraftDays(current =>
      current.includes(weekday)
        ? current.filter(day => day !== weekday)
        : [...current, weekday].sort((a, b) => a - b)
    )
  }

  const applyPreset = (days: number[]) => {
    setSaved(false)
    setDraftDays([...days])
  }

  const handleSave = async () => {
    if (!canSave) return
    setSaving(true)
    setSaveError(false)
    try {
      const result = await apiFetch<{ trainingDays?: number[] }>(`/users/${userId}/training-days`, {
        method: "PUT",
        body: JSON.stringify({ trainingDays: draftDays }),
      })
      const next = normalizeTrainingDays(result?.trainingDays ?? draftDays)
      setSavedDays(next)
      setDraftDays(next)
      setSaved(true)
      onSaved?.(next)
    } catch {
      setSaveError(true)
    } finally {
      setSaving(false)
    }
  }

  const formatDay = (day: StreakDay) =>
    day.date.toLocaleDateString(language === "es" ? "es-ES" : "en-US", {
      weekday: "short",
      day: "numeric",
      month: "short",
    })

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="grid max-h-[90vh] grid-rows-[auto_minmax(0,1fr)_auto] gap-4 overflow-hidden border-[#00ffff]/30 bg-[#0a0a0f] text-white sm:max-w-2xl"
        style={{ borderWidth: "1px" }}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-white">
            <Flame className="h-5 w-5 text-[#00ffff]" />
            {t.streaks.title}
          </DialogTitle>
          <DialogDescription className="text-[#888888]">{t.streaks.subtitle}</DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex h-56 items-center justify-center">
            <Loader2 className="h-6 w-6 animate-spin text-[#00ffff]" />
          </div>
        ) : loadError ? (
          <div className="flex h-56 flex-col items-center justify-center gap-4 text-center">
            <AlertTriangle className="h-7 w-7 text-yellow-500" />
            <p className="max-w-sm text-sm text-[#888888]">{t.streaks.loadError}</p>
            <button
              type="button"
              onClick={load}
              className="flex items-center gap-2 rounded-full border border-[#00ffff]/40 px-4 py-2 text-xs font-bold text-[#00ffff] transition-colors hover:bg-[#00ffff]/10"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {t.streaks.retry}
            </button>
          </div>
        ) : (
          <>
            <WheelScrollArea className="-mr-1 min-h-0 space-y-5 overflow-y-auto pr-1">
              {/* Summary always reflects the *draft* selection, so toggling a
                  day immediately shows how the streak would look. */}
              <section className="grid grid-cols-3 gap-3">
                <SummaryTile
                  value={summary.current}
                  label={t.streaks.current}
                  accent
                  caption={selectionChanged ? t.streaks.preview : undefined}
                />
                <SummaryTile value={summary.longest} label={t.streaks.longest} />
                <SummaryTile
                  value={summary.trainedCount}
                  label={t.streaks.sessions}
                  caption={t.streaks.windowHint.replace("{days}", String(WINDOW_DAYS))}
                />
              </section>

              <section>
                <div className="mb-1 flex items-baseline justify-between gap-3">
                  <h3 className="text-sm font-bold text-white">{t.streaks.trainingDaysTitle}</h3>
                  <div className="flex gap-2">
                    {PRESETS.map(preset => (
                      <button
                        key={preset.key}
                        type="button"
                        onClick={() => applyPreset(preset.days)}
                        className="rounded-full border border-white/[0.12] px-2.5 py-1 text-[10px] font-bold text-[#888888] transition-colors hover:border-[#00ffff]/40 hover:text-[#00ffff]"
                      >
                        {t.streaks[preset.key]}
                      </button>
                    ))}
                  </div>
                </div>
                <p className="mb-3 text-xs text-[#888888]">{t.streaks.trainingDaysHint}</p>

                <div className="grid grid-cols-7 gap-2">
                  {TRAINING_DAY_ORDER.map(weekday => {
                    const selected = draftDays.includes(weekday)
                    return (
                      <button
                        key={weekday}
                        type="button"
                        aria-pressed={selected}
                        aria-label={t.streaks.weekdayLong[weekday - 1]}
                        onClick={() => toggleDay(weekday)}
                        className={cn(
                          "flex flex-col items-center gap-1 rounded-xl border px-1 py-2.5 text-xs font-bold transition-colors",
                          selected
                            ? "border-[#00ffff] bg-[#00ffff]/15 text-[#00ffff]"
                            : "border-white/[0.1] bg-white/[0.02] text-[#666] hover:border-white/[0.25] hover:text-white"
                        )}
                      >
                        <span className="uppercase tracking-wide">
                          {t.streaks.weekdayShort[weekday - 1]}
                        </span>
                        <span
                          className={cn(
                            "h-1 w-1 rounded-full",
                            selected ? "bg-[#00ffff]" : "bg-transparent"
                          )}
                        />
                      </button>
                    )
                  })}
                </div>

                {draftDays.length === 0 && (
                  <p className="mt-2 flex items-center gap-1.5 text-xs font-semibold text-yellow-500">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    {t.streaks.atLeastOneDay}
                  </p>
                )}
              </section>

              <section>
                <h3 className="mb-2 text-sm font-bold text-white">{t.streaks.historyTitle}</h3>
                {summary.trainedCount === 0 ? (
                  <p className="rounded-xl border border-white/[0.08] bg-white/[0.02] px-4 py-6 text-center text-xs text-[#888888]">
                    {t.streaks.historyEmpty}
                  </p>
                ) : (
                  <>
                    <div className="grid grid-cols-7 gap-1.5">
                      {gridDays.map(day => (
                        <div
                          key={day.key}
                          title={`${formatDay(day)} · ${statusLabel(t, day.status)}`}
                          className={cn(
                            "flex h-7 items-center justify-center rounded-md text-[9px] font-bold",
                            STATUS_STYLE[day.status]
                          )}
                        >
                          {day.date.getDate()}
                        </div>
                      ))}
                    </div>
                    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-[#888888]">
                      <Legend swatch="bg-[#00ffff]/80" label={t.streaks.statusTrained} />
                      <Legend swatch="bg-red-500/50" label={t.streaks.statusMissed} />
                      <Legend swatch="bg-white/[0.12]" label={t.streaks.statusRest} />
                      <Legend
                        swatch="border border-dashed border-[#00ffff]/60"
                        label={t.streaks.statusPending}
                      />
                    </div>
                  </>
                )}
              </section>

              {recentDays.length > 0 && (
                <section>
                  <h3 className="mb-2 text-sm font-bold text-white">{t.streaks.recentTitle}</h3>
                  <ul className="divide-y divide-white/[0.06] overflow-hidden rounded-xl border border-white/[0.08]">
                    {recentDays.map(day => (
                      <li
                        key={day.key}
                        className="flex items-center justify-between px-4 py-2.5 text-xs"
                      >
                        <span className="text-[#ccc]">{formatDay(day)}</span>
                        <span className="flex items-center gap-2">
                          {day.bonus && (
                            <span className="rounded-full bg-[#a3e635]/15 px-2 py-0.5 text-[10px] font-bold text-[#a3e635]">
                              {t.streaks.bonusDay}
                            </span>
                          )}
                          <Check className="h-3.5 w-3.5 text-[#00ffff]" />
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </WheelScrollArea>

            <DialogFooter className="flex-col items-stretch gap-2 border-t border-white/[0.06] pt-3 sm:flex-row sm:items-center sm:justify-between">
              <span className="min-h-4 text-xs font-semibold text-yellow-500">
                {saveError ? t.streaks.saveError : saved ? t.streaks.saved : ""}
              </span>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => onOpenChange(false)}
                  className="rounded-full border border-white/[0.12] px-4 py-2 text-xs font-bold text-[#888888] transition-colors hover:text-white"
                >
                  {t.streaks.close}
                </button>
                <button
                  type="button"
                  onClick={handleSave}
                  disabled={!canSave}
                  className={cn(
                    "flex items-center gap-2 rounded-full px-4 py-2 text-xs font-bold transition-colors",
                    canSave
                      ? "bg-[#00ffff] text-black hover:bg-[#00ffff]/90"
                      : "cursor-not-allowed bg-white/[0.06] text-[#555]"
                  )}
                >
                  {saving ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : saved ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : null}
                  {saving ? t.streaks.saving : saved ? t.streaks.saved : t.streaks.save}
                </button>
              </div>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
/**
 * `t` is threaded through instead of calling `useT()` here so the helpers stay
 * plain functions (they are rendered inside the dialog, where the hook would
 * also be legal — this just keeps the dependency visible).
 */
function statusLabel(t: ReturnType<typeof useT>["t"], status: StreakDay["status"]) {
  switch (status) {
    case "trained":
      return t.streaks.statusTrained
    case "missed":
      return t.streaks.statusMissed
    case "pending":
      return t.streaks.statusPending
    default:
      return t.streaks.statusRest
  }
}

function SummaryTile({
  value,
  label,
  caption,
  accent,
}: {
  value: number
  label: string
  caption?: string
  accent?: boolean
}) {
  return (
    <div className="rounded-xl border border-white/[0.08] bg-[#161b22] px-3 py-3 text-center">
      <p className={cn("text-2xl leading-none font-bold", accent ? "text-[#00ffff]" : "text-white")}>
        {value}
      </p>
      <p className="mt-1 text-[10px] font-bold tracking-wider text-[#888888] uppercase">{label}</p>
      {caption && <p className="mt-0.5 text-[10px] text-[#555]">{caption}</p>}
    </div>
  )
}

function Legend({ swatch, label }: { swatch: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className={cn("h-2.5 w-2.5 rounded-sm", swatch)} />
      {label}
    </span>
  )
}



