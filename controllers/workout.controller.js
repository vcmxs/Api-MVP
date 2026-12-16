// controllers/workout.controller.js
const Workout = require('../models/Workout');
const NotificationController = require('./notification.controller');
const pool = require('../config/database');
const { resolveExerciseLocale } = require('../utils/exercise-language');
const { buildRampUps, groupHistoryRows } = require('../utils/ramp-up');

/**
 * Load types accepted in `weight_unit`. `plates` stores a machine plate count
 * instead of a mass, so anything that derives a weight (1RM, volume) must skip
 * it. Unknown values fall back to `kg`, matching the column default.
 */
const LOAD_UNITS = ['kg', 'lb', 'plates'];
function normalizeWeightUnit(unit) {
    const raw = String(unit || '').trim().toLowerCase();
    if (raw === 'plate') return 'plates';
    if (raw === 'lbs') return 'lb';
    return LOAD_UNITS.includes(raw) ? raw : 'kg';
}

/** Active language for exercise names in this request (`?lang`, JWT, header). */
function exerciseLocale(req) {
    return resolveExerciseLocale(req);
}

/**
 * One logged set → the shape the progression screens read.
 *
 * Shared by `getProgression` (one exercise, all time) and `getProgressionSummary`
 * (every exercise inside a date window) so the Epley estimate, the plate-stack
 * rule and the weight-unit normalisation can never drift between the two.
 */
function formatProgressionRow(log) {
    // Plate stacks are counts, not kilos: Epley has no meaning for them,
    // so the estimate is null and consumers hide the 1RM series.
    const weightUnit = normalizeWeightUnit(log.weight_unit);
    const usesPlates = weightUnit === 'plates';
    const weight = parseFloat(log.weight_used);
    // Epley Formula: 1RM = Weight * (1 + Reps/30)
    const oneRepMax = usesPlates ? null : weight * (1 + log.reps_completed / 30);
    return {
        date: log.completed_at || log.scheduled_date,
        // `completed_at` is when the set was ticked, which for a session
        // filled in late is *not* the day of the routine. The front-end
        // picks the "previous session" by `scheduledDate` so back-filled
        // logs still belong to the week they were prescribed for.
        scheduledDate: log.scheduled_date || null,
        weight,
        weightUnit,
        reps: log.reps_completed,
        repsLeft: log.reps_left ?? null,
        repsRight: log.reps_right ?? null,
        setNumber: log.set_number,
        rpe: log.rpe,
        rir: log.rir,
        workoutPlanId: log.workout_plan_id,
        oneRepMax: oneRepMax === null ? null : Math.round(oneRepMax * 10) / 10 // Round to 1 decimal
    };
}

/** `YYYY-MM-DD` as sent by the summary screen. */
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Widest window the summary endpoint answers.
 *
 * The summary screen always asks for the selected period *plus* the one it is
 * compared against, so a whole year already spans two calendar years (731 days
 * across a leap year) and a free range is as wide as the coach drags it. Ten
 * years leaves room for both without letting a crafted request ask for all
 * history at once.
 */
const MAX_SUMMARY_SPAN_DAYS = 3700;

/** `YYYY-MM-DD` → UTC midnight, or `null` for an impossible day (`2026-02-31`). */
function parseDay(value) {
    if (!DAY_PATTERN.test(String(value || ''))) return null;
    const parsed = new Date(`${value}T00:00:00Z`);
    if (Number.isNaN(parsed.getTime())) return null;
    if (parsed.toISOString().slice(0, 10) !== value) return null;
    return parsed;
}

/**
 * `loadWorkoutPlan` proves the caller may touch `:workoutPlanId` / `:planId`,
 * but the exercise and log ids in the URL are independent: pinning them to that
 * plan stops a caller from pairing their own plan with someone else's
 * exercise/log id. Responds 404 and returns false when the child row belongs
 * elsewhere.
 */
async function assertExerciseInPlan(req, res) {
    const { exerciseId } = req.params;
    const planId = req.workoutPlan?.id;
    if (!planId || !exerciseId) return false;

    const result = await pool.query(
        'SELECT 1 FROM exercises WHERE id = $1 AND workout_plan_id = $2',
        [exerciseId, planId]
    );
    if (result.rows.length > 0) return true;

    res.status(404).json({ error: 'Not Found', message: 'Exercise not found in this workout plan' });
    return false;
}

async function assertLogInPlan(req, res) {
    const { logId } = req.params;
    const planId = req.workoutPlan?.id;
    if (!planId || !logId) return false;

    const result = await pool.query(
        `SELECT 1
           FROM exercise_logs el
           JOIN exercises e ON e.id = el.exercise_id
          WHERE el.id = $1 AND e.workout_plan_id = $2`,
        [logId, planId]
    );
    if (result.rows.length > 0) return true;

    res.status(404).json({ error: 'Not Found', message: 'Log not found in this workout plan' });
    return false;
}

