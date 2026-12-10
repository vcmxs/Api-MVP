// run-migration-021.js
//
// Applies migrations/021_training_days.sql:
//
//   Adds `users.training_days` — the ISO weekdays (1 = Monday … 7 = Sunday) a
//   trainee is supposed to train on. The "Rachas" panel reads it to tell a rest
//   day from a missed day: a missing session on a rest day must not break the
//   streak, a missing session on a training day must.
//
//   Defaults to the Mon–Sat week the plan builder defaults to. The CHECK keeps
//   at least one day selected and rejects anything outside 1…7.
//
// Usage:
//   node run-migration-021.js                → DATABASE_URL (.env staging)
//   node run-migration-021.js --dry-run      → runs the DDL and rolls back
//   node run-migration-021.js --production   → PRODUCTION_DATABASE_URL
//                                              (requires CONFIRM_PROD_MIGRATION=YES)

require('dotenv').config({ quiet: true });

const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');

const useProduction = process.argv.includes('--production');
const dryRun = process.argv.includes('--dry-run');

const DEFAULT_WEEK = '{1,2,3,4,5,6}';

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

/** Column shape + how many rows still need the default, before or after the DDL. */
async function inspect(client) {
    const column = await client.query(
        `SELECT data_type, column_default, is_nullable
           FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'users'
            AND column_name = 'training_days'`
    );

    if (column.rows.length === 0) {
        return { present: false, constraint: false, counts: null };
    }

    const constraint = await client.query(
        `SELECT 1 FROM pg_constraint WHERE conname = 'users_training_days_check'`
    );

    const counts = await client.query(
        `SELECT COUNT(*)::int AS users,
                COUNT(*) FILTER (WHERE training_days IS NULL OR cardinality(training_days) = 0)::int AS unset,
                COUNT(*) FILTER (WHERE NOT (training_days <@ '{1,2,3,4,5,6,7}'::smallint[]))::int AS invalid
           FROM users`
    );

    return {
        present: true,
        type: column.rows[0].data_type,
        default: column.rows[0].column_default,
        nullable: column.rows[0].is_nullable,
        constraint: constraint.rows.length > 0,
        counts: counts.rows[0],
    };
}

function formatInspect(state) {
    if (!state.present) return 'users.training_days missing';
    const { users, unset, invalid } = state.counts;
    return `users.training_days ${state.type} default ${state.default} ` +
        `nullable=${state.nullable} check=${state.constraint ? 'yes' : 'no'} ` +
        `· users=${users} unset=${unset} invalid=${invalid}`;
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
    console.log('🔄 Running Migration 021 (training days)...');
    console.log(`🎯 Target: ${describeTarget(connectionString)}${useProduction ? '  ⚠️  PRODUCTION' : '  (staging)'}`);
    if (dryRun) console.log('🧪 Dry run: the DDL will be rolled back.');

    const before = await inspect(client);
    console.log(`📊 Before: ${formatInspect(before)}`);

    await client.query('BEGIN');

    try {
        const sqlFile = path.join(__dirname, 'migrations', '021_training_days.sql');
        await client.query(fs.readFileSync(sqlFile, 'utf8'));

        const after = await inspect(client);
        console.log(`📊 After:  ${formatInspect(after)}`);

        if (!after.present || !after.constraint) {
            throw new Error('users.training_days or its CHECK constraint is missing after the migration');
        }
        if (after.counts.unset > 0 || after.counts.invalid > 0) {
            throw new Error(`${after.counts.unset} unset and ${after.counts.invalid} invalid training_days row(s) remain`);
        }
        if (after.counts.users > 0 && !String(after.default).includes(DEFAULT_WEEK)) {
            console.log(`ℹ️  Default reads "${after.default}" (expected ${DEFAULT_WEEK}).`);
        }

        if (dryRun) {
            await client.query('ROLLBACK');
            console.log('🧪 Dry run: migration 021 rolled back.');
            return;
        }

        await client.query('COMMIT');
        console.log('✅ Migration 021 completed.');
    } catch (err) {
        try { await client.query('ROLLBACK'); } catch { /* ignore */ }
        console.error('❌ Migration failed:', err.message);
        process.exitCode = 1;
    }
}

runMigration();
