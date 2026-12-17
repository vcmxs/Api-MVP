"use client"

import { useState, useEffect, useCallback, useRef, type ReactNode } from "react"
import {
  Plus, Trash2, Dumbbell, X, UserPlus,
  CheckCircle2, Clock, ClipboardList,
  ChevronRight, Users, Loader2, AlertCircle,
  Calendar, CalendarDays, RefreshCw, Pencil, RotateCcw, Check, Lock,
  LayoutList, ChevronLeft, Zap, User, Smile
} from "lucide-react"
import { AssignWorkoutModal } from "./assign-workout-modal"
import { BackButton } from "./back-button"
import { Calendar as CalendarPicker } from "@/components/ui/calendar"
import { NumberField } from "@/components/ui/number-field"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { cn, getLocalISOString } from "@/lib/utils"
import { formatDecimal, formatLoad, isPlatesUnit, normalizeLoadUnit, toFiniteNumber, type LoadUnit } from "@/lib/format"
import { normalizeWorkoutStatus } from "@/lib/workout-status"
import { format, parseISO, isValid, type Locale } from "date-fns"
import { enUS as dateFnsEnUS, es as dateFnsEs } from "date-fns/locale"
import { apiFetch, getUserInfo } from "@/lib/api"
import { ExerciseNoteEntry, parseExerciseNotes, serializeCoachNote } from "@/lib/exercise-notes"
import { useLanguage, useT } from "@/lib/i18n"
import type { TranslationKeys } from "@/locales/en"
import { ExercisePickerSheet } from "./exercise-picker-sheet"
import { EffortFields, type EffortPatch } from "./effort-fields"
import { EffortPicker } from "./effort-picker"
import { WorkoutPrescriptionEditor } from "./workout-prescription-editor"
import type { PrescriptionExercise } from "@/lib/workout-prescription"
import { DEFAULT_RIR, DEFAULT_RPE, formatEffort, rirColor, rpeColor } from "@/lib/intensity"
import { LoadUnitToggle } from "./load-unit-toggle"
import { ExerciseReferenceButton } from "./exercise-reference-dialog"
import type { AgendaWorkout } from "./workout-row"
import type { RawNotification } from "@/lib/notifications"
import { getNotificationTarget } from "@/lib/notification-target"
import { usePreviousSessionLogs, type PreviousSession } from "@/lib/use-last-session-history"
import { PreviousSessionChips, PreviousSessionDetail } from "./previous-session-chips"
import { RampUpMenu, RampUpPanel } from "./ramp-up-menu"
import { hasRampUp, type RampUp } from "@/lib/ramp-up"
import { countCompletedSets, logsBySetNumber, maxLoggedSet } from "@/lib/set-logs"
import { formatSetReps, isUnilateralExercise, repsPair } from "@/lib/unilateral"
import { RepsPairField, UnilateralField } from "./reps-pair-field"
import { MoodCheckinSheet, RoutineMoodBlock, moodFace, type MoodCheckin, type MoodPhase } from "./mood-checkin-sheet"
import {
  DragHandle, ReorderArrows, SupersetToggle, groupLabel, linkAccent, linkedGroupSize, linkRingClass, moveItem, newExerciseRowId, useExerciseReorder,
} from "./exercise-reorder"
import { useNow } from "@/lib/use-now"
import { useRefetchOnFocus } from "@/lib/use-refetch-on-focus"
import { coachSubscriptionFromUser } from "@/lib/subscription"


// ── Set-table layout ──────────────────────────────────────────────────────

/**
 * Column template shared by the set-table headers and rows
 * (serie · anterior · peso · reps · acciones).
 *
 * It used to be a flex row where the weight field was `flex-1`: the input ate
 * every spare pixel while reps sat at a fixed 48px and "anterior" was squeezed
 * into 44px. Two proportional tracks keep peso/reps equally wide — reps is as
 * easy to type in as weight — and the history track is `max-content`, so it
 * grows to fit the widest `102.5×12` on the table (and its own header) instead
 * of cutting the value with an ellipsis. The trailing 50/60px block matches the
 * two icon buttons of a completed row, which the old header under-reserved by 2px.
 */
const SET_TABLE_GRID =
  "grid min-w-0 grid-cols-[24px_minmax(42px,max-content)_minmax(0,1fr)_minmax(0,1fr)_50px] items-center gap-1 sm:grid-cols-[28px_minmax(48px,max-content)_minmax(0,1fr)_minmax(0,0.8fr)_60px] sm:gap-2"

/**
 * Same table with the two effort columns the exercise asked for (`track_rpe` /
 * `track_rir`). RPE and RIR are *per set* values, so they sit between reps and
 * the actions block — and the header, the rows and the superset tables all have
 * to use this exact template or the columns stop lining up.
 */
const SET_TABLE_GRID_INTENSITY =
  "grid min-w-0 grid-cols-[24px_minmax(40px,max-content)_minmax(0,1fr)_minmax(0,1fr)_38px_38px_50px] items-center gap-1 sm:grid-cols-[28px_minmax(44px,max-content)_minmax(0,1fr)_minmax(0,0.8fr)_46px_46px_60px] sm:gap-2"

/** Grid template of a set table that may or may not have effort columns. */
function setTableGrid(showEffort: boolean): string {
  return showEffort ? SET_TABLE_GRID_INTENSITY : SET_TABLE_GRID
}

/**
 * Header of the weight column, labelled with the load unit actually assigned to
 * the exercise (KG / PLACA / LIBRAS) instead of a generic "Peso". A plate-stack
 * load is a plate *count*, not a mass, so calling that column "Peso" while the
 * target line right above reads "20 Placas" is what makes a plates exercise get
 * logged as kilos; showing the real unit keeps the two rows consistent.
 */
function weightColumnLabel(exercise: Pick<ApiExercise, "weight_unit" | "weightUnit">, t: TranslationKeys): string {
  const unit = normalizeLoadUnit(exercise.weight_unit ?? exercise.weightUnit)
  if (unit === "plates") return t.workouts.weightColumnPlates
  if (unit === "lb") return t.workouts.weightColumnLb
  return t.workouts.weightColumnKg
}

/**
 * Header of the reps column.
 *
 * A unilateral exercise gets two inputs per set (`RepsPairField`), and the
 * `Izq` / `Der` markers used to ride inside every row's cell — an 8px label
 * plus the field, which made each unilateral row taller than a bilateral one
 * and squeezed the ✓ button. They are painted here instead, once per table,
 * under the "Reps" title: the inner `grid-cols-2 gap-1` mirrors the pair's own
 * template, so each letter sits over the box it names.
 */
function RepsColumnHeader({ unilateral }: { unilateral: boolean }) {
  const { t } = useT()

  if (!unilateral) {
    return <span className="truncate text-center">{t.workouts?.repsColumn || "Reps"}</span>
  }

  return (
    <span className="flex min-w-0 flex-col items-center leading-none">
      <span className="max-w-full truncate">{t.workouts?.repsColumn || "Reps"}</span>
      <span aria-hidden className="mt-0.5 grid w-full min-w-0 grid-cols-2 gap-1 text-[8px] text-[#666666]">
        <span className="truncate text-center">{t.workouts.repsLeft}</span>
        <span className="truncate text-center">{t.workouts.repsRight}</span>
      </span>
    </span>
  )
}

interface ApiSetLog {
  id: number
  set_number?: number
  setNumber?: number
  weight_used?: number
  weightUsed?: number
  reps_completed?: number
  repsCompleted?: number
  /** Per-side result of a unilateral set; `null` on a bilateral one. */
  reps_left?: number | null
  reps_right?: number | null
  repsLeft?: number | null
  repsRight?: number | null
  completed?: boolean
  is_completed?: boolean
  rpe?: number | null
  rir?: number | null
  duration?: number | null
  distance?: number | null
  calories?: number | null
}

interface ApiExercise {
  id: number
  name: string
  nameCanonical?: string
  exerciseLibraryId?: number | null
  exercise_library_id?: number | null
  sets: number
  reps: number
  target_weight?: number
  targetWeight?: number
  weight_unit?: string
  weightUnit?: string
  rest_time?: number
  restTime?: number
  notes?: string
  track_rpe?: boolean | number
  trackRpe?: boolean | number
  track_rir?: boolean | number
  trackRir?: boolean | number
  is_cardio?: boolean | number
  isCardio?: boolean | number
  /** Trained one side at a time; the target pair lives in `reps_left/right`. */
  is_unilateral?: boolean | number
  isUnilateral?: boolean | number
  reps_left?: number | null
  reps_right?: number | null
  repsLeft?: number | null
  repsRight?: number | null
  rpe?: number | null
  rir?: number | null
  targetDistance?: number
  targetDuration?: number
  exerciseOrder?: number
  /**
   * Warm-up ramp suggested by the API (`utils/ramp-up.js`): derived per request
   * from the prescription and the trainee's last session, never persisted.
   * Absent on older payloads, `null` when there is nothing to suggest.
   */
  rampUp?: RampUp | null
  logs?: ApiSetLog[]
}

interface ApiWorkout {
  id: number
  name: string
  description?: string
  scheduledDate: string
  status: "pending" | "assigned" | "completed"
  coach_id?: number
  coachId?: number
  trainee_id?: number
  traineeId?: number
  /** Names resolved server-side by `getWorkoutPlanById` (snake_case kept for older payloads). */
  traineeName?: string | null
  trainee_name?: string | null
  coachName?: string | null
  coach_name?: string | null
  is_shared?: number | boolean
  exercises?: ApiExercise[]
}

// ── Internal display types ────────────────────────────────────────────────

interface DisplayExercise {
  id: string
  name: string
  sets: number
  reps: number
  weight: number
  notes?: string
}

export interface DisplayWorkout {
  id: number
  name: string
  description?: string
  scheduledDate: Date
  exercises: DisplayExercise[]
  status: "completed" | "assigned" | "pending"
  isCoachAssigned: boolean
  isCoOp: boolean
  /**
   * Name of the trainee the session belongs to, when the caller already knows it
   * (agenda rows). Purely a placeholder for the sheet header: the plan detail
   * carries the authoritative `traineeName`.
   */
  ownerName?: string
  /**
   * Trainee id when the caller already knows it (agenda rows), so the sheet can
   * tell whether the session is yours before `GET /workout-plans/:id` lands —
   * otherwise the header would briefly title itself with your own name.
   */
  ownerId?: number
}

function apiToDisplay(w: ApiWorkout, currentUserId?: number): DisplayWorkout {
  const userId = currentUserId ?? 0
  return {
    id: w.id,
    name: w.name,
    description: w.description,
    scheduledDate: parseISO(w.scheduledDate),
    exercises: (w.exercises ?? []).map((ex, i) => ({
      id: String(ex.id ?? i),
      name: ex.name,
      sets: ex.sets,
      reps: ex.reps,
      weight: ex.target_weight ?? ex.targetWeight ?? 0,
      notes: ex.notes,
    })),
    status: ((w.status ?? "pending").toLowerCase()) as DisplayWorkout["status"],
    isCoachAssigned: !!(w.coach_id || w.coachId) && w.coach_id !== userId,
    isCoOp: w.is_shared === 1 || w.is_shared === true,
    ownerName: w.traineeName ?? w.trainee_name ?? undefined,
    ownerId: w.trainee_id ?? w.traineeId,
  }
}

/**
 * Adapts one row of `GET /agenda/today` to the shape `WorkoutDetailSheet` needs.
 *
 * The dashboard agenda is a shortcut to the workout itself, so tapping a row
 * must open *that* plan instead of a trainee profile. Only the header fields
 * matter here: the sheet fetches the exercises on its own with
 * `GET /workout-plans/:id`, a route `loadWorkoutPlan` allows for the plan's
 * coach, its trainee and any coach linked to that trainee — and the agenda is
 * scoped to exactly those rows (`coach_trainee` for coaches, own plans for a
 * trainee, plus a coach's own routine since `trainee_id = coach_id`), so the
 * fetch always has authorization to succeed.
 *
 * `ownerId` is what makes the sheet open a trainee's routine as a *review*: the
 * coach reads it first and only writes after pressing *Registrar series* there.
 */
export function displayWorkoutFromAgenda(workout: AgendaWorkout): DisplayWorkout {
  const status = normalizeWorkoutStatus(workout.status)
  return {
    id: Number(workout.id),
    name: workout.name,
    scheduledDate: parseISO(workout.scheduledDate),
    exercises: [],
    status: status === "completed" ? "completed" : status === "assigned" ? "assigned" : "pending",
    isCoachAssigned: !!workout.isCoachAssigned,
    isCoOp: !!workout.isShared,
    ownerName: workout.traineeName || undefined,
    ownerId: workout.traineeId ? Number(workout.traineeId) : undefined,
  }
}

/**
 * Adapts a workout notification (`workout_completed`, `workout_assigned`) to the
 * shape `WorkoutDetailSheet` needs, so clicking the row opens that session
 * instead of dumping the user on the notifications list.
 *
 * Only the id is reliable: the row stores the plan id in `related_id` and the
 * name as a notification param. The date is unknown until the sheet fetches the
 * plan, so it is left invalid and the header falls back to `rawDetail` (see
 * `WorkoutDetailSheet`) rather than printing "Invalid Date".
 */
export function displayWorkoutFromNotification(n: RawNotification): DisplayWorkout | null {
  const target = getNotificationTarget(n)
  if (target.kind !== "workout") return null
  return {
    id: target.workoutId,
    name: target.name ?? "",
    scheduledDate: new Date(NaN),
    exercises: [],
    status: "pending",
    isCoachAssigned: true,
    isCoOp: false,
  }
}

// ── Date grouping ─────────────────────────────────────────────────────────

function dayStart(d: Date) {
  const c = new Date(d); c.setHours(0, 0, 0, 0); return c
}

function getDateGroup(date: Date, t: TranslationKeys, locale: Locale): { label: string; sortKey: number } {
  const today = dayStart(new Date())
  const d = dayStart(date)
  const diffDays = Math.round((today.getTime() - d.getTime()) / 86400000)

  if (diffDays === -1) return { label: t.workouts.tomorrow, sortKey: -1 }
  if (diffDays < -1)   return { label: format(date, "EEEE, MMM d", { locale }), sortKey: diffDays }
  if (diffDays === 0)  return { label: t.workouts.today,     sortKey: 0 }
  if (diffDays === 1)  return { label: t.workouts.yesterday, sortKey: 1 }
  if (diffDays < 7)    return { label: format(date, "EEEE", { locale }), sortKey: diffDays }
  // Older than a week: actual date
  return {
    label: format(date, "EEEE, MMM d, yyyy", { locale }),
    sortKey: diffDays,
  }
}

function groupByDate(workouts: DisplayWorkout[], t: TranslationKeys, locale: Locale): { label: string; sortKey: number; items: DisplayWorkout[] }[] {
  const map = new Map<string, { label: string; sortKey: number; items: DisplayWorkout[] }>()
  workouts.forEach((w) => {
    const { label, sortKey } = getDateGroup(w.scheduledDate, t, locale)
    if (!map.has(label)) map.set(label, { label, sortKey, items: [] })
    map.get(label)!.items.push(w)
  })
  return Array.from(map.values()).sort((a, b) => a.sortKey - b.sortKey)
}

// Locale used by every date rendered in this view (headers, cards, calendar).
function useDateLocale(): Locale {
  const { language } = useLanguage()
  return language === "es" ? dateFnsEs : dateFnsEnUS
}

