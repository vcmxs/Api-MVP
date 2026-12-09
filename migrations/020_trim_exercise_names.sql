-- 020_trim_exercise_names.sql
--
-- Trailing (or leading) whitespace in an exercise name breaks its history.
--
-- `exercises.name` is the snapshot every history lookup keys off: the
-- "previous session" chips and `getProgression` (1RM / max weight / volume)
-- search the log table for the same name. A row stored as
-- 'CURL MARTILLO UNILATERAL ' never matches a lookup for
-- 'CURL MARTILLO UNILATERAL', so the exercise looks brand new in the routine
-- builder and the Progression chart stays empty — the sets are there, the name
-- just is not.
--
-- The catalog import shipped five such rows (ids 57, 59, 72, 148, 151) and one
-- plan row picked one of them up. The API now trims on write
-- (`resolveExerciseRows`) and compares with `lower(btrim(...))` on read, so this
-- migration only has to clean what is already stored — no history is renamed or
-- deleted: `exercise_logs` joins by `exercise_id`, never by name.
--
-- Idempotent and non-destructive: re-running it is safe, and a row is skipped
-- when its trimmed name is already taken (a genuine duplicate pair is a
-- catalogue decision, not something a migration should merge silently).

-- ── Catalog ─────────────────────────────────────────────────────────────────
-- `name_norm` is derived from the raw name (migration 009 / 016), and trimming
-- does not change it — the normaliser already collapses the padding. Only
-- `name` and its UNIQUE constraint are touched.
UPDATE exercise_library target
   SET name = btrim(target.name)
 WHERE target.name <> btrim(target.name)
   AND NOT EXISTS (
        SELECT 1
          FROM exercise_library other
         WHERE other.id <> target.id
           AND other.name = btrim(target.name)
   );

-- ── Plan rows ───────────────────────────────────────────────────────────────
-- The snapshot the builder, the session table and `getProgression` read.
UPDATE exercises
   SET name = btrim(name)
 WHERE name <> btrim(name);

-- ── Templates ───────────────────────────────────────────────────────────────
-- Same key, same problem: a template exercise seeds a plan row with its name.
UPDATE template_exercises
   SET name = btrim(name)
 WHERE name <> btrim(name);

-- ── Spanish names ───────────────────────────────────────────────────────────
-- The picker resolves a translation by name too (`resolveExerciseRows`), and
-- `getProgression` accepts the translated name for older plans.
UPDATE exercise_translations
   SET name = btrim(name)
 WHERE name <> btrim(name);
