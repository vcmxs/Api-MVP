// controllers/user.controller.js
const User = require('../models/User');
const pool = require('../config/database');
const { linkTraineeToCoach, CoachLinkError } = require('../services/coachLinkService');
const { resolveEffectiveSubscription, resolveEffectiveCoachLink } = require('../utils/subscription');
const { createNotification } = require('./notification.controller');

// Local YYYY-MM-DD (never shifts the day, unlike toISOString on a date-only value)
function toDateOnly(value) {
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return undefined;
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Get user details
 */
exports.getUserById = async (req, res) => {
    try {
        const result = await pool.query(
            'SELECT id, name, email, role, subscription_status, subscription_tier, subscription_start_date, subscription_end_date, referral_code, referred_by, referral_discount_used FROM users WHERE id = $1',
            [req.params.userId]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Not Found', message: 'User not found' });
        }

        const user = result.rows[0];

        // Effective plan: an admin renewal or a lapse is visible on the next read
        // without waiting for the cron or a re-login.
        const subscription = resolveEffectiveSubscription(user);
        user.subscription = subscription;
        user.subscription_expired = subscription.expired;
        user.subscription_days_left = subscription.daysLeft;

        // If trainee, fetch coach subscription status
        if (user.role === 'trainee') {
            const coachSubResult = await pool.query(
                `SELECT subscription_status, subscription_start_date, subscription_end_date, coach_id 
                 FROM coach_trainee 
                 WHERE trainee_id = $1 
                 ORDER BY subscription_end_date DESC NULLS LAST 
                 LIMIT 1`,
                [user.id]
            );
            const coachLink = coachSubResult.rows[0] ?? null;
            if (coachLink) {
                user.coach_subscription_status = coachLink.subscription_status;
                user.coach_subscription_end_date = coachLink.subscription_end_date;
                user.assigned_coach_id = coachLink.coach_id;
            }
            const coachSubscription = resolveEffectiveCoachLink(coachLink);
            user.coachSubscription = coachSubscription;
            user.coach_subscription_expired = coachSubscription.expired;
            user.coach_subscription_days_left = coachSubscription.daysLeft;
        }

        res.json(user);
    } catch (err) {
        console.error('Get user error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};

/**
 * Get coach's trainees
 */
exports.getCoachTrainees = async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT u.id, u.name, u.email, u.gym, u.role, ct.assigned_at, 
                    ct.subscription_status as coach_subscription_status, 
                    ct.subscription_end_date as coach_subscription_end_date
       FROM users u
       INNER JOIN coach_trainee ct ON u.id = ct.trainee_id
       WHERE ct.coach_id = $1
       ORDER BY ct.assigned_at ASC`,
            [req.params.coachId]
        );

        // The roster prints each client's payment state, so the effective flag
        // and countdown travel with the row: the coach list stays right after a
        // lapse or a renewal without the client having to re-derive the rule.
        const now = new Date();
        const trainees = result.rows.map((row) => {
            const link = resolveEffectiveCoachLink(
                {
                    subscription_status: row.coach_subscription_status,
                    subscription_end_date: row.coach_subscription_end_date,
                },
                now
            );
            return {
                ...row,
                coach_subscription_expired: link.expired,
                coach_subscription_days_left: link.daysLeft,
            };
        });

        res.json({ trainees });
    } catch (err) {
        console.error('Get trainees error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};

/**
 * Assign trainee to coach
 */
exports.assignTrainee = async (req, res) => {
    const { coachId } = req.params;
    const { email } = req.body;

    if (!email) {
        return res.status(400).json({
            error: 'Bad Request',
            message: 'Email is required'
        });
    }

    try {
        // Resolve the trainee first: invite links cover the signup path, so the
        // manual flow only has to look the account up by email.
        const trainee = await User.findByEmail(email);

        if (!trainee) {
            return res.status(404).json({
                error: 'Not Found',
                message: 'No user found with that email'
            });
        }

        // Every rule (tier limit, peer-coaching slot, "one active coach") plus the
        // coach_trainee insert and the auto-friendship live in coachLinkService,
        // so this manual path and the invite-link path can never drift apart.
        await linkTraineeToCoach({ coachId, traineeId: trainee.id, trainee });

        res.status(201).json({
            id: trainee.id,
            name: trainee.name,
            email: trainee.email
        });
    } catch (err) {
        if (err instanceof CoachLinkError) {
            return res.status(err.status).json(err.toJSON());
        }
        console.error('Assign trainee error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};

/**
 * Get user profile
 */
exports.getUserProfile = async (req, res) => {
    try {
        const user = await User.findById(req.params.userId);

        if (!user) {
            return res.status(404).json({ error: 'Not Found', message: 'User not found' });
        }

        // Effective plan of the account itself (coach tiers, or the trainee's own
        // users row), same shape the session payload carries. Computed before the
        // trainee block below, which overrides `subscription_start_date` with the
        // coach link's start.
        const subscription = resolveEffectiveSubscription(user);
        user.subscription = subscription;
        user.subscription_expired = subscription.expired;
        user.subscription_days_left = subscription.daysLeft;

        // If user is a trainee, fetch assigned coach AND subscription info
        if (user.role === 'trainee') {
            let coachQuery = `
                SELECT u.id as coach_id, u.name as coach_name, 
                       ct.subscription_status, ct.subscription_end_date, ct.subscription_start_date
                FROM users u 
                INNER JOIN coach_trainee ct ON u.id = ct.coach_id 
                WHERE ct.trainee_id = $1
            `;
            const queryParams = [req.params.userId];

            // DEBUG LOGS
            console.log('getUserProfile - Trainee detected:', user.email);
            console.log('Requester:', req.user ? `${req.user.role} (${req.user.id})` : 'Unauthenticated/No User');

            // If requester is a coach, prioritize THEIR relationship
            // We use optional chaining in case req.user is not set (e.g. public route - though this is protected)
            if (req.user && req.user.role === 'coach') {
                coachQuery += ` AND ct.coach_id = $2`;
                queryParams.push(req.user.id);
                console.log('Filtering by requesting coach ID:', req.user.id);
            } else {
                // Otherwise show latest (for trainee viewing self)
                coachQuery += ` ORDER BY ct.subscription_end_date DESC NULLS LAST LIMIT 1`;
                console.log('Showing latest subscription (Trainee View or Other)');
            }

            const coachResult = await pool.query(coachQuery, queryParams);

            console.log('Coach Result Rows:', coachResult.rows.length);
            const coachLink = coachResult.rows[0] ?? null;
            if (coachLink) {
                console.log('Found Status:', coachLink.subscription_status);
                user.assigned_coach = coachLink.coach_name;
                user.coach_id = coachLink.coach_id;
                user.coach_subscription_status = coachLink.subscription_status;
                user.coach_subscription_end_date = coachLink.subscription_end_date;
                user.subscription_start_date = coachLink.subscription_start_date; // Override default
            }

            // Effective payment state of the coach→trainee link, computed on the
            // server clock so the client only renders it (see utils/subscription).
            const coachSubscription = resolveEffectiveCoachLink(coachLink);
            user.coachSubscription = coachSubscription;
            user.coach_subscription_expired = coachSubscription.expired;
            user.coach_subscription_days_left = coachSubscription.daysLeft;
        }

        res.json(user);
    } catch (err) {
        console.error('Get profile error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};

/**
 * Update user profile
 */
exports.updateUserProfile = async (req, res) => {
    const { userId } = req.params;
    const { name, age, sex, phone, gym, notes, height, weight, username } = req.body;

    // Validate username format
    if (username) {
        const codeRegex = /^[a-zA-Z0-9_]{3,20}$/;
        if (!codeRegex.test(username)) {
            return res.status(400).json({
                error: 'Bad Request',
                message: 'Username must be 3-20 characters long and can only contain letters, numbers, and underscores.'
            });
        }
    }

    try {
        // [MODIFIED] Pass callback or handle inside User model? 
        // We can just add the logging logic here in controller for simplicity if User.updateProfile doesn't support it directly without modification
        // But better to keep business logic encapsulated or just do it here as a side effect.

        // Let's do it here:
        const user = await User.updateProfile(userId, { name, age, sex, phone, gym, notes, height, weight, username });

        if (!user) {
            return res.status(404).json({ error: 'Not Found', message: 'User not found' });
        }

        // [NEW] Log weight if provided AND changed
        if (weight) {
            // Check previous weight to avoid duplicate lots (flatlining the chart)
            // We can check the 'user' object returned above (which is the UPDATED one), 
            // BUT we need the OLD one. 
            // Actually, we can just check the last log in history.
            const lastLog = await pool.query('SELECT weight FROM weight_logs WHERE user_id = $1 ORDER BY logged_at DESC LIMIT 1', [userId]);

            let shouldLog = true;
            if (lastLog.rows.length > 0) {
                const lastWeight = parseFloat(lastLog.rows[0].weight);
                if (Math.abs(lastWeight - parseFloat(weight)) < 0.01) { // Float comparison
                    shouldLog = false;
                }
            }

            if (shouldLog) {
                await pool.query('INSERT INTO weight_logs (user_id, weight) VALUES ($1, $2)', [userId, weight]);
            }
        }

        res.json(user);
    } catch (err) {
        console.error('Update profile error:', err);
        if (err.message === 'Username already taken') {
            return res.status(409).json({ error: 'Conflict', message: 'This username is already taken. Please choose another one.' });
        }
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};

/**
 * Update the user's notification language.
 * Push notifications are rendered server-side, so this must be persisted.
 * Body: { language: 'es' | 'en' }
 */
exports.updateLanguage = async (req, res) => {
    const userId = parseInt(req.params.userId, 10);
    const language = String(req.body?.language || '').toLowerCase();

    if (!Number.isInteger(userId)) {
        return res.status(400).json({ error: 'Bad Request', message: 'Invalid user id' });
    }
    if (language !== 'es' && language !== 'en') {
        return res.status(400).json({ error: 'Bad Request', message: "language must be 'es' or 'en'" });
    }

    const requesterId = Number(req.user?.id);
    const requesterRole = String(req.user?.role || '').toLowerCase();
    if (requesterId !== userId && requesterRole !== 'admin') {
        return res.status(403).json({ error: 'Forbidden', message: 'Not your account' });
    }

    try {
        const result = await pool.query(
            `UPDATE users SET language = $1 WHERE id = $2 RETURNING id, language`,
            [language, userId]
        );

        if (result.rowCount === 0) {
            return res.status(404).json({ error: 'Not Found', message: 'User not found' });
        }

        res.json(result.rows[0]);
    } catch (err) {
        console.error('Update language error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};

/**
 * Update profile picture
 */
exports.updateProfilePicture = async (req, res) => {
    const { userId } = req.params;

    // Check if file was uploaded
    if (!req.file) {
        return res.status(400).json({ error: 'Bad Request', message: 'No image file uploaded' });
    }

    try {
        // Create the URL path for the uploaded file
        const profilePicUrl = `/uploads/profile-pics/${req.file.filename}`;

        const user = await User.updateProfilePicture(userId, profilePicUrl);

        if (!user) {
            return res.status(404).json({ error: 'Not Found', message: 'User not found' });
        }

        res.json(user);
    } catch (err) {
        console.error('Update profile picture error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};



/**
 * Update trainee subscription (Administrative - Coach)
 */
exports.updateTraineeSubscription = async (req, res) => {
    const { coachId, traineeId } = req.params;
    const { durationId, amount, startDate } = req.body;

    console.log('Update Subscription Request Body:', req.body); // DEBUG LOG

    const client = await pool.connect(); // Get a client for transaction

    try {
        await client.query('BEGIN'); // Start Transaction

        // 1. Verify connection and get current subscription status
        const connectionCheck = await client.query(
            'SELECT id, subscription_end_date FROM coach_trainee WHERE coach_id = $1 AND trainee_id = $2',
            [coachId, traineeId]
        );

        if (connectionCheck.rowCount === 0) {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: 'Forbidden', message: 'You are not assigned to this trainee' });
        }

        // 2. Calculate new dates
        const now = new Date();
        let start = new Date();
        let endDate = new Date();

        if (startDate) {
            start = new Date(startDate);
            if (isNaN(start.getTime())) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Bad Request', message: 'Invalid Start Date' });
            }
            endDate = new Date(start);
        } else {
            // Default logic: Extend if active/future, else start now
            const currentEndStr = connectionCheck.rows[0].subscription_end_date;
            const currentEnd = currentEndStr ? new Date(currentEndStr) : null;

            if (currentEnd && currentEnd > now) {
                start = new Date(currentEnd); // Conceptually starts when the old one ends
                endDate = new Date(currentEnd);
            }
            // else start defaults to now()
        }

        // ── Cancel path ──────────────────────────────────────────────────────
        if (durationId === 'cancel') {
            await client.query(
                `UPDATE coach_trainee
                 SET subscription_status = 'cancelled',
                     subscription_end_date = NOW()
                 WHERE coach_id = $1 AND trainee_id = $2`,
                [coachId, traineeId]
            );

            await client.query('COMMIT');

            if (req.io) {
                req.io.to(`user_${traineeId}`).emit('subscription_updated', {
                    status: 'cancelled',
                    subscription_end_date: new Date()
                });
            }

            return res.json({
                message: 'Subscription cancelled successfully',
                status: 'cancelled'
            });
        }

        // ── Extension path ────────────────────────────────────────────────────
        if (durationId === '7days') {
            endDate.setDate(endDate.getDate() + 7);
        } else if (durationId === '15days') {
            endDate.setDate(endDate.getDate() + 15);
        } else if (durationId === '1month') {
            endDate.setMonth(endDate.getMonth() + 1);
        } else {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Bad Request', message: 'Invalid duration' });
        }

        console.log('Calculating Dates:', {
            inputStart: startDate,
            parsedStart: start,
            durationId,
            calculatedEnd: endDate
        }); // DEBUG LOG

        // 3. Update connection table (coach_trainee)
        await client.query(
            `UPDATE coach_trainee
             SET subscription_status = 'active',
                 subscription_start_date = $1,
                 subscription_end_date = $2
             WHERE coach_id = $3 AND trainee_id = $4`,
            [start, endDate, coachId, traineeId]
        );

        // 4. Log Payment History
        await client.query(
            `INSERT INTO coach_payments (coach_id, trainee_id, amount, duration_id, start_date, end_date)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [coachId, traineeId, amount || 0, durationId, start, endDate]
        );

        await client.query('COMMIT'); // Commit Transaction

        // The trainee gets a one-off "monthly payment activated" celebration.
        // The notification row is the flag: the dashboard popup shows it while
        // unread and closing the popup marks it read, so it shows only once.
        // The cancel branch above returns early and never notifies.
        try {
            const [coachRes, linkRes] = await Promise.all([
                pool.query('SELECT name FROM users WHERE id = $1', [coachId]),
                pool.query(
                    'SELECT subscription_end_date FROM coach_trainee WHERE coach_id = $1 AND trainee_id = $2',
                    [coachId, traineeId]
                ),
            ]);
            const storedEnd = linkRes.rows[0]?.subscription_end_date ?? endDate;
            const params = {
                name: coachRes.rows[0]?.name || 'Coach',
                ...(storedEnd ? { date: toDateOnly(storedEnd) } : {}),
            };
            await createNotification(traineeId, JSON.stringify(params), JSON.stringify(params), 'trainee_subscription_activated', null);
        } catch (notifErr) {
            // Notification problems must never undo or fail the activation.
            console.error('[Notifications] Failed to create trainee_subscription_activated:', notifErr.message);
        }

        if (req.io) {
            req.io.to(`user_${traineeId}`).emit('subscription_updated', {
                status: 'active',
                subscription_end_date: endDate
            });
            console.log(`Emitted subscription_updated to user_${traineeId}`);
        }

        res.json({
            message: 'Subscription updated successfully',
            subscription_end_date: endDate,
            status: 'active'
        });

    } catch (err) {
        await client.query('ROLLBACK'); // Rollback on error
        console.error('Update subscription error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    } finally {
        client.release(); // Release client back to pool
    }
};

/**
 * Get coach monthly revenue (current month vs previous month)
 */
exports.getCoachMonthlyRevenue = async (req, res) => {
    const { coachId } = req.params;
    try {
        const result = await pool.query(
            `SELECT
                COALESCE(SUM(CASE WHEN DATE_TRUNC('month', payment_date) = DATE_TRUNC('month', NOW()) THEN amount ELSE 0 END), 0) AS this_month,
                COALESCE(SUM(CASE WHEN DATE_TRUNC('month', payment_date) = DATE_TRUNC('month', NOW() - INTERVAL '1 month') THEN amount ELSE 0 END), 0) AS last_month
             FROM coach_payments
             WHERE coach_id = $1`,
            [coachId]
        );
        const { this_month, last_month } = result.rows[0];
        const thisMonth = parseFloat(this_month);
        const lastMonth = parseFloat(last_month);
        let growthPct = 0;
        if (lastMonth > 0) {
            growthPct = ((thisMonth - lastMonth) / lastMonth) * 100;
        } else if (thisMonth > 0) {
            growthPct = 100;
        }
        res.json({
            revenue: thisMonth.toFixed(0),
            revenueGrowth: growthPct.toFixed(0) + '%',
            revenueDirection: growthPct >= 0 ? 'up' : 'down'
        });
    } catch (err) {
        console.error('Get monthly revenue error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};

/**
 * Blast message — send a notification to all (or selected) trainees of a coach
 * Body: { message: string, traineeIds?: number[] }
 * If traineeIds is omitted / empty, sends to ALL trainees.
 */
exports.blastMessage = async (req, res) => {
    const { coachId } = req.params;
    const { message, traineeIds } = req.body;

    if (!message || !message.trim()) {
        return res.status(400).json({ error: 'Bad Request', message: 'Message is required' });
    }

    // Security: requester must be the coach
    if (req.user.id !== parseInt(coachId)) {
        return res.status(403).json({ error: 'Forbidden', message: 'Not your account' });
    }

    try {
        const { createNotification } = require('./notification.controller');

        // Get all of this coach's trainees
        const traineesResult = await pool.query(
            `SELECT trainee_id FROM coach_trainee WHERE coach_id = $1`,
            [coachId]
        );

        // Filter to specified ids, or use all
        let targets = traineesResult.rows.map(r => r.trainee_id);
        if (traineeIds && traineeIds.length > 0) {
            const allowed = new Set(targets);
            targets = traineeIds.filter(id => allowed.has(id));
        }

        if (targets.length === 0) {
            return res.status(400).json({ error: 'Bad Request', message: 'No trainees to notify' });
        }

        // Get coach name for the title
        const coachResult = await pool.query('SELECT name FROM users WHERE id = $1', [coachId]);
        const coachName = coachResult.rows[0]?.name || 'Your Coach';

        // Send notification to each trainee (non-blocking)
        await Promise.all(
            targets.map(traineeId =>
                createNotification(traineeId, `📢 ${coachName}`, message.trim(), 'blast', null)
            )
        );

        res.json({ message: `Blast sent to ${targets.length} trainee(s)` });
    } catch (err) {
        console.error('Blast message error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};

/**
 * Get Coach-Trainee payment history
 */
exports.getCoachTraineeHistory = async (req, res) => {
    const { coachId, traineeId } = req.params;
    try {
        const result = await pool.query(
            `SELECT * FROM coach_payments 
             WHERE coach_id = $1 AND trainee_id = $2 
             ORDER BY payment_date DESC`,
            [coachId, traineeId]
        );
        res.json(result.rows);
    } catch (err) {
        console.error('Get history error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};

/**
 * Remove coach-trainee connection
 *
 * Can be triggered by the coach (from their trainees list) or by the trainee
 * (from their own settings). Removes the coach_trainee row in either direction,
 * drops the auto-created friendship and notifies both parties.
 */
exports.removeConnection = async (req, res) => {
    const userId = parseInt(req.params.userId, 10);
    const targetId = parseInt(req.params.targetId, 10);

    if (!Number.isInteger(userId) || !Number.isInteger(targetId)) {
        return res.status(400).json({ error: 'Bad Request', message: 'Invalid user ids' });
    }

    // Authorization: only the two parties involved (or an admin) can unlink
    const requesterId = req.user?.id;
    const isParty = requesterId === userId || requesterId === targetId;
    const isAdmin = req.user?.role === 'admin';

    if (!isParty && !isAdmin) {
        return res.status(403).json({ error: 'Forbidden', message: 'Not allowed to remove this connection' });
    }

    console.log('Remove Connection Request (Params):', { userId, targetId, requesterId });

    let client;
    let coachId, traineeId, coachName, traineeName;

    try {
        client = await pool.connect();
        await client.query('BEGIN');

        // Perform deletion matching either combination (coach -> trainee or trainee -> coach)
        const result = await client.query(
            `DELETE FROM coach_trainee 
             WHERE (coach_id = $1 AND trainee_id = $2) 
                OR (coach_id = $2 AND trainee_id = $1)
             RETURNING coach_id, trainee_id`,
            [userId, targetId]
        );

        if (result.rowCount === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Not Found', message: 'Connection not found' });
        }

        coachId = result.rows[0].coach_id;
        traineeId = result.rows[0].trainee_id;

        // Names are needed for the notifications (and for the client to update its state)
        const names = await client.query(
            'SELECT id, name FROM users WHERE id = ANY($1::int[])',
            [[coachId, traineeId]]
        );
        coachName = names.rows.find((row) => Number(row.id) === Number(coachId))?.name || 'Coach';
        traineeName = names.rows.find((row) => Number(row.id) === Number(traineeId))?.name || 'Client';

        // Drop the friendship auto-created by linkTraineeToCoach.
        // Secondary feature: never fail the unlink because of it.
        try {
            await client.query(
                `DELETE FROM friendships
                 WHERE user_id_1 = $1 AND user_id_2 = $2
                   AND status = 'accepted' AND action_user_id = $3`,
                [Math.min(coachId, traineeId), Math.max(coachId, traineeId), coachId]
            );
        } catch (friendErr) {
            console.error('Friendship cleanup skipped:', friendErr.message);
        }

        await client.query('COMMIT');
    } catch (err) {
        if (client) {
            try { await client.query('ROLLBACK'); } catch (_) { /* ignore */ }
        }
        console.error('Remove connection error:', err);
        return res.status(500).json({ error: 'Internal Server Error', message: err.message });
    } finally {
        if (client) client.release();
    }

    // Notify both sides. Params are stored as JSON so the web/mobile clients
    // can localize the copy with their own templates.
    try {
        const { createNotification } = require('./notification.controller');

        await Promise.all([
            createNotification(
                coachId,
                JSON.stringify({ name: traineeName }),
                JSON.stringify({ name: traineeName }),
                'trainee_unlinked',
                traineeId
            ),
            createNotification(
                traineeId,
                JSON.stringify({ name: coachName }),
                JSON.stringify({ name: coachName }),
                'coach_unlinked',
                coachId
            )
        ]);
    } catch (notifErr) {
        console.error('Unlink notification error:', notifErr.message);
    }

    res.json({
        success: true,
        message: 'Connection removed successfully',
        coachId,
        coachName,
        traineeId,
        traineeName,
        unlinkedBy: requesterId === coachId ? 'coach' : requesterId === traineeId ? 'trainee' : 'admin'
    });
};

/**
 * Get all exercise log notes for a trainee (coach view)
 */
exports.getTraineeNotes = async (req, res) => {
    const { userId } = req.params;
    try {
        const result = await pool.query(
            `SELECT el.notes, el.completed_at AS created_at, e.name AS exercise_name, wp.name AS workout_name, wp.scheduled_date
             FROM exercise_logs el
             JOIN exercises e ON el.exercise_id = e.id
             JOIN workout_plans wp ON e.workout_plan_id = wp.id
             WHERE wp.trainee_id = $1 AND el.notes IS NOT NULL AND TRIM(el.notes) <> ''
             ORDER BY el.completed_at DESC
             LIMIT 100`,
            [userId]
        );
        res.json(result.rows);
    } catch (err) {
        console.error('Get trainee notes error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};

/**
 * Delete own account (authenticated user)
 */
exports.deleteOwnAccount = async (req, res) => {
    const { userId } = req.params;

    try {
        // Security: Verify user is deleting their own account
        if (req.user.id !== parseInt(userId)) {
            return res.status(403).json({
                error: 'Forbidden',
                message: 'You can only delete your own account'
            });
        }

        // Check if user exists
        const userCheck = await pool.query('SELECT id, name FROM users WHERE id = $1', [userId]);
        if (userCheck.rows.length === 0) {
            return res.status(404).json({ error: 'Not Found', message: 'User not found' });
        }

        // Delete user (cascade will handle related data: workouts, logs, coach_trainee)
        await pool.query('DELETE FROM users WHERE id = $1', [userId]);

        res.json({ message: 'Account deleted successfully' });
    } catch (err) {
        console.error('Delete own account error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};


/**
 * Get weight history
 */
exports.getWeightHistory = async (req, res) => {
    try {
        const { userId } = req.params;
        // Verify access (self or coach) - simpler for now:
        if (req.user.id !== parseInt(userId) && req.user.role !== 'coach' && req.user.role !== 'admin') {
            return res.status(403).json({ message: 'Access denied' });
        }

        const result = await pool.query(
            'SELECT weight, logged_at FROM weight_logs WHERE user_id = $1 ORDER BY logged_at ASC',
            [userId]
        );
        res.json(result.rows);
    } catch (err) {
        console.error('Get weight history error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};

// ── Training days + streak (the trainee's "Rachas" panel) ───────────────────
//
// `users.training_days` holds ISO weekdays — 1 = Monday … 7 = Sunday — added by
// migrations/021_training_days.sql. A day that is *not* in the list is a rest
// day: the streak walk skips it instead of breaking on it, which is the whole
// point (a Mon/Wed/Fri plan would otherwise reset every Tuesday).
//
// The walk lives in `frontend/lib/streaks.ts` so the panel can preview the
// streak while the trainee toggles days, before anything is saved. These
// endpoints only persist the selection and hand over the days that have
// attendance; the dates are already expressed in the caller's timezone so the
// client never converts a timestamp twice.

const DEFAULT_TRAINING_DAYS = [1, 2, 3, 4, 5, 6];
const STREAK_DEFAULT_DAYS = 120;
const STREAK_MAX_DAYS = 400;
/** Postgres reports an unknown timezone name with this SQLSTATE. */
const INVALID_TIME_ZONE_SQLSTATE = '22023';

/** Sorted, de-duplicated 1…7 array — or null when the payload is not one. */
function normalizeTrainingDays(input) {
    if (!Array.isArray(input)) return null;
    const days = new Set();
    for (const value of input) {
        const day = Number(value);
        if (!Number.isInteger(day) || day < 1 || day > 7) return null;
        days.add(day);
    }
    return [...days].sort((a, b) => a - b);
}

/**
 * Timezone the attendance dates are bucketed in, or null when unusable.
 * `AT TIME ZONE` takes this as a value, but keeping the character set tight
 * means a hostile `tz` can never look like SQL and an unknown name fails with
 * 22023 instead of reaching the parser at all.
 */
function timeZoneOf(req) {
    const tz = String(req.query?.tz || 'UTC');
    if (!/^[A-Za-z0-9_+\/-]{1,64}$/.test(tz)) return null;
    return tz;
}

function parseDayWindow(value) {
    const days = Number.parseInt(value, 10);
    if (!Number.isFinite(days)) return STREAK_DEFAULT_DAYS;
    return Math.min(STREAK_MAX_DAYS, Math.max(7, days));
}

async function readTrainingDays(userId) {
    const result = await pool.query(
        'SELECT training_days FROM users WHERE id = $1',
        [userId]
    );
    if (result.rows.length === 0) return null;
    const raw = result.rows[0].training_days;
    const days = normalizeTrainingDays(Array.isArray(raw) ? raw : DEFAULT_TRAINING_DAYS);
    return days && days.length > 0 ? days : DEFAULT_TRAINING_DAYS;
}

/**
 * GET /users/:userId/training-days
 * → { userId, trainingDays: [1, 2, 3, 4, 5, 6] }
 */
exports.getTrainingDays = async (req, res) => {
    const userId = Number.parseInt(req.params.userId, 10);
    if (!Number.isInteger(userId)) {
        return res.status(400).json({ error: 'Bad Request', message: 'Invalid user id' });
    }

    try {
        const trainingDays = await readTrainingDays(userId);
        if (!trainingDays) {
            return res.status(404).json({ error: 'Not Found', message: 'User not found' });
        }
        res.json({ userId, trainingDays });
    } catch (err) {
        console.error('Get training days error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};

/**
 * PUT /users/:userId/training-days
 * Body: { trainingDays: number[] }  — ISO weekdays, 1 = Monday … 7 = Sunday.
 *
 * At least one day must stay selected: with none, every day would be a rest day
 * and the streak would be unbounded. The selection is de-duplicated and sorted
 * before it is stored so the panel always reads the same order back.
 */
exports.updateTrainingDays = async (req, res) => {
    const userId = Number.parseInt(req.params.userId, 10);
    if (!Number.isInteger(userId)) {
        return res.status(400).json({ error: 'Bad Request', message: 'Invalid user id' });
    }

    const trainingDays = normalizeTrainingDays(req.body?.trainingDays);
    if (!trainingDays) {
        return res.status(400).json({
            error: 'Bad Request',
            message: 'trainingDays must be an array of ISO weekdays (1 = Monday … 7 = Sunday)'
        });
    }
    if (trainingDays.length === 0) {
        return res.status(400).json({
            error: 'Bad Request',
            message: 'Select at least one training day'
        });
    }

    try {
        const result = await pool.query(
            `UPDATE users SET training_days = $1::smallint[] WHERE id = $2
             RETURNING id, training_days`,
            [trainingDays, userId]
        );

        if (result.rowCount === 0) {
            return res.status(404).json({ error: 'Not Found', message: 'User not found' });
        }

        res.json({
            userId: result.rows[0].id,
            trainingDays: normalizeTrainingDays(result.rows[0].training_days) ?? trainingDays
        });
    } catch (err) {
        console.error('Update training days error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};

/**
 * GET /users/:userId/streak?days=120&tz=America/Caracas
 * → { userId, trainingDays, trainedDates: ['2026-12-08', …], days }
 *
 * `trainedDates` is every day inside the window with attendance, where
 * attendance is the union of:
 *
 *   1. a workout plan the trainee marked completed (`workout_plans.completed_at`)
 *   2. at least one set logged that day (`exercise_logs.completed_at`)
 *
 * The union matters: a session the trainee never ticked "complete" still counts,
 * and `DISTINCT` collapses the overlap so a day is never counted twice. Without
 * this, the streak would disagree with what the trainee actually did.
 *
 * `completed_at` is `timestamp without time zone` holding UTC (db.js pins every
 * session to UTC), so it has to be converted with the caller's zone before it is
 * truncated to a date: a 22:00 session in UTC-4 is already the next UTC day, and
 * crediting it to tomorrow would move the streak by a day — the same failure
 * `parseSetDate` closed for the Progression chart.
 */
exports.getStreakAttendance = async (req, res) => {
    const userId = Number.parseInt(req.params.userId, 10);
    if (!Number.isInteger(userId)) {
        return res.status(400).json({ error: 'Bad Request', message: 'Invalid user id' });
    }

    const timeZone = timeZoneOf(req);
    if (!timeZone) {
        return res.status(400).json({ error: 'Bad Request', message: 'Invalid timezone' });
    }
    const days = parseDayWindow(req.query?.days);

    try {
        const [trainingDays, attendance] = await Promise.all([
            readTrainingDays(userId),
            pool.query(
                `WITH trained AS (
                    SELECT DISTINCT (wp.completed_at AT TIME ZONE $2)::date AS day
                      FROM workout_plans wp
                     WHERE wp.trainee_id = $1
                       AND wp.completed_at IS NOT NULL
                       AND (wp.completed_at AT TIME ZONE $2)::date
                           BETWEEN (CURRENT_TIMESTAMP AT TIME ZONE $2)::date - ($3::int - 1)
                               AND (CURRENT_TIMESTAMP AT TIME ZONE $2)::date
                    UNION
                    SELECT DISTINCT (el.completed_at AT TIME ZONE $2)::date
                      FROM exercise_logs el
                      JOIN workout_plans wp ON wp.id = el.workout_plan_id
                     WHERE wp.trainee_id = $1
                       AND el.completed_at IS NOT NULL
                       AND (el.completed_at AT TIME ZONE $2)::date
                           BETWEEN (CURRENT_TIMESTAMP AT TIME ZONE $2)::date - ($3::int - 1)
                               AND (CURRENT_TIMESTAMP AT TIME ZONE $2)::date
                 )
                 SELECT to_char(day, 'YYYY-MM-DD') AS day FROM trained ORDER BY day`,
                [userId, timeZone, days]
            )
        ]);

        if (!trainingDays) {
            return res.status(404).json({ error: 'Not Found', message: 'User not found' });
        }

        res.json({
            userId,
            trainingDays,
            days,
            trainedDates: attendance.rows.map(row => row.day)
        });
    } catch (err) {
        if (err.code === INVALID_TIME_ZONE_SQLSTATE) {
            return res.status(400).json({ error: 'Bad Request', message: 'Invalid timezone' });
        }
        console.error('Get streak attendance error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};

