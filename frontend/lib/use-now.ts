"use client"

import { useEffect, useState } from "react"

/** How often a visible screen re-reads the clock (expiry countdowns, "today"). */
const TICK_MS = 60_000

/**
 * A `Date.now()` that keeps up with time.
 *
 * Subscription and expiry states are derived from dates at render time, so a
 * tab left open overnight kept the value it computed on mount. Screens that
 * paint a date-derived state read the clock from here instead: it ticks once a
 * minute while the tab is visible, stops while it is hidden (no wasted renders
 * in the background) and catches up the moment the tab is looked at again —
 * including a mobile page restored from the back/forward cache, where neither
 * mount nor `visibilitychange` fires.
 */
export function useNow(intervalMs: number = TICK_MS): number {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    let timer: number | null = null

    const tick = () => setNow(Date.now())
    const start = () => {
      if (timer === null) timer = window.setInterval(tick, intervalMs)
    }
    const stop = () => {
      if (timer !== null) {
        window.clearInterval(timer)
        timer = null
      }
    }
    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        tick()
        start()
      } else {
        stop()
      }
    }

    if (document.visibilityState === "visible") start()
    document.addEventListener("visibilitychange", handleVisibility)
    window.addEventListener("focus", tick)
    window.addEventListener("pageshow", tick)

    return () => {
      stop()
      document.removeEventListener("visibilitychange", handleVisibility)
      window.removeEventListener("focus", tick)
      window.removeEventListener("pageshow", tick)
    }
  }, [intervalMs])

  return now
}
