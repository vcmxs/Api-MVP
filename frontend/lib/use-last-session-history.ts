"use client"

import { useEffect, useState } from "react"
import { apiFetch, getUserInfo } from "@/lib/api"
import { formatDecimal } from "@/lib/format"
import { getLocalISOString } from "@/lib/utils"

type ProgressionRow = {
  date?: string
  completed_at?: string
  setNumber?: number
  set_number?: number
  weight?: number
  weight_used?: number
  weightUsed?: number
  reps?: number
  reps_completed?: number
  repsCompleted?: number
  weightUnit?: string
  weight_unit?: string
}

/**
 * Sets logged in the trainee's previous session of one exercise, keyed by set
 * number and already formatted as the compact `20×10` used by the set tables.
 *
 * "Previous" means the newest session **strictly before** `workoutDate`, which
 * is the date of the routine being looked at or edited. `workoutDate` is
 * normalised to `YYYY-MM-DD` before the comparison: comparing a bare day
 * against a full ISO timestamp would make the same day sort after it and leak
 * the current session's own logs into the "anterior" column.
 *
 * The session belongs to `subjectId` (the trainee a coach-assigned routine is
 * for), falling back to the signed-in user so a trainee/coach looking at their
 * own routine still gets their history.
 */
export function useLastSessionHistory(exerciseName: string, workoutDate?: string, subjectId?: number) {
  const user = getUserInfo()
  const historyUserId = subjectId ?? user?.id
  const [history, setHistory] = useState<Record<number, string>>({})

  useEffect(() => {
    if (!exerciseName || !historyUserId) return
    let cancelled = false
    setHistory({})
    apiFetch<{ progression?: ProgressionRow[] }>(
      `/workout-plans/users/${historyUserId}/progression?exercise=${encodeURIComponent(exerciseName)}`
    ).then(d => {
      if (cancelled) return
      const rawLogs = d.progression ?? []
      if (!rawLogs.length) return
      const logsByDate: Record<string, ProgressionRow[]> = {}
      for (const l of rawLogs) {
        const date = (l.date || l.completed_at || "").split("T")[0] || "unknown"
        ;(logsByDate[date] ??= []).push(l)
      }
      const sorted = Object.keys(logsByDate).sort((a, b) => b.localeCompare(a))
      const cutoff = (workoutDate ?? getLocalISOString()).split("T")[0]
      const targetDate = sorted.find(d => d < cutoff)
      if (!targetDate) return
      const map: Record<number, string> = {}
      for (const l of logsByDate[targetDate]) {
        const setNum = l.setNumber ?? l.set_number
        const w = l.weight ?? l.weightUsed ?? l.weight_used
        const r = l.reps ?? l.repsCompleted ?? l.reps_completed
        // Compact `20×10`: the header above already says whether this row is
        // measured in kg or in plates, and 42px of table cannot fit "20kg×10".
        if (setNum != null && w != null && r != null) map[setNum] = `${formatDecimal(w)}×${r}`
      }
      setHistory(map)
    }).catch(() => {})
    return () => { cancelled = true }
  }, [exerciseName, historyUserId, workoutDate]) // eslint-disable-line react-hooks/exhaustive-deps

  return history
}
