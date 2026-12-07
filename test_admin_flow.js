// test_admin_flow.js
//
// End-to-end test of the REAL admin.controller.updateSubscription against a
// database, without persisting anything:
//
//   * It seeds temporary coaches (verify018.ctl.*) and deletes them afterwards.
//   * Each controller call runs inside its own transaction, but the pooled
//     client's COMMIT is rewritten to ROLLBACK, so every UPDATE/INSERT the
//     controller performs is really executed and then discarded.
//   * It asserts the ledger rows the controller would write:
//       1. referred coach activated on Gold  -> 24 charged / 30 list / 6 off,
//          commission 2.40, referral_discount_used flipped to TRUE.
//       2. re-saving an already-active coach -> no new payment (idempotent).
//       3. plan change Gold -> Silver        -> 15 / 15 / 0, commission 1.50.
//
// Usage:
//   node test_admin_flow.js                → DATABASE_URL (staging, safe)
//   node test_admin_flow.js --production   → PRODUCTION_DATABASE_URL
//                                           (requires CONFIRM_PROD_MIGRATION=YES)

require('dotenv').config({ quiet: true });

const useProduction = process.argv.includes('--production');

function describeTarget(cs) {
    if (!cs) return 'not set';
    try { const u = new URL(cs); return `${u.hostname}:${u.port || 5432}${u.pathname}`; }
    catch { return 'unparseable connection string'; }
}

if (useProduction) {
    if (String(process.env.CONFIRM_PROD_MIGRATION || '').toUpperCase() !== 'YES') {
        console.error('❌ --production requires CONFIRM_PROD_MIGRATION=YES in the environment.');
        process.exit(1);
    }
    if (!process.env.PRODUCTION_DATABASE_URL) {
        console.error('❌ PRODUCTION_DATABASE_URL is not set.');
        process.exit(1);
    }
    // db.js and the controller read DATABASE_URL at require time.
    process.env.DATABASE_URL = process.env.PRODUCTION_DATABASE_URL;
}

const pool = require('./config/database');
const admin = require('./controllers/admin.controller');

// Safety net: a stuck connection should fail CI instead of hanging forever.
const watchdog = setTimeout(() => {
    console.error('❌ test_admin_flow timed out');
    process.exit(2);
}, 60000);
watchdog.unref();

const PREFIX = 'verify018.ctl.';
const stamp = Date.now();
const emails = [];
const seededIds = [];

