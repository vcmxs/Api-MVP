// middleware/plan-access.js
const pool = require('../config/database');

/**
 * A workout plan belongs to one trainee and (usually) one coach. Admins can
 * reach everything; a trainee only their own plans; a coach only the plans they
 * wrote. Coaches linked to the trainee (`coach_trainee`) also count: they
 * already list that trainee's plans and need the detail view for sessions the
 * trainee built on their own.
 */
function canAccessPlan(plan, user) {
    if (!plan || !user) return false;
    const role = String(user.role || '').toLowerCase();
    if (role === 'admin') return true;
    if (plan.trainee_id != null && String(plan.trainee_id) === String(user.id)) return true;
    if (plan.coach_id != null && String(plan.coach_id) === String(user.id)) return true;
    return false;
}

async function isLinkedCoach(user, traineeId) {
    if (!user || String(user.role || '').toLowerCase() !== 'coach' || traineeId == null) return false;
    const result = await pool.query(
        'SELECT 1 FROM coach_trainee WHERE coach_id = $1 AND trainee_id = $2',
        [user.id, traineeId]
    );
    return result.rows.length > 0;
}

const isCompleted = (plan) => String(plan?.status || '').toLowerCase() === 'completed';

/**
 * The account that *executes* a session: whoever trains it. `trainee_id` is the
 * trainee the plan was written for; plans created before that column existed
 * fall back to `coach_id`. A coach logging their own routine keeps working
 * because the builder stores `trainee_id = coach.id` for self-assigned plans.
 */
function sessionOwnerId(plan) {
    if (!plan) return null;
    if (plan.trainee_id != null) return plan.trainee_id;
    if (plan.coach_id != null) return plan.coach_id;
    return null;
}

/**
 * The account that *executes* a session: whoever trained it. Read access is
 * deliberately broader (see `loadWorkoutPlan`), but only this account and its
 * coach may write the session — see `isSessionWriter`.
 */
function isSessionOwner(plan, user) {
    if (!plan || !user || user.id == null) return false;
    const ownerId = sessionOwnerId(plan);
    return ownerId != null && String(ownerId) === String(user.id);
}

/**
 * Write access to the session itself (start, complete, set logs).
 *
 * The trainee runs it, but a trainee is not always able to fill it in — a
 * forgotten phone at the gym, an injury mid-session, a workout done offline and
 * typed up later. Rather than leaving the day empty, the coach responsible for
 * the plan may write it: the plan's author (`coach_id`) or a coach linked to the
 * trainee (`coach_trainee`), i.e. exactly the accounts `loadWorkoutPlan` already
 * lets into the plan. `loadWorkoutPlan` runs first, so an unrelated coach never
 * reaches this check.
 *
 * Admins stay out of it: they have no relationship with the trainee, and
 * fabricating volume under somebody else's name is the thing this rule keeps
 * out. The web sheet warns before writing and tells the coach whose session is
 * being filled in.
 */
async function isSessionWriter(plan, user) {
    if (!plan || !user || user.id == null) return false;
    if (isSessionOwner(plan, user)) return true;
    if (String(user.role || '').toLowerCase() !== 'coach') return false;
    if (canAccessPlan(plan, user)) return true;
    return isLinkedCoach(user, plan.trainee_id);
}

/**
 * Must run after `loadWorkoutPlan` (it reads `req.workoutPlan`). Responds 403
 * when the caller can read the plan but is neither the trainee it belongs to nor
 * their coach.
 */
function requireSessionWriter() {
    return async (req, res, next) => {
        try {
            if (await isSessionWriter(req.workoutPlan, req.user)) return next();

            return res.status(403).json({
                error: 'Forbidden',
                message: 'Only the trainee this session belongs to or their coach can log sets or complete it'
            });
        } catch (err) {
            console.error('Session writer check error:', err);
            return res.status(500).json({ error: 'Internal Server Error', message: err.message });
        }
    };
}

/**
 * Owner-only variant of `requireSessionWriter`, kept for any route that must stay
 * with the trainee alone. The session routes use `requireSessionWriter`, which
 * also admits the coach.
 */
function requireSessionOwner() {
    return (req, res, next) => {
        if (isSessionOwner(req.workoutPlan, req.user)) return next();

        return res.status(403).json({
            error: 'Forbidden',
            message: 'Only the trainee this session belongs to can perform this action'
        });
    };
}

/**
 * Loads the plan named by `:workoutPlanId` / `:planId` and checks the signed-in
 * user may touch it. Must run after `authenticateToken`.
 *
 * Plan ids are sequential integers and the workout routes used to be public, so
 * without this any visitor could read or overwrite another trainee's plan.
 *
 * A completed session is still editable by its trainee and their coach — sets
 * get mistyped, a session is filled in late — so `blockCompleted` is now only
 * used where erasing history must stay impossible (`DELETE /workout-plans/:id`).
 *
 * @param {{ blockCompleted?: boolean }} [options] `blockCompleted` refuses the
 *   request once the trainee finished the session.
 */
function loadWorkoutPlan({ blockCompleted = false } = {}) {
    return async (req, res, next) => {
        try {
            const planId = req.params.workoutPlanId || req.params.planId;
            if (!planId) {
                return res.status(400).json({ error: 'Bad Request', message: 'Workout plan id required' });
            }

            const result = await pool.query(
                'SELECT id, trainee_id, coach_id, shared_session_id, status FROM workout_plans WHERE id = $1',
                [planId]
            );
            const plan = result.rows[0];

            if (!plan) {
                return res.status(404).json({ error: 'Not Found', message: 'Workout plan not found' });
            }

            if (!canAccessPlan(plan, req.user) && !(await isLinkedCoach(req.user, plan.trainee_id))) {
                return res.status(403).json({
                    error: 'Forbidden',
                    message: 'You do not have access to this workout plan'
                });
            }

            if (blockCompleted && isCompleted(plan)) {
                return res.status(409).json({
                    error: 'Conflict',
                    message: 'This workout is already completed and can no longer be modified'
                });
            }

            req.workoutPlan = plan;
            next();
        } catch (err) {
            console.error('Workout plan access check error:', err);
            res.status(500).json({ error: 'Internal Server Error', message: err.message });
        }
    };
}

module.exports = {
    loadWorkoutPlan,
    canAccessPlan,
    isLinkedCoach,
    sessionOwnerId,
    isSessionOwner,
    isSessionWriter,
    requireSessionWriter,
    // Kept for compatibility (and for routes that must stay owner-only); the
    // session routes now use `requireSessionWriter`, which also admits the coach.
    requireSessionOwner
};
