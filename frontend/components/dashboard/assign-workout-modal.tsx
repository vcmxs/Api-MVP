"use client"

import { useState, useEffect, useCallback, type ReactNode } from "react"
import {
  X, Search, Dumbbell, Users, CalendarDays, Check, Loader2,
  AlertCircle, Info, Plus, ChevronRight, ArrowLeft,
} from "lucide-react"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Calendar } from "@/components/ui/calendar"
import { NumberField } from "@/components/ui/number-field"
import { cn } from "@/lib/utils"
import { format } from "date-fns"
import { apiFetch, getUserInfo } from "@/lib/api"
import { getCoachNoteDraft } from "@/lib/exercise-notes"
import { useT } from "@/lib/i18n"
import { normalizeLoadUnit, type LoadUnit } from "@/lib/format"
import { isPaymentInactive } from "@/lib/trainee-payment"
import { suggestsUnilateral } from "@/lib/unilateral"
import { ExercisePickerSheet } from "./exercise-picker-sheet"
import { BackButton } from "./back-button"
import { EffortFields, type EffortPatch } from "./effort-fields"
import { LoadUnitToggle } from "./load-unit-toggle"
import { PreviousSessionChips } from "./previous-session-chips"
import { RepsPairField, UnilateralToggle } from "./reps-pair-field"
import {
  DragHandle, ReorderArrows, SupersetToggle, linkedGroupSize, linkRingClass, moveItem, newExerciseRowId, useExerciseReorder,
} from "./exercise-reorder"
import { getTraineeLimit } from "@/lib/subscription-tiers"
import {
  asRowId,
  buildPrescriptionPayload,
  findDroppedLogSets,
  type DraftExercise,
} from "@/lib/workout-prescription"

// ── Types ──────────────────────────────────────────────────────────────────

/** A set the trainee already logged for an exercise of the plan being edited. */
interface ExistingSetLog {
  set_number?: number
  setNumber?: number
  completed?: boolean
  is_completed?: boolean
}

interface ExistingWorkout {
  id: number
  name: string
  description?: string
  scheduledDate?: string
  traineeId?: number
  traineeName?: string
  status?: string
  exercises?: { id: number; name: string; nameCanonical?: string; exerciseLibraryId?: number | null; exercise_library_id?: number | null; sets: number; reps: number; targetWeight?: number; target_weight?: number; weightUnit?: string; weight_unit?: string; notes?: string; is_cardio?: boolean | number; isUnilateral?: boolean | number; is_unilateral?: boolean | number; repsLeft?: number | null; repsRight?: number | null; reps_left?: number | null; reps_right?: number | null; track_rpe?: boolean | number; track_rir?: boolean | number; restTime?: number; rest_time?: number; rpe?: number | null; rir?: number | null; trackRpe?: boolean | number; trackRir?: boolean | number; targetDistance?: number; targetDuration?: number; target_distance?: number; target_duration?: number; logs?: ExistingSetLog[] }[]
}

interface ApiProgram {
  id: number
  name: string
  hex_color?: string
  workout_count?: number
}

interface ApiProgramWorkout {
  id: number
  name: string
  description?: string
  exercises?: { id: number; name: string; nameCanonical?: string; exerciseLibraryId?: number | null; exercise_library_id?: number | null; sets: number; reps: number; targetWeight?: number; target_weight?: number; weightUnit?: string; weight_unit?: string; notes?: string; is_cardio?: boolean | number; isUnilateral?: boolean | number; is_unilateral?: boolean | number; repsLeft?: number | null; repsRight?: number | null; reps_left?: number | null; reps_right?: number | null; track_rpe?: boolean | number; track_rir?: boolean | number; trackRpe?: boolean | number; trackRir?: boolean | number; rpe?: number | null; rir?: number | null; restTime?: number; rest_time?: number }[]
}

interface Trainee {
  id: number
  name: string
  email: string
  subscriptionTier?: string
  isOverLimit?: boolean
  /** Coach-assigned subscription (already returned by `GET /coaches/:id/trainees`). */
  coach_subscription_status?: string
  coach_subscription_end_date?: string
}

/**
 * A trainee can only receive a new workout when they hold one of the coach's
 * plan slots *and* their coach-assigned subscription is live. The slot rule is
 * the same tier limit as before; the payment rule was missing here even though
 * `TraineesView` already badges those trainees as "Expired".
 */
function isTraineeLocked(trainee: Trainee) {
  return trainee.isOverLimit === true || isPaymentInactive(trainee)
}

