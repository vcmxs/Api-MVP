"use client"

import { useEffect, useState } from "react"
import { apiFetch, getUserInfo } from "@/lib/api"
import { parseSetDate } from "@/lib/progression-analytics"
import { getLocalISOString } from "@/lib/utils"

type ProgressionRow = {
  /** When the set was ticked — for a back-filled session, not its week. */
  date?: string
  completed_at?: string
  /** Day of the routine the set was prescribed for (`workout_plans.scheduled_date`). */
  scheduledDate?: string | null
  scheduled_date?: string | null
  workoutPlanId?: number | null
  workout_plan_id?: number | null
  setNumber?: number
  set_number?: number
  weight?: number
  weight_used?: number
  weightUsed?: number
  reps?: number
  reps_completed?: number
  repsCompleted?: number
  /** Per-side result of a unilateral set (migration 019). */
  reps_left?: number | null
  reps_right?: number | null
  repsLeft?: number | null
  repsRight?: number | null
  weightUnit?: string
  weight_unit?: string
  /** Effort the trainee reported for that set: INTEGER 0–10, `-1` = RIR failure. */
  rpe?: number | null
  rir?: number | null
}

/** One set of the previous session, already normalised to the front-end names. */
export type PreviousSessionSet = {
  setNumber: number
  weight: number
  reps: number
  /** Per-side counts of a unilateral set; `null` when it was logged bilateral. */
  repsLeft?: number | null
  repsRight?: number | null
  /** "kg" / "lb" / "plates" as the set was logged (may be missing on old rows). */
  weightUnit?: string
  rpe: number | null
  rir: number | null
}

/** The trainee's previous session of one exercise, sets in ascending order. */
export type PreviousSession = {
  /** `YYYY-MM-DD` the sets were logged on; `null` while there is no history. */
  date: string | null
  sets: PreviousSessionSet[]
}

/** Shared empty value: a stable object, so "no history" never re-renders a host. */
const NO_SESSION: PreviousSession = { date: null, sets: [] }

