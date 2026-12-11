"use client"

import { useSyncExternalStore } from "react"

const QUERY = "(prefers-reduced-motion: reduce)"

/**
 * Whether the visitor asked the OS to reduce animation.
 *
 * The exercise thumbnails are the only place that needs it: the workout card
 * layers the animated GIF over the still, so a visitor with vestibular
 * sensitivity would otherwise get a muted-until-now grid of looping images.
 *
 * `useSyncExternalStore` instead of `useState` + `useEffect` so the first render
 * already knows the preference (no flash of animation on a first paint) and the
 * value follows a live change of the OS setting. The server snapshot is `false`:
 * the markup on the server always has the still only, and the overlay is
 * client-only, so hydration stays identical.
 */
export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
}

function subscribe(onChange: () => void) {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => {}
  }

  const mediaQuery = window.matchMedia(QUERY)
  // Safari < 14 only had the deprecated `addListener`.
  if (typeof mediaQuery.addEventListener === "function") {
    mediaQuery.addEventListener("change", onChange)
    return () => mediaQuery.removeEventListener("change", onChange)
  }
  mediaQuery.addListener(onChange)
  return () => mediaQuery.removeListener(onChange)
}

function getSnapshot(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false
  return window.matchMedia(QUERY).matches
}

function getServerSnapshot(): boolean {
  return false
}
