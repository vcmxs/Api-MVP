"use client"

import { useState, useEffect, useCallback, useMemo, type ReactNode } from "react"
import { createPortal } from "react-dom"
import {
  Plus, ClipboardList, Dumbbell, X,
  FolderOpen, Folder, Trash2, Pencil,
  Search, ChevronRight, Loader2, AlertCircle, Check,
  CalendarDays, Users, LayoutList, GripVertical, StickyNote,
} from "lucide-react"
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { BackButton } from "./back-button"
import { NumberField } from "@/components/ui/number-field"
import { cn, getLocalISOString } from "@/lib/utils"
import { formatLoad, normalizeLoadUnit, toFiniteNumber, type LoadUnit } from "@/lib/format"
import { format } from "date-fns"
import { apiFetch, getUserInfo } from "@/lib/api"
import { useT } from "@/lib/i18n"
import { isPaymentInactive } from "@/lib/trainee-payment"
import { getCoachNoteDraft, serializeCoachNote } from "@/lib/exercise-notes"
import { ExercisePickerSheet } from "./exercise-picker-sheet"
import { EffortFields, type EffortPatch } from "./effort-fields"
import { LoadUnitToggle } from "./load-unit-toggle"
import { PreviousSessionChips } from "./previous-session-chips"
import { RepsSideMarker, UnilateralField } from "./reps-pair-field"
import { AssignWorkoutModal } from "./assign-workout-modal"
import {
  DragHandle, ReorderArrows, SupersetToggle, linkedGroupSize, linkRingClass, moveItem, newExerciseRowId, useExerciseReorder,
} from "./exercise-reorder"
import { useDayMoveDrag } from "./day-move-drag"
import { getTraineeLimit } from "@/lib/subscription-tiers"


// ── API Types ─────────────────────────────────────────────────────────────

interface ApiProgram {
  id: number
  name: string
  hex_color?: string
  workout_count?: number
}

interface ProgramExercise {
  id?: number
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
  restTime?: number
  rest_time?: number
  notes?: string
  is_cardio?: boolean | number
  track_rpe?: boolean | number
  track_rir?: boolean | number
  trackRpe?: boolean | number
  trackRir?: boolean | number
  /** Target effort of the exercise; copied into every assigned day. */
  rpe?: number | null
  rir?: number | null
  exerciseOrder?: number
  isCardio?: boolean
  /** Trained one side at a time, with an independent target per side. */
  is_unilateral?: boolean | number
  isUnilateral?: boolean
  reps_left?: number | null
  reps_right?: number | null
  repsLeft?: number | null
  repsRight?: number | null
  weightIncrement?: number
  weight_increment?: number
  /**
   * Weeks between two increases of `weightIncrement` (1, 2 or 4). Absent means
   * weekly, which is what every plan written before this option assumed.
   */
  progressionWeeks?: number
}

interface ApiProgramWorkout {
  id: number
  name: string
  description?: string
  exercises?: ProgramExercise[]
}

// ── Plan Types + localStorage ─────────────────────────────────────────────

const DAY_NAMES: Record<number, string> = {
  1: "Monday", 2: "Tuesday", 3: "Wednesday", 4: "Thursday",
  5: "Friday", 6: "Saturday", 7: "Sunday",
}
const DAY_SHORT: Record<number, string> = {
  1: "Mon", 2: "Tue", 3: "Wed", 4: "Thu", 5: "Fri", 6: "Sat", 7: "Sun",
}
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 7]

/**
 * Renders a translated hint whose translation wraps one fragment in
 * `{hi}…{/hi}`, so the highlighted word can move with the word order of each
 * locale instead of being hard-coded in the JSX. `String#split` with a
 * capturing group returns the captures in odd positions.
 */
function withHighlight(text: string): ReactNode[] {
  return text.split(/\{hi\}(.*?)\{\/hi\}/g).map((part, i) =>
    i % 2 === 1 ? <span key={i} className="font-semibold text-[#ffd700]">{part}</span> : part)
}

// Web format: { workoutId, workoutName, programId }
// Mobile format: { type, name, templateId }
interface DaySlot {
  // Web format
  workoutId?: number
  workoutName?: string
  programId?: number
  // Mobile format
  templateId?: number
  name?: string
  type?: string
  exercises?: any[]
}

// Helpers to normalise slots from either platform
const getSlotWorkoutId = (slot: DaySlot) => slot.workoutId || slot.templateId
const getSlotName = (slot: DaySlot) => slot.workoutName || slot.name || "Workout"

interface TrainingPlan {
  id: string
  name: string
  description?: string
  durationWeeks: number
  isReusable: boolean
  programFolderId?: number   // undefined = standalone
  schedule: Partial<Record<number, DaySlot>>  // 1=Mon … 7=Sun
  createdAt: string
}

async function loadAllPlans(userId: number | string): Promise<TrainingPlan[]> {
  if (!userId) return [];
  try {
    const res = await apiFetch<{ plans: any[] }>(`/training-plans/users/${userId}`)
    return (res.plans || []).map((p: any) => {
      let schedule = p.schedule
      if (typeof schedule === 'string') { try { schedule = JSON.parse(schedule) } catch { schedule = {} } }
      return {
        ...p,
        schedule: schedule || {},
        programFolderId: p.program_folder_id,
        durationWeeks: p.duration_weeks,
        isReusable: p.is_reusable
      }
    })
  } catch {
    return []
  }
}
async function upsertPlan(plan: TrainingPlan, userId: number | string, isEdit?: boolean): Promise<TrainingPlan> {
  if (!userId) return plan;
  // id is always a VARCHAR PRIMARY KEY — must be provided
  const isNew = !isEdit
  const payload = {
    id: plan.id,  // always send — the DB column is VARCHAR(255) PRIMARY KEY
    name: plan.name,
    description: plan.description ?? "",
    user_id: userId,
    program_folder_id: plan.programFolderId ?? null,
    duration_weeks: plan.durationWeeks,
    is_reusable: plan.isReusable ? 1 : 0,
    schedule: typeof plan.schedule === "string" ? plan.schedule : JSON.stringify(plan.schedule),
  }
  try {
    if (!isNew) {
      await apiFetch(`/training-plans/${plan.id}`, { method: "PUT", body: JSON.stringify(payload) })
    } else {
      await apiFetch(`/training-plans`, { method: "POST", body: JSON.stringify(payload) })
    }
    return plan
  } catch (err) {
    console.error("Failed to sync plan to cloud", err)
    throw err
  }
}


async function removePlan(id: string) {
  try {
    await apiFetch(`/training-plans/${id}`, { method: "DELETE" })
  } catch (err) {
    console.error("Failed to delete plan from cloud", err)
  }
}

// ── Local (browser-only) routines ─────────────────────────────────────────
//
// A routine created inside a plan has no workout_templates row, so the plan
// builder keeps it in localStorage under a negative id. The assign sheet used
// to ask /programs/workouts/<id> for those ids (a 404 since 010) and render the
// day as empty; these helpers let both flows read the same record.

const LOCAL_WORKOUTS_KEY = "dupla_local_workouts"

interface LocalWorkoutExercise {
  name?: string
  sets?: number
  reps?: number
  weight?: number
  /** Load type of `weight`: "kg" or "plates". */
  weightUnit?: string
  notes?: string
  isCardio?: boolean
  isSuperset?: boolean
  /** Per-side target of a unilateral exercise. */
  isUnilateral?: boolean
  repsLeft?: number
  repsRight?: number
}

interface LocalWorkoutRecord {
  id: number
  name: string
  description?: string
  exercises?: LocalWorkoutExercise[]
}

const isLocalWorkoutId = (id: number) => id < 0

function readLocalWorkouts(): LocalWorkoutRecord[] {
  if (typeof window === "undefined") return []
  try {
    const parsed = JSON.parse(window.localStorage.getItem(LOCAL_WORKOUTS_KEY) ?? "[]")
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

/** Stored builder routine → the workout shape `workoutCache` holds. */
function localWorkoutToProgramWorkout(workout: LocalWorkoutRecord): ApiProgramWorkout {
  return {
    id: workout.id,
    name: workout.name,
    description: workout.description ?? "",
    exercises: (workout.exercises ?? [])
      .filter(ex => (ex.name ?? "").trim().length > 0)
      .map((ex, index) => ({
        name: (ex.name ?? "").trim(),
        sets: ex.sets ?? 3,
        reps: ex.reps ?? 10,
        targetWeight: ex.weight ?? 0,
        weightUnit: ex.weightUnit ?? "kg",
        restTime: ex.isSuperset ? -1 : 60,
        notes: ex.notes ?? "",
        exerciseOrder: index,
        is_cardio: ex.isCardio ? 1 : 0,
        isCardio: ex.isCardio ?? false,
        // Per-side target: without it a unilateral routine stored in
        // localStorage would be assigned as a bilateral one.
        is_unilateral: ex.isUnilateral && !ex.isCardio ? 1 : 0,
        isUnilateral: !!ex.isUnilateral && !ex.isCardio,
        reps_left: ex.isUnilateral && !ex.isCardio ? (ex.repsLeft ?? ex.reps ?? 10) : null,
        reps_right: ex.isUnilateral && !ex.isCardio ? (ex.repsRight ?? ex.reps ?? 10) : null,
      })),
  }
}

/** Local routines among `ids` (negative ids) ready to merge into workoutCache. */
function localWorkoutsFor(ids: number[]): Map<number, ApiProgramWorkout> {
  const map = new Map<number, ApiProgramWorkout>()
  const wanted = new Set(ids.filter(isLocalWorkoutId))
  if (wanted.size === 0) return map
  for (const workout of readLocalWorkouts()) {
    if (wanted.has(workout.id)) map.set(workout.id, localWorkoutToProgramWorkout(workout))
  }
  return map
}

// ── Date helpers ──────────────────────────────────────────────────────────

/** stored day 1=Mon…7=Sun → JS day 0=Sun…6=Sat */
function toJsDay(d: number) { return d === 7 ? 0 : d }

function getMondayOf(date: Date): Date {
  const d = new Date(date); d.setHours(0, 0, 0, 0)
  const dow = d.getDay()
  d.setDate(d.getDate() + (dow === 0 ? -6 : 1 - dow))
  return d
}

function getPlanDates(
  startDate: Date,
  durationWeeks: number,
  schedule: Partial<Record<number, DaySlot>>,
): { date: Date; slot: DaySlot; weekIndex: number; dayKey: number }[] {
  const results: { date: Date; slot: DaySlot; weekIndex: number; dayKey: number }[] = []
  
  const jsStartDate = new Date(startDate);
  jsStartDate.setHours(0, 0, 0, 0);

  const weekStart = getMondayOf(jsStartDate);

  const dayNums = Object.keys(schedule).map(Number).sort()
  for (let w = 0; w < durationWeeks; w++) {
    for (const dn of dayNums) {
      const slot = schedule[dn]; if (!slot) continue
      const jsDay = toJsDay(dn)
      const offset = jsDay === 0 ? 6 : jsDay - 1
      const d = new Date(weekStart)
      d.setDate(weekStart.getDate() + w * 7 + offset)
      
      if (d < jsStartDate) continue;
      
      results.push({ date: d, slot, weekIndex: w, dayKey: dn })
    }
  }
  return results
}

function fmtDate(d: Date) {
  return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })
}

// ── Constants ─────────────────────────────────────────────────────────────

const folderColors = ["#00ffff", "#00ff88", "#ffd700", "#a78bfa", "#ff4444", "#ff8800", "#4F46E5", "#10B981"]

// ── Workout Picker Panel ──────────────────────────────────────────────────
// Slides in from behind the Plan Builder Sheet.
// Two screens: "list" (library + create card) and "create" (inline builder).

