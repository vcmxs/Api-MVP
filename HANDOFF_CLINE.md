# Handoff to Cline — Exercise video/reference detail

**Project:** `C:\Users\admin\Documents\GitHub\Api-MVP`  
**Date:** 2026-11-05  
**Status:** Initial web implementation complete; continue with visual/API QA and fix any issues. Do not restart from scratch or overwrite existing work.

## Goal and agreed behavior

Port the mobile exercise-reference experience into the web workout session. The exercise thumbnail opens an in-page responsive detail with tabs in this order:

1. **About** — show an exercise GIF if one is mapped; otherwise show a YouTube thumbnail and load an inline player only after the user presses play. No autoplay, no external redirect. Show instructions below. Do not show the mobile “Músculos trabajados” anatomy image.
2. **History** — group progression records by workout date, with best estimated 1RM and set weight/reps/RPE/RIR/1RM.
3. **Progress** — estimated 1RM summary, recent-session chart and selected-session detail.

The mobile code was inspected in `C:\Users\admin\Documents\GitHub\Dupla-mobile\src\screens\WorkoutDetailScreen.js` and `ExerciseDetailScreen.js`. Mobile currently displays a thumbnail and opens YouTube externally; although `youtubeEmbedUrl` and `WebView` are present, that inline player is not used by the visible screen. The web inline player is an intentional improvement requested by the user. The mobile tabs and history/progress ordering are the design reference.

User confirmed mobile and web share the Railway database. Railway is the canonical current exercise list. The mobile static media map is only a provisional media source. The mobile YouTube videos belong to the user's friend and are placeholders, not approved permanent coaching media. Keep this reminder in project documentation; do not display a warning badge in the UI for now. Long-term goal is exercise GIFs. Do not modify the mobile app or write these media links to Railway.

## Work already done

