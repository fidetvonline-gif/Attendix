-- Super Admin / admin password reset: a reset sets a temporary password
-- and flags the account so the user must choose a new password at next
-- sign-in (Settings → Change password clears the flag). Existing users
-- default to 0 — nobody is forced to change an unchanged password.
ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0;
