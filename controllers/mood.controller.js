// controllers/mood.controller.js
//
// Per-trainee mood check-ins ("¿Cómo te sientes?" before the first routine of
// the day, "¿Cómo te fue?" after finishing one).
//
// Rules:
//   - The coach controls the feature per trainee through
//     `PATCH /users/:userId/mood-checkin-enabled`; `requireUserAccess()` on the
//     route limits that to the coach linked to the trainee, the trainee
//     themself, or an admin.
//   - Writing a check-in is strictly self-service: the URL's trainee must be
//     `req.user.id`, so even a coach (or an admin) cannot answer in a trainee's
//     name. A check-in is subjective — there is no "complete for the trainee"
//     equivalent of the session flow.
//   - Reads (`GET`) are open to the same audience as the training-days route.
//
// `date` is the client's local `YYYY-MM-DD`: the API session runs in UTC and
// "first routine of the day" has to mean the trainee's own day.

const MoodCheckin = require('../models/MoodCheckin');

const LIST_DEFAULT_LIMIT = 50;
const LIST_MAX_LIMIT = 200;

function parseUserId(raw) {
    const id = Number.parseInt(raw, 10);
    return Number.isInteger(id) && id > 0 ? id : null;
}

function parseLimit(raw) {
    const limit = Number.parseInt(raw, 10);
    if (!Number.isFinite(limit)) return LIST_DEFAULT_LIMIT;
    return Math.min(LIST_MAX_LIMIT, Math.max(1, limit));
}

/** Returns `{ ok, value }` — `value` is the trimmed date or null when omitted. */
function readDateParam(raw) {
    if (raw == null || raw === '') return { ok: true, value: null };
    if (typeof raw !== 'string') return { ok: false, value: null };
    const trimmed = raw.trim();
    if (!MoodCheckin.isValidDate(trimmed)) return { ok: false, value: null };
    return { ok: true, value: trimmed };
}

/** Returns `{ ok, value }` — `value` is the positive integer or null when omitted. */
function readPositiveIntParam(raw) {
    if (raw == null || raw === '') return { ok: true, value: null };
    if (typeof raw !== 'string' && typeof raw !== 'number') return { ok: false, value: null };
    const trimmed = String(raw).trim();
    if (!/^\d+$/.test(trimmed)) return { ok: false, value: null };
    const value = Number.parseInt(trimmed, 10);
    if (!Number.isInteger(value) || value <= 0) return { ok: false, value: null };
    return { ok: true, value };
}

/**
 * GET /users/:userId/mood-checkins?date=YYYY-MM-DD&from=YYYY-MM-DD&to=YYYY-MM-DD&workoutPlanId=123&limit=50
 * → { userId, enabled, checkins: [{ id, traineeId, workoutPlanId, workoutName,
 *      phase, score, note, checkinDate, createdAt, updatedAt }] }
 *
 * `enabled` is the coach's switch — the UI uses it to decide whether to prompt
 * and whether to paint a mood pill on the trainee's agenda row. `date` narrows
 * to one day; `from`/`to` are an inclusive range (the history dialog);
 * `workoutPlanId` narrows to one routine (the routine sheet's mood block, so it
 * shows that routine's `pre`/`post` answers even when they were stored on a
 * different day than the routine's `scheduled_date`). Rows are newest first.
 */