- Added `frontend/components/dashboard/exercise-reference-dialog.tsx` with the thumbnail button and responsive Dialog for About/History/Progress. Uses existing progression API, Recharts, mobile-like date grouping and selected-session detail. The video embeds inline in a `youtube-nocookie.com` iframe after a click.
- Added `frontend/lib/exercise-media.ts` with case/diacritic/punctuation-insensitive matching, YouTube URL/ID validation, thumbnail/embed URL helpers, GIF lookup and description lookup.
- Added `frontend/data/exercise-video-map.json` with mobile static YouTube URLs reconciled to current Railway exercise names, `frontend/data/exercise-description-map.json` as instructions fallback, and empty `frontend/data/exercise-gif-map.json` awaiting approved GIF assets.
- Added `frontend/data/EXERCISE_MEDIA_NOTES.md` documenting that videos are placeholders and how to maintain the mapping.
- Integrated thumbnail buttons in `frontend/components/dashboard/workouts-view.tsx` and `frontend/components/dashboard/trainee-detail.tsx` for normal exercises and supersets.
- Added English and Spanish UI labels in `frontend/locales/en.ts` and `frontend/locales/es.ts`.
- Added the shared routine exercise picker `frontend/components/dashboard/exercise-picker-sheet.tsx` and replaced the three ad-hoc pickers with it (`programs-view.tsx` create mode / workout builder / custom day, `workouts-view.tsx` new-workout builder, `assign-workout-modal.tsx`). `ExerciseReferenceDialog` was extracted as a controlled component so each card's "?" opens technique/history without leaving the picker.
- No backend or database files were changed for this feature.
- **Plan assignment with plan-internal routines (2026-11-09).** `POST /workout-plans` returned 400 and `GET /programs/workouts/:id` 500 for the routines a coach creates inside a plan: they live in `localStorage` (`dupla_local_workouts`) under a negative id, but `AssignPlanModal` only ever asked the API for them, so every day rendered as empty (`noExercisesFound`) and the payload carried `exercises: []`. `programs-view.tsx` now exposes `readLocalWorkouts()` / `localWorkoutsFor()` / `resolveWorkout()`, which seed `workoutCache` from `localStorage` (the negative ids are skipped in the network fetch). The assign flow builds every payload first and aborts with a translated message listing the empty days instead of half-assigning the plan, and the failure alert shows the real error message. `controllers/programs.controller.js#getWorkoutById` answers 404 (`/^\d+$/` guard) for a non-numeric id instead of letting Postgres throw a 500.
- **Delete plan confirmation (2026-11-09).** Both `handleDeletePlan` implementations (`FolderDetailView` and `ProgramsView`) ask `window.confirm(t.programs.confirmDeletePlan)` with the plan name before calling `removePlan()`.
- **Exercise dialog without the neon glow (2026-11-09).** `mediaGlow` (blurred thumbnail halo + cyan/magenta radials) and the gradient frame with `shadow-[0_18px_45px_-26px_rgba(0,255,255,0.85)]` were deleted; the GIF panel is now a flat card (`border border-white/[0.08] bg-[#0a0a0f]`).
- **CAMINADORA / ESCALADORA media fix (2026-11-09).** The dataset matcher sent `CAMINADORA` to dataset 2311 ("walking on stepmill"), so the treadmill played a stair-climber GIF and `ESCALADORA` had no row. `migrations/010_caminadora_escaladora.sql` (+ `run-migration-010.js`, already applied to staging) creates `ESCALADORA` from 2311 and re-points `CAMINADORA` at 3666 ("walking on incline treadmill"); `scripts/exercise-dataset/lib.js` separates both movements and `scripts/exercise-dataset/match-overrides.json` pins the two matches so a future `--apply` keeps them.
- **Local API startup crash (frontend "Failed to fetch").** `utils/emailService.js` built `new Resend(process.env.RESEND_API_KEY)` at import time; the Resend SDK throws from its constructor when the key is absent, and `controllers/auth.controller.js` requires that module while booting, so the whole API died on start whenever `RESEND_API_KEY` was missing from `.env`. Every browser request then failed with `TypeError: Failed to fetch` (`trainee-overview.tsx` logged `Failed to fetch workouts`) and no workouts rendered. The client is now created lazily and `sendWithFallback()` logs the email instead of sending in non-production when the key is missing (production still throws). Also `frontend/lib/api.ts` now rethrows network failures with the API base URL (`Cannot reach the API at <url>. Is the backend running?`) and `trainee-overview.tsx` logs the actual error object.
- **RPE/RIR capture and display (2026-12-01).** The DB (`exercises`, `template_exercises`, `exercise_logs`: `rpe`/`rir` as INTEGER 0–10, plus `track_rpe`/`track_rir`) and the API (create/update plan, log set, update log) already supported effort, and the web never offered it: both builders hardcoded `trackRpe: false` / `track_rpe: 0`, `SetLogRow` had no fields, `assign-workout-modal` dropped the flags when loading a workout into its builder, and `trainee-detail` painted logged values in the same grey as an empty cell. Now:
  - `frontend/lib/intensity.ts` (new) is the single colour scale — RIR 0 / RPE 10 red, 5 gold, the easy end green, `undefined` when there is no value — and `frontend/components/dashboard/effort-fields.tsx` (new) is the shared control: two toggle pills (`rpeLabel` / `rirLabel`) that seed `DEFAULT_RPE = 8` / `DEFAULT_RIR = 2`, then a 0–10 `NumberField` painted with its effort colour. It is mounted in `workout-prescription-editor` (which both the session sheet and the coach's trainee detail use), the `programs-view` builders (picker create panel, workout sheet and plan-day editor), the `workouts-view` builder and `assign-workout-modal`. `NumberField` gained an optional `style` prop so a dynamic hex can colour the value (a Tailwind class cannot).
  - `lib/workout-prescription` now initialises the four fields on a new row and, in `buildPrescriptionPayload`, sends `rpe`/`rir` only while their flag is on — so unticking a pill also clears the stored target.
  - `SetLogRow` shows a RPE and/or RIR column when the exercise tracks it (`SET_TABLE_GRID_INTENSITY` widens the shared 5-column template to 7 so headers, rows and superset tables stay aligned), seeds the inputs from the log and then the exercise target, and posts `rpe`/`rir` with `logExerciseSet`/`updateExerciseLog`. Read-only and completed rows, the session header (`Target: … RPE 8`) and `trainee-detail` all paint the value with the shared scale.
  - `models/Workout.js#replaceExercises` wrote `rpe = COALESCE($10, rpe)`, which made a target impossible to clear; the UPDATE now decides with two `hasOwnProperty` flags (new `$19`/`$20`) whether the payload carried the key. `controllers/workout.controller.js#createWorkoutPlan` returns `rpe`/`rir`/`trackRpe`/`trackRir` for the rows it just inserted, like the detail routes already did. No migration.
- **Progression analysis panel (2026-12-03).** The Progression tab plotted a single 1RM line and a flat log list. It now renders a data-agnostic analysis component, so the same UI can be driven by any set-level source:
  - `frontend/lib/progression-analytics.ts` (reworked) turns `ProgressionSetRow[]` — one row per logged set (`date`/`completed_at`, `weight`, `reps`, `set_number`, `rpe`, `rir`, `one_rep_max`) — into chart points, PR flags, period totals and a weekly diagnostic (`improving` / `maintaining` / `stagnant` / `fatigued` / `no-data`). `bestScore` is `number | null`: the first set only establishes the baseline, so a PR is never claimed on the first session and plate-stack sets (`one_rep_max: null`) never enter the mass metrics. Stagnant detection reports the real week count (not a hardcoded `3`).
  - `frontend/components/dashboard/progression-analysis.tsx` (new) is the panel: metric toggles (est. 1RM on by default; max weight, volume and effort are opt-in, each with its own axis/colour), a Month/Year range picker with prev/next arrows, a recharts line chart whose dots are clickable so a tap pins the set detail card, a weekly summary panel with the diagnostic badge and indicator deltas, and Recent Logs with a *Ver todos* dialog. Labels come from `progressionView.*` in both locales; dates use `es-ES` / `en-US` per language.
  - `frontend/components/dashboard/progression-view.tsx` now delegates to `<ProgressionAnalysis exerciseName rows />` and the legacy chart, `ChartPoint`/`ProgressedSet`/`ChartTooltip`/`ChartPointDetail` helpers, the period state and the duplicate Recent Logs list were deleted. The component is mounted with `key={selectedExercise ?? "none"}`, so switching exercise resets metric/range/pinned state instead of carrying it over.
  - `frontend/app/demo/progression/page.tsx` (new) renders four deterministic scenarios (improving, maintaining, stagnant, fatigued) with an EN/ES toggle, so the panel can be reviewed without live data. `progressionView.demo*` keys exist for it in both locales.
  - `progressionView.chartTooltip`, `sessionSets`, `effortRpe` and `effortRir` were deleted from both locales: the first lost its only consumer with the old chart, the other three were never referenced by the new panel.
  - No API or DB change: `GET /workout-plans/users/:id/progression?exercise=…` already returns one row per logged set.
- **Per-user history was readable by anyone (2026-12-03).** `GET /workout-plans/users/:userId/progression` and `GET /workout-plans/users/:userId/exercises` only had `authenticateToken`. Every other route in `routes/workout.routes.js` is vetted by `loadWorkoutPlan`, but these two name a *user*, not a plan — and user ids are sequential, so any signed-in account could walk `1, 2, 3…` and read every other account's set-by-set history. `middleware/user-access.js` (new, `requireUserAccess()`) now applies the same rule as a plan: yourself, an admin, or the coach linked to that trainee in `coach_trainee`. The direction is deliberate — a coach reads their trainee's history, a trainee never reads their coach's. `middleware/plan-access.js` only re-exports the existing `isLinkedCoach` so the link query is not duplicated. No web consumer changed: they all send either the signed-in user's own id (`use-last-session-history.ts`, `exercise-reference-dialog.tsx`) or a linked trainee's id (trainee detail, programs, assign modal, Progression tab). Verified against staging: coach→trainee 200, trainee→self 200, trainee→coach 403, foreign coach 403, admin 200, no token 401, non-numeric id 400.
- **A set could be plotted one day early (2026-12-03).** The payload's `date` is `exercise_logs.completed_at` when the set was logged and falls back to the plan's `scheduled_date`, which is a bare `YYYY-MM-DD`. `new Date("2026-12-03")` parses as *UTC* midnight, so in a negative-offset zone (Venezuela, UTC-4) it lands on 2 Dec 20:00 and the set moves to the previous day, month and week — including the weekly diagnostic, which buckets by local week. `frontend/lib/progression-analytics.ts#parseSetDate` (new, exported) reads date-only values as local midnight and leaves timestamps on the native parse; `normalizeSets` uses it. `completed_at` has `DEFAULT CURRENT_TIMESTAMP` and staging has 0 of 45 rows without it, so the fallback is dormant today — this closes it before it bites. Verified with the seeded 27-set payload: 9 distinct days, 6 Oct → 3 Dec, nothing shifted.
- **Range mode for the progression period filter (2026-12-03).** The chart opened on the current calendar month, so on the 2nd of a month with no sessions the panel showed "no data" while the history sat one month back, and a custom window was impossible. The filter is now a typed period plus a `Mes / Año / Rango` segmented control, `30 días` / `90 días` presets, prev/next arrows that reuse the same bounds and a clickable label that opens the matching picker:
  - `frontend/lib/progression-analytics.ts` gained `ChartPeriod` (`MonthPeriod` / `YearPeriod` / `RangePeriod`), `ChartBucket`, `startOfLocalDay`, `monthPeriod`, `yearPeriod`, `rangePeriod`, `lastDaysPeriod`, `periodMode`, `periodBounds`, `periodLengthDays`, `containsDate`, `periodReferenceDate`, `shiftPeriod`, `isCurrentPeriod`, `bucketForPeriod` and `formatPeriodLabel`. Every window is half-open (`start <= when < endExclusive`) on local midnights, a range's last day is stored as `end` with `addDays(end, 1)` as the exclusive bound, and day lengths are rounded so a DST switch cannot shift a bucket. `buildChartData(sets, { period, dateLocale, massUnit })` buckets by day (≤45 days), ISO week (≤210) or month (beyond) and appends the 2-digit year to month labels once a window is longer than a year, so a 297-day range no longer emits 297 axis ticks; `countPeriodSessions(sets, period)` uses the same predicate, so the "N sesiones" chip always matches the chart. The old `pointKey` helper is gone — buckets are keyed by `bucketStart` / `bucketKey` / `bucketLabel`.
  - `frontend/components/dashboard/progression-period-picker.tsx` (new) holds `MonthGrid` (3×4 with a `‹ year ›` header), `YearGrid` (12-year paging clamped to `minYear`..current year) and `RangeCalendar` (`react-day-picker` range mode, `disabled={{ after: today }}`, es/en locale, 1 month on mobile / 2 on desktop). `PeriodLabelTrigger` is the trigger itself: a real button with `aria-haspopup="dialog"` / `aria-expanded`, a `CalendarDays` icon in range mode, and the popover for whichever mode is active.
  - `frontend/components/dashboard/progression-analysis.tsx` defaults `initialRangeMode` to `"range"` (trailing 30 days) so a fresh month still plots history, re-anchors month/year to the newest set when rows arrive asynchronously, disables the next arrow via `isCurrentPeriod`, and shows a "Ver los últimos 30 días" button in the empty state whenever the visible window is not already that preset. Manual picks clear the pinned point; presets are compared by `start`/`end` timestamps for `aria-pressed`.
  - `progressionView.rangeCustom`, `rangeLast30`, `rangeLast90`, `rangePickRange`, `rangeHint`, `pickMonth`, `pickYear` and `jumpToLast30` were added to both locales.
  - No API or DB change: the filter is applied client-side to the set-level rows the panel already receives. No new dependency either (`react-day-picker` 9.13.2 and `date-fns` 4.1.0 were already in use). Verified `npx tsc --noEmit` and `npx next build` clean, plus a scripted check against the staging 27-set payload (last 30 days → 9 sessions, December → 1, shift round-trips, day/week/month bucket thresholds, 23:59:59 excluded vs 00:00 included, reversed and single-day ranges). Note `npx eslint` cannot run in this repo — there is no `eslint.config.*` and ESLint 10 refuses to start (pre-existing, unrelated to this change).
- **Phantom empty set when the last set is ticked off (2026-12-07).** Ticking the last prescribed set grew the set table by an empty numbered row (badge `4/4` on a 3-set exercise) and unticking removed it. Two `exercise_logs` rows shared the same `(exercise_id, set_number)`: `models/Workout.js#logExerciseSet` blind-INSERTed, and the mobile ✓ button can post the same set twice. The API now upserts inside a transaction that locks the exercise row (no migration, no unique index — the QA fixture reuses one exercise row across sessions), and `frontend/lib/set-logs.ts` (new) is the single way the web reads logs, so every set table sizes itself with `max(sets, maxLoggedSet(logs))` and counts progress by distinct set number. Mobile still needs its half; see *Phantom empty set: one log row per (exercise, set)* at the end of this file.
- **Per-exercise instructions and day deletion in the plan flows (2026-12-08).** The "Customize" sheet of a plan day only let the coach retune loads, so anything the trainee should read ("codos a 45°", "deja 2 en recámara") had to be written in the routine first; the plan builder's note box was a single line, and nothing let a coach drop one day from an assignment. No backend or DB change — `exercises.notes` and the `notes` field of `POST /workout-plans` already existed and `models/Workout.js#createWithExercises` already inserted it. What changed:
  - `PlanDayExercise` gained `notesTouched`. `PlanDayEditorSheet` renders a labelled `<textarea>` (`workouts.coachNote` / `coachNotePlaceholder`, `maxLength` 2000) after `EffortFields` for every exercise — cardio included — and `updateNotes` sets the flag. `AssignPlanModal#handleAssign` sends `notesTouched ? serializeCoachNote(notes, user) : (notes ?? "")`, so an untouched row is forwarded verbatim: a note written by another client (or the mobile app) keeps its author and `createdAt` instead of being re-stamped on every assignment.
  - `BuilderRow` (plan builder + picker create panel) shows the same control with `getCoachNoteDraft`, plus a local `notesTouched` so the trimmed draft cannot eat a trailing space mid-word. `programs.notesOpt` was deleted from both locales; `workouts.coachNote` is reused.
  - `AssignPlanModal#removeDay` clears the day from the timeline together with its edits, its open editor and any pending drag. No bin: the column header (the `LUN` / `MON` label above the card) is the control, as the day chip already is in the plan builder, and it asks with `window.confirm` (`programs.confirmRemoveDay`, naming the routine and the day) before dropping anything; a rest day renders a plain label. That header carries `data-no-long-press` because `day-move-drag.ts` arms the hold-to-drag gesture on any press that is not `input/textarea/select/label/a/[aria-haspopup]/[data-no-long-press]`, so without it a slow tap would be swallowed by the drag instead of deleting. `PlanBuilderSheet` lost its bin too: the day chip toggles the day off and `toggleDay` asks (`programs.confirmRemovePlanDay`) only when that day already holds a routine, so turning off an empty day stays free; both paths go through the same `removeDay`, so there is a single door. A one-line hint under the timeline title (`programs.removeDayHeaderHint`, next to the existing `holdDayToMove` line) says it out loud, because the hover tint alone is not discoverable; it highlights one fragment through a `{hi}…{/hi}` marker that the module-level `withHighlight` helper turns into a gold `<span>`, so the emphasis follows each locale's word order instead of being hard-coded in the JSX.
  - A `StickyNote` marks the days that carry instructions (`dayHasNotes`). With every day removed the confirm button is disabled, a hint explains why, and `handleAssign` refuses with `programs.noDaysLeft` instead of closing the sheet on a success alert. New keys in both locales: `programs.removeDay`, `programs.removeDayHint`, `programs.noDaysLeft`, `programs.hasNotes`, `programs.confirmRemoveDay`, `programs.confirmRemovePlanDay`, `programs.removeDayHeaderHint`.
  - Deleting a day while assigning only affects that assignment; deleting one in the builder edits the saved plan. Validated with `npx tsc --noEmit` (clean), a scripted round-trip of `serializeCoachNote` / `getCoachNoteDraft` against legacy plain-text notes and a two-author JSON history, and `npx next build`, which reports `✓ Compiled successfully` before the environment's 30-second command limit cuts the build off during its type-check/page phase — that type check is the same `tsc --noEmit` gate that passes on its own.
- **Per-limb reps for unilateral exercises (2026-12-09).** A zancada or a remo a una mano is trained one side at a time and the two sides usually need different targets (`10 izq / 12 der`); the app only had one `reps` column, so the coach wrote the pair in the notes and the trainee could only log a single count. Both sides are now first-class:
  - Schema — `migrations/019_unilateral_exercises.sql` (+ `run-migration-019.js`, `npm run db:migrate-019`, applied to staging) adds `exercise_library.is_unilateral`, `exercises.is_unilateral` / `reps_left` / `reps_right`, the same three on `template_exercises`, and `exercise_logs.reps_left` / `reps_right`, plus non-negative CHECK constraints. `db.js` adds the same columns on boot. `exercises.reps` and `exercise_logs.reps_completed` stay `NOT NULL` and keep the **lower** side, so the mobile app, `getProgression` (1RM = weight × (1 + reps/30)) and every legacy reader stay correct with no client change.
  - API — `utils/unilateral-reps.js` (new: `normalizeUnilateralPrescription`, `normalizeUnilateralLog`) is the single place that decides those fallback columns. `models/Workout.js` writes the three plan fields in all five insert paths, in `replaceExercises`' UPDATE and both log writers, and `resolveExerciseRows` now selects `is_unilateral` so a payload that only sends `exerciseLibraryId` inherits the catalog default. `controllers/template.controller.js` persists the pair on `POST/PUT /workout-templates`; `controllers/workout.controller.js` returns `isUnilateral` / `repsLeft` / `repsRight` on every plan and log payload (including the co-op socket event) and accepts `repsLeft` / `repsRight` on `POST/PUT …/logs`. `server.js` adds `el.is_unilateral` to `EXERCISE_LIST_COLUMNS` so the picker knows before it picks.
  - Web — `frontend/lib/unilateral.ts` (new: `isUnilateralExercise`, `isUnilateralName`, `repsPair`, `formatSetReps`) and `frontend/components/dashboard/reps-pair-field.tsx` (new: `RepsPairField`, `UnilateralToggle`) are shared by every surface. `ExercisePickerSheet` returns `isUnilateral`; the builders (`workouts-view`, `programs-view` ×3, `assign-workout-modal`, `workout-prescription-editor`, plan-day editor) show an *Unilateral* pill that seeds both sides from the existing target, swap the Reps input for Izq/Der fields and send `is_unilateral` / `reps_left` / `reps_right`. `SetLogRow` logs and prints `10/8` per set (the completed/spectator rows and the "Anterior" cell included), the header reads *Reps Izq/Der*, and the target line prints the pair. Locale keys `workouts.repsLeft`, `repsRight`, `repsPairColumn`, `unilateral`, `unilateralHint` were added to both languages.
  - Validation — `node --check` on every touched backend file, a self-check script for the two helpers (8 cases: bilateral passthrough, flag-only seeding, pair-only detection, explicit `false` override, one-sided mirroring, log lower-side derivation, string coercion), `node run-migration-019.js --dry-run` then the real run (188 catalog rows flagged, 1 plan row backfilled, 0 pairless unilateral exercises), a `information_schema` read confirming all nine columns, and `npx tsc --noEmit` clean. Not verified: the browser flows (no API restart in this session) and the mobile app.
- **Unilateral row height, hidden history and a reps series (2026-12-09).**
  - Session table — the `Izq` / `Der` markers rode *inside* every set row (`RepsPairField compact`), so each unilateral row was one line taller than a bilateral one and squeezed the ✓. `RepsPairField` now takes `labelPlacement?: "above" | "inside" | "none"`; `SetLogRow` passes `none` and the new `RepsColumnHeader` in `workouts-view.tsx` paints *Reps* with `Izq` / `Der` under it, once per table, in a `grid-cols-2 gap-1` that mirrors the pair (normal and superset headers). Each input keeps `aria-label="Izq: Reps"`, the pair uses the weight field's `py-1.5` so a row has one height in both modes, and the four builder sites keep `labelPlacement="inside"`.
  - History — the catalog import left five names with a trailing space (`'CURL MARTILLO UNILATERAL '`) and `getProgression` compared names exactly, so a routine saved with the trimmed name found zero logs: empty "Anterior" chips and an empty Progression chart. `getProgression` now compares `lower(btrim(e.name)) = lower(btrim($2))` (translations too — the convention `server.js` already used), `getUniqueExercises` selects `DISTINCT btrim(COALESCE(t.name, e.name))`, and `resolveExerciseRows` trims every returned name, which covers all five insert paths. `migrations/020_trim_exercise_names.sql` (+ `run-migration-020.js`, `npm run db:migrate-020`, applied to staging) cleans what is stored: `exercise_library` 5 rows, `exercises` 1 row, plus `template_exercises` / `exercise_translations`; idempotent, skips a catalog row whose trimmed name is already taken, and loses no history (`exercise_logs` joins by `exercise_id`).
  - Progression — new *Reps* series: `NormalizedSet` parses `repsLeft` / `repsRight`, `ChartDatum` carries `reps` / `repsLeft` / `repsRight`, and `aggregateGroup` sums `left + right` per unilateral set (falling back to `reps`, which only holds the weak side). `MetricKey` gains `"reps"` (`#ff7a45`, fourth in `METRIC_ORDER`) with a right `YAxis yAxisId="reps"` (`allowDecimals={false}`, hidden while volume owns that edge) and a `Line`; an exercise whose sets are all `weight = 0` auto-enables reps and turns 1RM off, and the left mass axis hides when neither 1RM nor max weight is on. `MetricValueRows` prints `17 (10/7)`, while `LogRow` / `BestSetLine` print `10/7` through `formatSetReps` (that started as a local `formatRepsPair`, folded into `lib/unilateral.ts` in the follow-up below). New key `progressionView.metricRepsLabel` in both locales.
  - Reps pair rendering — a set that *stores* a pair now always prints as a pair, `10/8` and also `10/10` when both sides matched: collapsing `10/10` into a single `10` made a per-side exercise look like a bilateral, half-logged set. `formatSetReps` (`frontend/lib/unilateral.ts`) decides it from the stored `reps_left` / `reps_right`, so the `unilateral` option is gone from its signature and its three call sites in `workouts-view.tsx` (`{ unilateral }` dropped); a log saved before migration 019 stores no side and keeps its single count. The prescription editor's block chips (`previous-session-chips.tsx`) printed `62.5×12` straight from `set.reps` (the weak side) and now go through the same helper, so a unilateral block reads `62.5×10/8`. The chart's local `formatRepsPair` was replaced by `formatSetReps` as well, so `LogRow`, `BestSetLine` and the table can never disagree. Static check: 11 assertions on the helper (bilateral passthrough, equal sides, different sides, legacy pair-less log, half-written pair, camelCase payload, empty source, zero sides, custom separator) — all green, `npx tsc --noEmit` clean, `npx next build` ✓.
  - Validation — `node --check` on `models/Workout.js` and `run-migration-020.js`, `node run-migration-020.js --dry-run` then the real run (5 + 1 rows trimmed, 0 left dirty), a model-level probe (`Workout.getProgression` returns the 3 logs for both `'CURL MARTILLO UNILATERAL'` and the padded spelling, `getUniqueExercises` has 0 dirty names), `npx tsc --noEmit` clean and `npx next build` ✓ (16/16 pages). Not verified in a browser — the API and the frontend were not restarted in this session.
- **The *Unilateral* pill only shows up on per-side movements (2026-12-09).** The pill was painted on every picked row, so a bilateral exercise looked like it had a mode to switch and the builder read as if everything were per-side. The rule now lives in `frontend/lib/unilateral.ts#suggestsUnilateral` — `isUnilateralExercise(ex) || isUnilateralName(ex.name)`, i.e. the stored flag *or* a name the heuristic recognises — and every builder gates the pill on it: `workouts-view.tsx#BuilderRow`, `programs-view.tsx#BuilderRow`, `PlanDayEditorSheet`, `assign-workout-modal.tsx#BuilderRow` and `workout-prescription-editor.tsx`'s row. A detected row still turns itself on (that is what `ExercisePickerSheet` returns, now through the same helper, so a catalog whose `is_unilateral` was never seeded still starts the row with a pair) and the coach can turn it off; because the name test is part of the rule, switching it off never hides the way back on. `UNILATERAL_NAME_PATTERN` also gained `sentadilla pistol` so the web heuristic matches migration 019's SQL seed exactly. `npx tsc --noEmit` clean, `npx next build` ✓.
- **Streaks that survive rest days (2026-12-09).** The trainee dashboard's "Rachas" stat was a stub — `calculateStreak()` in `trainee-overview.tsx` returned a hardcoded `0` and the tile was a plain `<div>` — and even a real count of consecutive days could never hold on a Mon/Wed/Fri plan, because every rest day would reset it. The stat is now a button that opens a panel where the trainee declares which days they train and sees the history behind the number:
  - Schema — `migrations/021_training_days.sql` (+ `run-migration-021.js`, same `--dry-run` / `--production` + `CONFIRM_PROD_MIGRATION=YES` shape as 019/020; applied to staging and to production) adds `users.training_days SMALLINT[] NOT NULL DEFAULT '{1,2,3,4,5,6}'` with the idempotent `users_training_days_check` (`cardinality >= 1 AND training_days <@ '{1,2,3,4,5,6,7}'::smallint[]`). ISO weekdays (1 = Monday … 7 = Sunday) as plain numbers, beside `language`, because it is a single-value per-user preference rather than something worth a row per user; `db.js` creates the column on boot and repeats the same additive `ALTER … IF NOT EXISTS`.
  - API — `controllers/user.controller.js` gains `getTrainingDays` / `updateTrainingDays` / `getStreakAttendance`, routed in `routes/user.routes.js` as `GET|PUT /users/:userId/training-days` and `GET /users/:userId/streak?days=120&tz=America/Caracas`, all behind `authenticateToken` + `requireUserAccess()` (user ids are sequential, so an unguarded read would leak attendance). `PUT` rejects a non-array, a non-integer, anything outside 1…7 and an empty selection with `400`, then stores the de-duplicated sorted list; `GET /streak` clamps `days` to 7…400, checks `tz` against `^[A-Za-z0-9_+\/-]{1,64}$` and maps Postgres `22023` to `400`.
  - Attendance — a day counts when **either** the plan was ticked complete (`workout_plans.completed_at`) **or** at least one set was logged (`exercise_logs.completed_at`), `UNION`ed so a fully completed session is never counted twice. `completed_at` is UTC (the session is pinned to UTC in `db.js`), so every row goes through `(completed_at AT TIME ZONE $tz)::date` before the window filter and comes back as `to_char(day,'YYYY-MM-DD')`: the client indexes those keys against its own local days, and a 22:00 session in UTC-4 no longer drifts into tomorrow — the `parseSetDate` failure mode, closed here before it could bite.
  - Web — `frontend/lib/streaks.ts` (new) is the pure walk: `isoWeekday` (`getDay()` 0 → 7), `dayKey` / `dayKeyOf` (a bare `YYYY-MM-DD` passes through untouched, a timestamp is converted exactly once), `addDays`, `normalizeTrainingDays`, `buildStreakDays`, `computeStreak`. Each day is `trained` (counts, and is flagged `bonus` when it lands on a rest day), `missed` (a training day in the past with no attendance — breaks), `rest` (neutral, never breaks) or `pending` (today, still in progress — neutral, so the card does not read 0 at 9 a.m.).
  - Panel — `frontend/components/dashboard/streaks-modal.tsx` (new) shows current / longest / sessions for the **draft** selection so toggling a day previews the streak before saving, seven day pills (`aria-pressed`, presets for all / Mon–Fri / M–W–F), a four-week status grid with a legend, the last five attended days (bonus days badged) and a save button disabled until something changes and at least one day survives. Both reads leave in one `Promise.all`; a failure renders a retry, and `onSaved` hands the saved days back so the stat above updates without a reload.
  - Dashboard — `trainee-overview.tsx#calculateStreak` is gone; `fetchData` also requests `/users/:id/streak` with the browser's `Intl` timezone, `useMemo` computes the summary, and the streak tile is now a `<button aria-haspopup="dialog">` with the `ChevronRight` hover treatment that shows `--` until the first response instead of a number it cannot back up.
  - Locales — new `streaks.*` block (title, subtitle, current/longest/sessions, `windowHint`, presets, legend, `loadError` / `saveError` / `retry` / `save` / `saving` / `saved` / `close`, `weekdayShort` and `weekdayLong`) plus `traineeOverview.openStreaks`, in both `en.ts` and `es.ts` — `TranslationKeys = typeof en`, so an ES-only edit would fail `tsc`.
  - Validation — `npx tsc --noEmit` clean, `npx next build` ✓ (16/16 pages), `node --check` on the four touched backend files, `node run-migration-021.js --dry-run` then the real run on staging (`users.training_days ARRAY default '{1,2,3,4,5,6}'::smallint[] nullable=NO check=yes · users=20 unset=0 invalid=0`), a read-only run of the endpoint's SQL against staging (trainee 2 → 11 distinct days inside the window, no duplicate or malformed keys, `Not/AZone` rejected with `22023`), and 12 scripted assertions on `lib/streaks.ts` (Mon/Wed/Fri rest days never break, a missed training day does, rest-day bonus, full seven-day run, weekend-neutral longest, pending today, normalization, ISO weekday, no UTC day drift, DST arithmetic, window clamps, duplicate keys). Not verified in a browser this session.
- **Long exercise names wrap instead of truncating (2026-12-09).** The routine panels cut the name with an ellipsis and, worse, the flex rows around it had no `min-w-0`: a flex child defaults to `min-width: auto`, so the name kept its full one-line width, pushed the row past the sheet and turned the *Nueva Rutina* body (`overflow-y-auto`, which computes `overflow-x: auto`) into a horizontally scrollable area where the *Unilateral* pill and the X sat off-screen. Every surface that prints an exercise name now wraps and every flex/grid parent can shrink:
  - Session sheet — `workouts-view.tsx` (`ExerciseSetSection` name and `SupersetRowWrapper`: the row is `items-start`, the name `min-w-0 flex-1 break-words`, the dumbbell `mt-0.5 shrink-0`, the progress badge stays `ml-auto shrink-0`).
  - Builders — `workouts-view.tsx#ExerciseRow` (picker button `min-w-0 flex-1`, name `min-w-0 flex-1 break-words`), `assign-workout-modal.tsx#BuilderRow`, `programs-view.tsx#BuilderRow` plus its expanded routine list (`items-start gap-2`, sets/weight `shrink-0`) and `workout-prescription-editor.tsx`.
  - Pickers and read-only views — `exercise-picker-sheet.tsx` (`line-clamp-2` → `break-words`, text column `min-w-0`), `progression-view.tsx` (picker rows `items-start gap-2`, checkmark `shrink-0`), `trainee-detail.tsx` (notes header `items-start gap-3`), `exercise-reference-dialog.tsx` (title).
  - Number inputs — the Sets / Reps / Weight cells and the RPE / RIR cells carried `min-width: auto` too, so on a phone-width sheet the 3-column grid could not shrink below an `<input>`'s intrinsic width (~20 characters) and the horizontal scrollbar came back even after the name wrapped; `workouts-view.tsx#ExerciseRow` (both the cardio 2-column and the 3-column grid) and `effort-fields.tsx` now add `min-w-0` to those cells.
  - Validation — `npx tsc --noEmit` clean, `npx next build` ✓ (16/16 pages, *Compiled successfully in 11.2s*, TypeScript 15.4 s), and `next dev` serving `GET /dashboard 200`. The compiled chunks were grepped for the class strings: `min-w-0 flex-1 break-words` present in `workouts-view`, `assign-workout-modal` and `programs-view`, and the old `min-w-0 truncate font-semibold text-white` down to 0 matches (it only survived in the stale `.next/dev` cache of the previous session). The coach confirmed the wrap in the browser. No API, schema, payload or locale change — CSS only, so `WEB_TO_MOBILE.md` records it as *Not needed*. A failed earlier attempt looked like "no changes" because no server was running: `npm run build` had simply never been re-run and the tab held the old chunks (`next-env.d.ts` also flips between `./.next/types` and `./.next/dev/types` depending on whether `next build` or `next dev` wrote it last, so it is left out of the commit).
- **One leg-curl exercise instead of two (2026-12-10).** The catalogue held `CURL FEMORAL` (id 16, dataset 0586) and `LEG CURL TUMBADO` (id 89, no media) for the same machine. The coach's routine list showed the second one — its name comes from its published Spanish translation ("Curl femoral tumbado en máquina") — while the GIF, the 7 Spanish instruction steps and 194 of its 485 logged sets sat on the first one, and the picker offered both. They are now one row (89), applied to staging and to production:
  - Schema — `migrations/022_merge_curl_femoral_lying.sql` (+ `run-migration-022.js`, `npm run db:migrate-022`) does it in a single transaction. The keeper inherits `dataset_id`/`gif_file`/`thumb_file`/`body_part`/`equipment`/`target_muscle`/`muscle_group`/`secondary_muscles`/`instructions_es`/`instructions_en`/`instruction_steps_es`/`media_attribution` from 16, never overwriting a value it already had; `exercises.exercise_library_id` and the `exercises.name` snapshot are re-pointed (273 plan rows on production), `template_exercises.name` follows (6 rows), and then `exercise_translations` plus the legacy row are deleted. The Spanish translation of 89 is only *created* when the keeper has none, so the published "Curl femoral tumbado en máquina" (source `ai`) kept its name, source and confidence. `name_norm` is unique and 89 keeps `LEG CURL TUMBADO`, so the freed `curl femoral` slug cannot collide with the keeper's.
  - Guards — the runner leaves the catalog alone when only one of the two rows exists with media and no history, and aborts if the merge would change `exercise_logs`/`exercises` totals, if a deleted translation reappears under the keeper, if a template row still carries the old name, or if the template count changes. The production dry run printed `#16 plans=122 logs=194 / #89 plans=151 logs=291` → `273 / 485` with `exercise_logs=7918` and `exercises=3832` untouched.
  - Repo — `frontend/data/exercise-video-map.json` and `frontend/data/exercise-description-map.json` lost the now-dead `CURL FEMORAL` key (`LEG CURL TUMBADO` already had its own video and description, so nothing was re-mapped); the `scripts/export-exercise-library.js` snapshot moved to 1402 rows / 164 old after the re-export reported `Validación: OK (19/19)`.
  - Rollback — each run writes `backups/exercise_merge_022_<ts>.json` (both catalog rows, the plan-row ids, the template ids and the translations); re-inserting the legacy row and re-pointing the ids restores the previous state. The path was rehearsed on staging before the production run.
  - Validation — `--dry-run` then the real run on staging (1403 → 1402 catalog rows, `sin_gif` 86 → 85, 54 logs / 61 plan rows unchanged, and a second run reporting `Nothing to merge`), the JSON rollback restoring staging exactly, the production dry run and run, and both endpoints against the deployed API: `GET /exercises?search=femoral` now returns a single "Curl femoral tumbado en máquina" (id 89, `dataset_id 0586`, `gif_url`, `thumb_url`) instead of the duplicate pair, and `GET /exercises/lookup?name=Curl femoral tumbado en máquina` answers with the GIF and 7 instruction steps instead of nulls.



**Rolled out to production 2026-12-09** (`ca15925` API + schema, `ed64cd3` web, `92ea96b` docs; `b1548ea..92ea96b`
on `main`). Order matters again — `controllers/user.controller.js` selects `users.training_days` — so the schema
went first: `CONFIRM_PROD_MIGRATION=YES node run-migration-021.js --production --dry-run` on
`mainline.proxy.rlwy.net:56505/railway` reported `users.training_days missing` before and
`ARRAY default '{1,2,3,4,5,6}'::smallint[] nullable=NO check=yes · users=60 unset=0 invalid=0` after, then the
same command without `--dry-run` committed it (`✅ Migration 021 completed`). Railway redeployed on its own —
`GET /api/v1/version` answers `build: 92ea96b6…` with `startedAt 2026-12-10T00:38:59Z` — and the three new
routes answer `401` unauthenticated where they answered `404` before, while `GET /exercises?search=zancada&limit=3`
still answers `200`. Vercel reports the same commit: the `/dashboard` i18n chunk served by `duplagym.vercel.app`
carries `Rachas`, `trainingDaysTitle`, `openStreaks`, `atLeastOneDay` and `historyEmpty`, and the dashboard chunk
carries `trainedDates`. A read-only read of production afterwards: 60 users, all on the default week, `invalid=0`,
`empty=0`.








## Railway and mobile catalog findings

A read-only GET to the public Railway exercise endpoint succeeded once and returned 164 exercise rows. The response had `id`, `name`, `muscle_category`, `video_url`, `created_at`; no description field. There were 155 mobile static URLs matched to 155 current catalog names; 9 catalog exercises lacked a mapped URL. The `video_url` column had 155 nonempty values, but they were not valid URLs (example value `EJEMPLO`), so the web validates any catalog URL and prefers the static mobile map. The mobile `exercise_gifs.json` was `{}`.

A later repeat request to the same API returned 404 `Application not found`. It is not clear whether this is temporary or the public endpoint/service URL changed. Avoid assuming it is still reachable; investigate endpoint availability only if needed. No credentials were copied into this handoff. Do not query user data.

## Validation already run

- Frontend `tsc --noEmit`: passed.
- Frontend `npm run build`: passed twice. Next warned that the repository root was inferred from multiple lockfiles (`package-lock.json` at root and `frontend/pnpm-lock.yaml`); build itself succeeded.
- ESLint was not run: `eslint` is not installed in the frontend dependency set; `npm exec eslint` prompted to download a package, and the prompt was cancelled. Do not accept/install unrequested packages just to run lint.

## Known follow-up / QA targets

1. **Duplicate superset thumbnails — resolved 2026-11-24.** `SupersetRowWrapper` in `workouts-view.tsx` renders `ExerciseReferenceButton` only with `setNum === 1` (`workouts-view.tsx:772`), and the large header thumbnail lives once in `ExerciseSetSection` (`workouts-view.tsx:911`), outside the round loop. `trainee-detail.tsx` was already gated to round 1. Only the visual check remains: open a superset session and confirm one reference button per exercise, not one per round.
2. Test the reference button in both pages as coach and trainee, normal exercise/superset/cardio, no history, one history session, multiple sessions and no mapped video.
3. Validate YouTube URL parsing for `youtu.be`, `watch?v=`, `/shorts/`, and check behavior when embedding is disabled/restricted. The current iframe may show YouTube's own unavailable message; consider an explicit inline fallback state if it can be detected reliably. Do not redirect automatically.
4. Check whether the session workout detail is a modal on narrow screens and whether the nested exercise Dialog behaves well and remains scrollable/mobile responsive.
5. The public exercise endpoint returned a 404 on repeat during this session. Confirm the configured frontend API URL/service is correct before declaring live progression/API QA complete.
6. Confirm `frontend/data/exercise-video-map.json` and `exercise-description-map.json` contain exactly expected current static values; do not map ambiguous aliases without manual review.
7. Optional only if a real, approved GIF source is provided: populate `exercise-gif-map.json`. It is intentionally empty now.
8. Re-run TypeScript and build after any changes.
9. **Exercise picker QA.** Open each routine builder (programs create mode, program workout builder, plan custom-day editor, workouts-view new workout, assign-workout modal) and confirm the shared picker opens above the sheet (it renders at `z-400` while the builders sit at `z-200`), that search/chips/paging work, that the "?" dialog opens on top of the picker and closes back to it, and that picking an exercise fills the row it was opened from and leaves any other empty row untouched. Repeat in Spanish.
10. **Local env/process hygiene.** Add `RESEND_API_KEY` to `.env` if real emails are needed locally; without it the API now boots and logs the email payload instead of sending. Also note that duplicate `npm run dev` / `nodemon server.js` chains can be left running in this workspace — two nodemon instances were alive at once and the second one crash-loops on `EADDRINUSE :3001`. Keep a single API process before QA.
11. **Plan assign / delete / cardio labels QA (2026-11-09).** Restart the API so `GET /exercises/lookup` serves the new rows, then: create a standalone plan whose routine is created inside the plan (stored in `localStorage`), assign it and confirm no 404/500, every day populated and the routine's exercises listed in the day panel; delete a plan and confirm the browser confirmation appears and cancelling keeps it; open the "?" dialog for `CAMINADORA` (treadmill GIF `3666-rjiM4L3.gif`, no halo) and `ESCALADORA` (stepmill GIF `2311-j9Q5crt.gif`). Also confirm a plan day with zero exercises aborts with the "These days have no exercises…" message instead of posting a 400.
12. **Plan-internal routines are still browser-local.** The routines created inside a plan are only written to `localStorage` (`dupla_local_workouts`); a plan created in another browser/device assigns those days as empty and now fails loudly instead of half-assigning. Persisting them server-side (`POST /workout-templates` with `programId: null`) is the pending follow-up if plans must be portable.

## Useful commands (PowerShell, run inside `frontend`)

- Type check: `..\frontend\node_modules\.bin\tsc.cmd --noEmit` when current directory is repo root; or `node_modules\.bin\tsc.cmd --noEmit` when already inside `frontend`.
- Production build: `npm run build`.

## Important constraints

- Do not change the mobile repo as part of this web task.
- Do not write to Railway or query/copy user data.
- Railway catalog determines which exercises are current; static mobile map supplies placeholder links/instructions only.
- Never embed the anatomy/muscle image. The video must play inline only after user interaction, with no autoplay or automatic external navigation.
- Preserve prior coach/trainee note-history behavior and set logging.

## Follow-up session 2026-11-06 — exercises without video

**Problem reported:** no video or thumbnail was visible for any exercise while reviewing a workout session. Root cause was twofold: (1) the displayed video required a unique catalog match, so any exercise whose name is not in the catalog (for example `Bicep Curls`, `Pull Ups`) rendered the "unavailable" state even when the static map had a URL; (2) 9 catalog exercises have no static map entry, and every catalog `video_url` is a placeholder (`EJEMPLO`), so they had nothing to show.

**What changed:**

- New `services/youtubeSearchService.js`: searches YouTube for the exercise name (technique-biased query), parses `ytInitialData`, ranks the candidate `videoRenderer` titles (token match against the exercise name, bonus for technique/tutorial wording) and returns `{ videoId, title, thumbnailUrl, embedUrl, searchUrl, source }`. Hits cache 7 days and misses 6 hours in memory; results with no title match are rejected so an unrelated video is never embedded.
- New public endpoint in `server.js`: `GET /api/v1/exercises/video?name=<exercise name>` (400 without `name`, 200 with `videoId: null` when nothing matched).
- `frontend/lib/exercise-media.ts`: added `getYouTubeSearchUrl`, `ExerciseVideoLookup` and `lookupExerciseVideo` (per-name promise cache so multiple rows do not re-request).
- `frontend/components/dashboard/exercise-reference-dialog.tsx`: resolution order is now GIF → static map → valid catalog URL → name-based YouTube lookup. The catalog-match gate was removed from `canShowVideo`. The thumbnail button shows a spinner while the lookup runs, and the About tab shows "Searching a YouTube reference video…" then, when nothing is found, the no-video message with a "Search on YouTube" link.
- New locale keys `searchingVideo` and `searchOnYouTube` in `frontend/locales/en.ts` and `frontend/locales/es.ts`.
- Documentation updated: `frontend/data/EXERCISE_MEDIA_NOTES.md` and `WEB_TO_MOBILE.md`.

**Validation run:** `node --check` on the service and `server.js`; service exercised directly for `Pull Ups`, `Bicep Curls`, `SALTO DE CUERDA`, `SHORT FOOT` and the 9 catalog exercises without mapped video — all resolved to technique videos; nonsense input returns `videoId: null`; endpoint returns 200/JSON on the local API and 400 without `name`; `npx tsc --noEmit` in `frontend` passes.

**Pending:** browser QA of the thumbnails/player (coach and trainee views).

**UI polish session 2026-11-06 (exercise media placement):**

- `ExerciseReferenceButton` now has two variants: `compact` (48×64, unchanged, used in superset rows) and `card` (16:9 media card `w-24`/`sm:w-32`/`lg:w-36` with gradient, "VIDEO" chip and a YouTube-style red play badge; hover lift + cyan glow).
- `ExerciseSetSection` header in `workouts-view.tsx` was re-laid out: number badge → name + progress pill (`0/3`, now colour-coded) → target line → 1px progress bar on the left column, with the media card pinned to the right. The count is no longer squeezed between the name and the thumbnail.
- `trainee-detail.tsx` exercise header uses the same structure and `variant="card"` (both `card` usages were later replaced by the `hero` panel — see the next session).
- Fixed QA target #1: superset thumbnails render only on round 1 (`setNum === 1`), so no more duplicate thumbnails per set.
- Validation: `npx tsc --noEmit` passes; `/dashboard` compiles and returns 200 on the Next dev server.
**Media hero panel session 2026-11-06 (superseded — the hero panel was removed in the next session):**

The agreed Option B layout is implemented. The ugly header was caused by the `card` media card competing with the exercise name, the `0/3` pill and the progress bar inside a single flex row, so names truncated (for example `BARRA T CO…`) and the card floated misaligned above the sets table.

- `ExerciseReferenceButton` variants are now `compact` (64×48, unchanged; superset rows and non-current exercise headers) and `hero` (full-width 16:9 media panel). The old `card` variant is gone.
- Hero panel: `aspect-video` capped at `max-h-[240px]` in cards (`260px` inside the dialog), `object-cover` thumbnail, `VIDEO` chip, 56px red play badge and a `⤢` expand button that opens the same dialog. Media is still click-to-play only — no autoplay, no automatic navigation to YouTube.
- Neon glow is layered: (a) a blurred copy of the thumbnail (`scale-110 blur-2xl opacity-35`) so the halo adopts the video's own colours, (b) two soft radial glows (`rgba(0,255,255,.35)` + `rgba(255,0,200,.3)`), (c) a 1px gradient border wrapper (`from-[#00ffff]/60 via-white/[0.08] to-[#ff00c8]/45`). All of it lives inside the card's existing `overflow-hidden`, so the Sheet never gains horizontal scroll.
- Action chips under the panel (shared `ExerciseMediaActions`, used by the hero card and the dialog About tab): `Ver vídeo` (opens the dialog and plays), `YouTube` (explicit external watch link), `Compartir` (`navigator.share`, clipboard fallback showing "Enlace copiado") and `Cómo hacerlo` (opens the About tab and smooth-scrolls to the instructions).
- The same hero panel replaces the old player block inside the exercise dialog About tab, so card and dialog are visually identical; the iframe still only mounts after a click.
- Where it renders: `workouts-view.tsx` (`ExerciseSetSection`) and `trainee-detail.tsx` (`renderSingle`) accept a `showVideoHero` flag that is true only for the first **single** group with an unlogged set (`completed < max(sets, logs.length)`). Superset groups keep their round-1 compact thumbnails.
- Thumbnail quality: `getYouTubeThumbnailUrl(videoId, "max" | "sd" | "hq")` plus a `VideoThumbnail` helper that degrades `maxresdefault → sddefault → hqdefault` on error (guarded, cannot loop). Hero and dialog start at `max`; compact stays at `hq`.
- New locale keys in `frontend/locales/{en,es}.ts` under `workouts`: `watchVideo`, `openOnYouTube`, `shareVideo`, `copied`, `howTo`, `expandVideo`.

**Validation run:** `npx tsc --noEmit` in `frontend` passes after all edits. ESLint was not run: the repo has no `eslint.config.*` and the installed `eslint` is v10, so it refuses to start (do not install packages just to lint).

**Pending browser QA:** hero at 380/768/1440px in light and dark; confirm the blurred halo does not create horizontal scroll in the Sheet/Dialog; confirm `Compartir` falls back to the clipboard on desktop; check an exercise whose video has no `maxresdefault` (fallback chain) and one with no resolvable video (dashed/no-media state).

**Known limitation:** a workout made only of supersets never shows the hero panel (supersets intentionally keep the compact thumbnails).

**Card header thumb session 2026-11-06 (current):**

The hero panel was removed after reviewing the mobile card: the exercise header is now a portrait thumbnail on the left plus the name/target/progress stack on the right, so the card reads like the mobile app instead of carrying a full-width video block.

- `ExerciseReferenceButton` variants are now `thumb` (new: 56×68, `sm` 80×64, `object-cover`, small play dot, opens the same exercise dialog) and `compact` (64×48, unchanged — superset rows, round 1 only). The `hero` variant and its code are gone: `heroTrigger`, `noMediaPanel`, `handlePlayFromChip`, `autoPlayRef`, `Maximize2`, plus the `showVideoHero` / `currentGroupIndex` / `firstIncomplete` wiring and the `index` prop of `ExerciseSetSection`.
- Card header markup (both pages): `py-3 pl-3 pr-4`, thumb (`shrink-0`) + `min-w-0 flex-1` text column; the `0/3` pill stays right-aligned in the name row and the 1px progress bar sits under the target line. The sets table was not touched.
- Thumbnails: new `mq` quality in `getYouTubeThumbnailUrl` (`mqdefault`, clean 16:9, ~10 KB) and a `getSmallerYouTubeThumbnail` helper for the fallback chain `max → sd → hq` / `mq → hq`. `VideoThumbnail.onError` uses it, so a missing size can never loop; the dialog still starts at `maxresdefault`.
- `ExerciseMediaActions` (Ver vídeo / YouTube / Compartir / Cómo hacerlo) now renders only inside the dialog About tab; the dialog itself is unchanged.
- Locale keys `watchVideo`, `openOnYouTube`, `shareVideo`, `copied`, `howTo` remain in use in the dialog; `expandVideo` is no longer referenced (kept in `en.ts`/`es.ts` to avoid churn).

**Validation run:** `npx tsc --noEmit` in `frontend` passes; `/dashboard` recompiles and returns 200 on the already-running Next dev server (port 3000).

**Pending browser QA:** exercise card at 380/768/1440 px in light and dark — the name must not truncate awkwardly next to the 56 px thumb, the 68/80 px thumb must not overflow the card, the Sheet must keep having no horizontal scroll, an exercise with no resolvable video must show the dumbbell fallback, and the dialog must still open from the thumbnail. Superset rows should look unchanged.





## Production rollout 2026-11-09 (staging work promoted)

The exercise-reference work, the dataset catalog and the plan-assignment fixes were promoted to
production. Nothing was rebuilt from scratch; this section records what the live environment now
contains and what is still manual.

**Database (`mainline.proxy.rlwy.net:56505/railway`, 164 → 1403 `exercise_library` rows)**

- `CONFIRM_PROD_MIGRATION=YES node run-migration-009.js --production` — 15 dataset columns added,
  `name_norm` backfilled, snapshot table `exercise_library_backup_20261106` created.
- `scripts/exercise-dataset/import.js --apply` against the production `DATABASE_URL` — 78 catalog
  rows enriched in place, 1238 dataset rows inserted (same buckets as staging: 3 ambiguous,
  83 unmatched, 22 conflicts skipped).
- `CONFIRM_PROD_MIGRATION=YES node run-migration-010.js --production` — `CAMINADORA` (id 142) now
  points at dataset 3666 and `ESCALADORA` was created as id 1417 from dataset 2311.
- Off-database copy of the original 164 rows: `backups/production-exercise-library-*.json`
  (git-ignored).

**Media**

- `node scripts/exercise-dataset/sync-media.js --copy` filled
  `C:\Users\admin\Documents\GitHub\Dupla-exercises-media` (1324 GIFs + 1324 thumbnails, 131 MB),
  now published as the public GitHub repo `vcmxs/Dupla-exercises-media` at commit
  `d3e64b9f1e1dab64150e81b845f0e30e88dd719a`. A single 131 MB pack was rejected by GitHub, so the
  history is eleven ~250-file commits pushed one by one.
- `EXERCISE_MEDIA_BASE` is optional from now on: `server.js` and
  `frontend/lib/exercise-media.ts` default to the pinned jsDelivr URL
  `https://cdn.jsdelivr.net/gh/vcmxs/Dupla-exercises-media@d3e64b9f1e1dab64150e81b845f0e30e88dd719a`
  (also verified with HTTP 206, as was
  `https://raw.githubusercontent.com/vcmxs/Dupla-exercises-media/d3e64b9/...`). Setting
  `EXERCISE_MEDIA_BASE` on Railway / `NEXT_PUBLIC_EXERCISE_MEDIA_BASE` on Vercel still overrides it and
  is what to do whenever the media repo or the CDN changes.


**Verified after the deploy of `e1a721f`**

- `GET /api/v1/exercises` → `200` with `source`, `dataset_id`, `gif_file`, `thumb_file`, `gif_url`,
  `thumb_url`; `?source=dataset&limit=5` returns 5 rows, all with `gif_url`.
- `/api/v1/exercises/lookup?name=caminadora` → `CAMINADORA`, dataset 3666, treadmill GIF
  (`206 image/gif` on jsDelivr); `?name=ESCALADORA` → dataset 2311.
- `?search=curl barra` → `CURL DE BÍCEPS CON BARRA Z`; categories → 19.
- Media coverage: 165 catalog rows (79 with a GIF) + 1238 dataset rows (all with a GIF) = 1403 rows.
- Vercel serves a build whose `/dashboard` chunk contains the pinned media base, so web and mobile
  consume the same enriched endpoint.

**Code**

- Push to `main` redeploys Railway (API) and Vercel (web). The push must always come **after**
  migration 009: the deployed `GET /api/v1/exercises` selects `dataset_id`, `gif_file` and
  `thumb_file`, so code without the schema returns 500 for the catalog used by web and mobile.
- `.gitignore` now excludes `.expo`, `frontend/tsconfig.tsbuildinfo`, the OAuth credentials JSON,
  `temp_landing`, `gym-training-fronten old` and `backups/` so they can never be pushed.

**Still manual / pending**

- Optional: set `EXERCISE_MEDIA_BASE` / `NEXT_PUBLIC_EXERCISE_MEDIA_BASE` in the Railway and Vercel
  dashboards (no CLI is installed in this workspace). The code already defaults to the pinned
  jsDelivr URL, so this is only needed to move media to another CDN or commit.
- Browser QA of the five fixes listed in the previous section (assignment with plan-internal
  routines, delete-plan confirmation, GIF from the catalog, Spanish strings).
- Phase 2 for plan-internal routines (server-side persistence via `POST /workout-templates`) is
  still deferred; they remain in `localStorage` (`dupla_local_workouts`).

## Follow-up session 2026-11-09 — Bi-serie + exercise reordering in every routine builder

**Goal:** every screen where a coach builds or customises a routine can (a) link an exercise to the previous one as a bi-serie and (b) reorder the exercises, using only the platform's native HTML5 drag-and-drop plus ▲/▼ buttons (no new dependency; `GripVertical`, `ChevronUp`, `ChevronDown` already exist in `lucide-react@0.564.0`).

**New shared module `frontend/components/dashboard/exercise-reorder.tsx`:**

- `useExerciseReorder(onMove)` returns `{ isDragging, isDropTarget, rowProps, handleProps, moveUp, moveDown }`. Tracking is **index based**, which is what lets it serve builders with local ids and the plan-day list, whose rows may have no stable `id` at all.
- `DragHandle` is the only `draggable` element, so the exercise-picker button, the number inputs and the delete button keep working normally; `ArrowUp`/`ArrowDown` while it is focused moves the row (keyboard access).
- `ReorderArrows` (▲/▼, disabled at both ends) is the touch-friendly path, `SupersetToggle` renders the `BI-SERIE` / `Link` pill (i18n via `t.programs.*`), and `moveItem` / `newExerciseRowId` are the small helpers used by every caller.
- Feedback: the dragged row dims (`opacity-60`) and the row under the pointer is highlighted with the page accent; `draggedId` is always cleared on drop/`dragend`.

**Integrated in all four builders:**

- `programs-view.tsx` → `WorkoutPickerPanel` create mode, `WorkoutBuilderSheet` (program workouts, create **and** edit) and the plan-day editor.
- `workouts-view.tsx` → `WorkoutBuilderSheet` (`ExerciseRow` list).
- `assign-workout-modal.tsx` → `build` step.
- The plan-day editor was extracted from `AssignPlanModal` into a new `PlanDayEditorSheet` component: it lived inside a conditional IIFE, which cannot host hooks. Its numeric inputs are uncontrolled, so the row key includes the index to force a remount after a move and keep the displayed values aligned with the new position.

**Bi-serie persistence (existing backend convention, untouched):** the linked exercise is stored with `rest_time = -1` and the previous one keeps its normal rest; order is the array index sent as `exerciseOrder` (`models/Workout.js` keeps `-1` because it uses `ex.restTime || 60`). Payload builders now guard `i > 0` so a leading exercise can never carry `-1` (nothing above it to link to), and the plan-day editor toggles `restTime`/`rest_time` on the row itself so the flag travels with the exercise when it is reordered.

## Follow-up session 2026-11-09 — Coach invite link (`/join/<code>`)

**Goal:** a coach can share ONE link and any trainee who opens it ends up linked to that coach
automatically on signup (or after logging in). Before this, the only way to link a trainee was
`POST /coaches/:coachId/trainees` with the trainee's **email**, and that required the trainee to
already have an account.

**Deliberately NOT the Win-Win code.** `users.referral_code` is the coach→coach commission program
(`controllers/referral.controller.js`, `referral_earnings`, 20% discount). Mixing "give me money" with
"link this account to me" would make the commission rules ambiguous, so the invite lives in its own
table and service.

**Schema — `migrations/011_coach_invites.sql` (`run-migration-011.js`)**

- `coach_invites(id, code UNIQUE, coach_id FK→users ON DELETE CASCADE, created_at, expires_at,
  max_uses, uses DEFAULT 0, revoked DEFAULT FALSE)`, index on `coach_id` + unique index on `code`.
- Idempotent (`CREATE TABLE/INDEX IF NOT EXISTS`), so it is also safe inside `db.js`
  (`createTables()` now creates it next to `coach_trainee`).
- Applied to **staging** with `node run-migration-011.js` (freshly created, 0 rows). Production still
  pending: `CONFIRM_PROD_MIGRATION=YES node run-migration-011.js --production`.

**Rule reuse — `services/coachLinkService.js` (new)**

- `linkTraineeToCoach({ coachId, traineeId, trainee })` is now the ONLY place that applies the
  linking rules: coach tier limit (`getTraineeLimit`), peer-coaching slot on the coach being trained,
  role check (trainee|coach only), self-assignment, "one active coach per trainee" (`409`), the
  `coach_trainee` insert and the `friendships` auto-accept.
- Failures are typed `CoachLinkError` (`LIMIT_REACHED` 403, `PEER_LIMIT_REACHED` 403,
  `ALREADY_ASSIGNED` 409, `INVALID_ROLE`/`SELF_ASSIGN` 400, `TRAINEE_NOT_FOUND`/`COACH_NOT_FOUND`/
  `INVALID_INVITE` 404) and serialized by `err.toJSON()` (`{ error, code, message, ...meta }`).
- `assignTrainee` (`controllers/user.controller.js`) was refactored to look the trainee up by email
  and delegate everything else to the service, so the manual path and the invite path can never
  diverge. `getAvailableSlots(coachId)` powers the "X/Y" counter.

**Invites — `services/coachInviteService.js` (new)**

- `generateCode()` = 6 chars `[A-Z0-9]` from `Math.random().toString(36)` (same alphabet as referral
  codes, shorter for WhatsApp links); `createInvite()` retries on `23505` (unique violation).
- `getOrCreateInvite(coachId)` reuses the coach's active, non-revoked, non-expired, non-exhausted
  invite (lazy creation, same pattern as `GET /referrals/stats`).
- `rotateInvite(coachId)` revokes every active invite and mints a new one.
- `findInviteByCode(code)` is case-insensitive and returns `invalid_reason`
  (`revoked` | `expired` | `exhausted`); `consumeInvite({ code, userId })` validates the code, calls
  `linkTraineeToCoach` and only then bumps `uses`.
- `buildInviteUrl(code, req)` = `WEB_APP_URL` → request `Origin` (keeps localhost links local) →
  `https://duplagym.vercel.app`. `.env` has a new empty `WEB_APP_URL=` entry documenting this.

**API**

| Method | Path | Auth | Notes |
|---|---|---|---|
| `GET` | `/api/v1/coaches/:coachId/invite` | yes (self or admin) | `{ code, url, uses, maxUses, expiresAt, tier, maxTrainees, currentCount, slotsAvailable }` |
| `POST` | `/api/v1/coaches/:coachId/invite/rotate` | yes (self or admin) | revokes + reissues |
| `GET` | `/api/v1/coach-invites/:code` | **no** | always 200: `{ valid, reason?, coachName?, slotsAvailable?, tier? }`, rate-limited 120/15 min |
| `POST` | `/api/v1/coach-invites/apply` | yes | `{ code }` → links `req.user`, returns `{ success, coachId, coachName }` |

**Registration / login wiring**

- `controllers/auth.controller.js`: `register` accepts `coachInviteCode` (multipart field) and
  `googleLogin` accepts it in the JSON body. Both call `consumeInvite` right after the user exists and
  return `inviteWarning` instead of failing — a broken invite must never block a signup.
- `frontend/app/register/page.tsx` reads `?coach=CODE` with `readInviteCode()` (no `useSearchParams`,
  therefore no `<Suspense>` requirement), shows a "You're joining X's team" banner, appends
  `coachInviteCode` to the `FormData` and forwards the code to `google-login`. On success it only
  redirects to `/dashboard` when the API actually returned a token; otherwise it goes to `/login`
  (registration requires email verification — pre-existing behaviour, keep it in mind).
- `frontend/app/login/page.tsx` reads the same `?coach=`, shows a banner, calls
  `POST /coach-invites/apply` after a successful password **or** Google login, and also applies a
  pending code when the visitor is already logged in before redirecting. Failures are logged
  (`console.warn`) and never block the login.

**Frontend**

- `frontend/lib/coach-invite.ts` (new): `readInviteCode`, `fetchInvitePreview`, `applyInviteCode`,
  plus the `CoachInvite` / `CoachInvitePreview` types.
- `frontend/app/join/[code]/page.tsx` (new, client component, `useParams`): loading → coach name +
  "N spots available"; when logged in it offers **Link my account**, otherwise it deep-links to
  `/register?coach=CODE` and `/login?coach=CODE`. Invalid/revoked/expired/exhausted codes get their own
  message. A coach with no free slots shows a "plan is full" note instead of the CTAs.
- `frontend/components/dashboard/trainees-view.tsx`: new share card in "My Trainees" — the URL, Copy
  (with a `document.execCommand` fallback), Share (`navigator.share`, WhatsApp `wa.me` fallback),
  Regenerate (with confirm) and a `code · uses · slots` line. The email dialog is untouched.
- i18n: `trainees.share*`, `joinPage.*`, `registerPage.invitedBy|inviteCodeNote|inviteWarning`,
  `loginPage.inviteBanner|inviteBannerFallback` in both `en.ts` and `es.ts`.

**Returning-user fixes** (a coach resends the invite link to someone who already has an account)

- `frontend/app/register/page.tsx`: same session guard as `/login` — with a token in localStorage it
  applies `?coach=CODE` (fire-and-forget) and `router.replace()`s to `/dashboard` (or `/admin`),
  rendering a small "already signed in" hand-off instead of the form. Signing up with an email that
  already exists (409) sets `emailTaken`, and the error block offers **Sign in with my account →**
  → `/login?coach=CODE`; the footer "sign in" link forwards the code too, so the linking is never lost.
- `frontend/app/join/[code]/page.tsx`: when the cached session `coachId` equals `preview.coachId` it
  shows the confirmation card and auto-redirects to `/dashboard`; a `409 ALREADY_ASSIGNED` that carries
  `coachId` (same coach) is treated as success, and any other failure keeps a "go to my dashboard"
  escape. The invalid/expired card points a signed-in visitor to `/dashboard` instead of `/login`.
- `frontend/lib/coach-invite.ts`: `applyInviteCode` now uses raw `fetch` (like `fetchInvitePreview`)
  so the thrown error keeps the API `code`/`coachId` (`CoachInviteApplyError`), and it refreshes the
  cached session (`setAuth`) with the new `coachId`/`coachName` — `getUserInfo()` exposes both now.
- i18n: `registerPage.redirecting|emailTaken|emailTakenNoCoach|signInWithAccount`,
  `joinPage.alreadyLinkedDesc` (en + es).
- Validation: `cd frontend && npx tsc --noEmit` → clean. No backend/API changes.

**Validation run**

- `node --check` on every new/edited backend file — clean.
- Temporary unit smoke test with a stubbed `pool.query` (deleted afterwards): 12 assertions covering
  `LIMIT_REACHED`, happy-path insert, `ALREADY_ASSIGNED` (other coach / same coach), `PEER_LIMIT_REACHED`,
  `INVALID_ROLE`, `SELF_ASSIGN`, slot math, code format, unknown/revoked/exhausted codes and `uses + 1`.
- Temporary HTTP wiring test against the **staging** DB (deleted afterwards): `GET
  /coach-invites/NOPE12` → `200 {valid:false,reason:"not_found"}`; `POST /coach-invites/apply` and
  `GET /coaches/1/invite` without a token → `401`; a real invite created for coach #1 (gold) previews
  as `{valid:true,coachName:"Coach Mike",slotsAvailable:24,maxTrainees:25}`; `getOrCreateInvite` reuses
  the same code; the throwaway row was deleted.
- `cd frontend && npx tsc --noEmit` → clean; `npm run build` → compiled, `/join/[code]` listed as
  `ƒ (Dynamic)`.

**Still manual / pending**

- Browser QA: starter coach at 1/1 (limit copy), trainee already linked (409 copy), rotated link (the
  old one must stop working), peer coaching, `/join/<code>` incognito **and** logged in, the deep links
  on `/register` and `/login`, and the WhatsApp fallback on desktop.
- Production migration + redeploy (Railway API, Vercel web). Register `WEB_APP_URL` in Railway/Vercel if
  the invite links should not rely on the request `Origin` header.



**Also fixed:** builder row ids were `ex-${Date.now()}`, so two rows created in the same millisecond collided and broke the React keys used as drag identity → `newExerciseRowId()` = `ex-<ts>-<rand>`. The `assign-workout-modal` pill labels were hardcoded English → `t.programs.biSerie` / `t.programs.link`. New locale keys `dragToReorder`, `moveUp`, `moveDown` in `frontend/locales/{en,es}.ts`.

**Validation run:** `npx tsc --noEmit` and `npm run build` inside `frontend` both pass (Next 16 / Turbopack, 14 static routes). ESLint still cannot run here (no `eslint.config.*`, installed ESLint is v10).

**Pending manual QA:** drag and ▲/▼ in each of the four builders in ES and EN; confirm the bi-serie survives save + reload and that the trainee/trainee-session view shows the linked pair; check the 380 px layout (arrows instead of dragging) and that reordering does not disturb the exercise picker, the "?" reference dialog or the last-session chips in the plan-day editor.

**Notification localization, coach unlinking and mobile set tables (2026-11-12):** the commit log has the detail; this entry records what shipped and what is still manual.

- Notifications no longer store finished English sentences. `services/notificationI18n.js` renders title and body in the recipient's language from structured params, and `users.language` (`migrations/012_add_user_language.sql`, `run-migration-012.js`) holds that preference. `PATCH /users/:userId/language` persists what the user picks in Settings.
- In-app popups (`frontend/components/notifications/notification-popups.tsx`, `notification-toast-card.tsx`, `lib/notification-sound.ts`, Sonner `<Toaster>` in `app/layout.tsx`), a notification-sound toggle, the language picker and a "My coach" card live in `settings-view.tsx`. A trainee can now leave their coach: `DELETE /users/:userId/connection/:coachId` is bidirectional, drops the auto-created friendship and notifies the counter-party with localized copy.
- Direct messages create a single deduplicated `direct_message` notification per sender, conversation payloads carry `unreadCount`, opening a chat clears that sender's notifications, and the push goes to `receiverId` (it went to `friendId`, i.e. the sender).
- `db.js` reads `timestamp without time zone` as UTC and pins every pooled session to UTC; on a UTC-4 machine stored 21:35 UTC came back as 01:35 the next day.
- The set tables in `workouts-view.tsx` and `trainee-detail.tsx` are fluid on mobile: the weight input grows, action buttons are 24px with a 48px header spacer, every row has `min-w-0`, and the `sm:` values keep the desktop table identical. Minimum row width dropped from ~388px to ~218px (single) / ~300px (superset), so 320-390px viewports no longer clip the reps box or the buttons.
- Chore: `gym-training-fronten/` (the first CRA prototype) and the accidentally tracked `node_modules/` were removed from the repository.

**Deployment record (2026-11-12):** migrations 011 and 012 were applied to the production Railway database (`coach_invites` created; `users.language` added with 45 users, all `es`), then `main` was pushed (`db26fce`, 7 commits). The Railway API redeployed from GitHub and serves the new code: `GET /api/v1/coach-invites/NOPE12` answers `200 {"valid":false,"reason":"not_found"}` (it was `404` for the whole route before) and `PATCH /api/v1/users/1/language` answers `401` instead of `404`. `GET /api/v1/notifications` without a token still answers `401`, so auth is intact.

**Still manual / pending**

- Confirm in the Vercel dashboard that the web deployment of the latest `main` commit finished. No web URL is checked into this repository, so it could not be probed from here.
- Browser QA: popups and sound toggle, switching es/en (UI + newly generated notifications), message unread counts and the "opens the chat clears the badge" behavior, and the leave-coach flow from `Settings` and `TraineeOverview`.
- Mobile QA of the set tables at 320/360/375/390px plus desktop >= 640px (must look unchanged).
- `tsconfig.json` in the repository root is an Expo leftover (`extends: expo/tsconfig.base`). It is untracked; delete it or move it to the mobile repository.

**Deployment record (2026-11-18):** the six commits behind `b2261ea` were promoted to production.
Order used: the migrations first, then the push. `CONFIRM_PROD_MIGRATION=YES node run-migration-013.js --production`
and `… run-migration-014.js --production` created the two `workout_plans` agenda indexes and the
`release_notes` table plus `idx_release_notes_published` on `mainline.proxy.rlwy.net:56505/railway`
(both additive and idempotent), then `git push origin main` (`8a47aff..b2261ea`) redeployed Railway and
Vercel automatically.

Verified live after the deploy:

- `GET /api/v1/release-notes` → `200` with an empty list, **without** a token; the route is public on
  purpose because the notes are global (the v1.4 note was seeded afterwards, see the pending list below).
- `GET /api/v1/agenda/today` → `401` (it answered `404` before).
- `GET /api/v1/workout-plans/1` → `401` (it used to answer anonymously; `loadWorkoutPlan` now scopes a
  plan to its trainee, its coach or an admin and freezes completed sessions for writes).
- `GET /api/v1/notifications` and `GET /api/v1/admin/release-notes` → `401`.
- `https://duplagym.vercel.app/novedades` → `200`, and the served HTML already contains the "Novedades"
  heading, so the Vercel build picked up the new route.

**Still manual / pending (2026-11-18)**

- The first note (**v1.4**, `release_notes.id = 1`, created `2026-11-19T00:09:41Z`) was seeded straight into
  the production table with a one-off script, **without** the notification fan-out (`notified_at` is NULL).
  `GET /release-notes` returns it and the route answers
  `access-control-allow-origin: https://duplagym.vercel.app`, so the Vercel page can render it.
- To ping the bell the note must be re-created: delete it in Admin → Release Notes and publish the same
  copy from the panel with *Notify* checked (`POST /admin/release-notes` inserts one `release_note` row per
  active coach/trainee and reports `notified`). It was left silent on purpose — the mobile app still has no
  `notifications.release_note` key, so a fan-out today would show every mobile user the raw
  `{"version":"1.4"}` params in the bell.
- Mobile: `Dupla-mobile/src/locales/{en,es}.json` still has no `notifications.release_note` key (nor
  `direct_message`), and `NotificationScreen` falls back to the raw JSON params (`{"version":"…"}`) when
  the key is missing. Nothing breaks, but add the key and ship a build so the bell copy reads properly;
  the mobile app cannot open `/novedades` yet either.


## Session ownership — only the trainee may execute a workout (2026-11-18)

**Bug.** The dashboard's *Today's workouts* row let a coach open a trainee's session in
`WorkoutDetailSheet` and log sets or press *Complete Workout*. The API accepted those writes:
`loadWorkoutPlan` only enforces **read** access (trainee, their coach, admin) and the
start/complete/log routes reused it. Completing someone else's session wrote training volume
under the trainee's name, froze their plan as `completed` and fired `notifyCoachOnCompletion`
back at the coach — a coach notifying themself about a session they "finished".

**Backend fix.** `middleware/plan-access.js` exports three helpers:

- `sessionOwnerId(plan)` → `trainee_id`, falling back to `coach_id` for plans created before that
  column existed. A coach's own routine keeps working because the builder stores
  `trainee_id = coach.id` for self-assigned plans.
- `isSessionOwner(plan, user)` → id comparison as strings (`req.user.id` is an int, the DB row may
  be a bigint).
- `requireSessionOwner()` → `403 {"message":"Only the trainee this session belongs to can log sets
  or complete it"}`. Admins are **not** exempt: nobody executes someone else's session.

`routes/workout.routes.js` mounts it on `POST /:workoutPlanId/start`,
`POST /:workoutPlanId/complete` and on `POST`/`PUT`/`DELETE` of
`/:workoutPlanId/exercises/:exerciseId/logs(/:logId)`. The three log routes also moved from
`loadWorkoutPlan()` to `loadWorkoutPlan({ blockCompleted: true })`, so a finished session now
rejects logs with `409` (that matches what the v1.4 note promised). The `GET` routes were left on
plain `loadWorkoutPlan()`, so a coach keeps full read access to agenda, history and logs.

**Web fix.** In `frontend/components/dashboard/workouts-view.tsx`, `SetLogRow`,
`SupersetRowWrapper`, `SupersetSection` and `ExerciseSetSection` take a `readOnly` prop; when it is
set `SetLogRow` renders a static row (set number, previous session, weight, reps, no inputs and no
save/uncheck buttons). `WorkoutDetailSheet` derives

```ts
const sessionOwnerId = rawDetail?.traineeId ?? rawDetail?.trainee_id ?? rawDetail?.coachId ?? rawDetail?.coach_id
const isSessionOwner = sessionOwnerId != null && me?.id != null && String(sessionOwnerId) === String(me.id)
const showCompleteButton = !loading && !loadFailed && !isCompleted && isSessionOwner
```

and hides the floating *Complete Workout* button plus the `pb-32` spacer (now `pb-6`), adds a lock
icon + *View only* / *Solo lectura* chip next to the status badge (`workouts.viewOnly` and
`workouts.viewOnlyHint` added to `frontend/locales/en.ts` and `es.ts`), and passes
`readOnly={!isSessionOwner || isCompleted}` to both set sections. Completed sessions were already
read-only in the sheet; the new flag keeps that path unchanged.

**Verification (2026-11-18, staging Railway DB `caboose.proxy.rlwy.net:21099/railway`).** A throwaway
Express harness mounted only `routes/workout.routes` and created disposable coach/trainee/admin users

## Touch reordering on web — pointer events instead of HTML5 drag (2026-11-19)

**Bug.** Reordering exercises worked with a mouse only. `useExerciseReorder`
(`frontend/components/dashboard/exercise-reorder.tsx`) and the plan timeline in
`programs-view.tsx` were built on the HTML5 drag-and-drop API (`draggable`,
`onDragStart/Over/Drop`), which iOS Safari and Android Chrome never fire for a
finger — the grip and the day cards were dead controls on phones. It was not a
scroll/`touch-action` regression; the events simply do not exist for touch.

**Fix — engine swapped inside the hook, public API untouched.** `rowProps`,
`handleProps`, `isDragging`, `isDropTarget`, `moveUp`, `moveDown` keep their
signatures, so the four builders (`workouts-view` `WorkoutBuilderSheet`,
`assign-workout-modal`, `programs-view` `WorkoutBuilderSheet` and
`PlanDayEditorSheet`) changed by zero lines. The engine is now Pointer Events:

- The grip drags immediately (`onPointerDown/Move/Up/Cancel` +
  `setPointerCapture`), so row clicks, inputs and pickers keep working.
- `touch-action: none` + `select-none` live on the grip only (`handleProps().style`),
  so the sheet still scrolls everywhere else. This is the first `touch-action` in
  the repo.
- A press becomes a drag after `DRAG_THRESHOLD_PX` (6 px), so taps and vertical
  scroll attempts still behave.
- Rows expose only `data-reorder-row={index}` (`rowProps`); because the pointer
  is captured, the drop target is resolved with
  `document.elementFromPoint(x, y).closest("[data-reorder-row]")`. A miss (gap
  between rows, sticky header) keeps the last valid target instead of cancelling.
- Auto-scroll: `scrollableAncestors()` collects the sheet's own `overflow-y`
  scrollers and an rAF loop scrolls them by 12 px inside a 56 px top/bottom edge
  band. `reset()`/unmount cancels the frame.
- `pointercancel` and a spontaneous `lostpointercapture` abort without moving
  rows; only `pointerup` commits. ▲/▼ arrows and `ArrowUp`/`ArrowDown` on the
  grip are unchanged.
- Hit sizes: grip `h-8 w-6` on phones (compact `h-6 w-4` from `md`), arrows
  `h-6 w-6` (`md:h-3.5 md:w-4`), grip tinted `#777777` on a faint background so
  it reads as draggable.

**Long press on the whole card (same session).** Aiming at a 24×32 px grip while
holding a phone was still uncomfortable, so any touch held on the card for
`LONG_PRESS_MS` (350 ms) arms the same engine and drags the row:

- The row keeps `touch-action: auto` on purpose. A hold timer is started on
  `pointerdown`; a finger that travels more than `LONG_PRESS_CANCEL_PX` (10 px)
  before the timer fires cancels it, so a quick swipe still pans the sheet.
- When the hold completes the row calls `setPointerCapture`, adopts the pointer
  id, starts auto-scroll, and installs a **non-passive** `document` `touchmove`
  listener that calls `preventDefault()`. React registers `touchmove` as passive,
  so a JSX handler could not veto the pan that would otherwise start mid-drag.
  The listener is removed by `reset()`, the unmount cleanup and `clearTouchGuard()`.
- Presses inside `INTERACTIVE_SELECTOR` never arm: `input`, `textarea`, `select`,
  `label`, `a`, `[aria-haspopup]` (Radix triggers open on `pointerdown`, long
  before a hold could win), `[role="slider"]`, `[contenteditable="true"]` and the
  `[data-no-long-press]` escape hatch. Plain buttons (exercise name, trash, ▲/▼,
  superset pill) do arm, so the card is draggable almost anywhere.
- Feedback: `navigator.vibrate(8)` where supported plus a 2 px white outline on
  the grabbed row (`rowProps().style`), removed on drop.
- The release of a hold must not also click the row, so `suppressClickRef` makes
  `onClickCapture` swallow that one click; `onContextMenu` is vetoed while a hold
  or drag is live and rows carry `-webkit-touch-callout: none` (selection inside
  inputs is untouched because `user-select` is only set while dragging).
- The grip keeps its instant 6 px behaviour; the row handler bails whenever
  `pointerIdRef` is already set, so the two surfaces never fight.

**Plan timeline (`AssignPlanModal` in `programs-view.tsx`).** A 7-column grid
that scrolls horizontally is a bad touch-drag surface, so the card drag stayed
mouse-only and a new **Mover a… / Move to…** menu (existing Radix
`DropdownMenu`, 32 px trigger under each day card) does the move on touch. The
old `handleDrop(targetDay)` was split into `moveSlot(fromDay, toDay)` (swap when
the destination is occupied, move otherwise, same semantics as before) plus a
thin `handleDrop` for the desktop path. `draggable` is now gated behind
`matchMedia("(pointer: fine)")`, evaluated in an effect (SSR keeps `false`, so
hydration stays stable). The column header label also stopped using
`(t.programs as any).daysShort` — a typed `shortDay()` helper replaces it.

**i18n.** `programs.moveToDay` — *Move to…* / *Mover a…* — in `en.ts` and `es.ts`.

**Validation run.** `cd frontend && npx tsc --noEmit` → clean (twice: after the
pointer-events engine and after the long press). `npm run build` was run for the
first pass (Next 16 / Turbopack, 15 routes); it was deliberately not re-run for
the long press because `next build` would wipe the `.next` directory the
developer's `next dev` server was serving from at the time — `tsc` plus the dev
server's on-demand compile (`GET /` and `GET /dashboard` → 200) covered it.

**Confirmed by the user.** The pointer-events engine works in the local build
(`localhost:3000` + API on `:3001`); the earlier "still dead" report came from
testing the deployed site, which does not have this change yet because nothing
has been pushed.

**Still manual / pending.** Chrome DevTools touch emulation and a real phone:
hold a card for ~350 ms in each of the four builders, confirm the sheet keeps
scrolling on a quick swipe and that inputs/trash/pickers still respond to a tap,
drag to the top/bottom edge to check auto-scroll, and check "Mover a…" in ES and
EN (move to an empty day and swap with an occupied one). Nothing is committed yet
for this change.

(no push tokens, so nothing real could be notified) plus three plans; **25/25 assertions passed** and
every row was deleted afterwards (`PURGED plans=0 users=0`):

| Caller | GET plan | start | log set | edit/uncheck log | complete |
| --- | --- | --- | --- | --- | --- |
| anonymous | `401` | — | — | — | — |
| coach, trainee's plan | `200` | `403` | `403` | `403`* | `403` |
| admin, trainee's plan | `200` | — | `403` | — | `403` |
| trainee, own plan | `200` | `200` | `201` | `200` | `200` |
| coach, own plan | — | — | `201` | — | `200` |
| trainee, completed plan | — | — | `409` | `409` | — |

\* *edit/uncheck as coach was not part of the run; those two routes carry the identical
`requireSessionOwner()` guard, verified in the route diff.*

Also checked: the rejected writes left the plan at `status = assigned` with zero logs, the
unrelated trainee gets `403` on the coach's own plan, `npx tsc --noEmit` is clean and
`npm run build` in `frontend` compiles all 15 routes.

**Follow-up.** The mobile app (`Dupla-mobile/src/screens/WorkoutDetailScreen.js`) still shows its own
log/complete controls and relies on the same API, so a coach on mobile now gets a 403 toast instead of
a hidden button; hide those controls for `workout.trainee_id !== user.id` in the next mobile build.
A v1.5 release note for this fix has **not** been seeded (same notification fan-out caveat as v1.4).

## Coach's own routine in the agenda + who a session belongs to (2026-11-19)

**Symptom.** A coach's own routine never showed under *Hoy / Today's workouts* on the dashboard, even
though it listed in *Mis rutinas* and opened fine from there. Trainees' sessions appeared normally,
which is what made it look like a frontend filter.

**Root cause (backend).** `Workout.findAgenda({ coachId })` — the query behind `GET /agenda/today`
(`controllers/agenda.controller.js` passes `coachId = req.user.id` for every non-admin, non-trainee
role) — scoped coaches to
`wp.trainee_id IN (SELECT trainee_id FROM coach_trainee WHERE coach_id = $3)`. A self-assigned routine
is created with `trainee_id = coach_id` (`workouts-view.tsx#handleCreate` sends `traineeId: user.id`)
and `coach_trainee` never links a coach to themself, so the subquery could never match it. It is not
related to the session-ownership fix (`eb8d3b9`), which only touched the write routes.

**Fix.** `models/Workout.js#findAgenda` adds `OR wp.trainee_id = $3::int` to the coach predicate. The
`traineeId` scope, the unscoped (admin) path and the `scheduled_date` predicate are unchanged, so the
migration-013 indexes still apply. `controllers/agenda.controller.js` documents the rule in its header
and next to the scope assignment.

**Whose routine is open.** `GET /workout-plans/:id` now also returns `traineeName` and `coachName`
(subqueries on `users`; `null` stays `null`), so the sheet no longer needs a second round-trip.
`frontend/components/dashboard/workouts-view.tsx`:

- `ApiWorkout` gains `traineeName` / `trainee_name` / `coachName` / `coach_name`, `DisplayWorkout`
  gains `ownerName`; `apiToDisplay` reads the detail names and `displayWorkoutFromAgenda` seeds it
  from the agenda row (`AgendaWorkout.traineeName`), so the label is already there while the fetch is
  in flight (and for notification-opened sheets it comes from the payload).
- `WorkoutDetailSheet` renders a cyan user-icon line under the date: `workouts.yourRoutine`
  (*Tu rutina* / *Your routine*) when the viewer owns the session, `Para: <name>` / `For: <name>`
  otherwise. New keys `workouts.forTrainee` and `workouts.yourRoutine` in `frontend/locales/en.ts` and
  `es.ts`. The line is not tied to `--hp`, so it stays readable while scrolling through the sets.
  *(Superseded the same day: the header now titles itself with the trainee name, so `forTrainee` was
  removed again — see the next section.)*

**Verification (2026-11-19, staging Railway DB `caboose.proxy.rlwy.net:21099/railway`).** Throwaway
Node harness (deleted afterwards) with a coach, a linked trainee, an unlinked trainee, three plans
dated today and one exercise — **14/14 assertions passed**:

- `findAgenda({ coachId })` → own routine **and** the linked trainee's plan; the stranger's plan is
  absent. Unscoped (admin) returns all three fixtures.
- `findAgenda({ traineeId: coachId })` → the own routine only; `{ traineeId: linked }` → that plan only.
- The own row keeps `trainee_name` (the coach, as the agenda row prints it) and `exercise_count = 1`.
- `getWorkoutPlanById` payload: `traineeName` / `coachName` correct on both plans, a `null`
  `coach_id` resolves to `null` instead of throwing, and `traineeId` is unchanged so the sheet's owner
  check keeps working.
- Cleanup of the fixtures: `PURGED plans=3 links=1 users=3`, `LEFTOVER users=0 plans=0`.

`npx tsc --noEmit` is clean and `npm run build` compiles all 15 routes.

**Follow-up.** Same mobile caveat as the previous section: `Dupla-mobile` renders its own header, so it
can read the new `traineeName` from the detail payload but does not show it yet.

## Agenda rows: own routine first, owner-first labels, trainee in the sheet header (2026-11-19, follow-up)

**Product goal.** In *Hoy / Today's workouts*: the coach's own routine comes first and its icon is
cyan; trainee rows swap the padlock for the two-people icon; the trainee **name** leads and the routine
name moves underneath. Opening a session shows whose it is.

**Ordering — `models/Workout.js#findAgenda`.**
`ORDER BY (wp.trainee_id = $3::int) DESC NULLS LAST, u.name ASC, wp.created_at ASC`. `$3` is the coach
id, so the own routine leads and the trainees follow alphabetically. `NULLS LAST` is deliberate: in the
trainee and admin scopes `$3` is NULL, so every row evaluates the boolean to NULL and the day must stay
plain-alphabetical (own routine *not* pinned — an admin has no "own" row in that listing).

**`isMine` — `controllers/agenda.controller.js`.** `toAgendaItem(row, viewerId)` adds
`isMine: traineeId === viewerId`, and `getTodayAgenda` passes `Number(req.user.id)`. The row needs it
because a trainee's self-made plan and a coach's own routine are indistinguishable through
`isCoachAssigned` alone (both `false`). Additive: mobile ignores the field.

**Row — `frontend/components/dashboard/workout-row.tsx`.**
- `AgendaWorkout.isMine`; `showOwnerFirst = !isMine`.
- Primary line: **trainee name** for someone else's session; **`workouts.myRoutine`** (*Mi rutina* /
  *My routine*) for your own routine, with the real routine name on the secondary line. `labelMine`
  comes from `TodayWorkouts` and is only `true` when the day mixes owners — a trainee's listing is all
  theirs, so there the routine name stays the headline and the secondary line is just `N ejercicios`.
