// utils/unilateral-reps.js
//
// Unilateral exercises (zancadas, remo a una mano, curl a una pierna…) get a
// separate prescription and a separate log per side. The schema keeps the
// legacy `reps` / `reps_completed` INTEGER columns as the fallback, because
// every older client (and the mobile app) reads them, so the two helpers here
// are the single place that decides what those fallback columns hold:
//
//   * prescription: `reps` = the lower side, so a target line that only reads
//     `reps` never overstates what the trainee has to do on their weak side;
//   * log: `reps_completed` = the lower side as well, so progression/1RM maths
//     (which multiplies by `reps_completed`) stays conservative, while
//     `reps_left` / `reps_right` keep the exact pair.
//
// Everything is additive: a payload without any unilateral field normalises to
// `isUnilateral: false` with both sides `null`, i.e. exactly the old behaviour.

/** `12`, `"12"`, `12.4` -> 12; anything unusable -> null. */
function toPositiveInt(value) {
    if (value === null || value === undefined || value === '') return null;
    const number = Number(value);
    if (!Number.isFinite(number)) return null;
    const rounded = Math.round(number);
    return rounded >= 0 ? rounded : null;
}

/** First value that resolves to a usable count, in the order given. */
function firstCount(...values) {
    for (const value of values) {
        const parsed = toPositiveInt(value);
        if (parsed !== null) return parsed;
    }
    return null;
}

/**
 * `true` / `false` for a boolean-ish value, `null` when the payload said nothing.
 *
 * `null` and `undefined` stay `null` on purpose: that is what lets the caller
 * tell "this client does not know about the field" (keep the catalog default)
 * from "this client says bilateral" (override it).
 */
function toFlag(value) {
    if (value === undefined || value === null) return null;
    if (typeof value === 'string') {
        const normalised = value.trim().toLowerCase();
        if (['1', 'true', 't', 'yes', 'si', 'sí'].includes(normalised)) return true;
        if (['0', 'false', 'f', 'no', ''].includes(normalised)) return false;
    }
    return Boolean(value);
}

/**
 * Normalise the prescription fields of one exercise row.
 *
 * Accepts the camel and snake case shapes every caller sends (`isUnilateral`
 * from the web builders, `is_unilateral` from `template_exercises` and from the
 * catalog row resolved in `models/Workout.js`).
 *
 * When the row is unilateral both sides are filled: a target that only carried
 * `reps` is applied to both sides, and a target missing one side copies the
 * other. That keeps `reps_left`/`reps_right` non-null for every unilateral row,
 * which is what the trainee screen needs to render two inputs.
 */
function normalizeUnilateralPrescription(exercise = {}) {
    const left = firstCount(exercise.repsLeft, exercise.reps_left);
    const right = firstCount(exercise.repsRight, exercise.reps_right);
    const explicit = toFlag(exercise.isUnilateral ?? exercise.is_unilateral);
    const isUnilateral = explicit === null ? left !== null || right !== null : explicit;

    if (!isUnilateral) {
        return { isUnilateral: false, repsLeft: null, repsRight: null, reps: toPositiveInt(exercise.reps) };
    }

    const fallback = toPositiveInt(exercise.reps);
    const repsLeft = firstCount(left, right, fallback) ?? 0;
    const repsRight = firstCount(right, left, fallback) ?? 0;

    return {
        isUnilateral: true,
        repsLeft,
        repsRight,
        // The legacy column never overstates the weaker side.
        reps: Math.min(repsLeft, repsRight),
    };
}

/**
 * Normalise the fields of one logged set.
 *
 * `reps_completed` stays `NOT NULL` (older clients and the progression queries
 * read it), so a unilateral log takes the lower of the two sides — the same
 * rule `reps` follows in the prescription. A set that carries only one side is
 * treated as both sides — the trainee did the same work twice — instead of
 * writing a half-empty row.
 */
function normalizeUnilateralLog(logData = {}) {
    const left = firstCount(logData.repsLeft, logData.reps_left);
    const right = firstCount(logData.repsRight, logData.reps_right);
    const unilateral = left !== null || right !== null;

    if (!unilateral) {
        return {
            repsCompleted: toPositiveInt(logData.repsCompleted ?? logData.reps_completed),
            repsLeft: null,
            repsRight: null,
        };
    }

    const repsLeft = firstCount(left, right);
    const repsRight = firstCount(right, left);
    return {
        // The lower side, the same rule `reps` follows in the prescription, so
        // the 1RM estimate and the progression chart never overstate the set.
        repsCompleted: Math.min(repsLeft, repsRight),
        repsLeft,
        repsRight,
    };
}

module.exports = {
    toPositiveInt,
    /** Exposed so the catalog default and the payload flag can be compared. */
    toFlag,
    normalizeUnilateralPrescription,
    normalizeUnilateralLog,
};
