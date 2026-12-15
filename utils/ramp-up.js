// utils/ramp-up.js
//
// "Series de aproximación" (warm-up ramp) suggested for one exercise.
//
// Everything here is derived on the fly from the prescription and the trainee's
// history: nothing is stored, no column was added and a ramp-up set is never
// written to `exercise_logs`, so volume, 1RM estimates, progression charts and
// the "completed / total" counter keep counting working sets only.
//
// Load ladder (adaptive 3 / 2 / 1 sets, all strictly below the working load):
//   3 sets  50% × 8, 70% × 5, 85% × 3   first working exercise / heavy compound
//   2 sets  50% × 8, 75% × 4            any other loadable exercise
//   1 set   60% × 8                     isolation group
//
// Base load: the prescribed `target_weight` when it is > 0. Otherwise it is
// estimated from the last session of that exercise (Epley with the reps left
// in the tank folded into the rep count, then backed down to the planned reps
// and effort). Plate stacks are a count, not a mass: they use the last maximum
// stack and never go through Epley.

const DEFAULT_TARGET_RIR = 2;
const EPSILON = 1e-9;

/** Smallest jump the gym can actually load, per `weight_unit`. */
const UNIT_INCREMENTS = { kg: 2.5, lb: 5, plates: 1 };

const RAMP_SCHEMES = {
    3: [
        { percent: 50, reps: 8 },
        { percent: 70, reps: 5 },
        { percent: 85, reps: 3 },
    ],
    2: [
        { percent: 50, reps: 8 },
        { percent: 75, reps: 4 },
    ],
    1: [
        { percent: 60, reps: 8 },
    ],
};

// Taxonomy keys are compared uppercase and accent-free (see taxonomyKey).
const WARMUP_CATEGORIES = new Set(['CALENTAMIENTO', 'TERAPIA', 'CARDIO', 'YOGA']);
const ISOLATION_CATEGORIES = new Set([
    'BICEPS', 'TRICEPS', 'ANTEBRAZOS', 'GEMELOS', 'ABDOMEN', 'LUMBAR', 'CUELLO', 'ADUCTORES',
]);
const HEAVY_CATEGORIES = new Set([
    'PECTORAL', 'DORSAL', 'GLUTEOS', 'CUADRICEPS', 'ISQUIOSURAL', 'DELTOIDES',
]);
const HEAVY_EQUIPMENT = new Set([
    'BARBELL', 'OLYMPIC BARBELL', 'EZ BARBELL', 'TRAP BAR', 'SMITH MACHINE', 'SLED MACHINE',
]);
const WARMUP_NAME_PATTERN = /^(CALENTAMIENTO|APROXIMACI[OÓ]N|MOVILIDAD)/;

/** Same collapse the API uses everywhere: 'plates', 'lb' (lbs) or 'kg'. */
function normalizeLoadUnit(unit) {
    const raw = String(unit ?? '').trim().toLowerCase();
    if (raw === 'plate' || raw === 'plates') return 'plates';
    if (raw === 'lb' || raw === 'lbs') return 'lb';
    return 'kg';
}

function toNumber(value) {
    if (value === null || value === undefined || value === '') return null;
    const num = Number(value);
    return Number.isFinite(num) ? num : null;
}

function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}

