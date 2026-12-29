-- Phase 2: organisation invite code so members can find their institution /
-- company for self-registration, check-in and clock-in without an account.
ALTER TABLE organisations ADD COLUMN invite_code TEXT;
CREATE UNIQUE INDEX idx_organisations_invite_code ON organisations(invite_code);
CREATE INDEX idx_attendance_org_kind_time ON attendance(organisation_id, kind, timestamp);
CREATE INDEX idx_sessions_org_active ON sessions(organisation_id, is_active, start_time);
