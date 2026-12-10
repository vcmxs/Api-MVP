-- 022_merge_curl_femoral_lying.sql
--
-- "CURL FEMORAL" (catalog id 16 in production) and "LEG CURL TUMBADO" are the
-- same exercise: the lying leg curl on the machine. The legacy catalog row kept
-- the Spanish name and the whole dataset payload — dataset 0586 = "lever lying
-- leg curl", GIF `0586-17lJ1kr.gif`, thumbnail, taxonomy, Spanish/English
-- instructions — while the row the coach actually writes in the plans
-- ("LEG CURL TUMBADO") carried none of it and showed up in the picker with no
-- GIF at all.
--
-- This migration merges the payload into the surviving row instead of the other
-- way round, so no plan, program or template has to change its wording:
--
--   1. "LEG CURL TUMBADO" inherits dataset 0586 and everything that came with
--      it: gif_file / thumb_file, body_part, equipment, target_muscle,
--      muscle_group, secondary_muscles, instructions (ES/EN), instruction steps
--      and media attribution. Its own id, Spanish name, muscle_category and
--      `source` stay untouched.
--   2. Every plan row that pointed at "CURL FEMORAL" is re-pointed at
--      "LEG CURL TUMBADO" and its name snapshot is rewritten to the surviving
--      canonical name — that snapshot is what the picker, the session table and
--      `getProgression` compare against.
--   3. Templates that carried the old name are renamed (they only store text).
--   4. A published Spanish translation keeps the name the coach uses,
--      "Curl femoral tumbado en máquina"; it is only created when the
--      surviving row does not have one yet.
--   5. The duplicate catalog row is deleted once nothing references it.
--
-- No history is lost: `exercise_logs` joins by `exercise_id`, never by name, and
-- the plan rows (with their ids and their logs) survive the merge. The runner
-- (run-migration-022.js) writes a JSON backup with the deleted row and the list
-- of re-pointed plan rows before committing.
--
-- Idempotent: both rows are resolved by `name_norm` (the ids differ between
-- production and staging) and the block exits as soon as there is nothing left
-- to merge. Nothing is skipped silently: a leftover reference aborts the whole
-- transaction instead of leaving a plan row pointing at a deleted catalog row.

DO $$
DECLARE
  keeper_norm CONSTANT TEXT := 'leg curl tumbado';
  legacy_norm CONSTANT TEXT := 'curl femoral';
  keeper   RECORD;
  legacy   RECORD;
  moved    INTEGER := 0;
  renamed  INTEGER := 0;
  dangling INTEGER := 0;