function stripAccents(value) {
    return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

/** Uppercase, accent-free, single-spaced category / equipment key. */
function taxonomyKey(value) {
    return stripAccents(value).trim().toUpperCase().replace(/\s+/g, ' ');
}

/**
 * Key an exercise is matched on against its history. Kept identical to the
 * `lower(btrim(name))` comparison in `Workout.getProgression*`.
 */
function normalizeHistoryKey(value) {
    return String(value ?? '').trim().toLowerCase();
}

function isWarmUpExercise(exercise) {
    if (!exercise) return false;
    const category = taxonomyKey(exercise.muscle_category ?? exercise.muscleCategory);
    const name = stripAccents(String(exercise.name ?? '').trim()).toUpperCase();
    return WARMUP_CATEGORIES.has(category) || WARMUP_NAME_PATTERN.test(name);
}

/**
 * Reps left in the tank of a logged set: the stored `rir` (-1 means failure,
 * so zero reps left), else RPE translated to RIR, else 0.
 */
function effectiveRir(row) {
    const rir = toNumber(row?.rir);
    if (rir !== null) return clamp(rir, 0, 10);
    const rpe = toNumber(row?.rpe);
    if (rpe !== null) return clamp(10 - rpe, 0, 10);
    return 0;
}

/** Planned effort of the exercise, same reading as `effectiveRir`. */
function resolveTargetRir(exercise) {
    const rir = toNumber(exercise?.rir);
    if (rir !== null) return clamp(rir, 0, 10);
    const rpe = toNumber(exercise?.rpe);
    if (rpe !== null) return clamp(10 - rpe, 0, 10);
    return DEFAULT_TARGET_RIR;
}

/** Largest multiple of `increment` that does not exceed `value`. */
function roundDownToIncrement(value, increment) {
    if (!(value > 0) || !(increment > 0)) return 0;
    const steps = Math.floor(value / increment + EPSILON);
    return Number((steps * increment).toFixed(2));
}

function round2(value) {
    return Number(Number(value).toFixed(2));
}

function sessionDay(row) {
    return String(row?.scheduled_date ?? row?.scheduledDate ?? '').slice(0, 10);
}

function completedAtMs(row) {
    const raw = row?.completed_at ?? row?.completedAt;
    if (!raw) return 0;
    const ms = Date.parse(raw);
    return Number.isFinite(ms) ? ms : 0;
}

function isLaterSession(candidate, current) {
    const dayDiff = sessionDay(candidate).localeCompare(sessionDay(current));
    if (dayDiff !== 0) return dayDiff > 0;
    return completedAtMs(candidate) > completedAtMs(current);
}

function isSameSession(row, session) {
    if (sessionDay(row) !== sessionDay(session)) return false;
    const rowPlan = toNumber(row?.workout_plan_id ?? row?.workoutPlanId);
    const sessionPlan = toNumber(session?.workout_plan_id ?? session?.workoutPlanId);
    if (rowPlan !== null && sessionPlan !== null) return rowPlan === sessionPlan;
    return true;
}

/**
 * Sets of the last session in the history: the newest scheduled day, ties
 * broken by `completed_at` (a session is its `workout_plans` row, the same
 * grouping the "Anterior" column uses).
 */
function latestSessionSets(history) {
    const rows = Array.isArray(history) ? history.filter(Boolean) : [];
    if (rows.length === 0) return [];
    let latest = rows[0];
    for (const row of rows) {
        if (isLaterSession(row, latest)) latest = row;
    }
    return rows.filter(row => isSameSession(row, latest));
}

/**
 * Working load estimated from the last session of the exercise.
 *
 * Mass loads: best Epley estimate of that session, backed down to the planned
 * reps and target RIR (`B = e1RM / (1 + (R + rir) / 30)`). Plate stacks: the
 * heaviest stack of that session, no Epley.
 */
function deriveBaseFromHistory(history, { targetReps, targetRir, unit }) {
    const session = latestSessionSets(history);
    if (session.length === 0) return null;

    if (unit === 'plates') {
        let maxPlates = 0;
        for (const row of session) {
            if (normalizeLoadUnit(row.weight_unit ?? unit) !== 'plates') continue;
            const weight = toNumber(row.weight_used ?? row.weightUsed);
            if (weight !== null && weight > maxPlates) maxPlates = weight;
        }
        return maxPlates > 0 ? maxPlates : null;
    }

    let bestOneRepMax = 0;
    for (const row of session) {
        if (normalizeLoadUnit(row.weight_unit ?? unit) !== unit) continue;
        const weight = toNumber(row.weight_used ?? row.weightUsed);
        const reps = toNumber(row.reps_completed ?? row.repsCompleted);
        if (weight === null || reps === null || weight <= 0 || reps <= 0) continue;
        const estimate = weight * (1 + (reps + effectiveRir(row)) / 30);
        if (estimate > bestOneRepMax) bestOneRepMax = estimate;
    }
    if (bestOneRepMax <= 0) return null;

    const reps = Math.max(targetReps, 1);
    return bestOneRepMax / (1 + (reps + targetRir) / 30);
}

function rampSetCount({ isFirstWorking, muscleCategory, equipment }) {
    if (isFirstWorking) return 3;
    if (ISOLATION_CATEGORIES.has(muscleCategory)) return 1;
    if (HEAVY_CATEGORIES.has(muscleCategory) && HEAVY_EQUIPMENT.has(equipment)) return 3;
    return 2;
}

/**
 * Warm-up ramp suggestion for one exercise.
 *
 * @param {object} exercise Plan row (`name`, `reps`, `target_weight`,
 *   `weight_unit`, `rir`, `rpe`, `is_cardio`, `is_unilateral`, and the catalog
 *   taxonomy `muscle_category` / `equipment` when the join found them).
 * @param {Array<object>} history Logged sets of that same exercise.
 * @param {{ isFirstWorking?: boolean }} [options]
 * @returns {{ source: 'prescription'|'history', baseWeight: number, weightUnit: 'kg'|'lb'|'plates', unilateral: boolean, sets: Array<{ percent: number, weight: number, reps: number }> } | null}
 *   `null` when there is nothing to suggest: cardio, a warm-up exercise, no
 *   load to derive a base from, or a base too light for even one ramp set.
 */
function buildRampUp(exercise, history, options = {}) {
    if (!exercise) return null;
    if (exercise.is_cardio || exercise.isCardio) return null;
    if (isWarmUpExercise(exercise)) return null;

    const unit = normalizeLoadUnit(exercise.weight_unit ?? exercise.weightUnit);
    const increment = UNIT_INCREMENTS[unit];
    const targetRepsRaw = toNumber(exercise.reps);
    const targetReps = targetRepsRaw !== null && targetRepsRaw > 0 ? targetRepsRaw : 1;
    const targetRir = resolveTargetRir(exercise);

    const prescribedWeight = toNumber(exercise.target_weight ?? exercise.targetWeight);
    let baseWeight = null;
    let source = null;
    if (prescribedWeight !== null && prescribedWeight > 0) {
        baseWeight = prescribedWeight;
        source = 'prescription';
    } else if (Array.isArray(history) && history.length > 0) {
        baseWeight = deriveBaseFromHistory(history, { targetReps, targetRir, unit });
        if (baseWeight !== null && baseWeight > 0) source = 'history';
    }
    if (baseWeight === null || !(baseWeight > 0)) return null;

    const category = taxonomyKey(exercise.muscle_category ?? exercise.muscleCategory);
    const equipment = taxonomyKey(exercise.equipment);
    const count = rampSetCount({
        isFirstWorking: Boolean(options.isFirstWorking),
        muscleCategory: category,
        equipment,
    });
    const scheme = RAMP_SCHEMES[count] || RAMP_SCHEMES[2];

    const sets = [];
    let previous = 0;
    for (const step of scheme) {
        const weight = roundDownToIncrement((baseWeight * step.percent) / 100, increment);
        if (weight < increment) continue;              // below the smallest loadable jump
        if (weight <= previous + EPSILON) continue;    // duplicates the set before it
        if (weight >= baseWeight - EPSILON) continue;  // never reaches the working load
        sets.push({ percent: step.percent, weight, reps: step.reps });
        previous = weight;
    }
    if (sets.length === 0) return null;

    return {
        source,
        baseWeight: round2(baseWeight),
        weightUnit: unit,
        unilateral: Boolean(exercise.is_unilateral ?? exercise.isUnilateral),
        sets,
    };
}

/**
 * Buckets `Workout.getProgressionBatch` rows by every name a row can be
 * matched on (canonical snapshot and published translation), so the plan row
 * finds its history whether it renders the canonical or the localized name.
 */
function groupHistoryRows(rows) {
    const map = new Map();
    for (const row of Array.isArray(rows) ? rows : []) {
        const keys = new Set([
            normalizeHistoryKey(row?.canonical_name),
            normalizeHistoryKey(row?.localized_name),
        ].filter(Boolean));
        for (const key of keys) {
            if (!map.has(key)) map.set(key, []);
            map.get(key).push(row);
        }
    }
    return map;
}

/**
 * Ramp-ups for every exercise of one plan, in prescription order.
 *
 * The first exercise that is neither cardio nor a warm-up owns the 3-set
 * scheme, so callers only pass the plan rows plus the grouped history.
 *
 * @param {Array<object>} exercises Plan rows, in display order.
 * @param {Map<string, Array<object>>|Object} historyByKey Grouped history
 *   (`groupHistoryRows` result or a plain object of the same shape).
 * @returns {Array<object|null>} One ramp-up (or `null`) per plan row.
 */
function buildRampUps(exercises, historyByKey) {
    const rows = Array.isArray(exercises) ? exercises : [];
    let firstWorkingIndex = -1;
    rows.forEach((exercise, index) => {
        if (firstWorkingIndex !== -1) return;
        if (exercise?.is_cardio || exercise?.isCardio) return;
        if (isWarmUpExercise(exercise)) return;
        firstWorkingIndex = index;
    });

    const lookup = historyByKey instanceof Map
        ? historyByKey
        : new Map(Object.entries(historyByKey || {}));

    return rows.map((exercise, index) => {
        const keys = [
            normalizeHistoryKey(exercise?.name),
            normalizeHistoryKey(exercise?.display_name),
            normalizeHistoryKey(exercise?.name_snapshot ?? exercise?.nameCanonical),
        ].filter(Boolean);
        let history = [];
        for (const key of keys) {
            const found = lookup.get(key);
            if (Array.isArray(found) && found.length > 0) {
                history = found;
                break;
            }
        }
        return buildRampUp(exercise, history, { isFirstWorking: index === firstWorkingIndex });
    });
}

module.exports = {
    RAMP_SCHEMES,
    UNIT_INCREMENTS,
    buildRampUp,
    buildRampUps,
    deriveBaseFromHistory,
    effectiveRir,
    groupHistoryRows,
    isWarmUpExercise,
    latestSessionSets,
    normalizeHistoryKey,
    normalizeLoadUnit,
    resolveTargetRir,
    roundDownToIncrement,
};