- Icons: `Lock` → `Users` (same glyph as *Alumnos*) on coach-prescribed rows, keeping the status tint
  (gold while pending, `CheckCircle2` green when done). Own rows always use the cyan palette
  (`#00ffff` on `rgba(0,255,255,0.10)`) with `Dumbbell`, or a cyan check when completed.
- The left status edge is untouched on purpose: tinting it cyan would have removed the trainee's
  "prescribed by your coach" gold cue.

**Sheet header — `frontend/components/dashboard/workouts-view.tsx`.** For a session that is not yours:
`Users` badge → **trainee name as `SheetTitle`** → routine name (gray) → date (still fades with
`--hp`). The old `Para: <name>` line is gone, so `workouts.forTrainee` was removed from `en.ts` /
`es.ts` (only `yourRoutine` remains). Your own session keeps routine name + cyan `<User /> Tu rutina`.
New `DisplayWorkout.ownerId`, filled by `displayWorkoutFromAgenda` (and `apiToDisplay`), joins the
`sessionOwnerId` chain — without it the header would briefly title itself with your own name until
`GET /workout-plans/:id` landed.

**Verification (2026-11-19, staging Railway DB).** Throwaway Node harness (deleted afterwards) with a
coach, two linked trainees, one unlinked trainee and four plans dated today — names chosen so
alphabetical order (`Ana`, `Beto`, `Cira`, `Zoe`) differs from own-first. **17/17 assertions passed:**

