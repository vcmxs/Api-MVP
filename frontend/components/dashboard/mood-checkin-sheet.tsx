"use client"

/**
 * Mood / wellbeing check-ins.
 *
 * Four pieces live here:
 *
 *   `MoodPill`           the small `😐 → 🙂` badge on the coach's agenda row.
 *
 *   `MoodCheckinSheet`   the 5-emoji survey (+ optional note) the trainee sees
 *                        before the first routine of the day (`pre`) and right
 *                        after finishing a routine (`post`). Skipping stores
 *                        nothing; answering twice for the same routine updates
 *                        the stored row (the API upserts on plan + phase).
 *
 *   `MoodCheckinDialog`  the trainee's own entry point from the home: both
 *                        phases (before / after training) in one dialog, so a
 *                        skipped prompt can be answered or corrected later.
 *
 *   `MoodHistoryDialog`  the coach's timeline, grouped by day into one card
 *                        with the pre and post halves side by side; it also
 *                        carries the per-trainee enable/disable switch.
 *
 *   `RoutineMoodBlock`   read-only pre/post halves of *one* routine, inside the
 *                        routine sheet right under the action row (coach and
 *                        trainee alike). "Per routine", not "per day": it reads
 *                        `GET /users/:id/mood-checkins?workoutPlanId=` so the
 *                        answers follow the plan even when they were stored on
 *                        a different day than the routine's `scheduled_date`.
 *
 * The whole feature is gated by the coach's per-trainee switch
 * (`users.mood_checkin_enabled`, default OFF — migrations/025_mood_checkins.sql).
 * Callers only mount these when that switch is on; the sheets themselves never
 * check it.
 *
 * `date` is always the browser's local day (`getLocalISOString`) because the
 * API session runs in UTC and "the first routine of the day" means the
 * trainee's own day.
 */

import { useCallback, useEffect, useState } from "react"
import { AlertTriangle, CalendarDays, CheckCircle2, Loader2, RefreshCw, Smile } from "lucide-react"
import { format, isSameWeek, parseISO } from "date-fns"
import { enUS as dateFnsEnUS, es as dateFnsEs } from "date-fns/locale"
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
import { cn, getLocalISOString } from "@/lib/utils"

export type MoodPhase = "pre" | "post"

/** One stored answer, as the API serialises it (`models/MoodCheckin.js`). */
export interface MoodCheckin {
  id: number
  traineeId: number
  workoutPlanId: number
  workoutName?: string | null
  phase: MoodPhase
  score: number
  note?: string | null
  checkinDate: string
  createdAt?: string
  updatedAt?: string
}

/** Day-level summary attached to each agenda row (controllers/agenda.controller.js). */
export interface AgendaMood {
  enabled: boolean
  pre: { score: number; note?: string | null } | null
  post: { score: number; note?: string | null } | null
}

const FACES = ["😞", "😕", "😐", "🙂", "😄"] as const
const SCORES = [1, 2, 3, 4, 5] as const
const NOTE_MAX_LENGTH = 1000

/** Emoji face for a 1…5 score; empty string when the score is not one. */
export function moodFace(score: number | null | undefined): string {
  const index = Number(score) - 1
  return Number.isInteger(index) && index >= 0 && index < FACES.length ? FACES[index] : ""
}

interface MoodPillProps {
  preScore?: number | null
  postScore?: number | null
  /** When omitted the pill renders as a plain badge. */
  onClick?: () => void
  className?: string
}

/**
 * Small `😐 → 🙂` badge for a day's answers on the coach's agenda row
 * (`WorkoutRow`). Clickable when `onClick` is given (opens the history).
 */
