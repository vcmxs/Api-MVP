const pool = require('../config/database');
const User = require('../models/User');
// Reused so the shareable referral link resolves the same base URL
// (WEB_APP_URL → request Origin → prod) as the coach invite link.
const { resolveWebAppUrl } = require('../services/coachInviteService');

/**
 * Get referral statistics for the current user
 */
exports.getStats = async (req, res) => {
    try {
        const userId = req.user.id;

        // Get user's referral code
        let user = await User.findById(userId);
        if (!user) {
            return res.status(404).json({ error: 'User not found' });
        }

        // Lazy generation: If user has no code, generate one now
        if (!user.referral_code) {
            const generateCode = () => Math.random().toString(36).substring(2, 10).toUpperCase();
            let newCode = generateCode();

            // Try to update - simple retry logic for collisions could be added here if needed
            // For now we assume low collision probability with 8 chars alphanum
            try {
                await pool.query('UPDATE users SET referral_code = $1 WHERE id = $2', [newCode, userId]);
                user.referral_code = newCode;
            } catch (err) {
                // If collision, try one more time
                console.log('Referral code collision, retrying generation...');
                newCode = generateCode();
                await pool.query('UPDATE users SET referral_code = $1 WHERE id = $2', [newCode, userId]);
                user.referral_code = newCode;
            }
        }

        // Get referral count
        const countResult = await pool.query(
            'SELECT COUNT(*) FROM users WHERE referred_by = $1',
            [userId]
        );
        const referralCount = parseInt(countResult.rows[0].count);

        // Get earnings
        const earningsResult = await pool.query(
            'SELECT COALESCE(SUM(amount), 0) as total FROM referral_earnings WHERE referrer_id = $1',
            [userId]
        );
        const totalEarnings = parseFloat(earningsResult.rows[0].total);

        // Get current balance (pending earnings)
        const balanceResult = await pool.query(
            "SELECT COALESCE(SUM(amount), 0) as balance FROM referral_earnings WHERE referrer_id = $1 AND status = 'pending'",
            [userId]
        );
        const currentBalance = parseFloat(balanceResult.rows[0].balance);

        // Get recent referrals (name, date, status, tier, earnings)
        const recentResult = await pool.query(
            `SELECT u.id, u.name, u.email, u.subscription_status, u.subscription_tier, u.created_at,
                    COALESCE(SUM(re.amount), 0) as total_earnings
             FROM users u
             LEFT JOIN referral_earnings re ON u.id = re.referred_user_id
             WHERE u.referred_by = $1
             GROUP BY u.id
             ORDER BY u.created_at DESC
             LIMIT 10`,
            [userId]
        );

        // Get info about who referred ME
        let referrerInfo = null;
        if (user.referred_by) {
            const referrerResult = await pool.query('SELECT name FROM users WHERE id = $1', [user.referred_by]);
            if (referrerResult.rows.length > 0) {
                referrerInfo = {
                    name: referrerResult.rows[0].name
                };
            }
        }

        // Shareable link that pre-fills the referral code on the coach signup
        // form (/register?ref=CODE). Built server-side so localhost stays local.
        const referralUrl = `${resolveWebAppUrl(req)}/register?ref=${user.referral_code}`;

        res.json({
            referralCode: user.referral_code,
            referralUrl,
            referralCount,
            totalEarnings,
            currentBalance,
            recentReferrals: recentResult.rows,
            referrer: referrerInfo
        });
    } catch (err) {
        console.error('Error fetching referral stats:', err);
        res.status(500).json({ error: 'Internal server error' });
    }
};

/**
 * Get system-wide referral statistics (Admin only)
 */
exports.getAdminStats = async (req, res) => {
    try {
        // Double check admin role although middleware should handle it
        if (req.user.role !== 'admin') {
            return res.status(403).json({ error: 'Access denied' });
        }

        // Total referrals in system
        const referralsResult = await pool.query(
            'SELECT COUNT(*) FROM users WHERE referred_by IS NOT NULL'
        );

        // Total earnings pending/paid
        const earningsResult = await pool.query(
            `SELECT 
                status, 
                COUNT(*) as count, 
                COALESCE(SUM(amount), 0) as total 
             FROM referral_earnings 
             GROUP BY status`
        );

        // Top referrers
        const topReferrersResult = await pool.query(`
            SELECT u.name, u.email, COUNT(r.id) as referral_count, COALESCE(SUM(re.amount), 0) as total_earnings
            FROM users u
            JOIN users r ON u.id = r.referred_by
            LEFT JOIN referral_earnings re ON u.id = re.referrer_id
            GROUP BY u.id, u.name, u.email
            ORDER BY referral_count DESC
            LIMIT 10
        `);

        res.json({
            totalReferrals: parseInt(referralsResult.rows[0].count),
            earningsByStatus: earningsResult.rows,
            topReferrers: topReferrersResult.rows
        });
    } catch (err) {
        console.error('Error fetching admin referral stats:', err);
        res.status(500).json({ error: 'Internal server error' });
    }
};
/**
 * Get all referral earnings records (Admin only)
 */