/** A progression number, or `null` for the `NaN`/`undefined` the API can send. */
function toNumber(value: unknown): number | null {
  if (value == null || value === "") return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

/**
 * Any date the API sends → `YYYY-MM-DD` in the viewer's timezone.
 *
 * Goes through `parseSetDate` so a bare `2026-11-30` stays on the 30th instead
 * of being read as UTC midnight and landing on the 29th, and so a full
 * `completed_at` timestamp is reduced to the local day it happened on.
 */
function dayKey(value?: string | null): string {
  if (!value) return ""
  const parsed = parseSetDate(value)
  if (!parsed) return ""
  const month = String(parsed.getMonth() + 1).padStart(2, "0")
  const day = String(parsed.getDate()).padStart(2, "0")
  return `${parsed.getFullYear()}-${month}-${day}`
}

/**
 * Every set the trainee logged in their previous session of one exercise, with
 * the effort (RPE/RIR) each set was reported with.
 *
 * A **session is a routine**, not a moment in time: sets are grouped by the
 * `workout_plans` row they belong to and dated by `wp.scheduled_date`, because
 * `exercise_logs.completed_at` is only the instant the row was written. Filling
 * in last week's routine today gives every one of those rows today's
 * `completed_at`, and dating the session by that made it look like "today" —
 * so it never qualified as the previous session and the column fell back to
 * some older single set. `scheduledDate` is what the API sends for this;
 * `date`/`completed_at` stay as the fallback for logs that predate the field.
 *
 * "Previous" means the newest session **strictly before** `workoutDate`, the
 * day of the routine being looked at or edited. Both sides are reduced to a
 * local `YYYY-MM-DD` through `dayKey`: comparing a bare day against a full ISO
 * timestamp would make the same day sort after it and leak the current
 * session's own logs into the "anterior" column.
 *
 * The session belongs to `subjectId` (the trainee a coach-assigned routine is
 * for), falling back to the signed-in user so a trainee/coach looking at their
 * own routine still gets their history.
 *
 * Sets without a load or without reps are dropped, exactly like the compact chips
 * always did: a half-written log has nothing to compare against. A set
 * number logged twice keeps the newest row, so the chips always have unique
 * keys. Skipped weeks are fine: the newest session that *has* logs wins.
 */
export function usePreviousSessionLogs(exerciseName: string, workoutDate?: string, subjectId?: number): PreviousSession {
  const user = getUserInfo()
  const historyUserId = subjectId ?? user?.id
  const [session, setSession] = useState<PreviousSession>(NO_SESSION)

  useEffect(() => {
    if (!exerciseName || !historyUserId) return
    let cancelled = false
    setSession(NO_SESSION)
    apiFetch<{ progression?: ProgressionRow[] }>(
      `/workout-plans/users/${historyUserId}/progression?exercise=${encodeURIComponent(exerciseName)}`
    ).then(d => {
      if (cancelled) return
      const rawLogs = d.progression ?? []
      if (!rawLogs.length) return

      /**
       * One bucket per routine. `loggedAt` is only a tie-break between two
       * routines scheduled for the same day, and the sets are keyed by set
       * number so a duplicated log row collapses instead of rendering twice.
       */
      type Bucket = { day: string; loggedAt: string; sets: Map<number, PreviousSessionSet> }
      const buckets = new Map<string, Bucket>()
      for (const l of rawLogs) {
        const setNum = toNumber(l.setNumber ?? l.set_number)
        const w = toNumber(l.weight ?? l.weightUsed ?? l.weight_used)
        const r = toNumber(l.reps ?? l.repsCompleted ?? l.reps_completed)
        if (setNum == null || w == null || r == null) continue
        const day = dayKey(l.scheduledDate ?? l.scheduled_date) || dayKey(l.date) || dayKey(l.completed_at)
        if (!day) continue
        const planId = toNumber(l.workoutPlanId ?? l.workout_plan_id)
        const bucket = buckets.get(planId == null ? `day:${day}` : `plan:${planId}`)
          ?? { day, loggedAt: "", sets: new Map() }
        const loggedAt = l.date ?? l.completed_at ?? ""
        if (loggedAt > bucket.loggedAt) bucket.loggedAt = loggedAt
        // `rawLogs` arrives ordered by `completed_at`, so a repeated set number
        // overwrites the older row and the newest reading survives.
        bucket.sets.set(setNum, {
          setNumber: setNum,
          weight: w,
          reps: r,
          repsLeft: toNumber(l.repsLeft ?? l.reps_left),
          repsRight: toNumber(l.repsRight ?? l.reps_right),
          weightUnit: l.weightUnit ?? l.weight_unit,
          // `-1` is the RIR failure sentinel and is forwarded untouched; the
          // display helpers (`lib/intensity`) are what paint it.
          rpe: toNumber(l.rpe),
          rir: toNumber(l.rir),
        })
        buckets.set(planId == null ? `day:${day}` : `plan:${planId}`, bucket)
      }

      // "Anterior" is the last routine *before* the one on screen: newest day
      // first, and on a tie the routine with more logged sets, then the one
      // that was ticked last.
      const cutoff = dayKey(workoutDate) || dayKey(getLocalISOString())
      const previous = [...buckets.values()]
        .filter(bucket => bucket.day < cutoff)
        .sort((a, b) =>
          b.day.localeCompare(a.day) ||
          b.sets.size - a.sets.size ||
          b.loggedAt.localeCompare(a.loggedAt))[0]
      if (!previous) return

      const sets = [...previous.sets.values()].sort((a, b) => a.setNumber - b.setNumber)
      setSession({ date: previous.day, sets })
    }).catch(() => {})
    return () => { cancelled = true }
  }, [exerciseName, historyUserId, workoutDate]) // eslint-disable-line react-hooks/exhaustive-deps

  return session
}
