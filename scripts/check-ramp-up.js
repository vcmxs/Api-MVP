// scripts/check-ramp-up.js
//
// Offline checks for utils/ramp-up.js — no DB, no env:
//   node scripts/check-ramp-up.js
//
// Every case is a deterministic fixture, so this doubles as the specification
// of the warm-up ladder (scheme per exercise position/group, rounding per load
// type, history-derived base and the "never reaches the working load" guard).

const assert = require('assert');
const {
    buildRampUp,
    buildRampUps,
    groupHistoryRows,
    normalizeHistoryKey,
    normalizeLoadUnit,
    roundDownToIncrement,
    latestSessionSets,
    effectiveRir,
} = require('../utils/ramp-up');

let passed = 0;
const failures = [];

function check(name, fn) {
    try {
        fn();
        passed += 1;
        console.log(`  ok  ${name}`);
    } catch (error) {
        failures.push({ name, error });
        console.log(`FAIL  ${name}\n      ${error.message}`);
    }
}

function approx(actual, expected, epsilon = 1e-6) {
    assert.ok(
        Math.abs(actual - expected) <= epsilon,
        `expected ~${expected}, got ${actual}`,
    );
}

function weights(rampUp) {
    return rampUp.sets.map(set => set.weight);
}

function logSet(overrides = {}) {
    return {
        weight_used: 60,
        weight_unit: 'kg',
        reps_completed: 10,
        rpe: null,
        rir: null,
        set_number: 1,
        completed_at: '2026-12-01T18:00:00.000Z',
        scheduled_date: '2026-12-01',
        workout_plan_id: 101,
        ...overrides,
    };
}

console.log('utils/ramp-up.js');

// ── Load ladder ───────────────────────────────────────────────────────────

check('first working exercise gets 3 sets, rounded down to 2.5 kg', () => {
    const ramp = buildRampUp(
        { name: 'SENTADILLA', reps: 8, target_weight: 60, weight_unit: 'kg', muscle_category: 'CUADRICEPS' },
        [],
        { isFirstWorking: true },
    );
    assert.deepStrictEqual(ramp.sets, [
        { percent: 50, weight: 30, reps: 8 },
        { percent: 70, weight: 40, reps: 5 },
        { percent: 85, weight: 50, reps: 3 },
    ]);
    assert.strictEqual(ramp.source, 'prescription');
    assert.strictEqual(ramp.weightUnit, 'kg');
    assert.strictEqual(ramp.unilateral, false);
    assert.strictEqual(ramp.baseWeight, 60);
});

check('later compound exercise (not heavy equipment) gets 2 sets', () => {
    const ramp = buildRampUp({
        name: 'REMO CON MANCUERNA',
        reps: 10,
        target_weight: 60,
        weight_unit: 'kg',
        muscle_category: 'DORSAL',
        equipment: 'dumbbell',
    }, []);
    assert.deepStrictEqual(ramp.sets, [
        { percent: 50, weight: 30, reps: 8 },
        { percent: 75, weight: 45, reps: 4 },
    ]);
});

check('isolation category gets 1 set at 60%', () => {
    const ramp = buildRampUp({
        name: 'CURL BÍCEPS',
        reps: 12,
        target_weight: 20,
        weight_unit: 'kg',
        muscle_category: 'BÍCEPS',
    }, []);
    assert.deepStrictEqual(ramp.sets, [{ percent: 60, weight: 10, reps: 8 }]);
});

check('heavy barbell compound outside first slot still gets 3 sets', () => {
    const ramp = buildRampUp({
        name: 'PRESS BANCA',
        reps: 8,
        target_weight: 80,
        weight_unit: 'kg',
        muscle_category: 'PECTORAL',
        equipment: 'barbell',
    }, []);
    assert.strictEqual(ramp.sets.length, 3);
    assert.deepStrictEqual(weights(ramp), [40, 55, 67.5]);
});

check('cardio, CALENTAMIENTO category and warm-up names return null', () => {
    assert.strictEqual(buildRampUp({ name: 'CAMINADORA', reps: 1, target_weight: 0, is_cardio: true }, []), null);
    assert.strictEqual(buildRampUp({ name: 'MOVILIDAD', reps: 10, target_weight: 10, muscle_category: 'CALENTAMIENTO' }, []), null);
    assert.strictEqual(buildRampUp({ name: 'CALENTAMIENTO (LEG CURL)', reps: 10, target_weight: 10 }, []), null);
    assert.strictEqual(buildRampUp({ name: 'APROXIMACIÓN DEL PRIMER EJERCICIO', reps: 8, target_weight: 20 }, []), null);
});

check('no load anywhere returns null', () => {
    assert.strictEqual(buildRampUp({ name: 'FONDOS', reps: 10, target_weight: 0 }, []), null);
    assert.strictEqual(buildRampUp({ name: 'FONDOS', reps: 10 }, [logSet({ weight_used: 0 })]), null);
});

