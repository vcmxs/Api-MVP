-- 023_backfill_exercise_media.sql
--
-- Forty rows of the legacy coach catalog (`source = 'catalog'`, no dataset_id)
-- had no media at all: the picker showed the dumbbell placeholder and the
-- reference dialog had nothing to play. The files were published to the
-- separate media repository (`Dupla-exercises-media`, commit fba44c3, folder
-- `gif/`) and the API builds the URL from the bare file name:
--
--   gif_url   = <EXERCISE_MEDIA_BASE>/gif/<gif_file>
--   thumb_url = <EXERCISE_MEDIA_BASE>/thumb/<thumb_file>
--
-- so the only thing missing was that file name on the row.
--
-- The payload is 33 animated GIFs (GIF89a) plus 7 JPEG stills. The stills are
-- stored in `gif/` on purpose: those seven exercises only exist as a photo, and
-- both the media panel and the picker cards read `gif_url` (the picker falls
-- back to it whenever `thumb_url` is null). `thumb_file` therefore stays NULL
-- for all forty rows — no thumbnails exist yet; a later migration fills them.
--
-- Only `gif_file` is written. `exercise_library` has `created_at` but no
-- `updated_at` column (db.js), and nothing else about these rows changes: same
-- id, same name, same muscle category, same plan rows. Media never enters the
-- training history — `exercise_logs` joins by `exercise_id`, never by file.
--
-- Idempotent: the UPDATE only fills rows whose `gif_file` is still NULL, so a
-- second run updates zero rows, and the guard below proves every listed row
-- ended up pointing at the file named after its own id (`17` → `17.gif`).
--
-- Rollback (manual, or use the JSON written by run-migration-023.js):
--   UPDATE exercise_library
--      SET gif_file = NULL
--    WHERE gif_file IN (id::text || '.gif', id::text || '.jpg');

UPDATE exercise_library el
   SET gif_file = media.file
  FROM (VALUES
    (17,  '17.gif'),
    (20,  '20.gif'),
    (21,  '21.gif'),
    (22,  '22.gif'),
    (25,  '25.gif'),
    (32,  '32.gif'),
    (33,  '33.jpg'),
    (34,  '34.jpg'),
    (35,  '35.gif'),
    (39,  '39.gif'),
    (43,  '43.gif'),
    (50,  '50.gif'),
    (55,  '55.gif'),
    (57,  '57.gif'),
    (59,  '59.gif'),
    (68,  '68.gif'),
    (75,  '75.gif'),
    (77,  '77.gif'),
    (82,  '82.jpg'),
    (84,  '84.jpg'),
    (86,  '86.jpg'),
    (87,  '87.gif'),
    (88,  '88.gif'),
    (96,  '96.gif'),
    (97,  '97.gif'),
    (98,  '98.gif'),
    (101, '101.gif'),
    (105, '105.gif'),
    (115, '115.gif'),
    (117, '117.gif'),
    (118, '118.jpg'),
    (122, '122.gif'),
    (124, '124.gif'),
    (126, '126.gif'),
    (139, '139.gif'),
    (145, '145.gif'),
    (162, '162.gif'),
    (164, '164.gif'),
    (170, '170.jpg'),
    (177, '177.gif')
  ) AS media(id, file)
 WHERE el.id = media.id
   AND el.gif_file IS NULL;

-- ── Guard rails ─────────────────────────────────────────────────────────────
-- Two invariants, checked instead of assumed:
--   1. the forty rows really carry a media file;
--   2. nobody borrowed somebody else's numeric-named file (the file name is the
--      row id by convention, which is what makes the folder self-explanatory).
-- `<` instead of `<>` on purpose: an unrelated row that happens to follow the
-- same naming rule must not abort a migration that already succeeded.
DO $$
DECLARE
  expected CONSTANT int := 40;
  filled   int;
  borrowed int;
BEGIN
  SELECT COUNT(*) INTO filled
    FROM exercise_library
   WHERE gif_file IN (id::text || '.gif', id::text || '.jpg');

  IF filled < expected THEN
    RAISE EXCEPTION '023: only % of the % legacy rows carry their own media file', filled, expected;
  END IF;

  SELECT COUNT(*) INTO borrowed
    FROM exercise_library
   WHERE gif_file ~ '^[0-9]+\.(gif|jpg)$'
     AND gif_file NOT IN (id::text || '.gif', id::text || '.jpg');

  IF borrowed > 0 THEN
    RAISE EXCEPTION '023: % row(s) point at a numeric file named after another id', borrowed;
  END IF;
END $$;

SELECT 'Migration 023 completed successfully!' as message;
