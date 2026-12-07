// verify_018.js
//
// Post-migration verification for migration 018 (referral + discounted payments).
// It never writes durable data:
//   1. Schema checks  — every column/table the new payment & referral flows need.
//   2. Data audit     — flags legacy/inconsistent rows the reporting queries use.
//   3. Simulation     — reproduces the exact INSERT/UPDATE statements issued by
//                       admin.controller.updateSubscription for a referred coach
//                       (Gold → 24 charged / 30 list / 6 discount, 2.40 commission),
//                       then ROLLS BACK so nothing is persisted.
//
// Usage:
//   node verify_018.js                → DATABASE_URL (staging)
//   node verify_018.js --production   → PRODUCTION_DATABASE_URL
//                                       (requires CONFIRM_PROD_MIGRATION=YES)

require('dotenv').config({ quiet: true });

const { Pool } = require('pg');
const { getTierInfo } = require('./config/subscriptionTiers');

const useProduction = process.argv.includes('--production');
const FIRST_MONTH_DISCOUNT_RATE = 0.20;
const REFERRAL_COMMISSION_RATE = 0.10;
const round2 = (v) => Math.round((Number(v) + Number.EPSILON) * 100) / 100;

function describeTarget(cs) {
    if (!cs) return 'not set';
    try { const u = new URL(cs); return `${u.hostname}:${u.port || 5432}${u.pathname}`; }
    catch { return 'unparseable connection string'; }
}

function resolveConnectionString() {
    if (!useProduction) return process.env.DATABASE_URL || '';
    if (String(process.env.CONFIRM_PROD_MIGRATION || '').toUpperCase() !== 'YES') {
        console.error('❌ --production requires CONFIRM_PROD_MIGRATION=YES in the environment.');
        process.exit(1);
    }
    return process.env.PRODUCTION_DATABASE_URL || '';
}

