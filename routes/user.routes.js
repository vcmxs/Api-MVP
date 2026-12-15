// routes/user.routes.js
const express = require('express');
const router = express.Router();
const userController = require('../controllers/user.controller');
const moodController = require('../controllers/mood.controller');
const upload = require('../config/upload');
const { authenticateToken } = require('../middleware/auth');
const { requireUserAccess } = require('../middleware/user-access');

// Weight History
router.get('/:userId/weight-history', authenticateToken, userController.getWeightHistory);

// Training days + streak (the trainee's "Rachas" panel). Same rule as the
// history routes: yourself, an admin, or the coach linked to that trainee.
router.get('/:userId/training-days', authenticateToken, requireUserAccess(), userController.getTrainingDays);
router.put('/:userId/training-days', authenticateToken, requireUserAccess(), userController.updateTrainingDays);
router.get('/:userId/streak', authenticateToken, requireUserAccess(), userController.getStreakAttendance);

// Mood check-ins (migrations/025_mood_checkins.sql). Reads follow the same
// audience as training-days; the write itself is self-only, enforced in the
// controller (a coach cannot answer in the trainee's name). The PATCH is the
// coach's per-trainee switch, default OFF.
router.get('/:userId/mood-checkins', authenticateToken, requireUserAccess(), moodController.listCheckins);
router.post('/:userId/mood-checkins', authenticateToken, requireUserAccess(), moodController.createCheckin);
router.patch('/:userId/mood-checkin-enabled', authenticateToken, requireUserAccess(), moodController.setMoodCheckinEnabled);

// User profile routes
router.get('/:userId', userController.getUserById);
router.get('/:userId/profile', userController.getUserProfile);
router.put('/:userId/profile', userController.updateUserProfile);
router.put('/:userId/profile-picture', upload.single('profilePic'), userController.updateProfilePicture);
router.patch('/:userId/language', authenticateToken, userController.updateLanguage);
router.put('/coaches/:coachId/trainees/:traineeId/subscription', userController.updateTraineeSubscription);
router.get('/coaches/:coachId/trainees/:traineeId/history', userController.getCoachTraineeHistory);
router.get('/:userId/notes', authenticateToken, userController.getTraineeNotes);
router.delete('/:userId/account', authenticateToken, userController.deleteOwnAccount);
router.delete('/:userId/connection/:targetId', authenticateToken, userController.removeConnection);

module.exports = router;