- `findAgenda({ coachId })` → own routine first, then `Ana`, `Beto`; the unlinked `Cira` excluded.
- `findAgenda({ date })` (admin) → `Ana, Beto, Cira, Zoe`: alphabetical, own routine not pinned.
- `GET /agenda/today` as the coach (fake `req.user`) → own row first, `isMine: true` only on it,
  `isCoachAssigned: true` on `Ana`'s row, `traineeName` correct, `summary.total = 3`.
- As `Ana` (trainee) → single row, `isMine: true` (so her list keeps routine-name-first).
- As an admin → four fixtures, `isMine: false` everywhere.
- Cleanup: `PURGED plans=4 users=4`, `LEFTOVER users=0 plans=0`.

`npx tsc --noEmit` clean, `npm run build` compiles all 15 routes.

**Follow-up.** `Dupla-mobile`'s agenda screen keeps its own labels: it inherits the new order from the
API but ignores `isMine` until it renders it.

## Web polish round: decimal loads, cache policy, progression cadence, run colour (2026-11-24)

**Nine commits, already pushed — `origin/main` = `5d17734`.** Web only (`frontend/**` plus the
`GET /api/v1/version` route in `server.js`); no schema change, no migration, no mobile change.

**Decimal loads — `e6aa59b`.** The set-log row rendered `<input type="number">` with a controlled
string value, so the DOM rejected `"2."` and `62.5` could never be typed; the payload then saved the
truncated integer. Both fields moved to `NumberField` (text input + `inputMode`, local draft), and the
plan day editor does the same for the target load and the weekly increment. The previous-set label is
now a compact `62.5×12` instead of `formatLoad`'s `12 plates × 10`, and the history track is
`minmax(42px, max-content)` with wrapping instead of `truncate`. `DECIMAL(10,2)` was already correct.

**Cache policy and stale data — `0cc2b4a`.** Every `GET` now leaves the API with a deliberate policy:
`/api/v1` answers `no-store` (plans, logs, payments, notifications) while catalogs and release notes
answer `no-cache, must-revalidate` so the browser can revalidate with the ETag Express already
computes and land on a 304. New `GET /api/v1/version` (registered before the rate limiter) reports the
running build id; `useAppVersion()` polls it and calls `router.refresh()` on a redeploy, and
`useRefetchOnFocus()` re-reads the shell KPIs and the bell when the tab becomes visible (collapsed to
one call per 30 s). `apiFetch` coalesces identical in-flight `GET`s — a coalescer, not a cache: entries
are dropped when they settle.

**Day moves on touch — `17dced6`.** `useDayMoveDrag` gives the weekly timeline of *assign plan* the
same Pointer Events engine the exercise builder uses: a 350 ms hold arms the drag, the column under
the finger is resolved with `elementFromPoint`, the timeline auto-scrolls on both axes (the target is
re-resolved every frame because a still finger sends no `pointermove`), and a floating chip names the
workout in the hand. Columns keep `touch-action: auto`, so a quick swipe still pans the sheet and a
hold that travels 10 px is cancelled as a scroll; the HTML5 drag stays for mice.

**Progression cadence — `f3dd296`.** Each row of the plan day editor carries its own rhythm next to
the increase (`+ [1 wk]`, `2 wk`, `4 wk`), stored as `progressionWeeks` and applied at assignment time
as `base + increment × floor(week ÷ cadence)`, rounded to the two decimals the columns accept. Weekly
is the default and the fallback, so plans written before this option assign exactly as they did.

**A run of three is a superset — `3f4019e`.** `groupLabel`, `isLinkedRow` and `linkedGroupSize` moved
next to the builders: two linked rows read as BI-SERIE, three or more as SUPERSET, and the pill
between rows is named after the whole run. Nothing changed on the wire — a superset is still a chain
of `rest_time = -1`.

**Today's workouts needed Retry — `b807fb6`.** Two things in `apiFetch` combined: read-only requests
were shared on `token|path` even when the caller brought its own `AbortSignal` (React double-invokes
effects in dev, the first mount aborted on cleanup and the second was handed that dead promise), and
aborts were rewritten as *Cannot reach the API*, which painted an error card. A request with a
`signal` is now unshareable and an `AbortError` is rethrown untouched; `TodayWorkouts` also retries
once, silently, after 400 ms before it reports a failure.

**Monday's ring was clipped — `06ee0b8`.** The day-hold outline is drawn at `outlineOffset: "-2px"`,
inside the column, because the timeline lives in an `overflow-x-auto` box that cut the first column's
ring in half.

**One colour per run — `4c014f7`.** `LINK_ACCENT`, `linkAccent(size)` and `linkRingClass(size)` in
`exercise-reorder.tsx` are the only source of the colour: cyan for a bi-serie, red from the moment the
run is a superset, applied to frame, header gradient, connector, icon, card ring and the
`SupersetToggle` pill. Consumed by `workouts-view.tsx` (`SupersetSection` plus the new `accent` prop on
`SupersetRowWrapper`), `trainee-detail.tsx`, `assign-workout-modal.tsx` and `programs-view.tsx`; a
standalone exercise gets no ring because `linkRingClass` returns `""` below two rows.

**The day menu became a grip — `5d17734`.** The full-width *Mover a…* button and its Radix menu are
gone from the timeline; a dim `GripVertical` in the card corner (`aria-hidden`, titled with
`t.programs.holdDayToMove`) says the card can be picked up. `moveSlot`, `shortDay` and the mouse drag
are untouched — only the menu trigger and its day list were removed. `t.programs.moveToDay` was
deleted from `en.ts` / `es.ts` in the cleanup commit that follows this round.

**Validation.** `npx tsc --noEmit` clean after every step. While the round was live, the running
`next dev` was also checked by fetching its real client chunks and grepping for the strings each edit
introduces (the outline offset, `AbortError`, the retry loop, `GripVertical`/`holdDayToMove` present and
`moveToDay` absent, the red/cyan ring pair). The cleanup commit then removed
`typescript.ignoreBuildErrors` from `next.config.mjs` and `npm run build` was run for real:
*Compiled successfully in 13.6 s*, *Finished TypeScript in 29.0 s* (the build now fails on type errors
instead of hiding them), 15/15 static pages prerendered, `/join/[code]` dynamic, no warnings. `tsc` was
re-run after deleting `t.programs.moveToDay` from both locales, and `git grep moveToDay -- frontend`
returns nothing while `holdDayToMove` still resolves in `en.ts`, `es.ts` and `programs-view.tsx`.

**Pending browser QA for this round.**

1. Hold a **Monday** card in the plan timeline: the violet outline must be whole; the grip must be
   visible and no *Mover a…* button may remain.
2. Reload the dashboard cold (or restart the API first): *Hoy / Today's workouts* must paint without
   pressing Retry; check the network tab for one aborted `/agenda/today` followed by a successful one.
3. Link two exercises in each of the four builders: cyan ring + cyan BI-SERIE pill; link a third: red
   ring, red frame/header and SUPERSET. A standalone exercise must have no ring.
4. Repeat in ES and EN and at 380 px; confirm the grip does not shift the card header.
5. `frontend/next-env.d.ts` is rewritten by `next dev` — restore it before committing (`git checkout
   -- frontend/next-env.d.ts`).


## Subscription line-up: four capacity tiers (2026-11-25)

**Product rule.** Every plan ships the same product. The only difference is how many trainees a coach
can hold, so the whole pricing surface collapsed to four tiers:

| Tier | Trainees | Price | Max trainees |
| --- | --- | --- | --- |
| Starter | 1 | Free | `1` |
| Bronze | 5 | $5 | `5` |
| Silver | 15 | $15 | `15` |
| Gold (unlimited) | ∞ | $30 | `999` |

`olympian` is gone. `basic` was already gone.

**Backend — `config/subscriptionTiers.js`.** Bronze moved from `maxTrainees: 15 / price: 15` to
`5 / 5`, Silver from `25 / 25` to `15 / 15`, Gold from `50 / 50` to `999 / 30` (label
*Gold (unlimited)*), and the `olympian` block was deleted. `suggestTierUpgrade` now walks
`['starter', 'bronze', 'silver', 'gold']` and falls back to `'gold'`. `getTierInfo('olympian')` returns
`null`, so anything still holding that value resolves to a 0-trainee limit — hence the migration below.

**Why `999` and not `Infinity`.** `slotsAvailable`, `isOverLimit` and `services/coachLinkService.js`
do arithmetic on `maxTrainees`. `999` keeps every comparison numeric (and `NULL`-safe) while the web
formats it as `∞`; a real `Infinity` would have turned JSON payloads into `null` over the wire.

**Frontend.** `frontend/lib/subscription-tiers.ts` (new) is the single place that knows the numbers:
`UNLIMITED_TRAINEES = 999`, `TIER_LIMITS`, `getTraineeLimit(tier)` (unknown/missing → starter limit) and
`formatTraineeLimit(limit)` (`∞` at or above 999). `trainees-view.tsx`, `assign-workout-modal.tsx` and
`programs-view.tsx` dropped their own `TIER_LIMITS` maps and import `getTraineeLimit`; their plan badge
reads `BRONZE 3/5`, `GOLD 3/∞`. The `olympian` entry was removed from the colour maps and the plan
`<select>` in `sidebar.tsx`, `settings-view.tsx`, `trainee-detail.tsx` and
`frontend/components/admin/admin-users-view.tsx`.

**Pricing surfaces.** `frontend/components/landing/pricing-section.tsx` (landing) and
`frontend/components/dashboard/pricing-plans-modal.tsx` (in-app) both render four equal cards
(`lg:grid-cols-4`, prices `null / 5 / 15 / 30`), a per-card trainee-capacity block, `mt-auto` CTAs so the
buttons line up, and one shared *every plan includes* list underneath instead of repeating ten bullets
four times. `frontend/locales/{en,es}.ts` were rewritten accordingly (`landing.pricing.allIncluded`,
`includedTitle`, `included: string[]`, per-tier `{name, sub, cta, trainees}`); the per-tier `features`
arrays and the `olympian` copy are gone. `es.ts` is typed against `en.ts`, so the two locales cannot
drift.

**Migration — `migrations/015_tier_lineup.sql` / `run-migration-015.js`.** A retired name cannot survive the
deploy (the API resolves an unknown tier to a trainee limit of `0`), so the migration rewrites only the rows
that hold a name the new line-up does not have — and it does so without taking capacity away from anyone:

```sql
UPDATE users
   SET subscription_tier = CASE lower(subscription_tier)
                               WHEN 'olympian' THEN 'gold'
                               ELSE 'bronze'
                           END,
       updated_at = NOW()
 WHERE role = 'coach'
   AND (subscription_tier IS NULL
        OR lower(subscription_tier) NOT IN ('starter', 'bronze', 'silver', 'gold'));
```

`olympian` → `gold` (was unlimited, stays unlimited); `basic` / `enterprise` / `null` / anything else →
`bronze`. Coaches already on `starter` / `bronze` / `silver` / `gold` are not touched at all: the code
already carries their new limits and prices, so nobody is downgraded and no `updated_at` is churned.

The first draft parked *every* non-Starter coach on Bronze. It was dropped after checking the real data:
coach #12 (`olympian`) already holds 6 trainees, so a Bronze cap of 5 would have locked him out the moment
the deploy landed. Names now map by capacity, not by price.

The runner mirrors `run-migration-012.js`: `node run-migration-015.js` targets `DATABASE_URL`,
`--dry-run` runs inside a transaction, prints each `id → old tier → new tier` and `ROLLBACK`s, and
`--production` requires `CONFIRM_PROD_MIGRATION=YES` plus `PRODUCTION_DATABASE_URL`. Before the `UPDATE` it
writes `backups/tier_lineup_before_<timestamp>.json` (id, email, role, tier, status, start/end dates,
`is_comped`) so any coach can be restored by hand, and it prints the coach/admin tier distribution before
and after. The migration is idempotent: a second run matches zero rows.

**Order of operations.** Migration and code must land together: the new code does not know `olympian`, so an
`olympian` coach served by the deployed API before the migration links trainees against limit `0` and
reports `$0` MRR. In practice the push went out first (Railway build `b9157d0` went live at 04:18Z) and the
migration followed at 04:38Z, which left coach #12 with a limit of `0` for ~20 minutes. Do it the other way
round next time, or expect that window. `payments` and `referral_earnings` are deliberately untouched; admin
MRR is derived from `users.subscription_tier`.

**Post-migration.** Only #12 moved (`olympian` → `gold`), so no coach ended up on a plan he does not pay
for. `/admin` → Users (`PATCH /admin/users/:id/subscription`) stays the place to set a coach's real plan, and
it is what recomputes the MRR panel.

**Validation run.** `cd frontend && npx tsc --noEmit` clean; `npm run build` exits 0 and the prerendered
`frontend/.next/server/app/index.html` already carries the four cards (Starter / Bronze / Silver /
*Alumnos ilimitados*, *Hasta 5 alumnos*, *Hasta 15 alumnos*, *Todos los planes incluyen*) with no
`olympian`; `git grep -n -i olympian` only matches this file and `WEB_TO_MOBILE.md` (the two dead copies
are untracked); Node assertions — backend `getTraineeLimit` → `1 / 5 / 15 / 999` and `0` for
`olympian`/`undefined`, `getAllTiers()`, `isValidTier('olympian') === false`, `getTierInfo('olympian') ===
null`, prices `0 / 5 / 15 / 30`, `suggestTierUpgrade` → `starter` 1, `bronze` 2–5, `silver` 6–15, `gold`
16+; web `getTraineeLimit` → `1 / 5 / 15 / 999` with `1` for `olympian`/`null`/`undefined`,
`formatTraineeLimit` → `1 / 5 / 15 / ∞` (`5000` → `∞`), plus a mirror check that every tier agrees with
the API. The web fallback is `1` (starter) on purpose while the API returns `0` — an unknown tier must not
silently grant seats.

**Production dry-run (2026-11-25 → 2026-11-26).** `node run-migration-015.js --production --dry-run`
against `mainline.proxy.rlwy.net:56505/railway`, first with the bronze-parking draft:

```
📊 Tiers before: starter: 11 · silver: 2 · enterprise: 1 · gold: 1 · olympian: 1
💾 Snapshot: backups\tier_lineup_before_2026-11-25T21-39-00-368Z.json (4 row(s))
🧪 Dry run: 4 coach(es) would move to bronze. Rolled back.
```

That run listed `olympian` ×1, `gold` ×1 and `silver` ×2 (ids 12, 19, 21, 27). Counting trainees per coach
through `coach_trainee` showed #12 (`olympian`) with **6** and the other three with 2–3, which is what
killed the bronze-parking draft. With the final mapping the same command reports a single row:

```
📋 Changes:
   • #12 vcmxs98@gmail.com: olympian → gold
🧪 Dry run: 1 coach(es) would move onto a current tier. Rolled back.
```

The `enterprise` row is an **admin**, so the `role = 'coach'` filter leaves it alone — worth remembering,
since `enterprise` is not a valid tier either.

Staging (`caboose.proxy.rlwy.net:21099`) was asleep on the first attempt and timed out, so the runner sets
`connectionTimeoutMillis: 15000` and prints `Could not connect …` instead of hanging. Once it woke up,
`node run-migration-015.js --dry-run` answered `basic: 1 · starter: 1` and **0 coaches affected** (the
`basic` rows are an admin and a trainee; the only coach is on `starter`), exercising the
"nothing to change" path — which skips the snapshot entirely.

**Applied to production (2026-11-26 04:38Z).** `node run-migration-015.js --production`:

```
📊 Tiers before: starter: 11 · silver: 2 · enterprise: 1 · gold: 1 · olympian: 1
📋 Changes:
   • #12 vcmxs98@gmail.com: olympian → gold
💾 Snapshot: backups\tier_lineup_before_2026-11-26T04-38-55-490Z.json (1 row(s))
✅ Migration 015 completed: 1 coach(es) moved onto a current tier.
📊 Tiers after:  starter: 11 · gold: 2 · silver: 2 · enterprise: 1
```

Railway had already redeployed the push (`/api/v1/version` → build `b9157d0`, `startedAt`
`2026-11-26T04:18:10Z`), so the 20-minute gap is the only overlap and it is over: `olympian` no longer
exists anywhere in `users`, and both Gold coaches resolve to `999` (`∞`).

**Rollback.** Restore the single row from the snapshot if needed:

```sql
UPDATE users SET subscription_tier = 'olympian' WHERE id = 12;   -- backs the 04:38Z change out
```

**Still manual / pending.** Browser check of the landing pricing grid and the in-app pricing modal at 380 px
in ES and EN, plus a Gold coach's badge reading `n/∞` in *Alumnos*. Local API for the 3000 dev server:
`cd Api-MVP && npm run dev` (it reads `.env`, `PORT=3001`; `frontend/.env.local` points at
`http://localhost:3001/api/v1`).


## In-place routine editing (2026-11-26)

**The problem.** Retuning an assigned routine went through `AssignWorkoutModal` in edit mode, and the
backend rewrote the prescription with `DELETE FROM exercises … ; INSERT …`. Every save therefore
cascade-deleted `exercise_logs`: a coach raising a weight from 80 to 82,5 kg silently erased the sets the
trainee had already logged that morning. The modal also could not be opened for a routine with no
exercises, so an empty plan was a dead end.

**Backend (`models/Workout.js`, `controllers/workout.controller.js`).** `replaceExercises` is now a diff
instead of a wipe: a row that carries the `id` of an exercise of *this* plan is updated in place (so its
logs survive), a row without a valid id is inserted (new exercises, or ids coming from a template or
another plan, which can never be overwritten), and only the ids missing from the payload are deleted.
Logged sets above the new `sets` count are pruned so the sheet never shows more rows than the
prescription. `rpe` / `rir` / `target_distance` / `target_duration` / `track_rpe` / `track_rir` are written
with `COALESCE($n, column)` so a payload that omits them keeps whatever the plan already had. Payloads
without ids keep the old replace-everything behaviour, and the route now answers
`{ workoutPlan, deletedLogs }` — the number of logged sets the save had to drop. No migration: every
column used here is already in production (`Workout.create` inserts them).

**Web.** `frontend/lib/workout-prescription.ts` holds the shared model (`asRowId`, `toDraftExercise`,
`newDraftExercise`, `countLoggedSets`, `findDroppedLogSets`, `buildPrescriptionPayload`): ids are kept only
while a row keeps its origin (renaming the movement clears them, which is what makes the old logs
cascade), superset members are re-encoded as `rest_time = -1` by position, `exerciseOrder` is the row
index, and untouched coach notes are written back verbatim instead of re-stamped with the current user.
`frontend/components/dashboard/workout-prescription-editor.tsx` is the editor itself: drag handle, index,
the name as a button into `ExercisePickerSheet`, a bin per row, inline `Sets / Reps (or Min) / Carga`
fields, a `n series registradas` badge that turns amber when `sets` drops below the highest logged set,
`SupersetToggle` with the same ring/link visuals as the create builder, `+ Agregar ejercicio` and a sticky
`Cancelar / Guardar cambios` footer. Saving is one `PUT /workout-plans/:id`; `window.confirm` appears
only when `findDroppedLogSets` actually names exercises (adding, renaming or reordering costs nothing).
Both hosts mount the same component: `WorkoutDetailSheet` (`workouts-view.tsx`) and the coach's routine
sheet in `trainee-detail.tsx`, which no longer open `AssignWorkoutModal` to edit. `canEditWorkout` and the
`Editar` button no longer require an existing exercise, so an empty routine can receive its first one.
`assign-workout-modal.tsx` now feeds the same helpers, so create / edit-via-modal / edit-in-place cannot
drift apart.

**Validation run.** `cd frontend && npx tsc --noEmit` clean. A throwaway compiled harness (deleted
afterwards) asserted 12 cases against the real module: unchanged save keeps ids, order, rest times and the
coach's note verbatim; adding an exercise and reordering cost no logs; superset members become `-1` while
an orphaned head falls back to the previous row's rest (or 60); lowering `sets` below the highest logged
set and deleting an exercise with logs are the only two changes reported by `findDroppedLogSets`; cardio
rows send `is_cardio: 1` with `targetDuration`; empty-name rows are dropped. `node --check` on both
backend files and a `GET /dashboard` / `GET /` against the dev server (200) confirm the new components

## Assigned-routine delete confirmation + previous load in the editor (2026-11-30)

**Reported.** In the coach's trainee detail, deleting a day opened what looked like a transparent
confirmation dialog: it painted over the routine sheet but neither *Cancelar* nor *Eliminar* did
anything. Second request: when retuning an assigned routine, see the trainee's previous load for each
exercise (the "Anterior" column existed only in the read-only table).

**Root cause of the dead dialog.** The confirmation was hand-rolled (`fixed inset-0 z-[300]` plus a
panel) and rendered as a sibling of the routine `Sheet`. `Sheet` is a Radix `Dialog`, and
`@radix-ui/react-dismissable-layer` sets `document.body.style.pointerEvents = "none"` while a modal
layer is open, re-enabling pointer events only on its own content node. The hand-rolled panel lived
outside that node, so it inherited `pointer-events: none`: visible, unclickable, and also unreachable
by keyboard because the sheet layer traps focus and `aria-hidden`s the rest of the document.

**Fix (`frontend/components/dashboard/trainee-detail.tsx`).** The confirmation is now a portalled
`Dialog` / `DialogContent` / `DialogTitle` / `DialogDescription` with `overlayZIndex={400}` (the pattern
`ExercisePickerSheet` and `ExerciseReferenceDialog` already use to sit above a sheet). It keeps the same
markup, copy and buttons; `onOpenChange` ignores Escape/overlay while `deletingWorkout` is true so the
panel cannot disappear mid-request, and the delete button now returns focus to it when closed. Chosen
over lowering `z-index` or adding `pointer-events-auto`: those would leave the panel outside the
dismissable-layer stack, so Escape would close the wrong layer and the sheet would keep the page
`aria-hidden` while the confirmation was on screen.

**Previous load (`frontend/lib/use-last-session-history.ts`, new).** `useLastSessionHistory()` was
lifted verbatim out of `workouts-view.tsx` (both hosts now import the shared hook) and hardened: the
cutoff date is normalised with `.split("T")[0]`, because comparing a `YYYY-MM-DD` log date against a
full ISO `scheduledDate` sorts the same day *after* it and leaks the current session's own sets into
the "Anterior" column. The semantics are unchanged: newest session **strictly before** the routine's
date, belonging to `targetUserId ?? user.id`, formatted compactly as `62.5×12`.

`workout-prescription-editor.tsx` gained a small `PreviousSessionChips` child (hooks cannot be called
inside the `draft.map` that renders the rows) mounted under every non-cardio row, using
`plan.scheduledDate.split("T")[0]` and `targetUserId ?? user?.id`. It renders nothing until history
exists, refetches only when the exercise name changes, and therefore shows the same numbers the
read-only table shows, without leaving the sheet. No API or schema change:
`GET /workout-plans/users/:id/progression?exercise=…` was already serving the read-only column.

**Validation run.** `cd frontend && node_modules\.bin\tsc.cmd --noEmit` clean and `npm run build`
(Next 16.2.0, Turbopack) compiles and type-checks all 15 routes. ESLint still cannot run (the repo has
no config file and the installed eslint is v10).

**Pending browser QA.** Coach → *Alumnos* → trainee → day with exercises → *Eliminar*: the dialog must
be opaque, *Cancelar* and *Eliminar* must respond, Escape must close only the dialog and leave the
sheet open, and the day must disappear from the list after confirming. Then *Editar* on a day with
history: the "Anterior" chips must match the read-only table (also in EN, and for an exercise with no
history, which should show no chips, and a cardio row, which should never show them).

**Previous session effort (`2026-12-08`).** The "Anterior" chips answered *how much*, not *how hard*.
`use-last-session-history.ts` now exposes `usePreviousSessionLogs()`, which returns the whole session —
`{ date, sets: [{ setNumber, weight, reps, weightUnit, rpe, rir }] }` sorted by set number — and
`useLastSessionHistory()` shrank to a `useMemo` wrapper that reproduces the old `62.5×12` map, so
`workouts-view.tsx` and `SetLogRow` are untouched. The chips moved into
`frontend/components/dashboard/previous-session-chips.tsx`: under the load row a **RPE** row and a
**RIR** row print one chip per set with the value's own colour from `lib/intensity` (`RIR -1` → "F"),
and only for the effort the session actually recorded, so a routine logged without tracking renders
exactly as before. The block is now a `Popover` trigger: tapping it opens the session's date
(`YYYY-MM-DD` parsed at local midnight, the `parseSetDate` rule) and one line per set
(`62.5kg × 12 · RPE 8 · RIR 2`). `PopoverContent` needs `z-[300] pointer-events-auto` — the editor is
hosted by a Radix sheet at z-200 and the modal layer disables body pointers — and the trigger carries
`data-no-long-press`, which `exercise-reorder.tsx` already honours, so a slow tap no longer turns into
a row drag. New i18n keys: `workouts.previousSessionTitle` / `previousSessionOn` / `previousSessionTap`
/ `previousSessionNoEffort`. No API, schema or payload change.

