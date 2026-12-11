// run-migration-023.js
//
// Applies migrations/023_backfill_exercise_media.sql:
//
//   Forty legacy catalog rows (`source = 'catalog'`, no dataset_id) had no media
//   at all. The animated GIFs / still photos now live in the separate
//   `Dupla-exercises-media` repository (commit fba44c3, folder `gif/`) and the
//   API builds `gif_url` from the bare file name stored on the row, so this
//   migration only has to write `<id>.gif` / `<id>.jpg` into `gif_file`.
//
//   The id → file list lives in scripts/exercise-media/backfill-023.json (one
//   source of truth, mirrored by the VALUES list in the SQL file). The runner
//   refuses to touch anything when an id does not exist in the catalog, when a
//   row already points at a *different* file, or when the file is missing from
//   disk in the media repository.
//
//   Before committing it writes backups/exercise_media_023_<timestamp>.json with
//   the pre-migration state of the forty rows (every `gif_file` was NULL), which
//   is the exact rollback.
//
// Usage:
//   node run-migration-023.js                 → DATABASE_URL (.env staging)
//   node run-migration-023.js --dry-run       → runs the UPDATE and rolls back
//   node run-migration-023.js --production    → PRODUCTION_DATABASE_URL
//                                               (requires CONFIRM_PROD_MIGRATION=YES)
//   node run-migration-023.js --media-dir=D:/repo   → override the media checkout
//   node run-migration-023.js --manifest=path.json  → override the manifest

require('dotenv').config({ quiet: true });

const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');

const useProduction = process.argv.includes('--production');
const dryRun = process.argv.includes('--dry-run');

const BACKUP_DIR = path.join(__dirname, 'backups');
const SQL_FILE = path.join(__dirname, 'migrations', '023_backfill_exercise_media.sql');
const DEFAULT_MANIFEST = path.join(__dirname, 'scripts', 'exercise-media', 'backfill-023.json');
const DEFAULT_MEDIA_DIR = process.env.EXERCISE_MEDIA_DIR ||
    'C:/Users/admin/Documents/GitHub/Dupla-exercises-media';

function argValue(name, fallback) {
    const prefix = `--${name}=`;
    const found = process.argv.slice(2).find((arg) => arg.startsWith(prefix));
    return found ? found.slice(prefix.length) : fallback;
}

const manifestFile = path.resolve(argValue('manifest', DEFAULT_MANIFEST));
const mediaDir = path.resolve(argValue('media-dir', DEFAULT_MEDIA_DIR));

function describeTarget(connectionString) {
    if (!connectionString) return 'not set';
    try {
        const parsed = new URL(connectionString);
        return `${parsed.hostname}:${parsed.port || '5432'}${parsed.pathname}`;
    } catch {
        return 'unparseable connection string';
    }
}

function resolveConnectionString() {
    if (!useProduction) {
        return process.env.DATABASE_URL || '';
    }

    if (String(process.env.CONFIRM_PROD_MIGRATION || '').toUpperCase() !== 'YES') {
        console.error('❌ --production requires CONFIRM_PROD_MIGRATION=YES in the environment.');
        process.exit(1);
    }

    return process.env.PRODUCTION_DATABASE_URL || '';
}

/** Reads and validates the manifest: unique ids, unique files, <id>.<ext> names. */
function loadManifest() {
    if (!fs.existsSync(manifestFile)) {
        throw new Error(`manifest not found: ${manifestFile}`);
    }

    const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
    const entries = Array.isArray(manifest.entries) ? manifest.entries : [];
    if (entries.length === 0) {
        throw new Error(`no entries in ${manifestFile}`);
    }

    const ids = new Set();
    const files = new Set();
    for (const entry of entries) {
        if (!Number.isInteger(entry.id) || entry.id <= 0) {
            throw new Error(`invalid catalog id in the manifest: ${JSON.stringify(entry)}`);
        }
        if (!/^\d+\.(gif|jpg)$/.test(String(entry.file || ''))) {
            throw new Error(`invalid file name in the manifest: ${JSON.stringify(entry)}`);
        }
        if (Number.parseInt(entry.file, 10) !== entry.id) {
            throw new Error(`file ${entry.file} does not match id ${entry.id} — the convention is <id>.<ext>`);
        }
        if (ids.has(entry.id)) throw new Error(`duplicated id ${entry.id} in the manifest`);
        if (files.has(entry.file)) throw new Error(`duplicated file ${entry.file} in the manifest`);
        ids.add(entry.id);
        files.add(entry.file);
    }

    return { manifest, entries };
}

/** Every file must be published (or at least present) before the row points at it. */
function missingMediaFiles(entries) {
    const folder = path.join(mediaDir, 'gif');
    return entries
        .filter((entry) => !fs.existsSync(path.join(folder, entry.file)))
        .map((entry) => entry.file);
}