interface BuilderExercise {
  id: string
  /**
   * `exercises.id` of the plan row this came from, set only while editing an
   * assigned plan. The API updates those rows in place, which is what keeps
   * their logged sets; rows without it are inserted as new exercises.
   */
  exerciseId?: number
  /** Catalog row behind the display name; lets the API localise it later. */
  exerciseLibraryId?: number
  name: string
  sets: number
  reps: number
  weight: number
  /**
   * How the load is counted: kilos on the bar or plates on a machine stack.
   * Stored in `weight_unit`, so no schema change is needed for plate support.
   */
  weightUnit: LoadUnit
  notes: string
  isCardio: boolean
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

// ── Mini exercise row for the builder ─────────────────────────────────────

function BuilderRow({ ex, index, onChange, onEffortChange, onRemove, onPick, historySubjectId, workoutDate, dragHandle, reorderArrows }: {
  ex: BuilderExercise
  index: number
  onChange: (id: string, field: keyof BuilderExercise, value: string | number | boolean) => void
  onEffortChange: (id: string, patch: EffortPatch) => void
  onRemove: (id: string) => void
  onPick: (id: string) => void
  /** Whose logs to read: the trainee being assigned, defaulting to the signed-in coach. */
  historySubjectId?: number
  /** Day of the assignment, so "previous" is the session scheduled before it. */
  workoutDate?: string
  dragHandle?: ReactNode
  reorderArrows?: ReactNode
}) {
  const { t } = useT()

  return (
    <div className="rounded-xl border border-white/[0.08] bg-[#0a0a0f] p-3">
      <div className="mb-2 flex items-center gap-1.5">
        {dragHandle}
        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-[10px] font-bold text-[#555555]">{index + 1}</span>
        <button onClick={() => onPick(ex.id)}
          className={cn("flex min-w-0 flex-1 items-center gap-2 rounded-lg border px-2 py-1.5 text-left text-xs transition-colors hover:border-[#00ffff]/40",
            ex.name ? "border-white/[0.08] bg-[#161b22] font-medium text-white" : "border-dashed border-white/[0.12] text-[#555555]")}>
          <Dumbbell className="h-3 w-3 shrink-0 text-[#555555]" />
          <span className="min-w-0 flex-1 break-words">{ex.name || "Select exercise…"}</span>
          {ex.isCardio && <span className="shrink-0 rounded px-1 text-[9px] font-bold uppercase" style={{ backgroundColor: "rgba(0,255,255,0.12)", color: "#00ffff" }}>Cardio</span>}
          {!ex.isCardio && ex.name && suggestsUnilateral(ex) && (
            <UnilateralToggle
              active={!!ex.isUnilateral}
              onToggle={() => onChange(ex.id, "isUnilateral", !ex.isUnilateral)}
            />
          )}
        </button>
        {reorderArrows}
        <button onClick={() => onRemove(ex.id)} className="text-[#555555] hover:text-[#ff4444]"><X className="h-3.5 w-3.5" /></button>
      </div>
      {!ex.isCardio && ex.name && (
        <PreviousSessionChips
          exerciseName={ex.name}
          workoutDate={workoutDate}
          subjectId={historySubjectId}
          weightUnit={ex.weightUnit}
        />
      )}
      <div className={cn("grid gap-2", ex.isCardio ? "grid-cols-2" : "grid-cols-3")}>
        <div>
          <label className="mb-0.5 flex h-5 items-center text-[9px] text-[#555555]">Sets</label>
          <NumberField value={ex.sets} decimal={false} min={0} max={50}
            onChange={(v) => onChange(ex.id, "sets", v)} className="bg-[#161b22]" />
        </div>
        {ex.isCardio ? (
          <div>
            <label className="mb-0.5 flex h-5 items-center text-[9px] text-[#555555]">Duration (min)</label>
            <NumberField value={ex.reps} min={0} max={999}
              onChange={(v) => onChange(ex.id, "reps", v)} className="bg-[#161b22]" />
          </div>
        ) : (
          <>
            {ex.isUnilateral ? (
              <div className="min-w-0">
                <label className="mb-0.5 flex h-5 items-center text-[9px] text-[#555555]">Reps</label>
                <RepsPairField
                  left={ex.repsLeft ?? ex.reps}
                  right={ex.repsRight ?? ex.reps}
                  onChange={(side, value) => onChange(ex.id, side === "left" ? "repsLeft" : "repsRight", value)}
                  inputClassName="bg-[#161b22]"
                  // Marker inside the field: the row must keep the height it has
                  // when the exercise is bilateral.
                  labelPlacement="inside"
                />
              </div>
            ) : (
              <div>
                <label className="mb-0.5 flex h-5 items-center text-[9px] text-[#555555]">Reps</label>
                <NumberField value={ex.reps} decimal={false} min={0} max={999}
                  onChange={(v) => onChange(ex.id, "reps", v)} className="bg-[#161b22]" />
              </div>
            )}
            <div>
              <div className="mb-0.5 flex h-5 items-center">
                <LoadUnitToggle value={ex.weightUnit} onChange={(unit) => onChange(ex.id, "weightUnit", unit)} />
              </div>
              <NumberField value={ex.weight} min={0} max={2000}
                onChange={(v) => onChange(ex.id, "weight", v)} className="bg-[#161b22]" />
            </div>
          </>
        )}
      </div>
      {!ex.isCardio && (
        <EffortFields
          rpe={ex.rpe}
          rir={ex.rir}
          trackRpe={ex.trackRpe}
          trackRir={ex.trackRir}
          onChange={(patch) => onEffortChange(ex.id, patch)}
          inputClassName="bg-[#161b22]"
        />
      )}
      <div className="mt-2">
        <label className="mb-1 block text-[10px] text-[#555555]">{t.workouts.coachNote}</label>
        <textarea
          value={ex.notes}
          onChange={(e) => onChange(ex.id, "notes", e.target.value)}
          placeholder={t.workouts.coachNotePlaceholder}
          rows={2}
          className="w-full resize-y rounded-lg border border-white/[0.08] bg-[#161b22] px-2 py-1.5 text-xs text-white placeholder:text-[#555555] focus:border-[#00ffff]/40 focus:outline-none"
        />
      </div>
    </div>
  )
}

// ── Props ──────────────────────────────────────────────────────────────────

interface AssignWorkoutModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  preselectedTraineeId?: number
  preselectedTemplateId?: number
  preselectedWorkout?: ExistingWorkout
  /**
   * Edit mode: the plan already exists (coach opened it from the trainee
   * detail sheet). The trainee step is skipped and submit issues a PUT with the
   * complete exercise list instead of creating a new assignment.
   */
  editWorkout?: ExistingWorkout
  onAssigned?: () => void
}

// ── Main component ─────────────────────────────────────────────────────────

export function AssignWorkoutModal({
  open, onOpenChange, preselectedTraineeId, preselectedTemplateId, preselectedWorkout, editWorkout, onAssigned,
}: AssignWorkoutModalProps) {
  const user = getUserInfo()
  const { t } = useT()
  const isEditing = !!editWorkout

  type Step = "workout" | "build" | "trainee" | "date"
  const [step, setStep] = useState<Step>("workout")

  // Program folder browser
  const [programs, setPrograms] = useState<ApiProgram[]>([])
  const [programsLoading, setProgramsLoading] = useState(false)
  const [openProgramId, setOpenProgramId] = useState<number | null>(null)
  const [programWorkouts, setProgramWorkouts] = useState<ApiProgramWorkout[]>([])
  const [programWorkoutsLoading, setProgramWorkoutsLoading] = useState(false)
  const [workoutSearch, setWorkoutSearch] = useState("")

  // Trainees
  const [trainees, setTrainees] = useState<Trainee[]>([])
  const [traineesLoading, setTraineesLoading] = useState(false)
  const [traineeSearch, setTraineeSearch] = useState("")

  // Selections
  const [selectedTrainee, setSelectedTrainee] = useState<Trainee | null>(null)
  const [scheduledDate, setScheduledDate] = useState<Date>(new Date())
  const [datePickerOpen, setDatePickerOpen] = useState(false)

  // Builder state (for "create new" path)
  const [buildName, setBuildName] = useState("")
  const [buildDesc, setBuildDesc] = useState("")
  const [buildExercises, setBuildExercises] = useState<BuilderExercise[]>([])
  const [pickerTargetId, setPickerTargetId] = useState<string | null>(null)

  // Submit
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState("")
  const [loadError, setLoadError] = useState("")

  // ── Load data ──────────────────────────────────────────────────────────

  const fetchPrograms = useCallback(async () => {
    if (!user?.id) return
    setProgramsLoading(true)
    try {
      const data = await apiFetch<{ programs: ApiProgram[] }>(`/programs/users/${user.id}`)
      setPrograms(data.programs ?? [])
    } catch { setPrograms([]) }
    finally { setProgramsLoading(false) }
  }, [user?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const fetchProgramWorkouts = useCallback(async (programId: number) => {
    setProgramWorkoutsLoading(true)
    try {
      const data = await apiFetch<{ workouts: ApiProgramWorkout[] }>(`/programs/${programId}/workouts`)
      setProgramWorkouts(data.workouts ?? [])
    } catch { setProgramWorkouts([]) }
    finally { setProgramWorkoutsLoading(false) }
  }, [])

  const fetchTrainees = useCallback(async () => {
    if (!user?.id) return
    setTraineesLoading(true)
    try {
      const data = await apiFetch<Trainee[] | { trainees: Trainee[] }>(`/coaches/${user.id}/trainees`)
      const fetched = Array.isArray(data) ? data : ((data as { trainees: Trainee[] }).trainees ?? [])
      
      const endDate = user.subscription_end_date ?? user.subscriptionEndDate ?? user.subscriptionExpiry ?? user.coachSubscriptionEndDate ?? user.coach_subscription_end_date
      const isSubExpired = endDate ? new Date(endDate).getTime() < Date.now() : false
      const rawTier = user.subscriptionTier ?? user.subscription_tier ?? "starter"
      const userTier = isSubExpired ? "starter" : rawTier
      const currentLimit = getTraineeLimit(userTier)
      
      const realTrainees = fetched.filter(t => t.id !== user.id).map((t, i) => ({
        ...t,
        isOverLimit: i >= currentLimit
      }))
      
      const meAsTrainee: Trainee = { id: user.id, name: `${user.name || "Coach"} (Me)`, email: user.email || "", isOverLimit: false }
      setTrainees([meAsTrainee, ...realTrainees])
    } catch (e) {
      const meAsTrainee: Trainee = { id: user.id, name: `${user.name || "Coach"} (Me)`, email: user.email || "" }
      setTrainees([meAsTrainee])
      setLoadError(e instanceof Error ? e.message : "Failed to load trainees")
    } finally { setTraineesLoading(false) }
  }, [user?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const loadWorkoutIntoBuilder = (workout: ExistingWorkout, opts?: { keepExerciseIds?: boolean }) => {
    // Only the plan being edited shares ids with the rows the builder will
    // write back; a library template or another plan must never be touched, so
    // its exercises are always inserted as new rows.
    const keepIds = opts?.keepExerciseIds === true
    setBuildName(workout.name)
    setBuildDesc(workout.description || "")
    setBuildExercises((workout.exercises ?? []).map((ex, i) => {
      const isCardio = !!ex.is_cardio
      const isUnilateral = !isCardio && !!(ex.isUnilateral ?? ex.is_unilateral)
      return {
        id: `ex-${ex.id}-${Date.now()}-${i}`,
        exerciseId: keepIds ? asRowId(ex.id) : undefined,
        exerciseLibraryId: ex.exerciseLibraryId ?? ex.exercise_library_id ?? undefined,
        name: ex.name,
        sets: ex.sets,
        reps: ex.reps,
        weight: ex.targetWeight ?? (ex as any).target_weight ?? 0,
        weightUnit: normalizeLoadUnit(ex.weightUnit ?? ex.weight_unit),
        notes: getCoachNoteDraft(ex.notes, user?.id),
        isCardio,
        isSuperset: ex.restTime === -1 || (ex as any).rest_time === -1,
        // Per-side target: both sides fall back to the shared reps so a plan
        // saved before 019 still opens with a usable pair.
        isUnilateral,
        repsLeft: Number(ex.reps_left ?? ex.repsLeft ?? ex.reps ?? 0) || 0,
        repsRight: Number(ex.reps_right ?? ex.repsRight ?? ex.reps ?? 0) || 0,
        // The effort target and its two flags travel with the row: dropping them
        // here is what used to turn RPE/RIR off on every assignment.
        rpe: ex.rpe ?? null,
        rir: ex.rir ?? null,
        trackRpe: !!(ex.trackRpe ?? ex.track_rpe ?? 0),
        trackRir: !!(ex.trackRir ?? ex.track_rir ?? 0),
      }
    }))
  }

  useEffect(() => {
    if (!open) return
    // Reset
    setSubmitError(""); setLoadError("")
    setWorkoutSearch(""); setTraineeSearch("")
    setBuildName(""); setBuildDesc(""); setBuildExercises([])
    setPickerTargetId(null)
    setOpenProgramId(null); setProgramWorkouts([])

    setSelectedTrainee(null)
    setScheduledDate(new Date())

    if (editWorkout) {
      // Edit mode: same builder, but the plan already exists. Carry the row ids
      // so the save updates them instead of recreating the prescription, which
      // would cascade-delete every set already logged.
      loadWorkoutIntoBuilder(editWorkout, { keepExerciseIds: true })
      const when = editWorkout.scheduledDate
        ? new Date(`${String(editWorkout.scheduledDate).split("T")[0]}T12:00:00`)
        : new Date()
      setScheduledDate(Number.isNaN(when.getTime()) ? new Date() : when)
      setSelectedTrainee(editWorkout.traineeId
        ? { id: editWorkout.traineeId, name: editWorkout.traineeName ?? "Client", email: "" }
        : null)
      setStep("build")
    } else if (preselectedWorkout) {
      loadWorkoutIntoBuilder(preselectedWorkout)
      setStep(preselectedTraineeId ? "build" : "trainee")
    } else {
      setStep(preselectedTraineeId ? "workout" : "trainee")
      if (!preselectedTraineeId) fetchPrograms()
    }
    // The trainee list is unreachable while editing (the build step's Back
    // closes the dialog, it never returns to the picker), and for a trainee
    // editing their own routine `GET /coaches/:id/trainees` answers 403 and
    // would surface a misleading error banner over the builder.
    if (!editWorkout) fetchTrainees()
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (openProgramId !== null) fetchProgramWorkouts(openProgramId)
  }, [openProgramId]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (preselectedTraineeId && trainees.length > 0) {
      const match = trainees.find((trainee) => trainee.id === preselectedTraineeId)
      // Skip locked trainees: `canAdvance` would otherwise let the coach submit
      // an assignment for a trainee that is not eligible.
      if (match && !isTraineeLocked(match)) setSelectedTrainee(match)
    }
  }, [preselectedTraineeId, trainees]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── Builder helpers ────────────────────────────────────────────────────

  const addBuilderEx = () => {
    const newId = newExerciseRowId()
    setBuildExercises(prev => [...prev, {
      id: newId, name: "", sets: 3, reps: 10, weight: 0, weightUnit: "kg", notes: "",
      isCardio: false, isSuperset: false, trackRpe: false, trackRir: false, rpe: null, rir: null,
      isUnilateral: false, repsLeft: 10, repsRight: 10,
    }])
    setPickerTargetId(newId)
  }

  const updateBuilderEx = (id: string, field: keyof BuilderExercise, value: string | number | boolean) =>
    setBuildExercises(prev => prev.map(ex => {
      if (ex.id !== id) return ex
      // Turning per-side on seeds both sides with the reps the row already had.
      const seeded = field === "isUnilateral" && value
        ? { repsLeft: ex.repsLeft || ex.reps, repsRight: ex.repsRight || ex.reps }
        : {}
      return {
        ...ex,
        [field]: value,
        ...seeded,
        ...(field === "name" ? { exerciseLibraryId: undefined } : {}),
      }
    }))

  const updateBuilderEffort = (id: string, patch: EffortPatch) =>
    setBuildExercises(prev => prev.map(ex => ex.id === id ? { ...ex, ...patch } : ex))

  const removeBuilderEx = (id: string) =>
    setBuildExercises(prev => prev.filter(ex => ex.id !== id))

  const reorder = useExerciseReorder((from, to) =>
    setBuildExercises(prev => moveItem(prev, from, to)))


  const handlePickEx = ({ name: exName, isCardio, isUnilateral, exerciseLibraryId }: { name: string; isCardio: boolean; isUnilateral?: boolean; exerciseLibraryId?: number | null }) => {
    if (!pickerTargetId) return
    // The picker closes itself after a pick, so just fill the row that opened it.
    // Picking a *different* exercise turns the row into a replacement, not a
    // rename: dropping the id makes the save delete the old exercise (with its
    // logged sets) and insert the new one, instead of renaming a row and
    // inheriting someone else's history.
    setBuildExercises(prev => prev.map(ex => ex.id === pickerTargetId
      ? {
          ...ex,
          name: exName,
          isCardio,
          // Cardio never prescribes reps per side; a unilateral movement starts
          // both sides at the reps the row already carries.
          isUnilateral: isCardio ? false : (isUnilateral ?? false),
          ...(isCardio ? {} : isUnilateral ? { repsLeft: ex.repsLeft || ex.reps, repsRight: ex.repsRight || ex.reps } : {}),
          exerciseLibraryId: exerciseLibraryId ?? undefined,
          exerciseId: ex.name === exName ? ex.exerciseId : undefined,
          // A different movement means a different effort target.
          ...(ex.name === exName ? {} : { rpe: null, rir: null, trackRpe: false, trackRir: false }),
        }
      : ex))
  }

  const handlePickerDone = () => {
    setBuildExercises(prev => prev.filter(ex => ex.name.trim()))
    setPickerTargetId(null)
  }

  // ── Submit ─────────────────────────────────────────────────────────────

  // Which rows a save would cost logged sets is decided by the same helper the
  // in-place editor uses (`findDroppedLogSets` in `lib/workout-prescription`), so
  // the create/edit builders and the session editor all warn identically.

  const handleAssign = async () => {
    const traineeId = selectedTrainee?.id
    if (!user?.id) return
    if (!isEditing && !traineeId) return
    // Adding or reordering exercises keeps every logged set, so the warning is
    // raised only when this save would actually drop some (a removed exercise or
    // fewer sets than already logged).
    const losing = findDroppedLogSets(buildExercises, isEditing ? editWorkout?.exercises : undefined)
    if (losing.length > 0) {
      const names = losing.length > 3
        ? `${losing.slice(0, 3).join(", ")} +${losing.length - 3}`
        : losing.join(", ")
      if (!window.confirm(t.workouts.editLogsWarning.replace("{exercises}", names))) return
    }
    setSubmitting(true); setSubmitError("")
    try {
      // The builder rows already are draft rows. `buildPrescriptionPayload` keeps
      // the id of every entry that came from the plan (so its logged sets survive),
      // re-encodes superset members as `rest_time = -1`, carries the plan's rest
      // time and cardio/RPE settings over, and writes untouched coach notes back
      // verbatim instead of re-stamping them with the current user.
      const draftRows: DraftExercise[] = buildExercises.map(ex => ({
        rowId: ex.id,
        exerciseId: ex.exerciseId,
        exerciseLibraryId: ex.exerciseLibraryId,
        name: ex.name,
        sets: ex.sets,
        reps: ex.reps,
        weight: ex.weight,
        weightUnit: ex.weightUnit,
        notes: ex.notes,
        notesTouched: false,
        isCardio: ex.isCardio,
        // Per-side prescription: without these three fields the payload builder
        // would save the row as bilateral and drop the pair.
        isUnilateral: !!ex.isUnilateral && !ex.isCardio,
        repsLeft: ex.repsLeft ?? ex.reps,
        repsRight: ex.repsRight ?? ex.reps,
        isSuperset: Boolean(ex.isSuperset),
        // Without these the payload builder has nothing to send for a new
        // assignment and the template's RPE/RIR would be dropped.
        rpe: ex.rpe ?? null,
        rir: ex.rir ?? null,
        trackRpe: ex.trackRpe ?? false,
        trackRir: ex.trackRir ?? false,
      }))
      const exercises = buildPrescriptionPayload(
        draftRows,
        isEditing ? editWorkout?.exercises : undefined,
        user,
      )

      if (isEditing && editWorkout) {
        // The API updates the rows that keep their id and re-creates the rest in
        // one transaction; the completed guard lives server-side
        // (`middleware/plan-access.js`). `deletedLogs` reports the sets the save
        // had to drop, so the confirmation is not only a warning.
        const saved = await apiFetch<{ deletedLogs?: number }>(`/workout-plans/${editWorkout.id}`, {
          method: "PUT",
          body: JSON.stringify({
            name: buildName,
            description: buildDesc,
            scheduledDate: format(scheduledDate, "yyyy-MM-dd"),
            exercises,
          }),
        })

        const updatedMsg = t.workouts.updatedSuccess.replace("{trainee}", editWorkout.traineeName ?? selectedTrainee?.name ?? "")
        const droppedSets = saved?.deletedLogs ?? 0
        alert(droppedSets > 0
          ? `${updatedMsg} ${t.workouts.editLogsDeleted.replace("{count}", String(droppedSets))}`
          : updatedMsg)
      } else {
        await apiFetch("/workout-plans", {
          method: "POST",
          body: JSON.stringify({
            traineeId,
            coachId: user.id,
            name: buildName,
            description: buildDesc,
            scheduledDate: format(scheduledDate, "yyyy-MM-dd"),
            exercises,
          }),
        })

        const successMsg = t.workouts.assignedSuccess
          .replace("{workout}", buildName || "Workout")
          .replace("{trainee}", selectedTrainee?.name ?? "")
          .replace("{date}", format(scheduledDate, "MMM d, yyyy"))
        alert(successMsg)
      }

      onAssigned?.()
      onOpenChange(false)
    } catch (e) {
      setSubmitError(e instanceof Error ? e.message : (isEditing ? t.workouts.updateError : "Failed to assign workout"))
    } finally { setSubmitting(false) }
  }

  // ── Step navigation ────────────────────────────────────────────────────

  const handleNext = () => {
    if (step === "trainee") {
      setStep(preselectedWorkout ? "build" : "workout")
    } else if (step === "workout") {
      setStep("build")
    } else if (step === "build") {
      setStep("date")
    } else {
      handleAssign()
    }
  }

  const handleBack = () => {
    if (step === "workout") {
      if (preselectedTraineeId) onOpenChange(false)
      else setStep("trainee")
    } else if (step === "build") {
      if (isEditing) {
        onOpenChange(false)
      } else if (preselectedWorkout) {
        if (preselectedTraineeId) onOpenChange(false)
        else setStep("trainee")
      } else {
        setStep("workout")
      }
    } else if (step === "date") {
      setStep("build")
    } else if (step === "trainee") {
      onOpenChange(false)
    }
  }

  const canAdvance =
    step === "workout" ? false :
    step === "build" ? !!buildName.trim() && buildExercises.filter(e => e.name.trim()).length > 0 :
    step === "trainee" ? !!selectedTrainee : true

  const filteredProgramWorkouts = programWorkouts.filter(w => w.name.toLowerCase().includes(workoutSearch.toLowerCase()))
  const filteredTrainees = trainees.filter(t =>
    t.name.toLowerCase().includes(traineeSearch.toLowerCase()) ||
    t.email.toLowerCase().includes(traineeSearch.toLowerCase())
  )

  const tierColor: Record<string, string> = {
    BRONZE: "#cd7f32", SILVER: "#c0c0c0", GOLD: "#ffd700", PLATINUM: "#e5e4e2",
  }

  const stepLabel: Record<Step, string> = {
    workout: "Select Workout",
    build: "Build Workout",
    trainee: "Select Client",
    date: "Schedule Date",
  }

  // ── Render ─────────────────────────────────────────────────────────────

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          className="max-h-[90vh] border-[#00ffff]/20 bg-[#161b22] p-0 sm:max-w-lg overflow-hidden flex flex-col"
          style={{ zIndex: 200 }}
          showCloseButton={false}
          onInteractOutside={(e) => { if (pickerTargetId) e.preventDefault() }}
        >
          {/* Header */}
          <DialogHeader className="flex-row items-center gap-3 border-b border-white/[0.08] px-6 py-4">
            <BackButton onClick={() => onOpenChange(false)} label={t.common.back} />
            <DialogTitle className="min-w-0 flex-1 truncate text-lg font-bold text-white">{step === "build" && isEditing ? t.workouts.editWorkoutTitle : stepLabel[step]}</DialogTitle>
          </DialogHeader>

          {loadError && (
            <div className="mx-6 mt-4 flex items-center gap-2 rounded-xl border border-[#ff4444]/30 bg-[#ff4444]/10 px-4 py-3 text-sm text-[#ff4444]">
              <AlertCircle className="h-4 w-4 shrink-0" />{loadError}
            </div>
          )}

          {/* Content */}
          <div className="flex-1 overflow-y-auto px-6 py-4">

            {/* ── STEP: workout ── */}
            {step === "workout" && (
              <div className="space-y-3">
                {/* Build new */}
                <button
                  onClick={() => { setBuildName(""); setBuildDesc(""); setBuildExercises([]); setStep("build") }}
                  className="flex w-full items-center gap-4 rounded-xl border border-dashed border-[#00ffff]/30 bg-[#00ffff]/5 p-4 text-left transition-all hover:border-[#00ffff]/60 hover:bg-[#00ffff]/10"
                >
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#00ffff]/20">
                    <Plus className="h-5 w-5 text-[#00ffff]" />
                  </div>
                  <div>
                    <p className="font-semibold text-[#00ffff]">Build new workout</p>
                    <p className="text-xs text-[#888888]">Create a workout from scratch</p>
                  </div>
                </button>

                <div className="flex items-center gap-3">
                  <div className="h-px flex-1 bg-white/[0.06]" />
                  <span className="text-xs text-[#555555]">or pick from your library</span>
                  <div className="h-px flex-1 bg-white/[0.06]" />
                </div>

                {/* Folder browser — back button when inside a folder */}
                {openProgramId !== null ? (
                  <>
                    <div className="flex items-center gap-2">
                      <button onClick={() => { setOpenProgramId(null); setProgramWorkouts([]); setWorkoutSearch("") }}
                        className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.08] text-[#888888] hover:text-white">
                        <ArrowLeft className="h-4 w-4" />
                      </button>
                      <span className="text-sm font-semibold text-white">
                        {programs.find(p => p.id === openProgramId)?.name ?? "Folder"}
                      </span>
                    </div>
                    <div className="relative">
                      <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#555555]" />
                      <input value={workoutSearch} onChange={(e) => setWorkoutSearch(e.target.value)}
                        placeholder="Search workouts..."
                        className="w-full rounded-xl border border-white/[0.08] bg-[#0a0a0f] py-2.5 pl-9 pr-4 text-sm text-white placeholder:text-[#555555] focus:border-[#00ffff]/50 focus:outline-none" />
                    </div>
                    {programWorkoutsLoading ? (
                      <div className="flex justify-center py-8"><Loader2 className="h-6 w-6 animate-spin text-[#00ffff]" /></div>
                    ) : filteredProgramWorkouts.length === 0 ? (
                      <div className="flex flex-col items-center py-8 text-[#555555]">
                        <Dumbbell className="mb-2 h-7 w-7" />
                        <p className="text-sm">{programWorkouts.length === 0 ? "No workouts in this folder." : "No matches."}</p>
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {filteredProgramWorkouts.map((w) => {
                          const folderColor = programs.find(p => p.id === openProgramId)?.hex_color ?? "#a78bfa"
                          const asExisting: ExistingWorkout = {
                            id: w.id, name: w.name, description: w.description,
                            exercises: (w.exercises ?? []).map(ex => ({
                              id: ex.id, name: ex.name, nameCanonical: ex.nameCanonical,
                              exerciseLibraryId: ex.exerciseLibraryId ?? ex.exercise_library_id,
                              sets: ex.sets, reps: ex.reps,
                              targetWeight: ex.targetWeight ?? ex.target_weight,
                              weightUnit: ex.weightUnit ?? ex.weight_unit ?? "kg",
                              notes: ex.notes, is_cardio: ex.is_cardio,
                              track_rpe: ex.track_rpe, track_rir: ex.track_rir,
                              trackRpe: ex.trackRpe ?? ex.track_rpe,
                              trackRir: ex.trackRir ?? ex.track_rir,
                              rpe: ex.rpe, rir: ex.rir,
                              // Per-side target of a unilateral template row.
                              is_unilateral: (ex.is_unilateral ?? ex.isUnilateral) ? 1 : 0,
                              isUnilateral: !!(ex.is_unilateral ?? ex.isUnilateral),
                              reps_left: ex.reps_left ?? ex.repsLeft ?? null,
                              reps_right: ex.reps_right ?? ex.repsRight ?? null,
                              // `restTime: -1` marks a bi-serie row; losing it here
                              // would drop the pairing when the workout is loaded.
                              restTime: ex.restTime ?? ex.rest_time,
                            }))
                          }
                          return (
                            <button key={w.id} onClick={() => { loadWorkoutIntoBuilder(asExisting); setStep("build") }}
                              className="flex w-full items-center gap-4 rounded-xl border border-white/[0.08] bg-[#0a0a0f] p-4 text-left transition-all hover:border-[#00ffff]/50">
                              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl" style={{ backgroundColor: `${folderColor}18` }}>
                                <Dumbbell className="h-5 w-5" style={{ color: folderColor }} />
                              </div>
                              <div className="min-w-0 flex-1">
                                <p className="truncate font-medium text-white">{w.name}</p>
                                {w.description && <p className="truncate text-xs text-[#888888]">{w.description}</p>}
                                {w.exercises && <p className="text-xs text-[#555555]">{w.exercises.length} exercise{w.exercises.length !== 1 ? "s" : ""}</p>}
                              </div>
                              <ChevronRight className="h-5 w-5 shrink-0 text-[#555555]" />
                            </button>
                          )
                        })}
                      </div>
                    )}
                  </>
                ) : (
                  /* Program folder list */
                  programsLoading ? (
                    <div className="flex justify-center py-8"><Loader2 className="h-6 w-6 animate-spin text-[#00ffff]" /></div>
                  ) : programs.length === 0 ? (
                    <div className="flex flex-col items-center py-8 text-[#555555]">
                      <Dumbbell className="mb-2 h-7 w-7" />
                      <p className="text-sm">No program folders yet.</p>
                      <p className="mt-1 text-xs">Create folders in the Programs section to organize your workouts.</p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {programs.map((p) => {
                        const color = p.hex_color ?? "#a78bfa"
                        return (
                          <button key={p.id} onClick={() => { setOpenProgramId(p.id); setWorkoutSearch("") }}
                            className="flex w-full items-center gap-4 rounded-xl border border-white/[0.08] bg-[#0a0a0f] p-4 text-left transition-all hover:border-white/[0.15]"
                            style={{ borderLeftWidth: "3px", borderLeftColor: color }}>
                            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl" style={{ backgroundColor: `${color}18` }}>
                              <ChevronRight className="h-4 w-4" style={{ color }} />
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="font-medium text-white">{p.name}</p>
                              <p className="text-xs text-[#555555]">{p.workout_count ?? 0} workout{(p.workout_count ?? 0) !== 1 ? "s" : ""}</p>
                            </div>
                            <ChevronRight className="h-4 w-4 shrink-0 text-[#555555]" />
                          </button>
                        )
                      })}
                    </div>
                  )
                )}
              </div>
            )}

            {/* ── STEP: build ── */}
            {step === "build" && (
              <div className="space-y-4">
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-[#888888]">Workout Name</label>
                  <input type="text" value={buildName} onChange={(e) => setBuildName(e.target.value)}
                    placeholder="e.g., Upper Body Strength"
                    className="w-full rounded-xl border border-white/[0.08] bg-[#0a0a0f] px-4 py-2.5 text-white placeholder:text-[#555555] focus:border-[#00ffff]/50 focus:outline-none" />
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-[#888888]">Description (optional)</label>
                  <input type="text" value={buildDesc} onChange={(e) => setBuildDesc(e.target.value)}
                    placeholder="Brief description…"
                    className="w-full rounded-xl border border-white/[0.08] bg-[#0a0a0f] px-4 py-2.5 text-white placeholder:text-[#555555] focus:border-[#00ffff]/50 focus:outline-none" />
                </div>
                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <label className="text-sm font-medium text-[#888888]">Exercises ({buildExercises.filter(e => e.name).length})</label>
                    <button onClick={addBuilderEx}
                      className="flex items-center gap-1.5 rounded-lg bg-[#00ffff]/10 px-3 py-1.5 text-xs font-medium text-[#00ffff] hover:bg-[#00ffff]/20">
                      <Plus className="h-3.5 w-3.5" /> Add Exercise
                    </button>
                  </div>
                  {isEditing && (
                    <div className="mb-2 flex items-start gap-2 rounded-xl border border-[#00ffff]/20 bg-[#00ffff]/5 px-3 py-2 text-xs leading-relaxed text-[#888888]">
                      <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#00ffff]" />
                      <span>{t.workouts.editKeepsLogs}</span>
                    </div>
                  )}
                  {buildExercises.length === 0 ? (
                    <button onClick={addBuilderEx}
                      className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-white/[0.12] py-6 text-sm text-[#555555] hover:border-[#00ffff]/30 hover:text-[#00ffff]">
                      <Plus className="h-4 w-4" /> Add your first exercise
                    </button>
                  ) : (
                    <div className="space-y-2">
                      {buildExercises.map((ex, i) => (
                        <div key={ex.id} {...reorder.rowProps(i)}
                          className={cn("rounded-xl transition-colors", reorder.isDropTarget(i) && "ring-1 ring-[#00ffff]/60",
                            linkRingClass(linkedGroupSize(buildExercises, i)))}>
                          {i > 0 && (
                            <div className="-my-2">
                              <SupersetToggle active={!!ex.isSuperset} groupSize={linkedGroupSize(buildExercises, i)}
                                onToggle={() => updateBuilderEx(ex.id, "isSuperset", !ex.isSuperset)} />
                            </div>
                          )}
                          <BuilderRow ex={ex} index={i}
                            onChange={updateBuilderEx} onEffortChange={updateBuilderEffort} onRemove={removeBuilderEx}
                            onPick={(id) => setPickerTargetId(id)}
                            historySubjectId={preselectedTraineeId ?? selectedTrainee?.id}
                            workoutDate={format(scheduledDate, "yyyy-MM-dd")}
                            dragHandle={<DragHandle index={i} reorder={reorder} />}
                            reorderArrows={<ReorderArrows index={i} total={buildExercises.length} reorder={reorder} />} />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* ── STEP: trainee ── */}
            {step === "trainee" && (
              <div className="space-y-3">
                {buildName && (
                  <div className="flex items-center gap-3 rounded-xl border border-[#00ffff]/20 bg-[#00ffff]/5 px-4 py-3">
                    <Dumbbell className="h-4 w-4 shrink-0 text-[#00ffff]" />
                    <span className="truncate text-sm font-medium text-[#00ffff]">{buildName}</span>
                  </div>
                )}
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#555555]" />
                  <input value={traineeSearch} onChange={(e) => setTraineeSearch(e.target.value)} placeholder="Search trainees..."
                    className="w-full rounded-xl border border-white/[0.08] bg-[#0a0a0f] py-2.5 pl-9 pr-4 text-sm text-white placeholder:text-[#555555] focus:border-[#00ffff]/50 focus:outline-none" />
                </div>
                {traineesLoading ? (
                  <div className="flex items-center justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-[#00ffff]" /></div>
                ) : filteredTrainees.length === 0 ? (
                  <div className="flex flex-col items-center py-8 text-[#555555]">
                    <Users className="mb-2 h-7 w-7" />
                    <p className="text-sm">{trainees.length === 0 ? "No trainees yet." : "No matches."}</p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {filteredTrainees.map((trainee) => {
                      const initials = trainee.name.split(" ").map((n) => n[0]).join("").slice(0, 2).toUpperCase()
                      const color = tierColor[trainee.subscriptionTier ?? ""] ?? "#888888"
                      const locked = isTraineeLocked(trainee)
                      const paymentInactive = isPaymentInactive(trainee)
                      return (
                        <button key={trainee.id} onClick={() => { if (!locked) setSelectedTrainee(trainee) }}
                          className={cn("flex w-full items-center gap-4 rounded-xl border p-4 text-left transition-all",
                            locked ? "opacity-60 cursor-not-allowed border-white/[0.08] bg-[#161b22]" :
                            selectedTrainee?.id === trainee.id ? "border-[#00ffff]/50 bg-[#00ffff]/10" : "border-white/[0.08] bg-[#0a0a0f] hover:border-white/[0.15]")}>
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#00ffff]/30 to-[#00ff88]/30 text-sm font-bold text-[#00ffff]">
                            {initials}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <p className="truncate font-medium text-white">
                                {trainee.name} {locked && (paymentInactive ? `(${t.access.lockedPaymentExpired})` : "(Locked 🔒)")}
                              </p>
                              {trainee.subscriptionTier && (
                                <span className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold uppercase" style={{ backgroundColor: `${color}20`, color }}>{trainee.subscriptionTier}</span>
                              )}
                            </div>
                            <p className="truncate text-xs text-[#888888]">{trainee.email}</p>
                          </div>
                          {selectedTrainee?.id === trainee.id && <Check className="h-5 w-5 shrink-0 text-[#00ffff]" />}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            )}

            {/* ── STEP: date ── */}
            {step === "date" && (
              <div className="space-y-4">
                <div className="space-y-2 rounded-xl border border-white/[0.08] bg-[#0a0a0f] p-4">
                  <div className="flex items-center gap-3">
                    <Dumbbell className="h-4 w-4 text-[#00ffff]" />
                    <span className="text-sm text-white">{buildName}</span>
                  </div>
                  {selectedTrainee && (
                    <div className="flex items-center gap-3">
                      <Users className="h-4 w-4 text-[#00ff88]" />
                      <span className="text-sm text-white">{selectedTrainee.name}</span>
                    </div>
                  )}
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-[#888888]">Scheduled Date</label>
                  <Popover open={datePickerOpen} onOpenChange={setDatePickerOpen}>
                    <PopoverTrigger asChild>
                      <button className="flex w-full items-center justify-between rounded-xl border border-white/[0.08] bg-[#0a0a0f] px-4 py-3 text-white hover:border-white/[0.15]">
                        <span>{format(scheduledDate, "EEEE, MMMM d, yyyy")}</span>
                        <CalendarDays className="h-4 w-4 text-[#888888]" />
                      </button>
                    </PopoverTrigger>
                    <PopoverContent
                      // The modal is stacked at z-200, so the calendar needs
                      // to sit above it (default z-50 hides behind).
                      className="z-[300] pointer-events-auto w-auto border-white/[0.08] bg-[#161b22] p-0"
                      align="start"
                    >
                      <Calendar mode="single" selected={scheduledDate}
                        onSelect={(d) => { if (d) { setScheduledDate(d); setDatePickerOpen(false) } }} className="text-white" />
                    </PopoverContent>
                  </Popover>
                </div>
                {submitError && (
                  <div className="flex items-center gap-2 rounded-xl border border-[#ff4444]/30 bg-[#ff4444]/10 px-4 py-3 text-sm text-[#ff4444]">
                    <AlertCircle className="h-4 w-4 shrink-0" />{submitError}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="flex gap-3 border-t border-white/[0.08] px-6 py-4">
            <button onClick={handleBack} className="flex-1 rounded-xl border border-white/[0.15] bg-[#0a0a0f] py-3 font-medium text-white hover:bg-[#161b22]">
              {step === "trainee" || (step === "workout" && preselectedTraineeId) || (step === "build" && isEditing) ? "Cancel" : "Back"}
            </button>
            {step !== "workout" && (
              <button onClick={handleNext} disabled={!canAdvance || submitting}
                className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#00ffff] py-3 font-bold text-black hover:bg-[#00e5e5] disabled:cursor-not-allowed disabled:opacity-50">
                {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                {step === "date" ? (isEditing ? t.workouts.saveChanges : "Assign Workout") : "Next"}
              </button>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <ExercisePickerSheet
        open={pickerTargetId !== null}
        onOpenChange={next => { if (!next) handlePickerDone() }}
        onSelect={handlePickEx}
        targetUserId={selectedTrainee?.id ?? preselectedTraineeId}
        subjectName={selectedTrainee?.name ?? null}
      />
    </>
  )
}