let failures = 0;
function check(name, ok, detail) {
    console.log(`  ${ok ? '✅' : '❌'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) failures++;
}

// ── Intercept COMMIT → ROLLBACK and capture ledger statements ────────────────
let captured = [];
const realConnect = pool.connect.bind(pool);

const WRAPPED = Symbol('verify018.wrapped');

function wrapClient(client) {
    if (client[WRAPPED]) return client;
    client[WRAPPED] = true;

    const realQuery = client.query.bind(client);

    // Forward ALL arguments: pg's Pool.query reuses pooled clients and passes a
    // callback as the 3rd argument. Dropping it would make pool.query hang.
    client.query = (...args) => {
        const text = args[0];
        const sql = typeof text === 'string' ? text : '';

        if (/^\s*INSERT\s+INTO\s+(payments|referral_earnings)/i.test(sql)) {
            const params = args[1];
            captured.push({ table: /payments/i.test(sql) ? 'payments' : 'referral_earnings', params: params ? [...params] : [] });
        }

        // Turn the controller's COMMIT into a ROLLBACK so nothing persists.
        if (/^\s*COMMIT\s*$/i.test(sql)) {
            args[0] = 'ROLLBACK';
        }

        return realQuery(...args);
    };

    return client;
}

// Only intercept the promise form `pool.connect()` the controller uses.
// Pool.query() calls this.connect(callback), which must keep working unchanged.
pool.connect = function (...args) {
    // pool.query() uses the callback form internally; it must pass through.
    if (args.length > 0) return realConnect(...args);
    return realConnect().then(wrapClient);
};

// ── Helpers ─────────────────────────────────────────────────────────────────
function makeRes() {
    return {
        statusCode: 200,
        body: null,
        status(code) { this.statusCode = code; return this; },
        json(body) { this.body = body; return this; },
    };
}

async function seedUser({ label, role, status, tier, startDays, endDays, referredBy, discountUsed }) {
    const email = `${PREFIX}${label}.${stamp}@example.com`;
    emails.push(email);
    const r = await pool.query(
        `INSERT INTO users (name, email, password, role, subscription_status, subscription_tier,
                            subscription_start_date, subscription_end_date, referred_by, referral_discount_used)
         VALUES ($1, $2, 'x', $3, $4, $5,
                 CASE WHEN $6::int IS NULL THEN NULL ELSE NOW() - ($6::int || ' days')::interval END,
                 CASE WHEN $7::int IS NULL THEN NULL ELSE NOW() + ($7::int || ' days')::interval END,
                 $8, $9)
         RETURNING id`,
        [label, email, role, status, tier, startDays ?? null, endDays ?? null, referredBy ?? null, !!discountUsed]
    );
    seededIds.push(r.rows[0].id);
    return r.rows[0].id;
}

async function cleanup() {
    pool.connect = realConnect;
    if (emails.length === 0) return;
    try {
        await pool.query('DELETE FROM users WHERE email = ANY($1)', [emails]);
        const left = await pool.query('SELECT COUNT(*)::int AS n FROM users WHERE email = ANY($1)', [emails]);
        check('temporary users removed', left.rows[0].n === 0, `${left.rows[0].n} left`);

        if (seededIds.length > 0) {
            const residue = await pool.query(
                `SELECT (SELECT COUNT(*) FROM payments WHERE coach_id = ANY($1))
                      + (SELECT COUNT(*) FROM payouts WHERE coach_id = ANY($1))
                      + (SELECT COUNT(*) FROM referral_earnings WHERE referrer_id = ANY($1) OR referred_user_id = ANY($1)) AS n`,
                [seededIds]
            );
            check('no ledger residue persisted', Number(residue.rows[0].n) === 0, `${residue.rows[0].n} row(s)`);
        }
    } catch (e) {
        console.error('  ⚠️  cleanup failed:', e.message);
        failures++;
    }
}

(async () => {
    console.log(`🧪 test_admin_flow — ${useProduction ? 'PRODUCTION' : 'staging'} → ${describeTarget(process.env.DATABASE_URL)}⚠️  temporary rows will be deleted`);

    try {
        const referrerId = await seedUser({ label: 'referrer', role: 'coach', status: 'active', tier: 'bronze', startDays: 5, endDays: 25, discountUsed: true });

        // ── Case 1: referred coach activated on Gold (first-month discount) ──
        console.log('\n── 1. Referred coach -> active Gold ──');
        const referredId = await seedUser({
            label: 'referred', role: 'coach', status: 'inactive', tier: 'starter',
            startDays: null, endDays: null, referredBy: referrerId, discountUsed: false,
        });

        captured = [];
        let res = makeRes();
        await admin.updateSubscription({ params: { userId: referredId }, body: { status: 'active', tier: 'gold' }, ip: '127.0.0.1' }, res);

        const pay1 = captured.find(c => c.table === 'payments');
        const earn1 = captured.find(c => c.table === 'referral_earnings');
        check('HTTP 200 with the updated user', res.statusCode === 200 && !!res.body?.user, `status=${res.statusCode}`);
        check('payment row written', !!pay1);
        check('charged 24 (Gold 30 - 20%)', pay1 && Number(pay1.params[1]) === 24, pay1 && pay1.params[1]);
        check('list price 30 recorded', pay1 && Number(pay1.params[2]) === 30, pay1 && pay1.params[2]);
        check('discount 6 recorded', pay1 && Number(pay1.params[3]) === 6, pay1 && pay1.params[3]);
        check('tier gold on payment', pay1 && pay1.params[4] === 'gold', pay1 && pay1.params[4]);
        check('commission 2.40 for referrer', earn1 && Number(earn1.params[2]) === 2.4, earn1 && earn1.params[2]);
        check('commission linked to referrer + referred', earn1 && earn1.params[0] === referrerId && earn1.params[1] === referredId);

        // ── Case 2: re-saving an already-active subscription is a no-op ──
        console.log('\n── 2. Re-save active coach (no double charge) ──');
        const steadyId = await seedUser({
            label: 'steady', role: 'coach', status: 'active', tier: 'gold',
            startDays: 10, endDays: 20, referredBy: referrerId, discountUsed: true,
        });

        captured = [];
        res = makeRes();
        await admin.updateSubscription({ params: { userId: steadyId }, body: { status: 'active', tier: 'gold' }, ip: '127.0.0.1' }, res);
        check('HTTP 200', res.statusCode === 200, `status=${res.statusCode}`);
        check('no payment row on re-save', captured.every(c => c.table !== 'payments'));
        check('no commission on re-save', captured.every(c => c.table !== 'referral_earnings'));

        // ── Case 3: a real plan change opens one new period ──
        console.log('\n── 3. Plan change Gold -> Silver ──');
        const changerId = await seedUser({
            label: 'changer', role: 'coach', status: 'active', tier: 'gold',
            startDays: 10, endDays: 20, referredBy: referrerId, discountUsed: true,
        });

        captured = [];
        res = makeRes();
        await admin.updateSubscription({ params: { userId: changerId }, body: { status: 'active', tier: 'silver' }, ip: '127.0.0.1' }, res);

        const pay3 = captured.find(c => c.table === 'payments');
        const earn3 = captured.find(c => c.table === 'referral_earnings');
        check('HTTP 200', res.statusCode === 200, `status=${res.statusCode}`);
        check('payment row written for new plan', !!pay3);
        check('charged 15 (full Silver, discount already used)', pay3 && Number(pay3.params[1]) === 15, pay3 && pay3.params[1]);
        check('list price 15, discount 0', pay3 && Number(pay3.params[2]) === 15 && Number(pay3.params[3]) === 0);
        check('tier silver on payment', pay3 && pay3.params[4] === 'silver', pay3 && pay3.params[4]);
        check('commission 1.50 (10% of 15)', earn3 && Number(earn3.params[2]) === 1.5, earn3 && earn3.params[2]);

        // ── Case 4: comped coach is never charged ──
        console.log('\n── 4. Comped coach -> no ledger ──');
        const compedId = await seedUser({
            label: 'comped', role: 'coach', status: 'inactive', tier: 'starter',
            startDays: null, endDays: null, referredBy: referrerId, discountUsed: false,
        });

        captured = [];
        res = makeRes();
        await admin.updateSubscription({ params: { userId: compedId }, body: { status: 'active', tier: 'gold', isComped: true }, ip: '127.0.0.1' }, res);
        check('HTTP 200', res.statusCode === 200, `status=${res.statusCode}`);
        check('comped coach gets no payment row', captured.every(c => c.table !== 'payments'));
        check('comped coach gets no commission', captured.every(c => c.table !== 'referral_earnings'));

        // ── Case 5: non-coach is rejected ──
        console.log('\n── 5. Trainee is rejected ──');
        const traineeId = await seedUser({ label: 'trainee', role: 'trainee', status: 'inactive', tier: 'starter' });
        captured = [];
        res = makeRes();
        await admin.updateSubscription({ params: { userId: traineeId }, body: { status: 'active', tier: 'gold' }, ip: '127.0.0.1' }, res);
        check('HTTP 400 for a non-coach', res.statusCode === 400, `status=${res.statusCode}`);
        check('no ledger rows for a non-coach', captured.length === 0);
    } catch (err) {
        console.error('❌ Test crashed:', err.message);
        failures++;
    } finally {
        await cleanup();
        await pool.end();
    }

    console.log(`\n${failures === 0 ? '🎉 ALL CONTROLLER TESTS PASSED' : `⚠️  ${failures} CHECK(S) FAILED`}`);
    process.exitCode = failures === 0 ? 0 : 1;
})();