// ── Rounding, units and guards ────────────────────────────────────────────

check('duplicate and non-increasing steps are dropped (base 10 kg, first)', () => {
    const ramp = buildRampUp(
        { name: 'SENTADILLA', reps: 8, target_weight: 10, weight_unit: 'kg', muscle_category: 'CUADRICEPS' },
        [],
        { isFirstWorking: true },
    );
    assert.deepStrictEqual(weights(ramp), [5, 7.5]);
    const values = weights(ramp);
    for (let i = 1; i < values.length; i += 1) assert.ok(values[i] > values[i - 1]);
    assert.ok(values.every(value => value < 10));
});

check('a base too light for one loadable step returns null', () => {
    assert.strictEqual(buildRampUp({ name: 'ELEVACIÓN', reps: 12, target_weight: 2.5, weight_unit: 'kg' }, []), null);
});

check('lb uses 5 lb jumps', () => {
    const ramp = buildRampUp({
        name: 'REMO',
        reps: 10,
        target_weight: 100,
        weight_unit: 'lb',
        muscle_category: 'DORSAL',
        equipment: 'dumbbell',
    }, []);
    assert.strictEqual(ramp.weightUnit, 'lb');
    assert.deepStrictEqual(ramp.sets, [
        { percent: 50, weight: 50, reps: 8 },
        { percent: 75, weight: 75, reps: 4 },
    ]);
});

check('plates use whole plates and the 3-set first scheme', () => {
    const ramp = buildRampUp(
        { name: 'PECHO EN MÁQUINA', reps: 12, target_weight: 8, weight_unit: 'plates', muscle_category: 'PECTORAL' },
        [],
        { isFirstWorking: true },
    );
    assert.strictEqual(ramp.weightUnit, 'plates');
    assert.deepStrictEqual(ramp.sets, [
        { percent: 50, weight: 4, reps: 8 },
        { percent: 70, weight: 5, reps: 5 },
        { percent: 85, weight: 6, reps: 3 },
    ]);
});

// ── History-derived base ──────────────────────────────────────────────────

check('history base: Epley with logged RIR, backed down to target reps/RIR', () => {
    const ramp = buildRampUp({
        name: 'PRESS BANCA',
        reps: 10,
        rir: 2,
        weight_unit: 'kg',
        muscle_category: 'PECTORAL',
        equipment: 'barbell',
    }, [logSet({ weight_used: 60, reps_completed: 10, rir: 2 })]);
    assert.strictEqual(ramp.source, 'history');
    assert.strictEqual(ramp.baseWeight, 60);
    assert.deepStrictEqual(weights(ramp), [30, 40, 50]);
});

check('history base: RIR -1 (failure) counts as zero reps left', () => {
    const ramp = buildRampUp({
        name: 'CURL BÍCEPS',
        reps: 10,
        weight_unit: 'kg',
        muscle_category: 'BÍCEPS',
    }, [logSet({ weight_used: 50, reps_completed: 10, rir: -1 })]);
    // e1RM = 50 × (1 + 10/30) = 66.67 → B = 66.67 / (1 + 12/30) = 47.62
    assert.strictEqual(ramp.source, 'history');
    approx(ramp.baseWeight, 47.62, 0.01);
    assert.deepStrictEqual(ramp.sets, [{ percent: 60, weight: 27.5, reps: 8 }]);
});

check('history base: RPE is read when no RIR was logged', () => {
    const ramp = buildRampUp({
        name: 'PRESS BANCA',
        reps: 10,
        rir: 2,
        weight_unit: 'kg',
        muscle_category: 'PECTORAL',
        equipment: 'barbell',
    }, [logSet({ weight_used: 60, reps_completed: 10, rir: null, rpe: 8 })]);
    assert.strictEqual(ramp.baseWeight, 60);
});

check('history base: the newest scheduled day wins', () => {
    const history = [
        logSet({ weight_used: 80, rir: 2, scheduled_date: '2026-11-24', completed_at: '2026-11-24T10:00:00.000Z', workout_plan_id: 101 }),
        logSet({ weight_used: 40, rir: 2, scheduled_date: '2026-12-01', completed_at: '2026-12-01T10:00:00.000Z', workout_plan_id: 102 }),
        logSet({ weight_used: 40, rir: 2, scheduled_date: '2026-12-01', completed_at: '2026-12-05T10:00:00.000Z', workout_plan_id: 102 }),
    ];
    assert.strictEqual(latestSessionSets(history).length, 2);
    const ramp = buildRampUp({ name: 'PRESS BANCA', reps: 10, rir: 2, weight_unit: 'kg' }, history, { isFirstWorking: true });
    assert.strictEqual(ramp.baseWeight, 40);
});

