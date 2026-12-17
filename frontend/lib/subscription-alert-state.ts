/**
 * Coach home plan-banner policy: which notice is due, whether it can be
 * closed, and the per-browser record of the last dismissal.
 *
 * The banner escalates through four stages:
 *
 *   15 days left  → yellow, closable
 *    7 days left  → yellow, closable
 *    1 day left   → red, always shown
 *    expired      → red, always shown
 *
 * Closing a yellow notice silences the banner only until the next threshold:
 * closing the 15-day notice brings the banner back at 7 days, and closing the
 * 7-day notice brings it back on the last day (which can no longer be closed).
 *
 * Dismissals live in `localStorage` and are tied to the account id plus the
 * subscription's `endDate`, so a renewal starts a fresh cycle instead of
 * inheriting the dismissal from the period that just ended.
 */

import type { SubscriptionState } from "./subscription"

/** Notice due for the current plan state; `null` means nothing to show. */
export type PlanAlertStage = "twoWeeks" | "week" | "final" | "expired"

/** Stages whose banner carries the close button (yellow notices only). */
export type DismissiblePlanAlertStage = Extract<PlanAlertStage, "twoWeeks" | "week">

/** Dismissal record: who closed which notice, for which subscription period. */
export interface DismissedPlanAlert {
  userId: string | null
  endDate: string | null
  stage: DismissiblePlanAlertStage
}

/** `localStorage` key of the last dismissal (survives reloads and relogins). */
const STORAGE_KEY = "dupla_plan_alert_dismissed"

/** Severity order: a dismissal only silences its own stage. */
const STAGE_RANK: Record<PlanAlertStage, number> = {
  twoWeeks: 1,
  week: 2,
  final: 3,
  expired: 4,
}

/** Inclusive thresholds in days left (see `SubscriptionState.daysLeft`). */
const TWO_WEEKS_DAYS = 15
const ONE_WEEK_DAYS = 7
const FINAL_DAY = 1

/** Stage the banner should show right now, or `null` outside every window. */
export function planAlertStage(plan: SubscriptionState | null | undefined): PlanAlertStage | null {
  if (!plan) return null
  if (plan.expired) return "expired"
  const daysLeft = plan.daysLeft
  if (daysLeft === null || daysLeft < 0) return null
  if (daysLeft <= FINAL_DAY) return "final"
  if (daysLeft <= ONE_WEEK_DAYS) return "week"
  if (daysLeft <= TWO_WEEKS_DAYS) return "twoWeeks"
  return null
}

/** Only the 15- and 7-day reminders can be closed. */
export function isPlanAlertDismissible(stage: PlanAlertStage): stage is DismissiblePlanAlertStage {
  return stage === "twoWeeks" || stage === "week"
}

function readDismissedPlanAlert(): DismissedPlanAlert | null {
  if (typeof window === "undefined") return null
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<DismissedPlanAlert> | null
    const stage = parsed?.stage
    if (stage !== "twoWeeks" && stage !== "week") return null
    return {
      userId: parsed?.userId != null ? String(parsed.userId) : null,
      endDate: parsed?.endDate ?? null,
      stage,
    }
  } catch {
    return null
  }
}

/**
 * True while an earlier dismissal still applies to `stage`: same account, same
 * subscription period, and a notice no more urgent than the one closed. A later
 * threshold ranks higher, so its banner comes back.
 */
export function isPlanAlertSuppressed(
  userId: string | number | null | undefined,
  endDate: string | null | undefined,
  stage: PlanAlertStage
): boolean {
  if (!isPlanAlertDismissible(stage)) return false
  const dismissed = readDismissedPlanAlert()
  if (!dismissed) return false
  if ((userId != null ? String(userId) : null) !== dismissed.userId) return false
  if ((endDate ?? null) !== dismissed.endDate) return false
  return STAGE_RANK[stage] <= STAGE_RANK[dismissed.stage]
}

/** Records a close-button press for this account and subscription period. */
export function dismissPlanAlert(
  userId: string | number | null | undefined,
  endDate: string | null | undefined,
  stage: DismissiblePlanAlertStage
): void {
  if (typeof window === "undefined") return
  const record: DismissedPlanAlert = {
    userId: userId != null ? String(userId) : null,
    endDate: endDate ?? null,
    stage,
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(record))
  } catch {
    // Storage blocked (private mode / quota): the banner still hides for this
    // mount through the component's own state; the next reload shows it again.
  }
}