type StatusLabelKey = "statusCompleted" | "statusAssigned" | "statusPending"

const statusConfig: Record<string, { bg: string; color: string; labelKey: StatusLabelKey }> = {
  completed: { bg: "rgba(0,255,136,0.15)", color: "#00ff88", labelKey: "statusCompleted" },
  assigned:  { bg: "rgba(255,215,0,0.15)",  color: "#ffd700", labelKey: "statusAssigned"  },
  pending:   { bg: "rgba(136,136,136,0.15)", color: "#888888", labelKey: "statusPending"  },
}

const fallbackStatus: { bg: string; color: string; labelKey: StatusLabelKey } = {
  bg: "rgba(136,136,136,0.15)", color: "#888888", labelKey: "statusPending",
}

function getStatusConfig(status: string) {
  return statusConfig[status?.toLowerCase()] ?? fallbackStatus
}

// ── Stat Card ─────────────────────────────────────────────────────────────

function StatCard({ label, value, icon, color, active, onClick }: {
  label: string; value: number; icon: React.ReactNode; color: string
  active?: boolean; onClick?: () => void
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "flex items-center gap-4 rounded-2xl border px-5 py-4 text-left transition-all",
        active ? "border-[color:var(--c)] bg-[color:var(--c)]/10" : "border-white/[0.08] bg-[#161b22] hover:border-white/[0.15]"
      )}
      style={{ "--c": color } as React.CSSProperties}
    >
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl" style={{ backgroundColor: `${color}18`, color }}>
        {icon}
      </div>
      <div>
        <p className="text-2xl font-bold text-white">{value}</p>
        <p className="text-xs text-[#555555]">{label}</p>
      </div>
    </button>
  )
}

// ── Workout Card ──────────────────────────────────────────────────────────

