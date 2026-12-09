// run-migration-020.js
//
// Applies migrations/020_trim_exercise_names.sql:
//
//   btrim()s the exercise names the catalog import left with a trailing space —
//   exercise_library (5 rows), exercises (1 row) and the same cleanup on
//   template_exercises / exercise_translations.
//
//   A name is the key that ties a plan row to its own history ("previous
//   session" chips, getProgression), so 'CURL MARTILLO UNILATERAL ' silently
//   hides every past set of 'CURL MARTILLO UNILATERAL'. Nothing is renamed or
//   deleted: exercise_logs joins by exercise_id, never by name.
//
// The migration is idempotent and skips a catalog row whose trimmed name is
// already taken by another row (a real duplicate pair is a catalogue decision).
//
// Usage:
//   node run-migration-020.js                → DATABASE_URL (.env staging)
//   node run-migration-020.js --dry-run      → runs the UPDATEs and rolls back
//   node run-migration-020.js --production   → PRODUCTION_DATABASE_URL
//                                              (requires CONFIRM_PROD_MIGRATION=YES)

require('dotenv').config({ quiet: true });

const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');

const useProduction = process.argv.includes('--production');
const dryRun = process.argv.includes('--dry-run');

/** Every table that stores an exercise name, in the order the SQL touches it. */
const NAME_TABLES = ['exercise_library', 'exercises', 'template_exercises', 'exercise_translations'];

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

/** Tables from NAME_TABLES that actually exist in this database. */
async function existingTables(client) {
    const present = [];
    for (const table of NAME_TABLES) {
        const result = await client.query('SELECT to_regclass($1) IS NOT NULL AS present', [`public.${table}`]);
        if (result.rows[0].present) present.push(table);
    }
    return present;
}

async function dirtyRows(client, tables) {
    if (tables.length === 0) return [];
    const union = tables
        .map((table) => `SELECT '${table}' AS table_name, id, name FROM ${table} WHERE name IS NOT NULL AND name <> btrim(name)`)
        .join('\n        UNION ALL\n        ');
    const result = await client.query(`${union}\n        ORDER BY 1, 2`);
    return result.rows;
}

async function inspect(client) {
    const tables = await existingTables(client);
    const rows = await dirtyRows(client, tables);

    const counts = {};
    for (const table of tables) {
        counts[table] = rows.filter((row) => row.table_name === table).length;
    }

    return { tables, rows, counts };
}

function formatInspect(state) {
    if (state.tables.length === 0) return 'no exercise-name table found';
    return state.tables.map((table) => `${table}=${state.counts[table]}`).join(' · ');
}

function formatRows(rows) {
    return rows.map((row) => `   ${row.table_name}#${row.id} "${row.name}"`);
}

async function runMigration() {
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

        await migrate(client, connectionString);
    } finally {
        if (client) client.release();
        await pool.end();
    }
}

async function migrate(client, connectionString) {
    console.log('🔄 Running Migration 020 (trim exercise names)...');
    console.log(`🎯 Target: ${describeTarget(connectionString)}${useProduction ? '  ⚠️  PRODUCTION' : '  (staging)'}`);
    if (dryRun) console.log('🧪 Dry run: the UPDATEs will be rolled back.');

    const before = await inspect(client);
    console.log(`📊 Before: ${formatInspect(before)}  (names with stray whitespace)`);
    for (const line of formatRows(before.rows)) console.log(line);

    if (before.rows.length === 0) {
        console.log('✅ Nothing to trim — migration 020 already applied.');
        return;
    }

    await client.query('BEGIN');

    try {
        const sqlFile = path.join(__dirname, 'migrations', '020_trim_exercise_names.sql');
        await client.query(fs.readFileSync(sqlFile, 'utf8'));

        const after = await inspect(client);
        console.log(`📊 After:  ${formatInspect(after)}`);
        for (const line of formatRows(after.rows)) console.log(line);

        // A catalog row is skipped on purpose when its trimmed name is already
        // taken by another row; say so instead of letting it look like a failure.
        const stillDirty = new Set(after.rows.map((row) => `${row.table_name}#${row.id}`));
        const skipped = before.rows.filter((row) => stillDirty.has(`${row.table_name}#${row.id}`));
        if (skipped.length > 0) {
            console.log(`ℹ️  ${skipped.length} row(s) kept their name: the trimmed version is already used by another row.`);
        }

        if (dryRun) {
            await client.query('ROLLBACK');
            console.log('🧪 Dry run: migration 020 rolled back.');
            return;
        }

        await client.query('COMMIT');
        console.log('✅ Migration 020 completed.');
    } catch (err) {
        try { await client.query('ROLLBACK'); } catch { /* ignore */ }
        console.error('❌ Migration failed:', err.message);
        process.exitCode = 1;
    }
}

runMigration();
