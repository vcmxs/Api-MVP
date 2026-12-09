/**
 * Unilateral (one side at a time) exercises.
 *
 * A zancada, a remo a una mano or a curl a una pierna is trained per side and
 * usually has its own target per side (`10 izq / 12 der`). The API stores the
 * pair in `exercises.reps_left` / `reps_right` and `exercise_logs.reps_left` /
 * `reps_right`, and keeps `reps` / `reps_completed` as the lower of the two so
 * every legacy reader (and the mobile app) still gets a truthful number.
 *
 * The database flag is authoritative — a coach can force it either way from the
 * builder — so the name heuristic below is only a fallback for rows that predate
 * migration 019 and for catalog rows whose flag has not been reviewed yet.
 */

/** Names that are, by convention, trained one limb at a time. */
const UNILATERAL_NAME_PATTERN =
  /(zancada|estocada|b[uú]lgara|single[ -]leg|single[ -]arm|one[ -]arm|one[ -]leg|unilateral|una mano|una pierna|monopodal|patada de gl[uú]teo|patada trasera|step[ -]?up|subida al caj[oó]n|pistol squat|sentadilla pistol)/i;

/** Fields a catalog/plan/log row may use to say it is unilateral. */
export interface UnilateralFlags {
  is_unilateral?: boolean | number | string | null;
  isUnilateral?: boolean | number | string | null;
  name?: string | null;
}

function toFlag(value: boolean | number | string | null | undefined): boolean | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") {
    const normalised = value.trim().toLowerCase();
    if (["1", "true", "t", "yes", "si", "sí"].includes(normalised)) return true;
    if (["0", "false", "f", "no", ""].includes(normalised)) return false;
  }
  return Boolean(value);
}

/** Fallback detection when a row carries no stored flag. */
export function isUnilateralName(name?: string | null): boolean {
  return Boolean(name && UNILATERAL_NAME_PATTERN.test(name));
}

/**
 * True when the exercise is trained per side.
 *
 * A stored flag always wins: `false` means the coach turned the heuristic off
 * for that row, so the name must not switch it back on.
 */
export function isUnilateralExercise(exercise: UnilateralFlags | null | undefined): boolean {
  const stored = toFlag(exercise?.isUnilateral) ?? toFlag(exercise?.is_unilateral);
  if (stored !== null) return stored;
  return isUnilateralName(exercise?.name);
}

/**
 * True when the exercise looks per-side on its own, i.e. before the coach says so.
 *
 * This is what decides whether the builders offer the *Unilateral* pill: painting
 * it on every picked row read as if a bilateral movement had a mode to switch, so
 * it now appears only for a movement that is — or is named like — a per-side one.
 * The stored flag is still the coach's call (migration 019 seeds it), and the name
 * is the safety net that keeps the pill reachable for a catalogue row the seed did
 * not catch: that way turning the pill off never hides the way back on.
 */
export function suggestsUnilateral(exercise: UnilateralFlags | null | undefined): boolean {
  return isUnilateralExercise(exercise) || isUnilateralName(exercise?.name);
}

/** A rep count as the API stores it: a whole number, or `null` when unknown. */
function toCount(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.round(parsed) : null;
}

/** Per-side rep counts of one plan row, log row or log history entry. */
export interface RepsPairSource {
  reps?: number | null;
  reps_completed?: number | null;
  repsCompleted?: number | null;
  reps_left?: number | null;
  reps_right?: number | null;
  repsLeft?: number | null;
  repsRight?: number | null;
}

/**
 * Left/right rep counts, falling back to the shared count.
 *
 * Older rows only have `reps` (a target) or `reps_completed` (a log), so both
 * sides take that value: a unilateral exercise logged before this release reads
 * as "same on both sides" instead of showing two empty cells.
 */
export function repsPair(source: RepsPairSource | null | undefined): { left: number | null; right: number | null } {
  const fallback = toCount(source?.reps ?? source?.reps_completed ?? source?.repsCompleted);
  return {
    left: toCount(source?.reps_left ?? source?.repsLeft) ?? fallback,
    right: toCount(source?.reps_right ?? source?.repsRight) ?? fallback,
  };
}

/**
 * How a set reads: `10/8` when the row stores a pair (`10/10` when both sides
 * matched), the plain count otherwise, `—` when nothing was logged. `separator`
 * is a prop because a caller printing inside a narrow cell may prefer `·`.
 *
 * The pair is decided by the data, not by the unilateral flag: `reps` /
 * `reps_completed` only hold the weaker side (see `utils/unilateral-reps.js`), so
 * collapsing `10/10` into a lonely `10` would make a per-side set look like a
 * half-logged bilateral one — and the row really does store both sides, so there
 * is nothing to guess. A row saved before migration 019 stores no side at all and
 * keeps its single count.
 */
export function formatSetReps(
  source: RepsPairSource | null | undefined,
  { separator = "/" }: { separator?: string } = {},
): string {
  const plain = toCount(source?.reps_completed ?? source?.repsCompleted ?? source?.reps);
  // What the row actually stored, not `repsPair`'s mirror of the fallback: the
  // mirror is what told the two cases apart in the first place.
  const storedLeft = toCount(source?.reps_left ?? source?.repsLeft);
  const storedRight = toCount(source?.reps_right ?? source?.repsRight);
  if (storedLeft != null || storedRight != null) {
    // A half-written pair mirrors the side that was reported, the same rule
    // `utils/unilateral-reps.js#normalizeUnilateralLog` applies when persisting.
    const left = storedLeft ?? storedRight;
    const right = storedRight ?? storedLeft;
    return `${left}${separator}${right}`;
  }
  return plain == null ? "—" : String(plain);
}
