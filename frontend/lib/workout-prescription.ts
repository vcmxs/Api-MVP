import { getCoachNoteDraft, serializeCoachNote } from "@/lib/exercise-notes"
import { normalizeLoadUnit, type LoadUnit } from "@/lib/format"
import { isLogCompleted, logsBySetNumber, maxLoggedSet } from "@/lib/set-logs"
import { repsPair } from "@/lib/unilateral"

/**
 * Shared prescription editing model.
 *
 * Every screen that retunes a routine in place (the session sheet and the coach's
 * trainee detail) works on the same draft rows, saves them with the same payload
 * and warns about data loss with the same rule, so the three pieces live here
 * instead of being copied into each builder.
 *
 * The rule the whole edit flow rests on: `PUT /workout-plans/:id` applies the
 * exercise list as a diff by row id (see `Workout.replaceExercises`). A row that
 * keeps its id is updated in place and keeps its `exercise_logs`; only removing a
 * row, or lowering its `sets` below the highest logged set, destroys data.
 */

/** A set the trainee already logged for an exercise of the plan being edited. */
export interface PrescriptionLog {
  set_number?: number
  setNumber?: number
  completed?: boolean
  is_completed?: boolean
}

/** Plan row exactly as the detail routes return it (`GET /workout-plans/:id`). */
export interface PrescriptionExercise {
  id: number | string
  name: string
  nameCanonical?: string
  exerciseLibraryId?: number | null
  exercise_library_id?: number | null
  sets: number
  reps: number
  targetWeight?: number
  target_weight?: number
  weightUnit?: string
  weight_unit?: string
  notes?: string
  exerciseOrder?: number
  is_cardio?: boolean | number
  isCardio?: boolean | number
  /** Trained one side at a time, with its own rep target per side. */
  is_unilateral?: boolean | number
  isUnilateral?: boolean | number
  reps_left?: number | null
  reps_right?: number | null
  repsLeft?: number | null
  repsRight?: number | null
  track_rpe?: boolean | number
  trackRpe?: boolean | number
  track_rir?: boolean | number
  trackRir?: boolean | number
  rpe?: number | null
  rir?: number | null
  targetDistance?: number
  targetDuration?: number
  target_distance?: number
  target_duration?: number
  restTime?: number
  rest_time?: number
  logs?: PrescriptionLog[]
}

/** The plan the editors are retuning; only these fields are ever sent back. */
export interface PrescriptionPlan {
  id: number
  name: string
  description?: string
  scheduledDate?: string
  exercises?: PrescriptionExercise[]
}

/**
 * One editable prescription row.
 *
 * `exerciseId` is the plan row this entry came from. Sending it back is what
 * makes the API update that row in place (logs kept); rows without it are
 * inserted as new exercises. `rowId` is a stable React/list key that survives a
 * name change, which clears `exerciseId`.
 */
export interface DraftExercise {
  rowId: string
  exerciseId?: number
  /** Catalog row behind the display name; kept so the API can localise it. */
  exerciseLibraryId?: number | null
  name: string
  sets: number
  reps: number
  weight: number
  weightUnit: LoadUnit
  /** Coach note as the editor shows it (plain text, without the JSON envelope). */
  notes: string
  /** True once the editor's note field was edited; untouched notes go back verbatim. */
  notesTouched: boolean
  isCardio: boolean
  /** Trained one side at a time; `repsLeft`/`repsRight` are the two targets. */
  isUnilateral: boolean
  repsLeft: number
  repsRight: number
  isSuperset: boolean
  /** Logged sets of the plan row, used for the badge and the loss warning. */
  logs?: PrescriptionLog[]
  restTime?: number
  rpe?: number | null
  rir?: number | null
  trackRpe?: boolean | number
  trackRir?: boolean | number
  targetDistance?: number
  targetDuration?: number
}

/** What `PUT /workout-plans/:id` expects inside `exercises`. */
export interface PrescriptionPayloadRow {
  id?: number
  exerciseLibraryId?: number | null
  name: string
  sets: number
  reps: number
  targetWeight: number
  weightUnit: LoadUnit
  restTime: number
  notes: string
  exerciseOrder: number
  track_rpe: boolean | number
  track_rir: boolean | number
  rpe: number | null
  rir: number | null
  targetDistance?: number
  targetDuration?: number
  is_cardio: 0 | 1
  /** Per-side target of a unilateral exercise; `null` on a bilateral row. */
  is_unilateral?: 0 | 1
  reps_left?: number | null
  reps_right?: number | null
}

/** Full response of the update route: how many logged sets the save dropped. */
export interface PrescriptionSaveResult {
  deletedLogs?: number
  workoutPlan?: unknown
}

