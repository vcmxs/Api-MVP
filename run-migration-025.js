// run-migration-025.js
//
// Applies migrations/025_mood_checkins.sql:
//
//   Adds `users.mood_checkin_enabled` — the coach-controlled, per-trainee switch
//   for the mood/wellbeing survey (default OFF) — and the `mood_checkins` table
//   that stores the pre/post answers (score 1…5 + optional note) around a
//   workout, at most one pre and one post row per workout plan.
//
// Usage:
//   node run-migration-025.js                → DATABASE_URL (.env staging)
//   node run-migration-025.js --dry-run      → runs the DDL and rolls back
//   node run-migration-025.js --production   → PRODUCTION_DATABASE_URL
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

/** Column + table shape and row counts, before or after the DDL. */
async function inspect(client) {
    const column = await client.query(
        `SELECT data_type, column_default, is_nullable
           FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'users'
            AND column_name = 'mood_checkin_enabled'`
    );

    const table = await client.query(
        `SELECT 1 FROM information_schema.tables
          WHERE table_schema = 'public' AND table_name = 'mood_checkins'`
    );

    if (table.rows.length === 0) {
        return {
            column: column.rows[0] ?? null,
            present: false,
            unique: false,
            phaseCheck: false,
            scoreCheck: false,
            index: false,
            counts: null,
        };
    }

    const unique = await client.query(
        `SELECT 1 FROM pg_constraint
          WHERE conname = 'mood_checkins_workout_plan_id_phase_key'`
    );
    const checks = await client.query(
        `SELECT conname FROM pg_constraint
          WHERE conrelid = 'mood_checkins'::regclass AND contype = 'c'`
    );
    const checkNames = new Set(checks.rows.map((row) => row.conname));
    const index = await client.query(
        `SELECT 1 FROM pg_indexes
          WHERE schemaname = 'public' AND indexname = 'idx_mood_checkins_trainee_date'`
    );
    const counts = await client.query(
        `SELECT COUNT(*)::int AS rows,
                COUNT(*) FILTER (WHERE score < 1 OR score > 5)::int AS invalid_score,
                COUNT(*) FILTER (WHERE phase NOT IN ('pre', 'post'))::int AS invalid_phase
           FROM mood_checkins`
    );

    return {
        column: column.rows[0] ?? null,
        present: true,
        unique: unique.rows.length > 0,
        phaseCheck: checkNames.has('mood_checkins_phase_check'),
        scoreCheck: checkNames.has('mood_checkins_score_check'),
        index: index.rows.length > 0,
        counts: counts.rows[0],
    };
}

function formatInspect(state) {
    const parts = [];
    parts.push(state.column
        ? `users.mood_checkin_enabled ${state.column.data_type} default ${state.column.column_default} nullable=${state.column.is_nullable}`
        : 'users.mood_checkin_enabled missing');
    parts.push(state.present ? 'mood_checkins present' : 'mood_checkins missing');
    if (state.present) {
        parts.push(`unique=${state.unique ? 'yes' : 'no'} phase_check=${state.phaseCheck ? 'yes' : 'no'} ` +
            `score_check=${state.scoreCheck ? 'yes' : 'no'} index=${state.index ? 'yes' : 'no'}`);
        const { rows, invalid_score: invalidScore, invalid_phase: invalidPhase } = state.counts;
        parts.push(`rows=${rows} invalid_score=${invalidScore} invalid_phase=${invalidPhase}`);
    }
    return parts.join(' · ');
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
    console.log('🔄 Running Migration 025 (mood check-ins)...');
    console.log(`🎯 Target: ${describeTarget(connectionString)}${useProduction ? '  ⚠️  PRODUCTION' : '  (staging)'}`);
    if (dryRun) console.log('🧪 Dry run: the DDL will be rolled back.');

    const before = await inspect(client);
    console.log(`📊 Before: ${formatInspect(before)}`);

    await client.query('BEGIN');

    try {
        const sqlFile = path.join(__dirname, 'migrations', '025_mood_checkins.sql');
        await client.query(fs.readFileSync(sqlFile, 'utf8'));

        const after = await inspect(client);
        console.log(`📊 After:  ${formatInspect(after)}`);

        if (!after.column) {
            throw new Error('users.mood_checkin_enabled is missing after the migration');
        }
        if (!after.column.column_default || String(after.column.column_default).toLowerCase() !== 'false') {
            throw new Error(`users.mood_checkin_enabled must default to FALSE (reads "${after.column.column_default}")`);
        }
        if (!after.present || !after.unique || !after.phaseCheck || !after.scoreCheck) {
            throw new Error('mood_checkins table, UNIQUE(workout_plan_id, phase) or its CHECK constraints are missing');
        }
        if (!after.index) {
            throw new Error('idx_mood_checkins_trainee_date is missing after the migration');
        }
        if (after.counts.invalid_score > 0 || after.counts.invalid_phase > 0) {
            throw new Error(`${after.counts.invalid_score} invalid score(s) and ${after.counts.invalid_phase} invalid phase(s) found`);
        }

        if (dryRun) {
            await client.query('ROLLBACK');
            console.log('🧪 Dry run: migration 025 rolled back.');
            return;
        }

        await client.query('COMMIT');
        console.log('✅ Migration 025 completed.');
    } catch (err) {
        try { await client.query('ROLLBACK'); } catch { /* ignore */ }
        console.error('❌ Migration failed:', err.message);
        process.exitCode = 1;
    }
}

runMigration();
