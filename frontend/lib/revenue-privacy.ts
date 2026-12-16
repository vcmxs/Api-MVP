/**
 * Revenue reveal gate.
 *
 * Money is hidden by default on the Overview card: the amount is neither
 * rendered nor requested from the API until the coach taps the eye. The flag
 * lives in a module store (the Revenue screen keeps its own figures, the Summary
 * screen shows no money at all) and is deliberately *not* persisted — every
 * reload starts hidden again, so a screen left open or shared with a client
 * never shows someone's income by accident. There is no auto-hide timer either:
 * hiding again is the coach's call.
 */

import { useSyncExternalStore } from "react"

let revealed = false
const listeners = new Set<() => void>()

/** Current state of the gate, readable outside React (guards, callbacks). */
export function isRevenueRevealed(): boolean {
  return revealed
}

/** Shows or hides every money card at once. */
export function setRevenueRevealed(next: boolean): void {
  if (revealed === next) return
  revealed = next
  listeners.forEach((listener) => listener())
}

/** Flips the gate — what the eye button calls. */
export function toggleRevenueRevealed(): void {
  setRevenueRevealed(!revealed)
}

/** Subscription used by `useRevenueRevealed`; exported for other stores/tests. */
export function subscribeRevenueReveal(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * React binding. The server snapshot is always `false`: the gate is a
 * client-only decision and starting hidden is the safe default.
 */
export function useRevenueRevealed(): boolean {
  return useSyncExternalStore(subscribeRevenueReveal, isRevenueRevealed, () => false)
}