/**
 * The API serialises `exercises.id` as a string; the plan row is sent back as a
 * number, and anything unusable must stay `undefined` so the row is inserted as a
 * new exercise instead of overwriting somebody else's.
 */
export function asRowId(raw: unknown): number | undefined {
  const value = Number(raw)
  return Number.isInteger(value) && value > 0 ? value : undefined
}

/** Unique list key for a row that does not exist on the server yet. */
function draftRowId(): string {
  return `new-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
}

/** Plan row → editable draft row. */
export function toDraftExercise(ex: PrescriptionExercise, userId?: number | string): DraftExercise {
  const id = asRowId(ex.id)
  const restTime = ex.restTime ?? ex.rest_time
  // Both sides fall back to the shared target: a plan saved before 019 has the
  // flag but no pair, and an empty pair would ask the trainee for two numbers
  // the coach never prescribed.
  const pair = repsPair({
    reps: ex.reps,
    reps_left: ex.reps_left ?? ex.repsLeft,
    reps_right: ex.reps_right ?? ex.repsRight,
  })
  return {
    rowId: id != null ? `row-${id}` : draftRowId(),
    exerciseId: id,
    exerciseLibraryId: ex.exerciseLibraryId ?? ex.exercise_library_id ?? null,
    name: ex.name ?? "",
    sets: Number(ex.sets ?? 0) || 0,
    reps: Number(ex.reps ?? 0) || 0,
    weight: Number(ex.targetWeight ?? ex.target_weight ?? 0) || 0,
    weightUnit: normalizeLoadUnit(ex.weightUnit ?? ex.weight_unit),
    notes: getCoachNoteDraft(ex.notes, userId),
    notesTouched: false,
    isCardio: Boolean(ex.isCardio ?? ex.is_cardio),
    isUnilateral: Boolean(ex.isUnilateral ?? ex.is_unilateral ?? false),
    repsLeft: pair.left ?? 0,
    repsRight: pair.right ?? 0,
    // The backend encodes "this row hangs from the one above" as `rest_time = -1`.
    isSuperset: restTime === -1,
    logs: ex.logs,
    restTime,
    rpe: ex.rpe ?? null,
    rir: ex.rir ?? null,
    trackRpe: ex.trackRpe ?? ex.track_rpe ?? 0,
    trackRir: ex.trackRir ?? ex.track_rir ?? 0,
    targetDistance: ex.targetDistance ?? ex.target_distance,
    targetDuration: ex.targetDuration ?? ex.target_duration,
  }
}

/**
 * A brand-new row appended by "add exercise".
 *
 * `exerciseLibraryId` is the catalog row the name came from. It has to travel
 * with the name: the API resolves a row by its catalog id first and only falls
 * back to the name, so sending a stale id silently overwrites the name as well.
 */
export function newDraftExercise(
  name: string,
  isCardio = false,
  exerciseLibraryId: number | null = null,
  isUnilateral = false,
): DraftExercise {
  const reps = isCardio ? 20 : 10
  return {
    rowId: draftRowId(),
    exerciseLibraryId,
    name,
    sets: 3,
    reps,
    weight: 0,
    weightUnit: "kg",
    notes: "",
    notesTouched: false,
    isCardio,
    isUnilateral,
    repsLeft: reps,
    repsRight: reps,
    isSuperset: false,
    logs: [],
    // Effort tracking is opt-in per exercise and starts off, exactly like the
    // API default (`track_rpe` / `track_rir` false, no target value).
    rpe: null,
    rir: null,
    trackRpe: false,
    trackRir: false,
  }
}

/**
 * Logged-set summary of one exercise: used by the badge and the trim warning.
 *
 * Counted by set number, never by log row: `exercise_logs` can hold two rows for
 * the same set (an older double POST), and those must not be reported as two
 * logged sets or hide the fact that the set count matches the prescription.
 */
export function countLoggedSets(logs: PrescriptionLog[] | undefined): {
  /** Distinct sets logged (completed or not). */
  total: number
  /** Sets the trainee already ticked off. */
  completed: number
  /** Highest `set_number` present, i.e. the lowest `sets` that keeps every row. */
  maxSet: number
} {
  const bySet = logsBySetNumber(logs)
  let completed = 0
  for (const log of bySet.values()) {
    if (isLogCompleted(log)) completed++
  }
  return { total: bySet.size, completed, maxSet: maxLoggedSet(logs) }
}

/** The only fields the loss check needs from a draft row. */
export type DraftLogCheckRow = Pick<DraftExercise, "name" | "sets" | "exerciseId">

/**
 * Names of the exercises whose logged sets a save would destroy.
 *
 * Editing keeps every row that is still in the list — and its logs — so adding or
 * reordering exercises costs nothing. Only removals and set counts below the
 * logged sets do, and those are exactly what this returns. An empty array means
 * the save can go through without a warning.
 */
export function findDroppedLogSets(
  draft: DraftLogCheckRow[],
  previous: PrescriptionExercise[] | undefined,
): string[] {
  const losing: string[] = []
  const keptById = new Map<number, DraftLogCheckRow>()
  for (const row of draft) {
    if (row.name.trim() && row.exerciseId != null) keptById.set(row.exerciseId, row)
  }

  for (const before of previous ?? []) {
    const beforeId = asRowId(before.id)
    const current = beforeId != null ? keptById.get(beforeId) : undefined
    const logs = before.logs

    if (current) {
      // Kept: the row and its logs survive, except sets the new prescription no
      // longer has. Without `logs` the caller could not tell us, so any reduction
      // is treated as risky.
      if (!logs) {
        if (current.sets < before.sets) losing.push(before.name)
        continue
      }
      const { maxSet } = countLoggedSets(logs)
      if (maxSet > current.sets) losing.push(before.name)
      continue
    }

    // Dropped from the list: the API deletes the row and its logs cascade.
    if (!logs || logs.length > 0) losing.push(before.name)
  }

  return losing
}

/**
 * Draft rows → the `exercises` array of `PUT /workout-plans/:id`.
 *
 * Rows are written in list order (`exerciseOrder` is the index after the empty
 * names are dropped), which is what makes drag & drop persist with no extra
 * endpoint. `rest_time` follows the builder convention: `-1` on a row that hangs
 * from the previous one, the previous value otherwise (a renamed exercise must not
 * flatten every 90s rest to the 60s default). Notes the editor did not touch are
 * sent back verbatim so a trainee editing their own plan does not re-attribute the
 * coach's cue to themselves.
 */
export function buildPrescriptionPayload(
  draft: DraftExercise[],
  previous: PrescriptionExercise[] | undefined,
  user?: { id?: number; name?: string } | null,
): PrescriptionPayloadRow[] {
  const previousById = new Map<number, PrescriptionExercise>()
  for (const row of previous ?? []) {
    const id = asRowId(row.id)
    if (id != null) previousById.set(id, row)
  }

  return draft
    .filter((row) => row.name.trim())
    .map((row, index) => {
      const before = row.exerciseId != null ? previousById.get(row.exerciseId) : undefined
      const untouchedNotes = !row.notesTouched && before &&
        getCoachNoteDraft(before.notes, user?.id).trim() === row.notes.trim()
        ? before.notes ?? ""
        : undefined
      const previousRest = row.restTime ?? before?.restTime ?? before?.rest_time
      const restTime = index > 0 && row.isSuperset
        ? -1
        : previousRest != null && previousRest > 0 ? previousRest : 60

      // The target effort travels with its flag: turning tracking off must also
      // clear the stored target, otherwise the trainee's table would keep asking
      // for a number the coach already removed.
      const trackRpe = row.trackRpe ?? before?.trackRpe ?? before?.track_rpe ?? 0
      const trackRir = row.trackRir ?? before?.trackRir ?? before?.track_rir ?? 0

      // A unilateral row sends both sides; `reps` carries the lower one so any
      // reader that only knows the legacy column still gets the real workload.
      const unilateral = row.isUnilateral && !row.isCardio
      const repsLeft = Math.max(0, Math.round(row.repsLeft || 0))
      const repsRight = Math.max(0, Math.round(row.repsRight || 0))

      return {
        id: row.exerciseId,
        exerciseLibraryId: row.exerciseLibraryId ?? null,
        name: row.name.trim(),
        sets: row.sets,
        reps: unilateral ? Math.min(repsLeft, repsRight) : row.reps,
        targetWeight: row.weight,
        weightUnit: row.weightUnit,
        restTime,
        notes: untouchedNotes ?? serializeCoachNote(row.notes, user ?? undefined),
        exerciseOrder: index,
        track_rpe: trackRpe ? 1 : 0,
        track_rir: trackRir ? 1 : 0,
        // `??` keeps a `0` and the RIR failure sentinel (`-1`); only
        // null/undefined fall back to the previous target.
        rpe: trackRpe ? row.rpe ?? before?.rpe ?? null : null,
        rir: trackRir ? row.rir ?? before?.rir ?? null : null,
        targetDistance: row.targetDistance ?? before?.targetDistance ?? before?.target_distance,
        targetDuration: row.targetDuration ?? before?.targetDuration ?? before?.target_duration,
        is_cardio: row.isCardio ? 1 : 0,
        is_unilateral: unilateral ? 1 : 0,
        reps_left: unilateral ? repsLeft : null,
        reps_right: unilateral ? repsRight : null,
      }
    })
}