export function MoodPill({ preScore, postScore, onClick, className }: MoodPillProps) {
  const { t } = useT()
  const preFace = moodFace(preScore)
  const postFace = moodFace(postScore)
  const hasAnswer = preFace !== "" || postFace !== ""
  const text = preFace && postFace ? `${preFace} → ${postFace}` : preFace || postFace || t.mood.pillNone
  const scoreLabel = (score?: number | null) =>
    score != null && Number.isInteger(score) ? t.mood.scoreLabels[score - 1] ?? "" : ""
  const title = [
    t.mood.pillAria,
    preFace ? `${t.mood.phasePre}: ${scoreLabel(preScore)}` : null,
    postFace ? `${t.mood.phasePost}: ${scoreLabel(postScore)}` : null,
  ]
    .filter(Boolean)
    .join(" · ")
  const pillClassName = cn(
    "inline-flex min-w-0 max-w-full items-center rounded-full border px-2 py-0.5 text-[11px] font-bold leading-none whitespace-nowrap transition-colors",
    hasAnswer
      ? "border-white/[0.12] bg-white/[0.04] text-white"
      : "border-dashed border-white/[0.15] text-[#555555]",
    className
  )
  const content = <span className="truncate" aria-hidden="true">{text}</span>

  if (!onClick) {
    return (
      <span title={title} aria-label={title} className={pillClassName}>
        {content}
      </span>
    )
  }
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      className={cn(pillClassName, "hover:border-[#00ffff]/40 hover:bg-[#00ffff]/10")}
    >
      {content}
    </button>
  )
}

/** The 1…5 face picker shared by the prompt sheet and the home dialog. */
function MoodFaceGrid({ value, onChange, disabled, ariaLabel }: {
  value: number | null
  onChange: (score: number) => void
  disabled?: boolean
  ariaLabel: string
}) {
  const { t } = useT()
  return (
    <div className="grid grid-cols-5 gap-2" role="radiogroup" aria-label={ariaLabel}>
      {SCORES.map((score) => {
        const selected = value === score
        return (
          <button
            key={score}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={t.mood.scoreLabels[score - 1]}
            title={t.mood.scoreLabels[score - 1]}
            disabled={disabled}
            onClick={() => onChange(score)}
            className={cn(
              "flex aspect-square items-center justify-center rounded-2xl border text-3xl transition-all",
              selected
                ? "border-[#00ffff] bg-[#00ffff]/15 scale-105"
                : "border-white/[0.08] bg-white/[0.02] opacity-70 hover:border-white/[0.25] hover:opacity-100"
            )}
          >
            {FACES[score - 1]}
          </button>
        )
      })}
    </div>
  )
}

/** Optional note textarea + overflow counter, shared by the sheet and dialog. */
function MoodNoteInput({ value, onChange, disabled }: {
  value: string
  onChange: (value: string) => void
  disabled?: boolean
}) {
  const { t } = useT()
  return (
    <>
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value.slice(0, NOTE_MAX_LENGTH))}
        disabled={disabled}
        rows={3}
        maxLength={NOTE_MAX_LENGTH}
        placeholder={t.mood.notePlaceholder}
        className="w-full resize-none rounded-xl border border-white/[0.08] bg-[#161b22] px-3 py-2 text-sm text-white placeholder:text-[#555555] focus:border-[#00ffff]/50 focus:outline-none"
      />
      {value.length > NOTE_MAX_LENGTH - 100 && (
        <p className="text-right text-[10px] text-[#555555]">{value.length}/{NOTE_MAX_LENGTH}</p>
      )}
    </>
  )
}

/** The green *Guardar* button shared by the sheet and dialog. */
function MoodSaveButton({ onClick, disabled, saving, className }: {
  onClick: () => void
  disabled?: boolean
  saving?: boolean
  className?: string
}) {
  const { t } = useT()
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "flex items-center justify-center gap-2 rounded-xl bg-[#00ff88] px-5 py-2 text-sm font-bold text-black transition-opacity hover:opacity-90 disabled:opacity-40",
        className
      )}
    >
      {saving && <Loader2 className="h-4 w-4 animate-spin" />}
      {saving ? t.common.saving : t.mood.save}
    </button>
  )
}

interface MoodCheckinSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  phase: MoodPhase
  /** The trainee answering — always the signed-in user (the API rejects anyone else). */
  traineeId: number | null
  workoutPlanId: number | null
  workoutName?: string
  /** Fired with the stored row so the caller can update its summary in place. */
  onSaved?: (checkin: MoodCheckin) => void
}

