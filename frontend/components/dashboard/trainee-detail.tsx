"use client"

import { useState, useEffect, useCallback } from "react"
import {
  ArrowLeft, BarChart3, Apple, MessageCircle, CreditCard, Plus,
  ChevronDown, ChevronUp, Dumbbell, Mail, Phone,
  Building, User, Loader2, ChevronRight, ChevronLeft,
  LayoutList, CalendarDays, UserMinus, Trash2, Smile,
} from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { AssignWorkoutModal } from "./assign-workout-modal"
import { MoodHistoryDialog, moodFace, type MoodCheckin } from "./mood-checkin-sheet"
import { ManageSubscriptionModal } from "./manage-subscription-modal"
import { apiFetch, getUserInfo } from "@/lib/api"
import { useLanguage, useT } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import { formatLoad } from "@/lib/format"
import { useNow } from "@/lib/use-now"
import { useRefetchOnFocus } from "@/lib/use-refetch-on-focus"
import { formatSubscriptionDate, resolveEffectiveCoachLink } from "@/lib/subscription"
import { WorkoutDetailSheet, type DisplayWorkout } from "./workouts-view"
import type { ApiTrainee } from "./trainees-view"

// ── API types ─────────────────────────────────────────────────────────────

interface ApiExercise {
  id: number
  name: string
  sets: number
  reps: number
  target_weight?: number
  targetWeight?: number
  weight_unit?: string
  weightUnit?: string
  rest_time?: number
  /** `GET /workout-plans/:id` answers camelCase; `rest_time` is the older shape. */
  restTime?: number
  notes?: string
  exerciseOrder?: number
  is_cardio?: boolean
  isCardio?: boolean
  track_rpe?: boolean
  trackRpe?: boolean
  track_rir?: boolean
  trackRir?: boolean
  rpe?: number | null
  rir?: number | null
  targetDistance?: number
  targetDuration?: number
  target_distance?: number
  target_duration?: number
}

interface ApiWorkout {
  id: number
  name: string
  description?: string
  scheduledDate: string
  status: "pending" | "assigned" | "completed"
  exercises?: ApiExercise[]
  coach_id?: number
  coachId?: number
}

/**
 * Header fields for `WorkoutDetailSheet`, the one sheet every surface opens a
 * routine in (Inicio, Mis Rutinas, Clientes and a notification).
 *
 * The coach reaches it from a client's page, so the owner is always that client:
 * the sheet titles itself with their name, keeps the routine name as a subtitle
 * and treats the coach as a guest writer. Whatever is not in this object —
 * exercises, logs, status — the sheet fetches from `GET /workout-plans/:id`.
 */
function toRoutineWorkout(workout: ApiWorkout, trainee: ApiTrainee): DisplayWorkout {
  const status = String(workout.status ?? "").toLowerCase()
  return {
    id: Number(workout.id),
    name: workout.name,
    description: workout.description,
    scheduledDate: workout.scheduledDate
      ? new Date(`${workout.scheduledDate.split("T")[0]}T12:00:00`)
      : new Date(),
    exercises: [],
    status: status === "completed" ? "completed" : status === "assigned" ? "assigned" : "pending",
    isCoachAssigned: true,
    isCoOp: false,
    ownerName: trainee.name,
    ownerId: trainee.id,
  }
}

interface ApiNote {
  id: number
  exercise_name?: string
  exerciseName?: string
  note: string
  created_at?: string
  createdAt?: string
  workout_name?: string
  workoutName?: string
}

interface ApiProfile {
  id: number
  name: string
  email: string
  phone?: string
  gym?: string
  age?: number
  sex?: string
  height?: number
  weight?: number
  notes?: string
  subscriptionTier?: string
  subscriptionStatus?: string
  subscriptionExpiry?: string
  subscription_status?: string
  subscription_tier?: string
  subscription_end_date?: string
  coach_subscription_status?: string
  coach_subscription_end_date?: string
  status?: string
}

// ── Date grouping ─────────────────────────────────────────────────────────

function dayStart(d: Date) { const c = new Date(d); c.setHours(0, 0, 0, 0); return c }

