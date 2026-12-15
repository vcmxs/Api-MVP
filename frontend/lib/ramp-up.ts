/**
 * Series de aproximación (warm-up ramp) suggested by the API for one exercise.
 *
 * The server derives it on every `GET /workout-plans/:id` from the prescription
 * and the trainee's last session (`utils/ramp-up.js`); it is never stored and a
 * ramp-up set never becomes a log, so `sets`, `completed/total` and the
 * progression charts keep counting working sets only. Everything here is a
 * display shape plus the guards the card needs to stay safe on older payloads.
 */

export interface RampUpSet {
  /** Share of the working load this ramp set warms up with (50, 70, 85…). */
  percent: number
  /** Absolute load, already rounded down to a loadable step. */
  weight: number
  reps: number
}

export interface RampUp {
  /** Where the base load came from: the prescription or the trainee's history. */
  source: "prescription" | "history"
  baseWeight: number
  /** `kg`, `lb` or `plates` (same load types as `lib/format.ts`). */
  weightUnit: string
  /** Per-side exercise: the ramp is done one side at a time. */
  unilateral: boolean
  sets: RampUpSet[]
}

/**
 * True when the payload really carries a suggestion. Older servers do not send
 * `rampUp` at all, and a malformed/empty object must not render an empty strip.
 */
export function hasRampUp(rampUp: RampUp | null | undefined): rampUp is RampUp {
  return !!rampUp && Array.isArray(rampUp.sets) && rampUp.sets.length > 0
}
