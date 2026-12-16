// routes/workout.routes.js
const express = require('express');
const workoutController = require('../controllers/workout.controller');
const { requireActiveSubscription, authenticateToken } = require('../middleware/auth');
const { loadWorkoutPlan, requireSessionWriter } = require('../middleware/plan-access');
const { requireUserAccess } = require('../middleware/user-access');

const router = express.Router();

// Every workout-plan route is private: plan ids are sequential integers, so an
// anonymous request could otherwise read or overwrite another trainee's plan.
// `loadWorkoutPlan` additionally checks the caller is that plan's trainee, its
// coach or an admin.
//
// Reading and writing are both open to that group, completed sessions included:
// the trainee (or their coach) fixing a mistyped set, or filling in a session
// that happened offline, is a correction to the record, not a new session.
// `requireSessionWriter` restricts the session actions (start, complete, set
// logs) to the trainee the plan belongs to *or their coach* — a coach writes on
// a trainee's behalf when the trainee cannot. The one write that stays blocked
// once the session is completed is deleting the plan: that erases the history
// instead of correcting it.

// Workout plan CRUD
router.post('/', requireActiveSubscription, workoutController.createWorkoutPlan);
router.post('/shared', requireActiveSubscription, workoutController.createSharedWorkoutSession);
router.get('/shared/:sharedSessionId', authenticateToken, workoutController.getSharedSessionById);
router.get('/:workoutPlanId', authenticateToken, loadWorkoutPlan(), workoutController.getWorkoutPlanById);
// A completed session can still be corrected; only deleting it is closed.
router.put('/:workoutPlanId', authenticateToken, loadWorkoutPlan(), workoutController.updateWorkoutPlan);
router.put('/:planId', requireActiveSubscription, loadWorkoutPlan(), workoutController.updateWorkoutPlan); // Alternate route
router.delete('/:workoutPlanId', authenticateToken, loadWorkoutPlan({ blockCompleted: true }), workoutController.deleteWorkoutPlan);

// Workout session management — the trainee who owns the session, or their coach
// when the trainee cannot run it.
router.post('/:workoutPlanId/start', authenticateToken, loadWorkoutPlan(), requireSessionWriter(), workoutController.startWorkout);
router.post('/:workoutPlanId/complete', authenticateToken, loadWorkoutPlan(), requireSessionWriter(), workoutController.completeWorkout);

// Exercise management
router.post('/:planId/exercises', requireActiveSubscription, loadWorkoutPlan(), workoutController.addExercises);
router.delete('/:planId/exercises/:exerciseId', requireActiveSubscription, loadWorkoutPlan(), workoutController.deleteExercise);
router.put('/:planId/exercises/:exerciseId', authenticateToken, loadWorkoutPlan(), workoutController.updateExercise);

// Exercise logging — owner or their coach, and open after completion so a set
// logged on paper can be typed in later.
router.post('/:workoutPlanId/exercises/:exerciseId/logs', authenticateToken, loadWorkoutPlan(), requireSessionWriter(), workoutController.logExerciseSet);
router.get('/:workoutPlanId/exercises/:exerciseId/logs', authenticateToken, loadWorkoutPlan(), workoutController.getExerciseLogs);
router.put('/:workoutPlanId/exercises/:exerciseId/logs/:logId', authenticateToken, loadWorkoutPlan(), requireSessionWriter(), workoutController.updateExerciseLog);
router.delete('/:workoutPlanId/exercises/:exerciseId/logs/:logId', authenticateToken, loadWorkoutPlan(), requireSessionWriter(), workoutController.deleteExerciseLog);

// Per-user history. These are the only workout-plan routes that name a user
// instead of a plan, so `loadWorkoutPlan` cannot vet them; `requireUserAccess`
// applies the same rule (yourself, an admin, or the coach linked to that
// trainee). Called with the signed-in user's own id by the trainee-side hooks
// and with a trainee's id by the coach views.
router.get('/users/:userId/progression', authenticateToken, requireUserAccess(), workoutController.getProgression);
// Same authorisation as `/progression`, but every exercise in one `from`–`to`
// window: the summary screen expands one client at a time and asks once per
// expanded client, never for the whole roster at load.
router.get('/users/:userId/progression-summary', authenticateToken, requireUserAccess(), workoutController.getProgressionSummary);
router.get('/users/:userId/exercises', authenticateToken, requireUserAccess(), workoutController.getUniqueExercises);

module.exports = router;