Pending browser QA for this half: an exercise with RPE/RIR in its previous session must show both rows
with the scale colours (gold for RPE 8, green for RIR 2, red for RIR 0 / `F`), an exercise logged
without tracking must show only the cyan load chips, and on a phone the popup must open on a slow tap
without the card starting to drag.

**Previous session date — "the chips do not update" (`2026-12-08`).** QA filled in *last week's* routine
today, opened this week's and found the "Anterior" column unchanged (and, on the read-only table, only
the loads). Root cause was in the selector, not in the new effort fields: `exercise_logs.completed_at` is
the instant a set was ticked (`DEFAULT CURRENT_TIMESTAMP`), and `getProgression` mapped
`date: completed_at || scheduled_date`, so a back-filled session carried *today's* date. The hook picked
`newest group < workoutDate`, "today" is never `< today`, so the session was skipped and the column fell
back to some older single set (`0×10`, sets 2–3 empty — exactly what the screenshots showed).

`getProgression` now also returns `scheduledDate` (`TO_CHAR(wp.scheduled_date, 'YYYY-MM-DD')`, so
node-pg cannot turn the `DATE` into UTC midnight), `ORDER BY completed_at, scheduled_date, set_number`
for stable output, and `date` is untouched — the Progression chart and `programs-view` keep reading the
same field. `use-last-session-history.ts` treats a session as **the `workout_plans` row**: one bucket per
`workoutPlanId`, dated by `dayKey(scheduledDate ?? date ?? completed_at)` (`parseSetDate` underneath, so
nothing shifts a day), sets in a `Map<setNumber, …>` so a duplicate log row collapses, and the winner is
the newest day strictly before `dayKey(workoutDate)` — ties broken by set count, then `completed_at`, and a
skipped week falls back to the last routine that has logs. `historyMapFromSets()` is exported so a screen
that already holds the session can build the compact map without a second hook; `useLastSessionHistory()`
is still that wrapper, unchanged for its callers.

The read-only set table prints the same information where it belongs — **inside the "Anterior" cell of each
set**, not in a block under the headers. `SetLogRow` now receives the whole `PreviousSession` (the one
`ExerciseSetSection` and the superset rows already fetched with `usePreviousSessionLogs`, so still one
request per exercise), derives the set with the same number, and paints `AnteriorCell`: the compact
`62.5×12` on top and, under it, `RPE 8` and `RIR 2` in `text-[8px]`, each with the colour of
`lib/intensity` (`RIR -1` prints as "F"). The three lines are stacked on purpose: the history track is
`max-content` in the seven-column template, so a single `RPE 8 · RIR 2` line would eat the width peso and
reps need on a 360px phone. Every one of those cells is wrapped in the new `PreviousSessionDetail`
(`previous-session-chips.tsx`), the popup extracted out of the old block: tapping any "Anterior" value
opens the session that value came from (date plus one line per set). It renders its children untouched
while there is no history, so an empty set stays a plain grey dash instead of a button that opens nothing.
`PreviousSessionChipsView` and its `showLoads` prop are gone; `PreviousSessionChips` keeps the editor's
block (loads + RPE row + RIR row) on top of the same popup, because the prescription editor has no rows
per set to hang the effort on. `trainee-detail.tsx`'s own copy of the selector keeps the `scheduledDate`
fix (it had the identical bug).

Validation: `cd frontend && npx tsc --noEmit` clean and `npm run build` (Next 16.2.0, Turbopack) compiles
all 16 routes.

Pending browser QA: the routine of 2026-12-07 (session filled in on the 8th) must show the previous one
(2026-11-30) as `10.5×10` + `RPE 8` / `RIR 2` in the "Anterior" cell of set 1, `0×10` + `RPE 5` / `RIR 2`
on set 2 and `0×10` + `RPE 8` / `RIR 2` on set 3 — in the coach's read-only view and in the trainee's own
session alike; tapping any of those cells must open "30 nov 2026" with one line per set; a set logged
without effort must print only its load; an exercise with no history must keep the grey dash and not be
tappable; a week with no logs must fall back to the last routine that has them; the editor's own block
must be unchanged (loads + effort rows); and a cardio exercise must show neither table nor recap.



compile. `npm run lint` in `frontend` is broken independently of this change: `eslint .` resolves
ESLint 10 while the project has no `eslint.config.*`.

**Previous session, one block everywhere (`2026-12-09`).** The `PreviousSessionChips` block — cyan
loads, an RPE row, an RIR row and the dated popup — was the *only* previous-session view that got the
`scheduledDate` fix, because the other three surfaces each carried their own copy of the fetch and all of
them still grouped the API rows by `date`/`completed_at`. That is why the same exercise showed the right
session in the routine editor and nothing (or last month) in the builders. The three copies are gone:

1. `assign-workout-modal.tsx` — `BuilderRow`'s `lastHistory` block plus the `lastSessionLogs` state and the
   `useEffect` that fired one request per named exercise on every keystroke of `buildExercises` (gray
   `#888888` chips, no effort, no popup).
2. `programs-view.tsx` — the `PlanDayEditorSheet` recap (purple `#a78bfa` chips with a "Ninguno"
   placeholder and a spinner) and the `AssignPlanModal` `lastLogsMap`/`historyLoading` state + its effect,
   which walked every exercise of the expanded day and mutated a closure it then re-set.
3. `workouts-view.tsx` — `ExerciseRow`'s gray chips, the last caller of `useLastSessionHistory()`.

Every row now mounts the shared block with its exercise name, the routine's day and the load unit
(`weightUnit`), so a coach sees the same numbers, the same colours and the same popup in all four places;
`usePreviousSessionLogs()` is the only selector in the app and the now-callerless `useLastSessionHistory()`
/ `historyMapFromSets()` were deleted from `frontend/lib/use-last-session-history.ts` (its imports
`useMemo` and `formatDecimal` went with them).

Whose logs, per surface (`subjectId ?? getUserInfo().id` inside the hook):

- **Assign workout** → `preselectedTraineeId ?? selectedTrainee?.id`. The trainee list already offers the
  coach themselves (`«… (Me)»`), so assigning a routine to yourself keeps your own history; edit mode seeds
  `selectedTrainee` from `editWorkout.traineeId`, so the plan owner's logs are used there too.
- **Plan day editor** → `trainee.id`, and the block is skipped entirely while no trainee is selected: a day
  that is about to be assigned to somebody else must not be prefilled from the coach's own numbers.
- **Template builders** (`BuilderRow` in `programs-view`, `ExerciseRow` in `workouts-view`, the
  `WorkoutPickerPanel` create mode) → `userId`, i.e. exactly the behaviour they had.

Date cutoff: the assign flow renders the builder before the date step, so it passes
`format(scheduledDate, "yyyy-MM-dd")` (today until the picker moves); the day editor passes the plan's
`startDate`, already `YYYY-MM-DD`; the templates pass nothing, so the cutoff is today. Cardio rows never
mount the block (their logs are duration-only, not load × reps).

Deviation from the agreed plan: `WorkoutPickerPanel` gained no `historySubjectId`. It is mounted only by
the plan builder (`PlanBuilderSheet`), which has no trainee yet, so its create mode keeps reading the
coach's own logs through the `userId` prop it already received.

Validation: `cd frontend && npx tsc --noEmit` clean, `npm run build` (Next 16.2.0, Turbopack) compiles and
type-checks all 16 routes.

Pending browser QA, one pass per surface: a trainee with history shows loads + RPE/RIR rows and the popup
date; *Me* shows the coach's own logs; a trainee with no history shows nothing at all (no gap, no
placeholder); a cardio row shows nothing; the day editor stays empty until a trainee is chosen; and
`trainee-detail.tsx`'s "Anterior" column is untouched (still load-only — logged as the follow-up below).

Follow-up, out of scope here: `trainee-detail.tsx` (§ around lines 1258/1428) still prints only the load in
its "Anterior" column; it should reuse `PreviousSessionDetail` the way `workouts-view.tsx` does.



**Deploy.** Push to `main` redeploys Railway and Vercel as usual; nothing to migrate.

**Still manual / pending.** Browser matrix with two accounts: a plan with two logged sets → add + drag +
`s4 → 3` + save ⇒ logs intact; delete an exercise that has logs ⇒ the confirm names it and only its sets
disappear; an empty routine ⇒ the first exercise can be added; a `completed` plan ⇒ no edit affordance.


## Notification bell panel on mobile (2026-11-30)

**Reported.** On a phone, opening the bell in the dashboard header cut the panel off at the left edge:
the list, the title and the "See all" footer were partially off-screen and unreachable.

**Root cause.** The panel was a plain `absolute right-0 top-12` box inside the bell wrapper, sized
`w-96 max-w-[calc(100vw-2rem)]`. Its right edge is 84 px away from the right edge of the screen
(`px-8` = 32 px + `gap-3` = 12 px + the 40 px avatar) while the `max-w` only reserved 32 px, so the
left edge landed 52 px outside the viewport (`vw − 84 − (vw − 32) = −52`) on **every** screen narrower
than 468 px. Negative overflow is not scrollable in LTR, so the browser simply clipped it. The width
clamp itself was fine — the compiled CSS does contain `max-width: calc(100vw - 2rem)`; Tailwind v4
normalises the operators inside arbitrary `calc()` values. A second issue: the panel had no height
cap, so a long list ran past the bottom of the screen with no way to reach the footer.

**Fix (`frontend/app/dashboard/page.tsx`, bell panel only).** Below 640 px the panel is anchored to the
viewport instead of to the bell:

`fixed inset-x-4 top-24 z-50 max-h-[calc(100dvh-7rem)] overflow-y-auto …`

`inset-x-4` gives 16 px gutters so it cannot clip, `top-24` (96 px) clears the `h-20` header, and
`max-h-[calc(100dvh-7rem)]` + `overflow-y-auto` keep long lists inside the screen. From `sm` up the
original dropdown is restored untouched (`sm:absolute sm:inset-x-auto sm:right-0 sm:top-12 sm:w-96
sm:max-h-none sm:overflow-visible`), so desktop looks exactly as before. No magic offset was used on
purpose: `right-[-4.25rem]` would have fixed it with one class but couples the panel to the header
geometry (avatar + gap + padding). Nothing else changed — `bellOpen`, `toggleBell`, the read-marking
call and the outside-click `mousedown` effect still work because the panel is still a child of
`bellRef`, so `contains()` matches it even while it is `fixed`.

**Known gap.** In landscape on a phone wider than 640 px the `sm` branch applies and the desktop
dropdown can still overflow vertically. If it shows up in QA the addition is
`sm:max-h-[calc(100dvh-6rem)] sm:overflow-y-auto`.

**Validation run.** `cd frontend && node_modules\.bin\tsc.cmd --noEmit` clean and `npm run build`
(Next 16.2.0, Turbopack) compiles and type-checks all 15 routes. ESLint is still unavailable in this
repo (no config file, eslint v10 installed).

**Pending browser QA.** DevTools responsive at 320 / 360 / 390 / 414 px: panel fully visible with
16 px gutters, `document.documentElement.scrollWidth === window.innerWidth` (no sideways scroll), a
long list scrolls inside the panel and the footer is reachable; clicking outside closes it, a row
navigates and marks read, and *Ver todas* switches to the notifications tab. At ≥ 640 px confirm the
dropdown is identical to before. Check the ES locale copy too.

**Deploy.** Push to `main` redeploys Railway and Vercel as usual; nothing to migrate.


## 1RM history chart: month/year filter and per-set tooltips (2026-12-01)

**Reported.** The 1RM tab of *Estadísticas* drew every session the trainee had ever logged in one
line, and the tooltip was a bare number ("104"). A long history was unreadable, and nothing on the
chart said which set the estimate came from.

**What changed (`frontend/components/dashboard/progression-view.tsx` only, plus locales).** The
chart is now period-scoped and the tooltip is a real popup:

- A segmented `Month | Year` picker (`aria-pressed`) plus `‹ ›` arrows. `monthAnchor` is a `Date`
  pinned to day 1 and `yearAnchor` a number, so DST and month lengths cannot drift. The next arrow is
  `disabled` once the anchor is the current month/year, and `shiftPeriod()` clears the pinned point.
  `switchRangeMode()` carries the anchor across granularities (month → the same year, year → the same
  month of that year) instead of jumping to "now".
- On load the view auto-anchors to the **most recent period that actually has 1RM data**
  (`latest.date || latest.completed_at`), so a trainee whose last session was three months ago opens
  on a chart with a line instead of an empty grid.

**Superseded on 2026-12-03.** Both bullets above describe the 2026-12-01 implementation, which no
longer exists: `progression-view.tsx` delegates to `progression-analysis.tsx`, which holds a typed
`ChartPeriod` (`month` / `year` / `range`) behind a `Mes | Año | Rango` control with trailing
`30 días` / `90 días` presets and a clickable label that opens a month grid, a year grid or a range
calendar (`progression-period-picker.tsx`). `shiftPeriod`, `isCurrentPeriod` and the auto-anchor moved
there; the auto-anchor now runs once per mount behind a ref, so it also survives asynchronously
arriving rows. See *Range mode for the progression period filter (2026-12-03)* at the top of this
file.
- `oneRmPoints` is the parsed, time-sorted list of every logged set that has an estimate
  (`oneRepMax ?? one_rep_max`, plate-stack rows filtered out). `chartPoints` derives the plotted line
  from it: month mode dedupes to **one point per session date keeping the highest estimate** (that is
  exactly what the `i` dialog promises), year mode keeps the **peak of each month** and **omits empty
  months** (they are skipped, never plotted as 0, and the x axis uses the short month name).
