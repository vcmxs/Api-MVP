/**
 * Web-side view of the subscription rules in `utils/subscription.js`.
 *
 * The API is the source of truth: the session payload and the profile/roster
 * endpoints already carry the effective state (`subscription`,
 * `coachSubscription`, `coach_subscription_expired`, …). These helpers exist so
 * a screen that is already open can re-derive "is it live?" from the raw dates
 * on every tick of `useNow()`, instead of freezing whatever the server said when
 * the page mounted. Keep the policy below identical to `utils/subscription.js`.
 */

const DAY_MS = 24 * 60 * 60 * 1000

/** Tiers that never carry a paid period. `basic` is the legacy starter name. */
const STARTER_TIERS = new Set(["starter", "basic"])

/** Link statuses that mean the trainee holds no live payment. */
const DEAD_LINK_STATUSES = new Set(["cancelled", "inactive", "free", "expired"])

export interface SubscriptionState {
  /** Effective status: `expired` once a paid period lapsed. */
  status: string
  rawStatus: string
  /** Effective tier: falls back to `starter` once the paid period lapsed. */
  tier: string
  rawTier: string
  expired: boolean
  paidTier: boolean
  startDate: string | null
  endDate: string | null
  /** Whole days until `endDate` (negative once past) or null when it never lapses. */
  daysLeft: number | null
}

export interface LinkState {
  /** `expired` (lapsed or dead status), the raw dead status, or `active`. */
  status: string
  rawStatus: string
  active: boolean
  expired: boolean
  startDate: string | null
  endDate: string | null
  daysLeft: number | null
}

