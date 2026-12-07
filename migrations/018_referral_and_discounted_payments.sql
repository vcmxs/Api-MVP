-- 018_referral_and_discounted_payments.sql
--
-- Brings the referral / first-month-discount schema under version control.
--
-- These objects already existed in the working database but were created out of
-- band (never captured in migrations/ nor in db.js createTables()), so a fresh
-- database built from migrations would fail on the referral/payment flows:
--
--   users.referral_code, users.referred_by, users.referral_discount_used
--   referral_earnings (referrer_id / referred_user_id / amount / status)
--   payments.original_amount, payments.discount_amount
--
-- Money model enforced by admin.controller.updateSubscription:
--   * First month for a referred coach = 20% off the base tier price.
--   * payments.amount           -> what was actually charged (discounted price)
--     payments.original_amount  -> base tier price before the discount
--     payments.discount_amount  -> money waived (original - amount)
--   * Referrer commission = 10% of payments.amount (the discounted price).
--
-- Additive and idempotent: re-running it is safe.

-- ── Referral columns on users ────────────────────────────────────────────────
ALTER TABLE users ADD COLUMN IF NOT EXISTS referral_code VARCHAR(20);
ALTER TABLE users ADD COLUMN IF NOT EXISTS referred_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS referral_discount_used BOOLEAN DEFAULT FALSE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_comped BOOLEAN DEFAULT FALSE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP;

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_referral_code
  ON users(referral_code)
  WHERE referral_code IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_users_referred_by ON users(referred_by);

-- ── Payments ledger: discount breakdown ──────────────────────────────────────
-- Tables are (re)declared defensively; migration 005 normally creates them.
CREATE TABLE IF NOT EXISTS payments (
  id SERIAL PRIMARY KEY,
  coach_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  amount DECIMAL(10, 2) NOT NULL,
  tier VARCHAR(50) NOT NULL,
  status VARCHAR(50) DEFAULT 'succeeded',
  stripe_invoice_id VARCHAR(255),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE payments ADD COLUMN IF NOT EXISTS original_amount DECIMAL(10, 2);
ALTER TABLE payments ADD COLUMN IF NOT EXISTS discount_amount DECIMAL(10, 2) DEFAULT 0;

-- Backfill legacy rows so historical revenue reports stay consistent: rows logged
-- before this migration were charged in full (no discount breakdown existed).
UPDATE payments SET original_amount = amount WHERE original_amount IS NULL;
UPDATE payments SET discount_amount = 0 WHERE discount_amount IS NULL;

CREATE INDEX IF NOT EXISTS idx_payments_coach_created ON payments(coach_id, created_at DESC);

-- ── Payouts ledger ───────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS payouts (
  id SERIAL PRIMARY KEY,
  coach_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  amount DECIMAL(10, 2) NOT NULL,
  status VARCHAR(50) DEFAULT 'paid',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_payouts_coach_created ON payouts(coach_id, created_at DESC);

-- ── Referral earnings ────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS referral_earnings (
  id SERIAL PRIMARY KEY,
  referrer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  referred_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  amount DECIMAL(10, 2) NOT NULL DEFAULT 0,
  status VARCHAR(20) NOT NULL DEFAULT 'pending',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_referral_earnings_referrer ON referral_earnings(referrer_id);
CREATE INDEX IF NOT EXISTS idx_referral_earnings_referred ON referral_earnings(referred_user_id);
CREATE INDEX IF NOT EXISTS idx_referral_earnings_status ON referral_earnings(status);

SELECT 'Migration 018 completed successfully!' as message;

-- Rollback (manual):
--   DROP TABLE IF EXISTS referral_earnings;
--   ALTER TABLE payments DROP COLUMN IF EXISTS original_amount;
--   ALTER TABLE payments DROP COLUMN IF EXISTS discount_amount;