- `ChartTooltip` replaces the old `formatter`. It shows the long locale date, `Est. 1RM`, and the set
  that produced it — `120kg × 10`, `Set 3`, `RPE 8` / `RIR 2` when present. `ChartPointDetail` is the
  same card pinned under the chart, because hover does not exist on touch: `renderDot` renders a
  clickable `<circle>` (forwarding Recharts' `key`, otherwise React logs the array-key warning) and
  the pin has an explicit close button.
- `chartUnit` is derived from the plotted sets (most frequent `weight_unit`, `kg` fallback) instead of
  the Y axis being hardcoded to `kg`. `periodSetCount` counts **raw sets** in the period so the header
  can show "18 sets logged" next to e.g. "Nov 2026" without being confused with the number of dots.
- An empty period renders `noDataInPeriod` **inside the card** with the picker still visible, and the
  card itself appears when `oneRmPoints.length > 0` — not `chartPoints.length` — so the arrows stay
  usable while browsing months that have no data.
- New i18n keys in both locales: `progressionView.rangeMonth`, `rangeYear`, `noDataInPeriod`,
  `prevPeriod`, `nextPeriod`. `infoStep1Text` was corrected to describe what the code actually does
  ("the set with the highest estimated 1RM of each session date is selected").

**Why the backend is untouched.** `GET /workout-plans/users/:id/progression?exercise=…` already
returns one row per logged set with `set_number`, `rpe`, `rir` and `one_rep_max`, so the popup is
pure frontend work. Recent Logs and the *View all* modal keep reading `progressionData` (full
history) and are not filtered by the picker — the period filter is chart-only by design.

**Validation run.** `cd frontend && node_modules\.bin\tsc.cmd --noEmit` clean, and a full
`npm run build` (Next 16.2.0, Turbopack) compiled in 8.9 s, type-checked in 17.2 s and prerendered
the same 15 routes with `EXIT=0`. A throwaway Node simulation of the derivation confirmed the
same-day dedupe, the time ordering, the unit fallback, the empty-period case and that plate-stack
rows never reach the chart. `git diff --stat` covers exactly three files
(`progression-view.tsx`, `en.ts`, `es.ts`). ESLint remains unavailable in this repo (no `eslint` in
`devDependencies`).

**Pending browser QA.** *Estadísticas* → 1RM tab: switch Mes/Año, walk the arrows both ways and
confirm the next arrow stops at the current period; a month with no data keeps the controls and shows
the empty message; two sets on the same day collapse to the single best estimate; a year with one
logged month draws one dot; changing trainee/exercise re-anchors; hovering shows the set card and
clicking/tapping a dot pins it (and the pin closes); an exercise logged only with plate stacks keeps
the card but stays empty. Check the unit on mixed kg/lb data and that Recent Logs / *Ver todos* still
list the full history, in both locales.

**Deploy.** Push to `main` redeploys Railway and Vercel as usual; nothing to migrate.


## Phantom empty set: one log row per (exercise, set) (2026-12-07)

**Reported.** Ticking off the last prescribed set of an exercise made the set table grow an extra,
empty numbered row (a `4` under a 3-set prescription) and the progress badge read `4/4`; unticking it
removed the row again. It came back with the session after a reload and only hit some exercises.

**Root cause.** Those exercises had two `exercise_logs` rows with the same `(exercise_id,
set_number)`. `models/Workout.js#logExerciseSet` INSERTed unconditionally on every `POST
/workout-plans/:id/exercises/:exerciseId/logs`, and the mobile session screen posts the same set
twice: the ✓ button has no `saving` guard in `SetRow.handleLog`, and `handleLogSet` dedupes against a
React Query cache snapshot that is already stale. A double tap — or the offline queue replaying
`ADD_SET` + `LOG_SET` — stored the set twice. Nothing *read* the rows wrong: every set table sized
itself with `rowCount = Math.max(sets, logs.length)` (`workouts-view.tsx`,
`trainee-detail.tsx`, mobile `WorkoutDetailScreen.js`), so the duplicate **count** invented a series
that no log backed. That is why the ghosts were invisible in the data (46 logs, none with
`set_number > sets`, `reps_completed = 0` or `completed = false`) and only appeared in the render.

**Backend (`models/Workout.js`, `controllers/workout.controller.js`).** `logExerciseSet` is now an
idempotent upsert inside one transaction: `BEGIN` → `SELECT id FROM exercises WHERE id = $1 FOR
UPDATE` (serialises concurrent posts of the same exercise) → `SELECT id FROM exercise_logs WHERE
exercise_id = $1 AND set_number = $2 ORDER BY id DESC LIMIT 1` → `UPDATE` that row (leaving
`completed_at` alone, it belongs to the first completion) or `INSERT` a new one → `COMMIT` /
`ROLLBACK`. The row shape it returns is unchanged, so the controller payload and the
`coop_set_logged` broadcast keep working. The controller now rejects a `setNumber` that is not a
positive integer with 400 *before* touching the database; values above `exercise.sets` stay legal,
because logging an extra set is a feature.

**No migration, and no `UNIQUE (exercise_id, set_number)` on purpose.** The seeded QA fixture
`SENTADILLA QA PROGRESIÓN` (plan 63) logs the same sets of one `exercises` row across 9 sessions, so a
unique index would reject every re-run of that fixture. The row lock gives the same guarantee for the
only case that matters — two requests racing for the same exercise — without touching the schema.

**Web (`frontend/lib/set-logs.ts` (new) + three consumers).** The new module is the single way the web
reads `exercise_logs`: `logSetNumber`, `isLogCompleted`, `logsBySetNumber` (one entry per set number,
newest `id` wins), `maxLoggedSet` (0 when empty), `loggedSetNumbers` and `countCompletedSets(logs,
cap)`.

- `workouts-view.tsx`: `ExerciseSetSection` and `SupersetSection` size their tables with
  `Math.max(sets ?? 1, maxLoggedSet(logs))` and look rows up in `logsBySetNumber`, so a duplicate set
  collapses into its own series instead of adding a row. `completedCount` / `totalCompleted` come
  from `countCompletedSets(logs, rowCount)`, capped at the rendered rows.
- `workouts-view.tsx#handleComplete`: the "incomplete sets" warning counts distinct completed sets
  capped at `ex.sets` instead of raw rows (`4/4` on a 3-set exercise used to open the dialog with a
  negative count).
- `trainee-detail.tsx`: the read-only table renders `1..rowCount` and pulls each row from the map
  (`logs.map` emitted one row per *log*, so a duplicate printed the same set twice), and the superset
  rounds plus both badges use the same helper.
- `lib/workout-prescription.ts#countLoggedSets`: `total`/`completed` are distinct set numbers, so the
  editor's "N sets logged" label and the trim warning agree with the tables. `maxSet` is unchanged,
  which keeps `findDroppedLogSets` behaving exactly as before.

**Mobile follow-up (pending, `..\Dupla-mobile`).** The API half already protects the data, but the app
can still double-post and still sizes its table by row count. Five changes in
`src/screens/WorkoutDetailScreen.js` + `src/hooks/useOfflineSync.js`:

1. `SetRow.handleLog` (≈L64-96) and its ✓ button (≈L250-253) need a `saving` state plus `disabled`,
   so a double tap cannot fire two POSTs.
2. `handleLogSet` (≈L544-593) should dedupe by `setNumber` against the cache *after*
   `invalidateQueries`, not against the stale snapshot it read on mount.
3. `rowCount` (≈L1051) should be `Math.max(sets + additional, max(log.set_number))`, and
   `handleAddSet` (≈L417) should use the max `set_number` + 1 instead of `currentLogs.length + 1`.
4. `useOfflineSync.js` / `utils/offlineSync.js` should collapse a queued `ADD_SET` + `LOG_SET` for the
   same `exerciseId` + `setNumber`.
5. `completed: false` placeholder rows created by "+ Agregar serie" may stay, but they must never count
   as done nor inflate `rowCount`.

**Validation run.** `node --check models/Workout.js` and `node --check
controllers/workout.controller.js` clean; `cd frontend && node_modules\.bin\tsc.cmd --noEmit` clean. A
throwaway assertion script over the compiled `lib/set-logs.ts` verified the duplicate case (3 rows for
4 logs, newest id wins), the extra-set case, camelCase/`is_completed`, id-less duplicates (last row
wins), rows without a set number and empty input. A second script replayed the new SQL against the
Railway database inside a `BEGIN … ROLLBACK` on the QA exercise: two posts of set 999 produced **one**
row and the second post updated it (`8 reps @ 55kg`), so nothing was written. No lint run — this repo
has no ESLint dependency.

**Pending browser QA.** Open a session whose exercise has a duplicated set (or post the same set twice
with DevTools) and confirm: the table shows exactly `sets` rows with the last one ticked and the badge
at `3/3`; unticking removes only the tick; the "complete workout" dialog counts only the genuinely
missing sets; the coach's trainee detail shows one row per set; the routine editor's "N sets logged"
matches the tables. Worth re-testing on a superset too.

**Deploy.** Push to `main` redeploys Railway and Vercel as usual; no migration and no backfill. The
duplicate rows already in the database need no cleanup — they collapse into one row on read, and the
next post of that set updates the newest of them.


## Session corrections and coach-filled sessions (2026-12-09)

**Reported.** Two asks with the same root: a finished session could not be corrected (a mistyped load
or rep stayed wrong forever), and a trainee who cannot use the app during the session — no phone at
the gym, an injury halfway, a workout done on paper — left the coach with no way to fill the day in.
The coach could already *see* everything but not touch it, because two independent locks said so:

- `middleware/plan-access.js` answered **409** to every write on `status = completed`
  (`loadWorkoutPlan({ blockCompleted: true })` on the two `PUT /:id` routes, `DELETE /:id`, the three
  exercise routes and the three log routes) and **403** to everyone but the trainee
  (`requireSessionOwner()` on `start`, `complete`, and `POST`/`PUT`/`DELETE` of the logs).
- The web repeated both rules: `canEditWorkout` excluded `isCompleted`, `readOnly={!isSessionOwner ||
  isCompleted}` was passed to both set sections, `showCompleteButton` required `isSessionOwner`, and
  `trainee-detail.tsx` swapped its Edit/Delete buttons for a static "Completed workouts can't be
  edited or deleted" chip.

**This reverses an earlier decision on purpose.** The 2026-11-30 note *"Completed sessions are
history: no edits, no deletions"* (see *Coach read-only session* above) was about not fabricating
training volume. The new rule keeps that concern and drops the freeze: the trainee **and their coach**
may correct a session, nobody else, and deleting a completed plan is still refused (erasing a session
is not the same as correcting it). The trust boundary is now "who has a relationship with this plan"
— exactly the accounts `loadWorkoutPlan` already admits — instead of "who trained it".

**Backend.**

- `middleware/plan-access.js`: new `isSessionWriter(plan, user)` — the session owner (unchanged
  `isSessionOwner`), or a `coach` that `canAccessPlan` accepts or that `isLinkedCoach` links to the
  trainee. Admins are deliberately **not** included: they have no relationship with the trainee, and
  `loadWorkoutPlan` still lets them read. `requireSessionWriter()` is the async middleware wrapper
  (500 on a DB error, 403 with "Only the trainee this session belongs to or their coach can log sets
  or complete it"). `requireSessionOwner()` is kept and still exported for any route that must stay
  owner-only, but no workout route uses it.
- `routes/workout.routes.js`: `blockCompleted` removed from both `PUT /:id`, the three exercise routes
  and the three log routes; **kept on `DELETE /:workoutPlanId`**, which is now the only 409 on a
  completed session. `requireSessionWriter()` replaces `requireSessionOwner()` on `start`, `complete`
  and the three log routes. The header comment now describes both halves.
- `controllers/workout.controller.js`: `notifyCoachOnCompletion()` became
  `notifyOnCompletion(workoutId, actor)`. `completeWorkout` passes `req.user`, and the helper picks the
  recipient from who acted: a coach completing a trainee's session notifies the **trainee** with the
  new type `workout_completed_by_coach`; the trainee (or any call without an actor) notifies the coach
  with the existing `workout_completed`; a coach's own routine (`trainee_id = coach_id`) notifies
  nobody. Names come from one `SELECT id, name FROM users WHERE id = ANY(...)` instead of a second
  query for the trainee.
- `services/notificationI18n.js`: `workoutCompletedByCoachTitle` / `...Body` / `...BodyNamed` /
  `...BodyAnon` in `en` and `es` ("{name} filled in your workout: {workoutName}" / "{name} rellenó tu
  rutina: {workoutName}") plus the `workout_completed_by_coach` case.

**Web — the session sheet (`frontend/components/dashboard/workouts-view.tsx`).**

- `canWriteSession = !loading && !loadFailed && (isSessionOwner || me?.role === "coach")` mirrors
  `isSessionWriter()`. The sheet is only reachable through `GET /workout-plans/:id`, which
  `loadWorkoutPlan` already vetted, so a coach who gets here is the plan's coach or a linked one.
- `readOnly={!canWriteSession}` on both `ExerciseSetSection` and `SupersetSection`, and
  `showCompleteButton` now keys on it instead of `isSessionOwner`. The *View only* chip renders only
  when `!canWriteSession` (i.e. an admin), and `workouts.viewOnlyHint` now mentions the coach.
- `canEditWorkout` no longer excludes `isCompleted`. The Edit button is therefore visible on a
  finished session and asks first (`workouts.confirmEditCompleted`), because dropping an exercise
  still drops the sets logged under it.
- `handleComplete` asks `workouts.confirmCompleteForTrainee` whenever `!isSessionOwner` (before the
  existing "N sets unlogged" question), and the footer button reads `workouts.completeForTrainee`
  ("Completar por {name}") in that case.
- A yellow banner under the status chips (`workouts.loggingForTrainee`, `Users` icon) states that the
  numbers being entered are the trainee's, not the coach's, for the whole time the sheet is open.
- Cardio rows are untouched: they were read-only before this change and still are, in both views.

**Web — the coach's trainee detail (`frontend/components/dashboard/trainee-detail.tsx`).**

- The `completedLocked` chip is gone (`traineeDetail.completedLocked` deleted from both locales). Edit
  is always offered and confirms on a completed session; Delete is hidden once the routine is
  completed, because the API refuses it with 409.
- New *Log sets* / *Registrar series* button (`traineeDetail.logSets`) in the routine header opens
  `WorkoutDetailSheet` — the same sheet the trainee logs in — so the coach gets the canonical set
  rows, *Anterior* column, effort pickers and Complete button instead of a second read-only renderer.
  `toSessionWorkout()` adapts the trainee's `ApiWorkout` to `DisplayWorkout` with the **trainee** as
  `ownerId`/`ownerName`, and `onWorkoutUpdated` refreshes both the open plan and the list behind it.
  Since the follow-up below it closes this review sheet **before** mounting the writer, only one sheet
  is ever on screen (the earlier `deleteWorkoutTarget` confirmation still had to become a `Dialog`
  because it is opened from inside this sheet, see the comment above it).
- `trainee-detail`'s own set tables stay read-only: they are the review surface, the session sheet is
  the logging surface. The header row now wraps (`flex-wrap`) to fit the extra button.

**Locales.** `workouts`: `completeForTrainee`, `confirmCompleteForTrainee`, `loggingForTrainee`,
`confirmEditCompleted`, rewritten `viewOnlyHint`. `traineeDetail`: `logSets` replaces `completedLocked`.
`notificationsView`: `workoutCompletedByCoachTitle`, `...BodyWithWorkout`, `...BodyNamed`,
`...BodyAnon`. `frontend/lib/notifications.ts` and `frontend/lib/notification-target.ts` learn the new
type (formatted copy + clicking it opens the plan, like `workout_completed`).

**No migration.** `workout_plans`, `exercises` and `exercise_logs` are unchanged; the notification type
is a plain string in an existing column. Nothing records *who* logged a set — that was explicitly out
of scope, so the notification is the only trace of a coach-filled session.

**Validation run.** `node --check` clean on the four backend files. A throwaway script stubbed
`config/database` and asserted the permission matrix: owner trainee ✔, plan's coach ✔, linked coach ✔,
unrelated coach ✘, another trainee ✘, admin ✘, anonymous ✘, and a coach's own routine counts as their
session. A second throwaway script required the real router (loads, no import cycle) and rendered
`workout_completed_by_coach` through `services/notificationI18n.js` in `en` and `es`. `cd frontend &&
npx tsc --noEmit` clean, and `npm run build` (Next 16.2.0, Turbopack) compiled in 9.2 s, type-checked
in 12.2 s and prerendered all 16 routes. ESLint is still not installed in this repo. The Railway
database was not reachable from this machine (password auth failed for `postgres`), so the HTTP-level
matrix below is browser QA, not a scripted run.

**Pending browser QA (two accounts).** As the trainee: edit the prescription of a completed session
(confirm appears), tick/un-tick a set on it, re-log a set with a corrected load. As the coach: open a
completed session from *Rutinas* (no *View only* chip, yellow banner), fill every set in, press
*Completar por {name}* (confirm, then `COMPLETADA`), and check the trainee receives the *Rutina Rellena*
notification while the coach receives none. As an unrelated coach: 403 on the log route. `DELETE` of a
completed plan still 409s. Repeat from the trainee detail's *Registrar series* button (the nested sheet
closes back to the routine and the list status updates).

**Known limitation (accepted).** A set re-logged on an old session sets `exercise_logs.completed_at =
NOW()` (`models/Workout.js#logExerciseSet`), so Progresión dates that set today while the *Anterior*
block groups by `scheduledDate`. Correcting a month-old session therefore lands in today's chart point.
Fixing it means writing `completed_at` from the plan's `scheduled_date`, which would also change what
the trainee gets when logging late — deliberately not done here.

**Mobile follow-up.** Recorded in `WEB_TO_MOBILE.md` (2026-12-09): drop the completed/read-only and
owner-only assumptions in `WorkoutDetailScreen.js`, and render the new notification type.

**Deploy.** Push to `main` redeploys Railway and Vercel as usual; nothing to migrate.

## Review first, write on request (2026-12-09, follow-up)

**Reported.** Two symptoms, one cause. (a) From Inicio → *Rutinas de hoy*, tapping a trainee's row dropped
the coach **straight into logging mode** — the same plan opened *read-only + Registrar series* in Alumnos,
so one routine behaved two ways. (b) After filling that routine in and closing the writer, the sheet
underneath still showed the sets it had **before** the coach ticked them.

**Cause.** The Alumnos flow mounted `WorkoutDetailSheet` as a *nested* Radix layer on top of the
`trainee-detail` review sheet, so the parent was never closed and never re-rendered — it kept the copy of
the plan it had fetched when it opened. And `workouts-view` only called `onWorkoutUpdated` on prescription
edits, never on *complete*, so the hosts behind the sheet kept their old status pills.

**Agreed behaviour now — reading is the default, writing is a button.** No new component, no second
renderer:

| Where | Whose routine | Opens as |
| --- | --- | --- |
| Inicio → *Rutinas de hoy* | the coach's own | logging (unchanged) |
| Inicio → *Rutinas de hoy* | a trainee's | **review** → *Registrar series* → logging |
| Rutinas (list card) | own | logging (unchanged) |
| Rutinas (list card) | a trainee's | **review** → *Registrar series* → logging |
| Notification (`workout_assigned` / `workout_completed`) | a trainee's | **review** → *Registrar series* → logging |
| Alumnos → rutina → *Registrar series* | a trainee's | logging, directly (`openInLogMode`) |
| Anywhere | the signed-in trainee's own | logging (unchanged) |
| Anywhere | someone the API will not let write (e.g. admin) | read-only, *Solo lectura* chip |

**`frontend/components/dashboard/workouts-view.tsx`.** `WorkoutDetailSheet` gained an optional
`openInLogMode` prop and a `loggingWorkoutId` state — the plan the viewer explicitly asked to write in,
cleared whenever the sheet closes. `reviewMode = canWriteSession && !isSessionOwner && !openInLogMode &&
loggingWorkoutId !== workout.id` is what the header's new cyan *Registrar series* chip
(`t.workouts.logSets`, `Dumbbell`) renders on; `canLogSets = canWriteSession && !reviewMode` now feeds
`readOnly` on both set tables, the yellow `loggingForTrainee` banner and `showCompleteButton`, so the
same sheet flips from static rows to inputs in place instead of stacking a second one. The *Edit* button
and the new chip share the `ml-auto` slot (whichever is rendered first pushes the group right).
`handleComplete` now also fires `onWorkoutUpdated`, so a host row stops saying *Pendiente* the moment the
session is completed — deliberately **not** on every per-set tick, which would mean one host GET per
click. The *Rutinas* tab also refetches when the sheet closes (sets logged without completing change the
card's progress).

**`frontend/components/dashboard/trainee-detail.tsx`.** *Registrar series* now clears `detailWorkout`
**before** mounting the session sheet with `openInLogMode`: one sheet at a time, so there is no stale copy
to come back to. Closing the writer runs `reloadWorkouts()` (the list behind it) and the new
`reopenRoutineSheet(id)` (`GET /workout-plans/:id` → `setDetailWorkout`), which reopens the routine with
the sets it has *now*. `refreshWorkoutDetail()` could not be reused: it only patches the sheet when
`current?.id` already matches, and `current` is `null` at that point by design.

**Locales.** `workouts.logSets` = `Log sets` / `Registrar series` in `en.ts` / `es.ts`. The *View only*
chip stays for people the API will not let write at all — review mode shows the button instead, because
it does have a way forward.

**No API, schema or payload change.** Nothing on the server distinguishes "reviewing" from "logging":
`isSessionWriter` already allowed the write; this only stops the UI from offering it before the coach asks.

**Validation.** `cd frontend && npx tsc --noEmit` clean; `npm run build` (Next 16.2.0, Turbopack)
`✓ Compiled successfully`, TypeScript clean, all 16 routes prerendered, exit code 0.

**Pending browser QA.** Inicio → trainee row: read-only tables plus *Registrar series*, no Complete button
→ click it: inputs, yellow banner, *Completar por {nombre}* → complete → close → agenda shows
`COMPLETADA`. The coach's own routine and the trainee's own routine still open ready to log. Alumnos →
*Registrar series* → log a set → close → the review reopens showing that set. *Eliminar* still hidden on a
completed routine.

**Mobile.** Not touched and not affected (web-only mode); the outstanding mobile work is still the
2026-12-09 entry in `WEB_TO_MOBILE.md`.

## 2026-12-09 — One routine sheet everywhere, and Alumnos becomes Clientes

**Supersedes the `openInLogMode` half of the entry above.** Alumnos no longer mounts its own review sheet and
then a second session sheet on top of it: the page mounts `WorkoutDetailSheet` — the one Inicio, Mis Rutinas
and a notification already use — and the coach reaches the writer through the sheet's own *Registrar series*
chip, exactly like everywhere else. The old hand-rolled renderer in that file is gone.

**`frontend/components/dashboard/trainee-detail.tsx`.** What the page kept is what only it can do:

- `toRoutineWorkout(workout, trainee) → DisplayWorkout` (renamed from `toSessionWorkout`) is now the only
  bridge: `id`, `name`, `description`, `scheduledDate`, `status`, `isCoachAssigned`, `ownerId`/`ownerName`.
  Everything else — exercises, logs, previous-session history — is fetched by the sheet from
  `GET /workout-plans/:id`, so nothing is prefetched and nothing can be stale behind it.
- `openDetail(workout)` just sets that state (it no longer fetches, no longer toggles `detailLoading`), and
  `requestDeleteWorkout(id)` resolves the plan id the sheet's red *Eliminar* chip reports against the list on
  screen, because the confirmation dialog prints the routine name.
- Deleted with the old sheet: `toSessionWorkout`, `refreshWorkoutDetail`, `reopenRoutineSheet`,
  `handlePrescriptionSaved`, the `lastLogsMap` state plus its per-exercise progression effect, the local
  `ExerciseNotesEditor`, `weightColumnLabel`, `detailLoading`, `editingWorkout`, `sessionWorkout`,
  `isCoachView`, `detailWorkoutCompleted`, the `ApiSetLog` shape and eight now-unused imports.
- `onOpenChange` closes the sheet and calls `reloadWorkouts()` (a session may have been logged, edited or
  completed while it was open); `onWorkoutUpdated` reloads too. The delete confirmation stays a portalled
  Radix `Dialog` with `overlayZIndex={400}` for the reason documented on it.

**`frontend/components/dashboard/workouts-view.tsx`.**

- The header row's actions now live in **one** group with `sm:ml-auto` and `flex flex-wrap items-center gap-2`
  (mobile: `w-full`, so they drop below the status chips as a block). Before, each action carried its own
  `ml-auto` inside a `flex flex-wrap` row, so the second one wrapped onto a line of its own and *Editar rutina*
  drifted downwards — on a wide sheet the order looked random. Fixed order now: **Registrar series → Editar
  rutina → Eliminar**, every chip `whitespace-nowrap shrink-0` so labels never break mid-word.
- New optional prop `onDelete?: (id: number) => void`. It paints the red *Eliminar* chip (`t.common.delete`,
  `Trash2`) only when `canEditWorkout && !isCompleted` — the API still answers 409 when deleting a completed
  session. Surfaces with no delete flow (Inicio, Mis Rutinas) omit the prop and nothing renders.
- `openInLogMode` is gone (`reviewMode = canWriteSession && !isSessionOwner && loggingWorkoutId !== workout.id`),
  and with it the extra-click shortcut Alumnos used to have: a coach now always opens a client's routine as a
  review and presses *Registrar series* to write.

**Locales.** Nine orphan `traineeDetail` keys were removed from both files — `exerciseNotes`, `noSets`,
`exercises`, `exercises_plural`, `target`, `done`, `editWorkout`, `deleteWorkout`, `logSets`. `sets`, `reps`
and the whole `deleteWorkout*` family stay: the shared sheet and the confirmation dialog still use them.

**Rename, visible text only — "Alumnos" → "Clientes", "Trainee(s)" → "Client(s)".** `frontend/locales/es.ts`
and `en.ts` (every value, both `nav.trainees` and the notification block), `services/notificationI18n.js` (the
`en` and `es` template objects), `frontend/lib/notifications.ts` (the `dict()` fallbacks — their second argument
is the lookup key and keeps the old name), the admin panel's hardcoded Spanish (`app/admin/page.tsx`,
`admin-overview.tsx`, `admin-release-notes-view.tsx`, `admin-users-view.tsx`), `revenue-view.tsx`
(*Client Subscriptions*), `assign-workout-modal.tsx`, the two coach-link error messages that are rendered
verbatim (`services/coachLinkService.js`) and the `|| 'Trainee'` notification-name fallbacks in
`controllers/{user,workout}.controller.js`. Nothing else moved: no table, column, API field, object key,
translation key or filename changed, so stored exercise notes and notification params keep working.
`{trainee}` / `{workout}` / `{date}` placeholders were left untouched (`.replace("{trainee}", …)` still hits).

**Validation.** `cd frontend && npx tsc --noEmit` clean after the sheet swap and again after the rename
(`TranslationKeys` is derived from `en.ts`, so an ES-only edit fails typecheck).

**Pending browser QA.** Clientes → row → the sheet shows the routine read-only with *Registrar series*,
*Editar rutina* and *Eliminar* on one line on desktop (and stacked as a group on a phone) → *Registrar series*
→ log a set → close → the client's list refetched → *Eliminar* opens the red confirmation and the list loses
the routine. *Eliminar* is absent on a completed routine.

**Rolled out to production 2026-12-09** (`git push origin main`, `896e465..25d0a9f`); Railway and Vercel
redeployed on their own and no migration was needed — nothing in the schema, the API surface or the
translation keys moved. Verified live right after the deploy: `GET /api/v1/version` on
`api-mvp-production.up.railway.app` answers `build: 25d0a9f…`, and the `/dashboard` chunk served by
`duplagym.vercel.app` contains `"Clientes"` four times and `"Alumnos"` / `"Trainees"` zero times.

## 2026-12-09 — The routine panels close with the back arrow, not an "X"

**Why.** Every sheet in the workout flow closed with an X in the top-right, and several of them rendered two
of them (`PlanDayEditorSheet` had the Sheet's built-in close plus a hand-rolled one; `AssignWorkoutModal` and
`ExercisePickerSheet` had a bespoke X next to a coloured icon badge). The workout flow already navigated with
an `ArrowLeft` — Programs' create mode and the folder view — so the panels now use that same arrow, top-left,
where the dumbbell/clipboard/calendar icon used to sit. The arrow carries no name of its own: it is the same
control everywhere and does not try to signal who the routine belongs to.

**`frontend/components/dashboard/back-button.tsx` (new).** The Programs arrow lifted into a component, so
there is exactly one definition instead of three copies:

- `sm` `h-7 w-7 rounded-lg` / `ArrowLeft h-3.5 w-3.5` — the 18rem `WorkoutPickerPanel` (list and create mode).
- `md` `h-9 w-9 rounded-xl` — the header icon slot of the builders (default).
- `lg` `h-10 w-10 rounded-xl` — the session sheet and the program folder header.
- Icon-only: `label` is passed straight to `aria-label` for screen readers; no `title`, no visible text.
  Styling is the Programs recipe (`border-white/[0.08] bg-[#161b22] text-[#888888] hover:text-white`).

**`frontend/components/ui/sheet.tsx`.** `SheetContent` takes `showCloseButton = true`, mirroring
`DialogContent`. Default stays `true`, so every sheet outside this flow is untouched; the seven that render
their own arrow pass `false` and no longer show the top-right X.

**Sheets switched over.** `WorkoutDetailSheet` (`workouts-view.tsx`), `WorkoutBuilderSheet` in both
`workouts-view.tsx` and `programs-view.tsx`, `PlanBuilderSheet`, `PlanDayEditorSheet`, `AssignPlanModal`,
`WorkoutPickerPanel` (list mode X → arrow, matching its create mode), `AssignWorkoutModal` (X removed from the
right; the arrow closes, it does not walk the stepper back — the footer already has *Back*),
`ExercisePickerSheet` and `ExerciseReferenceDialog` (built-in X off, arrow left of the title; the header lost
its `pr-12`/`pr-14` reserve). `FolderDetailView`'s arrow now uses `BackButton` too.

**Deliberately kept as X** (they are not "close the panel"): clear the search box (`exercise-picker-sheet.tsx`),
remove an exercise row (`assign-workout-modal.tsx`, `workouts-view.tsx`, `programs-view.tsx`), cancel an inline
set edit (`workouts-view.tsx`), back out of the folder browser inside `AssignWorkoutModal`, and every panel
outside the workout flow (nutrition, revenue, progression, admin, landing, `ProgramFolderDialog`).

**`WorkoutDetailSheet` header.** The `Users`/`Dumbbell` box is gone, so `showOwnerInHeader` now only decides
whether the owner name is printed under the title; the client name, date and the `Tu rutina` chip are
unchanged. The `[&>button]:z-40` class went with the built-in X it was lifting.

**Validation.** `cd frontend && npx tsc --noEmit` clean, and `npm run build` finishes: compiled in 11.3s,
TypeScript in 19.7s, 16 static pages generated. No API, schema or locale change — `t.common.back` already
existed in both files.

**Pending browser QA.** Inicio / Mis Rutinas / Clientes / a notification → open a routine → the arrow closes
it; *Registrar series* → *Editar rutina* → the arrow closes the sheet while the editor's *Cancelar* only leaves
edit mode. Programas → folder → new/edit routine, plan builder, *Personalizar* día, *Asignar plan*; Nueva
rutina → picker → reference dialog (arrow goes back to the picker). Chat de asignación: one close control, in
the top-left. Check the ≤640px full-screen variant, where the arrow sits where the X used to.

**Rolled out to production 2026-12-09** (`git push origin main`, `b9dd0c2..a3324f1`). Railway answered
`build: a3324f1…` on `GET /api/v1/version` right after its redeploy, and Vercel reported success for the same
commit; the `/dashboard` bundle served by `duplagym.vercel.app`
(`/_next/static/chunks/17vozc3fgg.mz.js`) carries the new size table and `showCloseButton`. No migration
needed — nothing in the schema, the API surface or the translation keys moved.

## 2026-12-09 — Per-side reps and the Unilateral pill reach production

**What shipped.** `f96485a` (schema + API), `904678a` (web), `3b13130` (docs); `98a8ee4..3b13130` on `main`,
so Railway and Vercel redeployed on their own. The last change in the batch is the pill rule:
`UnilateralToggle` is no longer painted on every picked row — `suggestsUnilateral` in
`frontend/lib/unilateral.ts` decides it, so a bilateral exercise (PRESS BANCA, JALÓN AL PECHO) shows no pill
while a per-side one (ZANCADA, CURL MARTILLO UNILATERAL) arrives with it already on and can still be
switched off, because the name test keeps it reachable.

**Migrations, on production and before the push.** The deployed code selects `is_unilateral` on every
catalog read (`EXERCISE_LIST_COLUMNS`) and every plan read (`resolveExerciseRows`), so the columns had to
exist; `db.js`/`server.js` add them on boot, but only the migration seeds the catalogue:

- `CONFIRM_PROD_MIGRATION=YES node run-migration-019.js --production --dry-run`, then the real run. Same
  numbers as staging: `exercise_library` 188 rows flagged by the name heuristic, 245 plan rows backfilled
  with a symmetric pair, 0 pairless unilateral exercises. The first attempt died on
  `Connection terminated due to connection timeout` (Railway sleeps when idle) and applied nothing; the
  retry went through.
- `CONFIRM_PROD_MIGRATION=YES node run-migration-020.js --production`: 15 names trimmed (5
  `exercise_library`, 9 `exercises`, 1 `template_exercises`), e.g. `CURL MARTILLO UNILATERAL ` on ids
  72 / 719 / 990 / 1077 / 1204 / 1216 / 1677 / 4620; nothing left with stray whitespace.

**Verified live.** `GET /api/v1/version` → `{"build":"3b13130…"}`, so Railway is on this commit.
`GET /api/v1/exercises?search=zancada&limit=3` → 200 with `"is_unilateral":true` on the returned rows (the
column is new to the payload). `GET /api/v1/exercises/lookup?name=CURL MARTILLO UNILATERAL` → 200, `id 72`,
name printed trimmed. `https://duplagym.vercel.app` → 200.

**Still to check in the browser** (the web build is green locally — `npx tsc --noEmit` clean, `next build`
16/16 pages — but no click-through was done here): the pill on a fresh *Nueva rutina* row, the pair in the
session table (`1 kg × 10/10` under *Anterior*), the chips (`62.5×10/8`), the Progression `LogRow` /
`BestSetLine`, and that a bilateral row still prints a single number.

## 2026-12-10 — The *Unilateral* switch leaves the name button and stays on every row

**Why.** The pill only rendered when `suggestsUnilateral` said so, and it was painted *inside* the
exercise-name `<button>` of four of the five builders (`workouts-view#ExerciseRow`,
`programs-view#BuilderRow`, `assign-workout-modal#BuilderRow`, `workout-prescription-editor`); only the
plan-day editor put it under the name. A `<button>` nested inside another `<button>` is invalid HTML, so on a
phone the tap could open the picker instead of switching the mode, and a coach facing a movement the
heuristic missed (or a false positive it flagged) had no way to say so.

**`frontend/components/dashboard/reps-pair-field.tsx`.** New `UnilateralField`: the existing
`UnilateralToggle` plus the `workouts.unilateralHint` line, wrapped in its own `rounded-xl` bordered strip.
`UnilateralToggle` is unchanged and still exported, so nothing else had to move; `UnilateralField` is what
the builders mount, always outside the name button.

**Where it renders.** All five surfaces paint it in the same slot — right after the Sets/Reps/Load grid and
before `EffortFields` — and hide it only on cardio, which prescribes duration instead of reps per side:
`workouts-view#ExerciseRow`, `programs-view#BuilderRow` (plan builder and picker create panel),
`programs-view#PlanDayEditorSheet`, `assign-workout-modal#BuilderRow` and `workout-prescription-editor`.
It also shows on a row that has no name yet, exactly where Sets/Reps/Load already show, so the control does
not blink in and out while the coach fixes a name.

**Reps split.** Turning the switch on now seeds both sides from the row's current `reps`, replacing the old
`repsLeft || reps` seeding in six places: `workouts-view#updateExercise` and `handlePickExercise`, the two
`programs-view` builders (`updateEx`, `updateCreateEx`) plus `handlePickEx` and the plan-day `updateUnilateral`,
`assign-workout-modal#updateBuilderEx` and its `handlePickEx`, and
`workout-prescription-editor#toggleUnilateral`. A fresh row carries `repsLeft: 10` next to `reps: 10`, which is
why the old rule looked right; on a `reps = 12` row it opened as `10/10` instead of `12/12`. The tradeoff, now
written in the code: switching off and on again re-seeds from `reps` and drops a hand-made pair. That is
accepted because `reps` is the value the pair was derived from and the pair stays editable.

**Auto-activation is unchanged.** `ExercisePickerSheet` still stamps
`isUnilateral: suggestsUnilateral(exercise)` on a pick, so a ZANCADA type movement arrives with the switch on
and its Reps cell already split. `suggestsUnilateral` only stopped being the visibility rule; its doc comment
now says it is a default the coach can override.

**Supersedes** the pill rule recorded in *Per-side reps and the Unilateral pill reach production*
(2026-12-09), where the pill was deliberately limited to detected exercises.

**Validation.** `cd frontend && npx tsc --noEmit` clean, and `npx next build` completes: compiled in 8.4s,
TypeScript in 13.7s, 16/16 pages generated. No API, schema, payload or locale change — the same
`is_unilateral` / `reps_left` / `reps_right` travel as before, and `workouts.unilateral` / `unilateralHint`
already existed in both languages.

**Pending browser QA.** *Nueva rutina* → the pill sits between Kg and the RPE/RIR pills on every non-cardio
row and is absent on a cardio row; picking ZANCADA arrives with it on and `10/10`; switching it off collapses
the Reps cell back to one field and on again shows two; the same on Programs (builder, picker create panel,
plan-day *Personalizar*), the assignment modal and *Editar rutina*.

## 2026-12-10 — Media for the last 40 catalogue rows (migration 023)

**Why.** Forty rows of the coach's original catalogue (`source = 'catalog'`, `dataset_id NULL`) had no media at
all — `gif_file` had been NULL since they were imported — so the session card and the picker showed the
dumbbell placeholder and the reference dialog had nothing to play. The 40 files were sitting in a scratch
folder (`Api-MVP/Gif`: 33 GIF89a + 7 JFIF JPEG, ~27 MB) with no home, and every one of them matched one of
those rows by catalog id.

**What shipped.**

- Media — the 40 files live in the media repository (`vcmxs/Dupla-exercises-media`), folder `gif/`, commit
  `fba44c30a7b4db7a44fb1852e2e2dd3dd2413e77`, named after the catalog id they belong to (`17.gif`, `118.jpg`,
  …). The 7 stills were renamed `.jpeg` → `.jpg` and are stored in `gif/` on purpose: those exercises only
  exist as a photo, and both the picker card (`thumb_url || gif_url`) and the media panel read `gif_url`.
  `manifest.json` / `README.md` were left untouched — they are keyed by `dataset_id` and these rows have none —
  and `sync-media.js` only ever mkdir/copies/rewrites those two files, never deletes, so the extra files are safe.
- Pinned base — `d3e64b9…` → `fba44c3…` in `server.js` (`EXERCISE_MEDIA_FALLBACK_BASE`),
  `frontend/lib/exercise-media.ts` and `scripts/export-exercise-library.js`. Neither Railway nor Vercel sets
  `EXERCISE_MEDIA_BASE` / `NEXT_PUBLIC_EXERCISE_MEDIA_BASE`, so this constant *is* the base in production.
- Schema — `migrations/023_backfill_exercise_media.sql` (+ `run-migration-023.js`, `npm run db:migrate-023`) is a
  fill-only `UPDATE exercise_library … FROM (VALUES …)` over the 40 ids, guarded by two `DO`-block invariants:
  the 40 rows carry a file named after their own id, and no row borrowed another id's numeric file. Idempotent
  (`AND el.gif_file IS NULL`), no row added or removed, `thumb_file` untouched — and `exercise_library` has
  `created_at` but no `updated_at`, so there is nothing else to stamp.
- Manifest — `scripts/exercise-media/backfill-023.json` is the id → file list the runner validates, checks
  against the media folder and snapshots into the backup; the SQL mirrors it.

**Order used, and why.** Media repo push → pin bump + push (Railway and Vercel redeploy themselves) → migration.
`gif_url` is composed as `${EXERCISE_MEDIA_BASE}/gif/<gif_file>`, so filling `gif_file` before the deploy would
point every one of those rows at a SHA that does not contain the file yet.

**Validation.**

- Before any database write: `node --check` on the runner, a cross-check that the manifest, the SQL `VALUES` list
  and the media folder agree (40 = 40 = 40, 33 gif + 7 jpg), and `npx tsc --noEmit` clean.
- jsDelivr answers `200` for `gif/17.gif` and `gif/118.jpg` at the new SHA (and for an existing dataset file, so
  the pin swap did not break the old set).
- `--dry-run` and then the real run on staging and on production: rows with media `1317 → 1357`, rows without
  **`85 → 45`**, catalog still `1402`, 40 filled, 0 conflicts, and both counters moved by exactly 40. The `DO`
  guard passed on all four runs, and a second dry run reports `Nothing to update`.
- The deployed API agrees: `GET /api/v1/exercises?search=` `hip thrust` / `búlgara` / `barra t` / `guillotina`
  returns a `gif_url` pinned at `fba44c3` on every listed row (`#17`, `#20`, `#25`, `#43`, `#86`, `#118`, `#126`,
  `#139`, …), and `GET /exercises/lookup?name=HIP THRUST EN MÁQUINA` answers `{exercise:{…}}` with
  `gif_file: "17.gif"`.
- Re-export (`node scripts/export-exercise-library.js --source=production`): `GIF: 1365 filas / 1364 archivos
  únicos | Sin GIF: 45`, `Validación: OK (19/19)`, `gifs_no_encontrados: 0` and `gifs_en_disco OK (0)`. The 1364
  unique files are the 1324 dataset pairs plus these 40.

**Rollback.** `UPDATE exercise_library SET gif_file = NULL WHERE gif_file IN (id::text || '.gif', id::text ||
'.jpg');` — the migration header carries it too — or re-point from `backups/exercise_media_023_<ts>.json`, written
before each real run with the 40 pre-migration rows. The media repo commit can stay: nothing reads a file no row
names.

**Still open.**

- `thumb_file` stays NULL on all 40, so the card plays the GIF (or the still photo) and the portrait thumbnail
  falls back to it. There is no `ffmpeg` / `magick` / `sharp` on this machine, so still thumbnails for these rows
  have to come from the pack itself in a later pass.
- Three byte-identical pairs inside the files: `20.gif` == `43.gif` (BARRA T abierto vs cerrado), `50.gif` ==
  `139.gif` (EXTENSIONES EN X vs EXTENSIÓN GUILLOTINA — probably one movement under two catalogue rows) and
  `34.jpg` == `86.jpg` (búlgara contralateral vs búlgara). A 022-style merge is the follow-up if the catalogue
  agrees they are the same exercise.
- `Api-MVP/Gif/` is git-ignored now; the 40 media files were deleted from it after the push (md5-verified equal
  to the published copies before the commit). Only the scratch `Nuevo Text Document.txt` (the original list of
  the 85 rows without media) is left in it, for the owner to delete.
- `frontend/data/exercise-gif-map.json` is still empty (0 keys) — nothing to update there: the dataset GIFs and
  these 40 all come from `exercise_library.gif_file`.
- The 40 rows still have no numbered instructions (`instructions_es` / `instruction_steps_es` stay NULL and the
  export's `sin_instrucciones_es` is still 85): they have no dataset record to inherit them from. The *About* tab
  shows the media and the muscle panel, with the static description map as its only text fallback. Writing those
  steps is its own pass.

**Deployed.** Pushed `747bb42..345e726` (the web commit `99207e9` plus this record) to `main` on
2026-12-10; Railway redeployed on its own and `GET /api/v1/version` answers
`build: 345e726…`, `startedAt 2026-12-10T20:05:04Z`. No migration was involved and none was run — the change
touches no table, the same `is_unilateral` / `reps_left` / `reps_right` travel as before. Sanity pass after the
redeploy: `GET /exercises?search=zancada&limit=3` → `200`, `GET /notifications` without a token → `401` (auth
intact), and `https://duplagym.vercel.app` `/` and `/login` → `200`. The browser QA above is still owed.

## 2026-12-11 — Still-first cards, the raw media base and migration 024

**Why.** Migration 023 gave the forty legacy catalogue rows a GIF (or a still photo) but left `thumb_file` NULL, so
`thumb_url` was NULL on every one of them and the fallback chain (`thumb_url || gif_url`) put the **animation** in
the exercise picker grid: 180×180 GIFs of 50 KB – 1.5 MB each, in a list that shows a dozen at a time. The same
forty rows also had no poster for the tall workout card, which therefore painted nothing until the whole GIF had
arrived.

**Two blockers came out of that.**

- jsDelivr cannot serve this repository. `Dupla-exercises-media` is ~148 MB (1364 GIFs plus stills), well above
  jsDelivr's 50 MB package limit, so every commit after `fba44c3` answers
  `403 Package size exceeded the configured limit of 50 MB`; jsDelivr keeps serving the commit it had already
  cached, which is precisely the one without the forty new files. `raw.githubusercontent.com` serves every file of
  every commit (Fastly, CORS `*`, strong ETag), so the base moved there and nothing else changed: same
  `/gif` + `/thumb` layout, same URL composer.
- `thumb_file` could not simply be set: no stills existed, and this machine has no `ffmpeg` / ImageMagick. Sharp
  (libvips, already installed for Next.js) decodes the first frame of a GIF, so the stills were generated locally
  instead of hand-uploaded — no manual asset work was needed.

**What shipped.**

- Media — `thumb/<id>.jpg` for the forty rows (180×180 JPEG q80, `fit: contain` on white, ~2–5 KB each) in
  commit `ed4119d1d4d4ec3d7c13275a0138dab5969aac42` of `vcmxs/Dupla-exercises-media`. The generator is
  `scripts/exercise-media/make-thumbs-024.js` (verify-only by default, `--copy`, `--force`, `--media-dir`,
  `--manifest`); it derives the id → file list from `backfill-023.json`, so a thumb is always named after the row
  that owns the media file.
- Pinned base — jsDelivr `fba44c3…` → raw `ed4119d…` in `server.js` (`EXERCISE_MEDIA_FALLBACK_BASE`),
  `frontend/lib/exercise-media.ts` and `scripts/export-exercise-library.js`. Neither Railway nor Vercel sets
  `EXERCISE_MEDIA_BASE` / `NEXT_PUBLIC_EXERCISE_MEDIA_BASE`, so this constant *is* the base in production.
- Schema — `migrations/024_backfill_exercise_thumbs.sql` (+ `run-migration-024.js`, `npm run db:migrate-024`) is a
  fill-only `UPDATE … SET thumb_file = <id>.jpg WHERE thumb_file IS NULL` over the same forty ids, with a `DO`
  block that fails the transaction if a row does not end up owning its own `<id>.jpg` or if any row borrowed
  another numeric still. `gif_file` is deliberately untouched: the GIF stays the card animation, the still is only
  its poster. Manifest: `scripts/exercise-media/backfill-024.json` (40 entries + `mediaCommit`).
- UI — `ExerciseReferenceButton` now renders two layers: the JPG always first (`decoding="async"`,
  `loading="lazy"`), and the GIF as an absolutely-positioned overlay that fades in on `onLoad`. The overlay is
  gated on `variant="thumb"` (the tall workout card only, not the 64×48 superset rows), on
  `usePrefersReducedMotion()` (new `frontend/lib/use-prefers-reduced-motion.ts`, `useSyncExternalStore`, SSR
  snapshot `false`) and on `isAnimatedGifUrl()` (new, in `frontend/lib/exercise-media.ts`) so the seven photo-only
  exercises (`gif/118.jpg`) never try to animate. `animationReady` resets whenever the URL changes, so a new
  exercise in the same slot cannot inherit the previous overlay.
- Picker — `exercise-picker-sheet.tsx` reads `exercise.thumb_url` only. Safe because the audit below proves no
  catalogue row has a GIF without a still.

**Order used.** Media repo push (`ed4119d`) → pin bump + push (Railway and Vercel redeploy themselves) → migration.
Filling `thumb_file` before the deploy would point forty rows at a SHA that did not contain the stills yet.

**Validation.**

- `npx tsc --noEmit` clean in `frontend/`. (`npm run lint` cannot run in this workspace: `eslint` is not in
  `frontend/devDependencies`, so the script fails with "eslint no se reconoce" — pre-existing, unrelated to this
  change.)
- `node scripts/exercise-media/make-thumbs-024.js` (verify mode) reports all 40 stills present; the media repo HEAD
  is `ed4119d Legacy catalog stills: first-frame thumbs for the 40 catalog rows`.
- Raw URLs answer `200` with the right content type at the pinned SHA: `thumb/17.jpg` (`image/jpeg`, 4130 B),
  `gif/17.gif` (`image/gif`, 1581606 B), `thumb/118.jpg`, `thumb/177.jpg`, `thumb/101.jpg`, plus the dataset pair
  `thumb/0001-2gPfomN.jpg` / `gif/0001-2gPfomN.gif`, all with `Access-Control-Allow-Origin: *`.
- Migration: `--dry-run` then real run on **staging** and **production** → rows with a still `1317 → 1357`, rows
  without `85 → 45`, catalogue still `1402`, 40 filled, 0 conflicts, `gif_file` unchanged on all forty, and a
  second run reports `Nothing to update — … Migration 024 is applied`.
- Audit that the still-only picker loses nothing: on production,
  `gif_file IS NOT NULL AND thumb_file IS NULL` = **0**, `thumb_file IS NOT NULL AND gif_file IS NULL` = 0,
  both = 1357, neither = 45 (those 45 are the untouched legacy rows, half of the original 85, which had no media at
  all and still show the dumbbell placeholder).

**Rollback.** `UPDATE exercise_library SET thumb_file = NULL WHERE thumb_file IN (id::text || '.jpg');` — the
migration header carries it too — or re-point the forty rows from `backups/exercise_thumbs_024_<ts>.json`, written
before each real run. The media commit can stay: nothing reads a file no row names.

**Deployed.** Pushed `8af05ed..bd494c5` to `main` on 2026-12-11; Railway and Vercel redeployed on their own and
`GET /api/v1/version` answers `build: bd494c5ab7f4697a82cf476f6c81e8a4d42068c7` and
`startedAt 2026-12-11T01:53:30Z`. Live checks after the redeploy:
`GET /exercises?search=hip thrust&limit=3` returns
`thumb_url` **and** `gif_url` on `raw.githubusercontent.com/vcmxs/Dupla-exercises-media/ed4119d…` for `#17`, `#25`
and `#126`; `GET /exercises?search=contralateral` shows the photo-only `#118` with `gif_file`/`thumb_file` =
`118.jpg` (so `isAnimatedGifUrl` keeps it a still) and `#94` with both NULL (one of the 45);
`GET /exercises/lookup?name=SENTADILLA BÚLGARA (PARA CUÁDRICEPS)` returns both raw URLs, and
`https://duplagym.vercel.app/login` answers `200`. The migration had already been applied, so the forty rows were
waiting for this deploy to start composing `thumb_url`.

**Still open.**

- The remaining **45** catalogue rows have neither `gif_file` nor `thumb_file`; they keep the dumbbell placeholder
  in the picker and the "no reference image" panel in the dialog. That is the tail of the original 85 and needs new
  assets, not another migration.
- Those same forty rows still have no numbered instructions (`instructions_es` / `instruction_steps_es` NULL) — the
  pass recorded in the 023 section.
- Browser QA is still owed on the real thing: a workout card (`HIP THRUST EN MÁQUINA`) must show the JPG instantly
  and then fade in the GIF; `SENTADILLA BÚLGARA (PARA CUÁDRICEPS)` (photo-only, `gif/118.jpg`) must stay a still;
  with *reduce motion* enabled in the OS nothing may animate; the superset rows and the picker grid must stay
  still-only; and the *About* tab must keep playing the GIF.

## Plan-day swap keeps the pre-swap exercises (2026-12-14)

**Symptom.** While assigning a plan, dragging (or long-pressing) one day onto another changed the day's *name*
but the day still showed the exercises it had before the swap; saving the assignment carried the new name with the
old day's exercises.

**Cause.** `AssignPlanModal` keeps two per-day structures, both keyed by ISO day number (1–7): `localSchedule`
(the weekly timeline: workout id/name per day) and `editedExercises` (the coach's per-day exercise overrides,
`Map<number, PlanDayExercise[]>`). `moveSlot` swapped only `localSchedule`. `editedExercises` takes priority over
the slot's own workout in both consumers — the day editor render
(`editedExercises.get(expandedDay) || workout?.exercises || ...`) and the assignment payload (`handleAssign`
reads `editedExercises.get(dayKey)` for `exercises` while `name` comes from the swapped slot). Left under the
source day, the override painted the pre-swap exercises under the new workout name. `removeDay` and the modal
reset (the `useEffect` on `[open, plan]`) already kept the two in sync; `moveSlot` did not.

**Fix.** `frontend/components/dashboard/programs-view.tsx`: new module-level helper
`swapMapKeys<T>(map, a, b)` (swaps the values under the two keys and deletes the key whose value was absent, so a
move onto a rest day carries the override to the destination and leaves no orphan). `moveSlot` now calls
`setEditedExercises(prev => swapMapKeys(prev, fromDay, toDay))` and remaps `expandedDay` / `pickerForCustomDay`
through the same `fromDay ↔ toDay` mapping (defensive: the day-editor sheet cannot be open mid-drag today).
`removeDay`, the reset effect, `resolveWorkout` and `handleAssign` are untouched. Web-only: the mobile
`AssignPlanScreen.js` has no day swap. No API, payload, schema or locale change.

**Validation.** `npx tsc --noEmit` clean in `frontend/`. (`npm run lint` still cannot run in this workspace:
`eslint` is not in `frontend/devDependencies` and there is no `eslint.config.*` — pre-existing, unrelated.)
Browser QA still owed on the real flow: Planes → Asignar plan → edit a day (e.g. a rep count) → close → drag or
long-press that day onto another day → reopen both days and confirm the name **and** exercises swapped and the
*Edited* badge moved with the edited routine → assign and confirm the trainee's sessions match; also drop a day
onto a rest day (override moves, source day empties).

**Deployed.** Pushed `166db13..de430f8` to `main` on 2026-12-14; Railway and Vercel redeployed on their own.
`GET /api/v1/version` answered `build: de430f8b534b731f9219b62ec89e62351d554667`, `startedAt
2026-12-14T21:03:35.814Z` (previously `166db13…`, `2026-12-11T01:55:39.603Z`), and
`https://duplagym.vercel.app/login` answered `200`.

## Warm-up ramp suggestions per exercise, on demand (2026-12-15)

**What.** Every exercise card of a session (web `/dashboard`) can suggest its *series de aproximación*. A `⋮` menu
beside the `3/4` badge opens a collapsible strip between the header and the column headers with `50% 30kg × 8`
chips. Hidden on every open (component state, no storage), never persisted and never counted: `rowCount`,
`completedCount`, the progress bar and the `exercise_logs` rows are untouched — the strip renders outside the
`Array.from({ length: rowCount })` block. Superset members render no menu, and the menu renders nothing when the
suggestion is `null`.

**Formula (`utils/ramp-up.js`, pure).** Base load = `target_weight` when > 0; otherwise the trainee's last session
of that exercise (grouped by `scheduled_date` + `workout_plan_id`, newest day then latest `completed_at`):
`e1RM = peso × (1 + (reps + rirEff)/30)` with `rirEff` = logged `rir` (failure `-1` → 0), else `10 − rpe`, else 0,
backed down to the planned reps and RIR (`B = e1RM / (1 + (R + rirObjetivo)/30)`, `rirObjetivo` = `rir` column or
2). Plate stacks take the heaviest stack of the session with no Epley. Ladder: 3 sets `50%×8 / 70%×5 / 85%×3` for
the first working exercise of the day or a heavy barbell compound, 2 sets `50%×8 / 75%×4` otherwise, 1 set `60%×8`
for isolation groups (biceps, triceps, forearms, calves, abs, lower back, neck, adductors). Loads round **down** to
2.5 kg / 5 lb / 1 plate, must strictly increase and stay below the base. Cardio, `CALENTAMIENTO`/`TERAPIA`/`Yoga`,
warm-up names, or an uncomputable / too-light base return `null`.

**API (additive).** `GET /workout-plans/:id` now returns `rampUp` per exercise:
`{ source: 'target' | 'history', baseWeight, weightUnit, unilateral, sets: [{ percent, weight, reps }] }` or `null`.
`models/Workout.js` adds `getProgressionBatch(userId, names, locale)` (one query for the whole plan, matching
`lower(btrim(name))` on canonical or published translation — same rule as `getProgression`) and
`findByIdWithExercises` now `LEFT JOIN`s `exercise_library` to expose the taxonomy (`muscle_category`,
`muscle_group`, `body_part`, `equipment`, `target_muscle`). `controllers/workout.controller.js` wraps the batch in
`try/catch`: any failure leaves every `rampUp` at `null` and the session sheet still loads. No migration, no schema
change, no new endpoint; the API has no test script, so the formula is covered by `node scripts/check-ramp-up.js`
(19 checks: schemes, rounding, kg/lb/plates, history base incl. RIR/RPE/failure/newest day, unilateral, plan wiring).

**Web.** `frontend/lib/ramp-up.ts` (types + `hasRampUp` guard), `frontend/components/dashboard/ramp-up-menu.tsx`
(`RampUpMenu` with the Radix `Popover` at `z-[300]`, `RampUpPanel` strip), `workouts-view.tsx`
(`ExerciseSetSection`: `useState(false)`, menu after the badge, panel gated on `!isCardio && showRampUp &&
hasRampUp(rampUp)`), locale keys `rampUpMenu`, `rampUpTitle`, `rampUpHint`, `rampUpFromHistory`, `rampUpPerSide`,
`rampUpHide` in `en.ts` / `es.ts`. `WEB_TO_MOBILE.md` records the additive field for the mobile review.

**Validation.** `node --check` on `utils/ramp-up.js`, `models/Workout.js`, `controllers/workout.controller.js`,
`scripts/check-ramp-up.js`; `node scripts/check-ramp-up.js` → 19/19; `npx tsc --noEmit` clean in `frontend/`;
`npx next build` → 16/16 pages. ESLint still has no config in this repo (pre-existing).

**Deployed.** Pushed `e23f943..49dab85` to `main` on 2026-12-15; Railway and Vercel redeployed on their own.
`GET /api/v1/version` answered `build: 49dab8529d3e8ef01073b32637a9f22bbf8e4e97`, `startedAt
2026-12-15T15:15:53.363Z` (previously `e23f943…`, `2026-12-14T21:04:22.531Z`); `GET /workout-plans/1` without a
token still answers `401`, `GET /coach-invites/NOPE12` answers `200 {"valid":false,"reason":"not_found"}`,
`https://duplagym.vercel.app/login` answers `200`, and the `/dashboard` chunks served by Vercel
(`0qdb2-2khd9hk.js` shared locales, `0dvr516rq57dm.js` route chunk) carry `rampUpTitle`.

**Still open.** Browser QA on a real session: open `⋮` on a barbell compound with a `target_weight` and see 3 chips,
one on a machine exercise (2 chips) and one isolation exercise (1 chip); confirm the strip does not change `3/4`,
the progress bar or the logged sets; confirm a cardio card and a superset member offer no menu; check both locales
and the mobile widths.

## Superset members get the `⋮`, the ramp strip and the animated thumbnail (2026-12-15, follow-up)

**What.** Two gaps reported on a real session. Supersets (bi-series and 3+ chains) rendered neither the `⋮` menu nor
the *series de aproximación* strip, and the GIF only appeared in the first block. This supersedes the "superset
members render no menu" sentence above and the "GIF only on the tall card" rule of 2026-11-06.

- `workouts-view.tsx` — `SupersetRowWrapper` renders `RampUpMenu` beside the compact `ExerciseReferenceButton` on
  round 1 (`setNum === 1`, where the member header lives) and `RampUpPanel` right below that header, gated on
  `setNum === 1 && !isCardio && rampUpOpen && hasRampUp(rampUp)`. The open state is `openRampUps:
  Record<number, boolean>` in `SupersetSection`, keyed by exercise id, because each round mounts its own row. The
  strip is outside `SetLogRow` and the block counters (`maxSets` / `totalRows` / `totalCompleted`), so the block
  `x/y`, the ✓ toggles and `exercise_logs` are untouched. No API change: `GET /workout-plans/:id` already sent
  `rampUp` for every exercise of the plan, superset members included.
- `exercise-reference-dialog.tsx` — `animationUrl` no longer requires `variant === "thumb"`, so the compact 64×48
  thumbnail of superset rows fades the GIF over the still exactly like the tall card. Still-first is kept, the seven
  photo-only rows stay stills and `prefers-reduced-motion` still disables the overlay. One thumbnail per exercise
  remains (round 1 of the block, not one per round) — the 2026-11-24 duplicate-thumbnail rule is unchanged.

**Validation.** `npx tsc --noEmit` clean in `frontend/`; `npx next build` → 16/16 pages. No API, schema, payload,
migration or locale change (`WEB_TO_MOBILE.md` not touched).

**Still open.** Browser QA: open a session with a bi-serie and confirm each member's Ronda 1 shows `⋮` + animated
GIF thumbnail, the strip appears between the member header and the notes/set table, the block `x/y` and the logged
sets do not change, rondas 2-3 stay as they were, and a cardio member offers no menu; check both locales and mobile
widths.

**Deployed.** Pushed `ab4922e..b6d8591` to `main` on 2026-12-15; Railway and Vercel redeployed on their own.
`GET /api/v1/version` answered `build: b6d8591ce9c42676af7d583ceabc442485c79ade`, `startedAt
2026-12-15T20:14:41.633Z` (previously `ab4922e…`, `2026-12-15T15:18:03.030Z`), and
`https://duplagym.vercel.app/login` answered `200`. Web-only change: no API, schema, payload, migration or locale
change. The new exercise row added through *Editar rutina* (`CURL MARTILLO UNILATERAL`, `target_weight 0.00 kg`)
still offers no `⋮` because `buildRampUp` returns `null` without a load base; with a weight (plan 76, `20.00 kg`)
it computes three ramp sets. Notes placement in superset rows was left as-is pending the follow-up decision.

## Mood / wellbeing check-ins (2026-12-15)

**What.** A per-trainee, coach-gated survey around the workout: a 5-emoji "¿Cómo te sientes?" before the
first routine of the day (`pre`) and "¿Cómo te fue?" right after finishing a routine (`post`), each with an
optional note (≤ 1000 chars). The coach flips it on per trainee from the trainee's page; **default OFF**, so
every existing account behaves exactly as before until a coach opts someone in. Skipping stores nothing;
re-answering the same routine + phase updates the stored row.

**Backend (new).**
- `migrations/025_mood_checkins.sql` — `users.mood_checkin_enabled BOOLEAN NOT NULL DEFAULT FALSE` plus the
  `mood_checkins` table (`trainee_id`, `workout_plan_id`, `phase IN ('pre','post')`, `score` 1…5, `note`,
  `checkin_date DATE`, `created_at`, `updated_at`, `UNIQUE (workout_plan_id, phase)`, indexes on
  `(trainee_id, checkin_date)` and `checkin_date`). `checkin_date` is the **client's** local day, so reads
  go through `TO_CHAR(checkin_date, 'YYYY-MM-DD')` and node-pg cannot shift the UTC-4 date by one.
- `run-migration-025.js` — idempotent; `--dry-run` (DDL in a rolled-back transaction), `--production` (+
  `CONFIRM_PROD_MIGRATION=YES`), `inspect()` prints the column, table, constraints and row counts before and
  after; asserts the default is `FALSE` and the unique/check constraints exist. Mirrored in `db.js`'s
  `initializeDatabase()` so a fresh database boots with the whole feature.
- `models/MoodCheckin.js` — `isEnabled`, `setEnabled`, `findWorkoutPlan` (ownership), `upsert`,
  `findByTrainee` (`date` / `from` / `to` / `limit`), `summaryForTraineesOnDate` (one query for the agenda),
  plus the static validators `isValidDate`, `normalizeScore`, `normalizeNote` and `PHASES` / `MIN_SCORE` /
  `MAX_SCORE` / `MAX_NOTE_LENGTH`.
- `controllers/mood.controller.js` — `listCheckins` → `{ userId, enabled, checkins }`, `createCheckin`
  (self-only: 403 unless `req.user.id === :userId`, plan must belong to that trainee), `setMoodCheckinEnabled`
  (`{ enabled: boolean }`).
- `routes/user.routes.js` — the three routes behind `authenticateToken` + `requireUserAccess()`, so the
  linked coach, the trainee themself or an admin only.
- `controllers/agenda.controller.js` — additive `mood: { enabled, pre, post }` on every agenda item,
  batch-loaded for the day's trainees inside `try/catch`; a database without migration 025 degrades to
  `mood: null` and the agenda still answers.

**Web.** `frontend/components/dashboard/mood-checkin-sheet.tsx` — `moodFace()`, `MoodCheckinSheet` (survey),
`MoodHistoryDialog` (timeline grouped by day, refetched on every open). `workouts-view.tsx` —
`WorkoutDetailSheet` fetches `/users/:id/mood-checkins?date=<local>`, fires the pre-prompt once per local day
per mount until a `pre` row exists, fires the post-prompt after a successful *Completar* unless a `post` row
exists, and upserts the saved row into local state. The sheet's action row also carries a mood chip for the
owner-trainee whenever the switch is on (*¿Cómo te sientes?* / *¿Cómo te fue?*, or the saved face + *Editar
ánimo* once that phase has an answer) that reopens the same survey, so a skipped answer can still be given
without reloading — `pre` while the routine is pending, `post` once it is completed. `workout-row.tsx` — the row is now a `div` wrapping the
open `button` plus a sibling mood pill (pre → post faces, dashed badge when nothing yet); tapping the pill
calls `onOpenMood` instead of opening the routine, so the pill never steals the row's open click.
`today-workouts.tsx` hosts `MoodHistoryDialog` and passes `onOpenMood` for other-trainee rows.
`trainee-detail.tsx` — new *Mood check-ins* card above *Assigned workouts* (optimistic `PATCH` switch, latest
answer + *View history*), and the four `ActionButton` cards shrank to one-line pills in a 4-column grid.

**Validation (2026-12-15).** `node --check` → `SYNTAX_OK` on `models/MoodCheckin.js`,
`controllers/mood.controller.js`, `controllers/agenda.controller.js`, `routes/user.routes.js`,
`run-migration-025.js`, `db.js`. `node tmp-mood-assert.js` (throwaway, deleted) → 25/25 on `isValidDate` (leap
day, Feb 30, month 13, reversed, timestamp), `normalizeScore` (1, 5, `"3"`, 0, 6, 2.5, `"abc"`, null) and
`normalizeNote` (trim, blank → null, 1000 ok / 1001 rejected, non-string). `node run-migration-025.js
--dry-run` then the real run on **staging**: `users.mood_checkin_enabled boolean default false nullable=NO ·
mood_checkins present · unique=yes phase_check=yes score_check=yes index=yes · rows=0`. `npx tsc --noEmit`
clean in `frontend/`; `npx next build` → compiled, TypeScript clean, 16/16 pages.

**Still open.** (1) ~~Production migration~~ — applied to production on 2026-12-15 (see *Deployed* at the end of this
section). (2) Browser QA: toggle OFF → no prompt and no
pill; toggle ON → pre prompt once per local day, skip stores nothing, post prompt once per completed routine,
re-answer updates the row; pill faces and history dialog from both the agenda row and the trainee card;
shrunken cards at mobile width; both locales. (3) No coach notification yet — a `pre` score ≤ 2 is a natural
trigger through `services/notificationI18n.js`. (4) The pre-prompt de-dup is in-memory per mount
(`prePromptedForRef`), so a reload re-prompts that day until a `pre` row is actually saved — the header mood
chip below is the way back into the survey after skipping it.

**Manual mood chip (2026-12-15 follow-up).** The automatic prompts fire once (pre per mount/local day, post on
*Completar*), so a trainee who pressed *Saltar* had no way to answer until a reload — and the trainee's own
agenda rows deliberately hide the coach's mood pill, so there was no manual entry at all. `WorkoutDetailSheet`
now renders a chip in the action row (`showMoodCta`): owner-trainee only (`moodOwnerId != null`), only once
`GET /users/:id/mood-checkins` reported `enabled: true`, and never while the prescription editor is open. It
calls the existing `MoodCheckinSheet` with `phase = isCompleted ? "post" : "pre"` and, when local state already
holds an answer for that plan + phase (`moodAnswer`), swaps the icon for `moodFace(score)` and the label for
`mood.ctaEdit` (*Editar ánimo*) — saving is the same upsert the API already accepts, and `handleMoodSaved`
updates the chip in place. New locale keys `mood.ctaPre` / `mood.ctaPost` / `mood.ctaEdit` in both `en.ts` and
`es.ts`. No API, schema, payload or migration change; skipping still stores nothing.


## Mood pill + trainee home entry point + unified history (2026-12-15, follow-up)

**What.** Three UI changes on top of the mood check-ins, **frontend-only** (no API, schema, payload, migration or
locale-shape change):

- **Coach side — small pill instead of the card.** `trainee-detail.tsx` lost the large *Mood check-ins* card plus
  its `handleToggleMood` / `moodSaving` / `moodError` state. The four action pills became five
  (`grid-cols-2 sm:grid-cols-3 lg:grid-cols-5`); the new *Ánimo* pill (`#a78bfa`, latest answer's face or `Smile`,
  dashed/faded through the new `ActionButton` `dimmed` prop while the switch is off, tooltip `cardHintOn/Off`)
  opens `MoodHistoryDialog`.
- **The switch moved into the history dialog.** `MoodHistoryDialog` gained `canToggle`, `enabled`,
  `onEnabledChange`: a switch block at the top of the dialog calls the existing
  `PATCH /users/:userId/mood-checkin-enabled` (optimistic, rolls back with `mood.toggleError`), and
  `onEnabledChange` keeps the caller in sync. `trainee-detail.tsx` passes `canToggle` +
  `enabled={moodEnabled}` + `onEnabledChange={setMoodEnabled}`; `today-workouts.tsx` seeds it from the agenda
  row's `mood.enabled` and refetches the agenda when the switch is turned off.
- **History: one card per day, two halves per routine, relative dates.** Rows are folded per day into a single
  `rounded-xl` card, one block per routine with `grid-cols-2` halves titled *Antes de entrenar* / *Después de
  entrenar* (`mood.phasePre` / `mood.phasePost` reworded): face + score label + note, or `mood.noAnswer` in a
  dashed slot (`HistorySlot`). Day headers read `Hoy` / `Ayer`, the weekday name (`format(..., "EEEE")`) inside
  the current week (`isSameWeek(..., { weekStartsOn: 1 })`), else `EEE d MMM yyyy`; comparisons use
  `getLocalISOString()` (the trainee's local day, not UTC).
- **Shared pill + shared form parts.** `MoodPill` (exported) paints the agenda row pill (`workout-row.tsx`,
  visually unchanged; clickable → history). The home-only `emptyLabel` / purple `accent` props it briefly carried
  were dropped again when the trainee's entry point became its own stat block. `MoodFaceGrid` / `MoodNoteInput` /
  `MoodSaveButton` are shared by `MoodCheckinSheet` and the new dialog.
- **Trainee home entry point — its own stat block.** `trainee-overview.tsx` adds
  `GET /users/:id/mood-checkins?date=<local today>` to `fetchData` (silent fail) and renders **a separate card in
  the *Quick Stats* grid**, the same shape as the routines counter (`Dumbbell`) and the day streak (`Flame`):
  purple `#a78bfa` circle with the latest face (or `Smile`), the `pre → post` faces as the big value (or
  `mood.homeCta` in purple while unanswered), the caption `mood.pillLabel` and a `ChevronRight`, the whole card
  a button (`aria-haspopup="dialog"`, hover purple). It is the third card: full width under the other two on
  phones (`col-span-2`) and a third column from `sm` (`sm:grid-cols-3`); it only renders when the coach's switch
  is on and today has routines. Clicking opens the new `MoodCheckinDialog`: a prominent `mood.traineeIntro`
  notice (the info is valuable to the coach so they can evaluate/adjust routines), then both halves (`pre` and
  `post`) stacked as big boxes with the 5 faces, optional note and their own *Guardar*; the dialog stays open and
  shows `mood.saved`. Both halves can be filled/edited at any time (the API does not restrict by routine status),
  preload from today's rows, and a routine chip row appears when more than one routine is scheduled today
  (default: first pending). Saved rows update the stat block in place through `onSaved`.
- **Locales.** New keys in `frontend/locales/es.ts` / `en.ts`: `mood.pillLabel` (*Ánimo* / *Mood*), `homeCta`,
  `traineeIntro`, `today`, `yesterday`, `noAnswer`, `saved`; `phasePre` / `phasePost` now read *Antes de
  entrenar* / *Después de entrenar* (*Before workout* / *After workout*); `mood.scoreLabels` reworded to
  *Muy mal / Mal / Normal / Bien / Genial* (*Very bad / Bad / Okay / Good / Great*) — same array shape.

**Validation.** `npx tsc --noEmit` clean in `frontend/`; `npx next build` → compiled in 9.5 s, TypeScript clean,
16/16 pages; the local `next start` on `:3000` restarted on the new build (`GET /dashboard` → `200`) and the
served chunks carry `traineeIntro`, `pillLabel`, `homeCta`, `noAnswer`, *Antes de entrenar*, *Hoy* and *Ayer*
(first build), plus *Muy mal* / *Very bad* and the purple mood-card hover in the second build — *Muy bajo* /
*Very low* are gone from the bundle.

**Still open.** Browser QA: coach pill → history with the switch, unified day cards and `HOY / AYER / LUNES`
headers; trainee home *Ánimo* block → notice + fill/edit both halves → block updates faces without reload; coach
agenda pill unchanged; both locales and mobile widths (mood card spans the row under routines + streak on
phones).

**Deployed 2026-12-15.** Rolled out in the order the schema change requires — migration first, then the code:
`CONFIRM_PROD_MIGRATION=YES node run-migration-025.js --production --dry-run` on
`mainline.proxy.rlwy.net:56505/railway` reported `users.mood_checkin_enabled missing · mood_checkins missing`
before and `users.mood_checkin_enabled boolean default false nullable=NO · mood_checkins present ·
unique=yes phase_check=yes score_check=yes index=yes · rows=0 invalid_score=0 invalid_phase=0` after (rolled
back), then the same command without `--dry-run` committed it (`✅ Migration 025 completed`, `rows=0`). Pushed
`f6a9a6c..370f0e7` to `main`: `838ce05` API + schema (`migrations/025_mood_checkins.sql`, `run-migration-025.js`,
`db.js`, `models/MoodCheckin.js`, `controllers/mood.controller.js`, `controllers/agenda.controller.js`,
`routes/user.routes.js`) and `370f0e7` web (the mood UI files and both locales). Railway redeployed on its own —
`GET /api/v1/version` answers `build: 370f0e7e67c3ce43245c953ceff1748e1d096983`, `startedAt
2026-12-15T21:57:26.965Z` (previously `f6a9a6c…`, `2026-12-15T20:15:38.136Z`). The three new routes now answer
`401` unauthenticated where they answered `404` before (`GET|POST /api/v1/users/1/mood-checkins`, `PATCH
/api/v1/users/1/mood-checkin-enabled`), `GET /api/v1/users/1/streak` and `GET /api/v1/agenda/today` still `401`,
and `GET /api/v1/exercises` still `200`. Vercel serves the same commit: `https://duplagym.vercel.app/dashboard`
and `/login` answer `200`, and the shared locale chunk (`135hpe8a_v1rg.js`) carries `traineeIntro`, `pillLabel`,
`homeCta`, `noAnswer`, `Antes de entrenar`, `Muy mal`, `Very bad` and `Hoy`. Nothing was committed to mobile
(`WEB_TO_MOBILE.md` rows updated in a docs-only commit).


## Routine mood block in the routine sheet (2026-12-15, follow-up)

**What.** The routine detail sheet (`WorkoutDetailSheet`) now carries a read-only **Ánimo de esta rutina** card right
under the action row (estado + mood chip + *Registrar series* + *Editar rutina* + *Eliminar*), for the trainee and for
the coach: that routine's `pre` / `post` answers (face, score label, note), or `Sin ánimo registrado para esta rutina`
when the coach's switch is on and the routine has no answers yet. Semantics are **per routine**, not per day: the
answers follow the plan (`GET /users/:id/mood-checkins?workoutPlanId=`), so a routine done on another day still shows
what was answered for it, labelled `Respondido el {date}` / `Answered on {date}` whenever the stored `checkin_date`
differs from the routine's `scheduled_date`. With the switch off the block renders only when there is something stored;
with no answers and the switch off it renders nothing. Hidden while the sheet is `loading` / `loadFailed` / `editing`.

**API (additive, no migration).** `GET /users/:userId/mood-checkins` accepts an optional `workoutPlanId` (also
`workout_plan_id`) positive integer; anything else answers `400 { message: 'workoutPlanId must be a positive integer' }`.
Without the parameter the response is identical to before. `models/MoodCheckin.js#findByTrainee` gained the optional
`workoutPlanId` filter (`AND ($6::int IS NULL OR mc.workout_plan_id = $6::int)`, params
`[traineeId, date, from, to, limit, workoutPlanId]`); `controllers/mood.controller.js` reads it through the new
`readPositiveIntParam()` helper. **The upsert is untouched**: `UNIQUE (workout_plan_id, phase)` still overwrites
`checkin_date` when the same routine is answered again on another day, and the block reports the stored day.

**Web.** `mood-checkin-sheet.tsx`: the private `HistorySlot` became the exported `MoodHalf` (same markup, plus an
optional `answeredOn` line; the history dialog's day cards already carry the date in the header); new exported
`RoutineMoodBlock({ pre, post, scheduledDate, enabled, loading })` renders the card (`rounded-xl border
border-white/[0.08] bg-[#161b22]`, `Smile` + `mood.routineTitle`, two-column `MoodHalf` grid, `mood.routineEmpty`
otherwise). `workouts-view.tsx`: `WorkoutDetailSheet` keeps its today-scoped `moodStatus` fetch (the pre/post prompts,
`prePromptedForRef` and the header mood chip assume it only holds today's rows) **untouched** and adds its own
`routineMood` state (`{ loading, enabled, pre, post } | null`) plus a `useEffect([open, workout?.id,
routineMoodOwnerId])` fetching `GET /users/${owner}/mood-checkins?workoutPlanId=${planId}&limit=4`, filtering rows by
plan id. `routineMoodOwnerId` mirrors `sessionOwnerId` (`trainee_id`, falling back to `coach_id` / `workout.ownerId`)
and is computed before the sheet's early return: the plan's trainee for a coach, only their own plan for a trainee;
`admin` and everyone else get `null`. A 403 (coach not linked to that owner, co-op session owned by another coach), a
404 or a network failure hides the block silently instead of failing the sheet. `handleMoodSaved` also patches
`routineMood`, so a save from the chip, the automatic prompt or the post-workout survey shows up without a second
request. `routineMoodDateISO` (`rawDetail.scheduledDate` sliced to `YYYY-MM-DD`, else `getLocalISOString(headerDate)`)
is what the block compares against to print `answeredOn`.

**Locales.** `mood.routineTitle` (*Ánimo de esta rutina* / *Mood for this routine*), `mood.routineEmpty` (*Sin ánimo
registrado para esta rutina* / *No mood check-in for this routine yet*), `mood.routineAnsweredOn` (*Respondido el
{date}* / *Answered on {date}*) in both `en.ts` and `es.ts`.

**Out-of-day sessions — analysis (no behaviour change).** There is no validation of `completed_at` against
`scheduled_date`; `GET /trainees/:id/workout-plans` returns every plan whatever its date; *Hoy* matches
`scheduled_date` exactly; the coach's agenda mood pill only shows for trainees with a routine scheduled that day; and
the mood upsert key `UNIQUE (workout_plan_id, phase)` means re-answering the same routine on another day moves the
row's `checkin_date`. Known limitations of completing a routine on a day other than its `scheduled_date`, documented on
purpose instead of "fixed" here: (1) the pre/post prompts re-fire on the new day (the today fetch no longer sees the
old row); (2) the header chip shows *responder* again for that phase; (3) saving moves the row to the new day, so the
previous day's `pre`/`post` disappears from the history — only the latest answer per phase is ever stored; (4) the
coach gets no agenda mood pill on a day with no scheduled routine. The routine mood block is immune to the date drift
because it reads by plan and prints the stored day.

**Validation (2026-12-15).** `node --check models/MoodCheckin.js controllers/mood.controller.js` → `SYNTAX_OK`.
Throwaway harness (mock of the model, deleted) on `listCheckins` → 11/11: `workoutPlanId` and `workout_plan_id`
forwarded as `12`, omitted → `null`, response shape `{ userId, enabled, checkins }` intact, and `abc` / `0` / `-1` /
`1.5` / `12abc` / `" "` all answered `400 workoutPlanId must be a positive integer`; `date=2026-02-31` still `400`.
`cd frontend && npx tsc --noEmit` clean. Browser QA still to do: coach on a trainee's routine with answers (with and
without a day mismatch), trainee on their own routine, switch on + no answers → `routineEmpty`, switch off → absent,
editing → hidden, routine moved to another day still showing its own answers with the real date.

**Deployed.** Pushed `0457589..4d2fda3` to `main` on 2026-12-15; Railway and Vercel redeployed on their own.
`GET /api/v1/version` answered `build: 4d2fda3f098adac8bc5ccb6d2399267aa8b81508`,
`startedAt 2026-12-15T22:30:36.112Z` (previously `0457589af0b540e40361815525ed83cd98b8e284`,
`2026-12-15T21:59:05.118Z`), and `GET /users/1/mood-checkins`, `?workoutPlanId=abc` and `?workoutPlanId=1` all answer
`401` without a token (the route still resolves and the new query neither routes nor crashes). The `/dashboard` bundle
served by `duplagym.vercel.app` carries the new UI: locale chunk `133nt8221hg5l.js` contains `mood.routineEmpty`,
`mood.routineAnsweredOn` and `"Mood for this routine"`, and the app chunk `09x7qexwp6-nf.js` contains
`workoutPlanId`. No migration was involved (the API change is additive and reads an existing column). Browser QA of
the card on the deployed site is still pending.


## Summary screen (former Insights) with a per-client progression window (2026-12-15)

**What.** The `insights` tab key is unchanged, but it now mounts `SummaryView` and reads *Summary* / *Resumen*
in the sidebar and the page header. The screen answers three questions for a picked period and compares each with
the period immediately before it of the same length: (1) **Your performance** — the coach's own reps, weight lifted,
sessions and sets; (2) **Client performance** — total clients, clients active in the period, routines completed /
scheduled per client, sorted by activity, every row expandable to that client's per-exercise progression;
(3) **Progression by exercise** — the coach's own
exercise cards (metric tiles for reps / avg weight / volume / est. 1RM / RIR / RPE, week-grouped training days
with day-over-day deltas, and the `ExerciseReferenceButton` dialog). Period picker: week / month / year / range
plus prev-next arrows, same behaviour as Progression (`PeriodLabelTrigger`, `shiftPeriod`, `isCurrentPeriod`
disables *next* on the current period).

**API (additive, no migration).** `GET /workout-plans/users/:userId/progression-summary?from=YYYY-MM-DD&to=YYYY-MM-DD`
behind `authenticateToken` + `requireUserAccess()` (same pairing as `/progression`). `from` and `to` are both
required; `parseDay` rejects malformed or impossible days (`2026-02-31`), `from > to` answers 400, and a span over
`MAX_SUMMARY_SPAN_DAYS = 3700` answers `400 Range is limited to 3700 days`. Response: `{ sets }` where each row is
`formatProgressionRow(log)` (the same mapper `/progression` uses — `date`, `scheduledDate`, `weight`, `weightUnit`,
`reps`, `repsLeft`, `repsRight`, `setNumber`, `rpe`, `rir`, `workoutPlanId`, `oneRepMax`) plus `exercise`,
`canonicalName`, `exerciseLibraryId`. Model: `Workout.getProgressionRange(userId, from, to, locale)` joins
`exercise_logs → exercises → workout_plans` and left-joins a published `exercise_translations` row (with `btrim`,
exactly like `getProgression`, so a legacy trailing-space name never splits into two exercises). A set belongs to
`COALESCE(wp.scheduled_date::date, (el.completed_at AT TIME ZONE 'UTC')::date)` and the SQL window is widened one
day on both ends because the caller's day is local; the frontend trims the extra rows with `containsDate`.

**One request per user.** `comparisonDayParams(period)` returns `{ from, to }` covering the previous *and* the
current period together, so the coach's own section and each expanded client cost a single round-trip instead of
two. `useProgressionSummary(userId, from, to, enabled)` caches per `userId|from|to` for the life of the tab (so
collapsing and re-expanding, or returning to a visited period, is instant), ignores stale responses with a request
id, keeps nothing in state while `enabled` is false, and `retry()` drops the cached entry and asks again.
`summarizeSets` / `compareSummaries` / `groupSetsByExercise` / `buildDailySeries` / `bucketByWeek` live in
`frontend/lib/progression-analytics.ts` (already the home of the Epley, unilateral and failure-RIR rules), so the
new screen adds no maths of its own.

**Revenue privacy gate.** `frontend/lib/revenue-privacy.ts` is a module store (`revealed`, `listeners`,
`useSyncExternalStore`, server snapshot `false`) that is deliberately **not persisted** — every reload starts
hidden. `toggleRevenueRevealed` is what the Overview eye button calls. On Overview, `fetchKPIs` no longer calls
`/coaches/:id/monthly-revenue`: a separate `fetchRevenue` runs
only once `useRevenueRevealed()` is true, an effect resets `revenue` to `null` when the gate closes (so the figure
is not left in state), `useRefetchOnFocus` refetches it only `if (isRevenueRevealed())`, the KPI prints
`t.privacy.hiddenValue` until revealed and shows its growth chip only when revealed. Originally the Summary screen
showed a revenue card behind the same gate and fetched
`/users/coaches/:coachId/trainees/:traineeId/history` per client; **that block was removed the same day** — see
*Financial block removed* below.

**`KPICard` (`action` slot).** The old component swapped `button` / `div` for `clickable`; it is now always a `div`,
and `clickable` adds `role="button"`, `tabIndex={0}` and an `onKeyDown` for Enter/Space that ignores events coming
from a nested button (`(e.target as HTMLElement).closest("button")`). The new optional `action?: React.ReactNode`
renders beside the title inside a `<span>` whose `onClick` / `onKeyDown` call `stopPropagation`, so the eye button
never triggers the card's own `onClick` and no `<button>` is nested inside another.

**Deleted.** `frontend/components/dashboard/insights-view.tsx` (`git rm`). Nothing else imported it; the old
`t.insights.*` keys did not exist, so no locale block was orphaned. Dead keys added during this work
(`privacy.tapToReveal`, `summary.exercise.date` / `noChange` / `better` / `worse` / `daySeries`) were removed from
both locales before closing.

**Locales.** New blocks `privacy` (`showRevenue`, `hideRevenue`, `hiddenValue`) and `summary` (`periods`,
`prevPeriod`, `nextPeriod`, `comparedWith`, `sections`, `periodTotals`, `coach`, `clients` — including `total` /
`active` — and `exercise`) in `en.ts` and `es.ts`; `nav.insights` now reads *Summary* / *Resumen* and
`header.insights` got the matching title and subtitle. Translation values are typed from `en.ts`, and every ES key
mirrors EN.

**Financial block removed (2026-12-15, after review).** The Summary screen no longer shows anything financial: the
*Financial growth* section, the revenue card and its eye button are gone, and so are the per-client
`GET /users/coaches/:coachId/trainees/:traineeId/history` requests — `SummaryView` now calls only
`/coaches/:id/trainees`, `/trainees/:id/workout-plans` and the progression-summary endpoint. The two client
counters survived as plain activity metrics, relocated into the *Client performance* section (keys
`summary.clients.total` / `summary.clients.active`); `summary.sections.finance` and the whole `summary.finance`
block (`revenue`, `revenueHidden`, `revenueHint`, `loadError`, `totalClients`, `activeClients`) were dropped from
both locales, together with `ApiPayment`, `formatMoney`, the payments/revenue state, and `StatCard`'s `action`
prop (nothing else used it — `KPICard`'s `action` slot stays, Overview still passes the eye button through it).
`lib/revenue-privacy.ts` keeps its exported API and still gates the Overview card (only its header comment was
reworded, like the `revenueRevealed` comment in `app/dashboard/page.tsx`); money now lives only on Overview and the
Revenue screen. `t.privacy.*` stays in both locales for that toggle.

**Validation (2026-12-15).** `node --check` on `controllers/workout.controller.js`, `models/Workout.js` and
`routes/workout.routes.js`; `cd frontend && npx tsc --noEmit` clean, re-run after the dead locale keys were removed;
`npm run build` after that cleanup: *Compiled successfully in 16.3s*, TypeScript finished, 16/16 static pages and
all 16 routes listed, no error lines. The build outlives the 30 s shell wrapper, so the log was captured through a
throwaway `build-check.cmd` started by a one-off scheduled task (background processes are killed when a shell call
returns); the task and both temp files were removed afterwards. **ESLint was not run:** the repo carries no
`eslint.config.*` / `.eslintrc*`, so ESLint 10 aborts with *couldn't find an eslint.config.* file* before linting
anything — `npm run lint` (`eslint .`) has the same problem. **Not yet run:** a live call of the new route against
staging (expect 400 for a span over 3700 days and comparison rows for a normal week) and browser QA (period
switching, expanding a client row, retry after a failure, the eye toggle staying in sync between Overview and
Summary and dropping the amount when hidden).

**Validation of the finance removal (2026-12-15, later the same evening).** `node node_modules/typescript/bin/tsc
--noEmit` in `frontend/` → clean (the incremental `tsconfig.tsbuildinfo` made it fit the 30 s shell window).
`next build` itself still needs ~35 s, so it was run in its two official halves: `next build
--experimental-build-mode compile` (*Compiled successfully in 13.1s*, all 16 routes) followed by `next build
--experimental-build-mode generate` (16/16 static pages in 1255ms, no error lines) — the default build's *Running
TypeScript…* phase was never reached before the shell cut it, which is why `tsc --noEmit` was run on its own.
Scheduled tasks and `Start-Process` / detached `spawn` launches all failed to start anything this time (the task
service only queues the job; the probe file was never written), so the compile/generate split is the workaround —
temp probe files and the two tasks were deleted. Grep confirms `summary.finance`, `summary.sections.finance`,
`ApiPayment` and `formatMoney` no longer appear anywhere under `frontend/`; `git status --short` shows only the ten
expected modified files, the staged deletion of `insights-view.tsx` and the five new files. **Still pending:**
browser QA of the trimmed Summary screen (no money, no eye button, no `/history` requests in the network tab), and
the Overview eye toggle still hiding/showing the amount as before.

**Coach row in a dropdown (2026-12-15, after review).** The coach's own block is no longer a flat section: the four
tiles and the per-exercise progression now live inside `CoachSummaryRow`, a collapsible row that looks and behaves
exactly like `ClientSummaryRow` (initials avatar, name, hint, chevron, `ChevronDown` rotating when open, body
separated by `border-t`). The screen therefore prints **two** sections — *Your performance* (one row) and *Client
performance* (counters + client rows) — and the old *Progression by exercise* section is gone. `summary.sections.progression`
and the `StatCard` that used to be a local component of `summary-view.tsx` were removed; the tile now lives in
`components/dashboard/summary-stat-card.tsx` and is imported by both the coach row and the client counters. The
coach's window is still requested on mount (unlike a client row, which stays lazy until expanded) because the closed
row prints the period totals in its header: subtitle `"{sessions} sessions · {sets} sets"` and a reps badge
(`"{reps} reps"`), falling back to `t.common.loading` / `t.summary.exercise.loadError` while there is no summary.
New locale keys under `summary.coach`: `you` (*Tú* / *You*, also the name fallback and the pill beside the name),
`hint`, `repsValue`, `expand`, `collapse`. The expanded body shows the four tiles (reps / weight lifted / sessions /
sets, `loading={coachLoading}` so a missing `userId` never flashes a zero) and then the same
`ExerciseProgressionList` a client row renders, with `targetUserId` set to the coach id so an exercise thumbnail opens
the coach's own record. `use-progression-summary.ts` header comment now documents that the coach's window is the one
eager exception. Validation: `node node_modules/typescript/bin/tsc --noEmit` in `frontend/` → clean; browser QA of the
collapsed/expanded coach row still pending.


**Deployed to production (2026-12-16).** `git push origin main` moved `1be8128..955d5bf` (commit `955d5bf`,
18 files, +2202/−423); Railway and Vercel redeployed on their own and no migration was needed (nothing in the schema
or dependencies changed). Live right after the redeploy:

- `GET /api/v1/version` → `{"build":"955d5bf5e174e13814aec1b559ca235968b769ea","api":"v1","startedAt":"2026-12-16T03:15:58.545Z"}`
  (previously `1be8128…`, `2026-12-15T22:32:33.207Z`).
- The new route is registered: `GET /workout-plans/users/1/progression-summary?from=2026-12-01&to=2026-12-15`
  answers `401` unauthenticated (it answered `404` before this commit), and `GET /workout-plans/1` still `401`.
- Vercel: `https://duplagym.vercel.app/dashboard` and `/login` → `200`, and the shared locale chunk
  `/_next/static/chunks/0vbs6x270jfd_.js` carries `{sessions} sessions`, `{sessions} sesiones` and `{reps} reps`,
  so the coach-row keys are in the served bundle.

**Still owed:** browser QA of the Summary screen (coach row closed/expanded, client rows lazy until expanded, no
`/history` requests in Network, Overview eye still hiding revenue and fetching `monthly-revenue` only when revealed)
and the live `400` checks (span over 3700 days, impossible date `2026-02-31`, flipped range).



**Subscription state end to end, and the one-off activation celebration (2026-12-16).** A plan renewal, a lapse at
midnight, a coach's extension or a cancelled link now shows up everywhere without a re-login, and a genuine activation
gets a single celebratory modal.

**One policy, read-only (no migration).** `utils/subscription.js` (new) is the single source of truth:
`resolveEffectiveSubscription` (coach plan) and `resolveEffectiveCoachLink` (coach→trainee link). A row that still
says `active` (or was left as `free` + `starter` by the cron/login downgrade) with `subscription_end_date < now`
reports `status: 'expired'` and effective tier `starter`; `free` + a paid tier is an admin grant that never expires,
and a row without an end date never expires. For the link, a missing row or end date is active (an invitation waiting
for its first payment), `cancelled` / `inactive` / `free` / `expired` are dead, and a past end date is expired. Nothing
here writes: `cron/checkSubscriptions.js` and the admin panel stay the only writers. `frontend/lib/subscription.ts`
(new) mirrors the same policy for screens that are already open (`resolveEffectiveSubscription`,
`resolveEffectiveCoachLink`, `traineePaymentState`, `ownSubscriptionFromUser`, `coachSubscriptionFromUser`,
`effectivePlanTierFromUser`, `formatSubscriptionDate`), and `frontend/lib/use-now.ts` (new) is the minute tick those
screens read (stops while hidden, catches up on focus / `pageshow`).

**Session revalidation.** `controllers/auth.controller.js` now builds one payload (`buildSessionPayload` /
`buildSessionResponse`) for login, Google sign-in, email verification and `GET /auth/me`: the raw columns mobile
already reads plus `subscription` / `coachSubscription` computed server-side, with the link query ordered
`subscription_end_date DESC NULLS LAST`. `GET /auth/me` answers `Cache-Control: no-store`, and `models/User.js#findById`
selects `status`. `frontend/lib/session.tsx` (new) mounts `SessionProvider` once in `Dashboard` (`DashboardShell`): it
revalidates `/auth/me` on mount, `visibilitychange`, `focus`, `pageshow`, `online` and a 60 s poll (events collapsed to
one per 15 s), writes `setAuth` and re-renders only when the serialized payload changed, and exposes `user` / `refresh`.
`sidebar.tsx`, `settings-view.tsx`, `trainees-view.tsx`, `trainee-overview.tsx`, `trainee-detail.tsx`,
`revenue-view.tsx`, `workouts-view.tsx`, `assign-workout-modal.tsx` and `programs-view.tsx` read the effective state
from the session instead of freezing a mount-time calculation; `assign-workout-modal` and `programs-view` gate capacity
on `effectivePlanTierFromUser`; `workouts-view` derives its expiry lock at render; `use-refetch-on-focus.ts` now also
listens to `pageshow`, so a mobile page restored from the bfcache no longer keeps a stale "Expired" badge.

**Alerts, banners and roster dates.** `frontend/components/dashboard/subscription-alerts.tsx` (new) adds
`SubscriptionAlerts` to the coach home — escalating stages from `frontend/lib/subscription-alert-state.ts` (new):
15 days left → yellow, closable; 7 days → yellow, closable; 1 day → red, not closable; expired → red. A dismissal is
stored in `localStorage` keyed by account id + `endDate` and only silences its own stage (closing the 15-day notice
brings the banner back at 7 days). `ClientsExpiredAlert` (same file, mounted in `TraineesView`) lists clients whose
coach-assigned payment is no longer live with the real end date. The roster card badges/date labels
(`trainees.expired` / `inactive` / `locked` / `expiredOn` / `activeUntil`, both locales) and both
`ManageSubscriptionModal`s (`manage-subscription-modal.tsx` and the copy in `revenue-view.tsx`) now use
`traineePaymentState` / `resolveEffectiveCoachLink`, so the badge, the modal and the API agree on a payment that lapsed
today. `settings-view.tsx` shows a trainee's coach link (`coach_subscription_status` / `coach_subscription_end_date`)
as the effective subscription and reloads only the subscription fields on focus (`loadProfile("subscription")`), so a
renewal is painted without overwriting a form draft. `controllers/user.controller.js` returns the effective
`subscription` / `coachSubscription` plus `subscription_expired` / `subscription_days_left` (and the
`coach_subscription_*` pair) on the profile and on `getCoachTrainees`, and `getUserById`. `trainee-overview.tsx` banners
now carry the real date (`traineeOverview.subscriptionExpiringBanner` / `subscriptionExpiredBanner` gained `{date}`,
plus the new `subscriptionExpiredAlert` fallback), prefer the freshly fetched profile over the cached session and
refetch on focus; `trainee-detail.tsx` recomputes the status with `now`, colours `expired` / `cancelled` / `free` and
reloads the profile as soon as the subscription modal saves an extension.

**Activation notification + one-off celebration.** `controllers/admin.controller.js#updateSubscription` creates a
`subscription_activated` row after `COMMIT` only when `startsNewPeriod && subscription_status === 'active'` (params:
local `YYYY-MM-DD` date + the tier's display name), so re-saving the same active plan notifies nothing.
`controllers/user.controller.js#updateTraineeSubscription` creates `trainee_subscription_activated` after `COMMIT` in
the extension branch only (params: coach name + the stored end date); the cancel branch returns early and never
notifies. Both wrap the insert in `try/catch` and only log on failure, so a notification problem can never undo or fail
an activation. `services/notificationI18n.js` gains `subscriptionActivatedTitle` / `Body` / `BodyNoDate` and
`traineeSubscriptionActivatedTitle` / `Body` / `BodyNoDate` in EN and ES, plus `formatNotificationDate` — which splits
`YYYY-MM-DD` by hand (never `new Date("YYYY-MM-DD")`, which is UTC midnight) and formats it in UTC in the recipient's
language. On the web, `frontend/lib/notifications.ts` adds both cases and a third `language` argument to
`formatNotification(n, t, language)` (`formatDateParam` localizes the `date` param the same way);
`notification-display.tsx` gives them the popup accents (gold `subscription_activated`, green
`trainee_subscription_activated`); the language is threaded through `notification-toast-card.tsx`,
`notification-popups.tsx`, `recent-activity.tsx`, `notifications-view.tsx` and `dashboard/page.tsx`.
`frontend/lib/use-activation-notification.ts` (new) polls `GET /notifications` every 15 s plus on focus/visibility and
returns the newest unread row of the signed-in role's type; `dismiss()` hides it immediately and PATCHes
`/notifications/:id/read`. `frontend/components/dashboard/plan-activation-popup.tsx` (new, mounted once in
`DashboardShell`) renders a Radix `Dialog` with a fixed 12-piece confetti layout (no `Math.random`, so no hydration
hazard), a glow ring, `PartyPopper` for a coach / `BadgeCheck` for a trainee, and the formatted notification copy. It
only celebrates a state that is true right now — a stale unread row from a lapsed period stays in the bell — and calls
`useSession().refresh()` once per notification id when the cached session still carries the old plan. Every close path
(CTA, ✕, Escape, overlay) runs `dismiss()`, so the unread row is the durable "only once" flag across reloads and
devices. `notification-popups.tsx` skips the generic toast for the two types (the bell badge still refreshes and other
types still chime); the bell and notification list still show the row. `frontend/app/globals.css` adds the
`activation-pop` / `activation-ring` / `activation-confetti` keyframes with a `prefers-reduced-motion` override, and
the component also stops rendering the ring/confetti under reduced motion. New locale keys: `planActivation.{cta,close}`
and the five template keys in both `en.ts` and `es.ts`. No migration and no new dependency.

**Validation (2026-12-16).** `node --check` on `controllers/admin.controller.js`, `controllers/auth.controller.js`,
`controllers/user.controller.js`, `models/User.js`, `services/notificationI18n.js` and `utils/subscription.js`; a
throwaway script (removed) asserted the effective-subscription / link cases (active vs past end, `free` + paid = grant,
`free` + starter lapse, missing link = active, `cancelled` dead, camelCase session fields) and the EN/ES
`subscription_activated` / `trainee_subscription_activated` copy with and without a date (`Mar 12, 2026` /
`12 mar 2026`, `Apr 5, 2026` / `5 abr 2026`); `npx tsc --noEmit` clean; `npm run build` ✓ (16/16 pages, `BUILD_ID`
`VzZD6m4GJYjBPwWaNKSKL`) and a PostCSS/Tailwind compile check confirmed the four activation rules are emitted. **Not
yet verified in a browser:** reactivate a coach from `/admin` with a new period (gold modal once; re-saving the same
active plan notifies nothing), coach *Confirm Extension* for a trainee (green modal), `cancel` notifies nothing, the
once-only rule on every close path, bell still listing the row, no duplicate generic toast, a lapsed-plan unread row
not popping up, reduced motion, and EN/ES title/body/date switching.



**Deployed to production (2026-12-17).** `git push origin main` moved `38ef1b9..671c565` (commit `671c565`,
37 files, +2037/−406); Railway and Vercel redeployed on their own and no migration was needed (nothing in the schema
or dependencies changed). Live right after the redeploy:

- `GET /api/v1/version` → `{"build":"671c5659b3db49e15e13e84066e7bf213a47f9af","api":"v1","startedAt":"2026-12-17T21:13:38.794Z"}`
  (previously `38ef1b96…`, `2026-12-16T03:18:08.532Z`).
- `GET /auth/me` and `GET /notifications` answer `401` unauthenticated with `Cache-Control: no-store`, and
  `GET /exercises?search=zancada&limit=3` still answers `200`.
- Vercel: `https://duplagym.vercel.app/dashboard` and `/login` → `200`, and the served chunks
  `/_next/static/chunks/0w2jiq7._-_p7.js` and `/_next/static/chunks/00~_heevrvm6c.js` carry `planActivation`,
  `subscriptionAlerts`, `planExpiredTitle`, `clientsExpiredTitle`, `traineeSubscriptionActivatedTitle` and
  `¡A entrenar!`, so the new locale keys and components are in the deployed bundle.

**Still owed:** browser QA of the activation popup (reactivate a coach from `/admin` with a new period → gold modal
once; re-saving the same active plan notifies nothing; coach *Confirm Extension* → green modal; `cancel` notifies
nothing; once-only on every close path; bell still lists the row; no duplicate generic toast; a lapsed-plan unread row
does not pop; reduced motion; EN/ES copy and dates) and the subscription banners/roster states after a renewal or a
lapse.



