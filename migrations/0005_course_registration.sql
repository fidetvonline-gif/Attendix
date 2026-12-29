-- Course registration management: pre-registered -> registered confirmation,
-- carryover/borrowed courses from a previous level/semester, source + units context.
ALTER TABLE enrollments ADD COLUMN status TEXT NOT NULL DEFAULT 'registered'
  CHECK (status IN ('pre_registered','registered','carryover','borrowed'));
ALTER TABLE enrollments ADD COLUMN source TEXT;        -- NBTE curriculum | institution | staff-assigned | student
ALTER TABLE enrollments ADD COLUMN level TEXT;         -- level the course belongs to (carryover origin)
ALTER TABLE enrollments ADD COLUMN semester TEXT;
ALTER TABLE enrollments ADD COLUMN session_year TEXT;
ALTER TABLE enrollments ADD COLUMN registered_at TEXT;
CREATE INDEX idx_enrollments_member_status ON enrollments(member_id, status);