let failures = 0;
function check(name, ok, detail) {
    console.log(`  ${ok ? '✅' : '❌'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) failures++;
}

async function columnExists(client, table, column) {
    const r = await client.query(
        `SELECT 1 FROM information_schema.columns
          WHERE table_schema='public' AND table_name=$1 AND column_name=$2`, [table, column]);
    return r.rows.length > 0;
}

async function tableExists(client, table) {
    const r = await client.query(
        `SELECT 1 FROM information_schema.tables
          WHERE table_schema='public' AND table_name=$1`, [table]);
    return r.rows.length > 0;
}

async function verifySchema(client) {
    console.log('\n── 1. Schema ──');
    check('payments.original_amount exists', await columnExists(client, 'payments', 'original_amount'));
    check('payments.discount_amount exists', await columnExists(client, 'payments', 'discount_amount'));
    check('payouts table exists', await tableExists(client, 'payouts'));
    check('referral_earnings table exists', await tableExists(client, 'referral_earnings'));
    check('users.referred_by exists', await columnExists(client, 'users', 'referred_by'));
    check('users.referral_discount_used exists', await columnExists(client, 'users', 'referral_discount_used'));
    check('users.is_comped exists', await columnExists(client, 'users', 'is_comped'));
}

async function auditData(client) {
    console.log('\n── 2. Data audit ──');

    const legacy = await client.query(`
        SELECT COUNT(*)::int AS n FROM payments
         WHERE original_amount IS NULL OR discount_amount IS NULL`);
    check('no payment rows with NULL discount breakdown', legacy.rows[0].n === 0, `${legacy.rows[0].n} row(s)`);

    // Same coach + same instant + same amount = likely a duplicated double-click charge.
    const dupes = await client.query(`
        SELECT coach_id, created_at, amount, COUNT(*)::int AS n
          FROM payments
         GROUP BY coach_id, created_at, amount
        HAVING COUNT(*) > 1`);
    check('no duplicated payment rows (double-charge guard)', dupes.rows.length === 0, `${dupes.rows.length} group(s)`);

    const badEarnings = await client.query(`
        SELECT COUNT(*)::int AS n FROM referral_earnings
         WHERE amount IS NULL OR amount <= 0 OR status NOT IN ('pending', 'paid')`);
    check('referral_earnings rows sane (amount>0, valid status)', badEarnings.rows[0].n === 0, `${badEarnings.rows[0].n} bad`);

    const discountFlag = await client.query(`
        SELECT COUNT(*)::int AS n FROM users
         WHERE referred_by IS NOT NULL AND referral_discount_used IS NULL`);
    check('referred users have a non-NULL discount flag', discountFlag.rows[0].n === 0, `${discountFlag.rows[0].n} null`);

    const summary = await client.query(`
        SELECT
          (SELECT COUNT(*)::int FROM users)                              AS users,
          (SELECT COUNT(*)::int FROM users WHERE referred_by IS NOT NULL) AS referred,
          (SELECT COUNT(*)::int FROM payments)                            AS payments,
          (SELECT COUNT(*)::int FROM referral_earnings)                   AS earnings,
          (SELECT COUNT(*)::int FROM payouts)                             AS payouts`);
    console.log('  ℹ️  current rows:', JSON.stringify(summary.rows[0]));
}

async function simulate(client) {
    console.log('\n── 3. Payment + commission simulation (rolled back) ──');

    const gold = getTierInfo('gold');
    const stamp = Date.now();
    const refEmail = `verify018.referrer.${stamp}@example.com`;
    const coachEmail = `verify018.coach.${stamp}@example.com`;

    await client.query('BEGIN');
    let referrerId, coachId;
    try {
        const refRes = await client.query(
            `INSERT INTO users (name, email, password, role)
             VALUES ($1, $2, 'x', 'coach') RETURNING id`,
            ['Verifier Referrer', refEmail]);
        referrerId = refRes.rows[0].id;

        const coachRes = await client.query(
            `INSERT INTO users (name, email, password, role, referred_by, subscription_status, subscription_tier, referral_discount_used)
             VALUES ($1, $2, 'x', 'coach', $3, 'active', 'gold', FALSE) RETURNING id`,
            ['Verifier Coach', coachEmail, referrerId]);
        coachId = coachRes.rows[0].id;

        // ── Same math as admin.controller.updateSubscription ──
        const basePrice = gold.price;
        const isFirstDiscount = true; // referred + never discounted
        const effectivePrice = isFirstDiscount ? round2(basePrice * (1 - FIRST_MONTH_DISCOUNT_RATE)) : round2(basePrice);
        const discountAmount = round2(basePrice - effectivePrice);

        await client.query(
            `INSERT INTO payments (coach_id, amount, original_amount, discount_amount, tier, status, created_at)
             VALUES ($1, $2, $3, $4, $5, 'succeeded', NOW())`,
            [coachId, effectivePrice, round2(basePrice), discountAmount, 'gold']);

        if (isFirstDiscount) {
            await client.query('UPDATE users SET referral_discount_used = TRUE WHERE id = $1', [coachId]);
        }

        const commissionAmount = round2(effectivePrice * REFERRAL_COMMISSION_RATE);
        await client.query(
            `INSERT INTO referral_earnings (referrer_id, referred_user_id, amount, status, created_at)
             VALUES ($1, $2, $3, 'pending', NOW())`,
            [referrerId, coachId, commissionAmount]);

        // ── Assertions ──
        const pay = await client.query(
            `SELECT amount, original_amount, discount_amount, tier, status
               FROM payments WHERE coach_id = $1 ORDER BY id DESC LIMIT 1`, [coachId]);
        const p = pay.rows[0];
        check('payment charged = 24.00', p && parseFloat(p.amount) === 24, p && p.amount);
        check('payment list price = 30.00', p && parseFloat(p.original_amount) === 30, p && p.original_amount);
        check('payment discount = 6.00', p && parseFloat(p.discount_amount) === 6, p && p.discount_amount);
        check('payment tier/status = gold/succeeded', p && p.tier === 'gold' && p.status === 'succeeded');

        const earn = await client.query(
            `SELECT amount, status FROM referral_earnings WHERE referred_user_id = $1 ORDER BY id DESC LIMIT 1`, [coachId]);
        const e = earn.rows[0];
        check('referral commission = 2.40', e && parseFloat(e.amount) === 2.4, e && e.amount);
        check('commission status defaults to pending', e && e.status === 'pending');

        const flag = await client.query(
            'SELECT referral_discount_used FROM users WHERE id = $1', [coachId]);
        check('first-month discount consumed exactly once', flag.rows[0].referral_discount_used === true);

        // ── Payout path (payReferral) ──
        const earnId = (await client.query(
            `SELECT id FROM referral_earnings WHERE referred_user_id = $1 ORDER BY id DESC LIMIT 1`, [coachId])).rows[0].id;
        await client.query('UPDATE referral_earnings SET status = $1 WHERE id = $2', ['paid', earnId]);
        await client.query(
            'INSERT INTO payouts (coach_id, amount, status, created_at) VALUES ($1, $2, $3, NOW())',
            [referrerId, 2.4, 'paid']);
        const payout = await client.query(
            'SELECT amount, status FROM payouts WHERE coach_id = $1 ORDER BY id DESC LIMIT 1', [referrerId]);
        check('payout recorded for referrer (2.40, paid)',
            parseFloat(payout.rows[0].amount) === 2.4 && payout.rows[0].status === 'paid', payout.rows[0].amount);

        // ── MRR price_factor query used by getFinance ──
        const factor = await client.query(`
            SELECT CASE
                     WHEN COALESCE((
                       SELECT p.discount_amount > 0 AND p.created_at > NOW() - INTERVAL '30 days'
                         FROM payments p WHERE p.coach_id = u.id
                        ORDER BY p.created_at DESC LIMIT 1
                     ), false) THEN 0.80 ELSE 1.0 END AS price_factor
              FROM users u WHERE u.id = $1`, [coachId]);
        check('MRR price_factor = 0.80 during discounted month',
            parseFloat(factor.rows[0].price_factor) === 0.8, factor.rows[0].price_factor);

        console.log('  🧪 Rolling back simulation…');
        await client.query('ROLLBACK');
    } catch (err) {
        try { await client.query('ROLLBACK'); } catch { /* ignore */ }
        check('simulation completed without SQL errors', false, err.message);
        return;
    }

    // Confirm the rollback left nothing behind.
    const leftover = await client.query(
        `SELECT COUNT(*)::int AS n FROM users WHERE email = ANY($1)`, [[refEmail, coachEmail]]);
    check('simulation rolled back (no residual users)', leftover.rows[0].n === 0, `${leftover.rows[0].n} left`);
}

(async () => {
    const connectionString = resolveConnectionString();
    if (!connectionString) {
        console.error('❌ No connection string for this target.');
        process.exit(1);
    }

    console.log(`🔎 verify_018 — ${useProduction ? 'PRODUCTION' : 'staging'} → ${describeTarget(connectionString)}`);

    const pool = new Pool({
        connectionString,
        ssl: { rejectUnauthorized: false },
        max: 1,
        connectionTimeoutMillis: 15000,
    });

    let client;
    try {
        client = await pool.connect();
    } catch (err) {
        console.error(`❌ Could not connect: ${err.message}`);
        process.exit(1);
    }

    try {
        await verifySchema(client);
        await auditData(client);
        await simulate(client);
    } catch (err) {
        console.error('❌ Verification crashed:', err.message);
        failures++;
    } finally {
        client.release();
        await pool.end();
    }

    console.log(`\n${failures === 0 ? '🎉 ALL CHECKS PASSED' : `⚠️  ${failures} CHECK(S) FAILED`}`);
    process.exitCode = failures === 0 ? 0 : 1;
})();