exports.listCheckins = async (req, res) => {
    const userId = parseUserId(req.params.userId);
    if (!userId) {
        return res.status(400).json({ error: 'Bad Request', message: 'Invalid user id' });
    }

    const date = readDateParam(req.query?.date);
    const from = readDateParam(req.query?.from);
    const to = readDateParam(req.query?.to);
    if (!date.ok || !from.ok || !to.ok) {
        return res.status(400).json({
            error: 'Bad Request',
            message: 'date, from and to must be valid calendar dates in YYYY-MM-DD format',
        });
    }
    // Same camel/snake tolerance as `POST` (`workoutPlanId` | `workout_plan_id`).
    const workoutPlanId = readPositiveIntParam(req.query?.workoutPlanId ?? req.query?.workout_plan_id);
    if (!workoutPlanId.ok) {
        return res.status(400).json({
            error: 'Bad Request',
            message: 'workoutPlanId must be a positive integer',
        });
    }

    try {
        const enabled = await MoodCheckin.isEnabled(userId);
        if (enabled === null) {
            return res.status(404).json({ error: 'Not Found', message: 'User not found' });
        }
        const checkins = await MoodCheckin.findByTrainee({
            traineeId: userId,
            date: date.value,
            from: from.value,
            to: to.value,
            workoutPlanId: workoutPlanId.value,
            limit: parseLimit(req.query?.limit),
        });
        res.json({ userId, enabled, checkins });
    } catch (err) {
        console.error('List mood check-ins error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};

/**
 * POST /users/:userId/mood-checkins
 * Body: { workoutPlanId, phase: 'pre' | 'post', score: 1…5, note?, date? }
 *
 * Self-only: the trainee answers for themself (403 otherwise). The plan must
 * belong to them. Re-answering the same (plan, phase) updates the stored row
 * (see MoodCheckin.upsert), so a mis-tap is simply corrected.
 * `date` defaults to the server's (UTC) day when omitted, but the web client
 * always sends its local day.
 */
exports.createCheckin = async (req, res) => {
    const userId = parseUserId(req.params.userId);
    if (!userId) {
        return res.status(400).json({ error: 'Bad Request', message: 'Invalid user id' });
    }

    if (Number(req.user?.id) !== userId) {
        return res.status(403).json({
            error: 'Forbidden',
            message: 'Only the trainee can answer their own mood check-in',
        });
    }

    const workoutPlanId = Number.parseInt(req.body?.workoutPlanId ?? req.body?.workout_plan_id, 10);
    if (!Number.isInteger(workoutPlanId) || workoutPlanId <= 0) {
        return res.status(400).json({ error: 'Bad Request', message: 'workoutPlanId is required' });
    }

    const phase = String(req.body?.phase ?? '').trim().toLowerCase();
    if (!MoodCheckin.PHASES.includes(phase)) {
        return res.status(400).json({ error: 'Bad Request', message: "phase must be 'pre' or 'post'" });
    }

    const score = MoodCheckin.normalizeScore(req.body?.score);
    if (score == null) {
        return res.status(400).json({
            error: 'Bad Request',
            message: `score must be an integer between ${MoodCheckin.MIN_SCORE} and ${MoodCheckin.MAX_SCORE}`,
        });
    }

    const note = MoodCheckin.normalizeNote(req.body?.note);
    if (!note.ok) {
        return res.status(400).json({
            error: 'Bad Request',
            message: `note must be a string of at most ${MoodCheckin.MAX_NOTE_LENGTH} characters`,
        });
    }

    const rawDate = req.body?.date ?? req.body?.checkinDate ?? req.body?.checkin_date;
    const date = readDateParam(rawDate);
    if (!date.ok) {
        return res.status(400).json({
            error: 'Bad Request',
            message: 'date must be a valid calendar date in YYYY-MM-DD format',
        });
    }

    try {
        const plan = await MoodCheckin.findWorkoutPlan(workoutPlanId);
        if (!plan) {
            return res.status(404).json({ error: 'Not Found', message: 'Workout plan not found' });
        }
        if (plan.traineeId !== userId) {
            return res.status(403).json({ error: 'Forbidden', message: 'That workout belongs to another trainee' });
        }

        const checkin = await MoodCheckin.upsert({
            traineeId: userId,
            workoutPlanId,
            phase,
            score,
            note: note.note,
            date: date.value,
        });
        res.json({ checkin: { ...checkin, workoutName: plan.name } });
    } catch (err) {
        console.error('Create mood check-in error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};

/**
 * PATCH /users/:userId/mood-checkin-enabled
 * Body: { enabled: boolean }
 * → { userId, enabled }
 *
 * The coach's per-trainee switch (default OFF). `requireUserAccess()` on the
 * route keeps it to the linked coach, the trainee themself or an admin.
 */
exports.setMoodCheckinEnabled = async (req, res) => {
    const userId = parseUserId(req.params.userId);
    if (!userId) {
        return res.status(400).json({ error: 'Bad Request', message: 'Invalid user id' });
    }

    const raw = req.body?.enabled ?? req.body?.moodCheckinEnabled ?? req.body?.mood_checkin_enabled;
    if (typeof raw !== 'boolean') {
        return res.status(400).json({ error: 'Bad Request', message: 'enabled must be a boolean' });
    }

    try {
        const result = await MoodCheckin.setEnabled(userId, raw);
        if (!result) {
            return res.status(404).json({ error: 'Not Found', message: 'User not found' });
        }
        res.json({ userId: result.userId, enabled: result.enabled });
    } catch (err) {
        console.error('Update mood check-in toggle error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};
