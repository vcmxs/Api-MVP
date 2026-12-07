-- 017_normalize_is_verified.sql
--
-- `is_verified` must never be NULL. Two places compare it:
--   * login()       → an unverified account must be blocked
--   * googleLogin() → a Google-authenticated account is auto-verified
-- A NULL slips past both checks (`NULL === false` is false), so an unverified
-- row could still log in AND a Google row would stay unverified. Legacy
-- databases added this column without a DEFAULT, leaving pre-existing rows NULL.
--
-- Policy: pre-existing NULL rows are treated as VERIFIED (they predate the
-- email-verification feature, so forcing them FALSE would lock out real
-- accounts). New rows default to FALSE.
--
-- Additive + idempotent; safe to re-run.

ALTER TABLE users ADD COLUMN IF NOT EXISTS is_verified BOOLEAN DEFAULT FALSE;

-- Legacy rows (column added after the fact) → verified, to preserve access.
UPDATE users SET is_verified = TRUE WHERE is_verified IS NULL;

-- New rows must start unverified, and the column can no longer be NULL.
ALTER TABLE users ALTER COLUMN is_verified SET DEFAULT FALSE;
ALTER TABLE users ALTER COLUMN is_verified SET NOT NULL;

-- Verify
SELECT COUNT(*) AS users,
       COUNT(*) FILTER (WHERE is_verified)         AS verified,
       COUNT(*) FILTER (WHERE is_verified = FALSE) AS unverified
  FROM users;
