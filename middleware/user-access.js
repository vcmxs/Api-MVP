// middleware/user-access.js
const { isLinkedCoach } = require('./plan-access');

/**
 * Guards the routes that read *a user's whole training history* by `:userId`
 * (`GET /workout-plans/users/:userId/progression` and `.../exercises`).
 *
 * Those two routes are the only workout-plan endpoints that do not name a plan,
 * so `loadWorkoutPlan` cannot vet them. User ids are sequential integers, so
 * without this check any signed-in account could page through every other
 * account's set-by-set history by guessing `1, 2, 3…`.
 *
 * Same rule as a plan (`canAccessPlan`): yourself, an admin, or the coach linked
 * to that trainee in `coach_trainee` — which is exactly the case the dashboard
 * needs, a coach reviewing one of their trainees. A trainee never reads their
 * coach's history through this route, because the link is checked in that one
 * direction only (`coach_id = caller AND trainee_id = :userId`).
 *
 * Must run after `authenticateToken`.
 */
function requireUserAccess(paramName = 'userId') {
    return async (req, res, next) => {
        try {
            const targetId = Number(req.params[paramName]);
            if (!Number.isInteger(targetId) || targetId <= 0) {
                return res.status(400).json({ error: 'Bad Request', message: 'User id required' });
            }

            const requester = req.user;
            if (!requester || requester.id == null) {
                return res.status(401).json({ error: 'Unauthorized', message: 'Authentication token required' });
            }

            if (String(requester.id) === String(targetId)) return next();
            if (String(requester.role || '').toLowerCase() === 'admin') return next();
            if (await isLinkedCoach(requester, targetId)) return next();

            return res.status(403).json({
                error: 'Forbidden',
                message: 'You do not have access to this user\'s training history'
            });
        } catch (err) {
            console.error('User access check error:', err);
            res.status(500).json({ error: 'Internal Server Error', message: err.message });
        }
    };
}

module.exports = { requireUserAccess };
