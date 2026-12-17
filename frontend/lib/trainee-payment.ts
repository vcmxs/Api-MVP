/**
 * Payment gating shared by the assign modals (`AssignWorkoutModal` and
 * `AssignPlanModal`) and the roster badge in `TraineesView`.
 *
 * `GET /coaches/:id/trainees` already returns the coach-assigned subscription of
 * every trainee (`coach_subscription_status` / `coach_subscription_end_date`),
 * and `TraineesView` uses it to badge a lapsed trainee as "Expired". The assign
 * modals only checked the coach's tier limit, so a trainee the coach sees as
 * Expired could still receive a new workout or program.
 *
 * The rule itself now lives in `lib/subscription.ts` — the same policy the API
 * applies in `utils/subscription.js` — so the roster badge, the assign modals
 * and the coach's own plan limit can never disagree or drift apart again.
 */

import { resolveEffectiveCoachLink } from "@/lib/subscription"

export interface TraineePayment {
  /** Subscription the coach assigned to the trainee. */
  coach_subscription_status?: string
  /** End date of that subscription (ISO string from the API). */
  coach_subscription_end_date?: string
  /** Effective flag the API computes on the server clock, when present. */
  coach_subscription_expired?: boolean
}

/**
 * True when the trainee's coach-assigned subscription is not live: its status is
 * cancelled/inactive/free/expired, or its end date has already passed. A trainee
 * with no subscription row at all is considered active, so invitations that are
 * still pending payment are not blocked.
 */
export function isPaymentInactive(trainee: TraineePayment): boolean {
  if (trainee.coach_subscription_expired === true) return true
  return resolveEffectiveCoachLink({
    status: trainee.coach_subscription_status,
    endDate: trainee.coach_subscription_end_date,
  }).expired
}
