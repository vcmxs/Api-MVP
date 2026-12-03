// routes/workout.routes.js
const express = require('express');
const workoutController = require('../controllers/workout.controller');
const { requireActiveSubscription, authenticateToken } = require('../middleware/auth');
const { loadWorkoutPlan, requireSessionOwner } = require('../middleware/plan-access');
const { requireUserAccess } = require('../middleware/user-access');

const router = express.Router();

// Every workout-plan route is private: plan ids are sequential integers, so an
// anonymous request could otherwise read or overwrite another trainee's plan.
// `loadWorkoutPlan` additionally checks the caller is that plan's trainee, its
// coach or an admin. Reading is broader than writing: `requireSessionOwner`
// restricts the session itself (start, complete, set logs) to the trainee the
// plan belongs to, so a coach can review a trainee's day but never log or
// complete it on their behalf.

// Workout plan CRUD
router.post('/', requireActiveSubscription, workoutController.createWorkoutPlan);
router.post('/shared', requireActiveSubscription, workoutController.createSharedWorkoutSession);
router.get('/shared/:sharedSessionId', authenticateToken, workoutController.getSharedSessionById);
router.get('/:workoutPlanId', authenticateToken, loadWorkoutPlan(), workoutController.getWorkoutPlanById);
// Completed sessions are history: no edits, no deletions.
router.put('/:workoutPlanId', authenticateToken, loadWorkoutPlan({ blockCompleted: true }), workoutController.updateWorkoutPlan);
router.put('/:planId', requireActiveSubscription, loadWorkoutPlan({ blockCompleted: true }), workoutController.updateWorkoutPlan); // Alternate route
router.delete('/:workoutPlanId', authenticateToken, loadWorkoutPlan({ blockCompleted: true }), workoutController.deleteWorkoutPlan);

// Workout session management — only the trainee who owns the session may run it.
router.post('/:workoutPlanId/start', authenticateToken, loadWorkoutPlan(), requireSessionOwner(), workoutController.startWorkout);
router.post('/:workoutPlanId/complete', authenticateToken, loadWorkoutPlan(), requireSessionOwner(), workoutController.completeWorkout);

// Exercise management
router.post('/:planId/exercises', requireActiveSubscription, loadWorkoutPlan({ blockCompleted: true }), workoutController.addExercises);
router.delete('/:planId/exercises/:exerciseId', requireActiveSubscription, loadWorkoutPlan({ blockCompleted: true }), workoutController.deleteExercise);
router.put('/:planId/exercises/:exerciseId', authenticateToken, loadWorkoutPlan({ blockCompleted: true }), workoutController.updateExercise);

// Exercise logging — owner only, and closed once the session is completed
// (matching the read-only state the sheet shows for a finished session).
router.post('/:workoutPlanId/exercises/:exerciseId/logs', authenticateToken, loadWorkoutPlan({ blockCompleted: true }), requireSessionOwner(), workoutController.logExerciseSet);
router.get('/:workoutPlanId/exercises/:exerciseId/logs', authenticateToken, loadWorkoutPlan(), workoutController.getExerciseLogs);
router.put('/:workoutPlanId/exercises/:exerciseId/logs/:logId', authenticateToken, loadWorkoutPlan({ blockCompleted: true }), requireSessionOwner(), workoutController.updateExerciseLog);
router.delete('/:workoutPlanId/exercises/:exerciseId/logs/:logId', authenticateToken, loadWorkoutPlan({ blockCompleted: true }), requireSessionOwner(), workoutController.deleteExerciseLog);

// Per-user history. These are the only workout-plan routes that name a user
// instead of a plan, so `loadWorkoutPlan` cannot vet them; `requireUserAccess`
// applies the same rule (yourself, an admin, or the coach linked to that
// trainee). Called with the signed-in user's own id by the trainee-side hooks
// and with a trainee's id by the coach views.
router.get('/users/:userId/progression', authenticateToken, requireUserAccess(), workoutController.getProgression);
router.get('/users/:userId/exercises', authenticateToken, requireUserAccess(), workoutController.getUniqueExercises);

module.exports = router;