function parseDate(value?: string | null): Date | null {
  if (!value) return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

function toIso(value?: string | null): string | null {
  const date = parseDate(value)
  return date ? date.toISOString() : null
}

function daysUntil(date: Date | null, now: number): number | null {
  if (!date) return null
  return Math.ceil((date.getTime() - now) / DAY_MS)
}

/**
 * Effective coach platform plan (mirror of `resolveEffectiveSubscription`).
 * `free` + paid tier is an admin grant with no expiry; a row whose period ended
 * (`endDate` in the past) — still `active` at any tier, or left as `free` +
 * `starter` by the downgrade — is expired.
 */
export function resolveEffectiveSubscription(
  source: { status?: string | null; tier?: string | null; startDate?: string | null; endDate?: string | null } | null | undefined,
  now: number = Date.now()
): SubscriptionState {
  const rawStatus = String(source?.status ?? "active").toLowerCase()
  const rawTier = String(source?.tier ?? "starter").toLowerCase()
  const end = parseDate(source?.endDate)

  const paidTier = !STARTER_TIERS.has(rawTier)
  // `free` + paid tier is an admin grant with no expiry. `free` + starter is
  // what the cron/login leave behind after downgrading a lapsed period, so it
  // keeps reporting that lapse instead of reading like a fresh starter plan.
  const manualGrant = rawStatus === "free" && paidTier
  const lapsedRow = rawStatus === "active" || (rawStatus === "free" && !paidTier)
  const expired = lapsedRow && !!end && end.getTime() < now
  const tracksExpiry = lapsedRow && !!end

  return {
    status: expired ? "expired" : rawStatus,
    rawStatus,
    tier: expired ? "starter" : rawTier,
    rawTier,
    expired,
    paidTier,
    startDate: toIso(source?.startDate),
    endDate: toIso(source?.endDate),
    daysLeft: tracksExpiry ? daysUntil(end, now) : null,
  }
}

/**
 * Effective coach→trainee subscription (mirror of `resolveEffectiveCoachLink`).
 * A missing link is active: the invitation is simply waiting for its payment.
 */
export function resolveEffectiveCoachLink(
  source: { status?: string | null; startDate?: string | null; endDate?: string | null } | null | undefined,
  now: number = Date.now()
): LinkState {
  const rawStatus = String(source?.status ?? "").toLowerCase()
  const end = parseDate(source?.endDate)

  const deadStatus = DEAD_LINK_STATUSES.has(rawStatus)
  const pastEnd = !!end && end.getTime() < now
  const expired = deadStatus || pastEnd

  let status = "active"
  if (expired) status = deadStatus ? rawStatus : "expired"

  return {
    status,
    rawStatus,
    active: !expired,
    expired,
    startDate: toIso(source?.startDate),
    endDate: toIso(source?.endDate),
    daysLeft: daysUntil(end, now),
  }
}

/** Roster badge state: keeps "cancelled" links labelled Inactive, not Expired. */
export type TraineePaymentState = "active" | "expired" | "inactive"

export function traineePaymentState(
  trainee: {
    coach_subscription_status?: string | null
    coach_subscription_end_date?: string | null
    subscriptionStatus?: string | null
    subscriptionExpiry?: string | null
  },
  now: number = Date.now()
): LinkState & { state: TraineePaymentState } {
  const rawStatus = String(trainee.coach_subscription_status ?? trainee.subscriptionStatus ?? "").toLowerCase()
  const link = resolveEffectiveCoachLink(
    { status: rawStatus, endDate: trainee.coach_subscription_end_date ?? trainee.subscriptionExpiry },
    now
  )

  let state: TraineePaymentState = "active"
  if (link.expired) {
    state = rawStatus === "inactive" || rawStatus === "cancelled" || rawStatus === "free" ? "inactive" : "expired"
  }
  return { ...link, state }
}

/** Loose shape of the cached session user (`localStorage.userInfo`). */
export interface SessionUserLike {
  id?: number
  name?: string
  email?: string
  role?: string
  subscriptionStatus?: string | null
  subscriptionTier?: string | null
  subscriptionStartDate?: string | null
  subscriptionEndDate?: string | null
  subscription_status?: string | null
  subscription_tier?: string | null
  subscription_start_date?: string | null
  subscription_end_date?: string | null
  subscriptionExpiry?: string | null
  coachSubscriptionStatus?: string | null
  coachSubscriptionEndDate?: string | null
  coach_subscription_status?: string | null
  coach_subscription_end_date?: string | null
  subscription?: { status?: string; rawStatus?: string; tier?: string; rawTier?: string; startDate?: string | null; endDate?: string | null } | null
  coachSubscription?: { status?: string; rawStatus?: string; startDate?: string | null; endDate?: string | null } | null
  [key: string]: unknown
}

/** Effective plan of the signed-in account (coach tiers). */
export function ownSubscriptionFromUser(user: SessionUserLike | null | undefined, now: number = Date.now()): SubscriptionState | null {
  if (!user) return null
  return resolveEffectiveSubscription(
    {
      status: user.subscriptionStatus ?? user.subscription_status ?? user.subscription?.rawStatus ?? user.subscription?.status,
      tier: user.subscriptionTier ?? user.subscription_tier ?? user.subscription?.rawTier ?? user.subscription?.tier,
      startDate: user.subscriptionStartDate ?? user.subscription_start_date ?? user.subscription?.startDate,
      endDate: user.subscriptionEndDate ?? user.subscription_end_date ?? user.subscriptionExpiry ?? user.subscription?.endDate,
    },
    now
  )
}

/** Effective coach→trainee link of the signed-in trainee. */
export function coachSubscriptionFromUser(user: SessionUserLike | null | undefined, now: number = Date.now()): LinkState | null {
  if (!user) return null
  return resolveEffectiveCoachLink(
    {
      status: user.coachSubscriptionStatus ?? user.coach_subscription_status ?? user.coachSubscription?.rawStatus ?? user.coachSubscription?.status,
      startDate: user.coachSubscription?.startDate,
      endDate: user.coachSubscriptionEndDate ?? user.coach_subscription_end_date ?? user.coachSubscription?.endDate,
    },
    now
  )
}

/**
 * Tier a coach can use for capacity/limits right now: the effective one, so a
 * lapsed paid plan drops to the Starter limit without waiting for a refetch.
 */
export function effectivePlanTierFromUser(user: SessionUserLike | null | undefined, now: number = Date.now()): string {
  return ownSubscriptionFromUser(user, now)?.tier ?? "starter"
}

/** Localized short date ("Mar 12, 2026" / "12 mar 2026"); empty when invalid. */
export function formatSubscriptionDate(value?: string | null, language: "en" | "es" = "es"): string {
  const date = parseDate(value)
  if (!date) return ""
  return date.toLocaleDateString(language === "es" ? "es-ES" : "en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  })
}