export function MoodCheckinSheet({
  open,
  onOpenChange,
  phase,
  traineeId,
  workoutPlanId,
  workoutName,
  onSaved,
}: MoodCheckinSheetProps) {
  const { t } = useT()
  const [score, setScore] = useState<number | null>(null)
  const [note, setNote] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  // Every opening starts blank: a skipped survey leaves nothing behind.
  useEffect(() => {
    if (open) {
      setScore(null)
      setNote("")
      setError("")
      setSaving(false)
    }
  }, [open, phase, workoutPlanId])

  const canSave = score != null && traineeId != null && workoutPlanId != null && !saving

  const handleSave = async () => {
    if (!canSave) return
    setSaving(true)
    setError("")
    try {
      const trimmed = note.trim()
      const res = await apiFetch<{ checkin?: MoodCheckin }>(`/users/${traineeId}/mood-checkins`, {
        method: "POST",
        body: JSON.stringify({
          workoutPlanId,
          phase,
          score,
          ...(trimmed ? { note: trimmed } : {}),
          date: getLocalISOString(),
        }),
      })
      if (res?.checkin) onSaved?.(res.checkin)
      onOpenChange(false)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t.mood.saveError)
    } finally {
      setSaving(false)
    }
  }

  const title = phase === "pre" ? t.mood.preTitle : t.mood.postTitle
  const description = phase === "pre" ? t.mood.preDescription : t.mood.postDescription

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!saving) onOpenChange(next) }}>
      <DialogContent className="border-[#00ffff]/30 bg-[#0a0a0f] text-white sm:max-w-md" style={{ borderWidth: "1px" }}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-white">
            <Smile className="h-5 w-5 text-[#00ffff]" />
            {title}
          </DialogTitle>
          <DialogDescription className="text-[#888888]">{description}</DialogDescription>
        </DialogHeader>

        {workoutName ? (
          <p className="truncate text-xs font-semibold uppercase tracking-wider text-[#555555]">{workoutName}</p>
        ) : null}

        <MoodFaceGrid value={score} onChange={setScore} disabled={saving} ariaLabel={title} />
        {score != null && (
          <p className="text-center text-xs font-semibold text-[#00ffff]">{t.mood.scoreLabels[score - 1]}</p>
        )}

        <MoodNoteInput value={note} onChange={setNote} disabled={saving} />

        {error && (
          <p className="flex items-center gap-1.5 text-xs text-[#ff4444]">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            {error}
          </p>
        )}

        <DialogFooter className="gap-2 sm:gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={() => onOpenChange(false)}
            className="rounded-xl px-4 py-2 text-sm font-medium text-[#888888] transition-colors hover:bg-white/[0.05] hover:text-white disabled:opacity-50"
          >
            {t.mood.skip}
          </button>
          <MoodSaveButton onClick={handleSave} disabled={!canSave} saving={saving} />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** A routine the trainee can attach today's answer to (home dialog chips). */
export interface MoodDialogWorkout {
  id: number
  name: string
  /** True once the routine is completed; only used to pick the default chip. */
  completed?: boolean
}

interface MoodCheckinDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The trainee answering — always the signed-in user (the API rejects anyone else). */
  traineeId: number | null
  /** Routines the answer can be attached to (today's routines on the home). */
  workouts: MoodDialogWorkout[]
  /** Fired with every stored row so the caller can update its summary in place. */
  onSaved?: (checkin: MoodCheckin) => void
}

interface MoodDraft {
  score: number | null
  note: string
}

/**
 * The trainee's own entry point from the home stat card: both phases
 * (before / after training) in one dialog, prefilled with whatever was already
 * answered today for the selected routine. Each half saves on its own
 * (`POST /users/:id/mood-checkins` upserts on plan + phase), so a trainee can
 * answer only the half they care about, at any time — the API does not gate it
 * on the routine's status — and the dialog stays open for the other half.
 */
