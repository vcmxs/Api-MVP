// controllers/admin.controller.js
const pool = require('../config/database');
const { SUBSCRIPTION_TIERS, isValidTier, getTierInfo } = require('../config/subscriptionTiers');
const { createNotification } = require('./notification.controller');

// Money helper: keep ledger values at 2 decimals (e.g. 24.00, 4.80, 2.40)
const round2 = (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100;

// Local YYYY-MM-DD (never shifts the day, unlike toISOString on a date-only value)
function toDateOnly(value) {
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return undefined;
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Referral commission rate applied on top of the (possibly discounted) price
const REFERRAL_COMMISSION_RATE = 0.10;
// First-month discount for referred coaches (20% off the base tier price)
const FIRST_MONTH_DISCOUNT_RATE = 0.20;

// Utility: write an audit log entry — looks up admin name from DB since JWT only has id/email/role
async function logAudit({ adminId, actionType, actionName, details, targetUserId, ipAddress }) {
    try {
        let adminName = 'Admin';
        let adminEmail = '';
        if (adminId) {
            const adminRes = await pool.query('SELECT name, email FROM users WHERE id = $1', [adminId]);
            if (adminRes.rows.length > 0) {
                adminName = adminRes.rows[0].name;
                adminEmail = adminRes.rows[0].email;
            }
        }
        await pool.query(
            `INSERT INTO audit_logs (admin_id, admin_name, admin_email, action_type, action_name, details, target_user_id, ip_address)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [adminId || null, adminName, adminEmail, actionType, actionName, details || '', targetUserId || null, ipAddress || null]
        );
    } catch (e) {
        console.error('[Audit] Failed to write audit log:', e.message);
    }
}

/**
 * Get all users (Admin only)
 */
exports.getAllUsers = async (req, res) => {
    try {
        const result = await pool.query(`
      SELECT 
        id, name, email, role, 
        subscription_status, subscription_tier,
        subscription_start_date, subscription_end_date,
        status, created_at,
        referred_by, referral_discount_used
      FROM users 
      ORDER BY created_at DESC
    `);

        res.json({
            users: result.rows.map(user => ({
                id: user.id.toString(),
                name: user.name,
                email: user.email,
                role: user.role,
                subscriptionStatus: user.subscription_status,
                subscriptionTier: user.subscription_tier,
                subscriptionStartDate: user.subscription_start_date,
                subscriptionEndDate: user.subscription_end_date,
                status: user.status,
                createdAt: user.created_at,
                referredBy: user.referred_by,
                referralDiscountUsed: user.referral_discount_used
            }))
        });
    } catch (err) {
        console.error('Get all users error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};

/**
 * Update user role (Admin only)
 */
exports.updateUserRole = async (req, res) => {
    try {
        const { role } = req.body;

        if (!['coach', 'trainee', 'admin'].includes(role)) {
            return res.status(400).json({
                error: 'Bad Request',
                message: 'Invalid role'
            });
        }

        const result = await pool.query(
            'UPDATE users SET role = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2 RETURNING id, name, email, role',
            [role, req.params.userId]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Not Found', message: 'User not found' });
        }

        const updatedUser = result.rows[0];
        await logAudit({
            adminId: req.user?.id,
            actionType: 'user_management',
            actionName: 'User Role Changed',
            details: `Changed role of ${updatedUser.name} (ID ${updatedUser.id}) to ${role}`,
            targetUserId: updatedUser.id,
            ipAddress: req.ip
        });
        res.json({ user: updatedUser });
    } catch (err) {
        console.error('Update user role error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};

/**
 * Update user subscription status and tier (Admin only)
 *
 * Money/referral rules (atomic + idempotent):
 *  - A NEW 30-day period (date reset + ledger entry) only starts when a coach is
 *    actually (re)activated: not currently on a valid active period, dates are
 *    missing, or the current period already expired. Re-saving an already-active
 *    subscription never resets dates nor logs a second payment/commission, so a
 *    double-click cannot duplicate rows.
 *  - First month for a referred coach: 20% off the base price. The ledger stores
 *    the discounted `amount`, plus `original_amount` and `discount_amount`.
 *  - Referrer commission is 10% of the amount actually charged (discounted price).
 *  - Everything runs in one transaction with the user row locked (FOR UPDATE).
 */
exports.updateSubscription = async (req, res) => {
    const client = await pool.connect();
    try {
        const { status, tier, isComped } = req.body;

        if (status && !['free', 'active'].includes(status)) {
            return res.status(400).json({
                error: 'Bad Request',
                message: 'Status must be "free" or "active"'
            });
        }

        if (tier && !isValidTier(tier)) {
            return res.status(400).json({
                error: 'Bad Request',
                message: 'Invalid subscription tier'
            });
        }

        await client.query('BEGIN');

        // Lock the row so concurrent saves serialize instead of racing.
        const userCheck = await client.query(
            `SELECT role, subscription_status, subscription_start_date, subscription_end_date,
                    referred_by, referral_discount_used, subscription_tier, is_comped
               FROM users WHERE id = $1 FOR UPDATE`,
            [req.params.userId]
        );

        if (userCheck.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Not Found', message: 'User not found' });
        }

        const currentUser = userCheck.rows[0];

        if (currentUser.role !== 'coach') {
            await client.query('ROLLBACK');
            return res.status(400).json({
                error: 'Bad Request',
                message: 'Subscription can only be changed for coaches'
            });
        }

        const newStatus = status ? status.toLowerCase() : null;
        const currentStatus = currentUser.subscription_status;
        const hasDates = !!currentUser.subscription_start_date;
        const endDate = currentUser.subscription_end_date ? new Date(currentUser.subscription_end_date) : null;
        const periodExpired = !endDate || endDate.getTime() <= Date.now();

        // Does this request begin a fresh billing period? Only then do we reset
        // the 30-day window and write to the payment/referral ledger.
        const tierChanged = !!tier && tier.toLowerCase() !== (currentUser.subscription_tier || '').toLowerCase();

        let startsNewPeriod = false;
        if (newStatus === 'active') {
            startsNewPeriod = currentStatus !== 'active' || !hasDates || periodExpired || tierChanged;
        } else if (!newStatus && currentStatus === 'active') {
            if (!hasDates || periodExpired) {
                startsNewPeriod = true; // self-heal a broken active subscription
            } else if (tier && tier.toLowerCase() !== (currentUser.subscription_tier || '').toLowerCase()) {
                // A real plan change starts a fresh period. Re-saving the *same*
                // plan afterwards leaves the tier unchanged, so a double-click
                // never logs a second payment.
                startsNewPeriod = true;
            }
        }

        // Build dynamic query
        let query = 'UPDATE users SET updated_at = NOW()';
        const values = [];
        let valueIndex = 1;

        if (status) {
            query += `, subscription_status = $${valueIndex}`;
            values.push(newStatus); // Ensure lowercase
            valueIndex++;
        }

        if (startsNewPeriod) {
            query += `, subscription_start_date = NOW(), subscription_end_date = NOW() + INTERVAL '30 days'`;
        }

        if (tier) {
            query += `, subscription_tier = $${valueIndex}`;
            values.push(tier);
            valueIndex++;
        }

        if (isComped !== undefined) {
            query += `, is_comped = $${valueIndex}`;
            values.push(isComped);
            valueIndex++;
        }

        query += ` WHERE id = $${valueIndex} RETURNING id, name, email, role, subscription_status, subscription_tier, subscription_start_date, subscription_end_date, is_comped`;
        values.push(req.params.userId);

        const result = await client.query(query, values);

        // --- PAYMENT LEDGER + REFERRAL COMMISSION (only for a genuine new period) ---
        if (startsNewPeriod && (newStatus === 'active' || currentStatus === 'active')) {
            const finalComped = isComped !== undefined ? isComped : currentUser.is_comped;
            const finalTier = tier || currentUser.subscription_tier || 'starter';
            const tierInfo = getTierInfo(finalTier);
            const basePrice = tierInfo?.price || 0;

            if (finalComped) {
                console.log(`[Comped] Skipping payment + referral for comped coach ${req.params.userId}`);
            } else if (basePrice > 0) {
                const referrerId = currentUser.referred_by;
                const isFirstDiscount = !!referrerId && !currentUser.referral_discount_used;
                const effectivePrice = isFirstDiscount
                    ? round2(basePrice * (1 - FIRST_MONTH_DISCOUNT_RATE))
                    : round2(basePrice);
                const discountAmount = round2(basePrice - effectivePrice);

                // 1. Ledger records what was actually charged (+ discount breakdown)
                await client.query(
                    `INSERT INTO payments (coach_id, amount, original_amount, discount_amount, tier, status, created_at)
                     VALUES ($1, $2, $3, $4, $5, 'succeeded', NOW())`,
                    [req.params.userId, effectivePrice, round2(basePrice), discountAmount, finalTier]
                );
                console.log(`[Payments] Logged $${effectivePrice} payment for coach ${req.params.userId} (${finalTier}${isFirstDiscount ? `, -$${discountAmount} first-month discount` : ''})`);

                // 2. Consume the first-month discount exactly once
                if (isFirstDiscount) {
                    await client.query('UPDATE users SET referral_discount_used = TRUE WHERE id = $1', [req.params.userId]);
                    console.log(`[Referral] Marked discount used for user ${req.params.userId}`);
                }

                // 3. Referrer earns 10% of the discounted price actually paid
                if (referrerId) {
                    const commissionAmount = round2(effectivePrice * REFERRAL_COMMISSION_RATE);
                    if (commissionAmount > 0) {
                        await client.query(
                            `INSERT INTO referral_earnings (referrer_id, referred_user_id, amount, status, created_at)
                             VALUES ($1, $2, $3, 'pending', NOW())`,
                            [referrerId, req.params.userId, commissionAmount]
                        );
                        console.log(`[Referral] Commission of $${commissionAmount} recorded for referrer ${referrerId}`);
                    }
                }
            }
        }
        // --------------------------------

        await client.query('COMMIT');

        const updatedUser = result.rows[0];
        // A genuine new active period deserves the one-off "plan active"
        // celebration (the dashboard popup reads this unread row). Re-saving the
        // same active plan leaves `startsNewPeriod` false, so it never re-fires.
        if (startsNewPeriod && updatedUser.subscription_status === 'active') {
            try {
                const finalTier = updatedUser.subscription_tier || 'starter';
                const params = {
                    tier: getTierInfo(finalTier)?.name || finalTier,
                    ...(updatedUser.subscription_end_date ? { date: toDateOnly(updatedUser.subscription_end_date) } : {}),
                };
                await createNotification(updatedUser.id, JSON.stringify(params), JSON.stringify(params), 'subscription_activated', null);
            } catch (notifErr) {
                // Notification problems must never undo or fail the activation.
                console.error('[Notifications] Failed to create subscription_activated:', notifErr.message);
            }
        }

        res.json({ user: updatedUser });
    } catch (err) {
        try { await client.query('ROLLBACK'); } catch (rollbackErr) { /* connection may be gone */ }
        console.error('Update subscription error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    } finally {
        client.release();
    }
};

/**
 * Get available subscription tiers (Admin only)
 */
exports.getSubscriptionTiers = async (req, res) => {
    try {
        res.json({ tiers: SUBSCRIPTION_TIERS });
    } catch (err) {
        console.error('Get subscription tiers error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};

/**
 * Get platform statistics (Admin only)
 */
exports.getStats = async (req, res) => {
    try {
        const stats = await pool.query(`
      SELECT 
        COUNT(*) FILTER (WHERE role = 'coach') as total_coaches,
        COUNT(*) FILTER (WHERE role = 'trainee') as total_trainees,
        COUNT(*) FILTER (WHERE role = 'admin') as total_admins,
        COUNT(*) FILTER (WHERE subscription_status = 'active' AND role = 'coach') as active_subscriptions,
        COUNT(*) FILTER (WHERE subscription_status = 'free' OR role != 'coach') as free_users,
        COUNT(*) as total_users
      FROM users
    `);

        res.json({ stats: stats.rows[0] });
    } catch (err) {
        console.error('Get stats error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};

/**
 * Get detailed user information (Admin only)
 */
exports.getUserDetails = async (req, res) => {
    try {
        const { userId } = req.params;

        // Get user with full profile
        const userResult = await pool.query(`
            SELECT id, name, email, role, age, sex, phone, gym, notes,
                   subscription_status, subscription_tier, subscription_start_date, subscription_end_date,
                   status, created_at, profile_pic_url
            FROM users WHERE id = $1
        `, [userId]);

        if (userResult.rows.length === 0) {
            return res.status(404).json({ error: 'Not Found', message: 'User not found' });
        }

        const user = userResult.rows[0];
        const details = {
            id: user.id.toString(),
            name: user.name,
            email: user.email,
            role: user.role,
            age: user.age,
            sex: user.sex,
            phone: user.phone,
            gym: user.gym,
            notes: user.notes,
            subscriptionStatus: user.subscription_status,
            subscriptionTier: user.subscription_tier,
            subscriptionStartDate: user.subscription_start_date,
            subscriptionEndDate: user.subscription_end_date,
            status: user.status,
            createdAt: user.created_at,
            profile_pic_url: user.profile_pic_url
        };

        // If coach, get trainees
        if (user.role === 'coach') {
            const traineesResult = await pool.query(`
                SELECT u.id, u.name, u.email
                FROM users u
                INNER JOIN coach_trainee ct ON u.id = ct.trainee_id
                WHERE ct.coach_id = $1
                ORDER BY u.name
            `, [userId]);

            details.trainees = traineesResult.rows.map(t => ({
                id: t.id.toString(),
                name: t.name,
                email: t.email
            }));
            details.traineeCount = traineesResult.rows.length;
        }

        // If trainee, get assigned coach
        if (user.role === 'trainee') {
            const coachResult = await pool.query(`
                SELECT u.id, u.name, u.email
                FROM users u
                INNER JOIN coach_trainee ct ON u.id = ct.coach_id
                WHERE ct.trainee_id = $1
                LIMIT 1
            `, [userId]);

            if (coachResult.rows.length > 0) {
                const coach = coachResult.rows[0];
                details.assignedCoach = {
                    id: coach.id.toString(),
                    name: coach.name,
                    email: coach.email
                };
            }
        }

        res.json({ user: details });
    } catch (err) {
        console.error('Get user details error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};

/**
 * Block or unblock a user (Admin only)
 */
exports.blockUser = async (req, res) => {
    try {
        const { userId } = req.params;
        const { status } = req.body;

        if (!['active', 'blocked'].includes(status)) {
            return res.status(400).json({
                error: 'Bad Request',
                message: 'Status must be "active" or "blocked"'
            });
        }

        const result = await pool.query(
            'UPDATE users SET status = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2 RETURNING id, name, email, status',
            [status, userId]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Not Found', message: 'User not found' });
        }

        res.json({ user: result.rows[0] });
    } catch (err) {
        console.error('Block user error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};

/**
 * Delete a user (Admin only)
 */
exports.deleteUser = async (req, res) => {
    try {
        const { userId } = req.params;

        // Check if user exists
        const userCheck = await pool.query('SELECT id, name FROM users WHERE id = $1', [userId]);
        if (userCheck.rows.length === 0) {
            return res.status(404).json({ error: 'Not Found', message: 'User not found' });
        }

        // Delete user (cascade will handle related data)
        await pool.query('DELETE FROM users WHERE id = $1', [userId]);

        res.json({ message: 'User deleted successfully', userId });
    } catch (err) {
        console.error('Delete user error:', err);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};

/**
 * Get platform financials (Admin only)
 */
exports.getFinance = async (req, res) => {
    try {
        // MRR must reflect the price each coach is actually paying *this* period.
        // Referred coaches inside their first 30-day window pay 20% less, so their
        // contribution to MRR/revenue-by-tier is discounted accordingly instead of
        // counting the full base price (which overstated recurring revenue).
        const activeUsers = await pool.query(`
            SELECT u.subscription_tier,
                   CASE
                     WHEN COALESCE((
                       SELECT p.discount_amount > 0
                              AND p.created_at > NOW() - INTERVAL '30 days'
                         FROM payments p
                        WHERE p.coach_id = u.id
                        ORDER BY p.created_at DESC
                        LIMIT 1
                     ), false)
                     THEN ${1 - FIRST_MONTH_DISCOUNT_RATE}
                     ELSE 1.0
                   END AS price_factor
              FROM users u
             WHERE u.subscription_status = 'active' AND u.role = 'coach' AND u.is_comped = false
        `);

        let mrr = 0;
        const tierTotals = {};

        activeUsers.rows.forEach(row => {
            const tierInfo = getTierInfo(row.subscription_tier || 'starter');
            const basePrice = tierInfo ? tierInfo.price : 0;
            const tierAmount = basePrice * parseFloat(row.price_factor);
            const tierKey = (row.subscription_tier || 'starter').toLowerCase();
            tierTotals[tierKey] = (tierTotals[tierKey] || 0) + tierAmount;
            mrr += tierAmount;
        });

        mrr = round2(mrr);
        const revenue_by_tier = Object.entries(tierTotals).map(([tier, amount]) => ({
            tier: tier.toUpperCase(),
            amount: round2(amount)
        }));
        const arr = round2(mrr * 12);

        const churnRes = await pool.query(`
            SELECT 
                COUNT(*) FILTER (WHERE subscription_status = 'inactive' AND updated_at >= NOW() - INTERVAL '30 days') as cancelled_recently,
                COUNT(*) FILTER (WHERE subscription_status = 'active') as currently_active
            FROM users WHERE role = 'coach'
        `);
        const cancelled = parseInt(churnRes.rows[0].cancelled_recently) || 0;
        const active = parseInt(churnRes.rows[0].currently_active) || 0;
        const totalLastMonth = cancelled + active;
        const churn_rate = totalLastMonth > 0 ? ((cancelled / totalLastMonth) * 100).toFixed(1) + '%' : '0.0%';

        const histRes = await pool.query(`
            SELECT TO_CHAR(created_at, 'Mon') as month, SUM(amount) as amount 
            FROM payments 
            WHERE created_at >= NOW() - INTERVAL '6 months' 
            GROUP BY month, DATE_TRUNC('month', created_at)
            ORDER BY DATE_TRUNC('month', created_at) ASC
        `);
        const historical_revenue = histRes.rows.map(r => ({ month: r.month, amount: parseFloat(r.amount) }));
        // Empty array when no payments logged yet

        const payoutsRes = await pool.query(`SELECT SUM(amount) as total FROM payouts WHERE created_at >= NOW() - INTERVAL '30 days'`);
        const recentPayouts = parseFloat(payoutsRes.rows[0].total) || 0;
        const net_profit = mrr - recentPayouts;

        // Recent individual payments this month (with coach name)
        const recentPaymentsRes = await pool.query(`
            SELECT p.id, p.coach_id, u.name as coach_name, u.email as coach_email,
                   p.amount, p.tier, p.status, p.created_at
            FROM payments p
            JOIN users u ON p.coach_id = u.id
            WHERE p.created_at >= DATE_TRUNC('month', NOW())
            ORDER BY p.created_at DESC
            LIMIT 50
        `);
        const recent_payments = recentPaymentsRes.rows.map(r => ({
            id: r.id, coachId: r.coach_id, coachName: r.coach_name, coachEmail: r.coach_email,
            amount: parseFloat(r.amount), tier: r.tier, status: r.status, createdAt: r.created_at
        }));
        const month_total = recent_payments.reduce((sum, p) => sum + p.amount, 0);

        res.json({
            finance: { mrr, arr, churn_rate, net_profit, revenue_by_tier, historical_revenue, recent_payments, month_total }
        });
    } catch (err) {
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};

exports.getReferrals = async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT re.id, re.referrer_id as "coachId", u.name as "coachName", u.email as "coachEmail",
                   re.amount, re.status, re.created_at as "createdAt", t.name as "traineeName"
            FROM referral_earnings re
            JOIN users u ON re.referrer_id = u.id
            LEFT JOIN users t ON re.referred_user_id = t.id
            ORDER BY re.created_at DESC
        `);
        res.json({ earnings: result.rows.map(r => ({ ...r, amount: parseFloat(r.amount) })) });
    } catch (err) {
        res.status(500).json({ error: 'Internal Server Error' });
    }
};

exports.payReferral = async (req, res) => {
    const client = await pool.connect();
    try {
        const { earningId } = req.params;

        await client.query('BEGIN');

        // Lock the earning so two admins can't pay it twice concurrently.
        const earningResult = await client.query('SELECT * FROM referral_earnings WHERE id = $1 FOR UPDATE', [earningId]);
        if (earningResult.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Not Found' });
        }

        const earning = earningResult.rows[0];
        if (earning.status === 'paid') {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Already paid' });
        }

        await client.query('UPDATE referral_earnings SET status = $1 WHERE id = $2', ['paid', earningId]);
        await client.query(
            'INSERT INTO payouts (coach_id, amount, status, created_at) VALUES ($1, $2, $3, NOW())',
            [earning.referrer_id, earning.amount, 'paid']
        );

        await client.query('COMMIT');

        await logAudit({
            adminId: req.user?.id,
            actionType: 'financial',
            actionName: 'Referral Payout',
            details: `Marked referral earning ID ${earningId} (${earning.amount}) as PAID for coach ID ${earning.referrer_id}`,
            targetUserId: earning.referrer_id,
            ipAddress: req.ip
        });
        res.json({ message: 'Marked as paid' });
    } catch (err) {
        try { await client.query('ROLLBACK'); } catch (rollbackErr) { /* connection may be gone */ }
        console.error('Pay referral error:', err);
        res.status(500).json({ error: 'Internal Server Error' });
    } finally {
        client.release();
    }
};

exports.getAuditLogs = async (req, res) => {
    try {
        const { type, search } = req.query;
        let query = `
            SELECT al.id, al.admin_name as "adminName", al.admin_email as "adminEmail",
                   al.action_type as "actionType", al.action_name as "actionName",
                   al.details, al.ip_address as "ipAddress", al.created_at as "createdAt",
                   al.target_user_id as "targetUserId"
            FROM audit_logs al
            WHERE 1=1
        `;
        const params = [];
        if (type && type !== 'all') {
            params.push(type);
            query += ` AND al.action_type = $${params.length}`;
        }
        if (search) {
            params.push(`%${search}%`);
            query += ` AND (al.admin_name ILIKE $${params.length} OR al.action_name ILIKE $${params.length} OR al.details ILIKE $${params.length})`;
        }
        query += ' ORDER BY al.created_at DESC LIMIT 200';
        const result = await pool.query(query, params);
        res.json({ logs: result.rows });
    } catch (err) {
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    }
};
