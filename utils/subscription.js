// utils/subscription.js
/**
 * Read-only subscription state shared by every endpoint that reports a plan or
 * a payment status.
 *
 * Nothing here writes to the database: the daily cron
 * (`cron/checkSubscriptions.js`) and the admin panel stay the only writers. The
 * helpers answer one question — "is this subscription live right now?" — from
 * the raw columns, so a long-lived session can revalidate `GET /auth/me` and
 * see a lapse or a renewal without waiting for a cron run or a re-login.
 *
 * Policy (single source of truth):
 *
 *  - Coach plan (`users.subscription_status` / `subscription_tier`):
 *      · `subscription_end_date < now` on a row that still says `active` ⇒
 *        expired whatever its tier (effective tier falls back to `starter`;
 *        existing trainees are kept). That is the cut the writers already use:
 *        `cron/checkSubscriptions.js` and the login flow downgrade any `active`
 *        row with a past end date to `free` + `starter`.
 *      · `free` + `starter` still carrying that past end date is what the
 *        downgrade leaves behind ⇒ reported as expired too, so the notice does
 *        not vanish after a re-login or the nightly cron.
 *      · `free` + paid tier ⇒ manual grant by an admin, never expires
 *      · no end date (a new `active` starter account) ⇒ never expires
 *  - Coach→trainee link (`coach_trainee.subscription_status` / `_end_date`):
 *      · no row / no end date (invited, pending payment) ⇒ active
 *      · `cancelled` / `inactive` / `free` / `expired` ⇒ not live
 *      · `subscription_end_date < now` ⇒ expired
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** Tiers that never carry a paid period. `basic` is the legacy starter name. */
const STARTER_TIERS = new Set(['starter', 'basic']);

/** Link statuses that mean the trainee holds no live payment. */
const DEAD_LINK_STATUSES = new Set(['cancelled', 'inactive', 'free', 'expired']);

function toDate(value) {
    if (value === null || value === undefined || value === '') return null;
    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
}

function toIso(value) {
    const date = toDate(value);
    return date ? date.toISOString() : null;
}

/** Whole days until `date` (negative once it passed), server clock. */
function daysUntil(date, now) {
    if (!date) return null;
    return Math.ceil((date.getTime() - now.getTime()) / DAY_MS);
}

/**
 * Effective coach platform subscription from a `users` row (or the session
 * payload, which carries the same fields in camelCase).
 *
 * @param {object|null|undefined} source
 * @param {Date} [now]
 * @returns {{
 *   status: string, rawStatus: string,
 *   tier: string, rawTier: string,
 *   expired: boolean, paidTier: boolean, manualGrant: boolean,
 *   startDate: string|null, endDate: string|null, daysLeft: number|null
 * }}
 */
function resolveEffectiveSubscription(source, now = new Date()) {
    const rawStatus = String(source?.subscription_status ?? source?.subscriptionStatus ?? 'active').toLowerCase();
    const rawTier = String(source?.subscription_tier ?? source?.subscriptionTier ?? 'starter').toLowerCase();
    const start = toDate(source?.subscription_start_date ?? source?.subscriptionStartDate);
    const end = toDate(source?.subscription_end_date ?? source?.subscriptionEndDate ?? source?.subscriptionExpiry);

    const paidTier = !STARTER_TIERS.has(rawTier);
    // `free` + paid tier is an admin grant with no expiry. `free` + starter is
    // what the cron/login leave behind after downgrading a lapsed period, so it
    // keeps reporting that lapse instead of reading like a fresh starter plan.
    const manualGrant = rawStatus === 'free' && paidTier;
    const lapsedRow = rawStatus === 'active' || (rawStatus === 'free' && !paidTier);
    const expired = lapsedRow && !!end && end.getTime() < now.getTime();
    const tracksExpiry = lapsedRow && !!end;

    return {
        status: expired ? 'expired' : rawStatus,
        rawStatus,
        tier: expired ? 'starter' : rawTier,
        rawTier,
        expired,
        paidTier,
        manualGrant,
        startDate: toIso(start),
        endDate: toIso(end),
        daysLeft: tracksExpiry ? daysUntil(end, now) : null,
    };
}

/**
 * Effective coach→trainee subscription from a `coach_trainee` row. A missing
 * row is treated as active so an invitation waiting for its first payment is
 * not flagged as expired.
 *
 * @param {object|null|undefined} link
 * @param {Date} [now]
 * @returns {{
 *   status: string, rawStatus: string,
 *   active: boolean, expired: boolean,
 *   startDate: string|null, endDate: string|null, daysLeft: number|null
 * }}
 */
function resolveEffectiveCoachLink(link, now = new Date()) {
    const rawStatus = String(
        link?.subscription_status ?? link?.coach_subscription_status ?? link?.status ?? ''
    ).toLowerCase();
    const start = toDate(link?.subscription_start_date ?? link?.coach_subscription_start_date ?? link?.subscriptionStartDate);
    const end = toDate(link?.subscription_end_date ?? link?.coach_subscription_end_date ?? link?.subscriptionEndDate);

    const deadStatus = DEAD_LINK_STATUSES.has(rawStatus);
    const pastEnd = !!end && end.getTime() < now.getTime();
    const expired = deadStatus || pastEnd;

    let status = 'active';
    if (expired) {
        // Keep the raw dead status when there is one so the UI can tell a
        // cancelled link from a lapsed one; a lapsed `active` row reads
        // "expired", which is also what `middleware/auth.js` checks for.
        status = deadStatus ? rawStatus : 'expired';
    }

    return {
        status,
        rawStatus,
        active: !expired,
        expired,
        startDate: toIso(start),
        endDate: toIso(end),
        daysLeft: daysUntil(end, now),
    };
}

module.exports = {
    resolveEffectiveSubscription,
    resolveEffectiveCoachLink,
    STARTER_TIERS,
    DEAD_LINK_STATUSES,
};