function WorkoutPickerPanel({ open, onClose, onSelect, available, programFolderId, onWorkoutCreated }: {
  open: boolean
  onClose: () => void
  onSelect: (w: AvailableWorkout) => void
  available: AvailableWorkout[]
  programFolderId?: number
  onWorkoutCreated: (w: AvailableWorkout) => void
}) {
  const { t } = useT()
  const user = getUserInfo()
  const [mode, setMode] = useState<"list" | "create">("list")
  const [search, setSearch] = useState("")

  // Create mode
  const [createName, setCreateName] = useState("")
  const [createExercises, setCreateExercises] = useState<BuilderEx[]>([])
  const [exPickerTarget, setExPickerTarget] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState("")

  useEffect(() => {
    if (!open) { setMode("list"); setSearch(""); setSaveError("") }
  }, [open])

  const filtered = useMemo(() =>
    available.filter(w => w.name.toLowerCase().includes(search.toLowerCase())),
    [available, search]
  )

  const grouped = useMemo(() => {
    const map = new Map<string, AvailableWorkout[]>()
    for (const w of filtered) {
      if (!map.has(w.programName)) map.set(w.programName, [])
      map.get(w.programName)!.push(w)
    }
    return map
  }, [filtered])

  const enterCreate = () => {
    setCreateName(""); setCreateExercises([]); setExPickerTarget(null); setSaveError("")
    setMode("create")
  }

  const addCreateEx = () => {
    const id = newExerciseRowId()
    setCreateExercises(p => [...p, {
      id, name: "", sets: 3, reps: 10, weight: 0, weightUnit: "kg", notes: "", isCardio: false,
      trackRpe: false, trackRir: false, rpe: null, rir: null,
      isUnilateral: false, repsLeft: 10, repsRight: 10,
    }])
    setExPickerTarget(id)
  }

  const updateCreateEx = (id: string, field: keyof BuilderEx, value: string | number | boolean) =>
    setCreateExercises(p => p.map(e => {
      if (e.id !== id) return e
      // Turning per-side on splits the shared target: both sides start at the
      // `reps` the row carries, never at a stale number from a previous toggle.
      const seeded = field === "isUnilateral" && value
        ? { repsLeft: e.reps, repsRight: e.reps }
        : {}
      return {
        ...e,
        [field]: value,
        ...seeded,
        ...(field === "name" ? { exerciseLibraryId: undefined } : {}),
      }
    }))

  const updateCreateEffort = (id: string, patch: EffortPatch) =>
    setCreateExercises(p => p.map(e => e.id === id ? { ...e, ...patch } : e))

  const removeCreateEx = (id: string) =>
    setCreateExercises(p => p.filter(e => e.id !== id))

  const createReorder = useExerciseReorder((from, to) =>
    setCreateExercises(p => moveItem(p, from, to)))

  const handlePickEx = ({ name: n, isCardio, isUnilateral, exerciseLibraryId }: { name: string; isCardio: boolean; isUnilateral?: boolean; exerciseLibraryId?: number | null }) => {
    if (!exPickerTarget) return
    // The picker closes itself after a pick, so just fill the row that opened it.
    setCreateExercises(p => p.map(e => e.id === exPickerTarget
      ? {
          ...e,
          name: n,
          isCardio,
          isUnilateral: isCardio ? false : (isUnilateral ?? false),
          ...(isCardio ? {} : isUnilateral ? { repsLeft: e.reps, repsRight: e.reps } : {}),
          exerciseLibraryId: exerciseLibraryId ?? undefined,
          // A different movement means a different effort target.
          ...(e.name === n ? {} : { rpe: null, rir: null, trackRpe: false, trackRir: false }),
        }
      : e))
  }

  const handleExPickerDone = () => {
    setCreateExercises(p => p.filter(e => e.name.trim()))
    setExPickerTarget(null)
  }

  const handleSaveNew = async () => {
    if (!createName.trim()) return
    setSaving(true); setSaveError("")
    try {
      const validEx = createExercises.filter(e => e.name.trim())
      let newW: AvailableWorkout

      if (programFolderId && user?.id) {
        // Save to backend under the program folder
        const created = await apiFetch<{ id: number; name: string }>("/workout-templates", {
          method: "POST",
          body: JSON.stringify({
            userId: user.id, name: createName.trim(), programId: programFolderId,
            exercises: validEx.map((e, i) => toTemplateExercise(e, i)),
          }),
        })
        const folderName = available.find(a => a.programId === programFolderId)?.programName ?? "Folder"
        newW = { id: created.id, name: createName.trim(), programId: programFolderId, programName: folderName }
      } else {
        // Standalone plan — save locally with a negative ID
        const localId = -(Date.now())
        newW = { id: localId, name: createName.trim(), programId: 0, programName: "Local" }
        const stored = JSON.parse(localStorage.getItem(LOCAL_WORKOUTS_KEY) ?? "[]")
        stored.unshift({ id: localId, name: createName.trim(), exercises: validEx })
        localStorage.setItem(LOCAL_WORKOUTS_KEY, JSON.stringify(stored))
      }

      onWorkoutCreated(newW)
      onSelect(newW)
      setMode("list")
    } catch (e: unknown) {
      setSaveError(e instanceof Error ? e.message : "Failed to save workout")
    } finally { setSaving(false) }
  }

  if (typeof window === "undefined") return null

  // WorkoutPickerPanel: right=34rem, width=w-72 (18rem) → left edge at 52rem
  return createPortal(
    <>
      <div
        className="fixed top-0 flex h-screen w-full max-w-[18rem] sm:max-w-sm flex-col bg-[#0d0f14] border-r border-white/[0.08] shadow-2xl transition-transform duration-300 ease-in-out"
        style={{ zIndex: 202, right: 0, transform: open ? "translateX(0)" : "translateX(100%)", pointerEvents: open ? "auto" : "none" }}
      >
        {/* ── List mode ── */}
        {mode === "list" && (
          <>
            <div className="flex h-14 shrink-0 items-center gap-2 border-b border-white/[0.08] px-4">
              <BackButton size="sm" onClick={onClose} label={t.common.back} />
              <span className="truncate text-sm font-bold text-white">{t.programs.selectWorkout.replace('…', '')}</span>
            </div>

            {/* Create new card */}
            <button onClick={enterCreate}
              className="flex shrink-0 items-center gap-3 border-b border-white/[0.06] px-4 py-3 text-left transition-colors hover:bg-white/[0.03]">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#a78bfa]/10">
                <Plus className="h-4 w-4 text-[#a78bfa]" />
              </div>
              <div>
                <p className="text-sm font-semibold text-[#a78bfa]">{t.programs.createNewWorkout}</p>
                <p className="text-xs text-[#555555]">{t.programs.buildFromScratch}</p>
              </div>
              <ChevronRight className="ml-auto h-4 w-4 shrink-0 text-[#555555]" />
            </button>

            {/* Search */}
            <div className="shrink-0 px-3 py-2">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#555555]" />
                <input value={search} onChange={e => setSearch(e.target.value)} placeholder={t.programs.searchLibrary}
                  className="w-full rounded-xl border border-white/[0.08] bg-[#161b22] py-1.5 pl-9 pr-3 text-sm text-white placeholder:text-[#555555] focus:border-[#a78bfa]/40 focus:outline-none" />
              </div>
            </div>

            {/* Workout list */}
            <div className="flex-1 overflow-y-auto py-1">
              {filtered.length === 0
                ? <p className="py-8 text-center text-xs text-[#555555]">{available.length === 0 ? t.programs.noWorkoutsInLibrary : t.programs.noMatches}</p>
                : Array.from(grouped.entries()).map(([progName, wks]) => (
                  <div key={progName}>
                    <p className="px-4 pb-1 pt-2 text-[10px] font-bold uppercase tracking-wider text-[#444]">{progName}</p>
                    {wks.map(w => (
                      <button key={w.id} onClick={() => { onSelect(w); onClose() }}
                        className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left hover:bg-white/[0.04]">
                        <Dumbbell className="h-3.5 w-3.5 shrink-0 text-[#555555]" />
                        <span className="truncate text-sm text-white">{w.name}</span>
                      </button>
                    ))}
                  </div>
                ))}
            </div>
          </>
        )}

        {/* ── Create mode ── */}
        {mode === "create" && (
          <>
            <div className="flex h-14 shrink-0 items-center gap-2 border-b border-white/[0.08] px-4">
              <BackButton size="sm" onClick={() => setMode("list")} label={t.common.back} />
              <span className="text-sm font-bold text-white">{t.programs.createWorkout}</span>
            </div>

            <div className="flex-1 overflow-y-auto px-3 py-3 space-y-3">
              {saveError && (
                <p className="rounded-xl border border-[#ff4444]/20 bg-[#ff4444]/10 px-3 py-2 text-xs text-[#ff4444]">{saveError}</p>
              )}

              <input type="text" value={createName} onChange={e => setCreateName(e.target.value)}
                placeholder={t.programs.workoutName} autoFocus
                className="w-full rounded-xl border border-white/[0.08] bg-[#161b22] px-3 py-2.5 text-sm text-white placeholder:text-[#555555] focus:border-[#a78bfa]/50 focus:outline-none" />

              <div>
                <div className="mb-2 flex items-center justify-between">
                  <p className="text-xs text-[#555555]">{createExercises.filter(e => e.name).length} {t.programs.exerciseCountPlural}</p>
                  <button onClick={addCreateEx}
                    className="flex items-center gap-1 rounded-lg bg-[#a78bfa]/10 px-2.5 py-1 text-xs font-medium text-[#a78bfa] hover:bg-[#a78bfa]/20">
                    <Plus className="h-3 w-3" /> {t.common.add}
                  </button>
                </div>

                {createExercises.length === 0
                  ? <button onClick={addCreateEx}
                      className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-white/[0.10] py-5 text-xs text-[#555555] transition-colors hover:border-[#a78bfa]/30 hover:text-[#a78bfa]">
                      <Plus className="h-3.5 w-3.5" /> {t.programs.addFirstExercise}
                    </button>
                  : <div className="space-y-2">
                      {createExercises.map((e, i) => (
                        <div key={e.id} {...createReorder.rowProps(i)}
                          className={cn("rounded-xl transition-colors", createReorder.isDropTarget(i) && "ring-1 ring-[#a78bfa]/60",
                            linkRingClass(linkedGroupSize(createExercises, i)))}>
                          {i > 0 && (
                            <div className="-my-2">
                              <SupersetToggle active={!!e.isSuperset} groupSize={linkedGroupSize(createExercises, i)}
                                onToggle={() => updateCreateEx(e.id, "isSuperset", !e.isSuperset)} />
                            </div>
                          )}
                          <BuilderRow ex={e} index={i}
                            onChange={updateCreateEx} onEffortChange={updateCreateEffort} onRemove={removeCreateEx}
                            onPick={id => setExPickerTarget(id)} userId={user?.id}
                            dragHandle={<DragHandle index={i} reorder={createReorder} />}
                            reorderArrows={<ReorderArrows index={i} total={createExercises.length} reorder={createReorder} />} />
                        </div>
                      ))}
                      <button onClick={addCreateEx}
                        className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-white/[0.08] py-2.5 text-xs text-[#555555] hover:border-[#a78bfa]/30 hover:text-[#a78bfa]">
                        <Plus className="h-3.5 w-3.5" /> {t.programs.addExercise}
                      </button>
                    </div>}
              </div>
            </div>

            <div className="shrink-0 border-t border-white/[0.08] p-3">
              <button onClick={handleSaveNew} disabled={!createName.trim() || saving}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#a78bfa] py-2.5 text-sm font-bold text-black hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40">
                {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                {saving ? t.programs.saving : t.programs.saveAndSelect}
              </button>
            </div>
          </>
        )}
      </div>

      {/* Exercise picker for create mode */}
      <ExercisePickerSheet
        open={exPickerTarget !== null}
        onOpenChange={next => { if (!next) handleExPickerDone() }}
        onSelect={handlePickEx}
        accent="violet"
      />
    </>,
    document.body
  )
}

// ── Builder Exercise Row ──────────────────────────────────────────────────

interface BuilderEx {
  id: string; name: string; sets: number; reps: number; weight: number
  /** Catalog row behind the display name; lets the API localise it later. */
  exerciseLibraryId?: number
  /** "kg" for bar load, "plates" for a machine plate stack (stored in `weight_unit`). */
  weightUnit: LoadUnit
  notes: string; isCardio: boolean; isSuperset?: boolean
  /** Trained one side at a time, with an independent target per side. */
  isUnilateral?: boolean; repsLeft?: number; repsRight?: number
  /** Target effort of the exercise and whether the trainee must report it. */
  rpe?: number | null; rir?: number | null
  trackRpe?: boolean; trackRir?: boolean
}

const mapApiExToBuilderEx = (ex: any): BuilderEx => {
  const isCardio = !!(ex.isCardio ?? ex.is_cardio ?? false)
  return {
    id: ex.id ? `ex-${ex.id}` : `ex-${Date.now()}-${Math.random()}`,
    exerciseLibraryId: ex.exerciseLibraryId ?? ex.exercise_library_id ?? undefined,
    name: ex.name || "",
    sets: ex.sets || 3,
    reps: ex.reps || 10,
    weight: Number(ex.targetWeight ?? ex.target_weight ?? 0),
    weightUnit: normalizeLoadUnit(ex.weightUnit ?? ex.weight_unit),
    notes: ex.notes || "",
    isSuperset: ex.isSuperset || ex.restTime === -1 || ex.rest_time === -1 || false,
    isCardio,
    // Per-side target: a unilateral row from the API always carries the pair, and
    // a plan saved before 019 falls back to the shared `reps` so both sides start
    // at the target the coach already wrote.
    isUnilateral: !isCardio && !!(ex.isUnilateral ?? ex.is_unilateral ?? false),
    repsLeft: Number(ex.reps_left ?? ex.repsLeft ?? ex.reps ?? 0) || 0,
    repsRight: Number(ex.reps_right ?? ex.repsRight ?? ex.reps ?? 0) || 0,
    // `template_exercises` answers camelCase (`trackRpe`) while the plan detail
    // routes answer snake_case; both shapes are read here so an edit keeps them.
    trackRpe: !!(ex.trackRpe ?? ex.track_rpe ?? 0),
    trackRir: !!(ex.trackRir ?? ex.track_rir ?? 0),
    rpe: ex.rpe ?? null,
    rir: ex.rir ?? null,
  }
}

const mapLocalWorkoutExercise = (exercise: any, index: number): BuilderEx => ({
  id: exercise.id ? String(exercise.id) : `ex-local-${index}`,
  exerciseLibraryId: exercise.exerciseLibraryId ?? exercise.exercise_library_id ?? undefined,
  name: exercise.name || "",
  sets: Number(exercise.sets) || 3,
  reps: Number(exercise.reps) || 10,
  weight: Number(exercise.weight ?? exercise.targetWeight ?? exercise.target_weight) || 0,
  weightUnit: normalizeLoadUnit(exercise.weightUnit ?? exercise.weight_unit),
  notes: exercise.notes || "",
  isCardio: Boolean(exercise.isCardio ?? exercise.is_cardio),
  isSuperset: Boolean(exercise.isSuperset) || exercise.restTime === -1 || exercise.rest_time === -1,
  isUnilateral: Boolean(exercise.isUnilateral) && !Boolean(exercise.isCardio ?? exercise.is_cardio),
  repsLeft: Number(exercise.repsLeft ?? exercise.reps_left ?? exercise.reps) || 0,
  repsRight: Number(exercise.repsRight ?? exercise.reps_right ?? exercise.reps) || 0,
  trackRpe: Boolean(exercise.trackRpe ?? exercise.track_rpe),
  trackRir: Boolean(exercise.trackRir ?? exercise.track_rir),
  rpe: exercise.rpe ?? null,
  rir: exercise.rir ?? null,
})

/**
 * Rows of a builder draft → the `exercises` array of `POST/PUT /workout-templates`.
 * Clicking either effort pill stores the flag and its target together, so the
 * trainee's session table only asks for the number the coach actually set.
 *
 * A unilateral row sends both sides (`reps_left`/`reps_right`) and the lower of
 * the two as `reps`, which is what the legacy column means (see `utils/unilateral-reps`).
 */
const toTemplateExercise = (e: BuilderEx, index: number) => {
  const unilateral = !!e.isUnilateral && !e.isCardio
  const repsLeft = Math.round(e.repsLeft ?? e.reps)
  const repsRight = Math.round(e.repsRight ?? e.reps)
  return {
    exerciseLibraryId: e.exerciseLibraryId ?? null,
    name: e.name.trim(),
    sets: e.sets,
    reps: unilateral ? Math.min(repsLeft, repsRight) : e.reps,
    targetWeight: e.weight,
    weightUnit: e.weightUnit,
    restTime: index > 0 && e.isSuperset ? -1 : 60,
    notes: e.notes || "",
    exerciseOrder: index,
    trackRpe: !!e.trackRpe,
    trackRir: !!e.trackRir,
    rpe: e.trackRpe ? e.rpe ?? null : null,
    rir: e.trackRir ? e.rir ?? null : null,
    isCardio: e.isCardio,
    isUnilateral: unilateral,
    repsLeft: unilateral ? repsLeft : null,
    repsRight: unilateral ? repsRight : null,
  }
}

function BuilderRow({ ex, index, onChange, onEffortChange, onRemove, onPick, userId, dragHandle, reorderArrows }: {
  ex: BuilderEx; index: number
  onChange: (id: string, field: keyof BuilderEx, value: string | number | boolean) => void
  onEffortChange: (id: string, patch: EffortPatch) => void
  onRemove: (id: string) => void; onPick: (id: string) => void
  /** Owner of the logs the row reads: the coach, since a template has no trainee yet. */
  userId?: number
  dragHandle?: ReactNode
  reorderArrows?: ReactNode
}) {
  const { t } = useT()
  const [rawSets, setRawSets] = useState(String(ex.sets))
  const [rawReps, setRawReps] = useState(String(ex.reps))
  const [rawRepsLeft, setRawRepsLeft] = useState(String(ex.repsLeft ?? ex.reps))
  const [rawRepsRight, setRawRepsRight] = useState(String(ex.repsRight ?? ex.reps))
  const [rawWeight, setRawWeight] = useState(String(ex.weight))
  /**
   * The note box reads a clean draft out of the stored value (which may be the
   * JSON note history), but once the coach types it must show the raw text:
   * `getCoachNoteDraft` trims, so a trailing space would be eaten mid-word.
   * A new exercise in the same row clears it.
   */
  const [notesTouched, setNotesTouched] = useState(false)
  useEffect(() => { setNotesTouched(false) }, [ex.name])

  // Sync display when parent resets the row (e.g. on exercise pick)
  useEffect(() => { setRawSets(String(ex.sets)) }, [ex.sets])
  useEffect(() => { setRawReps(String(ex.reps)) }, [ex.reps])
  useEffect(() => { setRawRepsLeft(String(ex.repsLeft ?? ex.reps)) }, [ex.repsLeft, ex.reps])
  useEffect(() => { setRawRepsRight(String(ex.repsRight ?? ex.reps)) }, [ex.repsRight, ex.reps])
  useEffect(() => { setRawWeight(String(ex.weight)) }, [ex.weight])

  const commitNum = (field: "sets" | "reps" | "weight", raw: string, max: number) => {
    const n = Math.min(max, Math.max(0, parseFloat(raw) || 0))
    onChange(ex.id, field, n)
    if (field === "sets") setRawSets(String(n))
    else if (field === "reps") setRawReps(String(n))
    else setRawWeight(String(n))
  }

  /** Same clamp-and-commit for one side of a unilateral row. */
  const commitSide = (field: "repsLeft" | "repsRight", raw: string) => {
    const n = Math.min(999, Math.max(0, parseFloat(raw) || 0))
    onChange(ex.id, field, n)
    if (field === "repsLeft") setRawRepsLeft(String(n))
    else setRawRepsRight(String(n))
  }

  const inputCls = "w-full rounded-lg border border-white/[0.08] bg-[#161b22] px-2 py-1.5 text-xs text-white focus:border-[#a78bfa]/40 focus:outline-none"

  return (
    <div className="rounded-xl border border-white/[0.08] bg-[#0a0a0f] p-3">
      <div className="mb-2 flex items-center gap-1.5">
        {dragHandle}
        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-[10px] font-bold text-[#555555]">{index + 1}</span>
        <button onClick={() => onPick(ex.id)}
          className={cn("flex min-w-0 flex-1 items-center gap-2 rounded-lg border px-2 py-1.5 text-left text-xs transition-colors hover:border-[#a78bfa]/40",
            ex.name ? "border-white/[0.08] bg-[#161b22] font-medium text-white" : "border-dashed border-white/[0.12] text-[#555555]")}>
          <Dumbbell className="h-3 w-3 shrink-0 text-[#555555]" />
          <span className="min-w-0 flex-1 break-words">{ex.name || t.programs.selectExercise}</span>
          {ex.isCardio && <span className="shrink-0 rounded px-1 text-[9px] font-bold uppercase" style={{ backgroundColor: "rgba(167,139,250,0.15)", color: "#a78bfa" }}>{t.programs.cardio}</span>}
        </button>
        {reorderArrows}
        <button onClick={() => onRemove(ex.id)} className="text-[#555555] hover:text-[#ff4444]"><X className="h-3.5 w-3.5" /></button>
      </div>
      {!ex.isCardio && ex.name && (
        <PreviousSessionChips exerciseName={ex.name} subjectId={userId} weightUnit={ex.weightUnit} />
      )}
      <div className={cn("grid gap-2", ex.isCardio ? "grid-cols-2" : "grid-cols-3")}>
        <div>
          <label className="mb-0.5 flex h-5 items-center text-[9px] text-[#555555]">{t.programs.sets}</label>
          <input type="number" value={rawSets} min={0} max={20} step="1" inputMode="numeric"
            onChange={e => setRawSets(e.target.value)}
            onBlur={() => commitNum("sets", rawSets, 20)}
            className={inputCls} />
        </div>
        {ex.isCardio ? (
          <div>
            <label className="mb-0.5 flex h-5 items-center text-[9px] text-[#555555]">{t.programs.durationMin}</label>
            <input type="number" value={rawReps} min={0} max={999} step="any" inputMode="decimal"
              onChange={e => setRawReps(e.target.value)}
              onBlur={() => commitNum("reps", rawReps, 999)}
              className={inputCls} />
          </div>
        ) : (
          <>
            {ex.isUnilateral ? (
              <div className="min-w-0">
                <label className="mb-0.5 flex h-5 items-center text-[9px] text-[#555555]">{t.programs.reps}</label>
                {/* The side travels inside each field (I 10 / D 10) instead of on a
                    second line of labels: with the labels above, the unilateral
                    row grew ~14px taller than a bilateral one and its two inputs
                    dropped out of line with Series and Kg. */}
                <div className="grid grid-cols-2 gap-1">
                  <div className="relative min-w-0">
                    <RepsSideMarker side="left" />
                    <input type="number" value={rawRepsLeft} min={0} max={999} step="1" inputMode="numeric"
                      aria-label={`${t.workouts.repsLeft}: ${t.programs.reps}`}
                      onChange={e => setRawRepsLeft(e.target.value)}
                      onBlur={() => commitSide("repsLeft", rawRepsLeft)}
                      className={cn(inputCls, "pl-3 text-center")} />
                  </div>
                  <div className="relative min-w-0">
                    <RepsSideMarker side="right" />
                    <input type="number" value={rawRepsRight} min={0} max={999} step="1" inputMode="numeric"
                      aria-label={`${t.workouts.repsRight}: ${t.programs.reps}`}
                      onChange={e => setRawRepsRight(e.target.value)}
                      onBlur={() => commitSide("repsRight", rawRepsRight)}
                      className={cn(inputCls, "pl-3 text-center")} />
                  </div>
                </div>
              </div>
            ) : (
              <div>
                <label className="mb-0.5 flex h-5 items-center text-[9px] text-[#555555]">{t.programs.reps}</label>
                <input type="number" value={rawReps} min={0} max={999} step="1" inputMode="numeric"
                  onChange={e => setRawReps(e.target.value)}
                  onBlur={() => commitNum("reps", rawReps, 999)}
                  className={inputCls} />
              </div>
            )}
            <div>
              <div className="mb-0.5 flex h-5 items-center">
                <LoadUnitToggle value={ex.weightUnit} onChange={unit => onChange(ex.id, "weightUnit", unit)} />
              </div>
              <input type="number" value={rawWeight} min={0} max={1000} step="any" inputMode="decimal"
                onChange={e => setRawWeight(e.target.value)}
                onBlur={() => commitNum("weight", rawWeight, 1000)}
                className={inputCls} />
            </div>
          </>
        )}
      </div>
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
        />
      )}
      {/* Coach instructions travel with the routine: the trainee reads them in
          the session, next to the exercise. Long notes get room here because
          the row above (a single line) used to hide them. */}
      <label className="mt-2 block text-[10px] text-[#555555]">{t.workouts.coachNote}</label>
      <textarea
        value={notesTouched ? ex.notes : getCoachNoteDraft(ex.notes, userId)}
        onChange={e => { setNotesTouched(true); onChange(ex.id, "notes", e.target.value) }}
        placeholder={t.workouts.coachNotePlaceholder}
        rows={2}
        maxLength={2000}
        aria-label={t.workouts.coachNote}
        className="mt-1 w-full resize-y rounded-lg border border-white/[0.06] bg-transparent px-2 py-1.5 text-[10px] text-[#888888] placeholder:text-[#333] focus:border-[#a78bfa]/40 focus:outline-none" />
    </div>
  )
}

// ── Workout Builder Sheet ─────────────────────────────────────────────────

function WorkoutBuilderSheet({ open, onOpenChange, programId, programColor, onCreated, editWorkoutId, isLocalWorkout, editWorkoutName, editWorkoutDesc, editWorkoutExercises }: {
  open: boolean; onOpenChange: (v: boolean) => void
  programId: number; programColor: string; onCreated: () => void
  editWorkoutId?: number | null
  isLocalWorkout?: boolean
  editWorkoutName?: string
  editWorkoutDesc?: string
  editWorkoutExercises?: BuilderEx[]
}) {
  const { t } = useT()
  const user = getUserInfo()
  const [name, setName] = useState(""); const [description, setDescription] = useState("")
  const [exercises, setExercises] = useState<BuilderEx[]>([])
  const [pickerTargetId, setPickerTargetId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false); const [saveError, setSaveError] = useState("")

  useEffect(() => {
    if (!open) {
      setPickerTargetId(null)
      return
    }
    if (editWorkoutId) {
      setName(editWorkoutName || "")
      setDescription(editWorkoutDesc || "")
      setExercises(editWorkoutExercises || [])
    } else {
      setName("")
      setDescription("")
      setExercises([])
    }
  }, [open, editWorkoutId, editWorkoutName, editWorkoutDesc, editWorkoutExercises])

  const addEx = () => {
    const id = newExerciseRowId()
    setExercises(p => [...p, {
      id, name: "", sets: 3, reps: 10, weight: 0, weightUnit: "kg", notes: "", isCardio: false,
      trackRpe: false, trackRir: false, rpe: null, rir: null,
      isUnilateral: false, repsLeft: 10, repsRight: 10,
    }])
    setPickerTargetId(id)
  }
  const updateEx = (id: string, field: keyof BuilderEx, value: string | number | boolean) => setExercises(p => p.map(e => {
    if (e.id !== id) return e
    // Turning per-side on splits the shared target: both sides start at the
    // `reps` the row carries, never at a stale number from a previous toggle.
    const seeded = field === "isUnilateral" && value
      ? { repsLeft: e.reps, repsRight: e.reps }
      : {}
    return {
      ...e,
      [field]: value,
      ...seeded,
      ...(field === "name" ? { exerciseLibraryId: undefined } : {}),
    }
  }))
  const updateEffort = (id: string, patch: EffortPatch) =>
    setExercises(p => p.map(e => e.id === id ? { ...e, ...patch } : e))
  const removeEx = (id: string) => setExercises(p => p.filter(e => e.id !== id))
  const reorder = useExerciseReorder((from, to) => setExercises(p => moveItem(p, from, to)))

  const handlePickEx = ({ name: n, isCardio, isUnilateral, exerciseLibraryId }: { name: string; isCardio: boolean; isUnilateral?: boolean; exerciseLibraryId?: number | null }) => {
    if (!pickerTargetId) return
    // The picker closes itself after a pick, so just fill the row that opened it.
    setExercises(p => p.map(e => e.id === pickerTargetId
      ? {
          ...e,
          name: n,
          isCardio,
          isUnilateral: isCardio ? false : (isUnilateral ?? false),
          ...(isCardio ? {} : isUnilateral ? { repsLeft: e.reps, repsRight: e.reps } : {}),
          exerciseLibraryId: exerciseLibraryId ?? undefined,
          // A different movement means a different effort target.
          ...(e.name === n ? {} : { rpe: null, rir: null, trackRpe: false, trackRir: false }),
        }
      : e))
  }
  const handlePickerDone = () => { setExercises(p => p.filter(e => e.name.trim())); setPickerTargetId(null) }

  const handleSave = async () => {
    if (!name.trim() || !user?.id) return
    setSaving(true); setSaveError("")
    try {
      const savedExercises = exercises.filter(e => e.name.trim()).map((e, i) => ({
        ...e,
        id: e.id || `ex-${Date.now()}-${i}`,
        name: e.name.trim(),
        exerciseOrder: i,
      }))

      if (isLocalWorkout && editWorkoutId !== undefined && editWorkoutId !== null) {
        const stored = JSON.parse(localStorage.getItem(LOCAL_WORKOUTS_KEY) ?? "[]")
        const index = stored.findIndex((workout: { id: number }) => workout.id === editWorkoutId)
        if (index < 0) throw new Error(t.programs.localWorkoutMissing)
        stored[index] = {
          ...stored[index],
          name: name.trim(),
          description: description.trim() || "",
          exercises: savedExercises,
        }
        localStorage.setItem(LOCAL_WORKOUTS_KEY, JSON.stringify(stored))
      } else {
        const url = editWorkoutId ? `/workout-templates/${editWorkoutId}` : "/workout-templates"
        const method = editWorkoutId ? "PUT" : "POST"
        await apiFetch(url, {
          method,
          body: JSON.stringify({
            userId: user.id, name: name.trim(), description: description.trim() || undefined, programId,
            exercises: savedExercises.map((e, i) => toTemplateExercise(e, i)),
          }),
        })
      }
      setName(""); setDescription(""); setExercises([]); onCreated(); onOpenChange(false)
    } catch (e: unknown) { setSaveError(e instanceof Error ? e.message : "Failed to save workout") }
    finally { setSaving(false) }
  }

  return (
    <>
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent side="right" showCloseButton={false} className="flex w-full flex-col border-l border-white/[0.08] bg-[#0a0a0f] p-0 sm:max-w-lg"
          style={{ zIndex: 200 }} onInteractOutside={e => { if (pickerTargetId) e.preventDefault() }}>
          <SheetHeader className="flex-row items-center gap-3 border-b border-white/[0.08] px-6 py-5">
            <BackButton onClick={() => onOpenChange(false)} label={t.common.back} />
            <SheetTitle className="text-lg font-bold text-white">{editWorkoutId ? t.programs.editWorkoutTitle : t.programs.newWorkoutTitle}</SheetTitle>
          </SheetHeader>
          <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
            {saveError && <div className="flex items-center gap-2 rounded-xl border border-[#ff4444]/20 bg-[#ff4444]/10 px-4 py-3 text-sm text-[#ff4444]"><AlertCircle className="h-4 w-4 shrink-0" />{saveError}</div>}
            <div>
              <label className="mb-1.5 block text-sm font-medium text-[#888888]">{t.programs.workoutName}</label>
              <input type="text" value={name} onChange={e => setName(e.target.value)} placeholder={t.programs.placeholderWorkoutName}
                className="w-full rounded-xl border border-white/[0.08] bg-[#161b22] px-4 py-3 text-white placeholder:text-[#555555] focus:border-[#a78bfa]/50 focus:outline-none" />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-[#888888]">{t.programs.descriptionOpt}</label>
              <textarea value={description} onChange={e => setDescription(e.target.value)} placeholder={t.programs.placeholderDescWorkout} rows={2}
                className="w-full resize-none rounded-xl border border-white/[0.08] bg-[#161b22] px-4 py-3 text-white placeholder:text-[#555555] focus:border-[#a78bfa]/50 focus:outline-none" />
            </div>
            <div>
              <div className="mb-2 flex items-center justify-between">
                <label className="text-sm font-medium text-[#888888]">{t.programs.exerciseCountPlural} ({exercises.filter(e => e.name).length})</label>
                <button onClick={addEx} className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors hover:opacity-80"
                  style={{ backgroundColor: `${programColor}18`, color: programColor }}><Plus className="h-3.5 w-3.5" /> {t.programs.addExercise}</button>
              </div>
              {exercises.length === 0
                ? <button onClick={addEx} className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-white/[0.10] py-8 text-sm text-[#555555] transition-colors hover:border-[#a78bfa]/30 hover:text-[#a78bfa]"><Plus className="h-4 w-4" /> {t.programs.addFirstExercise}</button>
                : <div className="space-y-3">
                    {exercises.map((e, i) => (
                      <div key={e.id} {...reorder.rowProps(i)}
                        className={cn("rounded-xl transition-colors", reorder.isDropTarget(i) && "ring-1 ring-[#a78bfa]/60",
                          linkRingClass(linkedGroupSize(exercises, i)))}>
                        {i > 0 && (
                          <div className="-my-2">
                            <SupersetToggle active={!!e.isSuperset} groupSize={linkedGroupSize(exercises, i)}
                              onToggle={() => updateEx(e.id, "isSuperset", !e.isSuperset)} />
                          </div>
                        )}
                        <BuilderRow ex={e} index={i} onChange={updateEx} onEffortChange={updateEffort} onRemove={removeEx}
                          onPick={id => setPickerTargetId(id)}
                          dragHandle={<DragHandle index={i} reorder={reorder} />}
                          reorderArrows={<ReorderArrows index={i} total={exercises.length} reorder={reorder} />} />
                      </div>
                    ))}
                    <button onClick={addEx} className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-white/[0.08] py-3 text-sm text-[#555555] hover:border-[#a78bfa]/30 hover:text-[#a78bfa]"><Plus className="h-4 w-4" /> {t.programs.addExercise}</button>
                  </div>}
            </div>
          </div>
          <div className="flex gap-3 border-t border-white/[0.08] px-6 py-4">
            <button onClick={() => onOpenChange(false)} className="flex-1 rounded-xl border border-white/[0.15] bg-[#161b22] py-3 font-medium text-white hover:bg-[#1c2128]">{t.programs.cancel}</button>
            <button onClick={handleSave} disabled={!name.trim() || saving}
              className="flex flex-1 items-center justify-center gap-2 rounded-xl py-3 font-bold text-black hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
              style={{ backgroundColor: programColor }}>
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}{saving ? t.programs.saving : t.programs.saveWorkout}
            </button>
          </div>
        </SheetContent>
      </Sheet>
      <ExercisePickerSheet
        open={pickerTargetId !== null}
        onOpenChange={next => { if (!next) handlePickerDone() }}
        onSelect={handlePickEx}
        accent="violet"
      />
    </>
  )
}

// ── Plan Builder Sheet ────────────────────────────────────────────────────

interface AvailableWorkout { id: number; name: string; programId: number; programName: string }

function PlanBuilderSheet({ open, onOpenChange, programFolderId, editPlan, onSaved }: {
  open: boolean; onOpenChange: (v: boolean) => void
  programFolderId?: number; editPlan?: TrainingPlan | null; onSaved: (plan: TrainingPlan) => void
}) {
  const { t } = useT()
  const user = getUserInfo()
  const [name, setName] = useState("")
  const [description, setDescription] = useState("")
  const [durationWeeks, setDurationWeeks] = useState(4)
  const [isReusable, setIsReusable] = useState(true)
  const [activeDays, setActiveDays] = useState<Set<number>>(new Set())
  const [schedule, setSchedule] = useState<Partial<Record<number, DaySlot>>>({})
  const [available, setAvailable] = useState<AvailableWorkout[]>([])
  const [loadingWk, setLoadingWk] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState("")
  const [pickerForDay, setPickerForDay] = useState<number | null>(null)

  // Preset workout template editing states
  const [editingWorkoutId, setEditingWorkoutId] = useState<number | null>(null)
  const [editingLocalWorkout, setEditingLocalWorkout] = useState(false)
  const [editingWorkoutExercises, setEditingWorkoutExercises] = useState<BuilderEx[]>([])
  const [editingWorkoutName, setEditingWorkoutName] = useState("")
  const [editingWorkoutDesc, setEditingWorkoutDesc] = useState("")
  const [editWorkoutOpen, setEditWorkoutOpen] = useState(false)


  const handleEditPresetWorkout = async (day: number, assigned: DaySlot) => {
    const tid = getSlotWorkoutId(assigned)
    if (!tid) return

    if (tid < 0 || assigned.programId === 0) {
      try {
        const localWorkouts = readLocalWorkouts()
        const workout = localWorkouts.find(item => item.id === tid)
        if (!workout) throw new Error(t.programs.localWorkoutMissing)

        setEditingWorkoutId(workout.id)
        setEditingLocalWorkout(true)
        setEditingWorkoutName(workout.name)
        setEditingWorkoutDesc(workout.description || "")
        setEditingWorkoutExercises((workout.exercises ?? []).map(mapLocalWorkoutExercise))
        setEditWorkoutOpen(true)
      } catch (e) {
        setSaveError(e instanceof Error ? e.message : "Could not load this local workout")
      }
      return
    }

    try {
      const data = await apiFetch<{ workout: ApiProgramWorkout }>(`/programs/workouts/${tid}`)
      const w = data.workout
      if (w) {
        setEditingWorkoutId(w.id)
        setEditingLocalWorkout(false)
        setEditingWorkoutName(w.name)
        setEditingWorkoutDesc(w.description || "")
        setEditingWorkoutExercises((w.exercises ?? []).map(mapApiExToBuilderEx))
        setEditWorkoutOpen(true)
      }
    } catch (e) {
      console.error("Failed to load workout template for editing", e)
    }
  }

  useEffect(() => {
    if (!open) { setPickerForDay(null); return }
    if (editPlan) {
      setName(editPlan.name); setDescription(editPlan.description || "");
      setDurationWeeks(editPlan.durationWeeks); setIsReusable(editPlan.isReusable);
      setSchedule(editPlan.schedule); setActiveDays(new Set(Object.keys(editPlan.schedule).map(Number)));
    } else {
      setName(""); setDescription(""); setDurationWeeks(4); setIsReusable(true)
      setActiveDays(new Set()); setSchedule({});
    }
    setSaveError("")
    if (!user?.id) return
    setLoadingWk(true)
    apiFetch<{ programs: ApiProgram[] }>(`/programs/users/${user.id}`)
      .then(async d => {
        const programs = programFolderId
          ? (d.programs ?? []).filter(p => p.id === programFolderId)
          : (d.programs ?? [])
        const all: AvailableWorkout[] = []
        await Promise.all(programs.map(async prog => {
          try {
            const wd = await apiFetch<{ workouts: ApiProgramWorkout[] }>(`/programs/${prog.id}/workouts`)
            for (const w of wd.workouts ?? []) all.push({ id: w.id, name: w.name, programId: prog.id, programName: prog.name })
          } catch { /* skip */ }
        }))
        setAvailable(all)
      })
      .catch(() => setAvailable([]))
      .finally(() => setLoadingWk(false))
  }, [open, editPlan]) // eslint-disable-line react-hooks/exhaustive-deps

  /** Localised short day name; the locale table is keyed by day number. */
  const dayLabel = (day: number): string =>
    (t.programs.daysShort as Record<number, string | undefined>)[day] ?? DAY_SHORT[day]

  /**
   * Drops a day from the plan: its routine is unassigned and the day goes back
   * to rest. The day chip is the only door into it, so there is no second
   * control to keep in sync.
   */
  const removeDay = (day: number) => {
    setActiveDays(prev => {
      if (!prev.has(day)) return prev
      const next = new Set(prev)
      next.delete(day)
      return next
    })
    setSchedule(s => {
      if (!(day in s)) return s
      const next = { ...s }
      delete next[day]
      return next
    })
  }

  const toggleDay = (day: number) => {
    if (!activeDays.has(day)) { setActiveDays(prev => new Set(prev).add(day)); return }
    // Only a day that already holds a routine has something to lose: turning off
    // an empty day is free, so it does not interrupt with a question.
    if (schedule[day] && !window.confirm(t.programs.confirmRemovePlanDay.replace("{day}", dayLabel(day)))) return
    removeDay(day)
  }

  const setDayWorkout = (day: number, w: AvailableWorkout) => {
    setSchedule(s => ({ ...s, [day]: { workoutId: w.id, workoutName: w.name, programId: w.programId } }))
  }

  const handlePickerSelect = (w: AvailableWorkout) => {
    if (pickerForDay !== null) setDayWorkout(pickerForDay, w)
    setPickerForDay(null)
  }

  const canSave = name.trim() && Object.keys(schedule).length > 0
  const scheduledDays = Object.keys(schedule).length

  const handleSave = async () => {
    if (!canSave) return
    setSaving(true); setSaveError("")
    try {
      const plan: TrainingPlan = {
        id: editPlan ? editPlan.id : `plan-${Date.now()}`,
        name: name.trim(),
        description: description.trim() || undefined,
        durationWeeks,
        isReusable,
        programFolderId: editPlan ? editPlan.programFolderId : programFolderId,
        schedule,
        createdAt: editPlan ? editPlan.createdAt : new Date().toISOString(),
      }
      const saved = await upsertPlan(plan, getUserInfo()?.id || 0, !!editPlan)
      onSaved(saved)
      onOpenChange(false)
    } catch (e: unknown) {
      setSaveError(e instanceof Error ? e.message : "Failed to save plan")
    } finally { setSaving(false) }
  }


  return (
    <>
    <Sheet open={open} onOpenChange={onOpenChange} modal={false}>
      <SheetContent side="right" showCloseButton={false} className="flex w-full flex-col border-l border-white/[0.08] bg-[#0a0a0f] p-0 sm:max-w-lg"
        style={{ zIndex: 200 }}
        onInteractOutside={e => e.preventDefault()}>
        <SheetHeader className="flex-row items-center gap-3 border-b border-white/[0.08] px-6 py-5">
          <BackButton onClick={() => onOpenChange(false)} label={t.common.back} />
          <SheetTitle className="text-lg font-bold text-white">{editPlan ? t.programs.editPlanTitle : t.programs.newPlanTitle}</SheetTitle>
        </SheetHeader>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {saveError && <div className="flex items-center gap-2 rounded-xl border border-[#ff4444]/20 bg-[#ff4444]/10 px-4 py-3 text-sm text-[#ff4444]"><AlertCircle className="h-4 w-4 shrink-0" />{saveError}</div>}

          {/* Name */}
          <div>
            <label className="mb-1.5 block text-sm font-medium text-[#888888]">{t.programs.planName}</label>
            <input type="text" value={name} onChange={e => setName(e.target.value)} placeholder={t.programs.placeholderPlanName}
              className="w-full rounded-xl border border-white/[0.08] bg-[#161b22] px-4 py-3 text-white placeholder:text-[#555555] focus:border-[#a78bfa]/50 focus:outline-none" />
          </div>

          {/* Description */}
          <div>
            <label className="mb-1.5 block text-sm font-medium text-[#888888]">{t.programs.descriptionOpt}</label>
            <textarea value={description} onChange={e => setDescription(e.target.value)} placeholder={t.programs.placeholderDescPlan} rows={2}
              className="w-full resize-none rounded-xl border border-white/[0.08] bg-[#161b22] px-4 py-3 text-white placeholder:text-[#555555] focus:border-[#a78bfa]/50 focus:outline-none" />
          </div>

          {/* Duration + Reusable */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1.5 block text-sm font-medium text-[#888888]">{t.programs.durationWeeks}</label>
              <select value={durationWeeks} onChange={e => setDurationWeeks(Number(e.target.value))}
                className="w-full rounded-xl border border-white/[0.08] bg-[#161b22] px-4 py-3 text-white focus:border-[#a78bfa]/50 focus:outline-none">
                {[1,2,3,4,6,8,10,12,16,20,24].map(n => <option key={n} value={n}>{n} {n === 1 ? t.programs.week : t.programs.weeks}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-[#888888]">{t.programs.type}</label>
              <button onClick={() => setIsReusable(r => !r)}
                className={cn("flex w-full items-center justify-between rounded-xl border px-4 py-3 text-left transition-colors",
                  isReusable ? "border-[#a78bfa]/40 bg-[#a78bfa]/10" : "border-white/[0.08] bg-[#161b22]")}>
                <div>
                  <p className={cn("text-sm font-medium", isReusable ? "text-[#a78bfa]" : "text-[#888888]")}>{isReusable ? t.programs.template : t.programs.oneTime}</p>
                  <p className="text-[10px] text-[#555555]">{isReusable ? t.programs.assignToMany : t.programs.singleUse}</p>
                </div>
                <div className={cn("h-4 w-4 rounded-full border-2 transition-colors", isReusable ? "border-[#a78bfa] bg-[#a78bfa]" : "border-[#555555]")} />
              </button>
            </div>
          </div>

          {/* Weekly schedule */}
          <div>
            <div className="mb-3 flex items-center justify-between">
              <label className="text-sm font-medium text-[#888888]">{t.programs.weeklySchedule}</label>
              <span className="text-xs text-[#555555]">{scheduledDays} {t.programs.trainingDaysPerWeek}</span>
            </div>

            {loadingWk && (
              <div className="flex items-center justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-[#555555]" /></div>
            )}

            {!loadingWk && (
              <div className="space-y-2">
                {DAY_ORDER.map(day => {
                  const isActive = activeDays.has(day)
                  const assigned = schedule[day]
                  return (
                    <div key={day}
                      className={cn("flex items-center gap-3 rounded-xl border px-4 py-3 transition-colors",
                        isActive ? "border-[#a78bfa]/30 bg-[#a78bfa]/5" : "border-white/[0.06] bg-[#161b22]")}>
                      {/* Day toggle: clicking an active day asks before turning
                          it back into rest, so the chip is the only delete. */}
                      <button onClick={() => toggleDay(day)}
                        title={isActive ? t.programs.removeDayHint : undefined}
                        className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-bold transition-colors",
                          isActive ? "bg-[#a78bfa] text-black" : "bg-[#0a0a0f] text-[#555555] hover:text-white")}>
                        {dayLabel(day)}
                      </button>

                      {/* Workout picker or Rest label */}
                      {isActive ? (
                        <div className="flex flex-1 items-center gap-2">
                          <button
                            onClick={() => setPickerForDay(day)}
                            className={cn(
                              "flex flex-1 items-center justify-between rounded-lg border px-3 py-1.5 text-left text-sm transition-colors hover:border-[#a78bfa]/40",
                              assigned ? "border-white/[0.08] bg-[#0a0a0f] text-white" : "border-dashed border-white/[0.12] text-[#555555]",
                              pickerForDay === day && "border-[#a78bfa] bg-[#a78bfa]/10 ring-1 ring-[#a78bfa]/50 text-white"
                            )}
                          >
                            <span className="truncate">{assigned ? assigned.workoutName : t.programs.selectWorkout}</span>
                            <ChevronRight className="ml-1 h-3.5 w-3.5 shrink-0 text-[#555555]" />
                          </button>
                          {assigned && (
                            <button
                              onClick={() => handleEditPresetWorkout(day, assigned)}
                              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] bg-[#161b22] text-[#888888] hover:bg-white/[0.04] hover:text-white"
                              title="Edit Workout Exercises"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      ) : (
                        <span className="flex-1 text-sm text-[#444]">{t.programs.rest}</span>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>

        <div className="flex gap-3 border-t border-white/[0.08] px-6 py-4">
          <button onClick={() => onOpenChange(false)} className="flex-1 rounded-xl border border-white/[0.15] bg-[#161b22] py-3 font-medium text-white hover:bg-[#1c2128]">{t.programs.cancel}</button>
          <button onClick={handleSave} disabled={!canSave || saving}
            className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#a78bfa] py-3 font-bold text-black hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40">
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}{saving ? t.programs.saving : t.programs.savePlan}
          </button>
        </div>
      </SheetContent>
    </Sheet>

    <WorkoutPickerPanel
      open={pickerForDay !== null}
      onClose={() => setPickerForDay(null)}
      onSelect={handlePickerSelect}
      available={available}
      programFolderId={programFolderId}
      onWorkoutCreated={w => setAvailable(p => [w, ...p])}
    />

    <WorkoutBuilderSheet
      open={editWorkoutOpen}
      onOpenChange={setEditWorkoutOpen}
      programId={programFolderId || 0}
      programColor="#a78bfa"
      editWorkoutId={editingWorkoutId}
      isLocalWorkout={editingLocalWorkout}
      editWorkoutName={editingWorkoutName}
      editWorkoutDesc={editingWorkoutDesc}
      editWorkoutExercises={editingWorkoutExercises}
      onCreated={async () => {
        if (editingLocalWorkout && editingWorkoutId !== null) {
          try {
            const stored = JSON.parse(localStorage.getItem(LOCAL_WORKOUTS_KEY) ?? "[]")
            const updated = stored.find((workout: { id: number }) => workout.id === editingWorkoutId)
            if (updated) {
              setEditingWorkoutName(updated.name)
              setEditingWorkoutDesc(updated.description || "")
              setEditingWorkoutExercises((updated.exercises ?? []).map(mapLocalWorkoutExercise))
              const updatedWorkout = { id: updated.id, name: updated.name, programId: 0, programName: "Local" }
              setAvailable(current => [updatedWorkout, ...current.filter(workout => workout.id !== updatedWorkout.id)])
              setSchedule(current => {
                const next = { ...current }
                for (const scheduledDay of Object.keys(next).map(Number)) {
                  const slot = next[scheduledDay]
                  if (slot && getSlotWorkoutId(slot) === editingWorkoutId) {
                    next[scheduledDay] = { ...slot, workoutName: updatedWorkout.name }
                  }
                }
                return next
              })
            }
          } catch (e) {
            console.error("Failed to refresh local workout after edit", e)
          }
          return
        }

        if (user?.id) {
          try {
            const d = await apiFetch<{ programs: ApiProgram[] }>(`/programs/users/${user.id}`)
            const programs = programFolderId
              ? (d.programs ?? []).filter(p => p.id === programFolderId)
              : (d.programs ?? [])
            const all: AvailableWorkout[] = []
            await Promise.all(programs.map(async prog => {
              try {
                const wd = await apiFetch<{ workouts: ApiProgramWorkout[] }>(`/programs/${prog.id}/workouts`)
                for (const w of wd.workouts ?? []) all.push({ id: w.id, name: w.name, programId: prog.id, programName: prog.name })
              } catch { /* skip */ }
            }))
            setAvailable(all)
            if (editingWorkoutId) {
              const updatedW = all.find(w => w.id === editingWorkoutId)
              if (updatedW) {
                setSchedule(s => {
                  const next = { ...s }
                  for (const day of Object.keys(next).map(Number)) {
                    const slot = next[day]
                    if (slot && getSlotWorkoutId(slot) === editingWorkoutId) {
                      next[day] = { ...slot, workoutName: updatedW.name }
                    }
                  }
                  return next
                })
              }
            }
          } catch {}
        }
      }}
    />
    </>
  )
}

// ── Assign Plan Modal ─────────────────────────────────────────────────────

interface AssignTrainee {
  id: number
  name: string
  email: string
  /** Out of the coach's plan slots *or* without a live payment. */
  isOverLimit?: boolean
  /** Coach-assigned subscription (already returned by `GET /coaches/:id/trainees`). */
  coach_subscription_status?: string
  coach_subscription_end_date?: string
}

// ── Plan Day Exercise Editor ──────────────────────────────────────────────
//
// Extracted from AssignPlanModal so the list can own its reorder/biserie state
// (hooks cannot be called inside the conditional render block it used to live in).

interface PlanDayExercise extends ProgramExercise {
  weightIncrement?: number
  /**
   * Set once the coach types in the note box. An untouched row is sent back
   * exactly as the routine carried it (already serialised, maybe written by
   * another client) instead of being re-written on every assignment.
   */
  notesTouched?: boolean
}

/** Backend convention: the exercise hanging from the previous one carries rest = -1. */
const isLinkedExercise = (ex: PlanDayExercise) => (ex.restTime ?? ex.rest_time) === -1

/**
 * Cadences offered for the per-exercise increase: weekly, biweekly, monthly.
 * The value is the number of weeks that must pass before the load moves again.
 */
const PROGRESSION_CADENCES = [1, 2, 4] as const

/** Weeks between two increases; anything unexpected falls back to weekly. */
const progressionCadence = (ex: { progressionWeeks?: number }) => {
  const weeks = Number(ex.progressionWeeks)
  return PROGRESSION_CADENCES.includes(weeks as 1 | 2 | 4) ? weeks : 1
}

/**
 * `EffortFields` patch → a plan-day row.
 *
 * The day rows keep the API's snake_case flags (`track_rpe`), so both spellings
 * are written: the assignment payload reads `track_rpe`, the builder reads
 * `trackRpe`, and they must not disagree.
 */
const withEffort = (ex: PlanDayExercise, patch: EffortPatch): PlanDayExercise => ({
  ...ex,
  ...(patch.trackRpe !== undefined ? { track_rpe: patch.trackRpe ? 1 : 0, trackRpe: patch.trackRpe } : {}),
  ...(patch.trackRir !== undefined ? { track_rir: patch.trackRir ? 1 : 0, trackRir: patch.trackRir } : {}),
  ...(patch.rpe !== undefined ? { rpe: patch.rpe } : {}),
  ...(patch.rir !== undefined ? { rir: patch.rir } : {}),
})

function PlanDayEditorSheet({ open, title, exercises, onChange, onClose, trainee, workoutDate, pickerOpen, onPickerOpenChange, onAddExercise }: {
  open: boolean
  title: string
  exercises: PlanDayExercise[]
  onChange: (updated: PlanDayExercise[]) => void
  onClose: () => void
  trainee: AssignTrainee | null
  /** First day of the plan (`YYYY-MM-DD`): history is the session before it. */
  workoutDate?: string
  pickerOpen: boolean
  onPickerOpenChange: (open: boolean) => void
  onAddExercise: (picked: { name: string; isCardio: boolean; isUnilateral?: boolean }) => void
}) {
  const { t } = useT()
  const user = getUserInfo()
  const reorder = useExerciseReorder((from, to) => onChange(moveItem(exercises, from, to)))

  const toggleSuperset = (index: number) =>
    onChange(exercises.map((ex, i) => {
      if (i !== index) return ex
      const restTime = isLinkedExercise(ex) ? 60 : -1
      return { ...ex, restTime, rest_time: restTime }
    }))

  const updateField = (index: number, field: "sets" | "reps" | "reps_left" | "reps_right" | "targetWeight" | "weightIncrement" | "progressionWeeks", value: number) =>
    onChange(exercises.map((ex, i) => i === index ? { ...ex, [field]: value } : ex))

  /**
   * Flip one day row between bilateral and per-side.
   *
   * A plan-day row carries the target the assignment will copy, so turning it
   * on seeds both sides from the shared reps instead of assigning an empty pair.
   * Both spellings are written because the assignment payload reads
   * `is_unilateral` while the builder reads `isUnilateral`.
   */
  const updateUnilateral = (index: number) =>
    onChange(exercises.map((ex, i) => {
      if (i !== index) return ex
      const next = !(ex.is_unilateral ?? ex.isUnilateral)
      return {
        ...ex,
        is_unilateral: next ? 1 : 0,
        isUnilateral: next,
        // Splitting the target: both sides start at the shared reps, never at a
        // stale pair from a previous toggle.
        ...(next ? { reps_left: toFiniteNumber(ex.reps), reps_right: toFiniteNumber(ex.reps) } : {}),
      }
    }))

  /** Load type is not numeric, so it needs its own setter (it maps to `weight_unit`). */
  const updateLoadUnit = (index: number, weightUnit: LoadUnit) =>
    onChange(exercises.map((ex, i) => i === index ? { ...ex, weightUnit } : ex))

  const removeAt = (index: number) => onChange(exercises.filter((_, i) => i !== index))

  /** Target effort of one day row: the coach can turn RPE/RIR on per exercise here. */
  const updateEffort = (index: number, patch: EffortPatch) =>
    onChange(exercises.map((ex, i) => i === index ? withEffort(ex, patch) : ex))

  /**
   * Instructions for the trainee on one exercise of the day.
   *
   * The row holds the raw text while the coach types; the note is only
   * serialised (JSON history, the format the mobile app already reads) at
   * assignment time, so an untouched row keeps whatever the routine carried.
   */
  const updateNotes = (index: number, notes: string) =>
    onChange(exercises.map((ex, i) => i === index ? { ...ex, notes, notesTouched: true } : ex))

  // Index is part of the key on purpose: the numeric inputs are uncontrolled, so
  // remounting the row after a move keeps them in sync with the new position.
  const rowKey = (ex: PlanDayExercise, index: number) => `${ex.id ?? "ex"}:${ex.name ?? ""}:${index}`

  return (
    <Sheet open={open} onOpenChange={next => { if (!next) onClose() }}>
      <SheetContent side="right" showCloseButton={false} className="flex w-full flex-col border-l border-white/[0.08] bg-[#161b22] p-0 sm:max-w-md" style={{ zIndex: 210 }}
        onInteractOutside={e => e.preventDefault()}>
        <div className="flex items-center gap-3 border-b border-white/[0.08] px-6 py-4 bg-[#0a0a0f]">
          <BackButton onClick={onClose} label={t.common.back} />
          <div className="min-w-0">
            <h3 className="truncate text-base font-bold text-white">{t.programs.customize}: {title}</h3>
            <p className="text-xs text-[#a78bfa]">{t.programs.customizeHint}</p>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
          {exercises.length === 0 && (
            <div className="flex flex-col items-center justify-center py-10 opacity-50">
              <Dumbbell className="h-8 w-8 mb-2 text-[#555]" />
              <p className="text-sm text-[#888]">{t.programs.noExercisesFound}</p>
            </div>
          )}
          {exercises.map((ex, i) => (
            <div key={rowKey(ex, i)} {...reorder.rowProps(i)}>
              {i > 0 && (
                <div className="-my-2">
                  <SupersetToggle active={isLinkedExercise(ex)} groupSize={linkedGroupSize(exercises, i)} onToggle={() => toggleSuperset(i)} />
                </div>
              )}
              <div className={cn("rounded-xl border border-white/[0.08] bg-[#0a0a0f] p-4 transition-all",
                reorder.isDropTarget(i) && "border-[#00ffff]/60 bg-[#00ffff]/5",
                reorder.isDragging(i) && "opacity-60",
                linkRingClass(linkedGroupSize(exercises, i)))}>
                <div className="mb-3 flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-start gap-1.5">
                    <DragHandle index={i} reorder={reorder} className="mt-0.5" />
                    <div className="min-w-0">
                      <p className="break-words text-sm font-bold text-white">{ex.name}</p>
                      {trainee && !(ex.isCardio ?? ex.is_cardio) && (
                        <PreviousSessionChips
                          exerciseName={ex.name}
                          subjectId={trainee.id}
                          workoutDate={workoutDate}
                          weightUnit={ex.weightUnit ?? ex.weight_unit}
                        />
                      )}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <ReorderArrows index={i} total={exercises.length} reorder={reorder} />
                    <button onClick={() => removeAt(i)} className="text-[#555555] hover:text-[#ff4444]"><Trash2 className="h-4 w-4" /></button>
                  </div>
                </div>
                <div className="grid grid-cols-4 gap-2 sm:gap-3">
                  {[
                    { label: t.programs.sets, field: "sets" as const, value: ex.sets },
                    { label: t.programs.reps, field: "reps" as const, value: ex.reps },
                    { label: "", field: "targetWeight" as const, value: ex.targetWeight ?? ex.target_weight ?? 0 },
                    { label: "+", field: "weightIncrement" as const, value: ex.weightIncrement ?? 0 },
                  ].map(({ label, field, value }) => {
                    // Sets and reps are counts; the target load and the
                    // increment are DECIMAL(10, 2) and must accept 2.5.
                    const whole = field === "sets" || field === "reps"
                    // A unilateral row prescribes one target per side.
                    const unilateral = !!(
                      (ex.is_unilateral ?? ex.isUnilateral) && !(ex.is_cardio ?? ex.isCardio)
                    )
                    return (
                      <div key={field}>
                        <div className="mb-1 flex h-5 items-center gap-1">
                          {field === "targetWeight" ? (
                            <LoadUnitToggle
                              accent="violet"
                              value={ex.weightUnit ?? ex.weight_unit}
                              onChange={unit => updateLoadUnit(i, unit)}
                            />
                          ) : field === "weightIncrement" ? (
                            // "+ [1 wk]" reads as "add this much every N weeks":
                            // the cadence belongs to the increase next to it, so
                            // it lives in that field's header instead of taking
                            // a fifth column that would not fit a phone.
                            <div className="flex min-w-0 items-center gap-1">
                              <label className="shrink-0 text-[10px] uppercase text-[#555555]">{label}</label>
                              <select
                                value={String(progressionCadence(ex))}
                                onChange={e => updateField(i, "progressionWeeks", Number(e.target.value))}
                                aria-label={t.programs.progressionEvery}
                                title={t.programs.progressionEvery}
                                className="h-5 min-w-0 flex-1 cursor-pointer rounded border border-white/[0.08] bg-[#161b22] px-0.5 text-[10px] leading-none text-[#a78bfa] focus:border-[#a78bfa]/50 focus:outline-none"
                              >
                                {PROGRESSION_CADENCES.map(weeks => (
                                  <option key={weeks} value={weeks}>
                                    {weeks} {t.programs.weeksShort}
                                  </option>
                                ))}
                              </select>
                            </div>
                          ) : (
                            <label className="truncate text-[10px] uppercase text-[#555555]">{label}</label>
                          )}
                        </div>
                        {field === "reps" && unilateral ? (
                          <div className="grid grid-cols-2 gap-1">
                            <div className="relative min-w-0">
                              {/* Marker inside the field, so the pair stays one
                                  line: the labels above it used to make the row
                                  taller than the bilateral one. */}
                              <RepsSideMarker side="left" />
                              <NumberField
                                value={toFiniteNumber(ex.reps_left ?? ex.repsLeft ?? ex.reps)}
                                onChange={next => updateField(i, "reps_left", next)}
                                decimal={false}
                                min={0}
                                aria-label={`${t.workouts.repsLeft}: ${t.programs.reps}`}
                                className="bg-[#161b22] py-2 pl-3 pr-1 text-center text-sm focus:border-[#a78bfa]/50"
                              />
                            </div>
                            <div className="relative min-w-0">
                              <RepsSideMarker side="right" />
                              <NumberField
                                value={toFiniteNumber(ex.reps_right ?? ex.repsRight ?? ex.reps)}
                                onChange={next => updateField(i, "reps_right", next)}
                                decimal={false}
                                min={0}
                                aria-label={`${t.workouts.repsRight}: ${t.programs.reps}`}
                                className="bg-[#161b22] py-2 pl-3 pr-1 text-center text-sm focus:border-[#a78bfa]/50"
                              />
                            </div>
                          </div>
                        ) : (
                          <NumberField
                            value={toFiniteNumber(value)}
                            onChange={next => updateField(i, field, next)}
                            decimal={!whole}
                            min={0}
                            aria-label={field === "weightIncrement" ? t.programs.progressionStep : (label || field)}
                            className="bg-[#161b22] px-3 py-2 text-sm focus:border-[#a78bfa]/50"
                          />
                        )}
                      </div>
                    )
                  })}
                </div>
                {/* Per-side switch, between the prescription grid and the
                    effort block: the pair it splits is the Reps cell above. */}
                {!(ex.is_cardio || ex.isCardio) && (
                  <UnilateralField
                    active={!!(ex.is_unilateral ?? ex.isUnilateral)}
                    onToggle={() => updateUnilateral(i)}
                  />
                )}
                {!(ex.is_cardio || ex.isCardio) && (
                  <EffortFields
                    rpe={ex.rpe}
                    rir={ex.rir}
                    trackRpe={ex.track_rpe ?? ex.trackRpe}
                    trackRir={ex.track_rir ?? ex.trackRir}
                    onChange={patch => updateEffort(i, patch)}
                    inputClassName="bg-[#161b22] focus:border-[#a78bfa]/50"
                  />
                )}
                {/* Instructions for this exercise of this day. Cardio gets them
                    too: "keep the same pace" is as useful as a technique cue. */}
                <div className="mt-3">
                  <label className="mb-1 block text-[10px] uppercase text-[#555555]">{t.workouts.coachNote}</label>
                  <textarea
                    value={ex.notesTouched ? ex.notes ?? "" : getCoachNoteDraft(ex.notes, user?.id)}
                    onChange={e => updateNotes(i, e.target.value)}
                    placeholder={t.workouts.coachNotePlaceholder}
                    rows={2}
                    maxLength={2000}
                    aria-label={t.workouts.coachNote}
                    className="w-full resize-y rounded-lg border border-white/[0.08] bg-[#161b22] px-3 py-2 text-xs text-white placeholder:text-[#555555] focus:border-[#a78bfa]/50 focus:outline-none"
                  />
                </div>
              </div>
            </div>
          ))}


          <button onClick={() => onPickerOpenChange(true)}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-white/[0.08] py-3 text-sm text-[#888888] transition-colors hover:border-[#a78bfa]/30 hover:text-[#a78bfa]">
            <Plus className="h-4 w-4" /> {t.programs.addExercise}
          </button>
        </div>
        <div className="border-t border-white/[0.08] bg-[#0a0a0f] p-5">
          <button onClick={onClose} className="w-full rounded-xl bg-[#a78bfa] py-3 font-bold text-black hover:opacity-90">{t.programs.doneEditing}</button>
        </div>
        <ExercisePickerSheet
          open={pickerOpen}
          onOpenChange={onPickerOpenChange}
          targetUserId={trainee?.id}
          subjectName={trainee?.name}
          onSelect={onAddExercise}
        />
      </SheetContent>
    </Sheet>
  )
}

/**
 * Swaps the values stored under `a` and `b` in a day-keyed map, dropping the key
 * whose value was absent. Mirrors the way the weekly timeline swaps its slots, so
 * a day move carries the override along and never leaves it behind under the
 * source day.
 */
function swapMapKeys<T>(map: Map<number, T>, a: number, b: number): Map<number, T> {
  const hasA = map.has(a)
  const hasB = map.has(b)
  if (!hasA && !hasB) return map
  const next = new Map(map)
  const valueA = map.get(a) as T
  const valueB = map.get(b) as T
  if (hasB) next.set(a, valueB)
  else next.delete(a)
  if (hasA) next.set(b, valueA)
  else next.delete(b)
  return next
}

function AssignPlanModal({ plan, open, onOpenChange, onAssigned }: {
  plan: TrainingPlan; open: boolean; onOpenChange: (v: boolean) => void; onAssigned: () => void
}) {
  const { t } = useT()
  const user = getUserInfo()
  const [trainees, setTrainees] = useState<AssignTrainee[]>([])
  const [traineeSearch, setTraineeSearch] = useState("")
  const [selectedTrainee, setSelectedTrainee] = useState<AssignTrainee | null>(null)
  const [startDate, setStartDate] = useState(() => new Date().toISOString().split("T")[0])
  const [submitting, setSubmitting] = useState(false)
  const [workoutCache, setWorkoutCache] = useState<Map<number, ApiProgramWorkout>>(new Map())
  
  // Local schedule for drag-and-drop
  const [localSchedule, setLocalSchedule] = useState<Partial<Record<number, DaySlot>>>({})
  const [draggedDay, setDraggedDay] = useState<number | null>(null)

  // HTML5 drag only exists for fine pointers: on a phone the card is not
  // draggable and never fires `dragstart`, so the "Mover a…" menu takes over.
  const [canNativeDrag, setCanNativeDrag] = useState(false)
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return
    const query = window.matchMedia("(pointer: fine)")
    const sync = () => setCanNativeDrag(query.matches)
    sync()
    query.addEventListener("change", sync)
    return () => query.removeEventListener("change", sync)
  }, [])

  /** Localised short day name; the locale table is keyed by day number. */
  const shortDay = (day: number): string =>
    (t.programs.daysShort as Record<number, string | undefined>)[day] ?? DAY_SHORT[day]
  
  // Per-workout exercise overrides by Day Number (1-7)
  const [editedExercises, setEditedExercises] = useState<Map<number, PlanDayExercise[]>>(new Map())
  const [expandedDay, setExpandedDay] = useState<number | null>(null)
  const [pickerForCustomDay, setPickerForCustomDay] = useState<number | null>(null)

  /**
   * Resolves a day's routine: server-side workouts come from `workoutCache`,
   * routines created inside a plan (negative id) from localStorage.
   */
  const resolveWorkout = (workoutId: number | undefined) => {
    if (!workoutId) return undefined
    return workoutCache.get(workoutId) ?? localWorkoutsFor([workoutId]).get(workoutId)
  }

  useEffect(() => {
    if (!open) return
    setSelectedTrainee(null); setTraineeSearch(""); setStartDate(new Date().toISOString().split("T")[0])
    setLocalSchedule({ ...plan.schedule }); setEditedExercises(new Map()); setExpandedDay(null)
    if (!user?.id) return
    apiFetch<AssignTrainee[] | { trainees: AssignTrainee[] }>(`/coaches/${user.id}/trainees`)
      .then(d => {
        const fetched = Array.isArray(d) ? d : ((d as { trainees: AssignTrainee[] }).trainees ?? [])
        const endDate = user.subscription_end_date ?? user.subscriptionEndDate ?? user.subscriptionExpiry ?? user.coachSubscriptionEndDate ?? user.coach_subscription_end_date
        const isSubExpired = endDate ? new Date(endDate).getTime() < Date.now() : false
        const rawTier = user.subscriptionTier ?? user.subscription_tier ?? "starter"
        const userTier = isSubExpired ? "starter" : rawTier
        const currentLimit = getTraineeLimit(userTier)
        // Not assignable when out of the coach's plan slots *or* when the
        // coach-assigned payment is not live — the rule `TraineesView` already
        // shows as "Expired" but this modal was skipping.
        const realTrainees = fetched
          .filter(t => t.id !== user.id)
          .map((t, i) => ({ ...t, isOverLimit: i >= currentLimit || isPaymentInactive(t) }))
        const meAsTrainee: AssignTrainee = { id: user.id, name: `${user.name || "Coach"} (Me)`, email: user.email || "", isOverLimit: false }
        setTrainees([meAsTrainee, ...realTrainees])
      })
      .catch(() => {
        const meAsTrainee: AssignTrainee = { id: user.id, name: `${user.name || "Coach"} (Me)`, email: user.email || "", isOverLimit: false }
        setTrainees([meAsTrainee])
      })
      
    const uniqueWorkoutIds: number[] = [...new Set(
      Object.values(plan.schedule).filter(Boolean)
        .map(s => getSlotWorkoutId(s!))
        .filter((id): id is number => !!id)
    )]
    // Routines created inside a plan only exist in localStorage (negative id),
    // so they are seeded straight into the cache instead of being requested
    // from /programs/workouts/<id>.
    const localWorkoutMap = localWorkoutsFor(uniqueWorkoutIds)
    if (localWorkoutMap.size > 0) setWorkoutCache(prev => new Map([...prev, ...localWorkoutMap]))
    const remoteWorkoutIds = uniqueWorkoutIds.filter(id => !isLocalWorkoutId(id))
    if (remoteWorkoutIds.length > 0) {
      // In this system, workouts are often fetched via their program/folder. 
      // If we don't have a programId, we try to fetch the individual workout details.
      Promise.all(remoteWorkoutIds.map(id =>
        apiFetch<{ workout: ApiProgramWorkout }>(`/programs/workouts/${id}`).then(d => [d.workout]).catch(() => [])
      )).then(results => {
        const map = new Map<number, ApiProgramWorkout>()
        for (const workouts of results) for (const w of workouts) if (w && w.id) map.set(w.id, w)
        setWorkoutCache(prev => new Map([...prev, ...map]))
      })
    }

    const uniqueProgramIds = [...new Set(Object.values(plan.schedule).filter(Boolean).map(s => s!.programId).filter(id => !!id))]
    if (uniqueProgramIds.length > 0) {
      Promise.all(uniqueProgramIds.map(pid =>
        apiFetch<{ workouts: ApiProgramWorkout[] }>(`/programs/${pid}/workouts`).then(d => d.workouts ?? []).catch(() => [])
      )).then(results => {
        const map = new Map<number, ApiProgramWorkout>()
        for (const workouts of results) for (const w of workouts) map.set(w.id, w)
        setWorkoutCache(prev => new Map([...prev, ...map]))
      })
    }
  }, [open, plan]) // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Moves — or swaps — the workout sitting on `fromDay` into `toDay`.
   *
   * `editedExercises` is keyed by day number as well, so the overrides have to
   * travel with the routine: leaving them behind made the swapped day show the
   * new workout's name over the pre-swap exercises, both in the day editor and
   * in the payload `handleAssign` sends. `removeDay` already drops the day's
   * override for the same reason.
   */
  const moveSlot = (fromDay: number, toDay: number) => {
    if (fromDay === toDay) return
    setLocalSchedule(prev => {
      const next = { ...prev }
      const moving = next[fromDay]
      if (!moving) return prev
      const existing = next[toDay]
      if (existing) { next[fromDay] = existing; next[toDay] = moving }
      else { next[toDay] = moving; delete next[fromDay] }
      return next
    })
    setEditedExercises(prev => swapMapKeys(prev, fromDay, toDay))
    // The editor cannot be open mid-drag today, but keeping these two day
    // numbers aligned with the swap costs nothing and keeps the state coherent.
    const swapDay = (day: number | null) => (day === fromDay ? toDay : day === toDay ? fromDay : day)
    setExpandedDay(swapDay)
    setPickerForCustomDay(swapDay)
    setDraggedDay(null)
  }

  const handleDrop = (targetDay: number) => {
    if (draggedDay === null) return
    moveSlot(draggedDay, targetDay)
  }

  /**
   * Drops the routine of `day` from this assignment: the column falls back to a
   * rest day and no session is created for it. The plan itself is untouched, so
   * removing a day while assigning only affects this trainee.
   */
  const removeDay = (day: number) => {
    setLocalSchedule(prev => {
      if (!prev[day]) return prev
      const next = { ...prev }
      delete next[day]
      return next
    })
    setEditedExercises(m => {
      if (!m.has(day)) return m
      const next = new Map(m)
      next.delete(day)
      return next
    })
    setExpandedDay(current => current === day ? null : current)
    setDraggedDay(current => current === day ? null : current)
  }

  /**
   * Asks before dropping the day: the column header is a big, easy target on a
   * phone and a stray tap would silently drop a session from the assignment.
   */
  const confirmRemoveDay = (day: number) => {
    const slot = localSchedule[day]
    if (!slot) return
    const message = t.programs.confirmRemoveDay
      .replace("{day}", shortDay(day))
      .replace("{workout}", getSlotName(slot))
    if (!window.confirm(message)) return
    removeDay(day)
  }

  /** True when any exercise of the day carries instructions for the trainee. */
  const dayHasNotes = (day: number) => {
    const slot = localSchedule[day]
    if (!slot) return false
    const list = editedExercises.get(day)
      ?? resolveWorkout(getSlotWorkoutId(slot))?.exercises
      ?? slot.exercises
      ?? []
    return (list as PlanDayExercise[]).some(ex => !!getCoachNoteDraft(ex.notes, user?.id).trim())
  }

  // Touch gets the same move as the mouse drag: hold a day for a beat and it
  // follows the finger, with the column under it marked as the drop target.
  // `moveSlot` swaps when the destination is taken, exactly like the drop above.
  const dayDrag = useDayMoveDrag(moveSlot)

  const handleAssign = async () => {
    if (!selectedTrainee || !user?.id) return
    // Every day was removed from the timeline: assigning nothing used to close
    // the sheet with a success message, so it is refused out loud instead.
    if (Object.keys(localSchedule).length === 0) { alert(t.programs.noDaysLeft); return }
    setSubmitting(true)
    try {
      const dates = getPlanDates(new Date(startDate + "T12:00:00"), plan.durationWeeks, localSchedule)

      // Build every payload before writing anything: a day without exercises is
      // rejected by POST /workout-plans (400) and used to leave the plan half
      // assigned, so it is reported instead of being sent.
      const payloads: {
        traineeId: number; coachId: number; name: string; description: string
        scheduledDate: string; exercises: Record<string, unknown>[]
      }[] = []
      const emptyDays: string[] = []

      for (const { date, slot, weekIndex, dayKey } of dates) {
        const tid = getSlotWorkoutId(slot)
        const workout = resolveWorkout(tid)

        let exSource = editedExercises.get(dayKey)
        if (!exSource) {
            const rawExList = workout?.exercises || slot.exercises || (slot as any).Exercises || (slot as any).workout_exercises || []
            exSource = (rawExList as PlanDayExercise[])
        }

        const exercises = exSource.filter(ex => ex && ex.name).map((ex, i) => {
          const baseWeight = ex.targetWeight ?? ex.target_weight ?? 0;
          const increment = ex.weightIncrement ?? 0;
          // Per-exercise cadence: the increase only lands every N weeks, so a
          // biweekly exercise keeps weeks 0-1 at the base load and moves on
          // week 2, while a weekly one moves on every week as before.
          const steps = Math.floor(weekIndex / progressionCadence(ex));
          const targetWeight = Math.round((baseWeight + increment * steps) * 100) / 100;
          // Effort tracking is part of the prescription: copying the flag and its
          // target here is what makes the assigned days ask for RPE/RIR at all.
          const tracksRpe = !!(ex.track_rpe ?? ex.trackRpe ?? 0);
          const tracksRir = !!(ex.track_rir ?? ex.trackRir ?? 0);
          // Per-side target: a unilateral day row is assigned with its pair, and
          // `reps` keeps the lower of the two (the legacy column's meaning).
          const unilateral = !!(ex.is_unilateral ?? ex.isUnilateral) && !(ex.is_cardio || ex.isCardio);
          const repsLeft = Math.round(ex.reps_left ?? ex.repsLeft ?? ex.reps ?? 0);
          const repsRight = Math.round(ex.reps_right ?? ex.repsRight ?? ex.reps ?? 0);

          return {
            exerciseLibraryId: ex.exerciseLibraryId ?? ex.exercise_library_id ?? null,
            name: ex.name, sets: ex.sets,
            reps: unilateral ? Math.min(repsLeft, repsRight) : ex.reps,
            targetWeight,
            weightUnit: ex.weightUnit ?? ex.weight_unit ?? "kg", restTime: i > 0 ? (ex.restTime ?? ex.rest_time ?? 60) : 60,
            // Instructions typed here become the trainee's note. Untouched rows
            // are forwarded verbatim so a note written elsewhere (or by the
            // mobile app) keeps its own author and history instead of being
            // re-serialised under this coach on every assignment.
            notes: ex.notesTouched ? serializeCoachNote(ex.notes ?? "", user ?? undefined) : (ex.notes ?? ""),
            exerciseOrder: i,
            track_rpe: tracksRpe ? 1 : 0, track_rir: tracksRir ? 1 : 0,
            rpe: tracksRpe ? ex.rpe ?? null : null, rir: tracksRir ? ex.rir ?? null : null,
            is_cardio: (ex.is_cardio || ex.isCardio) ? 1 : 0,
            is_unilateral: unilateral ? 1 : 0,
            reps_left: unilateral ? repsLeft : null,
            reps_right: unilateral ? repsRight : null,
          };
        })

        if (exercises.length === 0) { emptyDays.push(`${DAY_NAMES[dayKey] ?? dayKey} · ${getSlotName(slot)}`); continue }

        payloads.push({
          traineeId: selectedTrainee.id, coachId: user.id,
          name: getSlotName(slot), description: workout?.description ?? "",
          scheduledDate: getLocalISOString(date),
          exercises,
        })
      }

      if (emptyDays.length > 0) {
        throw new Error(t.programs.assignMissingExercises.replace("{days}", [...new Set(emptyDays)].join(", ")))
      }

      for (const payload of payloads) {
        await apiFetch("/workout-plans", { method: "POST", body: JSON.stringify(payload) })
      }

      if (!plan.isReusable) await removePlan(plan.id)
      
      const startD = dates.length > 0 ? format(dates[0].date, "MMM d, yyyy") : startDate
      const endD = dates.length > 0 ? format(dates[dates.length - 1].date, "MMM d, yyyy") : startDate
      const successMsg = t.programs.assignedSuccess
        .replace("{plan}", plan.name || "Plan")
        .replace("{trainee}", selectedTrainee.name)
        .replace("{start}", startD)
        .replace("{end}", endD)
      alert(successMsg)

      onAssigned(); onOpenChange(false)
    } catch (e) {
      console.error("Failed to assign plan", e)
      const errorMessage = e instanceof Error ? e.message : String(e)
      alert(t.programs.assignFailed.replace("{error}", errorMessage))
    } finally { setSubmitting(false) }
  }

  const filteredTrainees = trainees.filter(tr => tr.name.toLowerCase().includes(traineeSearch.toLowerCase()))
  /** Days still on the timeline; the button is dead when every day was removed. */
  const scheduledDayCount = Object.keys(localSchedule).length

  return (
    <>
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent side="right" showCloseButton={false} className="flex w-full flex-col border-l border-white/[0.08] bg-[#0a0a0f] p-0 sm:max-w-5xl"
          style={{ zIndex: 200 }} onInteractOutside={e => e.preventDefault()}>
          <SheetHeader className="flex-row items-center gap-3 border-b border-white/[0.08] px-6 py-5">
            <BackButton onClick={() => onOpenChange(false)} label={t.common.back} />
            <div className="min-w-0">
              <SheetTitle className="text-lg font-bold text-white">{t.programs.assignAndCustomize}</SheetTitle>
              <p className="text-xs text-[#555555]">{t.programs.assignSubtitle}</p>
            </div>
          </SheetHeader>

          <div className="flex flex-1 flex-col sm:flex-row overflow-y-auto sm:overflow-hidden">
            {/* Left Column: Settings */}
            <div className="w-full sm:w-80 shrink-0 border-b sm:border-b-0 sm:border-r border-white/[0.08] flex flex-col bg-[#161b22]">
              <div className="flex-1 overflow-y-visible sm:overflow-y-auto p-5 space-y-6">
                <div>
                  <label className="mb-2 block text-sm font-medium text-white">{t.programs.selectTrainee}</label>
                  <div className="relative mb-3">
                    <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#555555]" />
                    <input value={traineeSearch} onChange={e => setTraineeSearch(e.target.value)} placeholder={t.programs.searchTrainees}
                      className="w-full rounded-xl border border-white/[0.08] bg-[#0a0a0f] py-2.5 pl-9 pr-4 text-sm text-white focus:border-[#a78bfa]/50 focus:outline-none" />
                  </div>
                  <div className="max-h-48 space-y-2 overflow-y-auto">
                    {filteredTrainees.map(t_item => (
                      <button key={t_item.id}
                        onClick={() => { if (!t_item.isOverLimit) setSelectedTrainee(t_item) }}
                        className={cn("flex w-full items-center gap-3 rounded-xl border px-3 py-2 text-left transition-all",
                          t_item.isOverLimit ? "opacity-50 cursor-not-allowed border-white/[0.04] bg-[#0a0a0f]" :
                          selectedTrainee?.id === t_item.id ? "border-[#a78bfa]/40 bg-[#a78bfa]/10" : "border-white/[0.06] bg-[#0a0a0f] hover:border-white/[0.12]")}>
                        <div className="flex h-7 w-7 items-center justify-center rounded-full bg-gradient-to-br from-[#a78bfa]/30 to-[#00ffff]/20 text-[10px] font-bold text-[#a78bfa]">
                          {t_item.name.slice(0, 2).toUpperCase()}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-white">
                            {t_item.name} {t_item.isOverLimit && !isPaymentInactive(t_item) && "🔒"}
                          </p>
                          {isPaymentInactive(t_item) && (
                            <p className="truncate text-[10px] font-bold uppercase tracking-wide text-[#ff4444]">
                              {t.access.lockedPaymentExpired}
                            </p>
                          )}
                        </div>
                        {!t_item.isOverLimit && selectedTrainee?.id === t_item.id && <Check className="ml-auto h-4 w-4 text-[#a78bfa]" />}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="mb-2 block text-sm font-medium text-white">{t.programs.startDate}</label>
                  <input type="date" value={startDate} onChange={e => setStartDate(e.target.value)}
                    className="w-full rounded-xl border border-white/[0.08] bg-[#0a0a0f] px-4 py-2.5 text-white focus:border-[#a78bfa]/50 focus:outline-none [color-scheme:dark]" />
                  <p className="mt-1.5 text-xs text-[#555555] leading-snug">{t.programs.startDateHint}</p>
                </div>
                <div className="rounded-xl border border-white/[0.08] bg-[#0a0a0f] p-4">
                  <p className="text-sm font-medium text-white">{t.programs.planDetails}</p>
                  <p className="mt-1 text-xs text-[#888888]">{t.programs.planName}: {plan.name}</p>
                  <p className="text-xs text-[#888888]">{t.programs.durationWeeks}: {plan.durationWeeks} {plan.durationWeeks === 1 ? t.programs.week : t.programs.weeks}</p>
                </div>
              </div>
              <div className="border-t border-white/[0.08] p-5">
                {scheduledDayCount === 0 && (
                  <p className="mb-2 text-center text-[11px] leading-snug text-[#ff4444]">{t.programs.noDaysLeft}</p>
                )}
                <button onClick={handleAssign} disabled={!selectedTrainee || submitting || scheduledDayCount === 0}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#a78bfa] py-3 font-bold text-black hover:opacity-90 disabled:opacity-40">
                  {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                  {submitting ? t.programs.assigning : t.programs.confirmAssignment}
                </button>
              </div>
            </div>

            {/* Right Column: Weekly Timeline */}
            <div className="flex-1 flex flex-col bg-[#0a0a0f] sm:overflow-hidden">
              <div className="p-6 overflow-y-visible sm:overflow-y-auto">
                <h3 className="text-lg font-bold text-white mb-1">{t.programs.weeklyTimeline}</h3>
                <p className="text-sm text-[#888888] mb-6">{t.programs.weeklyTimelineHint} {selectedTrainee?.name || t.programs.customize.toLowerCase()}.</p>
                {/* The header doubles as the delete control, so it says so: on a
                    desktop the hover tint is the only other cue. */}
                <div className="-mt-5 mb-5 space-y-1 text-[11px] text-[#888888]">
                  <p>{withHighlight(t.programs.removeDayHeaderHint)}</p>
                  {!canNativeDrag && <p>{t.programs.holdDayToMove}</p>}
                </div>
                
                <div className="overflow-x-auto pb-4">
                  <div className="grid grid-cols-7 gap-3 min-w-[700px]">
                    {DAY_ORDER.map(day => {
                      const slot = localSchedule[day]
                      const isDraggedOver = (draggedDay !== null && draggedDay !== day) || dayDrag.isDropTarget(day)
                      return (
                        <div key={day} className="flex flex-col gap-2"
                          {...dayDrag.columnProps(day, !!slot)}
                          onDragOver={e => { e.preventDefault() }}
                          onDrop={() => handleDrop(day)}>
                          {/* The header is the delete control, as in the plan
                              builder's day chip: it names the day and turns it
                              back into rest when clicked. `data-no-long-press`
                              keeps a slow tap from arming the hold-to-drag
                              gesture (which would swallow the click), so a tap
                              on the label always means "remove this day". */}
                          {slot ? (
                            <button type="button" data-no-long-press onClick={() => confirmRemoveDay(day)}
                              title={t.programs.removeDayHint}
                              aria-label={`${t.programs.removeDay}: ${shortDay(day)}`}
                              className="group w-full rounded-t-lg bg-[#161b22] py-2 text-center border-b border-[#a78bfa]/20 transition-colors hover:bg-[#ff4444]/10 active:bg-[#ff4444]/15">
                              <span className="text-xs font-bold text-[#a78bfa] group-hover:text-[#ff4444]">{shortDay(day)}</span>
                            </button>
                          ) : (
                            <div className="rounded-t-lg bg-[#161b22] py-2 text-center border-b border-[#a78bfa]/20">
                              <span className="text-xs font-bold text-[#a78bfa]">{shortDay(day)}</span>
                            </div>
                          )}
                          <div className={cn("min-h-[120px] rounded-xl border border-white/[0.08] p-2 transition-colors",
                            !slot ? "bg-[#161b22]/50 border-dashed" : "bg-[#161b22]",
                            isDraggedOver && "border-[#a78bfa]/50 bg-[#a78bfa]/5")}>
                            
                            {slot ? (
                              <>
                                <div draggable={canNativeDrag} onDragStart={() => setDraggedDay(day)} onDragEnd={() => setDraggedDay(null)}
                                  onClick={() => setExpandedDay(day)}
                                  className="group relative cursor-pointer rounded-lg border border-white/[0.05] bg-[#1c2128] p-3 shadow-md hover:border-[#a78bfa]/40 hover:bg-[#22272e] transition-all">
                                  <div className="mb-2 flex items-center justify-between">
                                    <div className="flex h-6 w-6 items-center justify-center rounded-md bg-[#a78bfa]/10">
                                      <Dumbbell className="h-3 w-3 text-[#a78bfa]" />
                                    </div>
                                    <div className="flex items-center gap-1">
                                      {dayHasNotes(day) && (
                                        <span role="img" title={t.programs.hasNotes} aria-label={t.programs.hasNotes}>
                                          <StickyNote className="h-3 w-3 text-[#a78bfa]" />
                                        </span>
                                      )}
                                      {editedExercises.has(day) && (
                                        <span className="rounded bg-[#00ff88]/10 px-1.5 py-0.5 text-[8px] font-bold uppercase text-[#00ff88]">{t.programs.edited}</span>
                                      )}
                                    </div>
                                  </div>
                                  <p className="text-sm font-bold text-white leading-tight">{getSlotName(slot)}</p>
                                  <p className="mt-1 text-[10px] text-[#888888]">{t.programs.clickToEdit}</p>
                                </div>
                                {/* Six dots: the card can be picked up (hold it on a
                                    phone, drag it with the mouse) and dropped on
                                    another day. The grip replaces the old "move to…"
                                    menu, which nobody used. */}
                                <div
                                  aria-hidden
                                  title={t.programs.holdDayToMove}
                                  className="flex h-6 items-center justify-center text-[#4b4b57]"
                                >
                                  <GripVertical className="h-4 w-4" />
                                </div>
                              </>
                            ) : (
                              <div className="flex h-full w-full items-center justify-center text-center opacity-50">
                                <span className="text-[10px] text-[#555555]">{t.programs.restDay}</span>
                              </div>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Card in hand while a day is dragged with a finger. `fixed` inside
              the sheet keeps it under the pointer, and `pointer-events-none`
              lets the column beneath it be resolved by `elementFromPoint`. */}
          {dayDrag.dragDay !== null && (
            <div
              style={{ left: dayDrag.point.x, top: dayDrag.point.y, zIndex: 400 }}
              className="pointer-events-none fixed max-w-[12rem] -translate-x-1/2 -translate-y-[130%] rounded-lg border border-[#a78bfa]/60 bg-[#1c2128]/95 px-3 py-2 text-xs font-bold text-white shadow-2xl"
            >
              <span className="mr-1 text-[#a78bfa]">{shortDay(dayDrag.dragDay)}</span>
              {(() => {
                const held = localSchedule[dayDrag.dragDay]
                return held ? getSlotName(held) : t.programs.restDay
              })()}
            </div>
          )}
        </SheetContent>
      </Sheet>

      {/* Editor Panel for Selected Workout by Day */}
      {expandedDay !== null && (() => {
        const slot = localSchedule[expandedDay]
        if (!slot) return null
        const tid = getSlotWorkoutId(slot)
        const workout = resolveWorkout(tid)
        const rawExList = editedExercises.get(expandedDay) || workout?.exercises || slot.exercises || (slot as any).Exercises || (slot as any).workout_exercises || []
        const exList = (rawExList as PlanDayExercise[])
        return (
          <PlanDayEditorSheet
            open
            title={getSlotName(slot)}
            exercises={exList}
            onChange={updated => setEditedExercises(m => { const n = new Map(m); n.set(expandedDay, updated); return n })}
            onClose={() => setExpandedDay(null)}
            trainee={selectedTrainee}
            workoutDate={startDate}
            pickerOpen={pickerForCustomDay === expandedDay}
            onPickerOpenChange={next => setPickerForCustomDay(next ? expandedDay : null)}
            onAddExercise={({ name, isCardio, isUnilateral }) => {
              const newEx: PlanDayExercise = {
                id: Date.now() + Math.random(),
                name,
                sets: 3,
                reps: 10,
                targetWeight: 0,
                target_weight: 0,
                isCardio,
                // The catalogue flag decides whether the day row starts as a
                // per-side prescription; the toggle inside the sheet can change it.
                is_unilateral: !isCardio && isUnilateral ? 1 : 0,
                isUnilateral: !isCardio && !!isUnilateral,
                reps_left: !isCardio && isUnilateral ? 10 : null,
                reps_right: !isCardio && isUnilateral ? 10 : null,
                weightUnit: "kg",
                weightIncrement: 0,
                progressionWeeks: 1,
              }
              setEditedExercises(m => {
                const n = new Map(m)
                n.set(expandedDay, [...exList, newEx])
                return n
              })
            }}
          />
        )
      })()}
    </>
  )
}

// ── Plan Card ─────────────────────────────────────────────────────────────

function PlanCard({ plan, onDelete, onAssign, onEdit }: {
  plan: TrainingPlan; onDelete: (id: string) => void; onAssign: (plan: TrainingPlan) => void; onEdit?: (plan: TrainingPlan) => void
}) {
  const { t } = useT()
  const scheduledDays = Object.keys(plan.schedule).map(Number).sort()
  const totalWorkouts = scheduledDays.length * plan.durationWeeks

  return (
    <div className="rounded-2xl border border-white/[0.08] bg-[#161b22] p-5 transition-all hover:border-white/[0.15]"
      style={{ borderLeftWidth: "4px", borderLeftColor: "#a78bfa" }}>
      <div className="mb-3 flex items-start justify-between gap-2">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#a78bfa]/10">
            <CalendarDays className="h-5 w-5 text-[#a78bfa]" />
          </div>
          <div>
            <p className="font-bold text-white">{plan.name}</p>
            <p className="text-xs text-[#555555]">{plan.durationWeeks} {plan.durationWeeks === 1 ? t.programs.week : t.programs.weeks} · {totalWorkouts} {t.programs.workoutsTotal}</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <span className={cn("rounded px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider",
            plan.isReusable ? "bg-[#a78bfa]/15 text-[#a78bfa]" : "bg-white/[0.06] text-[#555555]")}>
            {plan.isReusable ? t.programs.template : t.programs.oneTime}
          </span>
        </div>
      </div>

      {plan.description && <p className="mb-3 text-sm text-[#888888]">{plan.description}</p>}

      {/* Day pills */}
      <div className="mb-4 flex flex-wrap gap-1.5">
        {DAY_ORDER.map(day => {
          const slot = plan.schedule[day]
          return (
            <div key={day}
              className={cn("rounded-lg px-2.5 py-1 text-xs font-medium",
                slot ? "bg-[#a78bfa]/15 text-[#a78bfa]" : "bg-white/[0.04] text-[#333]")}>
              <span>{((t.programs as any).daysShort?.[day] || DAY_SHORT[day])}</span>
              {slot && <span className="ml-1 font-normal opacity-70 max-w-[6rem] inline-block truncate align-bottom">{slot.workoutName}</span>}
            </div>
          )
        })}
      </div>

      <div className="flex items-center gap-2">
        <button onClick={() => onAssign(plan)}
          className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-[#a78bfa]/30 py-2 text-sm font-medium text-[#a78bfa] transition-colors hover:bg-[#a78bfa]/10">
          <Users className="h-4 w-4" /> {t.programs.assignToTrainee}
        </button>
        {onEdit && (
          <button onClick={() => onEdit(plan)}
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/[0.08] text-[#555555] transition-colors hover:border-[#a78bfa]/30 hover:text-[#a78bfa]">
            <Pencil className="h-4 w-4" />
          </button>
        )}
        <button onClick={() => onDelete(plan.id)}
          className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/[0.08] text-[#555555] transition-colors hover:border-[#ff4444]/30 hover:text-[#ff4444]">
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
    </div>
  )
}

// ── Folder Detail View ────────────────────────────────────────────────────

type FolderTab = "workouts" | "plans"

function FolderDetailView({ program, onBack, onWorkoutCountChange, onRenameFolder, onDeleteFolder }: {
  program: ApiProgram; onBack: () => void; onWorkoutCountChange: (id: number, count: number) => void
  onRenameFolder?: (program: ApiProgram) => void; onDeleteFolder?: (id: number) => void
}) {
  const { t } = useT()
  const color = program.hex_color ?? "#a78bfa"
  const [activeTab, setActiveTab] = useState<FolderTab>("workouts")

  // Workouts tab state
  const [workouts, setWorkouts] = useState<ApiProgramWorkout[]>([])
  const [wLoading, setWLoading] = useState(false)
  const [wError, setWError] = useState("")
  const [builderOpen, setBuilderOpen] = useState(false)
  const [deletingId, setDeletingId] = useState<number | null>(null)
  const [assigningWorkout, setAssigningWorkout] = useState<ApiProgramWorkout | null>(null)
  const [expandedId, setExpandedId] = useState<number | null>(null)
  const [editingWorkout, setEditingWorkout] = useState<ApiProgramWorkout | null>(null)

  // Plans tab state
  const [plans, setPlans] = useState<TrainingPlan[]>([])
  const [planBuilderOpen, setPlanBuilderOpen] = useState(false)
  const [assigningPlan, setAssigningPlan] = useState<TrainingPlan | null>(null)
  const [editingPlan, setEditingPlan] = useState<TrainingPlan | null>(null)

  const fetchWorkouts = useCallback(async () => {
    setWLoading(true); setWError("")
    try {
      const data = await apiFetch<{ workouts: ApiProgramWorkout[] }>(`/programs/${program.id}/workouts`)
      const list = data.workouts ?? []; setWorkouts(list); onWorkoutCountChange(program.id, list.length)
    } catch (e: unknown) { setWError(e instanceof Error ? e.message : "Failed to load workouts") }
    finally { setWLoading(false) }
  }, [program.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const loadPlans = useCallback(async () => {
    const uid = getUserInfo()?.id
    if (!uid) return
    const all = await loadAllPlans(uid);
    setPlans(all.filter(p => p.programFolderId === program.id))
  }, [program.id])

  useEffect(() => { fetchWorkouts(); loadPlans() }, [fetchWorkouts, loadPlans])

  const handleDeleteWorkout = async (id: number) => {
    setDeletingId(id)
    try {
      await apiFetch(`/programs/${program.id}/workouts/${id}`, { method: "DELETE" })
      const updated = workouts.filter(w => w.id !== id); setWorkouts(updated); onWorkoutCountChange(program.id, updated.length)
    } catch { } finally { setDeletingId(null) }
  }

  const handleDeletePlan = async (id: string) => {
    const target = plans.find(plan => plan.id === id)
    if (!window.confirm(t.programs.confirmDeletePlan.replace("{plan}", target?.name ?? id))) return
    await removePlan(id)
    loadPlans()
  }

  const toAssignWorkout = (w: ApiProgramWorkout) => ({
    id: w.id, name: w.name, description: w.description,
    exercises: (w.exercises ?? []).map(ex => ({
      id: ex.id ?? 0, name: ex.name, nameCanonical: ex.nameCanonical,
      exerciseLibraryId: ex.exerciseLibraryId ?? ex.exercise_library_id,
      sets: ex.sets, reps: ex.reps,
      targetWeight: ex.targetWeight ?? ex.target_weight,
      weightUnit: ex.weightUnit ?? ex.weight_unit ?? "kg", notes: ex.notes,
      // The API stores a bi-serie row as `restTime: -1`; the assign modal reads
      // it back from here, so dropping it would rebuild the workout unpaired.
      restTime: ex.restTime ?? ex.rest_time,
      is_cardio: (ex.is_cardio ?? ex.isCardio) ? 1 : 0,
      // Unilateral target: both spellings travel through, the modal's builder
      // reads `isUnilateral` and the assignment payload reads `is_unilateral`.
      is_unilateral: (ex.is_unilateral ?? ex.isUnilateral) ? 1 : 0,
      isUnilateral: !!(ex.is_unilateral ?? ex.isUnilateral),
      reps_left: ex.reps_left ?? ex.repsLeft ?? null,
      reps_right: ex.reps_right ?? ex.repsRight ?? null,
      // Effort: the modal's builder reads `trackRpe`/`track_rpe` and the target,
      // so both spellings and the values travel through here.
      track_rpe: (ex.track_rpe ?? ex.trackRpe) ? 1 : 0,
      track_rir: (ex.track_rir ?? ex.trackRir) ? 1 : 0,
      trackRpe: !!(ex.track_rpe ?? ex.trackRpe),
      trackRir: !!(ex.track_rir ?? ex.trackRir),
      rpe: ex.rpe ?? null,
      rir: ex.rir ?? null,
    }))
  })

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center gap-4">
        <BackButton size="lg" onClick={onBack} label={t.common.back} />
        <div className="flex h-10 w-10 items-center justify-center rounded-xl" style={{ backgroundColor: `${color}18` }}>
          <FolderOpen className="h-5 w-5" style={{ color }} />
        </div>
        <div className="flex-1">
          <div className="flex items-center justify-between gap-2">
            <h2 className="min-w-0 truncate text-xl font-bold text-white">{program.name}</h2>
            <div className="flex shrink-0 items-center gap-2">
              {onRenameFolder && (
                <button type="button" onClick={() => onRenameFolder(program)}
                  className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/[0.08] text-[#555555] transition-colors hover:border-[#a78bfa]/30 hover:text-[#a78bfa]"
                  title={t.programs.renameFolder} aria-label={t.programs.renameFolder}
                >
                  <Pencil className="h-4 w-4" />
                </button>
              )}
              {onDeleteFolder && (
                <button type="button" onClick={() => onDeleteFolder(program.id)}
                  className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/[0.08] text-[#555555] transition-colors hover:border-[#ff4444]/30 hover:text-[#ff4444]"
                  title={t.programs.deleteFolderTitle} aria-label={t.programs.deleteFolderTitle}
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
          <p className="text-sm text-[#555555]">{workouts.length} {workouts.length === 1 ? t.programs.workoutCount : t.programs.workoutCountPlural} · {plans.length} {plans.length === 1 ? t.programs.planCount : t.programs.planCountPlural}</p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 rounded-xl border border-white/[0.08] bg-[#0a0a0f] p-1">
        {([["workouts", t.programs.workoutsTab, LayoutList], ["plans", t.programs.plansTab, CalendarDays]] as [FolderTab, string, typeof LayoutList][]).map(([tab, label, Icon]) => (
          <button key={tab} onClick={() => setActiveTab(tab)}
            className={cn("flex flex-1 items-center justify-center gap-2 rounded-lg py-2.5 text-sm font-medium transition-colors",
              activeTab === tab ? "bg-[#161b22] text-white" : "text-[#555555] hover:text-[#888888]")}>
            <Icon className="h-4 w-4" />{label}
          </button>
        ))}
      </div>

      {/* ── Workouts tab ── */}
      {activeTab === "workouts" && (
        <>
          <div className="flex justify-end">
            <button onClick={() => setBuilderOpen(true)}
              className="flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold text-black transition-colors hover:opacity-90"
              style={{ backgroundColor: color }}>
              <Plus className="h-4 w-4" /> {t.programs.addWorkout}
            </button>
          </div>
          {wError && <div className="flex items-center gap-2 rounded-xl border border-[#ff4444]/20 bg-[#ff4444]/10 px-4 py-3 text-sm text-[#ff4444]"><AlertCircle className="h-4 w-4 shrink-0" />{wError}<button onClick={fetchWorkouts} className="ml-auto text-xs underline">{t.common.retry}</button></div>}
          {wLoading ? <div className="flex flex-col items-center justify-center py-20"><Loader2 className="mb-3 h-8 w-8 animate-spin text-[#555555]" /></div>
            : workouts.length === 0 && !wError ? (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/[0.08] py-16">
                <ClipboardList className="mb-3 h-10 w-10 text-[#333]" />
                <p className="text-sm font-medium text-[#888888]">{t.programs.noWorkoutsYet}</p>
                <button onClick={() => setBuilderOpen(true)} className="mt-4 flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-bold text-black hover:opacity-90" style={{ backgroundColor: color }}><Plus className="h-4 w-4" /> {t.programs.addWorkout}</button>
              </div>
            ) : (
              <div className="space-y-3">
                {workouts.map(workout => {
                  const isExpanded = expandedId === workout.id
                  const exCount = (workout.exercises ?? []).length
                  return (
                    <div key={workout.id} className="rounded-2xl border border-white/[0.08] bg-[#161b22] overflow-hidden" style={{ borderLeftWidth: "4px", borderLeftColor: color }}>
                      <button onClick={() => setExpandedId(isExpanded ? null : workout.id)}
                        className="flex w-full items-center gap-4 px-4 py-4 text-left hover:bg-white/[0.02]">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl" style={{ backgroundColor: `${color}18` }}>
                          <Dumbbell className="h-5 w-5" style={{ color }} />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="font-semibold text-white">{workout.name}</p>
                          <p className="text-xs text-[#555555]">{exCount} {exCount === 1 ? t.programs.exerciseCount : t.programs.exerciseCountPlural}</p>
                        </div>
                        <ChevronRight className={cn("h-4 w-4 shrink-0 text-[#555555] transition-transform", isExpanded && "rotate-90")} />
                      </button>
                      {isExpanded && (
                        <div className="border-t border-white/[0.06] px-4 py-3">
                          {workout.description && <p className="mb-3 text-sm text-[#888888]">{workout.description}</p>}
                          {(workout.exercises ?? []).length > 0 && (
                            <div className="mb-3 space-y-1.5">
                              {(workout.exercises ?? []).map((ex, idx) => (
                                <div key={idx} className="flex items-start justify-between gap-2 rounded-lg bg-[#0a0a0f] px-3 py-2">
                                  <span className="min-w-0 break-words text-sm text-white">{idx + 1}. {ex.name}</span>
                                  <span className="shrink-0 text-right text-xs text-[#555555]">{ex.sets}×{ex.reps}{(ex.targetWeight ?? ex.target_weight) ? ` @ ${formatLoad(ex.targetWeight ?? ex.target_weight, ex.weightUnit ?? ex.weight_unit, t.workouts.loadPlates)}` : ""}</span>
                                </div>
                              ))}
                            </div>
                          )}
                          <div className="flex items-center gap-2">
                            <button onClick={() => setAssigningWorkout(workout)}
                              className="flex flex-1 items-center justify-center gap-2 rounded-xl border px-3 py-2 text-sm font-medium transition-colors hover:opacity-80"
                              style={{ borderColor: `${color}40`, color }}>
                              {t.programs.assignToTrainee}
                            </button>
                            <button onClick={() => { setEditingWorkout(workout); setBuilderOpen(true) }}
                              className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/[0.08] text-[#555555] transition-colors hover:border-[#a78bfa]/30 hover:text-[#a78bfa]"
                              title="Edit Workout Template"
                            >
                              <Pencil className="h-4 w-4" />
                            </button>
                            <button onClick={() => handleDeleteWorkout(workout.id)} disabled={deletingId === workout.id}
                              className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/[0.08] text-[#555555] transition-colors hover:border-[#ff4444]/30 hover:text-[#ff4444] disabled:opacity-40">
                              {deletingId === workout.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          <WorkoutBuilderSheet
            open={builderOpen}
            onOpenChange={v => { setBuilderOpen(v); if (!v) setEditingWorkout(null) }}
            programId={program.id}
            programColor={color}
            onCreated={fetchWorkouts}
            editWorkoutId={editingWorkout?.id}
            editWorkoutName={editingWorkout?.name}
            editWorkoutDesc={editingWorkout?.description}
            editWorkoutExercises={editingWorkout ? (editingWorkout.exercises ?? []).map(mapApiExToBuilderEx) : undefined}
          />
          <AssignWorkoutModal open={assigningWorkout !== null} onOpenChange={v => { if (!v) setAssigningWorkout(null) }}
            preselectedWorkout={assigningWorkout ? toAssignWorkout(assigningWorkout) : undefined} onAssigned={() => setAssigningWorkout(null)} />
        </>
      )}

      {/* ── Plans tab ── */}
      {activeTab === "plans" && (
        <>
          <div className="flex justify-end">
            <button onClick={() => setPlanBuilderOpen(true)}
              className="flex items-center gap-2 rounded-xl bg-[#a78bfa] px-4 py-2.5 text-sm font-bold text-black transition-colors hover:opacity-90">
              <Plus className="h-4 w-4" /> {t.programs.newPlan}
            </button>
          </div>
          {plans.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/[0.08] py-16">
              <CalendarDays className="mb-3 h-10 w-10 text-[#333]" />
              <p className="text-sm font-medium text-[#888888]">{t.programs.noPlansYet}</p>
              <p className="mt-1 text-xs text-[#555555]">{t.programs.createFolderHint}</p>
              <button onClick={() => setPlanBuilderOpen(true)} className="mt-4 flex items-center gap-2 rounded-xl bg-[#a78bfa] px-4 py-2 text-sm font-bold text-black hover:opacity-90"><Plus className="h-4 w-4" /> {t.programs.newPlan}</button>
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {plans.map(plan => <PlanCard key={plan.id} plan={plan} onDelete={handleDeletePlan} onAssign={p => setAssigningPlan(p)} onEdit={p => { setEditingPlan(p); setPlanBuilderOpen(true); }} />)}
            </div>
          )}
          <PlanBuilderSheet open={planBuilderOpen} onOpenChange={setPlanBuilderOpen} programFolderId={program.id} editPlan={editingPlan}
            onSaved={() => { setPlanBuilderOpen(false); loadPlans(); setEditingPlan(null); }} />
          {assigningPlan && <AssignPlanModal plan={assigningPlan} open={assigningPlan !== null} onOpenChange={v => { if (!v) setAssigningPlan(null) }} onAssigned={() => setAssigningPlan(null)} />}
        </>
      )}
    </div>
  )
}

// ── Folder Card ───────────────────────────────────────────────────────────

function FolderCard({ program, onClick, onDelete, onRename }: {
  program: ApiProgram; onClick: () => void; onDelete: (id: number) => void; onRename: (program: ApiProgram) => void
}) {
  const { t } = useT()
  const color = program.hex_color ?? "#a78bfa"
  const wCount = program.workout_count ?? 0
  // A <button> cannot wrap the action buttons below (invalid HTML, hydration
  // error), so the card is a div with button semantics instead.
  const actionClass = "flex h-8 w-8 items-center justify-center rounded-lg text-[#555555] transition-all sm:pointer-events-none sm:opacity-0 sm:group-hover:pointer-events-auto sm:group-hover:opacity-100"
  return (
    <div onClick={onClick}
      role="button" tabIndex={0} aria-label={program.name}
      onKeyDown={event => {
        // Enter/Space on an inner action must not also open the folder.
        if (event.target !== event.currentTarget) return
        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onClick() }
      }}
      className="group flex w-full cursor-pointer items-center gap-4 rounded-2xl border border-white/[0.08] bg-[#161b22] px-5 py-4 text-left transition-all hover:border-white/[0.15] hover:bg-[#1c222b] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#a78bfa]/50"
      style={{ borderLeftWidth: "4px", borderLeftColor: color }}>
      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl" style={{ backgroundColor: `${color}18` }}>
        <Folder className="h-5 w-5" style={{ color }} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <p className="font-bold text-white">{program.name}</p>
          <span className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold" style={{ backgroundColor: `${color}18`, color }}>
            {wCount} {wCount === 1 ? t.programs.workoutCount : t.programs.workoutCountPlural}
          </span>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <button type="button" onClick={e => { e.stopPropagation(); onRename(program) }}
          title={t.programs.renameFolder} aria-label={t.programs.renameFolder}
          className={`${actionClass} hover:bg-[#a78bfa]/10 hover:text-[#a78bfa]`}>
          <Pencil className="h-4 w-4" />
        </button>
        <button type="button" onClick={e => { e.stopPropagation(); onDelete(program.id) }}
          title={t.programs.deleteFolderTitle} aria-label={t.programs.deleteFolderTitle}
          className={`${actionClass} hover:bg-[#ff4444]/10 hover:text-[#ff4444]`}>
          <Trash2 className="h-4 w-4" />
        </button>
        <ChevronRight className="h-4 w-4 text-[#555555] transition-transform group-hover:translate-x-0.5" />
      </div>
    </div>
  )
}

// ── Program folder dialog (create + rename) ───────────────────────────────

function ProgramFolderDialog({ open, program, onOpenChange, onSaved }: {
  open: boolean
  /** Present in edit mode: the folder to rename or recolour. */
  program?: ApiProgram | null
  onOpenChange: (v: boolean) => void
  onSaved: () => void
}) {
  const { t } = useT()
  const user = getUserInfo()
  const editing = Boolean(program)
  const [name, setName] = useState(""); const [color, setColor] = useState(folderColors[0])
  const [saving, setSaving] = useState(false); const [error, setError] = useState("")

  // Re-seed on every open so a cancelled edit does not leak into the next one.
  useEffect(() => {
    if (!open) return
    setError("")
    setName(program?.name ?? "")
    setColor(program?.hex_color ?? folderColors[0])
  }, [open, program])

  const handleSave = async () => {
    const trimmed = name.trim()
    if (!trimmed || saving) return
    setSaving(true); setError("")
    try {
      if (program) {
        await apiFetch(`/programs/${program.id}`, { method: "PUT", body: JSON.stringify({ name: trimmed, hexColor: color }) })
      } else {
        if (!user?.id) return
        await apiFetch("/programs", { method: "POST", body: JSON.stringify({ userId: user.id, name: trimmed, hexColor: color }) })
      }
      onSaved(); onOpenChange(false)
    } catch (e: unknown) { setError(e instanceof Error ? e.message : t.programs.folderSaveFailed) }
    finally { setSaving(false) }
  }

  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" onClick={() => onOpenChange(false)}>
      <div className="w-full max-w-sm rounded-2xl border border-white/[0.12] bg-[#161b22] p-6 shadow-2xl" onClick={e => e.stopPropagation()}>
        <div className="mb-5 flex items-center justify-between">
          <h3 className="text-lg font-bold text-white">{editing ? t.programs.editFolderTitle : t.programs.newProgramFolder}</h3>
          <button type="button" onClick={() => onOpenChange(false)} aria-label={t.common.close} className="text-[#555555] hover:text-white"><X className="h-5 w-5" /></button>
        </div>
        {error && <p className="mb-3 rounded-xl border border-[#ff4444]/20 bg-[#ff4444]/10 px-3 py-2 text-sm text-[#ff4444]">{error}</p>}
        <div className="space-y-4">
          <div>
            <label className="mb-1.5 block text-sm font-medium text-[#888888]">{t.programs.folderName}</label>
            <input type="text" value={name} onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === "Enter") handleSave() }}
              placeholder={t.programs.placeholderFolderName}
              className="w-full rounded-xl border border-white/[0.08] bg-[#0a0a0f] px-4 py-2.5 text-white placeholder:text-[#555555] focus:border-[#a78bfa]/50 focus:outline-none" />
          </div>
          <div>
            <label className="mb-2 block text-sm font-medium text-[#888888]">{t.programs.color}</label>
            <div className="flex flex-wrap gap-2">
              {folderColors.map(c => <button key={c} type="button" onClick={() => setColor(c)} aria-label={c} className="h-7 w-7 rounded-full transition-transform hover:scale-110"
                style={{ backgroundColor: c, outline: color === c ? `3px solid ${c}` : "none", outlineOffset: "2px" }} />)}
            </div>
          </div>
        </div>
        <div className="mt-5 flex gap-3">
          <button type="button" onClick={() => onOpenChange(false)} className="flex-1 rounded-xl border border-white/[0.15] bg-[#0a0a0f] py-2.5 font-medium text-white hover:bg-[#161b22]">{t.programs.cancel}</button>
          <button type="button" onClick={handleSave} disabled={!name.trim() || saving}
            className="flex flex-1 items-center justify-center gap-2 rounded-xl py-2.5 font-bold text-black hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
            style={{ backgroundColor: color }}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {saving ? t.programs.saving : editing ? t.programs.saveFolder : t.programs.createFolderBtn}
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Delete folder confirmation ────────────────────────────────────────────

function DeleteFolderDialog({ program, onCancel, onConfirm }: {
  program: ApiProgram | null
  onCancel: () => void
  /** Resolves `false` when the API rejected the delete, so the dialog stays open. */
  onConfirm: (id: number) => Promise<boolean>
}) {
  const { t } = useT()
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => { setError("") }, [program])

  if (!program) return null

  const handleConfirm = async () => {
    setDeleting(true); setError("")
    const ok = await onConfirm(program.id)
    setDeleting(false)
    if (!ok) setError(t.programs.deleteFolderFailed)
  }

  return (
    <div className="fixed inset-0 z-[300] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="w-full max-w-sm space-y-6 rounded-2xl border border-white/[0.08] bg-[#0d0f14] p-6 shadow-2xl">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#ff4444]/10 text-[#ff4444]">
          <AlertCircle className="h-6 w-6" />
        </div>
        <div className="space-y-2 text-center">
          <h3 className="text-lg font-bold text-white">{t.programs.deleteFolderTitle}</h3>
          <p className="text-sm text-[#888888]">{t.programs.deleteFolderBody.replace("{folder}", program.name)}</p>
        </div>
        {error && <p className="rounded-xl border border-[#ff4444]/20 bg-[#ff4444]/10 px-3 py-2 text-sm text-[#ff4444]">{error}</p>}
        <div className="flex gap-3">
          <button type="button" onClick={onCancel} disabled={deleting}
            className="flex-1 rounded-xl border border-white/[0.15] bg-[#161b22] py-2.5 text-sm font-medium text-white hover:bg-[#1c2128] disabled:opacity-40">
            {t.common.cancel}
          </button>
          <button type="button" onClick={handleConfirm} disabled={deleting}
            className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#ff4444] py-2.5 text-sm font-bold text-white hover:opacity-90 disabled:opacity-60">
            {deleting && <Loader2 className="h-4 w-4 animate-spin" />}{t.common.delete}
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Main ProgramsView ─────────────────────────────────────────────────────

export function ProgramsView() {
  const { t } = useT()
  const user = getUserInfo()
  const [programs, setPrograms] = useState<ApiProgram[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
   const [openProgramId, setOpenProgramId] = useState<number | null>(null)
  const [newProgramOpen, setNewProgramOpen] = useState(false)
  const [editingProgram, setEditingProgram] = useState<ApiProgram | null>(null)
  const [deleteConfirmProgramId, setDeleteConfirmProgramId] = useState<number | null>(null)

  // Standalone plans (no folder)
  const [standalonePlans, setStandalonePlans] = useState<TrainingPlan[]>([])
  const [planBuilderOpen, setPlanBuilderOpen] = useState(false)
  const [assigningPlan, setAssigningPlan] = useState<TrainingPlan | null>(null)
  const [editingStandalonePlan, setEditingStandalonePlan] = useState<TrainingPlan | null>(null)

  const loadStandalonePlans = useCallback(async () => {
    if (!user?.id) return
    const all = await loadAllPlans(user.id);
    setStandalonePlans(all.filter(p => !p.programFolderId))
  }, [user?.id])

  const fetchPrograms = useCallback(async () => {
    if (!user?.id) return
    setLoading(true); setError("")
    try {
      const data = await apiFetch<{ programs: ApiProgram[] }>(`/programs/users/${user.id}`)
      setPrograms(data.programs ?? [])
    } catch (e: unknown) { setError(e instanceof Error ? e.message : "Failed to load programs") }
    finally { setLoading(false) }
  }, [user?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { fetchPrograms(); loadStandalonePlans() }, [fetchPrograms, loadStandalonePlans])

  const handleDeleteProgram = async (id: number) => {
    try {
      await apiFetch(`/programs/${id}`, { method: "DELETE" })
      setPrograms(p => p.filter(pr => pr.id !== id))
      if (openProgramId === id) setOpenProgramId(null)
      return true
    } catch { return false }
  }
  const handleDeletePlan = async (id: string) => {
    const target = standalonePlans.find(plan => plan.id === id)
    if (!window.confirm(t.programs.confirmDeletePlan.replace("{plan}", target?.name ?? id))) return
    await removePlan(id)
    loadStandalonePlans()
  }
  const updateWorkoutCount = (id: number, count: number) => setPrograms(p => p.map(pr => pr.id === id ? { ...pr, workout_count: count } : pr))

  // The folder detail and the confirmation dialog share this render tree: the
  // early return that used to live here unmounted the dialog, so deleting from
  // inside a folder did nothing until the coach navigated back to the list.
  const openProgram = openProgramId !== null ? programs.find(p => p.id === openProgramId) ?? null : null
  const deleteProgram = deleteConfirmProgramId !== null ? programs.find(p => p.id === deleteConfirmProgramId) ?? null : null

  return (
    <div className="space-y-10">
      {openProgram ? (
        <FolderDetailView program={openProgram} onBack={() => setOpenProgramId(null)} onWorkoutCountChange={updateWorkoutCount}
          onRenameFolder={setEditingProgram} onDeleteFolder={id => setDeleteConfirmProgramId(id)} />
      ) : (
        <>
      {/* ── Folders ── */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-xl font-bold text-white">{t.programs.title}</h2>
            <p className="mt-0.5 text-sm text-[#555555]">{t.programs.subtitle}</p>
          </div>
          <button onClick={() => setNewProgramOpen(true)}
            className="flex items-center gap-2 rounded-xl border border-[#a78bfa]/40 bg-[#a78bfa]/10 px-4 py-2.5 text-sm font-medium text-[#a78bfa] transition-colors hover:bg-[#a78bfa]/20">
            <Plus className="h-4 w-4" /> {t.programs.newFolder}
          </button>
        </div>
        {error && <div className="flex items-center justify-between rounded-xl border border-[#ff4444]/20 bg-[#ff4444]/10 px-4 py-3 text-sm text-[#ff4444]"><div className="flex items-center gap-2"><AlertCircle className="h-4 w-4 shrink-0" />{error}</div><button onClick={fetchPrograms} className="text-xs underline">{t.common.retry}</button></div>}
        {loading ? <div className="flex flex-col items-center justify-center py-16"><Loader2 className="mb-3 h-8 w-8 animate-spin text-[#555555]" /></div>
          : programs.length === 0 && !error ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/[0.08] py-14">
              <Folder className="mb-3 h-10 w-10 text-[#333]" />
              <p className="text-sm font-medium text-[#888888]">{t.programs.noFoldersYet}</p>
              <button onClick={() => setNewProgramOpen(true)} className="mt-4 flex items-center gap-2 rounded-xl border border-[#a78bfa]/40 bg-[#a78bfa]/10 px-4 py-2 text-sm font-medium text-[#a78bfa] hover:bg-[#a78bfa]/20"><Plus className="h-4 w-4" /> {t.programs.newFolder}</button>
            </div>
          ) : (
            <div className="space-y-3">
              {programs.map(p => <FolderCard key={p.id} program={p} onClick={() => setOpenProgramId(p.id)} onRename={setEditingProgram} onDelete={id => setDeleteConfirmProgramId(id)} />)}
            </div>
          )}
      </div>

      {/* ── Divider ── */}
      <div className="flex items-center gap-4">
        <div className="h-px flex-1 bg-white/[0.06]" />
        <span className="text-xs font-bold uppercase tracking-wider text-[#333]">{t.programs.standalonePlans}</span>
        <div className="h-px flex-1 bg-white/[0.06]" />
      </div>

      {/* ── Standalone Plans ── */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-xl font-bold text-white">{t.programs.trainingPlansTitle}</h2>
            <p className="mt-0.5 text-sm text-[#555555]">{t.programs.trainingPlansSubtitle}</p>
          </div>
          <button onClick={() => { setEditingStandalonePlan(null); setPlanBuilderOpen(true); }}
            className="flex items-center gap-2 rounded-xl bg-[#a78bfa] px-4 py-2.5 text-sm font-bold text-black transition-colors hover:opacity-90">
            <Plus className="h-4 w-4" /> {t.programs.newPlan}
          </button>
        </div>
        {standalonePlans.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/[0.08] py-14">
            <CalendarDays className="mb-3 h-10 w-10 text-[#333]" />
            <p className="text-sm font-medium text-[#888888]">{t.programs.noStandalonePlansYet}</p>
            <p className="mt-1 text-xs text-[#555555]">{t.programs.plansInsideFoldersHint}</p>
            <button onClick={() => { setEditingStandalonePlan(null); setPlanBuilderOpen(true); }} className="mt-4 flex items-center gap-2 rounded-xl bg-[#a78bfa] px-4 py-2 text-sm font-bold text-black hover:opacity-90"><Plus className="h-4 w-4" /> {t.programs.newPlan}</button>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {standalonePlans.map(plan => <PlanCard key={plan.id} plan={plan} onDelete={handleDeletePlan} onAssign={p => setAssigningPlan(p)} onEdit={p => { setEditingStandalonePlan(p); setPlanBuilderOpen(true); }} />)}
          </div>
        )}
      </div>

        </>
      )}

      <ProgramFolderDialog open={newProgramOpen} onOpenChange={setNewProgramOpen} onSaved={fetchPrograms} />
      <ProgramFolderDialog open={editingProgram !== null} program={editingProgram}
        onOpenChange={v => { if (!v) setEditingProgram(null) }} onSaved={fetchPrograms} />
      <PlanBuilderSheet open={planBuilderOpen} onOpenChange={(v) => { setPlanBuilderOpen(v); if (!v) setEditingStandalonePlan(null); }} editPlan={editingStandalonePlan} onSaved={() => { setPlanBuilderOpen(false); loadStandalonePlans(); setEditingStandalonePlan(null); }} />
      {assigningPlan && <AssignPlanModal plan={assigningPlan} open={assigningPlan !== null} onOpenChange={v => { if (!v) setAssigningPlan(null) }} onAssigned={() => setAssigningPlan(null)} />}

      <DeleteFolderDialog program={deleteProgram} onCancel={() => setDeleteConfirmProgramId(null)}
        onConfirm={async id => {
          const ok = await handleDeleteProgram(id)
          if (ok) setDeleteConfirmProgramId(null)
          return ok
        }} />
    </div>
  )
}
