"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { apiFetch, getToken, getUserInfo } from "@/lib/api"
import type { RawNotification } from "@/lib/notifications"

/** The two notification types that get the one-off celebration popup. */
export type ActivationNotificationType = "subscription_activated" | "trainee_subscription_activated"

// Same idea as `NotificationPopups`: no socket client in the web app, so the
// hook polls a little faster than the generic toast poller and refreshes
// immediately on focus / visibility so the celebration shows as soon as the
// user comes back to the tab.
const POLL_INTERVAL_MS = 15000

function timestamp(n: RawNotification): number {
  return new Date(n.createdAt ?? n.created_at ?? 0).getTime()
}

/**
 * Newest unread activation notification of `type`, or null.
 *
 * The notification row is the "only once" flag: the popup stays up while the
 * row is unread and `dismiss()` marks it read, so it survives reloads/devices
 * and never shows again after being closed. `type: null` disables polling
 * (e.g. while the role is still unknown or is admin).
 */
export function useActivationNotification(type: ActivationNotificationType | null) {
  const [notification, setNotification] = useState<RawNotification | null>(null)
  // Ids closed in this tab: hide immediately even if the PATCH fails offline.
  const dismissedRef = useRef<Set<number>>(new Set())
  const inFlightRef = useRef(false)

  const poll = useCallback(async () => {
    if (!type) return
    if (typeof document !== "undefined" && document.hidden) return
    if (!getToken() || !getUserInfo()?.id) return
    if (inFlightRef.current) return
    inFlightRef.current = true

    try {
      const data = await apiFetch<{ notifications: RawNotification[] }>("/notifications")
      const rows = data.notifications ?? []
      const match = rows
        .filter((row) =>
          (row.type ?? "").toLowerCase() === type &&
          !row.is_read &&
          !dismissedRef.current.has(row.id),
        )
        .sort((a, b) => timestamp(b) - timestamp(a))[0] ?? null
      setNotification(match)
    } catch {
      /* non-critical: keep whatever is open, the next tick retries */
    } finally {
      inFlightRef.current = false
    }
  }, [type])

  useEffect(() => {
    if (!type) {
      setNotification(null)
      return
    }
    let active = true
    const run = () => { if (active) void poll() }

    run()
    const timer = window.setInterval(run, POLL_INTERVAL_MS)
    const handleVisibility = () => { if (!document.hidden) run() }

    document.addEventListener("visibilitychange", handleVisibility)
    window.addEventListener("focus", run)

    return () => {
      active = false
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", handleVisibility)
      window.removeEventListener("focus", run)
    }
  }, [type, poll])

  /** Close the popup: hide right away, then mark the row read on the server. */
  const dismiss = useCallback(async () => {
    const current = notification
    if (!current) return
    dismissedRef.current.add(current.id)
    setNotification(null)
    try {
      await apiFetch(`/notifications/${current.id}/read`, { method: "PATCH" })
    } catch {
      /* hidden for this tab either way; a reload retries the celebration */
    }
  }, [notification])

  return useMemo(() => ({ notification, dismiss }), [notification, dismiss])
}