exports.getAdminEarnings = async (req, res) => {
    try {
        if (req.user.role !== 'admin') {
            return res.status(403).json({ error: 'Access denied' });
        }

        const result = await pool.query(`
            SELECT re.id, re.amount, re.status, re.created_at,
                   referrer.id as referrer_id,
                   referrer.name as coach_name, referrer.email as coach_email,
                   referred.name as source_user_name
            FROM referral_earnings re
            JOIN users referrer ON re.referrer_id = referrer.id
            JOIN users referred ON re.referred_user_id = referred.id
            ORDER BY re.created_at DESC
        `);

        res.json(result.rows);
    } catch (err) {
        console.error('Error fetching admin earnings:', err);
        res.status(500).json({ error: 'Internal server error' });
    }
};

/**
 * Update earning status (Admin only)
 */
exports.updateEarningStatus = async (req, res) => {
    try {
        if (req.user.role !== 'admin') {
            return res.status(403).json({ error: 'Access denied' });
        }

        const { id } = req.params;
        const { status } = req.body; // 'paid' or 'pending'

        if (!['paid', 'pending'].includes(status)) {
            return res.status(400).json({ error: 'Invalid status' });
        }

        const result = await pool.query(
            'UPDATE referral_earnings SET status = $1 WHERE id = $2 RETURNING *',
            [status, id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Earning record not found' });
        }

        res.json(result.rows[0]);
    } catch (err) {
        console.error('Error updating earning status:', err);
        res.status(500).json({ error: 'Internal server error' });
    }
};
/**
 * Mark all pending earnings for a user as paid (Admin only)
 */
exports.markAllUserEarningsPaid = async (req, res) => {
    const client = await pool.connect();
    try {
        if (req.user.role !== 'admin') {
            return res.status(403).json({ error: 'Access denied' });
        }

        const { userId } = req.params;

        await client.query('BEGIN');

        const result = await client.query(
            "UPDATE referral_earnings SET status = 'paid' WHERE referrer_id = $1 AND status = 'pending' RETURNING id, amount",
            [userId]
        );

        if (result.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.json({ message: 'No pending earnings found for this user', count: 0 });
        }

        // Keep the payout ledger consistent: a paid commission batch must also
        // create a `payouts` row, exactly like admin.payReferral does.
        const total = result.rows.reduce((sum, row) => sum + parseFloat(row.amount), 0);
        const roundedTotal = Math.round((total + Number.EPSILON) * 100) / 100;

        await client.query(
            'INSERT INTO payouts (coach_id, amount, status, created_at) VALUES ($1, $2, $3, NOW())',
            [userId, roundedTotal, 'paid']
        );

        await client.query('COMMIT');

        res.json({ message: 'Success', count: result.rows.length, total: roundedTotal });
    } catch (err) {
        try { await client.query('ROLLBACK'); } catch (rollbackErr) { /* connection may be gone */ }
        console.error('Error marking user earnings paid:', err);
        res.status(500).json({ error: 'Internal server error' });
    } finally {
        client.release();
    }
};
/**
 * Validate a referral code (Public)
 */
exports.validateReferralCode = async (req, res) => {
    const { code } = req.params;

    if (!code) {
        return res.status(400).json({ valid: false, message: 'Code is required' });
    }

    try {
        const result = await pool.query(
            'SELECT name FROM users WHERE referral_code = $1',
            [code.toUpperCase()]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ valid: false, message: 'Invalid referral code' });
        }

        res.json({
            valid: true,
            ownerName: result.rows[0].name
        });
    } catch (err) {
        console.error('Validate referral code error:', err);
        res.status(500).json({ error: 'Internal Server Error' });
    }
};

/**
 * Apply referral code to existing user
 */
exports.applyReferralCode = async (req, res) => {
    const userId = req.user.id;
    const { referralCode } = req.body;

    if (!referralCode) {
        return res.status(400).json({ error: 'Referral code is required' });
    }

    try {
        // 1. Check if user already has a referrer
        const userCheck = await pool.query('SELECT referred_by FROM users WHERE id = $1', [userId]);
        if (userCheck.rows[0].referred_by) {
            return res.status(400).json({ error: 'You have already applied a referral code' });
        }

        // 2. Find the referrer
        const referrerResult = await pool.query('SELECT id, name FROM users WHERE referral_code = $1', [referralCode.toUpperCase()]);

        if (referrerResult.rows.length === 0) {
            return res.status(404).json({ error: 'Invalid referral code' });
        }

        const referrer = referrerResult.rows[0];

        // 3. Prevent self-referral
        if (referrer.id === userId) {
            return res.status(400).json({ error: 'You cannot use your own referral code' });
        }

        // 4. Associate users
        await pool.query('UPDATE users SET referred_by = $1 WHERE id = $2', [referrer.id, userId]);

        res.json({
            message: 'Referral code applied successfully',
            referrerName: referrer.name
        });
    } catch (err) {
        console.error('Apply referral code error:', err);
        res.status(500).json({ error: 'Internal Server Error' });
    }
};
