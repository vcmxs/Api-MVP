// run-migration-019.js
//
// Applies migrations/019_unilateral_exercises.sql:
//
//   Per-limb prescription and logging for unilateral exercises:
//     exercise_library.is_unilateral
//     exercises.is_unilateral / reps_left / reps_right
//     template_exercises.is_unilateral / reps_left / reps_right
//     exercise_logs.reps_left / reps_right
//
// The migration is additive and idempotent; it never deletes or renames a row.
// `exercises.reps` and `exercise_logs.reps_completed` stay NOT NULL and keep
// being written (the lower of the two sides), so older clients keep working.
//
// Usage:
//   node run-migration-019.js                → DATABASE_URL (.env staging)
//   node run-migration-019.js --dry-run      → runs the DDL and rolls it back
//   node run-migration-019.js --production   → PRODUCTION_DATABASE_URL
//                                              (requires CONFIRM_PROD_MIGRATION=YES)

require('dotenv').config({ quiet: true });

const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');

const useProduction = process.argv.includes('--production');
const dryRun = process.argv.includes('--dry-run');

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

async function inspect(client) {
    const meta = await client.query(`
        SELECT
          (SELECT COUNT(*) FROM information_schema.columns
            WHERE table_schema='public' AND table_name='exercise_library' AND column_name='is_unilateral') AS has_library_flag,
          (SELECT COUNT(*) FROM information_schema.columns
            WHERE table_schema='public' AND table_name='exercises' AND column_name='is_unilateral') AS has_exercise_flag,
          (SELECT COUNT(*) FROM information_schema.columns
            WHERE table_schema='public' AND table_name='exercises' AND column_name='reps_left') AS has_exercise_sides,
          (SELECT COUNT(*) FROM information_schema.columns
            WHERE table_schema='public' AND table_name='template_exercises' AND column_name='reps_left') AS has_template_sides,
          (SELECT COUNT(*) FROM information_schema.columns
            WHERE table_schema='public' AND table_name='exercise_logs' AND column_name='reps_left') AS has_log_sides
    `);

    const row = meta.rows[0];

    // Only count rows once the columns exist (i.e. after the migration).
    row.unilateral_catalog = Number(row.has_library_flag) > 0
        ? (await client.query('SELECT COUNT(*)::int AS n FROM exercise_library WHERE is_unilateral')).rows[0].n
        : '—';
    row.unilateral_exercises = Number(row.has_exercise_flag) > 0
        ? (await client.query('SELECT COUNT(*)::int AS n FROM exercises WHERE is_unilateral')).rows[0].n
        : '—';
    row.pairless_exercises = Number(row.has_exercise_sides) > 0
        ? (await client.query(
            'SELECT COUNT(*)::int AS n FROM exercises WHERE is_unilateral AND (reps_left IS NULL OR reps_right IS NULL)'
        )).rows[0].n
        : '—';

    return row;
}

function formatInspect(row) {
    const flag = (v) => (Number(v) > 0 ? 'yes' : 'NO');
    return [
        `exercise_library.is_unilateral=${flag(row.has_library_flag)}`,
        `exercises.is_unilateral=${flag(row.has_exercise_flag)}`,
        `exercises.reps_left=${flag(row.has_exercise_sides)}`,
        `template_exercises.reps_left=${flag(row.has_template_sides)}`,
        `exercise_logs.reps_left=${flag(row.has_log_sides)}`,
        `unilateral_catalog=${row.unilateral_catalog}`,
        `unilateral_exercises=${row.unilateral_exercises}`,
        `pairless_exercises=${row.pairless_exercises}`,
    ].join(' · ');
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
    console.log('🔄 Running Migration 019 (unilateral exercises)...');
    console.log(`🎯 Target: ${describeTarget(connectionString)}${useProduction ? '  ⚠️  PRODUCTION' : '  (staging)'}`);
    if (dryRun) console.log('🧪 Dry run: the DDL will be rolled back.');

    const before = await inspect(client);
    console.log(`📊 Before: ${formatInspect(before)}`);

    await client.query('BEGIN');

    try {
        const sqlFile = path.join(__dirname, 'migrations', '019_unilateral_exercises.sql');
        await client.query(fs.readFileSync(sqlFile, 'utf8'));

        const after = await inspect(client);
        console.log(`📊 After:  ${formatInspect(after)}`);

        if (dryRun) {
            await client.query('ROLLBACK');
            console.log('🧪 Dry run: migration 019 rolled back.');
            return;
        }

        await client.query('COMMIT');
        console.log('✅ Migration 019 completed.');
    } catch (err) {
        try { await client.query('ROLLBACK'); } catch { /* ignore */ }
        console.error('❌ Migration failed:', err.message);
        process.exitCode = 1;
    }
}

runMigration();