check('history base: same day, later completed_at picks the session', () => {
    const history = [
        logSet({ scheduled_date: '2026-12-01', completed_at: '2026-12-01T08:00:00.000Z', workout_plan_id: 102, weight_used: 30 }),
        logSet({ scheduled_date: '2026-12-01', completed_at: '2026-12-01T20:00:00.000Z', workout_plan_id: 103, weight_used: 50 }),
    ];
    const session = latestSessionSets(history);
    assert.strictEqual(session.length, 1);
    assert.strictEqual(session[0].workout_plan_id, 103);
});

check('history base: plates take the heaviest stack of the session, no Epley', () => {
    const history = [
        logSet({ weight_used: 12, weight_unit: 'plates', reps_completed: 8, scheduled_date: '2026-12-01' }),
        logSet({ weight_used: 10, weight_unit: 'plates', reps_completed: 10, scheduled_date: '2026-12-01' }),
    ];
    const ramp = buildRampUp({
        name: 'JALÓN AL PECHO',
        reps: 12,
        weight_unit: 'plates',
        muscle_category: 'DORSAL',
        equipment: 'leverage machine',
    }, history);
    assert.strictEqual(ramp.source, 'history');
    assert.strictEqual(ramp.baseWeight, 12);
    assert.deepStrictEqual(weights(ramp), [6, 9]);
});

check('unilateral exercises are flagged on the suggestion', () => {
    const ramp = buildRampUp({
        name: 'CURL MARTILLO UNILATERAL',
        reps: 12,
        target_weight: 40,
        weight_unit: 'kg',
        is_unilateral: true,
        muscle_category: 'BÍCEPS',
    }, []);
    assert.strictEqual(ramp.unilateral, true);
    // 60% of 40 kg = 24 kg → rounded down to the next 2.5 kg step
    assert.deepStrictEqual(ramp.sets, [{ percent: 60, weight: 22.5, reps: 8 }]);
});

// ── Plan-level wiring ─────────────────────────────────────────────────────

check('buildRampUps: warm-up skipped, first working exercise owns 3 sets, history by localized name', () => {
    const exercises = [
        { name: 'APROXIMACIÓN DEL PRIMER EJERCICIO', reps: 8, target_weight: 20, muscle_category: 'CALENTAMIENTO' },
        { name: 'SENTADILLA', display_name: 'SENTADILLA', reps: 8, target_weight: 60, weight_unit: 'kg', muscle_category: 'CUADRICEPS' },
        { name: 'DUMBBELL BICEPS CURL', display_name: 'CURL BICEPS', reps: 12, weight_unit: 'kg', muscle_category: 'BÍCEPS' },
        { name: 'CAMINADORA', is_cardio: true, reps: 1 },
    ];
    const historyRows = [
        {
            canonical_name: 'DUMBBELL BICEPS CURL',
            localized_name: 'CURL BICEPS',
            weight_used: 15,
            weight_unit: 'kg',
            reps_completed: 12,
            rir: 2,
            rpe: null,
            scheduled_date: '2026-12-01',
            completed_at: '2026-12-01T10:00:00.000Z',
            workout_plan_id: 101,
        },
    ];
    const grouped = groupHistoryRows(historyRows);
    assert.ok(grouped.has(normalizeHistoryKey('curl biceps')));
    assert.ok(grouped.has(normalizeHistoryKey('DUMBBELL BICEPS CURL')));

    const ramps = buildRampUps(exercises, grouped);
    assert.strictEqual(ramps[0], null);
    assert.strictEqual(ramps[1].sets.length, 3);
    assert.strictEqual(ramps[1].source, 'prescription');
    assert.strictEqual(ramps[2].source, 'history');
    assert.strictEqual(ramps[2].baseWeight, 15);
    assert.deepStrictEqual(ramps[2].sets, [{ percent: 60, weight: 7.5, reps: 8 }]);
    assert.strictEqual(ramps[3], null);
});

// ── Small helpers ─────────────────────────────────────────────────────────

check('helpers: unit normalisation, rounding, effort and history key', () => {
    assert.strictEqual(normalizeLoadUnit('LBS'), 'lb');
    assert.strictEqual(normalizeLoadUnit('Plate'), 'plates');
    assert.strictEqual(normalizeLoadUnit(null), 'kg');
    assert.strictEqual(roundDownToIncrement(42, 2.5), 40);
    assert.strictEqual(roundDownToIncrement(67.49, 2.5), 65);
    assert.strictEqual(roundDownToIncrement(8, 1), 8);
    assert.strictEqual(effectiveRir({ rir: -1 }), 0);
    assert.strictEqual(effectiveRir({ rir: '3' }), 3);
    assert.strictEqual(effectiveRir({ rpe: 8 }), 2);
    assert.strictEqual(effectiveRir({}), 0);
    assert.strictEqual(normalizeHistoryKey('  CURL MARTILLO '), 'curl martillo');
});

console.log('');
if (failures.length > 0) {
    console.error(`${failures.length} check(s) failed, ${passed} passed.`);
    process.exit(1);
}
console.log(`${passed} checks passed.`);

