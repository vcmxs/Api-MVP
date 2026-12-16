"use client"

/**
 * Lazy per-user progression window for the Summary screen.
 *
 * `GET /workout-plans/users/:userId/progression-summary?from=&to=` answers every
 * logged set of one user inside a window (the current period plus the one it
 * is compared against, so both periods travel in a single request). The summary
 * screen expands one client at a time: `enabled` is false for every collapsed
 * row, so the roster costs nothing until a client is opened, and a coach with
 * 200 clients never fires 200 requests on load. The coach's own row is the one
 * exception: the screen keeps its window on from the start so the closed row can
 * print the period totals (`CoachSummaryRow`), and it is cached like any other.
 *
 * Responses are cached per `userId|from|to` for the lifetime of the tab, so
 * collapsing and re-expanding a row — or flipping back to a period already
 * visited — is instant. `retry` drops that entry and asks again.
 */

import { useCallback, useEffect, useRef, useState } from "react"
import { apiFetch } from "@/lib/api"
import type { ProgressionSetRow } from "@/lib/progression-analytics"

export interface UseProgressionSummaryResult {
  /** `null` until the first response for the active key lands. */
  rows: ProgressionSetRow[] | null
  loading: boolean
  error: boolean
  retry: () => void
}

const cache = new Map<string, ProgressionSetRow[]>()

function cacheKey(userId: number, from: string, to: string): string {
  return `${userId}|${from}|${to}`
}

/** Drops every cached window; exported for tests and for a manual refresh. */
export function clearProgressionSummaryCache(): void {
  cache.clear()
}

export function useProgressionSummary(
  userId: number | null | undefined,
  from: string | null,
  to: string | null,
  enabled: boolean,
): UseProgressionSummaryResult {
  const key = enabled && userId != null && from && to ? cacheKey(userId, from, to) : null

  const [rows, setRows] = useState<ProgressionSetRow[] | null>(() =>
    key ? (cache.get(key) ?? null) : null,
  )
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const requestRef = useRef(0)

  useEffect(() => {
    if (!key || userId == null || !from || !to) {
      // Collapsed or not ready: keep nothing in memory for this row and let any
      // in-flight response land in the cache without touching state.
      requestRef.current += 1
      setRows(null)
      setLoading(false)
      setError(false)
      return
    }

    const cached = cache.get(key)
    if (cached) {
      setRows(cached)
      setLoading(false)
      setError(false)
      return
    }

    const requestId = ++requestRef.current
    let cancelled = false

    setRows(null)
    setError(false)
    setLoading(true)

    apiFetch<{ sets: ProgressionSetRow[] }>(
      `/workout-plans/users/${userId}/progression-summary?from=${from}&to=${to}`,
    )
      .then((data) => {
        const sets = Array.isArray(data?.sets) ? data.sets : []
        cache.set(key, sets)
        if (cancelled || requestId !== requestRef.current) return
        setRows(sets)
      })
      .catch(() => {
        if (cancelled || requestId !== requestRef.current) return
        setError(true)
      })
      .finally(() => {
        if (cancelled || requestId !== requestRef.current) return
        setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [key, userId, from, to, attempt])

  const retry = useCallback(() => {
    if (key) cache.delete(key)
    setAttempt((value) => value + 1)
  }, [key])

  return { rows, loading, error, retry }
}
