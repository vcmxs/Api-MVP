-- migrations/025_mood_checkins.sql
--
-- Per-trainee mood / wellbeing check-ins around a workout.
--
--   users.mood_checkin_enabled  The coach's switch, per trainee, default OFF.
--                               With it off nothing is asked and the trainee's
--                               dashboard behaves exactly as before.
--
--   mood_checkins               One row per (workout plan, phase):
--                                 pre  → how the trainee feels before the
--                                        first routine of the day
--                                 post → how they feel after finishing a routine
--                               `score` is 1…5 (five emoji faces), `note` is an
--                               optional free-text comment.
--
-- `checkin_date` is the trainee's local day, sent by the client as YYYY-MM-DD
-- (same convention as the agenda's `scheduled_date`; the API session runs in
-- UTC, so deriving the day server-side would drift west of Greenwich).
--
-- Idempotent: every statement can be replayed. Mirrored in db.js#createTables().

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS mood_checkin_enabled BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS mood_checkins (
    id SERIAL PRIMARY KEY,
    trainee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    workout_plan_id INTEGER NOT NULL REFERENCES workout_plans(id) ON DELETE CASCADE,
    phase VARCHAR(4) NOT NULL CHECK (phase IN ('pre', 'post')),
    score SMALLINT NOT NULL CHECK (score >= 1 AND score <= 5),
    note TEXT,
    checkin_date DATE NOT NULL DEFAULT CURRENT_DATE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (workout_plan_id, phase)
);

CREATE INDEX IF NOT EXISTS idx_mood_checkins_trainee_date
    ON mood_checkins (trainee_id, checkin_date DESC);
