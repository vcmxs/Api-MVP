// run-migration-018.js
//
// Applies migrations/018_referral_and_discounted_payments.sql:
//
//   Brings the referral / first-month-discount schema under version control:
//     users.referral_code / referred_by / referral_discount_used
//     payments.original_amount / discount_amount (+ backfill for legacy rows)
//     payouts / referral_earnings
//
// The migration is additive and idempotent; it never deletes or renames a row.
//
// Usage:
//   node run-migration-018.js                → DATABASE_URL (.env staging)
//   node run-migration-018.js --dry-run      → runs the DDL and rolls it back
//   node run-migration-018.js --production   → PRODUCTION_DATABASE_URL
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
            WHERE table_schema='public' AND table_name='payments' AND column_name='original_amount') AS has_original,
          (SELECT COUNT(*) FROM information_schema.columns
            WHERE table_schema='public' AND table_name='payments' AND column_name='discount_amount') AS has_discount,
          (SELECT COUNT(*) FROM information_schema.columns
            WHERE table_schema='public' AND table_name='users' AND column_name='referred_by') AS has_referred_by,
          (SELECT COUNT(*) FROM information_schema.tables
            WHERE table_schema='public' AND table_name='referral_earnings') AS has_earnings,
          (SELECT COUNT(*) FROM information_schema.tables
            WHERE table_schema='public' AND table_name='payouts') AS has_payouts
    `);

    const row = meta.rows[0];

    // Only count NULLs when the column already exists (i.e. after the migration).
    row.null_original = Number(row.has_original) > 0
        ? (await client.query('SELECT COUNT(*)::int AS n FROM payments WHERE original_amount IS NULL')).rows[0].n
        : '—';
    row.null_discount = Number(row.has_discount) > 0
        ? (await client.query('SELECT COUNT(*)::int AS n FROM payments WHERE discount_amount IS NULL')).rows[0].n
        : '—';

    return row;
}

function formatInspect(row) {
    const flag = (v) => (Number(v) > 0 ? 'yes' : 'NO');
    return [
        `payments.original_amount=${flag(row.has_original)}`,
        `payments.discount_amount=${flag(row.has_discount)}`,
        `users.referred_by=${flag(row.has_referred_by)}`,
        `referral_earnings=${flag(row.has_earnings)}`,
        `payouts=${flag(row.has_payouts)}`,
        `null_original=${row.null_original}`,
        `null_discount=${row.null_discount}`,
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
    console.log('🔄 Running Migration 018 (referral + discounted payments schema)...');
    console.log(`🎯 Target: ${describeTarget(connectionString)}${useProduction ? '  ⚠️  PRODUCTION' : '  (staging)'}`);
    if (dryRun) console.log('🧪 Dry run: the DDL will be rolled back.');

    const before = await inspect(client);
    console.log(`📊 Before: ${formatInspect(before)}`);

    await client.query('BEGIN');

    try {
        const sqlFile = path.join(__dirname, 'migrations', '018_referral_and_discounted_payments.sql');
        await client.query(fs.readFileSync(sqlFile, 'utf8'));

        const after = await inspect(client);
        console.log(`📊 After:  ${formatInspect(after)}`);

        if (dryRun) {
            await client.query('ROLLBACK');
            console.log('🧪 Dry run: migration 018 rolled back.');
            return;
        }

        await client.query('COMMIT');
        console.log('✅ Migration 018 completed.');
    } catch (err) {
        try { await client.query('ROLLBACK'); } catch { /* ignore */ }
        console.error('❌ Migration failed:', err.message);
        process.exitCode = 1;
    }
}

runMigration();