export function MoodCheckinDialog({
  open,
  onOpenChange,
  traineeId,
  workouts,
  onSaved,
}: MoodCheckinDialogProps) {
  const { t } = useT()
  const todayStr = getLocalISOString()
  const [planId, setPlanId] = useState<number | null>(null)
  const [pre, setPre] = useState<MoodDraft>({ score: null, note: "" })
  const [post, setPost] = useState<MoodDraft>({ score: null, note: "" })
  const [savingPhase, setSavingPhase] = useState<MoodPhase | null>(null)
  const [errors, setErrors] = useState<Record<MoodPhase, string>>({ pre: "", post: "" })
  const [saved, setSaved] = useState<Record<MoodPhase, boolean>>({ pre: false, post: false })
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState(false)
  // Rows already answered today, so switching routine re-seeds without refetching.
  const [todayCheckins, setTodayCheckins] = useState<MoodCheckin[]>([])

  const seed = useCallback((list: MoodCheckin[], forPlanId: number | null) => {
    const rowFor = (phase: MoodPhase) =>
      forPlanId == null ? undefined : list.find((c) => c.workoutPlanId === forPlanId && c.phase === phase)
    const preRow = rowFor("pre")
    const postRow = rowFor("post")
    setPre({ score: preRow?.score ?? null, note: preRow?.note ?? "" })
    setPost({ score: postRow?.score ?? null, note: postRow?.note ?? "" })
    setErrors({ pre: "", post: "" })
    setSaved({ pre: false, post: false })
  }, [])

  // Load today's answers once per open and default to the first routine still
  // pending (the one about to be trained), else the first of the day.
  useEffect(() => {
    if (!open) {
      setPlanId(null)
      return
    }
    const preferred = workouts.find((w) => !w.completed) ?? workouts[0]
    const initialPlanId = preferred?.id ?? null
    setPlanId(initialPlanId)
    setTodayCheckins([])
    seed([], initialPlanId)
    if (traineeId == null) return
    let cancelled = false
    setLoading(true)
    setLoadError(false)
    apiFetch<{ checkins?: MoodCheckin[] }>(`/users/${traineeId}/mood-checkins?date=${todayStr}`)
      .then((res) => {
        if (cancelled) return
        const list = Array.isArray(res?.checkins) ? res.checkins : []
        setTodayCheckins(list)
        seed(list, initialPlanId)
      })
      .catch(() => {
        if (!cancelled) setLoadError(true)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [open, traineeId, workouts, todayStr, seed])

  const selectPlan = (id: number) => {
    if (savingPhase != null || id === planId) return
    setPlanId(id)
    seed(todayCheckins, id)
  }

  const updateDraft = (phase: MoodPhase, patch: Partial<MoodDraft>) => {
    if (phase === "pre") setPre((prev) => ({ ...prev, ...patch }))
    else setPost((prev) => ({ ...prev, ...patch }))
    setSaved((prev) => ({ ...prev, [phase]: false }))
    setErrors((prev) => ({ ...prev, [phase]: "" }))
  }

  const savePhase = async (phase: MoodPhase) => {
    const draft = phase === "pre" ? pre : post
    if (traineeId == null || planId == null || draft.score == null || savingPhase != null) return
    setSavingPhase(phase)
    setErrors((prev) => ({ ...prev, [phase]: "" }))
    try {
      const trimmed = draft.note.trim()
      const res = await apiFetch<{ checkin?: MoodCheckin }>(`/users/${traineeId}/mood-checkins`, {
        method: "POST",
        body: JSON.stringify({
          workoutPlanId: planId,
          phase,
          score: draft.score,
          ...(trimmed ? { note: trimmed } : {}),
          date: todayStr,
        }),
      })
      const checkin = res?.checkin
      if (checkin) {
        setTodayCheckins((prev) => [
          ...prev.filter((c) => !(c.workoutPlanId === planId && c.phase === phase)),
          checkin,
        ])
        onSaved?.(checkin)
      }
      setSaved((prev) => ({ ...prev, [phase]: true }))
    } catch (err: unknown) {
      setErrors((prev) => ({
        ...prev,
        [phase]: err instanceof Error ? err.message : t.mood.saveError,
      }))
    } finally {
      setSavingPhase(null)
    }
  }

  const canInteract = !loading && savingPhase == null && planId != null

  const renderPhase = (phase: MoodPhase) => {
    const draft = phase === "pre" ? pre : post
    const isPre = phase === "pre"
    const label = isPre ? t.mood.phasePre : t.mood.phasePost
    return (
      <section className={cn("space-y-3 rounded-2xl border bg-[#161b22] p-4", isPre ? "border-[#00ffff]/20" : "border-[#00ff88]/20")}>
        <div className="flex items-center justify-between gap-2">
          <h3 className={cn("text-xs font-bold uppercase tracking-wider", isPre ? "text-[#00ffff]" : "text-[#00ff88]")}>
            {label}
          </h3>
          {saved[phase] && (
            <span className="flex items-center gap-1 text-[11px] font-semibold text-[#00ff88]">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {t.mood.saved}
            </span>
          )}
        </div>
        <p className="text-xs text-[#888888]">{isPre ? t.mood.preTitle : t.mood.postTitle}</p>
        <MoodFaceGrid
          value={draft.score}
          onChange={(score) => updateDraft(phase, { score })}
          disabled={!canInteract}
          ariaLabel={label}
        />
        {draft.score != null && (
          <p className="text-center text-xs font-semibold text-[#00ffff]">{t.mood.scoreLabels[draft.score - 1]}</p>
        )}
        <MoodNoteInput value={draft.note} onChange={(note) => updateDraft(phase, { note })} disabled={!canInteract} />
        {errors[phase] && (
          <p role="alert" className="flex items-center gap-1.5 text-xs text-[#ff4444]">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            {errors[phase]}
          </p>
        )}
        <div className="flex justify-end">
          <MoodSaveButton
            onClick={() => void savePhase(phase)}
            disabled={!canInteract || draft.score == null}
            saving={savingPhase === phase}
          />
        </div>
      </section>
    )
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (savingPhase == null) onOpenChange(next) }}>
      <DialogContent
        className="grid max-h-[90vh] grid-rows-[auto_minmax(0,1fr)] gap-4 overflow-hidden border-[#00ffff]/30 bg-[#0a0a0f] text-white sm:max-w-lg"
        style={{ borderWidth: "1px" }}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-white">
            <Smile className="h-5 w-5 text-[#00ffff]" />
            {t.mood.homeCta}
          </DialogTitle>
          <DialogDescription className="text-sm leading-relaxed text-[#888888]">
            {t.mood.traineeIntro}
          </DialogDescription>
        </DialogHeader>

        <WheelScrollArea className="-mr-1 min-h-0 space-y-4 overflow-y-auto pr-1">
          {workouts.length > 1 ? (
            <div className="flex flex-wrap gap-2">
              {workouts.map((workout) => (
                <button
                  key={workout.id}
                  type="button"
                  onClick={() => selectPlan(workout.id)}
                  disabled={savingPhase != null}
                  className={cn(
                    "rounded-full border px-3 py-1 text-xs font-semibold transition-colors",
                    workout.id === planId
                      ? "border-[#00ffff]/60 bg-[#00ffff]/10 text-[#00ffff]"
                      : "border-white/[0.1] text-[#888888] hover:text-white"
                  )}
                >
                  {workout.name}
                </button>
              ))}
            </div>
          ) : workouts.length === 1 ? (
            <p className="truncate text-xs font-semibold uppercase tracking-wider text-[#555555]">{workouts[0].name}</p>
          ) : null}

          {loadError && (
            <p role="alert" className="flex items-center gap-1.5 text-xs text-[#ff4444]">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              {t.mood.loadError}
            </p>
          )}

          {loading ? (
            <div className="flex h-40 items-center justify-center">
              <Loader2 className="h-6 w-6 animate-spin text-[#00ffff]" />
            </div>
          ) : (
            <>
              {renderPhase("pre")}
              {renderPhase("post")}
            </>
          )}
        </WheelScrollArea>
      </DialogContent>
    </Dialog>
  )
}

interface MoodHistoryDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  traineeId: number | null
  traineeName?: string
  /** Coach surfaces pass true: the dialog carries the enable/disable switch. */
  canToggle?: boolean
  /** Last known switch value, so the switch paints right while the GET runs. */
  enabled?: boolean
  /** Fired after a successful PATCH so the caller can mirror the new value. */
  onEnabledChange?: (enabled: boolean) => void
}

