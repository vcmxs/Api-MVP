-- 024_backfill_exercise_thumbs.sql
--
-- Migration 023 gave the forty legacy coach rows (`source = 'catalog'`, no
-- dataset_id) their animated media but left `thumb_file` NULL, because no
-- thumbnails existed for them. Both the picker cards and the workout card build
-- `thumb_url = <EXERCISE_MEDIA_BASE>/thumb/<thumb_file>`, so those forty rows
-- fell back to the animated GIF everywhere: a grid of cards downloading
-- 0.05–1.5 MB animations instead of ~3.5 KB stills (the dataset rows average
-- 6.7 KB, the forty GIFs average 660 KB).
--
-- The stills now exist. `scripts/exercise-media/make-thumbs-024.js` extracted the
-- first frame of each published animation — or downscaled the seven photo-only
-- exercises — into `thumb/<id>.jpg` of the same media repository: 180×180 JPEG
-- quality 80, mozjpeg, 140.6 KB for the whole set. They were pushed as commit
-- ed4119d and are served from the pinned base in `server.js`.
--
-- Only `thumb_file` is written. `gif_file` already points at `<id>.gif` /
-- `<id>.jpg` and must keep doing so: the GIF is what the workout card plays and
-- the thumbnail is only its poster. `exercise_library` has `created_at` but no
-- `updated_at` column (db.js), and nothing else about these rows changes — same
-- id, same name, same muscle category, same plan rows. Media never enters the
-- training history: `exercise_logs` joins by `exercise_id`, never by file.
--
-- Idempotent: the UPDATE only fills rows whose `thumb_file` is still NULL, so a
-- second run updates zero rows, and the guard below proves every listed row ends
-- up pointing at the still named after its own id (`17` → `17.jpg`).
--
-- Rollback (manual, or use the JSON written by run-migration-024.js):
--   UPDATE exercise_library
--      SET thumb_file = NULL
--    WHERE thumb_file ~ '^[0-9]+\.jpg$';

UPDATE exercise_library el
   SET thumb_file = media.file
  FROM (VALUES
    (17,  '17.jpg'),
    (20,  '20.jpg'),
    (21,  '21.jpg'),
    (22,  '22.jpg'),
    (25,  '25.jpg'),
    (32,  '32.jpg'),
    (33,  '33.jpg'),
    (34,  '34.jpg'),
    (35,  '35.jpg'),
    (39,  '39.jpg'),
    (43,  '43.jpg'),
    (50,  '50.jpg'),
    (55,  '55.jpg'),
    (57,  '57.jpg'),
    (59,  '59.jpg'),
    (68,  '68.jpg'),
    (75,  '75.jpg'),
    (77,  '77.jpg'),
    (82,  '82.jpg'),
    (84,  '84.jpg'),
    (86,  '86.jpg'),
    (87,  '87.jpg'),
    (88,  '88.jpg'),
    (96,  '96.jpg'),
    (97,  '97.jpg'),
    (98,  '98.jpg'),
    (101, '101.jpg'),
    (105, '105.jpg'),
    (115, '115.jpg'),
    (117, '117.jpg'),
    (118, '118.jpg'),
    (122, '122.jpg'),
    (124, '124.jpg'),
    (126, '126.jpg'),
    (139, '139.jpg'),
    (145, '145.jpg'),
    (162, '162.jpg'),
    (164, '164.jpg'),
    (170, '170.jpg'),
    (177, '177.jpg')
  ) AS media(id, file)
 WHERE el.id = media.id
   AND el.thumb_file IS NULL;

-- ── Guard rails ─────────────────────────────────────────────────────────────
-- Two invariants, checked instead of assumed:
--   1. the forty rows really carry a still;
--   2. nobody borrowed somebody else's numeric-named still (the file name is the
--      row id by convention, which is what makes the folder self-explanatory).
-- Dataset rows (`0001-2gPfomN.jpg`) never match either pattern.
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
   WHERE thumb_file = id::text || '.jpg';

  IF filled < expected THEN
    RAISE EXCEPTION '024: only % of the % legacy rows carry their own thumbnail', filled, expected;
  END IF;

  SELECT COUNT(*) INTO borrowed
    FROM exercise_library
   WHERE thumb_file ~ '^[0-9]+\.jpg$'
     AND thumb_file <> id::text || '.jpg';

  IF borrowed > 0 THEN
    RAISE EXCEPTION '024: % row(s) point at a numeric thumbnail named after another id', borrowed;
  END IF;
END $$;

SELECT 'Migration 024 completed successfully!' as message;
