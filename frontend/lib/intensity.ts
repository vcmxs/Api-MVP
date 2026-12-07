/**
 * RPE / RIR display helpers.
 *
 * The API and the database already carry the three effort numbers of a plan —
 * the *target* RPE/RIR of an exercise (`exercises.rpe` / `exercises.rir`) and the
 * *actual* RPE/RIR of every logged set (`exercise_logs.rpe` / `exercise_logs.rir`)
 * — plus the two opt-in flags that decide whether the trainee is asked for them
 * (`track_rpe` / `track_rir`). All of them are INTEGER 0–10, except a RIR value
 * of `RIR_FAILURE` (-1), which marks a set taken to failure.
 *
 * These helpers only decide how a value is *shown*, so every screen paints the
 * same scale: RIR 0 (no reps left in the tank) and RPE 10 (maximal effort) are
 * red, the middle of the scale is gold and the easy end is green.
 */

/** Same range as the INTEGER columns behind RPE and RIR. */
export const EFFORT_MIN = 0
export const EFFORT_MAX = 10

/** What a coach starts from when they turn tracking on for an exercise. */
export const DEFAULT_RPE = 8
export const DEFAULT_RIR = 2

/**
 * RIR stored value for a set taken to failure.
 *
 * Failure is *past* RIR 0 — the trainee needed help on the last rep — so it
 * cannot share the 0 slot. It is kept as `-1` in the same INTEGER column (no
 * migration; the API forwards the value untouched) and painted as the hardest
 * stop of the scale. 0 keeps its own meaning: last rep completed, nothing left.
 */
export const RIR_FAILURE = -1

/** Colour stops of the scale: hard → medium → easy. */
const STOPS = [
  { at: 0, color: "#ff4444" },
  { at: 0.5, color: "#ffd700" },
  { at: 1, color: "#00ff88" },
] as const

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "")
  const full = clean.length === 3 ? clean.split("").map((char) => char + char).join("") : clean
  return [
    parseInt(full.slice(0, 2), 16) || 0,
    parseInt(full.slice(2, 4), 16) || 0,
    parseInt(full.slice(4, 6), 16) || 0,
  ]
}

function toHex(channel: number): string {
  return Math.round(Math.min(255, Math.max(0, channel))).toString(16).padStart(2, "0")
}

function mixHex(from: string, to: string, amount: number): string {
  const [r1, g1, b1] = hexToRgb(from)
  const [r2, g2, b2] = hexToRgb(to)
  const t = Math.min(1, Math.max(0, amount))
  return `#${toHex(r1 + (r2 - r1) * t)}${toHex(g1 + (g2 - g1) * t)}${toHex(b1 + (b2 - b1) * t)}`
}

/** `0` = hardest end of the scale (red), `1` = easiest (green). */
function scaleColor(position: number): string {
  const p = Math.min(1, Math.max(0, position))
  const from = p <= 0.5 ? STOPS[0] : STOPS[1]
  const to = p <= 0.5 ? STOPS[1] : STOPS[2]
  return mixHex(from.color, to.color, (p - from.at) / 0.5)
}

/** Anything usable as an effort value, clamped to the 0–10 integer column. */
export function clampEffort(value: unknown): number {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return EFFORT_MIN
  return Math.min(EFFORT_MAX, Math.max(EFFORT_MIN, Math.round(parsed)))
}

/**
 * True when a RIR value is the `RIR_FAILURE` (-1) sentinel. `null`/`undefined`
 * and the 0–10 range never match, so a real "nothing left" set is not failure.
 */
export function isRirFailure(rir?: number | null): boolean {
  return rir != null && Number(rir) === RIR_FAILURE
}

/**
 * Text of an effort value in its column: `"F"` for a failed RIR, the number for
 * 0–10 and an em dash when nothing was recorded.
 */
export function formatEffort(kind: "rpe" | "rir", value?: number | null): string {
  if (value == null || !Number.isFinite(Number(value))) return "—"
  if (kind === "rir" && isRirFailure(value)) return "F"
  return String(Math.round(Number(value)))
}

/**
 * Colour of a RIR value: `0` (nothing left) is red and `10` (ten reps in
 * reserve) is green. `undefined` when there is no value to paint, so callers can
 * fall back to their own muted colour for the “—” placeholder.
 */
export function rirColor(rir?: number | null): string | undefined {
  if (rir == null || !Number.isFinite(Number(rir))) return undefined
  // Failure is the hardest possible set, so it pins to the red end instead of
  // letting `clampEffort` fold -1 into 0.
  if (isRirFailure(rir)) return STOPS[0].color
  return scaleColor(clampEffort(rir) / EFFORT_MAX)
}

/**
 * Colour of a RPE value: the scale is inverted with respect to RIR, so `10`
 * (maximal effort) is red and `0` is green.
 */
export function rpeColor(rpe?: number | null): string | undefined {
  if (rpe == null || !Number.isFinite(Number(rpe))) return undefined
  return scaleColor((EFFORT_MAX - clampEffort(rpe)) / EFFORT_MAX)
}

/** `effortColor("rpe", 8)` — the same two helpers behind one name. */
export function effortColor(kind: "rpe" | "rir", value?: number | null): string | undefined {
  return kind === "rpe" ? rpeColor(value) : rirColor(value)
}
