-- Super Admin (platform-level oversight) + organisation suspension.
-- Super admins live in their own table: they are not tied to one
-- organisation, and this avoids rebuilding the users table (which many
-- tables reference) just to relax organisation_id / the role CHECK.
-- The session role issued at sign-in is 'super_admin'. The first (and
-- only, via the API) super admin is created through the one-time setup
-- endpoint gated by the SUPER_ADMIN_SETUP_TOKEN secret — no password is
-- seeded here. Existing organisations default to not suspended.
CREATE TABLE IF NOT EXISTS super_admins (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,          -- pbkdf2$iterations$saltB64$hashB64
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
ALTER TABLE organisations ADD COLUMN suspended INTEGER NOT NULL DEFAULT 0;
ALTER TABLE organisations ADD COLUMN suspended_at TEXT;
ALTER TABLE organisations ADD COLUMN suspension_reason TEXT;
CREATE INDEX IF NOT EXISTS idx_organisations_suspended ON organisations(suspended);
