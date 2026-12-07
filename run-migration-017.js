// run-migration-017.js
//
// Applies migrations/017_normalize_is_verified.sql:
//
//   users.is_verified must never be NULL. The migration adds the column when a
//   legacy database lacks it, treats pre-existing NULL rows as verified (they
//   predate the email-verification feature), defaults new rows to FALSE and
//   enforces NOT NULL.
//
// The migration is additive and idempotent; it never deletes or renames a row.
//
// Usage:
//   node run-migration-017.js                → DATABASE_URL (.env staging)
//   node run-migration-017.js --dry-run      → runs the DDL and rolls it back
//   node run-migration-017.js --production   → PRODUCTION_DATABASE_URL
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
    const result = await client.query(`
        SELECT
          COUNT(*) FILTER (WHERE is_verified IS NULL) AS null_rows,
          COUNT(*) FILTER (WHERE is_verified)         AS verified_rows,
          COUNT(*) FILTER (WHERE is_verified = FALSE) AS unverified_rows,
          (
            SELECT is_nullable
              FROM information_schema.columns
             WHERE table_schema = 'public'
               AND table_name = 'users'
               AND column_name = 'is_verified'
          ) AS is_nullable,
          (
            SELECT column_default
              FROM information_schema.columns
             WHERE table_schema = 'public'
               AND table_name = 'users'
               AND column_name = 'is_verified'
          ) AS column_default
          FROM users
    `);
    return result.rows[0];
}

function formatInspect(row) {
    if (!row) return 'users table not found';
    return [
        `null=${row.null_rows}`,
        `verified=${row.verified_rows}`,
        `unverified=${row.unverified_rows}`,
        `nullable=${row.is_nullable}`,
        `default=${row.column_default || '—'}`,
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
            console.error('ℹ️  Railway staging sleeps when idle — wake it, or run with --production.');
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
    console.log('🔄 Running Migration 017 (normalise users.is_verified)...');
    console.log(`🎯 Target: ${describeTarget(connectionString)}${useProduction ? '  ⚠️  PRODUCTION' : '  (staging)'}`);
    if (dryRun) console.log('🧪 Dry run: the DDL will be rolled back.');

    const before = await inspect(client);
    console.log(`📊 Before: ${formatInspect(before)}`);

    await client.query('BEGIN');

    try {
        const sqlFile = path.join(__dirname, 'migrations', '017_normalize_is_verified.sql');
        await client.query(fs.readFileSync(sqlFile, 'utf8'));

        const after = await inspect(client);
        console.log(`📊 After:  ${formatInspect(after)}`);

        if (dryRun) {
            await client.query('ROLLBACK');
            console.log('🧪 Dry run: migration 017 rolled back.');
            return;
        }

        await client.query('COMMIT');
        console.log('✅ Migration 017 completed.');
    } catch (err) {
        try { await client.query('ROLLBACK'); } catch { /* ignore */ }
        console.error('❌ Migration failed:', err.message);
        process.exitCode = 1;
    }
}

runMigration();
