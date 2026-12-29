-- Institution .edu.ng email verification.
-- Existing organisations are grandfathered as verified (DEFAULT 1), so the
-- live Federal Polytechnic Ukana admin is never locked out. New institution
-- sign-ups are inserted with email_verified = 0 until the 6-digit code sent
-- to their .edu.ng institution email is confirmed.
ALTER TABLE organisations ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 1;
ALTER TABLE organisations ADD COLUMN institution_email TEXT;
CREATE TABLE IF NOT EXISTS email_verifications (
  id TEXT PRIMARY KEY,
  organisation_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  email TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  token_hash TEXT,
  expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_sent_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_email_verifications_org
  ON email_verifications(organisation_id, created_at);
CREATE INDEX IF NOT EXISTS idx_email_verifications_email
  ON email_verifications(email, created_at);