/** Rows involved plus the catalog-wide counters the checks are based on. */
async function inspect(client, ids) {
    const rows = await client.query(
        `SELECT id, name, source, dataset_id, muscle_category, gif_file, thumb_file, is_active
           FROM exercise_library
          WHERE id = ANY($1::int[])
          ORDER BY id`,
        [ids]
    );

    const totals = await client.query(
        `SELECT (SELECT COUNT(*) FROM exercise_library)::int                              AS catalog_rows,
                (SELECT COUNT(*) FROM exercise_library WHERE gif_file IS NOT NULL)::int   AS with_gif,
                (SELECT COUNT(*) FROM exercise_library WHERE gif_file IS NULL)::int       AS without_gif`
    );

    return { rows: rows.rows, totals: totals.rows[0] };
}

/**
 * Splits the manifest three ways: rows that need the file, rows that already
 * carry it, and rows the migration must not touch (missing from the catalog, or
 * already pointing at a different file — that is a human decision).
 */
function plan(before, entries) {
    const byId = new Map(before.rows.map((row) => [row.id, row]));

    const missing = [];
    const conflicts = [];
    const pending = [];
    const alreadyFilled = [];

    for (const entry of entries) {
        const row = byId.get(entry.id);
        if (!row) {
            missing.push(entry.id);
            continue;
        }
        if (!row.gif_file) {
            pending.push(entry);
        } else if (row.gif_file === entry.file) {
            alreadyFilled.push(entry);
        } else {
            conflicts.push({ id: entry.id, name: row.name, current: row.gif_file, wanted: entry.file });
        }
    }

    return { byId, missing, conflicts, pending, alreadyFilled };
}

function formatRows(rows, entries) {
    const wanted = new Map(entries.map((entry) => [entry.id, entry.file]));
    return rows
        .map((row) => `   #${row.id} "${row.name}" gif=${row.gif_file || '—'} ` +
            `(wanted ${wanted.get(row.id) || '—'}) source=${row.source || '—'} ` +
            `dataset=${row.dataset_id || '—'}`)
        .join('\n');
}

/**
 * The exact rollback: the forty rows as they are right now (every `gif_file`
 * NULL) plus the assignment the migration is about to make.
 */
function writeBackup(connectionString, rows, entries, totalsBefore, manifest) {
    const payload = {
        migration: '023_backfill_exercise_media',
        capturedAt: new Date().toISOString(),
        target: `${describeTarget(connectionString)}${useProduction ? ' (production)' : ' (staging)'}`,
        manifest: manifestFile,
        mediaDir,
        mediaRepo: manifest.mediaRepo || null,
        mediaCommit: manifest.mediaCommit || null,
        totalsBefore,
        assigned: entries.map((entry) => ({ id: entry.id, file: entry.file })),
        rows,
        rollback:
            `UPDATE exercise_library SET gif_file = NULL WHERE id IN (${entries.map((entry) => entry.id).join(', ')});`,
    };

    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const file = path.join(BACKUP_DIR, `exercise_media_023_${stamp}.json`);
    fs.writeFileSync(file, JSON.stringify(payload, null, 2), 'utf8');
    return file;
}

async function migrate(client, connectionString, manifest, entries) {
    console.log('🔄 Running Migration 023 (backfill media for the legacy catalog)...');
    console.log(`🎯 Target: ${describeTarget(connectionString)}${useProduction ? '  ⚠️  PRODUCTION' : '  (staging)'}`);
    if (dryRun) console.log('🧪 Dry run: the UPDATE will be rolled back.');

    const ids = entries.map((entry) => entry.id);
    const before = await inspect(client, ids);
    const { byId, missing, conflicts, pending, alreadyFilled } = plan(before, entries);

    console.log('📊 Before:');
    console.log(`   catalog rows=${before.totals.catalog_rows} · with gif=${before.totals.with_gif} · ` +
        `without gif=${before.totals.without_gif}`);
    console.log(`   ${entries.length} manifest row(s) → ${pending.length} to fill · ` +
        `${alreadyFilled.length} already pointing at their own file`);

    if (missing.length > 0) {
        console.error(`❌ ${missing.length} manifest id(s) do not exist in this catalog: ${missing.join(', ')}`);
        console.error('   The media files are named after the catalog id, so the ids have to match. Refusing to continue.');
        process.exitCode = 1;
        return;
    }

    if (conflicts.length > 0) {
        console.error(`❌ ${conflicts.length} row(s) already point at a different file — resolve them by hand:`);
        for (const conflict of conflicts) {
            console.error(`   #${conflict.id} "${conflict.name}" has ${conflict.current}, ` +
                `the manifest wants ${conflict.wanted}`);
        }
        process.exitCode = 1;
        return;
    }

    if (pending.length === 0) {
        console.log('✅ Nothing to update — every listed row already carries its media. Migration 023 is applied.');
        return;
    }

    await client.query('BEGIN');

    try {
        const backupFile = dryRun ? null : writeBackup(
            connectionString,
            pending.map((entry) => byId.get(entry.id)),
            pending,
            before.totals,
            manifest
        );

        await client.query(fs.readFileSync(SQL_FILE, 'utf8'));

        const after = await inspect(client, ids);
        assertBackfilled(before, after, entries, pending);

        const touched = new Set(pending.map((entry) => entry.id));
        console.log('📊 After:');
        console.log(formatRows(after.rows.filter((row) => touched.has(row.id)), entries));
        console.log(`   catalog rows=${after.totals.catalog_rows} · with gif=${after.totals.with_gif} · ` +
            `without gif=${after.totals.without_gif}`);

        if (dryRun) {
            await client.query('ROLLBACK');
            console.log('🧪 Dry run: migration 023 rolled back.');
            return;
        }

        await client.query('COMMIT');
        console.log('✅ Migration 023 completed.');
        if (backupFile) console.log(`🗄️  Backup (rollback source): ${backupFile}`);
    } catch (err) {
        try { await client.query('ROLLBACK'); } catch { /* ignore */ }
        console.error('❌ Migration failed:', err.message);
        process.exitCode = 1;
    }
}