BEGIN
  -- ── 0. Resolve both rows ────────────────────────────────────────────────
  SELECT * INTO keeper
    FROM exercise_library
   WHERE COALESCE(name_norm, exercise_normalize_name(name)) = keeper_norm
   ORDER BY id
   LIMIT 1;

  IF keeper.id IS NULL THEN
    RAISE NOTICE '022: no catalog row normalising to "%" — nothing to merge', keeper_norm;
    RETURN;
  END IF;

  SELECT * INTO legacy
    FROM exercise_library
   WHERE COALESCE(name_norm, exercise_normalize_name(name)) = legacy_norm
   ORDER BY id
   LIMIT 1;

  IF legacy.id IS NULL THEN
    RAISE NOTICE '022: "%" already merged into "%" (idempotent)', legacy_norm, keeper_norm;
    RETURN;
  END IF;

  IF legacy.id = keeper.id THEN
    RAISE NOTICE '022: "%" and "%" are the same row (%) — nothing to merge', legacy_norm, keeper_norm, keeper.id;
    RETURN;
  END IF;

  RAISE NOTICE '022: merging "%" (id %) into "%" (id %)', legacy.name, legacy.id, keeper.name, keeper.id;


  -- ── 1. Dataset payload → surviving row ──────────────────────────────────
  -- COALESCE keeps anything the surviving row already had; the CASE arms only
  -- fill the empty JSONB defaults. dataset 0586 carries the GIF the coach asked
  -- to keep, so `gif_file` / `thumb_file` travel with it.
  UPDATE exercise_library
     SET dataset_id           = COALESCE(keeper.dataset_id, legacy.dataset_id),
         body_part            = COALESCE(keeper.body_part, legacy.body_part),
         equipment            = COALESCE(keeper.equipment, legacy.equipment),
         target_muscle        = COALESCE(keeper.target_muscle, legacy.target_muscle),
         muscle_group         = COALESCE(keeper.muscle_group, legacy.muscle_group),
         secondary_muscles    = CASE
                                  WHEN keeper.secondary_muscles IS NULL
                                    OR keeper.secondary_muscles = '[]'::jsonb
                                  THEN COALESCE(legacy.secondary_muscles, '[]'::jsonb)
                                  ELSE keeper.secondary_muscles
                                END,
         gif_file             = COALESCE(keeper.gif_file, legacy.gif_file),
         thumb_file           = COALESCE(keeper.thumb_file, legacy.thumb_file),
         instructions_es      = COALESCE(keeper.instructions_es, legacy.instructions_es),
         instructions_en      = COALESCE(keeper.instructions_en, legacy.instructions_en),
         instruction_steps_es = CASE
                                  WHEN keeper.instruction_steps_es IS NULL
                                    OR keeper.instruction_steps_es = '[]'::jsonb
                                  THEN COALESCE(legacy.instruction_steps_es, '[]'::jsonb)
                                  ELSE keeper.instruction_steps_es
                                END,
         media_attribution    = COALESCE(keeper.media_attribution, legacy.media_attribution)
   WHERE id = keeper.id;

  -- ── 2. Plan rows: link + name snapshot ──────────────────────────────────
  -- The second branch covers plan rows created before the linker trigger
  -- existed (library_id still NULL but the name already matches).
  UPDATE exercises
     SET exercise_library_id = keeper.id,
         name                = keeper.name
   WHERE exercise_library_id = legacy.id
      OR (exercise_library_id IS NULL
          AND exercise_normalize_name(name) = legacy_norm);
  GET DIAGNOSTICS moved = ROW_COUNT;

  -- ── 3. Templates ────────────────────────────────────────────────────────
  -- A template only stores the name; migration 003 creates the table, but a
  -- database built from the bootstrap alone may not have it.
  IF to_regclass('public.template_exercises') IS NOT NULL THEN
    UPDATE template_exercises
       SET name = keeper.name
     WHERE exercise_normalize_name(name) = legacy_norm;
    GET DIAGNOSTICS renamed = ROW_COUNT;
  END IF;

  -- ── 4. Spanish name ─────────────────────────────────────────────────────
  -- The history trail (`exercise_translation_history`) is append-only, so the
  -- deleted translations leave an audit row behind.
  IF to_regclass('public.exercise_translations') IS NOT NULL THEN
    DELETE FROM exercise_translations WHERE exercise_id = legacy.id;

    INSERT INTO exercise_translations
      (exercise_id, locale, name, status, source, confidence, notes)
    VALUES
      (keeper.id, 'es', 'Curl femoral tumbado en máquina', 'published', 'manual', 'alta',
       'Migration 022: name inherited from the CURL FEMORAL merge (dataset 0586)')
    ON CONFLICT (exercise_id, locale) DO NOTHING;

    -- Serve it in the picker without rewriting a translation that already
    -- exists: its name, source and confidence stay exactly as they were.
    UPDATE exercise_translations
       SET status = 'published'
     WHERE exercise_id = keeper.id
       AND locale = 'es'
       AND status <> 'published';
  END IF;

  -- ── 5. Drop the duplicate ───────────────────────────────────────────────
  -- Abort instead of letting ON DELETE SET NULL quietly unlink a plan row: an
  -- unlinked row keeps its history but loses the translation, so it should be
  -- an explicit decision, not a side effect.
  SELECT COUNT(*) INTO dangling
    FROM exercises
   WHERE exercise_library_id = legacy.id;

  IF dangling > 0 THEN
    RAISE EXCEPTION '022: % plan row(s) still point at catalog id % — aborted so nothing is unlinked', dangling, legacy.id;
  END IF;

  DELETE FROM exercise_library WHERE id = legacy.id;

  RAISE NOTICE '022: done — % plan row(s) and % template(s) moved to "%" (id %)',
    moved, renamed, keeper.name, keeper.id;
END $$;

-- Rollback (manual): restore the deleted row from
-- backups/exercise_merge_022_<timestamp>.json — the file holds the full
-- `exercise_library` row, the list of re-pointed `exercises` ids and the
-- translations that were removed.
--   INSERT INTO exercise_library (...) VALUES (...);   -- legacy row, same id
--   UPDATE exercises SET exercise_library_id = <legacy>, name = 'CURL FEMORAL'
--    WHERE id = ANY (<plan_row_ids>);
--   UPDATE template_exercises SET name = 'CURL FEMORAL' WHERE id = ANY (<template_ids>);
--   DELETE FROM exercise_translations WHERE exercise_id = <keeper> AND source = 'manual';