/**
 * Create workout plan with exercises
 */
exports.createWorkoutPlan = async (req, res) => {
    try {
        const { traineeId, coachId, name, description, scheduledDate, exercises } = req.body;

        if (!traineeId || !coachId || !name || !exercises || exercises.length === 0) {
            return res.status(400).json({
                error: 'Bad Request',
                message: 'Missing required fields: traineeId, coachId, name, and exercises'
            });
        }

        const { workoutPlan, exercises: insertedExercises } = await Workout.createWithExercises(
            { traineeId, coachId, name, description, scheduledDate },
            exercises
        );

        res.status(201).json({
            id: workoutPlan.id.toString(),
            traineeId: workoutPlan.trainee_id.toString(),
            name: workoutPlan.name,
            description: workoutPlan.description,
            scheduledDate: workoutPlan.scheduled_date,
            status: workoutPlan.status,
            createdAt: workoutPlan.created_at,
            completedAt: workoutPlan.completed_at,
            exercises: insertedExercises.map(ex => ({
                id: ex.id.toString(),
                name: ex.display_name ?? ex.name,
                nameCanonical: ex.name_snapshot ?? ex.name,
                exerciseLibraryId: ex.exercise_library_id ?? null,
                sets: ex.sets,
                reps: ex.reps,
                targetWeight: parseFloat(ex.target_weight),
                weightUnit: ex.weight_unit,
                restTime: ex.rest_time,
                notes: ex.notes,
                order: ex.exercise_order,
                rpe: ex.rpe,
                rir: ex.rir,
                trackRpe: ex.track_rpe,
                trackRir: ex.track_rir,
                isCardio: ex.is_cardio,
                isUnilateral: ex.is_unilateral ?? false,
                repsLeft: ex.reps_left ?? null,
                repsRight: ex.reps_right ?? null,
                targetDistance: ex.target_distance,
                targetDuration: ex.target_duration
            }))
        });

        // Notify Trainee (only if not assigning to self)
        if (String(traineeId) !== String(coachId)) {
            const coachResult = await require('../config/database').query('SELECT name FROM users WHERE id = $1', [coachId]);
            const coachName = coachResult.rows[0]?.name || 'Coach';

            const params = JSON.stringify({ name: coachName, workoutName: workoutPlan.name });

            await NotificationController.createNotification(
                workoutPlan.trainee_id,
                params,
                params,
                'workout_assigned',
                workoutPlan.id,
                true // sendPush = true for workout assignments
            );
        }
    } catch (err) {
        console.error('Create workout plan error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};

/**
 * Create a shared Co-Op workout plan (generates plan for both users)
 */
exports.createSharedWorkoutSession = async (req, res) => {
    try {
        const { traineeId, coachId, name, description, scheduledDate, exercises } = req.body;

        if (!traineeId || !coachId || !name || !exercises || exercises.length === 0) {
            return res.status(400).json({
                error: 'Bad Request',
                message: 'Missing required fields: traineeId, coachId, name, and exercises'
            });
        }

        const { sharedSessionId, plans, allExercises } = await Workout.createSharedWithExercises(
            { traineeId, coachId, name, description, scheduledDate },
            exercises
        );

        res.status(201).json({
            message: 'Shared Co-Op Session created successfully!',
            sharedSessionId,
            plans: plans.map(p => ({ id: p.id, trainee_id: p.trainee_id, shared_session_id: p.shared_session_id }))
        });

        // Notify Trainee (if different from coach)
        if (String(traineeId) !== String(coachId)) {
            const coachResult = await require('../config/database').query('SELECT name FROM users WHERE id = $1', [coachId]);
            const coachName = coachResult.rows[0]?.name || 'Coach';

            const params = JSON.stringify({ name: coachName, workoutName: name, kind: 'coop' });

            await NotificationController.createNotification(
                traineeId,
                params,
                params,
                'workout_assigned',
                plans.find(p => String(p.trainee_id) === String(traineeId))?.id,
                true // sendPush
            );
        }
    } catch (err) {
        console.error('Create shared workout session error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};

/**
 * Get full shared session by shared Session ID
 */
exports.getSharedSessionById = async (req, res) => {
    try {
        const { sharedSessionId } = req.params;

        // Find all workout plans in this shared session
        const plansResult = await require('../config/database').query(
            `SELECT wp.*, u.name as trainee_name 
             FROM workout_plans wp 
             JOIN users u ON wp.trainee_id = u.id 
             WHERE wp.shared_session_id = $1`,
            [sharedSessionId]
        );

        if (plansResult.rows.length === 0) {
            return res.status(404).json({ error: 'Not Found', message: 'Shared session not found' });
        }

        const plans = [];

        // For each plan, fetch logic equivalent to findByIdWithExercises and attach logs
        for (const planRow of plansResult.rows) {
            const workout = await Workout.findByIdWithExercises(planRow.id, exerciseLocale(req));
            if (workout) {
                // Attach logs
                for (const ex of workout.exercises) {
                    const logsResult = await require('../config/database').query(
                        `SELECT el.* 
                         FROM exercise_logs el 
                         WHERE el.exercise_id = $1 
                         ORDER BY el.set_number ASC`,
                        [ex.id]
                    );
                    ex.logs = logsResult.rows.map(log => ({
                        id: log.id.toString(),
                        exerciseId: log.exercise_id,
                        setNumber: log.set_number,
                        repsCompleted: log.reps_completed,
                        repsLeft: log.reps_left ?? null,
                        repsRight: log.reps_right ?? null,
                        weightUsed: parseFloat(log.weight_used),
                        weightUnit: log.weight_unit,
                        notes: log.notes,
                        rpe: log.rpe,
                        rir: log.rir,
                        distance: log.distance,
                        duration: log.duration,
                        calories: log.calories,
                        completed: log.completed,
                        completedAt: log.completed_at
                    }));
                }

                plans.push({
                    id: workout.id.toString(),
                    traineeId: workout.trainee_id.toString(),
                    traineeName: planRow.trainee_name,
                    coachId: workout.coach_id.toString(),
                    sharedSessionId: workout.shared_session_id,
                    name: workout.name,
                    description: workout.description,
                    scheduledDate: workout.scheduled_date,
                    status: workout.status,
                    createdAt: workout.created_at,
                    startedAt: workout.started_at,
                    completedAt: workout.completed_at,
                    exercises: workout.exercises.map(ex => ({
                        id: ex.id.toString(),
                        name: ex.display_name ?? ex.name,
                        nameCanonical: ex.name_snapshot ?? ex.name,
                        exerciseLibraryId: ex.exercise_library_id ?? null,
                        sets: ex.sets,
                        reps: ex.reps,
                        targetWeight: parseFloat(ex.target_weight),
                        weightUnit: ex.weight_unit,
                        restTime: ex.rest_time,
                        notes: ex.notes,
                        order: ex.exercise_order,
                        rpe: ex.rpe,
                        rir: ex.rir,
                        trackRpe: ex.track_rpe !== undefined ? ex.track_rpe : (ex.rpe != null),
                        trackRir: ex.track_rir !== undefined ? ex.track_rir : (ex.rir != null),
                        isCardio: ex.is_cardio,
                        isUnilateral: ex.is_unilateral ?? false,
                        repsLeft: ex.reps_left ?? null,
                        repsRight: ex.reps_right ?? null,
                        targetDistance: parseFloat(ex.target_distance),
                        targetDuration: parseFloat(ex.target_duration),
                        logs: ex.logs
                    }))
                });
            }
        }

        res.json({ sharedSessionId, plans });
    } catch (err) {
        console.error('Get shared session error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};

/**
 * Get workout plan by ID
 */
exports.getWorkoutPlanById = async (req, res) => {
    try {
        const workout = await Workout.findByIdWithExercises(req.params.workoutPlanId, exerciseLocale(req));

        if (!workout) {
            return res.status(404).json({ error: 'Not Found', message: 'Workout plan not found' });
        }

        // Fetch logs for all exercises
        const logsResult = await require('../config/database').query(
            `SELECT el.* 
             FROM exercise_logs el 
             JOIN exercises e ON el.exercise_id = e.id 
             WHERE e.workout_plan_id = $1 
             ORDER BY el.set_number ASC`,
            [workout.id]
        );
        const allLogs = logsResult.rows;

        // Attach logs to the root or inside the exercises
        // The frontend expects `workout.logs` flat array for `currentWorkout.logs` OR `ex.logs`
        // The sheet header names whose routine is open ("Para: <trainee>" / "Tu
        // rutina"), and a coach reaching it from the agenda only carries the plan
        // id, so the names travel with the detail instead of another round-trip.
        const peopleResult = await require('../config/database').query(
            `SELECT (SELECT name FROM users WHERE id = $1) AS trainee_name,
                    (SELECT name FROM users WHERE id = $2) AS coach_name`,
            [workout.trainee_id, workout.coach_id]
        );

        // Series de aproximación: derived from the prescription and the trainee's
        // own history (one batch query for the whole plan). Additive and best
        // effort — a failure here must never keep the session sheet from
        // loading, so the field simply falls back to null for every exercise.
        let rampUps = workout.exercises.map(() => null);
        try {
            const historyNames = workout.exercises.flatMap(ex => [ex.name, ex.display_name, ex.name_snapshot]);
            const historyRows = await Workout.getProgressionBatch(
                workout.trainee_id,
                historyNames,
                exerciseLocale(req)
            );
            rampUps = buildRampUps(workout.exercises, groupHistoryRows(historyRows));
        } catch (rampError) {
            console.error('Ramp-up suggestion error:', rampError);
        }

        res.json({
            id: workout.id.toString(),
            traineeId: workout.trainee_id.toString(),
            coachId: workout.coach_id?.toString(),
            traineeName: peopleResult.rows[0]?.trainee_name || null,
            coachName: peopleResult.rows[0]?.coach_name || null,
            is_shared: workout.is_shared || null,
            shared_session_id: workout.shared_session_id,
            name: workout.name,
            description: workout.description,
            scheduledDate: workout.scheduled_date,
            status: workout.status,
            createdAt: workout.created_at,
            startedAt: workout.started_at,
            completedAt: workout.completed_at,
            logs: allLogs, // Feed it directly to root for legacy UI logic
            exercises: workout.exercises.map((ex, index) => ({
                id: ex.id.toString(),
                name: ex.display_name ?? ex.name,
                nameCanonical: ex.name_snapshot ?? ex.name,
                exerciseLibraryId: ex.exercise_library_id ?? null,
                sets: ex.sets,
                reps: ex.reps,
                targetWeight: parseFloat(ex.target_weight),
                weightUnit: ex.weight_unit,
                restTime: ex.rest_time,
                notes: ex.notes,
                order: ex.exercise_order,
                rpe: ex.rpe,
                rir: ex.rir,
                trackRpe: ex.track_rpe !== undefined ? ex.track_rpe : (ex.rpe != null),
                trackRir: ex.track_rir !== undefined ? ex.track_rir : (ex.rir != null),
                isCardio: ex.is_cardio,
                isUnilateral: ex.is_unilateral ?? false,
                repsLeft: ex.reps_left ?? null,
                repsRight: ex.reps_right ?? null,
                targetDistance: ex.target_distance,
                targetDuration: ex.target_duration,
                // Warm-up ramp suggestion (never persisted; `null` when there is
                // nothing to suggest). Purely additive field for the clients.
                rampUp: rampUps[index] ?? null,
                logs: allLogs
                    .filter(l => l.exercise_id === ex.id)
                    .map(log => ({
                        id: log.id.toString(),
                        exerciseId: log.exercise_id,
                        setNumber: log.set_number,
                        repsCompleted: log.reps_completed,
                        repsLeft: log.reps_left ?? null,
                        repsRight: log.reps_right ?? null,
                        weightUsed: parseFloat(log.weight_used),
                        weightUnit: log.weight_unit,
                        notes: log.notes,
                        rpe: log.rpe,
                        rir: log.rir,
                        distance: log.distance,
                        duration: log.duration,
                        calories: log.calories,
                        completed: log.completed,
                        completedAt: log.completed_at
                    }))
            }))
        });
    } catch (err) {
        console.error('Get workout plan error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};

/**
 * Get all workout plans for a trainee
 */
exports.getTraineeWorkoutPlans = async (req, res) => {
    try {
        const workouts = await Workout.findByTraineeId(req.params.traineeId);

        // Load exercises for each workout plan
        const workoutsWithExercises = await Promise.all(
            workouts.map(async (wp) => {
                const exercises = await Workout.getExercises(wp.id, exerciseLocale(req));
                return {
                    id: wp.id.toString(),
                    name: wp.name,
                    description: wp.description,
                    scheduledDate: wp.scheduled_date,
                    status: wp.status,
                    coach_id: wp.coach_id,
                    coachName: wp.coach_name,
                    is_shared: wp.is_shared,
                    sharedSessionId: wp.shared_session_id,
                    partnerName: wp.partner_name,
                    createdAt: wp.created_at,
                    completedAt: wp.completed_at,
                    exercises: exercises.map(ex => ({
                        id: ex.id.toString(),
                        name: ex.display_name ?? ex.name,
                        nameCanonical: ex.name_snapshot ?? ex.name,
                        exerciseLibraryId: ex.exercise_library_id ?? null,
                        sets: ex.sets,
                        reps: ex.reps,
                        targetWeight: parseFloat(ex.target_weight),
                        weightUnit: ex.weight_unit,
                        restTime: ex.rest_time,
                        notes: ex.notes,
                        order: ex.exercise_order,
                        rpe: ex.rpe,
                        rir: ex.rir,
                        trackRpe: ex.track_rpe !== undefined ? ex.track_rpe : (ex.rpe != null),
                        trackRir: ex.track_rir !== undefined ? ex.track_rir : (ex.rir != null),
                        isCardio: ex.is_cardio,
                        isUnilateral: ex.is_unilateral ?? false,
                        repsLeft: ex.reps_left ?? null,
                        repsRight: ex.reps_right ?? null,
                        targetDistance: ex.target_distance,
                        targetDuration: ex.target_duration
                    }))
                };
            })
        );

        res.json({
            workoutPlans: workoutsWithExercises
        });
    } catch (err) {
        console.error('Get trainee workouts error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};

/**
 * Update workout plan
 *
 * Two shapes are accepted:
 *   - `{ name, description, scheduledDate }`            → header only (legacy)
 *   - `{ name, description, scheduledDate, exercises }` → header + the whole
 *     prescription, used by the coach "edit assigned workout" flow.
 *     Each exercise may carry the `id` of the row it came from: those are
 *     updated in place (their logged sets survive), rows without an id are
 *     inserted and only the ids missing from the payload are deleted. Payloads
 *     without ids keep the old wipe-and-recreate behaviour.
 *     Ownership and the completed-plan guard live in
 *     `middleware/plan-access.js`.
 */
exports.updateWorkoutPlan = async (req, res) => {
    try {
        const { name, description, scheduledDate, exercises } = req.body;
        const { planId, workoutPlanId } = req.params;
        const id = req.workoutPlan?.id ?? (planId || workoutPlanId);

        if (exercises !== undefined) {
            if (!Array.isArray(exercises) || exercises.length === 0) {
                return res.status(400).json({
                    error: 'Bad Request',
                    message: 'exercises must be a non-empty array when provided'
                });
            }
            if (!name || !String(name).trim()) {
                return res.status(400).json({ error: 'Bad Request', message: 'Workout name is required' });
            }

            const workout = await Workout.replaceExercises(
                id,
                {
                    name: String(name).trim(),
                    description: description ?? '',
                    scheduledDate: scheduledDate || null
                },
                exercises
            );

            if (!workout) {
                return res.status(404).json({ error: 'Not Found', message: 'Workout plan not found' });
            }

            return res.json({
                // `deletedLogs` tells the client how many logged sets the save
                // removed (exercises dropped from the list, or sets above the new
                // count), so the success message can be explicit about it.
                deletedLogs: workout.deletedLogs ?? 0,
                workoutPlan: {
                    id: workout.id.toString(),
                    traineeId: workout.trainee_id.toString(),
                    coachId: workout.coach_id?.toString(),
                    name: workout.name,
                    description: workout.description,
                    scheduledDate: workout.scheduled_date,
                    status: workout.status,
                    exercises: workout.exercises.map(ex => ({
                        id: ex.id.toString(),
                        name: ex.display_name ?? ex.name,
                        nameCanonical: ex.name_snapshot ?? ex.name,
                        exerciseLibraryId: ex.exercise_library_id ?? null,
                        sets: ex.sets,
                        reps: ex.reps,
                        targetWeight: parseFloat(ex.target_weight),
                        weightUnit: ex.weight_unit,
                        restTime: ex.rest_time,
                        notes: ex.notes,
                        order: ex.exercise_order,
                        rpe: ex.rpe,
                        rir: ex.rir,
                        trackRpe: ex.track_rpe,
                        trackRir: ex.track_rir,
                        isCardio: ex.is_cardio,
                        isUnilateral: ex.is_unilateral ?? false,
                        repsLeft: ex.reps_left ?? null,
                        repsRight: ex.reps_right ?? null,
                        targetDistance: ex.target_distance,
                        targetDuration: ex.target_duration
                    }))
                }
            });
        }

        const workout = await Workout.update(id, { name, description, scheduledDate });

        if (!workout) {
            return res.status(404).json({ error: 'Not Found', message: 'Workout plan not found' });
        }

        res.json({ workoutPlan: workout });
    } catch (err) {
        console.error('Update workout plan error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};

/**
 * Delete workout plan
 */
exports.deleteWorkoutPlan = async (req, res) => {
    try {
        const workout = await Workout.delete(req.params.workoutPlanId);

        if (!workout) {
            return res.status(404).json({ error: 'Not Found', message: 'Workout plan not found' });
        }

        res.json({ message: 'Workout plan deleted successfully' });
    } catch (err) {
        console.error('Delete workout plan error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};

/**
 * Start workout
 */
exports.startWorkout = async (req, res) => {
    try {
        const workout = await Workout.start(req.params.workoutPlanId);

        if (!workout) {
            return res.status(404).json({ error: 'Not Found', message: 'Workout plan not found' });
        }

        res.json({
            id: workout.id.toString(),
            status: workout.status,
            startedAt: workout.started_at
        });
    } catch (err) {
        console.error('Start workout error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};

/**
 * Complete workout
 */
exports.completeWorkout = async (req, res) => {
    try {
        const workout = await Workout.complete(req.params.workoutPlanId);

        if (!workout) {
            return res.status(404).json({ error: 'Not Found', message: 'Workout plan not found' });
        }

        res.json({
            status: workout.status,
            completedAt: workout.completed_at
        });

        // Notify the other side of the session (see `notifyOnCompletion`).
        await notifyOnCompletion(req.params.workoutPlanId, req.user);
    } catch (err) {
        console.error('Complete workout error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};

/**
 * Tell the right person a session was completed.
 *
 * The trainee normally completes and the coach is told. When a coach completes
 * it on the trainee's behalf — the trainee could not run the session, so the
 * coach typed it in — the notification goes to the *trainee* with its own type,
 * because the coach is the one who did it and there is no author recorded on the
 * set logs. Nobody is notified about their own action.
 */
const notifyOnCompletion = async (workoutId, actor) => {
    try {
        const workout = await Workout.findByIdWithExercises(workoutId);
        if (!workout || workout.coach_id == null) return;

        const coachId = String(workout.coach_id);
        const traineeId = workout.trainee_id != null ? String(workout.trainee_id) : null;
        // A coach's own routine is stored with `trainee_id = coach_id`, and plans
        // written before that column existed have no trainee at all
        // (`sessionOwnerId()` falls back to the coach): nobody else to tell.
        if (traineeId == null || traineeId === coachId) return;

        const actorId = actor?.id != null ? String(actor.id) : null;
        const completedByTrainee = actorId == null || actorId === traineeId;

        const recipients = [workout.coach_id, workout.trainee_id].filter(id => id != null);
        const people = await pool.query('SELECT id, name FROM users WHERE id = ANY($1::int[])', [recipients]);
        const nameOf = (id) => people.rows.find(row => String(row.id) === String(id))?.name;

        // The coach wrote the session: tell the trainee it has been filled in.
        if (!completedByTrainee) {
            const params = JSON.stringify({
                name: nameOf(workout.coach_id) || 'Coach',
                workoutName: workout.name
            });

            await NotificationController.createNotification(
                workout.trainee_id,
                params,
                params,
                'workout_completed_by_coach',
                workout.id,
                true // sendPush = true
            );
            return;
        }

        // The trainee wrote it: the coach hears about it, as before.
        const params = JSON.stringify({
            name: nameOf(workout.trainee_id) || 'Client',
            workoutName: workout.name
        });

        await NotificationController.createNotification(
            workout.coach_id,
            params,
            params,
            'workout_completed',
            workout.id,
            true // sendPush = true (will add config option to disable in future)
        );
    } catch (e) { console.error('Notify on completion error', e); }
};

/**
 * Add exercises to workout plan
 */
exports.addExercises = async (req, res) => {
    try {
        const { exercises } = req.body;
        const { planId } = req.params;

        if (!exercises || exercises.length === 0) {
            return res.status(400).json({ error: 'Bad Request', message: 'At least one exercise is required' });
        }

        const insertedExercises = await Workout.addExercises(planId, exercises);

        res.json({ exercises: insertedExercises });
    } catch (err) {
        console.error('Add exercises error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};

/**
 * Delete exercise from workout plan
 */
exports.deleteExercise = async (req, res) => {
    try {
        if (!(await assertExerciseInPlan(req, res))) return;

        const exercise = await Workout.deleteExercise(req.params.exerciseId);

        if (!exercise) {
            return res.status(404).json({ error: 'Not Found', message: 'Exercise not found' });
        }

        res.json({ message: 'Exercise deleted successfully' });
    } catch (err) {
        console.error('Delete exercise error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};

/**
 * Update exercise details (notes)
 */
exports.updateExercise = async (req, res) => {
    try {
        const { notes, trackRpe, trackRir, track_rpe, track_rir } = req.body;
        const { planId, exerciseId } = req.params;
        const role = req.user?.role?.toLowerCase();
        const userId = req.user?.id;

        if (!userId || !['admin', 'coach', 'trainee'].includes(role)) {
            return res.status(403).json({ error: 'Forbidden', message: 'A valid account is required to update exercise details.' });
        }

        const update = {};
        if (Object.prototype.hasOwnProperty.call(req.body, 'notes')) update.notes = notes;
        if (trackRpe !== undefined || track_rpe !== undefined) update.trackRpe = trackRpe ?? track_rpe;
        if (trackRir !== undefined || track_rir !== undefined) update.trackRir = trackRir ?? track_rir;

        if (Object.keys(update).length === 0) {
            return res.status(400).json({ error: 'Bad Request', message: 'No supported exercise fields were provided.' });
        }

        const exercise = await Workout.updateExercise(exerciseId, planId, { userId, role }, update);

        if (!exercise) {
            return res.status(404).json({ error: 'Not Found', message: 'Exercise not found in a workout you can access.' });
        }

        res.json({ exercise });
    } catch (err) {
        console.error('Update exercise error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};

/**
 * Log exercise set
 */
exports.logExerciseSet = async (req, res) => {
    try {
        // `rir` may carry the failure sentinel (-1): the INTEGER column stores
        // it as-is and returns it unchanged, so it is forwarded without clamping.
        const { setNumber, repsCompleted, repsLeft, repsRight, weightUsed, weightUnit, notes, rpe, rir, distance, duration, calories, completed } = req.body;
        const { workoutPlanId, exerciseId } = req.params;

        // The set number is the identity of the row (one log per exercise+set),
        // so it has to be a real series number. Values above `exercise.sets` stay
        // valid: logging an extra set is a feature, not an error.
        const setNumberValue = Number(setNumber);
        if (!Number.isInteger(setNumberValue) || setNumberValue < 1 || setNumberValue > 999) {
            return res.status(400).json({
                error: 'Bad Request',
                message: 'setNumber must be a positive integer (extra sets above the prescription are allowed).'
            });
        }

        if (!(await assertExerciseInPlan(req, res))) return;

        const log = await Workout.logExerciseSet(workoutPlanId, exerciseId, {
            setNumber: setNumberValue,
            repsCompleted,
            repsLeft,
            repsRight,
            weightUsed,
            weightUnit,
            notes,
            rpe,
            rir,
            distance,
            duration,
            calories,
            completed
        });

        res.status(201).json({
            id: log.id.toString(),
            workoutPlanId: log.workout_plan_id ? log.workout_plan_id.toString() : undefined,
            exerciseId: log.exercise_id.toString(),
            setNumber: log.set_number,
            repsCompleted: log.reps_completed,
            repsLeft: log.reps_left ?? null,
            repsRight: log.reps_right ?? null,
            weightUsed: parseFloat(log.weight_used),
            weightUnit: log.weight_unit,
            notes: log.notes,
            rpe: log.rpe,
            rir: log.rir,
            distance: log.distance,
            duration: log.duration,
            calories: log.calories,
            completed: log.completed,
            loggedAt: log.logged_at,
            completed: log.completed
        });

        // --- WEBSOCKET BROADCAST LOGIC ---
        // If this workout plan belongs to a shared session, notify other participants
        if (req.io) {
            try {
                // 1. Check if workout has a shared_session_id
                const planResult = await require('../config/database').query(
                    'SELECT shared_session_id FROM workout_plans WHERE id = $1',
                    [workoutPlanId]
                );

                const sharedSessionId = planResult.rows[0]?.shared_session_id;

                if (sharedSessionId) {
                    // 2. Find all OTHER workout plans in this shared session
                    const peersResult = await require('../config/database').query(
                        'SELECT trainee_id FROM workout_plans WHERE shared_session_id = $1 AND id != $2',
                        [sharedSessionId, workoutPlanId]
                    );

                    // 3. Emit event to all peers' private rooms
                    peersResult.rows.forEach(peer => {
                        req.io.to(`user_${peer.trainee_id}`).emit('coop_set_logged', {
                            sharedSessionId,
                            exerciseId: log.exercise_id.toString(),
                            setNumber: log.set_number,
                            repsCompleted: log.reps_completed,
                            repsLeft: log.reps_left ?? null,
                            repsRight: log.reps_right ?? null,
                            weightUsed: parseFloat(log.weight_used),
                            completed: log.completed
                        });
                    });
                }
            } catch (socketErr) {
                console.error("Socket emit error for shared session:", socketErr);
            }
        }
        // ---------------------------------

    } catch (err) {
        console.error('Log exercise error details:', {
            message: err.message,
            code: err.code,
            detail: err.detail,
            table: err.table,
            constraint: err.constraint,
            stack: err.stack
        });
        res.status(500).json({
            error: 'Internal Server Error',
            message: err.message,
            details: err.detail || err.code // Send more info to client for debugging
        });
    }
};

/**
 * Update exercise log
 */
exports.updateExerciseLog = async (req, res) => {
    try {
        if (!(await assertLogInPlan(req, res))) return;

        const { setNumber, repsCompleted, repsLeft, repsRight, weightUsed, weightUnit, notes, rpe, rir, distance, duration, calories, completed } = req.body;
        const { logId } = req.params;

        const log = await Workout.updateExerciseLog(logId, {
            setNumber,
            repsCompleted,
            repsLeft,
            repsRight,
            weightUsed,
            weightUnit,
            notes,
            rpe,
            rir,
            distance,
            duration,
            calories,
            completed
        });

        if (!log) {
            return res.status(404).json({ error: 'Not Found', message: 'Log not found' });
        }

        res.json({
            id: log.id.toString(),
            setNumber: log.set_number,
            repsCompleted: log.reps_completed,
            repsLeft: log.reps_left ?? null,
            repsRight: log.reps_right ?? null,
            weightUsed: parseFloat(log.weight_used),
            weightUnit: log.weight_unit,
            notes: log.notes,
            rpe: log.rpe,
            rir: log.rir,
            distance: log.distance,
            duration: log.duration,
            distance: log.distance,
            duration: log.duration,
            calories: log.calories,
            completed: log.completed,
            loggedAt: log.logged_at
        });

        // --- WEBSOCKET BROADCAST LOGIC ---
        // If this workout plan belongs to a shared session, notify other participants
        if (req.io) {
            try {
                // We need to look up the workoutPlanId since logId only gives us the log and exercise
                const planResult = await require('../config/database').query(
                    `SELECT wp.id as workout_plan_id, wp.shared_session_id 
                     FROM workout_plans wp
                     JOIN exercises e ON wp.id = e.workout_plan_id
                     WHERE e.id = $1`,
                    [log.exercise_id]
                );

                const planRecord = planResult.rows[0];

                if (planRecord && planRecord.shared_session_id) {
                    // 2. Find all OTHER workout plans in this shared session
                    const peersResult = await require('../config/database').query(
                        'SELECT trainee_id FROM workout_plans WHERE shared_session_id = $1 AND id != $2',
                        [planRecord.shared_session_id, planRecord.workout_plan_id]
                    );

                    // 3. Emit event to all peers' private rooms
                    peersResult.rows.forEach(peer => {
                        req.io.to(`user_${peer.trainee_id}`).emit('coop_set_logged', {
                            sharedSessionId: planRecord.shared_session_id,
                            exerciseId: log.exercise_id.toString(),
                            setNumber: log.set_number,
                            repsCompleted: log.reps_completed,
                            repsLeft: log.reps_left ?? null,
                            repsRight: log.reps_right ?? null,
                            weightUsed: parseFloat(log.weight_used),
                            completed: log.completed
                        });
                    });
                }
            } catch (socketErr) {
                console.error("Socket emit error for shared session update:", socketErr);
            }
        }
        // ---------------------------------

    } catch (err) {
        console.error('Update log error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};

/**
 * Get exercise logs
 */
exports.getExerciseLogs = async (req, res) => {
    try {
        if (!(await assertExerciseInPlan(req, res))) return;

        const logs = await Workout.getExerciseLogs(req.params.exerciseId);

        res.json({
            logs: logs.map(log => ({
                id: log.id.toString(),
                setNumber: log.set_number,
                repsCompleted: log.reps_completed,
                repsLeft: log.reps_left ?? null,
                repsRight: log.reps_right ?? null,
                weightUsed: parseFloat(log.weight_used),
                weightUnit: log.weight_unit,
                notes: log.notes,
                rpe: log.rpe,
                rir: log.rir,
                rpe: log.rpe,
                rir: log.rir,
                distance: log.distance,
                duration: log.duration,
                calories: log.calories,
                completed: log.completed,
                loggedAt: log.logged_ated,
                loggedAt: log.logged_at
            }))
        });
    } catch (err) {
        console.error('Get exercise logs error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};

/**
 * Delete exercise log
 */
exports.deleteExerciseLog = async (req, res) => {
    try {
        if (!(await assertLogInPlan(req, res))) return;

        const log = await Workout.deleteExerciseLog(req.params.logId);

        if (!log) {
            return res.status(404).json({ error: 'Not Found', message: 'Log not found' });
        }

        res.json({ message: 'Log deleted successfully' });
    } catch (err) {
        console.error('Delete log error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};
/**
 * Get progression data
 */
exports.getProgression = async (req, res) => {
    try {
        const { userId } = req.params;
        const { exercise } = req.query;

        if (!exercise) {
            return res.status(400).json({ error: 'Bad Request', message: 'Exercise name is required' });
        }

        const logs = await Workout.getProgression(userId, exercise, exerciseLocale(req));

        // Calculate 1RM and format data
        const progression = logs.map(formatProgressionRow);

        res.json({ progression });
    } catch (err) {
        console.error('Get progression error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};

/**
 * Every logged set of one user inside a date window, across all exercises.
 *
 * The summary screen asks once per trainee (and once for the coach) covering
 * the current period *plus* the one it is compared against: `from` is the
 * start of the older period and `to` the end of the newer one. Periods are
 * split on the client because only it knows the viewer's local day.
 */
exports.getProgressionSummary = async (req, res) => {
    try {
        const { userId } = req.params;
        const { from, to } = req.query;

        const fromDate = parseDay(from);
        const toDate = parseDay(to);
        if (!fromDate || !toDate) {
            return res.status(400).json({
                error: 'Bad Request',
                message: 'from and to are required (YYYY-MM-DD)'
            });
        }
        if (fromDate > toDate) {
            return res.status(400).json({
                error: 'Bad Request',
                message: 'from must be on or before to'
            });
        }
        const spanDays = Math.round((toDate - fromDate) / 86400000) + 1;
        if (spanDays > MAX_SUMMARY_SPAN_DAYS) {
            return res.status(400).json({
                error: 'Bad Request',
                message: `Range is limited to ${MAX_SUMMARY_SPAN_DAYS} days`
            });
        }

        const rows = await Workout.getProgressionRange(userId, from, to, exerciseLocale(req));

        res.json({
            sets: rows.map(row => ({
                ...formatProgressionRow(row),
                exercise: row.exercise_name,
                canonicalName: row.canonical_name,
                exerciseLibraryId: row.exercise_library_id ?? null
            }))
        });
    } catch (err) {
        console.error('Get progression summary error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};

/**
 * Get unique exercises for a user
 */
exports.getUniqueExercises = async (req, res) => {
    try {
        const { userId } = req.params;
        const exercises = await Workout.getUniqueExercises(userId, exerciseLocale(req));
        res.json({ exercises });
    } catch (err) {
        console.error('Get unique exercises error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};
