// models/MoodCheckin.js
//
// Per-trainee mood/wellbeing check-ins (migrations/025_mood_checkins.sql).
//
// The survey is opt-in per trainee (`users.mood_checkin_enabled`, default OFF)
// and the coach flips that switch. Answers are written only by the trainee
// themself (controllers/mood.controller.js enforces it); reads are open to
// whoever `requireUserAccess()` lets through, plus the agenda's batch summary.
//
// `checkin_date` is a DATE sent by the client as its local YYYY-MM-DD — the
// same convention as `scheduled_date` on the agenda — because the API session
// runs in UTC and "today" would drift west of Greenwich otherwise. Every read
// formats it back to a bare string via TO_CHAR so node-pg cannot turn it into a
// Date and shift the day.

const pool = require('../config/database');

const PHASES = ['pre', 'post'];
const MIN_SCORE = 1;
const MAX_SCORE = 5;
const MAX_NOTE_LENGTH = 1000;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** True for a real calendar date in `YYYY-MM-DD` form (rejects 2026-02-31). */
function isValidDate(value) {
    if (typeof value !== 'string' || !DATE_PATTERN.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** 1…5 integer, or null when the value is not one. */
function normalizeScore(value) {
    if (typeof value === 'boolean' || value == null || value === '') return null;
    const score = Number(value);
    if (!Number.isInteger(score) || score < MIN_SCORE || score > MAX_SCORE) return null;
    return score;
}

/** Trimmed note (null when blank) — `{ ok: false }` when it is not a short string. */
function normalizeNote(value) {
    if (value == null) return { ok: true, note: null };
    if (typeof value !== 'string') return { ok: false, note: null };
    const trimmed = value.trim();
    if (trimmed.length > MAX_NOTE_LENGTH) return { ok: false, note: null };
    return { ok: true, note: trimmed.length > 0 ? trimmed : null };
}

/** Maps a `mood_checkins` row to the JSON shape the API returns. */
function serialize(row) {
    const base = {
        id: Number(row.id),
        traineeId: Number(row.trainee_id),
        workoutPlanId: Number(row.workout_plan_id),
        phase: row.phase,
        score: Number(row.score),
        note: row.note ?? null,
        checkinDate: row.checkin_date,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
    };
    if (row.workout_name !== undefined) base.workoutName = row.workout_name ?? null;
    return base;
}

class MoodCheckin {
    /**
     * Whether the coach turned the survey on for this trainee.
     * Resolves `null` when the user does not exist.
     */
    static async isEnabled(userId) {
        const result = await pool.query(
            'SELECT mood_checkin_enabled FROM users WHERE id = $1',
            [userId]
        );
        if (result.rows.length === 0) return null;
        return result.rows[0].mood_checkin_enabled === true;
    }

    /** Flips the per-trainee switch. Resolves `null` when the user does not exist. */
    static async setEnabled(userId, enabled) {
        const result = await pool.query(
            `UPDATE users
                SET mood_checkin_enabled = $1
              WHERE id = $2
              RETURNING id, mood_checkin_enabled`,
            [enabled === true, userId]
        );
        if (result.rowCount === 0) return null;
        return {
            userId: Number(result.rows[0].id),
            enabled: result.rows[0].mood_checkin_enabled === true,
        };
    }

    /**
     * The plan a check-in is attached to, with just enough to authorise the
     * write: its owner and its name. Resolves `null` when the plan is gone.
     */
    static async findWorkoutPlan(workoutPlanId) {
        const result = await pool.query(
            `SELECT id, trainee_id, name
               FROM workout_plans
              WHERE id = $1`,
            [workoutPlanId]
        );
        if (result.rows.length === 0) return null;
        return {
            id: Number(result.rows[0].id),
            traineeId: result.rows[0].trainee_id == null ? null : Number(result.rows[0].trainee_id),
            name: result.rows[0].name || '',
        };
    }

    /**
     * Inserts or replaces the answer for one (workout plan, phase) pair.
     * Re-answering the same routine updates the row in place — the trainee can
     * correct a tapped face or a note without creating a duplicate.
     */
    static async upsert({ traineeId, workoutPlanId, phase, score, note = null, date = null }) {
        const result = await pool.query(
            `INSERT INTO mood_checkins (trainee_id, workout_plan_id, phase, score, note, checkin_date)
             VALUES ($1, $2, $3, $4, $5, COALESCE($6::date, CURRENT_DATE))
             ON CONFLICT (workout_plan_id, phase)
             DO UPDATE SET score = EXCLUDED.score,
                           note = EXCLUDED.note,
                           checkin_date = EXCLUDED.checkin_date,
                           updated_at = CURRENT_TIMESTAMP
             RETURNING id, trainee_id, workout_plan_id, phase, score, note,
                       TO_CHAR(checkin_date, 'YYYY-MM-DD') AS checkin_date,
                       created_at, updated_at`,
            [traineeId, workoutPlanId, phase, score, note, date]
        );
        return serialize(result.rows[0]);
    }

    /**
     * One trainee's check-ins, newest first.
     *
     * `date` is an exact day; `from`/`to` are an inclusive range; `workoutPlanId`
     * narrows to one routine (its `pre` and `post` halves, at most two rows —
     * the routine sheet's mood block reads exactly that, whichever day the
     * answers were stored on). All optional.
     */
    static async findByTrainee({ traineeId, date = null, from = null, to = null, workoutPlanId = null, limit = 50 }) {
        const result = await pool.query(
            `SELECT mc.id,
                    mc.trainee_id,
                    mc.workout_plan_id,
                    mc.phase,
                    mc.score,
                    mc.note,
                    TO_CHAR(mc.checkin_date, 'YYYY-MM-DD') AS checkin_date,
                    mc.created_at,
                    mc.updated_at,
                    wp.name AS workout_name
               FROM mood_checkins mc
               LEFT JOIN workout_plans wp ON wp.id = mc.workout_plan_id
              WHERE mc.trainee_id = $1
                AND ($2::date IS NULL OR mc.checkin_date = $2::date)
                AND ($3::date IS NULL OR mc.checkin_date >= $3::date)
                AND ($4::date IS NULL OR mc.checkin_date <= $4::date)
                AND ($6::int IS NULL OR mc.workout_plan_id = $6::int)
              ORDER BY mc.checkin_date DESC,
                       CASE mc.phase WHEN 'post' THEN 0 ELSE 1 END,
                       mc.created_at DESC
              LIMIT $5`,
            [traineeId, date, from, to, limit, workoutPlanId ?? null]
        );
        return result.rows.map(serialize);
    }

    /**
     * Batch summary for the agenda: for each trainee id, whether the survey is
     * enabled and their `pre` / `post` answers for that day (or null). One query
     * for the whole row set; the agenda attaches it additively per row.
     *
     * Returns a `Map<number, { enabled, pre, post }>` — every requested id is
     * present, with `{ enabled: false, pre: null, post: null }` as the fallback.
     */
    static async summaryForTraineesOnDate(traineeIds, date) {
        const ids = [...new Set(
            (Array.isArray(traineeIds) ? traineeIds : [])
                .map((id) => Number(id))
                .filter((id) => Number.isInteger(id) && id > 0)
        )];
        const map = new Map();
        if (ids.length === 0) return map;

        const result = await pool.query(
            `SELECT u.id AS trainee_id,
                    u.mood_checkin_enabled,
                    mc.phase,
                    mc.score,
                    mc.note
               FROM users u
               LEFT JOIN mood_checkins mc
                      ON mc.trainee_id = u.id
                     AND mc.checkin_date = $2::date
              WHERE u.id = ANY($1::int[])
              ORDER BY mc.created_at ASC`,
            [ids, date]
        );

        for (const id of ids) map.set(id, { enabled: false, pre: null, post: null });
        for (const row of result.rows) {
            const id = Number(row.trainee_id);
            const entry = map.get(id) ?? { enabled: false, pre: null, post: null };
            entry.enabled = entry.enabled || row.mood_checkin_enabled === true;
            if (row.phase === 'pre' || row.phase === 'post') {
                entry[row.phase] = { score: Number(row.score), note: row.note ?? null };
            }
            map.set(id, entry);
        }
        return map;
    }
}

MoodCheckin.PHASES = PHASES;
MoodCheckin.MIN_SCORE = MIN_SCORE;
MoodCheckin.MAX_SCORE = MAX_SCORE;
MoodCheckin.MAX_NOTE_LENGTH = MAX_NOTE_LENGTH;
MoodCheckin.isValidDate = isValidDate;
MoodCheckin.normalizeScore = normalizeScore;
MoodCheckin.normalizeNote = normalizeNote;

module.exports = MoodCheckin;