/**
 * Fill-only migration, so the proof is arithmetic: every listed row ends up on
 * its own file, nothing else moved, and the catalog-wide counters moved by
 * exactly the number of rows that were filled.
 */
function assertBackfilled(before, after, entries, pending) {
    if (after.totals.catalog_rows !== before.totals.catalog_rows) {
        throw new Error(`exercise_library went from ${before.totals.catalog_rows} to ` +
            `${after.totals.catalog_rows} rows — aborting`);
    }

    const beforeById = new Map(before.rows.map((row) => [row.id, row]));
    const afterById = new Map(after.rows.map((row) => [row.id, row]));

    for (const entry of entries) {
        const row = afterById.get(entry.id);
        if (!row) throw new Error(`row #${entry.id} disappeared — aborting`);
        if (row.gif_file !== entry.file) {
            throw new Error(`row #${entry.id} "${row.name}" points at ` +
                `${row.gif_file || 'nothing'}, expected ${entry.file} — aborting`);
        }
        if ((row.thumb_file || null) !== (beforeById.get(entry.id).thumb_file || null)) {
            throw new Error(`row #${entry.id} thumb_file changed — aborting`);
        }
    }

    const expectedWithGif = before.totals.with_gif + pending.length;
    if (after.totals.with_gif !== expectedWithGif) {
        throw new Error(`rows with a gif_file went from ${before.totals.with_gif} to ` +
            `${after.totals.with_gif}, expected ${expectedWithGif} — aborting`);
    }

    const expectedWithoutGif = before.totals.without_gif - pending.length;
    if (after.totals.without_gif !== expectedWithoutGif) {
        throw new Error(`rows without a gif_file went from ${before.totals.without_gif} to ` +
            `${after.totals.without_gif}, expected ${expectedWithoutGif} — aborting`);
    }

    console.log(`✅ Verified: ${pending.length} row(s) filled · ${after.totals.without_gif} catalog row(s) ` +
        `still without media (was ${before.totals.without_gif}).`);
}

async function runMigration() {
    let manifest;
    let entries;
    try {
        ({ manifest, entries } = loadManifest());
    } catch (err) {
        console.error(`❌ ${err.message}`);
        process.exit(1);
    }

    console.log(`📋 Manifest: ${manifestFile} — ${entries.length} rows, media commit ${manifest.mediaCommit || '—'}`);

    const missingFiles = missingMediaFiles(entries);
    if (missingFiles.length > 0) {
        console.error(`❌ ${missingFiles.length} file(s) are missing from ${path.join(mediaDir, 'gif')}: ` +
            `${missingFiles.join(', ')}`);
        console.error('   Publish them to the media repository (or pass --media-dir=…) before pointing the catalog at them.');
        process.exit(1);
    }
    console.log(`📦 Media: all ${entries.length} file(s) present in ${path.join(mediaDir, 'gif')}`);

    const connectionString = resolveConnectionString();
    if (!connectionString) {
        console.error('❌ No database connection string available for this target.');
        process.exit(1);
    }

    const pool = new Pool({
        connectionString,
        ssl: { rejectUnauthorized: false },
        max: 1,
        connectionTimeoutMillis: 15000,
    });

    let client;
    try {
        try {
            client = await pool.connect();
        } catch (err) {
            console.error(`❌ Could not connect to ${describeTarget(connectionString)}: ${err.message}`);
            console.error('ℹ️  Railway sleeps when idle — wake it, or run with --production.');
            process.exitCode = 1;
            return;
        }

        await migrate(client, connectionString, manifest, entries);
    } finally {
        if (client) client.release();
        await pool.end();
    }
}

runMigration();
