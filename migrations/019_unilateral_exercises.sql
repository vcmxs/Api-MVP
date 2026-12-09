-- 019_unilateral_exercises.sql
--
-- Per-limb (unilateral) prescription and logging.
--
-- A unilateral exercise — a zancada, a remo a una mano, a curl a una pierna —
-- is trained one side at a time and each side usually has its own target
-- (``10 izq / 12 der``). Until now the whole app only had a single `reps`
-- column, so the coach had to write the pair in the notes and the trainee had
-- no way to log what each side actually did.
--
-- New columns
--   exercise_library.is_unilateral      catalog default for the picker
--   exercises.is_unilateral             plan snapshot (survives a rename)
--   exercises.reps_left / reps_right    per-side targets
--   template_exercises.*                same three, so templates keep the pair
--   exercise_logs.reps_left / _right    per-side result of one set
--
-- `exercises.reps` and `exercise_logs.reps_completed` stay NOT NULL and keep
-- being written (the lower of the two sides), because the mobile app, the
-- progression query and the 1RM estimate all read them.
--
-- Additive and idempotent: re-running it is safe.

-- ── Catalog: which exercises are trained one side at a time ──────────────────
ALTER TABLE exercise_library
  ADD COLUMN IF NOT EXISTS is_unilateral BOOLEAN NOT NULL DEFAULT FALSE;

-- Heuristic seed for the ~1.4k existing rows. The builders carry a manual
-- toggle, so a false positive (or a missed movement) is one click away from
-- being corrected on the plan row itself.
UPDATE exercise_library
   SET is_unilateral = TRUE
 WHERE is_unilateral = FALSE
   -- `name_norm` is the accent-stripped name (migration 016 / db.js) but the
   -- pattern also accepts the raw name, so this file never depends on the
   -- normalisation function being present.
   AND lower(COALESCE(name_norm, name)) ~
       '(zancada|estocada|b[uú]lgara|single leg|single arm|one arm|one leg|unilateral|una mano|una pierna|monopodal|patada de gl[uú]teo|patada trasera|step up|subida al caj[oó]n|pistol squat|sentadilla pistol)';

-- ── Plan rows ───────────────────────────────────────────────────────────────
ALTER TABLE exercises
  ADD COLUMN IF NOT EXISTS is_unilateral BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE exercises ADD COLUMN IF NOT EXISTS reps_left INTEGER;
ALTER TABLE exercises ADD COLUMN IF NOT EXISTS reps_right INTEGER;

-- Existing unilateral rows inherit both their flag and their target from the
-- catalog: the pair starts symmetric at the reps the coach already wrote.
UPDATE exercises e
   SET is_unilateral = TRUE,
       reps_left = COALESCE(e.reps_left, e.reps),
       reps_right = COALESCE(e.reps_right, e.reps)
  FROM exercise_library el
 WHERE el.id = e.exercise_library_id
   AND el.is_unilateral
   AND e.is_unilateral = FALSE;

-- ── Templates ───────────────────────────────────────────────────────────────
-- `template_exercises` is created by migration 003; guard the ALTERs so this
-- file also runs on a database built only from the bootstrap.
DO $$
BEGIN
  IF to_regclass('public.template_exercises') IS NOT NULL THEN
    ALTER TABLE template_exercises
      ADD COLUMN IF NOT EXISTS is_unilateral BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE template_exercises ADD COLUMN IF NOT EXISTS reps_left INTEGER;
    ALTER TABLE template_exercises ADD COLUMN IF NOT EXISTS reps_right INTEGER;
  END IF;
END $$;

-- ── Logged sets ─────────────────────────────────────────────────────────────
ALTER TABLE exercise_logs ADD COLUMN IF NOT EXISTS reps_left INTEGER;
ALTER TABLE exercise_logs ADD COLUMN IF NOT EXISTS reps_right INTEGER;

-- ── Guard rails ─────────────────────────────────────────────────────────────
-- A side is a rep count (0 is allowed: a set can be cut short), never negative.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'exercises_reps_sides_check'
  ) THEN
    ALTER TABLE exercises
      ADD CONSTRAINT exercises_reps_sides_check
      CHECK (
        (reps_left IS NULL OR reps_left >= 0) AND
        (reps_right IS NULL OR reps_right >= 0)
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'exercise_logs_reps_sides_check'
  ) THEN
    ALTER TABLE exercise_logs
      ADD CONSTRAINT exercise_logs_reps_sides_check
      CHECK (
        (reps_left IS NULL OR reps_left >= 0) AND
        (reps_right IS NULL OR reps_right >= 0)
      );
  END IF;
END $$;

SELECT 'Migration 019 completed successfully!' as message;

-- Rollback (manual):
--   ALTER TABLE exercise_logs DROP CONSTRAINT IF EXISTS exercise_logs_reps_sides_check;
--   ALTER TABLE exercises DROP CONSTRAINT IF EXISTS exercises_reps_sides_check;
--   ALTER TABLE exercise_logs DROP COLUMN IF EXISTS reps_left, DROP COLUMN IF EXISTS reps_right;
--   ALTER TABLE template_exercises DROP COLUMN IF EXISTS is_unilateral,
--     DROP COLUMN IF EXISTS reps_left, DROP COLUMN IF EXISTS reps_right;
--   ALTER TABLE exercises DROP COLUMN IF EXISTS is_unilateral,
--     DROP COLUMN IF EXISTS reps_left, DROP COLUMN IF EXISTS reps_right;
--   ALTER TABLE exercise_library DROP COLUMN IF EXISTS is_unilateral;