function WorkoutCard({ workout, onClick, onDelete, onAssign, isExpired }: {
  workout: DisplayWorkout
  onClick: () => void
  onDelete: (id: number) => void
  onAssign: (id: number) => void
  isExpired?: boolean
}) {
  const { t } = useT()
  const dateLocale = useDateLocale()
  const [hovered, setHovered] = useState(false)
  const sc = getStatusConfig(workout.status)

  let wrapperStyle: React.CSSProperties = {}
  let borderClass = "border border-white/[0.08]"
  if (workout.isCoOp) {
    wrapperStyle = { background: "linear-gradient(135deg,#ff4444,#00ffff)", padding: "2px", borderRadius: "16px" }
    borderClass = ""
  } else if (workout.isCoachAssigned && workout.status !== "completed") {
    // Yellow outline only for pending/assigned workouts from a coach — not for completed ones
    wrapperStyle = { background: "linear-gradient(135deg,#FFC107,#FFA000)", padding: "2px", borderRadius: "16px" }
    borderClass = ""
  }

  const inner = (
    <div
      className={cn("relative flex cursor-pointer items-center justify-between rounded-2xl bg-[#161b22] p-4 transition-all overflow-hidden", borderClass, hovered && !workout.isCoOp && !workout.isCoachAssigned && "bg-[#1c2128]")}
      style={workout.isCoOp || workout.isCoachAssigned ? { borderRadius: "14px" } : {}}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onClick={isExpired ? () => alert(t.workouts.expiredAlert) : onClick}
    >
      {isExpired && (
        <div className="absolute inset-0 z-10 flex items-center justify-center bg-black/50 backdrop-blur-sm">
          <Lock className="h-6 w-6 text-white/70" />
        </div>
      )}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <h3 className="truncate font-bold text-white">{workout.name}</h3>
          {workout.isCoOp && <span className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold" style={{ backgroundColor: "rgba(255,68,68,0.15)", color: "#ff4444" }}>{t.workouts.coOp}</span>}
        </div>
        <p className="mt-0.5 text-sm text-[#888888]">{format(workout.scheduledDate, "MMM d, yyyy", { locale: dateLocale })}</p>
        <p className="mt-0.5 text-xs text-[#555555]">{workout.exercises.length} {workout.exercises.length === 1 ? t.workouts.exercise : t.workouts.exercises}</p>
      </div>
      <div className="flex items-center gap-2">
        <span className="rounded px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider" style={{ backgroundColor: sc.bg, color: sc.color }}>{t.workouts[sc.labelKey]}</span>
        {hovered && (
          <>
            <button onClick={(e) => { e.stopPropagation(); onAssign(workout.id) }} title={t.workouts.assignTo} className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#00ffff]/10 text-[#00ffff] hover:bg-[#00ffff]/20"><UserPlus className="h-4 w-4" /></button>
            <button onClick={(e) => { e.stopPropagation(); onDelete(workout.id) }} title={t.common.delete} className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#ff4444]/10 text-[#ff4444] hover:bg-[#ff4444]/20"><Trash2 className="h-4 w-4" /></button>
          </>
        )}
        <ChevronRight className="h-4 w-4 shrink-0 text-[#555555]" />
      </div>
    </div>
  )

  const hasGradientBorder = workout.isCoOp || (workout.isCoachAssigned && workout.status !== "completed")
  return hasGradientBorder ? <div style={wrapperStyle}>{inner}</div> : inner
}



// ── Set log row (interactive) ─────────────────────────────────────────────

/**
 * The "Anterior" cell: what this same set moved in the previous session and,
 * under it, the effort it was reported with (RPE/RIR), painted with the shared
 * scale.
 *
 * Three short lines instead of the old single line: the track is `max-content` in
 * a seven-column template, so stacking is what keeps `RPE 8` from squeezing peso
 * and reps out of a 360px phone. A session logged without effort prints only the
 * load, and a set with no history keeps the old grey dash.
 */
function AnteriorCell({ load, rpe, rir, tone = "#00ffff" }: {
  /** Compact `62.5×12`, already formatted; missing when there is no history. */
  load?: string
  rpe?: number | null
  rir?: number | null
  /** Colour of the load line: cyan with history, grey while the set is editable. */
  tone?: string
}) {
  const { t } = useT()
  return (
    <span className="flex min-w-0 flex-col items-center justify-center gap-0.5 text-center text-[10px] font-bold leading-tight tabular-nums">
      <span className="whitespace-normal break-words" style={{ color: load ? tone : "#444444" }}>
        {load ?? "—"}
      </span>
      {rpe != null && (
        <span className="text-[8px]" style={{ color: rpeColor(rpe) ?? "#555555" }}>
          {t.workouts.rpeLabel} {formatEffort("rpe", rpe)}
        </span>
      )}
      {rir != null && (
        <span className="text-[8px]" style={{ color: rirColor(rir) ?? "#555555" }}>
          {t.workouts.rirLabel} {formatEffort("rir", rir)}
        </span>
      )}
    </span>
  )
}

function SetLogRow({ setNumber, log, exercise, workoutId, onRefresh, previous, readOnly = false }: {
  setNumber: number
  log: ApiSetLog | undefined
  exercise: ApiExercise
  workoutId: number
  onRefresh: () => void
  /** The exercise's previous session: the load, effort and popup of this set. */
  previous?: PreviousSession
  /** The viewer cannot write this session (not its trainee and not a coach). */
  readOnly?: boolean
}) {
  const isDone = !!(log?.completed || log?.is_completed)
  const { t } = useT()
  // One side at a time: this row logs and displays a pair instead of one count.
  const unilateral = isUnilateralExercise(exercise)
  // Target of each side, falling back to `reps` for a plan saved before 019.
  const targetPair = repsPair({
    reps: exercise.reps,
    reps_left: exercise.reps_left ?? exercise.repsLeft,
    reps_right: exercise.reps_right ?? exercise.repsRight,
  })
  // The same set, last session: its load (the "Anterior" value) and the effort it
  // was reported with, both out of the session the caller already fetched — no
  // second request and no second grouping rule.
  const prevSet = previous?.sets.find(set => set.setNumber === setNumber)
  const lastHistory = prevSet
    ? `${formatDecimal(prevSet.weight)}×${formatSetReps(prevSet)}`
    : undefined
  // All three variants of this row paint the same cell, so it is built once: the
  // load on top, the previous effort under it, and the whole popup — tapping any
  // "Anterior" cell opens the session that value came from.
  const anteriorCell = (tone?: string) => (
    <PreviousSessionDetail
      exerciseName={exercise.name}
      date={previous?.date ?? null}
      sets={previous?.sets ?? []}
      weightUnit={exercise.weight_unit ?? exercise.weightUnit}
      triggerClassName="min-w-0 rounded px-0.5 py-0.5 transition-colors hover:bg-white/[0.05] active:bg-white/[0.08]"
    >
      <AnteriorCell load={lastHistory} rpe={prevSet?.rpe} rir={prevSet?.rir} tone={tone} />
    </PreviousSessionDetail>
  )
  const weightUnit = exercise.weight_unit ?? exercise.weightUnit
  const weightLabel = weightColumnLabel(exercise, t)
  // Effort columns exist only when the plan asked the trainee for them.
  const showRpe = !!Number(exercise.track_rpe ?? exercise.trackRpe ?? 0)
  const showRir = !!Number(exercise.track_rir ?? exercise.trackRir ?? 0)
  const showEffort = showRpe || showRir
  const grid = setTableGrid(showEffort)
  const [editing, setEditing] = useState(false)
  // Numeric state, not the raw input string: `NumberField` keeps its own text
  // draft while typing, so "2." is never collapsed to "2" and `parseFloat("")`
  // can no longer silently turn a decimal attempt into 0.
  const [weight, setWeight] = useState(0)
  const [reps, setReps] = useState(0)
  // Per-side counts of a unilateral set, mirroring `reps`.
  const [repsLeft, setRepsLeft] = useState(0)
  const [repsRight, setRepsRight] = useState(0)
  // Actual effort of this set, seeded from the log and falling back to the
  // exercise's target so the trainee only has to nudge a number that is already
  // in the right ballpark.
  const [rpe, setRpe] = useState(DEFAULT_RPE)
  const [rir, setRir] = useState(DEFAULT_RIR)
  const [saving, setSaving] = useState(false)

  // Track whether the user has manually edited either input.
  // If they have, we should NOT overwrite their in-progress values
  // when a sibling set is saved and triggers a parent refresh.
  const userEdited = useRef(false)
  // Track the log id so we know when THIS specific set transitions from
  // unsaved → saved (i.e. log.id appears or completed flips). In that
  // case we DO want to sync back to server values.
  const prevLogId = useRef<number | undefined>(log?.id)
  const prevIsDone = useRef(isDone)

  // Initialize on first mount
  useEffect(() => {
    const logWeight = log?.weight_used ?? log?.weightUsed
    const logReps   = log?.reps_completed ?? log?.repsCompleted
    const loggedPair = log ? repsPair(log) : null
    setWeight(logWeight != null ? toFiniteNumber(logWeight) : toFiniteNumber(exercise.target_weight ?? exercise.targetWeight))
    setReps(logReps != null ? toFiniteNumber(logReps) : toFiniteNumber(exercise.reps))
    setRepsLeft(loggedPair?.left ?? targetPair.left ?? 0)
    setRepsRight(loggedPair?.right ?? targetPair.right ?? 0)
    setRpe(log?.rpe != null ? toFiniteNumber(log.rpe) : toFiniteNumber(exercise.rpe ?? DEFAULT_RPE))
    setRir(log?.rir != null ? toFiniteNumber(log.rir) : toFiniteNumber(exercise.rir ?? DEFAULT_RIR))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // On subsequent renders, only sync if:
  //   (a) the user hasn't touched the inputs yet, OR
  //   (b) THIS set just completed (log.id appeared or isDone flipped true)
  //       meaning the save was for this row — show confirmed server values
  useEffect(() => {
    const justCompleted = (!prevIsDone.current && isDone) || (prevLogId.current !== log?.id && log?.id != null)
    prevLogId.current = log?.id
    prevIsDone.current = isDone

    if (!userEdited.current || justCompleted) {
      const logWeight = log?.weight_used ?? log?.weightUsed
      const logReps   = log?.reps_completed ?? log?.repsCompleted
      const loggedPair = log ? repsPair(log) : null
      setWeight(logWeight != null ? toFiniteNumber(logWeight) : toFiniteNumber(exercise.target_weight ?? exercise.targetWeight))
      setReps(logReps != null ? toFiniteNumber(logReps) : toFiniteNumber(exercise.reps))
      setRepsLeft(loggedPair?.left ?? targetPair.left ?? 0)
      setRepsRight(loggedPair?.right ?? targetPair.right ?? 0)
      setRpe(log?.rpe != null ? toFiniteNumber(log.rpe) : toFiniteNumber(exercise.rpe ?? DEFAULT_RPE))
      setRir(log?.rir != null ? toFiniteNumber(log.rir) : toFiniteNumber(exercise.rir ?? DEFAULT_RIR))
      if (justCompleted) userEdited.current = false // reset dirty flag after confirmed save
    }
  }, [log, exercise, isDone]) // eslint-disable-line react-hooks/exhaustive-deps

  const handleLog = async () => {
    setSaving(true)
    try {
      const payload = {
        setNumber,
        // Exactly what the field shows: 62.5 stays 62.5 all the way to
        // DECIMAL(10, 2). Reps are a count, so they get truncated.
        weightUsed: weight,
        // A unilateral set sends both sides; `repsCompleted` is the lower one
        // (the API derives it the same way) so a legacy reader never overstates
        // the weak side.
        ...(unilateral
          ? {
              repsLeft: Math.round(repsLeft),
              repsRight: Math.round(repsRight),
              repsCompleted: Math.min(Math.round(repsLeft), Math.round(repsRight)),
            }
          : { repsCompleted: Math.round(reps) }),
        weightUnit: exercise.weightUnit ?? exercise.weight_unit ?? "kg",
        // Actual effort of the set. Only sent for the columns the plan tracks,
        // so turning RPE off in the prescription clears it on the next save.
        // `Math.round` leaves the RIR failure sentinel (-1) untouched.
        rpe: showRpe ? Math.round(rpe) : null,
        rir: showRir ? Math.round(rir) : null,
        completed: true,
      }
      if (log?.id) {
        await apiFetch(`/workout-plans/${workoutId}/exercises/${exercise.id}/logs/${log.id}`, {
          method: "PUT", body: JSON.stringify(payload),
        })
      } else {
        await apiFetch(`/workout-plans/${workoutId}/exercises/${exercise.id}/logs`, {
          method: "POST", body: JSON.stringify(payload),
        })
      }
      onRefresh()
      setEditing(false)
    } catch (e) {
      alert(e instanceof Error ? e.message : "Failed to log set")
    } finally {
      setSaving(false)
    }
  }

  const handleUncheck = async () => {
    if (!log?.id) return
    setSaving(true)
    try {
      await apiFetch(`/workout-plans/${workoutId}/exercises/${exercise.id}/logs/${log.id}`, { method: "DELETE" })
      onRefresh()
      setEditing(false)
    } catch (e) {
      alert(e instanceof Error ? e.message : "Failed to uncheck set")
    } finally {
      setSaving(false)
    }
  }

  // Spectator row: an admin — the only role that can read a plan it is neither
  // the trainee nor the coach of — sees the logged values but no inputs and no
  // actions. The API rejects the writes anyway (`requireSessionWriter`); this
  // only keeps the UI from offering them.
  if (readOnly) {
    const roWeight = log?.weight_used ?? log?.weightUsed
    const roReps = formatSetReps(log)
    const roWeightCell = roWeight == null
      ? "—"
      : isPlatesUnit(weightUnit) ? formatDecimal(roWeight) : formatLoad(roWeight, weightUnit, t.workouts.loadPlates)
    return (
      <div className={cn(grid, "rounded-lg px-2 py-2 sm:px-3")} style={{ backgroundColor: isDone ? "rgba(0,255,136,0.06)" : "rgba(255,255,255,0.03)" }}>
        <span className="truncate text-sm font-bold" style={{ color: isDone ? "#00ff88" : "#888888" }}>{setNumber}</span>
        {anteriorCell()}
        <span className="truncate text-center text-sm font-medium text-white" title={roWeight != null ? formatLoad(roWeight, weightUnit, t.workouts.loadPlates) : undefined}>{roWeightCell}</span>
        <span className="truncate text-center text-sm font-medium text-white">{roReps}</span>
        {showRpe && (
          <span className="truncate text-center text-sm font-bold tabular-nums" style={{ color: rpeColor(log?.rpe) ?? "#555555" }}>
            {formatEffort("rpe", log?.rpe)}
          </span>
        )}
        {showRir && (
          <span className="truncate text-center text-sm font-bold tabular-nums" style={{ color: rirColor(log?.rir) ?? "#555555" }}>
            {formatEffort("rir", log?.rir)}
          </span>
        )}
        <span aria-hidden />
      </div>
    )
  }

  // Completed, read-only row
  if (isDone && !editing) {
    const w = log?.weight_used ?? log?.weightUsed
    const r = formatSetReps(log)
    // Plates are already announced by the column header ("Placas"), so the
    // cell keeps just the count and never truncates inside its narrow track.
    const weightCell = w == null
      ? "—"
      : isPlatesUnit(weightUnit) ? formatDecimal(w) : formatLoad(w, weightUnit, t.workouts.loadPlates)
    return (
      <div className={cn(grid, "rounded-lg px-2 py-2 sm:px-3")} style={{ backgroundColor: "rgba(0,255,136,0.06)" }}>
        <span className="truncate text-sm font-bold text-[#00ff88]">{setNumber}</span>
        {anteriorCell()}
        <span className="truncate text-center text-sm font-medium text-white" title={w != null ? formatLoad(w, weightUnit, t.workouts.loadPlates) : undefined}>{weightCell}</span>
        <span className="truncate text-center text-sm font-medium text-white">{r}</span>
        {showRpe && (
          <span className="truncate text-center text-sm font-bold tabular-nums" style={{ color: rpeColor(log?.rpe) ?? "#555555" }}>
            {formatEffort("rpe", log?.rpe)}
          </span>
        )}
        {showRir && (
          <span className="truncate text-center text-sm font-bold tabular-nums" style={{ color: rirColor(log?.rir) ?? "#555555" }}>
            {formatEffort("rir", log?.rir)}
          </span>
        )}
        <div className="flex items-center justify-end gap-0.5 sm:gap-1">
          <button onClick={() => setEditing(true)} className="flex h-6 w-6 items-center justify-center rounded text-[#555555] transition-colors hover:text-[#00ffff]" title={t.workouts.editSet}>
            <Pencil className="h-3 w-3" />
          </button>
          <button onClick={handleUncheck} disabled={saving} className="flex h-6 w-6 items-center justify-center rounded text-[#555555] transition-colors hover:text-[#ff4444]" title={t.workouts.uncheckSet}>
            {saving ? <Loader2 className="h-3 w-3 animate-spin" /> : <RotateCcw className="h-3 w-3" />}
          </button>
        </div>
      </div>
    )
  }

  // Editable row (pending or editing a completed set)
  return (
    <div className={cn(grid, "rounded-lg px-2 py-1.5 sm:px-3")} style={{ backgroundColor: "rgba(255,255,255,0.03)" }}>
      <span className="truncate text-sm font-bold text-[#888888]">{setNumber}</span>
      {anteriorCell("#555555")}
      <NumberField
        value={weight}
        onChange={(next) => { userEdited.current = true; setWeight(next) }}
        decimal
        maxDecimals={2}
        min={0}
        placeholder={formatDecimal(exercise.target_weight ?? exercise.targetWeight)}
        aria-label={`${t.workouts.weightColumn}: ${weightLabel}`}
        className="min-w-0 px-1.5 py-1.5 text-center text-sm"
      />
      {unilateral ? (
        <RepsPairField
          compact
          left={repsLeft}
          right={repsRight}
          onChange={(side, next) => {
            userEdited.current = true
            if (side === "left") setRepsLeft(next)
            else setRepsRight(next)
          }}
          // Same vertical padding as the weight field, so the row keeps one
          // height whatever the mode; only the font shrinks to fit 3 digits in
          // the half-track the pair gets.
          inputClassName="px-0.5 py-1.5 text-center"
          // The table header names the two sides (`RepsColumnHeader`); a label
          // here would add a line to every unilateral row and shrink the ✓.
          labelPlacement="none"
        />
      ) : (
        <NumberField
          value={reps}
          onChange={(next) => { userEdited.current = true; setReps(next) }}
          decimal={false}
          min={0}
          placeholder={exercise.reps != null ? String(exercise.reps) : ""}
          aria-label={t.workouts.repsColumn}
          className="min-w-0 px-1.5 py-1.5 text-center text-sm"
        />
      )}
      {showRpe && (
        <EffortPicker
          kind="rpe"
          value={rpe}
          onChange={(next) => { userEdited.current = true; setRpe(next) }}
          ariaLabel={t.workouts.rpeLabel}
          className="min-w-0 w-full"
        />
      )}
      {showRir && (
        <EffortPicker
          kind="rir"
          value={rir}
          onChange={(next) => { userEdited.current = true; setRir(next) }}
          allowFailure
          ariaLabel={t.workouts.rirLabel}
          className="min-w-0 w-full"
        />
      )}
      <div className="flex items-center justify-end gap-0.5 sm:gap-1">
        {editing && (
          <button onClick={() => setEditing(false)} className="flex h-6 w-6 items-center justify-center rounded text-[#555555] hover:text-white sm:h-7 sm:w-7">
            <X className="h-3.5 w-3.5" />
          </button>
        )}
        <button
          onClick={handleLog}
          // 0 kg is a valid log (bodyweight work), 0 reps is not: the old
          // `!weight` check only worked because the state was the string "0".
          // A unilateral set needs a number on both sides to mean anything.
          disabled={saving || (unilateral ? repsLeft <= 0 || repsRight <= 0 : reps <= 0)}
          className="flex h-6 w-6 items-center justify-center rounded-full bg-[#00ffff] text-black transition-opacity disabled:opacity-40 sm:h-7 sm:w-7"
          title={t.workouts.logSet}
        >
          {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
        </button>
      </div>
    </div>
  )
}

function ExerciseNotesPanel({ exercise, workoutId, coachId, traineeId, onRefresh }: {
  exercise: ApiExercise
  workoutId: number
  coachId?: number
  traineeId?: number
  onRefresh: () => void
}) {
  const { t } = useT()
  const user = getUserInfo()
  const [composerOpen, setComposerOpen] = useState(false)
  const [draft, setDraft] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const notes = parseExerciseNotes(exercise.notes)
  const canAddNote = user?.role === "coach" || user?.role === "trainee"

  const handleSave = async () => {
    const text = draft.trim()
    if (!text || !user?.id || !canAddNote) return

    const role = user.role === "coach" ? "coach" : "trainee"
    const nextNote: ExerciseNoteEntry = {
      userId: user.id,
      userName: role === "coach" ? "Coach" : user.name || t.workouts.trainee,
      authorName: user.name || undefined,
      role,
      text,
      createdAt: new Date().toISOString(),
    }

    setSaving(true)
    setError("")
    try {
      await apiFetch(`/workout-plans/${workoutId}/exercises/${exercise.id}`, {
        method: "PUT",
        body: JSON.stringify({ notes: JSON.stringify([...notes, nextNote]) }),
      })
      setDraft("")
      setComposerOpen(false)
      onRefresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : t.workouts.noteSaveError)
    } finally {
      setSaving(false)
    }
  }

  const getAuthor = (note: ExerciseNoteEntry) => {
    const role = note.role?.toLowerCase() || (
      note.userName === "Coach" || (coachId != null && String(note.userId) === String(coachId))
        ? "coach"
        : traineeId != null && String(note.userId) === String(traineeId)
          ? "trainee"
          : ""
    )
    if (role === "coach") return { label: t.workouts.coach, color: "#ffd700" }
    if (role === "trainee") return { label: t.workouts.trainee, color: "#a78bfa" }
    return { label: note.userName || t.workouts.note, color: "#a78bfa" }
  }

  return (
    <div className="mx-2 mb-3 rounded-lg border border-white/[0.06] bg-[#0a0a0f] p-3 sm:mx-3">
      <div className="mb-2 flex items-center justify-between gap-3">
        <p className="text-[10px] font-bold uppercase tracking-wider text-[#888888]">
          {t.workouts.exerciseNotes}{notes.length > 0 ? ` (${notes.length})` : ""}
        </p>
        {canAddNote && (
          <button
            type="button"
            onClick={() => { setError(""); setComposerOpen(value => !value) }}
            className="text-xs font-semibold text-[#00ffff] hover:text-white"
          >
            {composerOpen ? t.common.cancel : `+ ${t.workouts.addNote}`}
          </button>
        )}
      </div>

      {notes.length > 0 ? (
        <div className="space-y-2">
          {notes.map((note, index) => {
            const author = getAuthor(note)
            return (
              <div key={`${note.userId ?? "legacy"}-${note.createdAt ?? index}-${index}`} className="rounded-md border border-white/[0.04] bg-white/[0.025] p-2">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span className="text-[10px] font-bold" style={{ color: author.color }}>{author.label}</span>
                  {note.authorName && <span className="text-[10px] text-[#777777]">{note.authorName}</span>}
                  {note.createdAt && <span className="ml-auto text-[9px] text-[#555555]">{new Date(note.createdAt).toLocaleString()}</span>}
                </div>
                <p className="mt-1 whitespace-pre-wrap text-xs text-[#cccccc]">{note.text}</p>
              </div>
            )
          })}
        </div>
      ) : (
        <p className="text-xs text-[#555555]">{t.workouts.noExerciseNotes}</p>
      )}

      {composerOpen && (
        <div className="mt-3 space-y-2">
          <textarea
            value={draft}
            onChange={event => setDraft(event.target.value)}
            placeholder={user?.role === "coach" ? t.workouts.coachNotePlaceholder : t.workouts.traineeNotePlaceholder}
            rows={3}
            maxLength={2000}
            className="w-full resize-y rounded-lg border border-white/[0.08] bg-[#161b22] px-3 py-2 text-sm text-white placeholder:text-[#555555] focus:border-[#00ffff]/40 focus:outline-none"
          />
          {error && <p role="alert" className="text-xs text-[#ff7777]">{error}</p>}
          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleSave}
              disabled={!draft.trim() || saving}
              className="rounded-lg bg-[#00ffff] px-3 py-1.5 text-xs font-bold text-black disabled:cursor-not-allowed disabled:opacity-40"
            >
              {saving ? t.workouts.savingNote : t.workouts.saveNote}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

// ── Superset Section ───────────────────────────────────────────────────────

function SupersetRowWrapper({ setNum, log, exercise, workoutId, workoutDate, coachId, traineeId, onRefresh, readOnly = false, accent = "#00ffff", rampUp, rampUpOpen, onRampUpOpenChange }: {
  setNum: number
  log: ApiSetLog | undefined
  exercise: ApiExercise
  workoutId: number
  workoutDate?: string
  coachId?: number
  traineeId?: number
  onRefresh: () => void
  readOnly?: boolean
  /** Colour of the run this row belongs to: cyan bi-serie, red superset. */
  accent?: string
  /** Warm-up ramp suggestion for this member, straight from the API. */
  rampUp: RampUp | null
  /** Whether the suggestion strip is open. Owned by `SupersetSection` so the
   *  `⋮` of round 1 and its strip stay in sync across the remounts per round. */
  rampUpOpen: boolean
  onRampUpOpenChange: (open: boolean) => void
}) {
  // One request fills the "Anterior" cell of every set — load, effort and popup.
  const previous = usePreviousSessionLogs(exercise.name, workoutDate, traineeId)
  const isCardio = !!(exercise.is_cardio || exercise.isCardio)
  // Superset members carry their own effort flags, so each table decides.
  const showRpe = !!Number(exercise.track_rpe ?? exercise.trackRpe ?? 0)
  const showRir = !!Number(exercise.track_rir ?? exercise.trackRir ?? 0)
  const unilateral = isUnilateralExercise(exercise)
  const targetPair = repsPair({
    reps: exercise.reps,
    reps_left: exercise.reps_left ?? exercise.repsLeft,
    reps_right: exercise.reps_right ?? exercise.repsRight,
  })
  const { t } = useT()

  return (
    <div className="min-w-0 space-y-1.5 rounded-lg bg-black/10 p-2">
      <div className="mb-2 flex items-start gap-2 px-1">
        <div className="min-w-0 flex-1">
          <div className="flex items-start gap-2">
            <Dumbbell className="mt-0.5 h-3 w-3 shrink-0" style={{ color: accent }} />
            <p className="min-w-0 flex-1 break-words text-xs font-semibold text-white">{exercise.name}</p>
          </div>
          <p className="ml-5 text-[10px] text-[#888888]">
            {t.workouts?.target || "Target:"} {exercise.sets} {t.traineeDetail?.sets || "sets"} × {unilateral ? `${targetPair.left}/${targetPair.right}` : exercise.reps} {t.traineeDetail?.reps || "reps"}
            {(exercise.target_weight ?? exercise.targetWeight) != null && Number(exercise.target_weight ?? exercise.targetWeight) > 0 && ` @ ${formatLoad(exercise.target_weight ?? exercise.targetWeight, exercise.weight_unit ?? exercise.weightUnit, t.workouts.loadPlates)}`}
            {showRpe && exercise.rpe != null && (
              <span className="ml-1.5 font-bold" style={{ color: rpeColor(exercise.rpe) }}>RPE {exercise.rpe}</span>
            )}
            {showRir && exercise.rir != null && (
              <span className="ml-1.5 font-bold" style={{ color: rirColor(exercise.rir) }}>RIR {exercise.rir}</span>
            )}
          </p>
        </div>
        {setNum === 1 && (
          <div className="flex shrink-0 items-start gap-1.5">
            <RampUpMenu
              rampUp={rampUp}
              open={rampUpOpen}
              onToggle={() => onRampUpOpenChange(!rampUpOpen)}
              exerciseName={exercise.name}
            />
            <ExerciseReferenceButton exerciseName={exercise.name} targetUserId={traineeId} />
          </div>
        )}
      </div>

      {/* Warm-up ramp suggestion (opt-in through the ⋮ menu). Round 1 only, like
          the member header: it sits outside the set table, so the block's `x/y`
          and the logged sets never count a ramp-up row. */}
      {setNum === 1 && !isCardio && rampUpOpen && hasRampUp(rampUp) && (
        <RampUpPanel rampUp={rampUp} onClose={() => onRampUpOpenChange(false)} />
      )}

      <ExerciseNotesPanel exercise={exercise} workoutId={workoutId} coachId={coachId} traineeId={traineeId} onRefresh={onRefresh} />

      {!isCardio && (
        <div className={cn(setTableGrid(showRpe || showRir), "mb-1 px-2 py-0.5 text-[9px] font-bold uppercase tracking-normal text-[#888888] sm:px-3 sm:text-[10px] sm:tracking-wider")}>
          <span className="truncate">{t.workouts?.setColumn || "Set"}</span>
          <span className="truncate text-center">{t.workouts?.lastColumn || "Last"}</span>
          <span className="truncate text-center">{weightColumnLabel(exercise, t)}</span>
          <RepsColumnHeader unilateral={unilateral} />
          {showRpe && <span className="truncate text-center">{t.workouts.rpeLabel}</span>}
          {showRir && <span className="truncate text-center">{t.workouts.rirLabel}</span>}
          <span aria-hidden />
        </div>
      )}

      {isCardio ? (
         <div className="grid min-w-0 grid-cols-4 items-center gap-1 rounded-lg px-2 py-2 text-sm sm:px-3" style={{ backgroundColor: log?.completed || log?.is_completed ? "rgba(0,255,136,0.06)" : "rgba(255,255,255,0.03)" }}>
           <span className="min-w-0 truncate font-bold text-[#888]">{setNum}</span>
           <span className="min-w-0 truncate text-center text-white">{log?.duration != null ? `${(log.duration / 60).toFixed(1)}m` : "—"}</span>
           <span className="min-w-0 truncate text-center text-white">{log?.distance != null ? `${log.distance}km` : "—"}</span>
           <span className="min-w-0 truncate text-center text-white">{log?.calories != null ? `${log.calories}kcal` : "—"}</span>
         </div>
      ) : (
         <SetLogRow
           setNumber={setNum}
           log={log}
           exercise={exercise}
           workoutId={workoutId}
           onRefresh={onRefresh}
           previous={previous}
           readOnly={readOnly}
         />
      )}
    </div>
  )
}

function SupersetSection({ exercises, index, workoutId, workoutDate, coachId, traineeId, onRefresh, readOnly = false }: {
  exercises: ApiExercise[]
  index: number
  workoutId: number
  workoutDate?: string
  coachId?: number
  traineeId?: number
  onRefresh: () => void
  readOnly?: boolean
}) {
  const { t } = useT()

  // Open suggestion strips, keyed by exercise id. The state lives here because
  // the `⋮` and the strip render on round 1 only, while each round mounts its
  // own `SupersetRowWrapper`.
  const [openRampUps, setOpenRampUps] = useState<Record<number, boolean>>({})

  let maxSets = 0
  let totalCompleted = 0
  let totalRows = 0

  // Rows are counted by set number, never by `logs.length`: a duplicated log row
  // would otherwise invent a series that does not exist (see `lib/set-logs`).
  const setLogsByExercise = new Map<number, Map<number, ApiSetLog>>()

  for (const ex of exercises) {
    const rowCount = Math.max(ex.sets ?? 1, maxLoggedSet(ex.logs))
    setLogsByExercise.set(ex.id, logsBySetNumber(ex.logs))
    if (rowCount > maxSets) maxSets = rowCount
    totalRows += rowCount
    totalCompleted += countCompletedSets(ex.logs, rowCount)
  }

  // A run of two is a bi-serie (cyan); three or more is a superset (red), and
  // the whole block — frame, header, connector — wears that colour.
  const accent = linkAccent(exercises.length)

  return (
    <div className="min-w-0 overflow-hidden rounded-xl border bg-[#161b22]" style={{ borderColor: `${accent}33` }}>
      <div className="flex items-center justify-between border-b px-3 py-2 sm:px-4"
        style={{ borderBottomColor: `${accent}1a`, backgroundImage: `linear-gradient(to right, ${accent}1a, transparent)` }}>
        <div className="flex items-center gap-2">
          <Zap className="h-4 w-4" style={{ color: accent }} />
          <span className="text-xs font-bold uppercase tracking-wider" style={{ color: accent }}>{groupLabel(exercises.length, t.programs)}</span>
        </div>
        <span className="shrink-0 text-xs font-semibold" style={{ color: totalCompleted === totalRows && totalRows > 0 ? "#00ff88" : totalCompleted > 0 ? "#ffd700" : "#555555" }}>
          {totalCompleted}/{totalRows}
        </span>
      </div>

      <div className="space-y-4 p-1.5 sm:p-3">
        {Array.from({ length: maxSets }, (_, i) => i + 1).map(setNum => (
          <div key={setNum} className="relative min-w-0 rounded-xl border border-white/[0.05] bg-black/20 p-1.5 sm:p-3">
            <p className="text-[10px] font-bold text-[#888] mb-2 uppercase tracking-widest">{t.workouts.roundLabel.replace("{round}", String(setNum))}</p>
            <div className="space-y-3 relative">
              <div className="absolute left-[11px] top-[24px] bottom-[24px] w-[1px]" style={{ backgroundColor: `${accent}33` }} />
              {exercises.map((ex) => {
                const log = setLogsByExercise.get(ex.id)?.get(setNum)
                return (
                  <SupersetRowWrapper
                    key={ex.id}
                    setNum={setNum}
                    log={log}
                    exercise={ex}
                    workoutId={workoutId}
                    workoutDate={workoutDate}
                    coachId={coachId}
                    traineeId={traineeId}
                    onRefresh={onRefresh}
                    readOnly={readOnly}
                    accent={accent}
                    rampUp={ex.rampUp ?? null}
                    rampUpOpen={Boolean(openRampUps[ex.id])}
                    onRampUpOpenChange={(open) => setOpenRampUps(prev => ({ ...prev, [ex.id]: open }))}
                  />
                )
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

// ── Exercise set section ───────────────────────────────────────────────────

function ExerciseSetSection({ exercise, workoutId, workoutDate, coachId, traineeId, onRefresh, readOnly = false }: {
  exercise: ApiExercise
  workoutId: number
  workoutDate?: string
  coachId?: number
  traineeId?: number
  onRefresh: () => void
  readOnly?: boolean
}) {
  // One row per set number. A duplicated log row (two rows for set 3) collapses
  // into the set it belongs to instead of adding an empty fourth series.
  const logsBySet = logsBySetNumber(exercise.logs)
  const rowCount = Math.max(exercise.sets ?? 1, maxLoggedSet(exercise.logs))
  const completedCount = countCompletedSets(exercise.logs, rowCount)
  const targetWeight = exercise.target_weight ?? exercise.targetWeight
  const isCardio = !!(exercise.is_cardio || exercise.isCardio)
  // The suggestion panel is opt-in and starts hidden on every open (no storage):
  // it is a warm-up helper, not part of the prescription, and it never adds a
  // row to this table or to the `3/4` counter.
  const [showRampUp, setShowRampUp] = useState(false)
  const rampUp = exercise.rampUp ?? null
  // One request fills the "Anterior" cell of every set — load, effort and popup.
  const previous = usePreviousSessionLogs(exercise.name, workoutDate, traineeId)
  const { t } = useT()
  const isComplete = completedCount === rowCount && rowCount > 0
  // Only exercises whose plan asked for effort get the extra columns.
  const showRpe = !!Number(exercise.track_rpe ?? exercise.trackRpe ?? 0)
  const showRir = !!Number(exercise.track_rir ?? exercise.trackRir ?? 0)
  const unilateral = isUnilateralExercise(exercise)
  const targetPair = repsPair({
    reps: exercise.reps,
    reps_left: exercise.reps_left ?? exercise.repsLeft,
    reps_right: exercise.reps_right ?? exercise.repsRight,
  })
  const progressColor = isComplete ? "#00ff88" : completedCount > 0 ? "#ffd700" : "#555555"
  const progressPercent = rowCount > 0 ? Math.round((completedCount / rowCount) * 100) : 0

  return (
    <div className="min-w-0 overflow-hidden rounded-xl border border-white/[0.08] bg-[#161b22]">
      {/* Header — portrait reference thumb on the left (opens the exercise dialog) */}
      <div className="flex items-start gap-3 border-b border-white/[0.06] py-3 pl-2 pr-3 sm:pl-3 sm:pr-4">
        <ExerciseReferenceButton exerciseName={exercise.name} targetUserId={traineeId} variant="thumb" />

        <div className="min-w-0 flex-1">
          <div className="flex items-start gap-2">
            <p className="min-w-0 flex-1 break-words font-semibold text-white">{exercise.name}</p>
            <span
              className="ml-auto shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold tabular-nums"
              style={{ color: progressColor, borderColor: `${progressColor}55`, backgroundColor: `${progressColor}14` }}
            >
              {completedCount}/{rowCount}
            </span>
            <RampUpMenu
              rampUp={rampUp}
              open={showRampUp}
              onToggle={() => setShowRampUp(value => !value)}
              exerciseName={exercise.name}
            />
          </div>
          <p className="mt-0.5 text-xs text-[#555555]">
            {t.workouts?.target || "Target:"} {exercise.sets} {t.traineeDetail?.sets || "sets"} × {unilateral ? `${targetPair.left}/${targetPair.right}` : exercise.reps} {t.traineeDetail?.reps || "reps"}
            {targetWeight != null && targetWeight > 0 && ` @ ${formatLoad(targetWeight, exercise.weight_unit ?? exercise.weightUnit, t.workouts.loadPlates)}`}
            {showRpe && exercise.rpe != null && (
              <span className="ml-1.5 font-bold" style={{ color: rpeColor(exercise.rpe) }}>RPE {exercise.rpe}</span>
            )}
            {showRir && exercise.rir != null && (
              <span className="ml-1.5 font-bold" style={{ color: rirColor(exercise.rir) }}>RIR {exercise.rir}</span>
            )}
          </p>
          <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-white/[0.06]">
            <div className="h-full rounded-full transition-all" style={{ width: `${progressPercent}%`, backgroundColor: progressColor }} />
          </div>
        </div>
      </div>

      {/* Warm-up ramp suggestion (opt-in through the ⋮ menu) */}
      {!isCardio && showRampUp && hasRampUp(rampUp) && (
        <RampUpPanel rampUp={rampUp} onClose={() => setShowRampUp(false)} />
      )}

      {/* Column headers */}
      {!isCardio && (
        <div className={cn(setTableGrid(showRpe || showRir), "px-3 py-2 text-[9px] font-bold uppercase tracking-normal text-[#888888] sm:px-4 sm:text-[10px] sm:tracking-wider")}>
          <span className="truncate">{t.workouts?.setColumn || "Set"}</span>
          <span className="truncate text-center">{t.workouts?.lastColumn || "Last"}</span>
          <span className="truncate text-center">{weightColumnLabel(exercise, t)}</span>
          <RepsColumnHeader unilateral={unilateral} />
          {showRpe && <span className="truncate text-center">{t.workouts.rpeLabel}</span>}
          {showRir && <span className="truncate text-center">{t.workouts.rirLabel}</span>}
          <span aria-hidden />
        </div>
      )}

      {/* Set rows */}
      <div className="space-y-1 px-1 pb-2">
        {Array.from({ length: rowCount }, (_, i) => i + 1).map((setNum) => {
          const log = logsBySet.get(setNum)
          if (isCardio) {
            // Cardio: read-only display for now
            const isDone = !!(log?.completed || log?.is_completed)
            return (
              <div key={setNum} className="grid min-w-0 grid-cols-4 items-center gap-1 rounded-lg px-2 py-2 text-sm sm:px-3" style={{ backgroundColor: isDone ? "rgba(0,255,136,0.06)" : "rgba(255,255,255,0.03)" }}>
                <span className="min-w-0 truncate font-bold" style={{ color: isDone ? "#00ff88" : "#888888" }}>{setNum}</span>
                <span className="min-w-0 truncate text-center text-white">{log?.duration != null ? `${(log.duration / 60).toFixed(1)}m` : "—"}</span>
                <span className="min-w-0 truncate text-center text-white">{log?.distance != null ? `${log.distance}km` : "—"}</span>
                <span className="min-w-0 truncate text-center text-white">{log?.calories != null ? `${log.calories}kcal` : "—"}</span>
              </div>
            )
          }
          return (
            <SetLogRow
              key={setNum}
              setNumber={setNum}
              log={log}
              exercise={exercise}
              workoutId={workoutId}
              onRefresh={onRefresh}
              previous={previous}
              readOnly={readOnly}
            />
          )
        })}
      </div>

      <ExerciseNotesPanel exercise={exercise} workoutId={workoutId} coachId={coachId} traineeId={traineeId} onRefresh={onRefresh} />
    </div>
  )
}

// ── Workout Detail Sheet ──────────────────────────────────────────────────

export function WorkoutDetailSheet({ workout, open, onOpenChange, onWorkoutUpdated, onDelete }: {
  workout: DisplayWorkout | null
  open: boolean
  onOpenChange: (v: boolean) => void
  /** The plan was edited or completed: the caller should refetch its list/agenda. */
  onWorkoutUpdated?: (id: number) => void
  /**
   * Adds the red *Eliminar* chip for a plan the viewer may delete. The caller
   * owns the confirmation and the request (Clientes → rutina does), so a surface
   * with no delete flow (Inicio, Mis Rutinas) simply omits the prop and the chip
   * never renders.
   */
  onDelete?: (id: number) => void
}) {
  const { t } = useT()
  const dateLocale = useDateLocale()
  const me = getUserInfo()
  const [rawDetail, setRawDetail] = useState<ApiWorkout | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [completing, setCompleting] = useState(false)
  // In-place edit mode: the exercise list turns into `WorkoutPrescriptionEditor`,
  // which drafts locally and PUTs the whole prescription on save.
  const [editing, setEditing] = useState(false)
  // The plan the viewer explicitly asked to write in (`Registrar series`). Reading
  // is the default for somebody else's routine, so this is what turns the same
  // sheet from review into logging — no second layer on top of the first.
  const [loggingWorkoutId, setLoggingWorkoutId] = useState<number | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  // Mood check-in (migrations/025_mood_checkins.sql). Only the owner-trainee is
  // ever prompted: answers are self-service and the coach's per-trainee switch
  // arrives with the same read. `moodPrompt` is the survey currently open.
  const [moodStatus, setMoodStatus] = useState<{ enabled: boolean; checkins: MoodCheckin[] } | null>(null)
  const [moodPrompt, setMoodPrompt] = useState<{ phase: MoodPhase; workoutPlanId: number; workoutName: string } | null>(null)
  // The routine's own mood answers, "per routine" (`?workoutPlanId=`), kept
  // apart from `moodStatus` — that one holds *today's* rows and drives the
  // pre/post prompts, this one is the read-only block under the action row and
  // must show the answers whichever day they were stored on. Read for the
  // plan's trainee by the trainee themself and by a coach (same audience as
  // `GET /users/:id/mood-checkins`); `null` means "nothing to show".
  const [routineMood, setRoutineMood] = useState<{
    loading: boolean
    enabled: boolean
    pre: MoodCheckin | null
    post: MoodCheckin | null
  } | null>(null)
  // Which day already triggered the pre prompt, so closing and reopening a
  // routine (or skipping the survey) does not nag on every open.
  const prePromptedForRef = useRef<string | null>(null)

  // Scroll progress (0 → 1 over the first 72px) is written straight into a CSS
  // variable on the scroll container. The sticky header reads it with
  // `opacity: var(--hp)`, so the fade/blur runs on the compositor instead of
  // costing a React re-render on every scroll frame.
  const handleScroll = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    const progress = Math.min(1, Math.max(0, el.scrollTop / 72))
    el.style.setProperty("--hp", progress.toFixed(3))
  }, [])

  const fetchDetail = useCallback(async (id: number, silent: boolean = false) => {
    if (!silent) setLoading(true)
    try {
      const data = await apiFetch<ApiWorkout>(`/workout-plans/${id}`)
      setRawDetail(data)
      setLoadFailed(false)
    } catch {
      // The agenda can surface a plan the detail route rejects (e.g. a co-op
      // session whose owner is another coach), so keep an explicit failure
      // state instead of leaving an empty sheet behind.
      setRawDetail(null)
      setLoadFailed(true)
    } finally {
      if (!silent) setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!open || !workout) { setRawDetail(null); setLoadFailed(false); setEditing(false); setLoggingWorkoutId(null); setMoodPrompt(null); return }
    fetchDetail(workout.id)
  }, [open, workout?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // The trainee the sheet belongs to, when that trainee is the signed-in user.
  // Coaches and an admin opening someone else's routine get `null` and never
  // fetch or prompt — the API would reject their write anyway.
  const moodOwnerId = (() => {
    if (me?.role !== "trainee" || me?.id == null) return null
    const ownerId = rawDetail?.traineeId ?? rawDetail?.trainee_id
    if (ownerId == null) return null
    return String(ownerId) === String(me.id) ? Number(ownerId) : null
  })()

  useEffect(() => {
    if (!open || moodOwnerId == null) { setMoodStatus(null); return }
    // Only the owner's own rows are fetched, and only after the plan landed
    // (so `moodOwnerId` is a real trainee and not the header fallback).
    let cancelled = false
    const today = getLocalISOString()
    apiFetch<{ enabled?: boolean; checkins?: MoodCheckin[] }>(
      `/users/${moodOwnerId}/mood-checkins?date=${today}&limit=40`
    )
      .then((res) => {
        if (cancelled) return
        setMoodStatus({
          enabled: res?.enabled === true,
          checkins: Array.isArray(res?.checkins) ? res.checkins : [],
        })
      })
      .catch(() => { if (!cancelled) setMoodStatus(null) })
    return () => { cancelled = true }
  }, [open, moodOwnerId])

  // Whose answers the routine block reads: the plan's trainee (or `coach_id` for
  // plans created before `trainee_id`), mirroring `sessionOwnerId` below —
  // recomputed here because this hook runs before the sheet's early return. The
  // trainee only reads their own; a coach reads whoever the plan belongs to, and
  // a 403 (not linked, co-op session owned by another coach) just hides the block.
  const routineMoodOwnerId = (() => {
    if (me?.role !== "trainee" && me?.role !== "coach") return null
    const ownerId =
      rawDetail?.traineeId ?? rawDetail?.trainee_id ?? rawDetail?.coachId ?? rawDetail?.coach_id ?? workout?.ownerId
    if (ownerId == null) return null
    const numericId = Number(ownerId)
    if (!Number.isInteger(numericId) || numericId <= 0) return null
    if (me.role === "coach") return numericId
    return me.id != null && String(ownerId) === String(me.id) ? numericId : null
  })()

  useEffect(() => {
    if (!open || workout == null || routineMoodOwnerId == null) { setRoutineMood(null); return }
    let cancelled = false
    const planId = Number(workout.id)
    setRoutineMood((prev) => (prev ? { ...prev, loading: true } : { loading: true, enabled: false, pre: null, post: null }))
    // `?workoutPlanId=` narrows the read to this routine (at most two rows), so
    // the answers follow the plan even when they were stored on another day.
    apiFetch<{ enabled?: boolean; checkins?: MoodCheckin[] }>(
      `/users/${routineMoodOwnerId}/mood-checkins?workoutPlanId=${planId}&limit=4`
    )
      .then((res) => {
        if (cancelled) return
        const rows = (Array.isArray(res?.checkins) ? res.checkins : []).filter(
          (c) => String(c.workoutPlanId) === String(planId)
        )
        setRoutineMood({
          loading: false,
          enabled: res?.enabled === true,
          pre: rows.find((c) => c.phase === "pre") ?? null,
          post: rows.find((c) => c.phase === "post") ?? null,
        })
      })
      // Optional context: a 403 (coach not linked to that owner), a 404 or a
      // database without migration 025 hides the block instead of failing the sheet.
      .catch(() => { if (!cancelled) setRoutineMood({ loading: false, enabled: false, pre: null, post: null }) })
    return () => { cancelled = true }
  }, [open, workout?.id, routineMoodOwnerId]) // eslint-disable-line react-hooks/exhaustive-deps

  // Pre-workout survey: before the first routine of the day. On the web a
  // routine is "started" by opening it to log sets, so that is the moment the
  // survey appears (non-blocking — skipping it only closes the dialog). "First
  // of the day" is simply "no pre row stored for today yet"; the date is the
  // browser's local day, exactly like the agenda's `scheduled_date` compare.
  useEffect(() => {
    if (!open || moodOwnerId == null || !moodStatus?.enabled || !workout) return
    const key = `${getLocalISOString()}:pre`
    if (prePromptedForRef.current === key) return
    if (moodStatus.checkins.some((c) => c.phase === "pre")) return
    prePromptedForRef.current = key
    setMoodPrompt({
      phase: "pre",
      workoutPlanId: Number(workout.id),
      workoutName: rawDetail?.name || workout.name || "",
    })
  }, [open, moodOwnerId, moodStatus, workout, rawDetail?.name])

  const handleMoodSaved = (checkin: MoodCheckin) => {
    setMoodStatus((prev) => {
      const base = prev ?? { enabled: true, checkins: [] as MoodCheckin[] }
      const rest = base.checkins.filter(
        (c) => c.id !== checkin.id && !(c.workoutPlanId === checkin.workoutPlanId && c.phase === checkin.phase)
      )
      return { ...base, checkins: [...rest, checkin] }
    })
    // The routine block reads the same row (per routine), so a save from the
    // chip, the prompt or the post-workout survey lands there without a second
    // request.
    if (workout && String(checkin.workoutPlanId) === String(workout.id)) {
      setRoutineMood((prev) => {
        const base = prev ?? { loading: false, enabled: true, pre: null, post: null }
        return checkin.phase === "post"
          ? { ...base, enabled: true, post: checkin }
          : { ...base, enabled: true, pre: checkin }
      })
    }
  }

  const handleComplete = async () => {
    if (!workout || !rawDetail) return

    // Completing somebody else's session writes the whole log under their name
    // and tells them about it, so the coach confirms first. The free-text banner
    // at the top of the sheet can be scrolled away; this cannot.
    if (!isSessionOwner) {
      const confirmed = window.confirm(
        t.workouts.confirmCompleteForTrainee.replace("{name}", String(ownerName ?? ""))
      )
      if (!confirmed) return
    }

    // Count incomplete sets across all exercises. One ticked set counts once,
    // however many duplicate log rows it left behind, and extra sets beyond the
    // prescription never push the count past what the plan asked for.
    const exercises = rawDetail.exercises ?? []
    let totalSets = 0
    let completedSets = 0
    exercises.forEach(ex => {
      const setCount = ex.sets ?? 1
      totalSets += setCount
      completedSets += countCompletedSets(ex.logs, setCount)
    })
    const incompleteSets = totalSets - completedSets

    if (incompleteSets > 0) {
      const confirmed = window.confirm(
        `⚠️ ${t.workouts.incompleteTitle}\n\n` +
        t.workouts.incompleteBody
          .replace("{count}", String(incompleteSets))
          .replace("{total}", String(totalSets))
      )
      if (!confirmed) return
    }

    setCompleting(true)
    try {
      await apiFetch(`/workout-plans/${workout.id}/complete`, {
        method: "POST",
        body: JSON.stringify({ overallNotes: "Completed via Web App", rating: 5 }),
      })
      fetchDetail(workout.id)
      // The caller's row/agenda pill has to stop saying Pending now, not when the
      // sheet closes — completing is the one write that changes its status.
      onWorkoutUpdated?.(workout.id)
      // Post-workout survey: only the owner-trainee, only when the coach turned
      // it on, and only if this routine has no post answer yet. Non-blocking —
      // the session is already saved by the time the dialog opens.
      const hasPost = moodStatus?.checkins.some(
        (c) => c.phase === "post" && String(c.workoutPlanId) === String(workout.id)
      )
      if (moodOwnerId != null && moodStatus?.enabled && !hasPost) {
        setMoodPrompt({
          phase: "post",
          workoutPlanId: Number(workout.id),
          workoutName: rawDetail?.name || workout.name || "",
        })
      }
    } catch (e) {
      alert(e instanceof Error ? e.message : t.workouts.completeError)
    } finally {
      setCompleting(false)
    }
  }

  if (!workout) return null
  const currentStatus = rawDetail?.status || workout.status
  const sc = getStatusConfig(currentStatus)
  const isCompleted = currentStatus === "completed"
  // A workout opened from a notification only carries its id, so name and date
  // fall back to the plan the sheet just fetched (`rawDetail`). The fetched plan
  // wins whenever it is available: after an edit it is the only copy that has the
  // new name/date (the caller's row refreshes asynchronously).
  const detailDate = rawDetail?.scheduledDate ? parseISO(rawDetail.scheduledDate) : null
  const headerDate = detailDate && isValid(detailDate)
    ? detailDate
    : isValid(workout.scheduledDate)
      ? workout.scheduledDate
      : null
  const headerName = rawDetail?.name || workout.name || ""
  const headerDescription = rawDetail ? rawDetail.description : workout.description
  // The routine's own day as `YYYY-MM-DD`, for the mood block: an answer stored on
  // another day is labelled with the day it was answered on.
  const routineMoodDateISO = rawDetail?.scheduledDate
    ? String(rawDetail.scheduledDate).slice(0, 10)
    : headerDate
      ? getLocalISOString(headerDate)
      : null
  // Whose session this is. Mirrors `sessionOwnerId()` in
  // middleware/plan-access.js: the trainee the plan belongs to, falling back to
  // `coach_id` for plans created before `trainee_id` existed (a coach's own
  // routine stores trainee_id = coach.id anyway). A coach reaches this sheet
  // from the agenda or a notification, so the check lives here, not in callers.
  const sessionOwnerId =
    rawDetail?.traineeId ??
    rawDetail?.trainee_id ??
    rawDetail?.coachId ??
    rawDetail?.coach_id ??
    workout.ownerId
  const isSessionOwner = sessionOwnerId != null && me?.id != null && String(sessionOwnerId) === String(me.id)
  // Who may write the session: its trainee, or a coach. Mirrors
  // `isSessionWriter()` in middleware/plan-access.js. The coach reaches this
  // sheet from the agenda, the routine list or a notification, so the check
  // lives here instead of in the callers. A completed session stays writable:
  // sets get mistyped and a session can be filled in after the fact — only
  // deleting the plan is closed (the API answers 409 there).
  const canWriteSession = !loading && !loadFailed && (isSessionOwner || me?.role === "coach")
  // Opening a routine is reading it; writing it is an explicit step. A coach
  // looking at somebody else's session (agenda, routine list, notification,
  // Clientes → rutina) lands on the read-only tables and the header offers
  // *Registrar series*, which flips the same sheet into logging. Your own session
  // goes straight to logging. This is why the coach never gets a second sheet
  // stacked on top of the review: there is only ever one.
  const reviewMode = canWriteSession && !isSessionOwner && loggingWorkoutId !== workout.id
  // Everything that writes — set rows, effort pickers, the complete button —
  // hangs off this instead of `canWriteSession`.
  const canLogSets = canWriteSession && !reviewMode
  // Whose routine is open. The detail carries the names — a coach opening a
  // trainee's session from the agenda or a notification only has the plan id —
  // and the agenda row already knows `traineeName`, so it stands in until the
  // fetch lands.
  const ownerName = rawDetail?.traineeName ?? rawDetail?.trainee_name ?? workout.ownerName ?? null
  // The header hierarchy mirrors the agenda row: someone else's session leads
  // with the trainee name and keeps the routine name as a subtitle, while your
  // own session keeps the routine name as the title and summarises the owner as
  // "Tu rutina" instead of repeating your own name.
  const showOwnerInHeader = !isSessionOwner && Boolean(ownerName)
  const headerTitle = showOwnerInHeader ? String(ownerName) : headerName
  const ownerLabel = isSessionOwner ? t.workouts.yourRoutine : null
  // While the plan is loading `rawDetail` is unknown, so the button stays hidden
  // rather than flashing for a coach and then disappearing. Same reason it is
  // absent while the sheet is only being read.
  const showCompleteButton = !loading && !loadFailed && !isCompleted && canLogSets
  // Single source for the log rows / exercise history below.
  const workoutDateISO = getLocalISOString(headerDate ?? new Date())
  const exercises = (rawDetail?.exercises ?? [])
    .slice()
    .sort((a, b) => (a.exerciseOrder ?? 0) - (b.exerciseOrder ?? 0))

  // ── Editing the prescription ─────────────────────────────────────────────
  // `PUT /workout-plans/:id` applies the exercise list as a diff (see
  // `Workout.replaceExercises`): rows that keep their id are updated in place,
  // so their `exercise_logs` survive and adding an exercise no longer erases
  // what the trainee already logged. Only removals — and set counts below the
  // logged sets — cost data, and the editor warns about those at save time using
  // the `logs` it receives.
  // A completed session is editable again (the route no longer returns 409), but
  // it is history: the button asks first (`confirmEditCompleted`) because
  // dropping an exercise still drops the sets logged under it.
  // The list is deliberately not part of the check: an empty routine still has to
  // accept its first exercise.
  const canEditWorkout =
    !loading && !loadFailed &&
    (me?.role === "coach" || isSessionOwner)
  // Deleting the plan belongs to the caller (it owns the confirmation dialog and
  // the request); the sheet only paints the chip. A completed session keeps it
  // closed — the API answers 409 because deleting erases the history instead of
  // correcting it.
  const showDelete = canEditWorkout && !isCompleted && Boolean(onDelete)
  // Manual entry to the survey. The automatic prompts fire once (the pre one
  // per mount and local day, the post one on *Completar*), so a trainee who
  // skipped one had no way back without reloading. This chip reopens the same
  // sheet for the owner-trainee whenever the coach's switch is on: `pre`
  // before the routine is completed, `post` after — and editing an existing
  // answer is the same upsert the API already accepts.
  const moodPhase: MoodPhase = isCompleted ? "post" : "pre"
  const moodAnswer =
    moodStatus?.checkins.find(
      (c) => c.phase === moodPhase && String(c.workoutPlanId) === String(workout.id)
    ) ?? null
  const showMoodCta =
    !loading && !loadFailed && !editing && moodOwnerId != null && moodStatus?.enabled === true
  // The plan handed to the editor. Only its name/description/date travel back
  // unchanged — this sheet retunes the prescription, it does not rename the
  // routine.
  const editPlan = rawDetail && canEditWorkout ? {
    id: Number(rawDetail.id),
    name: rawDetail.name,
    description: rawDetail.description,
    scheduledDate: rawDetail.scheduledDate,
    exercises: exercises as PrescriptionExercise[],
  } : null

  const handleEditSaved = (deletedLogs: number) => {
    setEditing(false)
    fetchDetail(workout.id, true)
    onWorkoutUpdated?.(workout.id)
    // The route reports the sets it had to drop, so the confirmation is not the
    // only trace of a save that cost data.
    if (deletedLogs > 0) {
      alert(t.workouts.editLogsDeleted.replace("{count}", String(deletedLogs)))
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        showCloseButton={false}
        className="flex w-full flex-col gap-0 overflow-hidden border-l border-white/[0.08] bg-[#0a0a0f] p-0 sm:max-w-md"
      >
        {/* One scroll container for the whole sheet: the header is sticky inside
            it so its backdrop can fade/blur as content slides underneath, and
            the complete button floats above it. */}
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          className={cn(
            "min-h-0 flex-1 overflow-y-auto overscroll-contain",
            // Leave room for the floating button; without it (completed, still
            // loading, or a session the viewer does not own) a small bottom
            // padding is enough.
            // While editing, the editor owns the actions, so the space the
            // floating complete button would reserve is not needed.
            showCompleteButton && !editing ? "pb-32" : "pb-6",
          )}
          style={{ "--hp": 0 } as React.CSSProperties}
        >
          <div className="sticky top-0 z-20">
            {/* Fades in with scroll progress. Driven by the --hp CSS variable so
                scrolling never triggers a React re-render. */}
            <div
              className="pointer-events-none absolute inset-0 border-b border-white/[0.08]"
              style={{
                backgroundColor: "rgba(10,10,15,0.94)",
                opacity: "var(--hp)",
                backdropFilter: "blur(14px)",
                WebkitBackdropFilter: "blur(14px)",
              }}
            />
            <SheetHeader className="relative flex-row items-center gap-3 px-4 py-4 sm:px-6">
              <BackButton size="lg" onClick={() => onOpenChange(false)} label={t.common.back} />
              <div className="min-w-0">
                <SheetTitle className="truncate text-lg font-bold text-white">{headerTitle}</SheetTitle>
                {showOwnerInHeader && (
                  <p className="truncate text-xs font-medium text-[#cfcfcf]">{headerName}</p>
                )}
                {headerDate && (
                  <p className="truncate text-xs text-[#555555]" style={{ opacity: "calc(1 - var(--hp))" }}>
                    {format(headerDate, "EEEE, MMM d yyyy", { locale: dateLocale })}
                  </p>
                )}
                {ownerLabel && (
                  <p className="mt-0.5 flex items-center gap-1 truncate text-xs font-medium text-[#00ffff]">
                    <User className="h-3 w-3 shrink-0" />
                    <span className="truncate">{ownerLabel}</span>
                  </p>
                )}
              </div>
            </SheetHeader>
          </div>

          <div className="flex flex-wrap items-center gap-2 px-4 py-3 sm:gap-3 sm:px-6">
            <span className="rounded-full px-3 py-1 text-xs font-bold uppercase tracking-wider" style={{ backgroundColor: sc.bg, color: sc.color }}>{t.workouts[sc.labelKey]}</span>
            {workout.isCoOp && <span className="rounded px-2 py-1 text-[10px] font-bold uppercase" style={{ backgroundColor: "rgba(255,68,68,0.12)", color: "#ff4444" }}>{t.workouts.coOp}</span>}
            {!loading && !loadFailed && !canWriteSession && (
              <span
                className="flex items-center gap-1 rounded-full border border-white/[0.12] px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-[#888888]"
                title={t.workouts.viewOnlyHint}
              >
                <Lock className="h-3 w-3" />
                {t.workouts.viewOnly}
              </span>
            )}
            {/* Every action lives in ONE group. The group is what gets pushed to the
                right (`sm:ml-auto`), never an individual button: with a per-button
                `ml-auto` inside `flex-wrap` the second action wrapped onto a line of
                its own and the *Editar rutina* chip drifted downwards, so on a wide
                sheet the order looked random. Here the order is fixed —
                mood → write → edit → delete — and the group wraps as a unit (`w-full`
                on mobile, so the actions drop below the status chips together). */}
            {(showMoodCta || reviewMode || (canEditWorkout && !editing) || showDelete) && (
              <div className="flex w-full flex-wrap items-center gap-2 sm:ml-auto sm:w-auto">
                {/* The trainee's way back into the survey after skipping it: the
                    automatic prompts only fire once. Same dialog, resolved by the
                    routine: `pre` while pending, `post` once completed. */}
                {showMoodCta && (
                  <button
                    type="button"
                    onClick={() =>
                      setMoodPrompt({
                        phase: moodPhase,
                        workoutPlanId: Number(workout.id),
                        workoutName: rawDetail?.name || workout.name || "",
                      })
                    }
                    title={moodAnswer ? t.mood.ctaEdit : moodPhase === "pre" ? t.mood.ctaPre : t.mood.ctaPost}
                    className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-[#00ffff]/40 bg-[#00ffff]/10 px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-[#00ffff] transition-colors hover:bg-[#00ffff]/20"
                  >
                    {moodAnswer ? (
                      <span aria-hidden="true">{moodFace(moodAnswer.score)}</span>
                    ) : (
                      <Smile className="h-3 w-3" />
                    )}
                    {moodAnswer ? t.mood.ctaEdit : moodPhase === "pre" ? t.mood.ctaPre : t.mood.ctaPost}
                  </button>
                )}
                {/* Somebody else's routine opens read-only; this is the one step
                    that turns the same sheet into the session the coach writes. */}
                {reviewMode && (
                  <button
                    type="button"
                    onClick={() => setLoggingWorkoutId(workout.id)}
                    title={t.workouts.logSets}
                    className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-[#00ffff]/40 bg-[#00ffff]/10 px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-[#00ffff] transition-colors hover:bg-[#00ffff]/20"
                  >
                    <Dumbbell className="h-3 w-3" />
                    {t.workouts.logSets}
                  </button>
                )}
                {/* Coaches can retune anyone's prescription; the session owner can
                    retune their own. Mirrors what PUT /workout-plans/:id allows. */}
                {canEditWorkout && !editing && (
                  <button
                    type="button"
                    onClick={() => {
                      // Completed sessions can be corrected, but the prescription is
                      // part of what was recorded: ask before opening the editor.
                      if (isCompleted && !window.confirm(t.workouts.confirmEditCompleted)) return
                      setEditing(true)
                    }}
                    title={t.workouts.editWorkoutTitle}
                    className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-white/[0.12] px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-[#888888] transition-colors hover:border-[#00ffff]/40 hover:text-[#00ffff]"
                  >
                    <Pencil className="h-3 w-3" />
                    {t.workouts.editWorkoutTitle}
                  </button>
                )}
                {/* The caller confirms and fires the DELETE; see `onDelete`. */}
                {showDelete && (
                  <button
                    type="button"
                    onClick={() => onDelete?.(workout.id)}
                    title={t.common.delete}
                    className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-white/[0.12] px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-[#888888] transition-colors hover:border-[#ff4444]/50 hover:text-[#ff4444]"
                  >
                    <Trash2 className="h-3 w-3" />
                    {t.common.delete}
                  </button>
                )}
              </div>
            )}
          </div>
          {/* The routine's mood answers, read-only, right under the actions: the
              coach's view of how the trainee felt before/after this session and
              the trainee's own record. Per routine (not per day), so a routine
              done on another day still shows what was answered for it. Hidden
              while editing and whenever there is nothing to show. */}
          {!loading && !loadFailed && !editing && routineMood && (
            <RoutineMoodBlock
              pre={routineMood.pre}
              post={routineMood.post}
              scheduledDate={routineMoodDateISO}
              enabled={routineMood.enabled}
              loading={routineMood.loading}
            />
          )}
          {/* A coach writing a trainee's session: say it plainly, once, above the
              content, so the numbers below are never read as the coach's own. */}
          {!isSessionOwner && canLogSets && (
            <p className="flex items-start gap-2 border-t border-white/[0.04] bg-[#ffd700]/[0.06] px-4 py-2.5 text-[11px] leading-snug text-[#ffd700] sm:px-6">
              <Users className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{t.workouts.loggingForTrainee.replace("{name}", String(ownerName ?? ""))}</span>
            </p>
          )}
          {headerDescription && <p className="border-t border-white/[0.04] px-4 py-3 text-sm text-[#888888] sm:px-6">{headerDescription}</p>}

          <div className="px-4 py-4 sm:px-6">
            {loading ? (
              <div className="flex items-center justify-center py-12">
                <Loader2 className="h-6 w-6 animate-spin text-[#00ffff]" />
              </div>
            ) : loadFailed ? (
              <div className="flex flex-col items-center gap-3 py-12 text-center">
                <AlertCircle className="h-8 w-8 text-[#ff4444]" />
                <p className="text-sm text-[#888888]">{t.workouts.openError}</p>
                <button
                  onClick={() => fetchDetail(workout.id)}
                  className="rounded-lg border border-white/[0.12] px-3 py-1.5 text-xs font-semibold text-[#00ffff] transition-colors hover:bg-white/[0.05]"
                >
                  {t.todayWorkouts.retry}
                </button>
              </div>
            ) : editing && editPlan ? (
              <WorkoutPrescriptionEditor
                plan={editPlan}
                targetUserId={sessionOwnerId != null ? Number(sessionOwnerId) : undefined}
                subjectName={ownerName}
                onCancel={() => setEditing(false)}
                onSaved={handleEditSaved}
              />
            ) : exercises.length === 0 ? (
              <div className="flex flex-col items-center py-12 text-[#555555]">
                <Dumbbell className="mb-2 h-8 w-8" />
                <p className="text-sm">{t.programs.noExercisesFound}</p>
              </div>
            ) : (
              <div className="space-y-4">
                <p className="text-xs font-bold uppercase tracking-wider text-[#555555]">
                  {exercises.length} {exercises.length === 1 ? t.workouts.exercise : t.workouts.exercises}
                </p>
              {(() => {
                const groupedExercises: Array<{ type: "single", exercise: ApiExercise } | { type: "superset", exercises: ApiExercise[] }> = []
                for (let i = 0; i < exercises.length; i++) {
                  const ex = exercises[i]
                  if (ex.rest_time === -1 || (ex as any).restTime === -1) {
                    const prevGroup = groupedExercises[groupedExercises.length - 1]
                    if (prevGroup) {
                      if (prevGroup.type === "single") {
                        groupedExercises[groupedExercises.length - 1] = {
                          type: "superset",
                          exercises: [prevGroup.exercise, ex]
                        }
                      } else {
                        prevGroup.exercises.push(ex)
                      }
                    } else {
                      groupedExercises.push({ type: "single", exercise: ex })
                    }
                  } else {
                    groupedExercises.push({ type: "single", exercise: ex })
                  }
                }

                return groupedExercises.map((group, idx) => {
                  if (group.type === "single") {
                    return (
                      <ExerciseSetSection
                        key={group.exercise.id}
                        exercise={group.exercise}
                        workoutId={workout.id}
                        workoutDate={workoutDateISO}
                        coachId={rawDetail?.coach_id ?? rawDetail?.coachId}
                        traineeId={rawDetail?.trainee_id ?? rawDetail?.traineeId}
                        onRefresh={() => fetchDetail(workout.id, true)}
                        readOnly={!canLogSets}
                      />
                    )
                  } else {
                    return (
                      <SupersetSection
                        key={group.exercises.map(e => e.id).join("-")}
                        exercises={group.exercises}
                        index={idx}
                        workoutId={workout.id}
                        workoutDate={workoutDateISO}
                        coachId={rawDetail?.coach_id ?? rawDetail?.coachId}
                        traineeId={rawDetail?.trainee_id ?? rawDetail?.traineeId}
                        onRefresh={() => fetchDetail(workout.id, true)}
                        readOnly={!canLogSets}
                      />
                    )
                  }
                })
              })()}
              </div>
            )}
          </div>
        </div>

        {/* Floating footer: the wrapper ignores pointer events so the content
            behind the blur stays scrollable; only the button is interactive.
            Trainee *and* coach — a coach completes a session the trainee could
            not run, and `handleComplete` asks first. */}
        {showCompleteButton && !editing && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-30">
            <div
              className="absolute inset-0"
              style={{ background: "linear-gradient(to top, #0a0a0f 34%, rgba(10,10,15,0.82) 64%, rgba(10,10,15,0))" }}
            />
            <div
              className="absolute inset-0"
              style={{
                backdropFilter: "blur(10px)",
                WebkitBackdropFilter: "blur(10px)",
                maskImage: "linear-gradient(to top, black 40%, transparent)",
                WebkitMaskImage: "linear-gradient(to top, black 40%, transparent)",
              }}
            />
            <div className="relative px-6 pb-5 pt-12">
              <button
                onClick={handleComplete}
                disabled={completing}
                className="pointer-events-auto flex w-full items-center justify-center gap-2 rounded-xl bg-[#00ff88] py-3 font-bold text-black shadow-lg shadow-black/40 transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {completing ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                {completing
                  ? t.common.saving
                  : isSessionOwner
                    ? t.workouts.completeWorkout
                    : t.workouts.completeForTrainee.replace("{name}", String(ownerName ?? ""))}
              </button>
            </div>
          </div>
        )}
      </SheetContent>
      {/* Mounted beside the sheet content so a routine opened from a
          notification gets the same pre/post surveys. Portalled by Radix, so
          it floats above the sheet and skipping it only closes the dialog. */}
      <MoodCheckinSheet
        open={moodPrompt != null}
        onOpenChange={(next) => { if (!next) setMoodPrompt(null) }}
        phase={moodPrompt?.phase ?? "pre"}
        traineeId={moodOwnerId}
        workoutPlanId={moodPrompt?.workoutPlanId ?? null}
        workoutName={moodPrompt?.workoutName}
        onSaved={handleMoodSaved}
      />
    </Sheet>
  )
}

// ── Workout Builder Sheet ─────────────────────────────────────────────────

interface BuilderExercise {
  id: string
  /** Catalog row behind the display name; lets the API localise it later. */
  exerciseLibraryId?: number
  name: string
  sets: number
  reps: number
  weight: number
  /** "kg" for bar/dumbbell load, "plates" for a machine plate stack. */
  weightUnit: LoadUnit
  notes: string
  isCardio?: boolean
  isSuperset?: boolean
  /** Trained one side at a time, with an independent target per side. */
  isUnilateral?: boolean
  repsLeft?: number
  repsRight?: number
  /** Target effort of the exercise and whether the trainee must report it. */
  rpe?: number | null
  rir?: number | null
  trackRpe?: boolean
  trackRir?: boolean
}

function ExerciseRow({ ex, index, onChange, onEffortChange, onRemove, onPickExercise, isActive, dragHandle, reorderArrows }: {
  ex: BuilderExercise
  index: number
  onChange: (id: string, field: keyof BuilderExercise, value: string | number | boolean) => void
  onEffortChange: (id: string, patch: EffortPatch) => void
  onRemove: (id: string) => void
  onPickExercise: (id: string) => void
  isActive?: boolean
  dragHandle?: ReactNode
  reorderArrows?: ReactNode
}) {
  const { t } = useT()

  return (
    <div className="rounded-2xl border border-white/[0.08] bg-[#161b22] p-4">
      <div className="mb-3 flex items-center gap-1.5">
        {dragHandle}
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[#0a0a0f] text-xs font-bold text-[#555555]">{index + 1}</span>
        <button
          onClick={() => onPickExercise(ex.id)}
          className={cn(
            "flex min-w-0 flex-1 items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm transition-colors hover:border-[#00ffff]/40",
            ex.name
              ? "border-white/[0.08] bg-[#0a0a0f] font-medium text-white"
              : "border-dashed border-white/[0.12] bg-transparent text-[#555555]",
            isActive && "border-[#00ffff] ring-1 ring-[#00ffff]/50 bg-[#00ffff]/10 text-white"
          )}
        >
          <Dumbbell className="h-3.5 w-3.5 shrink-0 text-[#555555]" />
          <span className="min-w-0 flex-1 break-words">{ex.name || t.programs.selectExercise}</span>
          {ex.isCardio && (
            <span className="shrink-0 rounded px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide" style={{ backgroundColor: "rgba(0,255,255,0.12)", color: "#00ffff" }}>{t.programs.cardio}</span>
          )}
        </button>
        {reorderArrows}
        <button onClick={() => onRemove(ex.id)} className="text-[#555555] hover:text-[#ff4444]"><X className="h-4 w-4" /></button>
      </div>

      {!ex.isCardio && ex.name && (
        <PreviousSessionChips exerciseName={ex.name} weightUnit={ex.weightUnit} />
      )}

      {ex.isCardio ? (
        <div className="grid grid-cols-2 gap-2">
          <div className="min-w-0">
            <label className="mb-1 block text-[10px] text-[#555555]">{t.programs.sets}</label>
            <NumberField value={ex.sets} decimal={false} min={0} max={50}
              onChange={(v) => onChange(ex.id, "sets", v)} className="px-3 py-2 text-sm" />
          </div>
          <div className="min-w-0">
            <label className="mb-1 block text-[10px] text-[#555555]">{t.programs.durationMin}</label>
            <NumberField value={ex.reps} min={0} max={999}
              onChange={(v) => onChange(ex.id, "reps", v)} className="px-3 py-2 text-sm" />
          </div>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-2">
            {(["sets", "reps", "weight"] as const).map((field) => (
              <div key={field} className="min-w-0">
                <div className="mb-1 flex h-5 items-center">
                  {field === "weight" ? (
                    <LoadUnitToggle value={ex.weightUnit} onChange={(unit) => onChange(ex.id, "weightUnit", unit)} />
                  ) : (
                    <label className="text-[10px] text-[#555555]">
                      {field === "sets" ? t.programs.sets : t.programs.reps}
                    </label>
                  )}
                </div>
                {field === "reps" && ex.isUnilateral ? (
                  <RepsPairField
                    left={ex.repsLeft ?? ex.reps}
                    right={ex.repsRight ?? ex.reps}
                    onChange={(side, value) => onChange(ex.id, side === "left" ? "repsLeft" : "repsRight", value)}
                    inputClassName="py-2 text-sm"
                    // Same height as the single Reps input on a bilateral row.
                    labelPlacement="inside"
                  />
                ) : (
                  <NumberField value={ex[field]} decimal={field === "weight"}
                    min={0} max={field === "weight" ? 2000 : field === "sets" ? 50 : 999}
                    onChange={(v) => onChange(ex.id, field, v)} className="px-3 py-2 text-sm" />
                )}
              </div>
            ))}
          </div>
        </>
      )}

      {/* Per-side switch, between the prescription grid and the effort block. */}
      {!ex.isCardio && (
        <UnilateralField
          active={!!ex.isUnilateral}
          onToggle={() => onChange(ex.id, "isUnilateral", !ex.isUnilateral)}
        />
      )}

      {!ex.isCardio && (
        <EffortFields
          rpe={ex.rpe}
          rir={ex.rir}
          trackRpe={ex.trackRpe}
          trackRir={ex.trackRir}
          onChange={(patch) => onEffortChange(ex.id, patch)}
          inputClassName="px-3 py-2 text-sm"
        />
      )}

      <label className="mt-2 block text-[10px] text-[#555555]">{t.workouts.coachNote}</label>
      <textarea
        value={ex.notes}
        onChange={(e) => onChange(ex.id, "notes", e.target.value)}
        placeholder={t.workouts.coachNotePlaceholder}
        rows={2}
        className="mt-1 w-full resize-y rounded-lg border border-white/[0.06] bg-transparent px-3 py-1.5 text-xs text-white placeholder:text-[#555] focus:border-[#00ffff]/40 focus:outline-none"
      />
    </div>
  )
}

function WorkoutBuilderSheet({ open, onOpenChange, onSave, saving }: {
  open: boolean
  onOpenChange: (v: boolean) => void
  onSave: (data: { name: string; description: string; scheduledDate: string; exercises: BuilderExercise[] }) => void
  saving: boolean
}) {
  const [name, setName] = useState("")
  const [description, setDescription] = useState("")
  const [scheduledDate, setScheduledDate] = useState<Date>(new Date())
  const [exercises, setExercises] = useState<BuilderExercise[]>([])
  const [datePickerOpen, setDatePickerOpen] = useState(false)
  const [pickerTargetId, setPickerTargetId] = useState<string | null>(null)
  const { t } = useT()
  const dateLocale = useDateLocale()

  const addExercise = () =>
    setExercises(prev => [...prev, {
      id: newExerciseRowId(), name: "", sets: 3, reps: 10, weight: 0, weightUnit: "kg", notes: "",
      isCardio: false, isSuperset: false, trackRpe: false, trackRir: false, rpe: null, rir: null,
      isUnilateral: false, repsLeft: 10, repsRight: 10,
    }])

  const updateExercise = (id: string, field: keyof BuilderExercise, value: string | number | boolean) =>
    setExercises(prev => prev.map((ex) => {
      if (ex.id !== id) return ex
      // Turning per-side on splits the shared target: both sides start at the
      // `reps` the row carries, never at a stale number from a previous toggle.
      const seeded = field === "isUnilateral" && value
        ? { repsLeft: ex.reps, repsRight: ex.reps }
        : {}
      return {
        ...ex,
        [field]: value,
        ...seeded,
        ...(field === "name" ? { exerciseLibraryId: undefined } : {}),
      }
    }))

  const updateEffort = (id: string, patch: EffortPatch) =>
    setExercises(prev => prev.map((ex) => ex.id === id ? { ...ex, ...patch } : ex))

  const removeExercise = (id: string) =>
    setExercises(prev => prev.filter((ex) => ex.id !== id))

  const reorder = useExerciseReorder((from, to) => setExercises(prev => moveItem(prev, from, to)))

  const openPicker = (id: string) => setPickerTargetId(id)

  const handlePickExercise = ({ name: exName, isCardio, isUnilateral, exerciseLibraryId }: { name: string; isCardio: boolean; isUnilateral?: boolean; exerciseLibraryId?: number | null }) => {
    if (!pickerTargetId) return
    // The picker closes itself after a pick, so just fill the row that opened it.
    setExercises(prev => prev.map(ex => ex.id === pickerTargetId
      ? {
          ...ex,
          name: exName,
          isCardio,
          // Cardio never logs reps per side; a unilateral movement splits the
          // target the row already carries into both sides.
          isUnilateral: isCardio ? false : (isUnilateral ?? false),
          ...(isCardio ? {} : isUnilateral ? { repsLeft: ex.reps, repsRight: ex.reps } : {}),
          exerciseLibraryId: exerciseLibraryId ?? undefined,
          // A different movement means a different effort target.
          ...(ex.name === exName ? {} : { rpe: null, rir: null, trackRpe: false, trackRir: false }),
        }
      : ex))
  }

  const handlePickerDone = () => {
    // Remove trailing empty rows then close
    setExercises(prev => prev.filter(ex => ex.name.trim()))
    setPickerTargetId(null)
  }

  const handleSave = () => {
    if (!name.trim()) return
    onSave({ name, description, scheduledDate: format(scheduledDate, "yyyy-MM-dd"), exercises: exercises.filter((ex) => ex.name.trim()) })
  }

  // Reset on close
  useEffect(() => {
    if (!open) { setName(""); setDescription(""); setScheduledDate(new Date()); setExercises([]); setPickerTargetId(null) }
  }, [open])

  return (
  <>
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        showCloseButton={false}
        className="flex w-full flex-col border-l border-white/[0.08] bg-[#0a0a0f] p-0 sm:max-w-lg"
        style={{ zIndex: 200 }}
        onInteractOutside={(e) => { if (pickerTargetId) e.preventDefault() }}
      >
        <SheetHeader className="flex-row items-center gap-3 border-b border-white/[0.08] px-6 py-5">
          <BackButton onClick={() => onOpenChange(false)} label={t.common.back} />
          <SheetTitle className="text-lg font-bold text-white">{t.programs.newWorkoutTitle}</SheetTitle>
        </SheetHeader>

        <div className="flex-1 overflow-y-auto px-6 py-5">
          <div className="space-y-5">
            <div>
              <label className="mb-1.5 block text-sm font-medium text-[#888888]">{t.programs.workoutName}</label>
              <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder={t.programs.placeholderWorkoutName} className="w-full rounded-xl border border-white/[0.08] bg-[#161b22] px-4 py-3 text-white placeholder:text-[#555555] focus:border-[#00ffff]/50 focus:outline-none" />
            </div>

            <div>
              <label className="mb-1.5 block text-sm font-medium text-[#888888]">{t.programs.descriptionOpt}</label>
              <textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder={t.programs.placeholderDescWorkout} rows={2} className="w-full resize-none rounded-xl border border-white/[0.08] bg-[#161b22] px-4 py-3 text-white placeholder:text-[#555555] focus:border-[#00ffff]/50 focus:outline-none" />
            </div>

            <div>
              <label className="mb-1.5 block text-sm font-medium text-[#888888]">{t.workouts.scheduledDate}</label>
              <Popover open={datePickerOpen} onOpenChange={setDatePickerOpen}>
                <PopoverTrigger asChild>
                  <button className="flex w-full items-center justify-between rounded-xl border border-white/[0.08] bg-[#161b22] px-4 py-3 text-white hover:border-white/[0.15]">
                    <span>{format(scheduledDate, "PPP", { locale: dateLocale })}</span>
                    <CalendarDays className="h-4 w-4 text-[#888888]" />
                  </button>
                </PopoverTrigger>
                <PopoverContent
                  // This builder sheet is stacked at z-200, so the calendar
                  // needs to sit above it (default z-50 hides behind).
                  className="z-[300] pointer-events-auto w-auto border-white/[0.08] bg-[#161b22] p-0"
                  align="start"
                >
                  <CalendarPicker mode="single" selected={scheduledDate} onSelect={(d) => { if (d) { setScheduledDate(d); setDatePickerOpen(false) } }} className="text-white" />
                </PopoverContent>
              </Popover>
            </div>

            <div>
              <div className="mb-3 flex items-center justify-between">
                <label className="text-sm font-medium text-[#888888]">{t.workouts.exercisesTitle} ({exercises.length})</label>
                <button onClick={addExercise} className="flex items-center gap-1.5 rounded-lg bg-[#00ffff]/10 px-3 py-1.5 text-xs font-medium text-[#00ffff] hover:bg-[#00ffff]/20">
                  <Plus className="h-3.5 w-3.5" /> {t.programs.addExercise}
                </button>
              </div>

              {exercises.length === 0 ? (
                <button onClick={addExercise} className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-white/[0.12] py-8 text-sm text-[#555555] hover:border-[#00ffff]/30 hover:text-[#00ffff]">
                  <Plus className="h-4 w-4" /> {t.programs.addFirstExercise}
                </button>
              ) : (
                <div className="space-y-3">
                  {exercises.map((ex, i) => (
                    <div key={ex.id} {...reorder.rowProps(i)}
                      className={cn("rounded-2xl transition-colors", reorder.isDropTarget(i) && "ring-1 ring-[#00ffff]/60",
                        linkRingClass(linkedGroupSize(exercises, i)))}>
                      {i > 0 && (
                        <div className="-my-2">
                          <SupersetToggle active={!!ex.isSuperset} groupSize={linkedGroupSize(exercises, i)}
                            onToggle={() => updateExercise(ex.id, "isSuperset", !ex.isSuperset)} />
                        </div>
                      )}
                      <ExerciseRow ex={ex} index={i} onChange={updateExercise} onEffortChange={updateEffort} onRemove={removeExercise} onPickExercise={openPicker} isActive={pickerTargetId === ex.id}
                        dragHandle={<DragHandle index={i} reorder={reorder} />}
                        reorderArrows={<ReorderArrows index={i} total={exercises.length} reorder={reorder} />} />
                    </div>
                  ))}
                  <button onClick={addExercise} className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-white/[0.08] py-3 text-sm text-[#555555] hover:border-[#00ffff]/30 hover:text-[#00ffff]">
                    <Plus className="h-4 w-4" /> {t.programs.addExercise}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="flex gap-3 border-t border-white/[0.08] px-6 py-4">
          <button onClick={() => onOpenChange(false)} className="flex-1 rounded-xl border border-white/[0.15] bg-[#161b22] py-3 font-medium text-white hover:bg-[#1c2128]">{t.common.cancel}</button>
          <button onClick={handleSave} disabled={!name.trim() || saving} className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#00ffff] py-3 font-bold text-black hover:bg-[#00e5e5] disabled:cursor-not-allowed disabled:opacity-50">
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {t.programs.saveWorkout}
          </button>
        </div>
      </SheetContent>
    </Sheet>

    <ExercisePickerSheet
      open={pickerTargetId !== null}
      onOpenChange={next => { if (!next) handlePickerDone() }}
      onSelect={handlePickExercise}
    />
  </>
  )
}


// ── Main WorkoutsView ─────────────────────────────────────────────────────

export function WorkoutsView() {
  const { t } = useT()
  const dateLocale = useDateLocale()
  // Derived at render from the session + the minute tick instead of being
  // frozen in state by `fetchWorkouts`: a payment that lapses while the tab is
  // open locks the cards on the next tick, and a renewal unlocks them.
  const now = useNow()
  const isExpired = coachSubscriptionFromUser(getUserInfo(), now)?.expired === true
  const [workouts, setWorkouts] = useState<DisplayWorkout[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)

  const [builderOpen, setBuilderOpen] = useState(false)
  const [detailWorkout, setDetailWorkout] = useState<DisplayWorkout | null>(null)
  const [filterDate, setFilterDate] = useState<Date | undefined>()
  const [dateFilterOpen, setDateFilterOpen] = useState(false)
  const [assignModalOpen, setAssignModalOpen] = useState(false)
  const [assigningWorkoutId, setAssigningWorkoutId] = useState<number | null>(null)
  const [statusFilter, setStatusFilter] = useState<"all" | "completed" | "assigned" | "pending">("all")
  const [viewMode, setViewMode] = useState<"list" | "calendar">("calendar")
  const [calendarDate, setCalendarDate] = useState(() => {
    const d = new Date()
    d.setHours(0, 0, 0, 0)
    return d
  })

  const calendarDays = (() => {
    const monday = new Date(calendarDate)
    const dow = monday.getDay()
    monday.setDate(monday.getDate() + (dow === 0 ? -6 : 1 - dow))
    return Array.from({ length: 7 }).map((_, i) => {
      const d = new Date(monday)
      d.setDate(monday.getDate() + i)
      return d
    })
  })()

  const navigateWeek = (dir: 1 | -1) => {
    setCalendarDate(prev => {
      const d = new Date(prev)
      d.setDate(d.getDate() + dir * 7)
      return d
    })
  }

  const isToday = (d: Date) => {
    const today = new Date()
    return d.getDate() === today.getDate() && d.getMonth() === today.getMonth() && d.getFullYear() === today.getFullYear()
  }

  // ── Fetch workouts ────────────────────────────────────────────────────

  const fetchWorkouts = useCallback(async () => {
    // Read user fresh on every call — avoids stale closure from initial render
    const user = getUserInfo()
    if (!user?.id) { setError(t.workouts.notLoggedIn); setLoading(false); return }

    setLoading(true); setError("")
    try {
      const data = await apiFetch<{ workoutPlans: ApiWorkout[] }>(`/trainees/${user.id}/workout-plans`)
      const plans = data.workoutPlans ?? []
      setWorkouts(plans.map((w) => apiToDisplay(w, user.id)))
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : t.workouts.loadError
      // 404 / "not found" just means no workouts yet — show empty state
      if (msg.toLowerCase().includes("not found") || msg.includes("404")) {
        setWorkouts([])
      } else {
        setError(msg)
      }
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { fetchWorkouts() }, [fetchWorkouts])

  // A coach assigning a routine (or renewing a payment) is only seen here when
  // the tab comes back to the foreground.
  useRefetchOnFocus(fetchWorkouts)

  // ── Actions ───────────────────────────────────────────────────────────

  const handleDelete = async (id: number) => {
    if (!confirm(t.workouts.deleteConfirm)) return
    try {
      await apiFetch(`/workout-plans/${id}`, { method: "DELETE" })
      setWorkouts((prev) => prev.filter((w) => w.id !== id))
    } catch (e: unknown) {
      alert(e instanceof Error ? e.message : t.workouts.deleteError)
    }
  }

  const handleAssign = (id: number) => { setAssigningWorkoutId(id); setAssignModalOpen(true) }

  const handleCreate = async (data: { name: string; description: string; scheduledDate: string; exercises: BuilderExercise[] }) => {
    const user = getUserInfo()
    if (!user?.id) return
    setSaving(true)
    try {
      const payload = {
        traineeId: user.id,
        coachId: user.id,
        name: data.name,
        description: data.description,
        scheduledDate: data.scheduledDate,
        exercises: data.exercises.map((ex, i) => {
          // A unilateral row sends both sides; `reps` carries the lower one so a
          // reader that only knows the legacy column still gets the real target.
          const unilateral = !!ex.isUnilateral && !ex.isCardio
          const repsLeft = Math.round(ex.repsLeft ?? ex.reps)
          const repsRight = Math.round(ex.repsRight ?? ex.reps)
          return {
            exerciseLibraryId: ex.exerciseLibraryId ?? null,
            name: ex.name,
            sets: ex.sets,
            reps: unilateral ? Math.min(repsLeft, repsRight) : ex.reps,
            targetWeight: ex.weight,
            weightUnit: ex.weightUnit,
            // Bi-serie convention: the linked exercise rests 0 s (backend stores -1)
            restTime: i > 0 && ex.isSuperset ? -1 : 60,
            notes: serializeCoachNote(ex.notes, user),
            exerciseOrder: i,
            // Target effort is opt-in: the flag and its value travel together so
            // the trainee's session table knows whether to ask for RPE/RIR.
            track_rpe: ex.trackRpe ? 1 : 0,
            track_rir: ex.trackRir ? 1 : 0,
            rpe: ex.trackRpe ? ex.rpe ?? null : null,
            rir: ex.trackRir ? ex.rir ?? null : null,
            is_cardio: ex.isCardio ? 1 : 0,
            is_unilateral: unilateral ? 1 : 0,
            reps_left: unilateral ? repsLeft : null,
            reps_right: unilateral ? repsRight : null,
          }
        }),
      }
      await apiFetch("/workout-plans", { method: "POST", body: JSON.stringify(payload) })
      setBuilderOpen(false)
      fetchWorkouts()
    } catch (e: unknown) {
      alert(e instanceof Error ? e.message : t.workouts.createError)
    } finally {
      setSaving(false)
    }
  }

  // ── Filtering ─────────────────────────────────────────────────────────

  const filtered = workouts
    .filter((w) => statusFilter === "all" || w.status === statusFilter)
    .filter((w) => !filterDate || w.scheduledDate.toDateString() === filterDate.toDateString())

  const grouped = groupByDate(filtered, t, dateLocale)

  const total = workouts.length
  const completed = workouts.filter((w) => w.status === "completed").length
  const assigned = workouts.filter((w) => w.status === "assigned").length
  const pending = workouts.filter((w) => w.status === "pending").length

  // ── Render ────────────────────────────────────────────────────────────

  return (
    <div className="space-y-6">

      {/* Stats row */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label={t.workouts.statTotal} value={total} icon={<ClipboardList className="h-5 w-5" />} color="#00ffff" active={statusFilter === "all"} onClick={() => setStatusFilter("all")} />
        <StatCard label={t.workouts.statCompleted} value={completed} icon={<CheckCircle2 className="h-5 w-5" />} color="#00ff88" active={statusFilter === "completed"} onClick={() => setStatusFilter("completed")} />
        <StatCard label={t.workouts.statAssigned} value={assigned} icon={<Users className="h-5 w-5" />} color="#ffd700" active={statusFilter === "assigned"} onClick={() => setStatusFilter("assigned")} />
        <StatCard label={t.workouts.statPending} value={pending} icon={<Clock className="h-5 w-5" />} color="#888888" active={statusFilter === "pending"} onClick={() => setStatusFilter("pending")} />
      </div>

      {/* Controls */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          {/* Status pill tabs */}
          <div className="flex items-center gap-1 rounded-xl border border-white/[0.08] bg-[#161b22] p-1">
            {(["all", "completed", "assigned", "pending"] as const).map((s) => (
              <button key={s} onClick={() => setStatusFilter(s)} className={cn("rounded-lg px-3 py-1.5 text-xs font-medium transition-all", statusFilter === s ? "bg-[#0a0a0f] text-white shadow" : "text-[#555555] hover:text-[#888888]")}>
                {s === "all" ? t.workouts.statusAll : s === "completed" ? t.workouts.statCompleted : s === "assigned" ? t.workouts.statAssigned : t.workouts.statPending}
              </button>
            ))}
          </div>

          <div className="flex items-center rounded-lg border border-white/[0.08] bg-[#161b22] p-1">
            <button onClick={() => setViewMode("list")} className={cn("rounded-md p-1.5 transition-colors", viewMode === "list" ? "bg-[#1c222b] text-white" : "text-[#555555] hover:text-white")} title={t.workouts.listView}>
              <LayoutList className="h-4 w-4" />
            </button>
            <button onClick={() => setViewMode("calendar")} className={cn("rounded-md p-1.5 transition-colors", viewMode === "calendar" ? "bg-[#1c222b] text-white" : "text-[#555555] hover:text-white")} title={t.workouts.calendarView}>
              <CalendarDays className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button onClick={fetchWorkouts} disabled={loading} className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/[0.08] bg-[#161b22] text-[#888888] hover:text-white disabled:opacity-50">
            <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} />
          </button>

          <Popover open={dateFilterOpen} onOpenChange={setDateFilterOpen}>
            <PopoverTrigger asChild>
              <button className={cn("flex items-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-medium transition-colors", filterDate ? "border-[#00ffff]/50 bg-[#00ffff]/10 text-[#00ffff]" : "border-white/[0.15] bg-[#161b22] text-white hover:bg-[#1c2128]")}>
                <Calendar className="h-4 w-4" />
                {filterDate ? format(filterDate, "MMM d", { locale: dateLocale }) : t.workouts.filterByDate}
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-auto border-white/[0.08] bg-[#161b22] p-0" align="end">
              <CalendarPicker mode="single" selected={filterDate} onSelect={(d) => { setFilterDate(d); setDateFilterOpen(false) }} className="text-white" />
              {filterDate && (
                <div className="border-t border-white/[0.08] p-2">
                  <button onClick={() => { setFilterDate(undefined); setDateFilterOpen(false) }} className="w-full rounded-lg py-2 text-sm text-[#ff4444] hover:bg-[#ff4444]/10">{t.workouts.clearFilter}</button>
                </div>
              )}
            </PopoverContent>
          </Popover>

          <button onClick={() => setBuilderOpen(true)} className="flex items-center gap-2 rounded-xl bg-[#00ffff] px-4 py-2.5 font-medium text-black hover:bg-[#00e5e5]">
            <Plus className="h-4 w-4" /> {t.programs.createWorkout}
          </button>
        </div>
      </div>

      {/* Content */}
      {loading ? (
        <div className="flex items-center justify-center py-20">
          <Loader2 className="h-8 w-8 animate-spin text-[#00ffff]" />
        </div>
      ) : error ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-[#ff4444]/20 bg-[#ff4444]/5 py-14">
          <AlertCircle className="mb-3 h-8 w-8 text-[#ff4444]" />
          <p className="text-sm font-medium text-[#ff4444]">{error}</p>
          <button onClick={fetchWorkouts} className="mt-4 flex items-center gap-2 rounded-xl border border-[#ff4444]/30 px-4 py-2 text-sm text-[#ff4444] hover:bg-[#ff4444]/10">
            <RefreshCw className="h-4 w-4" /> {t.common.retry}
          </button>
        </div>
      ) : filtered.length === 0 && viewMode === "list" ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-white/[0.08] bg-[#161b22] py-16">
          <Dumbbell className="mb-3 h-10 w-10 text-[#333]" />
          <p className="text-lg font-medium text-[#888888]">{workouts.length === 0 ? t.workouts.noWorkouts : t.workouts.noFilteredWorkouts}</p>
          {workouts.length === 0 && (
            <button onClick={() => setBuilderOpen(true)} className="mt-6 flex items-center gap-2 rounded-xl bg-[#00ffff] px-6 py-2.5 font-medium text-black hover:bg-[#00e5e5]">
              <Plus className="h-4 w-4" /> {t.programs.createWorkout}
            </button>
          )}
        </div>
      ) : viewMode === "calendar" ? (
        <div className="rounded-2xl border border-white/[0.08] bg-[#161b22] p-6 space-y-6">
          {/* Calendar Header / Navigation */}
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <button onClick={() => navigateWeek(-1)} className="rounded-lg border border-white/[0.08] bg-[#0a0a0f] p-2 text-[#888888] hover:text-white hover:bg-white/[0.02]"><ChevronLeft className="h-4 w-4" /></button>
              <button onClick={() => navigateWeek(1)} className="rounded-lg border border-white/[0.08] bg-[#0a0a0f] p-2 text-[#888888] hover:text-white hover:bg-white/[0.02]"><ChevronRight className="h-4 w-4" /></button>
              <button onClick={() => setCalendarDate(new Date())} className="ml-2 rounded-lg text-xs font-semibold text-[#888888] hover:text-white px-2 py-1">{t.workouts.today}</button>
            </div>
            <span className="text-sm font-bold text-white uppercase tracking-wider">
              {format(calendarDays[0], "MMM d", { locale: dateLocale })} - {format(calendarDays[6], "MMM d, yyyy", { locale: dateLocale })}
            </span>
          </div>

          {/* 7-Day Grid */}
          <div className="grid grid-cols-7 gap-2">
            {calendarDays.map((d, i) => {
              const isSelected = d.toDateString() === calendarDate.toDateString()
              const isDayToday = isToday(d)
              
              // Find workouts for this specific day
              const dayWorkouts = filtered.filter(w => {
                const dateStr = w.scheduledDate ? w.scheduledDate.toISOString().split("T")[0] : ""
                if (!dateStr) return false
                const wd = new Date(dateStr + "T12:00:00")
                return wd.getDate() === d.getDate() && wd.getMonth() === d.getMonth() && wd.getFullYear() === d.getFullYear()
              })

              return (
                <div key={i} className="flex flex-col gap-2">
                  <button onClick={() => setCalendarDate(d)} className={cn("flex flex-col items-center rounded-xl border py-2 transition-colors",
                    isSelected ? "border-[#00ffff]/40 bg-[#00ffff]/10" : "border-white/[0.08] bg-[#0a0a0f] hover:border-white/[0.15]",
                    isDayToday && !isSelected && "border-[#a78bfa]/30"
                  )}>
                    <span className={cn("text-[10px] font-bold uppercase", isSelected ? "text-[#00ffff]" : isDayToday ? "text-[#a78bfa]" : "text-[#555555]")}>
                      {format(d, "EEE", { locale: dateLocale })}
                    </span>
                    <span className={cn("text-lg font-bold", isSelected ? "text-white" : isDayToday ? "text-[#a78bfa]" : "text-white")}>
                      {d.getDate()}
                    </span>
                    <div className="mt-1 flex h-1.5 w-1.5 gap-0.5">
                      {dayWorkouts.slice(0, 3).map((_, wi) => <div key={wi} className="h-1.5 w-1.5 rounded-full bg-[#00ffff]"></div>)}
                    </div>
                  </button>
                </div>
              )
            })}
          </div>

          {/* Selected Day Workouts List */}
          <div className="mt-4 border-t border-white/[0.08] pt-6">
            {(() => {
              const selectedWorkouts = filtered.filter(w => {
                const dateStr = w.scheduledDate ? w.scheduledDate.toISOString().split("T")[0] : ""
                if (!dateStr) return false
                const wd = new Date(dateStr + "T12:00:00")
                return wd.getDate() === calendarDate.getDate() && wd.getMonth() === calendarDate.getMonth() && wd.getFullYear() === calendarDate.getFullYear()
              })

              if (selectedWorkouts.length === 0) {
                return (
                  <div className="flex flex-col items-center justify-center py-6 text-center">
                    <span className="text-sm font-medium text-white">{format(calendarDate, "EEEE, MMM d", { locale: dateLocale })}</span>
                    <p className="mt-1 text-xs text-[#555555]">{t.workouts.noDayWorkouts}</p>
                  </div>
                )
              }

              return (
                <div className="space-y-3">
                  <p className="mb-3 text-xs font-bold uppercase tracking-wider text-[#555555]">
                    {isToday(calendarDate) ? t.workouts.today : format(calendarDate, "EEEE, MMM d", { locale: dateLocale })}
                  </p>
                  {selectedWorkouts.map((workout) => (
                    <WorkoutCard key={workout.id} workout={workout} onClick={() => setDetailWorkout(workout)} onDelete={handleDelete} onAssign={handleAssign} isExpired={isExpired} />
                  ))}
                </div>
              )
            })()}
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {grouped.map(({ label, items }) => (
            <div key={label}>
              <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-[#555555]">{label}</h3>
              <div className="space-y-3">
                {items.map((workout) => (
                  <WorkoutCard key={workout.id} workout={workout} onClick={() => setDetailWorkout(workout)} onDelete={handleDelete} onAssign={handleAssign} isExpired={isExpired} />
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Panels / Modals */}
      <WorkoutDetailSheet
        workout={detailWorkout}
        open={!!detailWorkout}
        onOpenChange={(v) => {
          if (v) return
          setDetailWorkout(null)
          // Sets logged inside the sheet change the card's status and progress.
          void fetchWorkouts()
        }}
        onWorkoutUpdated={fetchWorkouts}
      />
      <WorkoutBuilderSheet open={builderOpen} onOpenChange={setBuilderOpen} onSave={handleCreate} saving={saving} />
      <AssignWorkoutModal open={assignModalOpen} onOpenChange={(v) => { setAssignModalOpen(v); if (!v) setAssigningWorkoutId(null) }} preselectedTemplateId={assigningWorkoutId ?? undefined} />
    </div>
  )
}