interface HistoryWorkoutGroup {
  planId: number
  name: string | null
  pre?: MoodCheckin
  post?: MoodCheckin
}

interface HistoryDayGroup {
  date: string
  workouts: HistoryWorkoutGroup[]
}

/**
 * Per-trainee mood history, newest day first: one card per day with the pre
 * and post halves side by side per routine. Opened from the pill on the coach's
 * client page and from the mood pill on the agenda row; on coach surfaces it
 * also carries the per-trainee enable/disable switch. Reads
 * `GET /users/:id/mood-checkins?limit=120` — fetched on every open, so the list
 * is always fresh after a save.
 */
export function MoodHistoryDialog({
  open,
  onOpenChange,
  traineeId,
  traineeName,
  canToggle = false,
  enabled: enabledProp,
  onEnabledChange,
}: MoodHistoryDialogProps) {
  const { t } = useT()
  const { language } = useLanguage()
  const dateLocale = language === "en" ? dateFnsEnUS : dateFnsEs
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [enabled, setEnabled] = useState(enabledProp === true)
  const [toggleSaving, setToggleSaving] = useState(false)
  const [toggleError, setToggleError] = useState("")
  const [checkins, setCheckins] = useState<MoodCheckin[]>([])

  const load = useCallback(async () => {
    if (traineeId == null) return
    setLoading(true)
    setLoadError(false)
    try {
      const res = await apiFetch<{ enabled?: boolean; checkins?: MoodCheckin[] }>(
        `/users/${traineeId}/mood-checkins?limit=120`
      )
      setEnabled(res?.enabled === true)
      setCheckins(Array.isArray(res?.checkins) ? res.checkins : [])
    } catch {
      setLoadError(true)
    } finally {
      setLoading(false)
    }
  }, [traineeId])

  useEffect(() => {
    if (open) load()
  }, [open, load])

  // Mirror the caller's value while the dialog opens (its GET may still be in
  // flight) and drop any stale toggle error from the previous opening.
  useEffect(() => {
    if (!open) return
    setToggleError("")
    if (typeof enabledProp === "boolean") setEnabled(enabledProp)
  }, [open, enabledProp])

  // The coach's switch, now living here instead of the old mood card.
  // Optimistic: it flips immediately and rolls back (with the error) on failure.
  const handleToggle = async () => {
    if (traineeId == null || toggleSaving) return
    const next = !enabled
    setToggleSaving(true)
    setToggleError("")
    setEnabled(next)
    try {
      const res = await apiFetch<{ userId?: number; enabled?: boolean }>(
        `/users/${traineeId}/mood-checkin-enabled`,
        { method: "PATCH", body: JSON.stringify({ enabled: next }) }
      )
      const value = typeof res?.enabled === "boolean" ? res.enabled : next
      setEnabled(value)
      onEnabledChange?.(value)
    } catch (e) {
      setEnabled(!next)
      setToggleError(e instanceof Error ? e.message : t.mood.toggleError)
    } finally {
      setToggleSaving(false)
    }
  }

  // The API already returns rows ordered by day desc; fold them into one card
  // per day, one block per routine with the pre and post halves side by side.
  const days: HistoryDayGroup[] = []
  for (const item of checkins) {
    let day = days.find((d) => d.date === item.checkinDate)
    if (!day) {
      day = { date: item.checkinDate, workouts: [] }
      days.push(day)
    }
    let group = day.workouts.find((w) => w.planId === item.workoutPlanId)
    if (!group) {
      group = { planId: item.workoutPlanId, name: item.workoutName ?? null }
      day.workouts.push(group)
    }
    if (item.phase === "pre") group.pre = item
    else group.post = item
    if (!group.name && item.workoutName) group.name = item.workoutName
  }

  const todayKey = getLocalISOString()
  const yesterday = new Date()
  yesterday.setDate(yesterday.getDate() - 1)
  const yesterdayKey = getLocalISOString(yesterday)

  // Relative days for the recent ones: "Hoy", "Ayer" and the weekday name
  // inside the current week (Mon–Sun, matching the streak calendar); older days
  // keep the plain date, so the timeline stays readable at a glance.
  const dateLabel = (date: string) => {
    if (date === todayKey) return t.mood.today
    if (date === yesterdayKey) return t.mood.yesterday
    try {
      const parsed = parseISO(`${date}T00:00:00`)
      if (isSameWeek(parsed, new Date(), { weekStartsOn: 1 })) {
        return format(parsed, "EEEE", { locale: dateLocale })
      }
      return format(parsed, "EEE d MMM yyyy", { locale: dateLocale })
    } catch {
      return date
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="grid max-h-[90vh] grid-rows-[auto_minmax(0,1fr)] gap-4 overflow-hidden border-[#00ffff]/30 bg-[#0a0a0f] text-white sm:max-w-xl"
        style={{ borderWidth: "1px" }}
      >
        <div className="space-y-3">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-white">
              <Smile className="h-5 w-5 text-[#00ffff]" />
              {traineeName ? t.mood.historyTitleFor.replace("{name}", traineeName) : t.mood.historyTitle}
            </DialogTitle>
            <DialogDescription className="text-[#888888]">{t.mood.historySubtitle}</DialogDescription>
          </DialogHeader>

          {/* The per-trainee switch lives here now: the coach opens the history
              from the pill on the client page and turns it on/off in place. */}
          {canToggle && traineeId != null && (
            <div className="flex items-start justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#161b22] px-3 py-2.5">
              <div className="min-w-0">
                <p className="text-xs font-bold text-white">{t.mood.cardTitle}</p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-[#888888]">
                  {enabled ? t.mood.cardHintOn : t.mood.cardHintOff}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={enabled}
                aria-label={t.mood.cardTitle}
                onClick={() => void handleToggle()}
                disabled={toggleSaving || loading}
                className={cn(
                  "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00ffff]/50",
                  enabled ? "border-[#00ff88]/50 bg-[#00ff88]/25" : "border-white/[0.12] bg-[#0a0a0f]",
                  (toggleSaving || loading) && "opacity-60"
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "inline-block h-4 w-4 rounded-full transition-transform",
                    enabled ? "translate-x-[22px] bg-[#00ff88]" : "translate-x-[3px] bg-[#666666]"
                  )}
                />
              </button>
            </div>
          )}
          {toggleError && (
            <p role="alert" className="text-xs text-[#ff4444]">{toggleError}</p>
          )}
        </div>

        {loading ? (
          <div className="flex h-56 items-center justify-center">
            <Loader2 className="h-6 w-6 animate-spin text-[#00ffff]" />
          </div>
        ) : loadError ? (
          <div className="flex h-56 flex-col items-center justify-center gap-4 text-center">
            <AlertTriangle className="h-7 w-7 text-yellow-500" />
            <p className="max-w-sm text-sm text-[#888888]">{t.mood.loadError}</p>
            <button
              type="button"
              onClick={load}
              className="flex items-center gap-2 rounded-full border border-[#00ffff]/40 px-4 py-2 text-xs font-bold text-[#00ffff] transition-colors hover:bg-[#00ffff]/10"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {t.mood.retry}
            </button>
          </div>
        ) : checkins.length === 0 ? (
          <div className="flex h-56 flex-col items-center justify-center gap-2 text-center">
            <CalendarDays className="h-7 w-7 text-[#333]" />
            <p className="text-sm text-[#888888]">{t.mood.historyEmpty}</p>
            {!enabled && <p className="text-xs text-[#555555]">{t.mood.disabledHint}</p>}
          </div>
        ) : (
          <WheelScrollArea className="-mr-1 min-h-0 space-y-4 overflow-y-auto pr-1">
            {days.map((day) => (
              <section key={day.date}>
                <p className="mb-2 text-xs font-bold uppercase tracking-wider text-[#555555]">
                  {dateLabel(day.date)}
                </p>
                <div className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.08] bg-[#161b22]">
                  {day.workouts.map((group) => (
                    <div key={group.planId} className="space-y-2 p-3">
                      {group.name && (
                        <p className="truncate text-xs font-bold text-white">{group.name}</p>
                      )}
                      <div className="grid grid-cols-2 gap-2">
                        <MoodHalf phase="pre" entry={group.pre} />
                        <MoodHalf phase="post" entry={group.post} />
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </WheelScrollArea>
        )}
      </DialogContent>
    </Dialog>
  )
}

/**
 * One half of a day's card: face + score + note, or the "no answer" hint.
 * `answeredOn` is the already-formatted day the answer was stored on, shown only
 * when it differs from the routine's own day (`RoutineMoodBlock`); the history
 * dialog groups by day, so there the header already carries the date.
 */
export function MoodHalf({ phase, entry, answeredOn }: { phase: MoodPhase; entry?: MoodCheckin; answeredOn?: string | null }) {
  const { t } = useT()
  const isPre = phase === "pre"
  return (
    <div
      className={cn(
        "rounded-lg border px-2.5 py-2",
        entry
          ? isPre
            ? "border-[#00ffff]/20 bg-[#00ffff]/[0.04]"
            : "border-[#00ff88]/20 bg-[#00ff88]/[0.04]"
          : "border-dashed border-white/[0.08]"
      )}
    >
      <p className={cn("text-[9px] font-bold uppercase tracking-wider", isPre ? "text-[#00ffff]" : "text-[#00ff88]")}>
        {isPre ? t.mood.phasePre : t.mood.phasePost}
      </p>
      {entry ? (
        <>
          <p className="mt-1 flex items-center gap-1.5">
            <span className="text-2xl leading-none" aria-hidden="true">{moodFace(entry.score)}</span>
            <span className="text-xs font-semibold text-white">{t.mood.scoreLabels[entry.score - 1]}</span>
          </p>
          {entry.note && (
            <p className="mt-1 whitespace-pre-wrap break-words text-xs text-[#bbbbbb]">{entry.note}</p>
          )}
          {answeredOn && (
            <p className="mt-1 text-[10px] text-[#666666]">{t.mood.routineAnsweredOn.replace("{date}", answeredOn)}</p>
          )}
        </>
      ) : (
        <p className="mt-2 text-xs text-[#555555]">{t.mood.noAnswer}</p>
      )}
    </div>
  )
}

interface RoutineMoodBlockProps {
  /** This routine's `pre` answer, whichever day it was stored on. */
  pre?: MoodCheckin | null
  post?: MoodCheckin | null
  /** The routine's own day (`scheduled_date`, `YYYY-MM-DD`): only used to flag answers stored on another day. */
  scheduledDate?: string | null
  /** The coach's per-trainee switch, as returned by the same read. */
  enabled?: boolean
  loading?: boolean
}

/**
 * The routine sheet's mood block: this routine's pre/post answers, read-only,
 * right under the action row. Semantics are "per routine" (the answer follows
 * the plan, not the day the routine was scheduled for), so a routine done on
 * another day still shows what the trainee answered for it, labelled with the
 * day it was answered.
 *
 * Renders nothing while loading, when the coach's switch is off and there is
 * nothing stored, or when there are no answers and the switch is off. When the
 * switch is on but the routine has no answers yet it shows `mood.routineEmpty`.
 * The caller hides it in edit mode.
 */
export function RoutineMoodBlock({ pre, post, scheduledDate, enabled, loading }: RoutineMoodBlockProps) {
  const { t } = useT()
  const { language } = useLanguage()
  const dateLocale = language === "en" ? dateFnsEnUS : dateFnsEs

  if (loading) return null
  const hasAnswer = Boolean(pre || post)
  if (!hasAnswer && enabled !== true) return null

  const scheduledKey = scheduledDate ? String(scheduledDate).slice(0, 10) : null
  const answeredOn = (entry?: MoodCheckin | null): string | null => {
    if (!entry || !scheduledKey || entry.checkinDate === scheduledKey) return null
    try {
      return format(parseISO(`${entry.checkinDate}T00:00:00`), "EEE d MMM yyyy", { locale: dateLocale })
    } catch {
      return entry.checkinDate
    }
  }

  return (
    <div className="px-4 pb-3 sm:px-6">
      <div className="rounded-xl border border-white/[0.08] bg-[#161b22] p-3">
        <p className="flex items-center gap-1.5 text-xs font-bold text-white">
          <Smile className="h-3.5 w-3.5 text-[#00ffff]" aria-hidden="true" />
          {t.mood.routineTitle}
        </p>
        {hasAnswer ? (
          <div className="mt-2 grid grid-cols-2 gap-2">
            <MoodHalf phase="pre" entry={pre ?? undefined} answeredOn={answeredOn(pre)} />
            <MoodHalf phase="post" entry={post ?? undefined} answeredOn={answeredOn(post)} />
          </div>
        ) : (
          <p className="mt-2 text-xs text-[#555555]">{t.mood.routineEmpty}</p>
        )}
      </div>
    </div>
  )
}
