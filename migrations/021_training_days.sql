-- 021_training_days.sql
--
-- Which weekdays a trainee is supposed to train on.
--
-- The "Rachas" card used to be a hardcoded 0, and any naive count of
-- consecutive days breaks the moment the plan includes a rest day: a trainee
-- who trains Monday/Wednesday/Friday would "miss" Tuesday and Thursday every
-- single week. The streak therefore needs to know which days are training days
-- (a missed one breaks the streak) and which are rest days (neutral: never
-- counted, never a break).
--
-- Stored as ISO weekday numbers on `users`, next to `language`: it is a
-- per-user preference with a single value, so the column pattern of migration
-- 012 applies instead of a one-row table per user.
--
--   1 = Monday … 7 = Sunday   (ISO-8601; `Date#getDay()` returns 0 = Sunday,
--                              so the client remaps it before comparing)
--
-- The default is the Mon–Sat week the dashboard's plan builder defaults to.
-- Additive, idempotent and non-destructive; safe to re-run.

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS training_days SMALLINT[] NOT NULL DEFAULT '{1,2,3,4,5,6}';

-- A legacy row could carry NULL (column added out of band) or an empty array.
-- Both would leave the streak with no training day at all, so normalise them to
-- the default before the constraint below can reject them.
UPDATE users
   SET training_days = '{1,2,3,4,5,6}'
 WHERE training_days IS NULL
    OR cardinality(training_days) = 0;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
          FROM pg_constraint
         WHERE conname = 'users_training_days_check'
    ) THEN
        ALTER TABLE users
            ADD CONSTRAINT users_training_days_check
            CHECK (cardinality(training_days) >= 1
                   AND training_days <@ '{1,2,3,4,5,6,7}'::smallint[]);
    END IF;
END $$;

-- Verify
SELECT COUNT(*) AS users,
       COUNT(*) FILTER (WHERE training_days = '{1,2,3,4,5,6}'::smallint[]) AS default_week,
       COUNT(*) FILTER (WHERE NOT (training_days <@ '{1,2,3,4,5,6,7}'::smallint[])) AS invalid
  FROM users;