function getDateGroup(date: Date): { label: string; sortKey: number } {
  const today = dayStart(new Date())
  const d = dayStart(date)
  const diffDays = Math.round((today.getTime() - d.getTime()) / 86400000)
  if (diffDays < -1) return { label: date.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" }), sortKey: diffDays }
  if (diffDays === -1) return { label: "__tomorrow__", sortKey: -1 }
  if (diffDays === 0) return { label: "__today__", sortKey: 0 }
  if (diffDays === 1) return { label: "__yesterday__", sortKey: 1 }
  if (diffDays < 7) return { label: date.toLocaleDateString("en-US", { weekday: "long" }), sortKey: diffDays }
  return { label: date.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", year: "numeric" }), sortKey: diffDays }
}

function groupWorkoutsByDate(workouts: ApiWorkout[]): { label: string; sortKey: number; items: ApiWorkout[] }[] {
  const map = new Map<string, { label: string; sortKey: number; items: ApiWorkout[] }>()
  workouts.forEach((w) => {
    const dateStr = w.scheduledDate ? w.scheduledDate.split("T")[0] : ""
    const date = dateStr ? new Date(dateStr + "T12:00:00") : new Date(0)
    const { label, sortKey } = getDateGroup(date)
    if (!map.has(label)) map.set(label, { label, sortKey, items: [] })
    map.get(label)!.items.push(w)
  })
  return Array.from(map.values()).sort((a, b) => a.sortKey - b.sortKey)
}

// ── Constants ─────────────────────────────────────────────────────────────

const tierColors: Record<string, string> = {
  BRONZE: "#cd7f32",
  SILVER: "#c0c0c0",
  GOLD: "#ffd700",
  PLATINUM: "#e5e4e2",
  starter: "#888888",
  bronze: "#cd7f32",
  silver: "#c0c0c0",
  gold: "#ffd700",
}

const getStatusColor = (status: string) => {
  switch (status?.toLowerCase()) {
    case "completed": return { bg: "rgba(0,255,136,0.15)", text: "#00ff88" }
    case "assigned": return { bg: "rgba(255,215,0,0.15)", text: "#ffd700" }
    default: return { bg: "rgba(255,255,255,0.08)", text: "#888888" }
  }
}

const getSubscriptionStatusColor = (status?: string) => {
  switch (status?.toLowerCase()) {
    case "active": return { bg: "rgba(0,255,136,0.15)", text: "#00ff88" }
    case "inactive":
    case "expired":
    case "cancelled":
    case "blocked": return { bg: "rgba(255,68,68,0.15)", text: "#ff4444" }
    case "expiring": return { bg: "rgba(255,215,0,0.15)", text: "#ffd700" }
    case "free": return { bg: "rgba(0,255,255,0.15)", text: "#00ffff" }
    default: return { bg: "rgba(255,255,255,0.08)", text: "#888888" }
  }
}

// ── Props ─────────────────────────────────────────────────────────────────

interface TraineeDetailProps {
  trainee: ApiTrainee
  onBack: () => void
  onOpenProgression?: (trainee: { id: number; name: string }) => void
  onOpenMessages?: (traineeId: number) => void
  onOpenNutrition?: (trainee: { id: number; name: string }) => void
  onTraineeUnlinked?: () => void
}

export function TraineeDetail({ trainee, onBack, onOpenProgression, onOpenMessages, onOpenNutrition, onTraineeUnlinked }: TraineeDetailProps) {
  const { t } = useT()
  const { language } = useLanguage()
  const user = getUserInfo()
  // Minute tick + focus refetch keep this page's payment state current while
  // the coach has the client open (see lib/subscription).
  const now = useNow()
  const [profile, setProfile] = useState<ApiProfile | null>(null)
  const [workouts, setWorkouts] = useState<ApiWorkout[]>([])
  const [notes, setNotes] = useState<ApiNote[]>([])
  const [workoutsLoading, setWorkoutsLoading] = useState(false)
  // Mood check-ins (migrations/025_mood_checkins.sql). The coach's pill opens
  // the history dialog, which now carries the per-trainee switch; the trainee's
  // dashboard reads exactly the same flag. `GET .../mood-checkins?limit=1`
  // returns the switch alongside the newest row, so one request feeds the pill.
  const [moodEnabled, setMoodEnabled] = useState(false)
  const [moodLatest, setMoodLatest] = useState<MoodCheckin | null>(null)
  const [moodHistoryOpen, setMoodHistoryOpen] = useState(false)
  const [notesExpanded, setNotesExpanded] = useState(false)
  const [showAllTraineeNotes, setShowAllTraineeNotes] = useState(false)
  const [assignOpen, setAssignOpen] = useState(false)
  const [showSubModal, setShowSubModal] = useState(false)
  const [showUnlinkConfirm, setShowUnlinkConfirm] = useState(false)
  const [unlinking, setUnlinking] = useState(false)
  const [unlinkError, setUnlinkError] = useState("")
  // The routine open in the shared `WorkoutDetailSheet` — the same sheet Inicio
  // and Mis Rutinas mount. Review-then-log, the in-place prescription editor and
  // the exercise notes all live there; this page only decides *which* routine is
  // open and owns the delete confirmation.
  const [routineWorkout, setRoutineWorkout] = useState<DisplayWorkout | null>(null)
  const [deleteWorkoutTarget, setDeleteWorkoutTarget] = useState<ApiWorkout | null>(null)
  const [deletingWorkout, setDeletingWorkout] = useState(false)
  const [deleteWorkoutError, setDeleteWorkoutError] = useState("")
  const [viewMode, setViewMode] = useState<"list" | "calendar">("calendar")
  const [calendarDate, setCalendarDate] = useState(() => {
    const d = new Date()
    d.setHours(0, 0, 0, 0)
    return d
  })

  // Reloaded when the subscription modal saves an extension: the page's status
  // and end date update right away instead of waiting for a remount.
  const loadProfile = useCallback(() => {
    return apiFetch<ApiProfile>(`/users/${trainee.id}/profile`)
      .then((data) => setProfile(data))
      .catch(() => setProfile(null))
  }, [trainee.id])

  useEffect(() => {
    // Fetch full profile
    void loadProfile()

    // Fetch workouts
    setWorkoutsLoading(true)
    apiFetch<{ workoutPlans: ApiWorkout[] }>(`/trainees/${trainee.id}/workout-plans`)
      .then((data) => setWorkouts(data.workoutPlans ?? []))
      .catch(() => setWorkouts([]))
      .finally(() => setWorkoutsLoading(false))

    // Fetch notes
    apiFetch<ApiNote[]>(`/users/${trainee.id}/notes`)
      .then((data) => setNotes(Array.isArray(data) ? data : []))
      .catch(() => setNotes([]))

    // Mood switch + newest answer for the pill. A server without migration 025
    // answers 404 here, which just leaves the switch off.
    apiFetch<{ enabled?: boolean; checkins?: MoodCheckin[] }>(`/users/${trainee.id}/mood-checkins?limit=1`)
      .then((data) => {
        setMoodEnabled(data?.enabled === true)
        setMoodLatest(Array.isArray(data?.checkins) && data.checkins[0] ? data.checkins[0] : null)
      })
      .catch(() => { setMoodEnabled(false); setMoodLatest(null) })
  }, [trainee.id, loadProfile])

  // Coming back to the tab is when a payment renewed elsewhere should show up.
  useRefetchOnFocus(loadProfile)

  // Unlink this trainee from the signed-in coach (removes the coach_trainee row)
  const handleUnlink = async () => {
    if (!user?.id || unlinking) return
    setUnlinking(true)
    setUnlinkError("")
    try {
      await apiFetch(`/users/${user.id}/connection/${trainee.id}`, { method: "DELETE" })
      setShowUnlinkConfirm(false)
      onTraineeUnlinked?.()
    } catch (e) {
      setUnlinkError(e instanceof Error ? e.message : t.traineeDetail.unlinkError)
    } finally {
      setUnlinking(false)
    }
  }

  const reloadWorkouts = async () => {
    try {
      const data = await apiFetch<{ workoutPlans: ApiWorkout[] }>(`/trainees/${trainee.id}/workout-plans`)
      setWorkouts(data.workoutPlans ?? [])
    } catch {
      // Keep whatever the list already shows.
    }
  }

  // Opening a routine only picks it: the shared sheet fetches the plan, its logs
  // and its previous-session history from `GET /workout-plans/:id`, so there is
  // nothing to prefetch (and nothing that can go stale behind it) here.
  const openDetail = (workout: ApiWorkout) => {
    setRoutineWorkout(toRoutineWorkout(workout, trainee))
  }

  // The sheet's red *Eliminar* chip only knows the plan id; the confirmation
  // below prints the routine name, so resolve it against the list on screen.
  const requestDeleteWorkout = (workoutId: number) => {
    const target = workouts.find(workout => workout.id === workoutId)
    if (!target) return
    setDeleteWorkoutError("")
    setDeleteWorkoutTarget(target)
  }

  const handleDeleteWorkout = async () => {
    if (!deleteWorkoutTarget || deletingWorkout) return
    setDeletingWorkout(true)
    setDeleteWorkoutError("")
    try {
      await apiFetch(`/workout-plans/${deleteWorkoutTarget.id}`, { method: "DELETE" })
      const deletedId = deleteWorkoutTarget.id
      setWorkouts(prev => prev.filter(w => w.id !== deletedId))
      if (routineWorkout?.id === deletedId) setRoutineWorkout(null)
      setDeleteWorkoutTarget(null)
    } catch (e) {
      setDeleteWorkoutError(e instanceof Error ? e.message : t.traineeDetail.deleteWorkoutError)
    } finally {
      setDeletingWorkout(false)
    }
  }

  // Merge: use profile data if available, fall back to list data
  const display = {
    name: profile?.name ?? trainee.name,
    email: profile?.email ?? trainee.email,
    phone: profile?.phone ?? trainee.phone,
    gym: profile?.gym ?? trainee.gym,
    age: profile?.age ?? trainee.age,
    sex: profile?.sex,
    height: profile?.height,
    weight: profile?.weight,
    notes: profile?.notes,
    subscriptionTier: profile?.subscription_tier ?? profile?.subscriptionTier ?? trainee.subscriptionTier,
    subscriptionStatus: profile?.coach_subscription_status ?? profile?.subscription_status ?? profile?.subscriptionStatus ?? trainee.coach_subscription_status ?? trainee.subscriptionStatus ?? trainee.status,
    subscriptionExpiry: profile?.coach_subscription_end_date ?? profile?.subscription_end_date ?? profile?.subscriptionExpiry ?? trainee.coach_subscription_end_date ?? trainee.subscriptionExpiry,
  }

  // Effective payment state: a link whose end date already passed reads
  // "expired" without waiting for anyone to rewrite the row, and the minute
  // tick picks that up on its own.
  const subscriptionRawStatus = String(display.subscriptionStatus ?? "").toLowerCase()
  const subscriptionLink = resolveEffectiveCoachLink(
    { status: subscriptionRawStatus, endDate: display.subscriptionExpiry },
    now
  )
  const subscriptionStatus = subscriptionRawStatus === "blocked" ? display.subscriptionStatus : subscriptionLink.status

  const tier = display.subscriptionTier?.toUpperCase() ?? ""
  const tierColor = tierColors[tier] ?? tierColors[display.subscriptionTier ?? ""] ?? "#888888"

  const calendarDays = (() => {
    const monday = new Date(calendarDate)
    const dow = monday.getDay()
    monday.setDate(monday.getDate() + (dow === 0 ? -6 : 1 - dow)) // Set to Monday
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

  // Merge notes from workouts
  const traineeNotes = (() => {
    const extracted: {
      workout: ApiWorkout;
      exercise: ApiExercise;
      workoutId: number;
      workoutName: string;
      workoutDate: string;
      exerciseId: number;
      exerciseName: string;
      noteArray: any[];
    }[] = []

    workouts.forEach(w => {
      if (!w.exercises) return
      w.exercises.forEach(ex => {
        if (ex.notes) {
          try {
            const parsed = JSON.parse(ex.notes)
            if (Array.isArray(parsed) && parsed.length > 0) {
              extracted.push({
                workout: w,
                exercise: ex,
                workoutId: w.id,
                workoutName: w.name,
                workoutDate: w.scheduledDate,
                exerciseId: ex.id,
                exerciseName: ex.name,
                noteArray: parsed
              })
            }
          } catch (e) {
            // fallback plain text
            extracted.push({
              workout: w,
              exercise: ex,
              workoutId: w.id,
              workoutName: w.name,
              workoutDate: w.scheduledDate,
              exerciseId: ex.id,
              exerciseName: ex.name,
              noteArray: [{ userName: "Coach", text: ex.notes, createdAt: new Date().toISOString() }]
            })
          }
        }
      })
    })
    
    // Sort by workout date descending
    extracted.sort((a, b) => new Date(b.workoutDate || 0).getTime() - new Date(a.workoutDate || 0).getTime())
    return extracted
  })();

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-4">
          <button
            onClick={onBack}
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/[0.08] bg-[#161b22] text-[#888888] transition-colors hover:text-white"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <h1 className="text-2xl font-bold text-white">{display.name}</h1>
        </div>

        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-gradient-to-br from-[#00ffff]/30 to-[#00ff88]/30 text-lg font-bold text-[#00ffff]">
          {display.name.split(" ").map((n) => n[0]).join("")}
        </div>
      </div>

      {/* Main content grid */}
      <div className="grid gap-6 lg:grid-cols-3">
        {/* Left column */}
        <div className="space-y-6 lg:col-span-2">
          {/* Action buttons — compact one-line pills so the routines below stay
              above the fold. The mood pill opens the history + the per-trainee
              switch; it reads dimmed/dashed while the coach has it turned off. */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
            <ActionButton icon={<BarChart3 className="h-4 w-4" />} label={t.traineeDetail.progression} color="#00ffff" onClick={() => onOpenProgression?.({ id: trainee.id, name: trainee.name })} />
            <ActionButton icon={<Apple className="h-4 w-4" />} label={t.traineeDetail.nutrition} color="#00ff88" onClick={() => onOpenNutrition?.({ id: trainee.id, name: trainee.name })} />
            <ActionButton icon={<MessageCircle className="h-4 w-4" />} label={t.traineeDetail.message} color="#a78bfa" onClick={() => onOpenMessages?.(trainee.id)} />
            <ActionButton icon={<CreditCard className="h-4 w-4" />} label={t.traineeDetail.subscription} color="#ffd700" onClick={() => setShowSubModal(true)} />
            <ActionButton
              icon={
                moodLatest && moodFace(moodLatest.score)
                  ? <span className="text-base leading-none" aria-hidden="true">{moodFace(moodLatest.score)}</span>
                  : <Smile className="h-4 w-4" />
              }
              label={t.mood.pillLabel}
              color="#a78bfa"
              dimmed={!moodEnabled}
              title={moodEnabled ? t.mood.cardHintOn : t.mood.cardHintOff}
              onClick={() => setMoodHistoryOpen(true)}
            />
          </div>

          {/* Assigned Workouts */}
          <div className="rounded-2xl border border-white/[0.08] bg-[#161b22] p-6">
            <div className="mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <h2 className="text-lg font-bold text-white">{t.traineeDetail.assignedWorkouts}</h2>
                <div className="flex items-center rounded-lg border border-white/[0.08] bg-[#0a0a0f] p-1">
                  <button onClick={() => setViewMode("list")} className={cn("rounded-md p-1.5 transition-colors", viewMode === "list" ? "bg-[#1c222b] text-white" : "text-[#555555] hover:text-white")} title="List View">
                    <LayoutList className="h-4 w-4" />
                  </button>
                  <button onClick={() => setViewMode("calendar")} className={cn("rounded-md p-1.5 transition-colors", viewMode === "calendar" ? "bg-[#1c222b] text-white" : "text-[#555555] hover:text-white")} title="Calendar View">
                    <CalendarDays className="h-4 w-4" />
                  </button>
                </div>
              </div>
              <button
                onClick={() => setAssignOpen(true)}
                className="flex items-center gap-2 rounded-xl bg-[#00ffff] px-3 py-2 text-sm font-semibold text-black transition-all hover:bg-[#00ffff]/90"
              >
                <Plus className="h-4 w-4" />
                {t.traineeDetail.assignWorkout}
              </button>
            </div>

            {workoutsLoading ? (
              <div className="flex items-center justify-center py-8">
                <Loader2 className="h-5 w-5 animate-spin text-[#555555]" />
              </div>
            ) : workouts.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-10">
                <Dumbbell className="mb-3 h-8 w-8 text-[#333]" />
                <p className="text-sm text-[#555555]">{t.traineeDetail.noWorkouts}</p>
              </div>
            ) : viewMode === "calendar" ? (
              <div className="space-y-6">
                {/* Calendar Header / Navigation */}
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <button onClick={() => navigateWeek(-1)} className="rounded-lg border border-white/[0.08] bg-[#0a0a0f] p-2 text-[#888888] hover:text-white hover:bg-white/[0.02]"><ChevronLeft className="h-4 w-4" /></button>
                    <button onClick={() => navigateWeek(1)} className="rounded-lg border border-white/[0.08] bg-[#0a0a0f] p-2 text-[#888888] hover:text-white hover:bg-white/[0.02]"><ChevronRight className="h-4 w-4" /></button>
                    <button onClick={() => setCalendarDate(new Date())} className="ml-2 rounded-lg text-xs font-semibold text-[#888888] hover:text-white px-2 py-1">Today</button>
                  </div>
                  <span className="text-sm font-bold text-white uppercase tracking-wider">
                    {calendarDays[0].toLocaleDateString("en-US", { month: "short", day: "numeric" })} - {calendarDays[6].toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
                  </span>
                </div>

                {/* 7-Day Grid */}
                <div className="grid grid-cols-7 gap-2">
                  {calendarDays.map((d, i) => {
                    const isSelected = d.toDateString() === calendarDate.toDateString()
                    const isDayToday = isToday(d)
                    
                    // Find workouts for this specific day
                    const dayWorkouts = workouts.filter(w => {
                      const dateStr = w.scheduledDate ? w.scheduledDate.split("T")[0] : ""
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
                            {d.toLocaleDateString("en-US", { weekday: "short" })}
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
                    const selectedWorkouts = workouts.filter(w => {
                      const dateStr = w.scheduledDate ? w.scheduledDate.split("T")[0] : ""
                      if (!dateStr) return false
                      const wd = new Date(dateStr + "T12:00:00")
                      return wd.getDate() === calendarDate.getDate() && wd.getMonth() === calendarDate.getMonth() && wd.getFullYear() === calendarDate.getFullYear()
                    })

                    if (selectedWorkouts.length === 0) {
                      return (
                        <div className="flex flex-col items-center justify-center py-6 text-center">
                          <span className="text-sm font-medium text-white">{calendarDate.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" })}</span>
                          <p className="mt-1 text-xs text-[#555555]">Rest Day</p>
                        </div>
                      )
                    }

                    return (
                      <div className="space-y-2">
                        <p className="mb-3 text-xs font-bold uppercase tracking-wider text-[#555555]">
                          {isToday(calendarDate) ? "Today" : calendarDate.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" })}
                        </p>
                        {selectedWorkouts.map((workout) => {
                          const sc = getStatusColor(workout.status)
                          const isCoachAssigned = !!(workout.coach_id || workout.coachId)
                          const isCompleted = workout.status?.toLowerCase() === "completed"
                          return (
                            <button key={workout.id} onClick={() => openDetail(workout)}
                              className="flex w-full items-center justify-between rounded-xl border border-white/[0.08] bg-[#0a0a0f] p-4 text-left transition-all hover:border-white/[0.25] hover:bg-[#1c222b]"
                              style={isCoachAssigned && !isCompleted ? { borderLeftWidth: "4px", borderLeftColor: "#ffd700" } : undefined}>
                              <div className="flex items-center gap-4">
                                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#161b22]">
                                  <Dumbbell className="h-5 w-5 text-[#888888]" />
                                </div>
                                <div>
                                  <h3 className="font-semibold text-white">{workout.name}</h3>
                                  {workout.exercises && <p className="text-sm text-[#888888]">{workout.exercises.length} exercises</p>}
                                </div>
                              </div>
                              <div className="flex items-center gap-2">
                                <div className="rounded-full px-3 py-1.5 text-xs font-semibold uppercase tracking-wide" style={{ backgroundColor: sc.bg, color: sc.text }}>
                                  {workout.status}
                                </div>
                                <ChevronRight className="h-4 w-4 text-[#555555]" />
                              </div>
                            </button>
                          )
                        })}
                      </div>
                    )
                  })()}
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                {groupWorkoutsByDate(workouts).map((group) => (
                  <div key={group.label}>
                    <p className="mb-2 text-xs font-bold uppercase tracking-wider text-[#555555]">
                      {group.label === "__today__" ? t.traineeDetail.today : group.label === "__yesterday__" ? t.traineeDetail.yesterday : group.label === "__tomorrow__" ? t.traineeDetail.tomorrow : group.label}
                    </p>
                    <div className="space-y-2">
                      {group.items.map((workout) => {
                        const sc = getStatusColor(workout.status)
                        const isCoachAssigned = !!(workout.coach_id || workout.coachId)
                        const isCompleted = workout.status?.toLowerCase() === "completed"
                        return (
                          <button
                            key={workout.id}
                            onClick={() => openDetail(workout)}
                            className="flex w-full items-center justify-between rounded-xl border border-white/[0.08] bg-[#0a0a0f] p-4 text-left transition-all hover:border-white/[0.25] hover:bg-[#1c222b]"
                            style={isCoachAssigned && !isCompleted ? { borderLeftWidth: "4px", borderLeftColor: "#ffd700" } : undefined}
                          >
                            <div className="flex items-center gap-4">
                              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#161b22]">
                                <Dumbbell className="h-5 w-5 text-[#888888]" />
                              </div>
                              <div>
                                <h3 className="font-semibold text-white">{workout.name}</h3>
                                {workout.exercises && (
                                  <p className="text-sm text-[#888888]">{workout.exercises.length} exercises</p>
                                )}
                              </div>
                            </div>
                            <div className="flex items-center gap-2">
                              <div
                                className="rounded-full px-3 py-1.5 text-xs font-semibold uppercase tracking-wide"
                                style={{ backgroundColor: sc.bg, color: sc.text }}
                              >
                                {workout.status}
                              </div>
                              <ChevronRight className="h-4 w-4 text-[#555555]" />
                            </div>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Exercise Notes - Collapsible */}
          {notes.length > 0 && (
            <div className="rounded-2xl border border-white/[0.08] bg-[#161b22] overflow-hidden">
              <button
                onClick={() => setNotesExpanded(!notesExpanded)}
                className="flex w-full items-center justify-between p-6 text-left transition-colors hover:bg-[#1c222b]"
              >
                <h2 className="text-lg font-bold text-white">Exercise Notes ({notes.length})</h2>
                {notesExpanded ? <ChevronUp className="h-5 w-5 text-[#888888]" /> : <ChevronDown className="h-5 w-5 text-[#888888]" />}
              </button>

              {notesExpanded && (
                <div className="border-t border-white/[0.08] p-6 pt-0">
                  <div className="mt-4 space-y-3">
                    {notes.map((note) => (
                      <div key={note.id} className="rounded-xl border border-white/[0.08] bg-[#0a0a0f] p-4">
                        <div className="flex items-start justify-between gap-3">
                          <h3 className="min-w-0 break-words font-medium text-white">
                            {note.exercise_name ?? note.exerciseName ?? "Exercise"}
                          </h3>
                          <span className="shrink-0 text-xs text-[#555555]">
                            {new Date(note.created_at ?? note.createdAt ?? "").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
                          </span>
                        </div>
                        <p className="mt-2 text-sm text-[#888888]">{note.note}</p>
                        {(note.workout_name ?? note.workoutName) && (
                          <p className="mt-2 text-xs text-[#555555]">{note.workout_name ?? note.workoutName}</p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right column - Trainee Info */}
        <div className="lg:col-span-1">
          <div className="rounded-2xl border border-white/[0.08] bg-[#161b22] p-6">
            <h2 className="mb-4 text-lg font-bold text-white">{t.traineeDetail.traineeInfo}</h2>
            <div className="space-y-4">
              {display.gym && <InfoRow icon={<Building className="h-4 w-4" />} label={t.traineeDetail.gym} value={display.gym} />}
              <InfoRow icon={<Mail className="h-4 w-4" />} label={t.traineeDetail.email} value={display.email} />
              {display.phone && <InfoRow icon={<Phone className="h-4 w-4" />} label={t.traineeDetail.phone} value={display.phone} />}
              {display.age && <InfoRow icon={<User className="h-4 w-4" />} label={t.traineeDetail.age} value={`${display.age} ${t.traineeDetail.years}`} />}
              {display.sex && <InfoRow icon={<User className="h-4 w-4" />} label={t.traineeDetail.sex} value={display.sex.charAt(0).toUpperCase() + display.sex.slice(1)} />}
              {display.height != null && <InfoRow icon={<User className="h-4 w-4" />} label={t.traineeDetail.height} value={`${display.height} cm`} />}
              {display.weight != null && <InfoRow icon={<User className="h-4 w-4" />} label={t.traineeDetail.weight} value={`${display.weight} kg`} />}

              {display.notes && (
                <div className="border-t border-white/[0.06] pt-4">
                  <p className="mb-1.5 text-sm text-[#888888]">{t.traineeDetail.pathologies}</p>
                  <p className="text-sm leading-relaxed text-white">{display.notes}</p>
                </div>
              )}

              {display.subscriptionTier && (
                <div className="flex items-center justify-between">
                  <span className="text-sm text-[#888888]">{t.traineeDetail.tier}</span>
                  <span
                    className="rounded px-2 py-1 text-xs font-bold uppercase tracking-wider"
                    style={{ backgroundColor: `${tierColor}20`, color: tierColor }}
                  >
                    {display.subscriptionTier}
                  </span>
                </div>
              )}

              {subscriptionStatus && (
                <div className="flex items-center justify-between">
                  <span className="text-sm text-[#888888]">{t.traineeDetail.status}</span>
                  <span
                    className="rounded-full px-2.5 py-1 text-xs font-semibold uppercase"
                    style={{
                      backgroundColor: getSubscriptionStatusColor(subscriptionStatus).bg,
                      color: getSubscriptionStatusColor(subscriptionStatus).text,
                    }}
                  >
                    {subscriptionStatus}
                  </span>
                </div>
              )}

              {display.subscriptionExpiry && (
                <div className="flex items-center justify-between border-t border-white/[0.08] pt-4">
                  <span className="text-sm text-[#888888]">{t.traineeDetail.expires}</span>
                  <span className={cn("text-sm font-medium", subscriptionLink.expired ? "text-[#ff4444]" : "text-white")}>
                    {formatSubscriptionDate(display.subscriptionExpiry, language) || display.subscriptionExpiry}
                  </span>
                </div>
              )}

              <div className="border-t border-white/[0.08] pt-4">
                <button
                  type="button"
                  onClick={() => { setUnlinkError(""); setShowUnlinkConfirm(true) }}
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#ff4444]/40 bg-[#ff4444]/10 px-4 py-2.5 text-sm font-medium text-[#ff4444] transition-colors hover:bg-[#ff4444]/20"
                >
                  <UserMinus className="h-4 w-4" />
                  {t.traineeDetail.unlinkTrainee}
                </button>
              </div>
            </div>
          </div>

          {/* Grouped Exercise Notes */}
          {traineeNotes.length > 0 && (
            <div className="rounded-2xl border border-white/[0.08] bg-[#161b22] p-6 mt-6">
              <h2 className="mb-4 text-lg font-bold text-white">Exercise Notes</h2>
              <div className="space-y-4">
                {(showAllTraineeNotes ? traineeNotes : traineeNotes.slice(0, 3)).map((group, groupIdx) => {
                  const targetWeight = group.exercise.target_weight ?? group.exercise.targetWeight;
                  return (
                  <div key={groupIdx} className="rounded-xl border border-white/[0.06] bg-[#0a0a0f] overflow-hidden">
                    <button 
                      onClick={() => openDetail(group.workout)}
                      className="w-full text-left bg-[#1c222b] px-4 py-3 border-b border-white/[0.06] transition-colors hover:bg-[#252d3a] flex flex-col"
                    >
                      <div className="flex w-full items-center justify-between">
                        <h3 className="font-bold text-white text-sm">{group.exerciseName}</h3>
                        <ChevronRight className="h-4 w-4 text-[#555555]" />
                      </div>
                      <p className="text-xs text-[#888888] mb-1.5">{group.workoutName} • {group.workoutDate ? new Date(group.workoutDate.split("T")[0] + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : ""}</p>
                      
                      <p className="text-[10px] font-semibold text-[#00ffff]">
                        {group.exercise.sets} {t.traineeDetail?.sets || "sets"} × {group.exercise.reps} {t.traineeDetail?.reps || "reps"}
                        {targetWeight != null && targetWeight > 0 && ` @ ${formatLoad(targetWeight, group.exercise.weight_unit ?? group.exercise.weightUnit, t.workouts.loadPlates)}`}
                        {group.exercise.track_rpe || group.exercise.trackRpe ? " @ RPE" : ""}
                        {group.exercise.track_rir || group.exercise.trackRir ? " @ RIR" : ""}
                      </p>
                    </button>
                    <div className="p-3 flex flex-col gap-2 max-h-[250px] overflow-y-auto custom-scrollbar">
                      {group.noteArray.map((n, idx) => (
                        <div key={idx} className="flex flex-col rounded bg-white/[0.03] p-2">
                          <span className="text-[10px] font-bold" style={{ color: n.userName !== "Coach" ? "#a78bfa" : "#ffd700" }}>{n.userName}</span>
                          <span className="mt-1 text-xs text-[#aaa]">{n.text}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )})}
                {traineeNotes.length > 3 && (
                  <button 
                    onClick={() => setShowAllTraineeNotes(!showAllTraineeNotes)}
                    className="w-full mt-2 text-xs font-bold text-[#888888] hover:text-white py-2.5 text-center border border-white/[0.08] rounded-xl transition-colors bg-[#0a0a0f] hover:bg-[#1c222b]"
                  >
                    {showAllTraineeNotes ? "Show Less" : `View All ${traineeNotes.length} Notes`}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {showSubModal && (
        <ManageSubscriptionModal
          trainee={{
            id: trainee.id,
            name: trainee.name,
            coachSubscriptionEndDate: display.subscriptionExpiry,
            coachSubscriptionStatus: subscriptionStatus,
          }}
          onClose={() => setShowSubModal(false)}
          // Re-read the profile as soon as the extension is saved so this page
          // (and the roster/KPIs behind it) stop showing the old end date.
          onUpdated={() => { void loadProfile() }}
        />
      )}

      {/* Unlink trainee confirmation */}
      {showUnlinkConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md rounded-2xl border border-[#ff4444]/30 bg-[#161b22]">
            <div className="flex items-center gap-3 border-b border-white/[0.08] px-5 py-4">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#ff4444]/10">
                <UserMinus className="h-5 w-5 text-[#ff4444]" />
              </div>
              <h3 className="text-lg font-bold text-white">
                {t.traineeDetail.unlinkConfirmTitle.replace("{name}", trainee.name)}
              </h3>
            </div>
            <div className="space-y-4 p-5">
              <p className="text-sm leading-relaxed text-[#888888]">{t.traineeDetail.unlinkConfirmBody}</p>
              {unlinkError && <p role="alert" className="text-sm text-[#ff7777]">{unlinkError}</p>}
              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => { setShowUnlinkConfirm(false); setUnlinkError("") }}
                  disabled={unlinking}
                  className="flex-1 rounded-xl border border-white/[0.15] py-2.5 font-medium text-white transition-colors hover:bg-[#1c2128] disabled:opacity-40"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="button"
                  onClick={handleUnlink}
                  disabled={unlinking}
                  className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#ff4444] py-2.5 font-medium text-white transition-colors hover:bg-[#e03030] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {unlinking && <Loader2 className="h-4 w-4 animate-spin" />}
                  {t.traineeDetail.unlinkConfirmAction}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Per-trainee mood history + the enable/disable switch, opened from the
          mood pill above the workouts. Fetches on every open, so it is fresh
          after a new answer. */}
      <MoodHistoryDialog
        open={moodHistoryOpen}
        onOpenChange={setMoodHistoryOpen}
        traineeId={trainee.id}
        traineeName={display.name}
        canToggle
        enabled={moodEnabled}
        onEnabledChange={setMoodEnabled}
      />

      <AssignWorkoutModal
        open={assignOpen}
        onOpenChange={setAssignOpen}
        preselectedTraineeId={trainee.id}
        onAssigned={() => {
          setAssignOpen(false)
          apiFetch<{ workoutPlans: ApiWorkout[] }>(`/trainees/${trainee.id}/workout-plans`)
            .then((data) => setWorkouts(data.workoutPlans ?? []))
            .catch(() => {})
        }}
      />

      {/* Delete assigned workout confirmation.
          This has to be a portalled Radix dialog, not a hand-rolled
          `fixed inset-0` panel. The button lives inside the routine Sheet,
          which is itself a modal layer: Radix sets `pointer-events: none` on
          <body> and only re-enables the sheet's own node, so a plain overlay
          rendered next to it (outside the sheet layer) is visible but receives
          no clicks — it reads as a transparent dialog where "Eliminar" does
          nothing. The portal gives the confirmation its own dismissable layer
          and `overlayZIndex` keeps it above the sheet, with Escape/overlay
          closing only this dialog. */}
      <Dialog
        open={deleteWorkoutTarget !== null}
        onOpenChange={(open) => {
          // Escape / overlay click is ignored while the DELETE is in flight so
          // the panel cannot vanish mid-request (the buttons are disabled too).
          if (!open && !deletingWorkout) {
            setDeleteWorkoutTarget(null)
            setDeleteWorkoutError("")
          }
        }}
      >
        <DialogContent
          showCloseButton={false}
          overlayZIndex={400}
          className="w-full max-w-md gap-0 rounded-2xl border border-[#ff4444]/30 bg-[#161b22] p-0 sm:max-w-md"
        >
          <div className="flex items-center gap-3 border-b border-white/[0.08] px-5 py-4">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#ff4444]/10">
              <Trash2 className="h-5 w-5 text-[#ff4444]" />
            </div>
            <DialogTitle className="text-lg font-bold text-white">{t.traineeDetail.deleteWorkoutTitle}</DialogTitle>
          </div>
          <div className="space-y-4 p-5">
            <DialogDescription className="text-sm leading-relaxed text-[#888888]">
              <span className="font-semibold text-white">{deleteWorkoutTarget?.name}</span>
              {" — "}
              {t.traineeDetail.deleteWorkoutBody}
            </DialogDescription>
            {deleteWorkoutError && <p role="alert" className="text-sm text-[#ff7777]">{deleteWorkoutError}</p>}
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => { setDeleteWorkoutTarget(null); setDeleteWorkoutError("") }}
                disabled={deletingWorkout}
                className="flex-1 rounded-xl border border-white/[0.15] py-2.5 font-medium text-white transition-colors hover:bg-[#1c2128] disabled:opacity-40"
              >
                {t.common.cancel}
              </button>
              <button
                type="button"
                onClick={handleDeleteWorkout}
                disabled={deletingWorkout}
                className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#ff4444] py-2.5 font-medium text-white transition-colors hover:bg-[#e03030] disabled:cursor-not-allowed disabled:opacity-40"
              >
                {deletingWorkout && <Loader2 className="h-4 w-4 animate-spin" />}
                {t.traineeDetail.deleteWorkoutConfirm}
              </button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* One routine sheet for the whole product: the same `WorkoutDetailSheet`
          Inicio, Mis Rutinas and a notification open. It fetches the plan, its
          logs and the previous-session history itself, shows the routine
          read-only first and turns into the session writer (sets, RPE/RIR,
          *Completar*) with *Registrar series*; *Editar rutina* hands the
          prescription to the in-place editor. This page keeps only the delete
          flow: the chip is painted by the sheet, the confirmation below is ours. */}
      <WorkoutDetailSheet
        workout={routineWorkout}
        open={routineWorkout !== null}
        onOpenChange={(open) => {
          if (open) return
          setRoutineWorkout(null)
          // The session may have been logged, edited or completed while it was
          // open, so the list behind it (status pills, exercise counts) is
          // refetched instead of trusting what it had when the sheet opened.
          void reloadWorkouts()
        }}
        onWorkoutUpdated={() => { void reloadWorkouts() }}
        onDelete={requestDeleteWorkout}
      />

    </div>
  )
}

function ActionButton({ icon, label, color, onClick, dimmed = false, title }: {
  icon: React.ReactNode
  label: string
  color: string
  onClick: () => void
  /** Dashed border + faded ink for a feature the coach has not turned on. */
  dimmed?: boolean
  /** Tooltip describing the state (e.g. the mood switch hint). */
  title?: string
}) {
  return (
    <button
      onClick={onClick}
      title={title}
      className={cn(
        "flex min-w-0 items-center gap-2.5 rounded-xl border bg-[#161b22] px-3 py-2.5 text-left transition-all hover:border-white/[0.15] hover:bg-[#1c222b]",
        dimmed ? "border-dashed border-white/[0.12] opacity-70" : "border-white/[0.08]"
      )}
      style={{ boxShadow: dimmed ? undefined : `0 0 14px ${color}12` }}
    >
      <div
        className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-lg", dimmed && "opacity-70")}
        style={{ backgroundColor: `${color}20`, color }}
      >
        {icon}
      </div>
      <span className="truncate text-xs font-medium text-white">{label}</span>
    </button>
  )
}

function InfoRow({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="flex items-center justify-between">
      <div className="flex items-center gap-2 text-sm text-[#888888]">
        {icon}
        <span>{label}</span>
      </div>
      <span className="text-sm text-white">{value}</span>
    </div>
  )
}
