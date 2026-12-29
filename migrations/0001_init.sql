-- Attendix Cloudflare D1 schema (Phase 1)
-- One product, two interfaces: organisations.type selects institution|company.
-- IDs are TEXT so exported Supabase UUIDs import unchanged.
PRAGMA foreign_keys = ON;

CREATE TABLE organisations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('institution','company')),
  latitude REAL, longitude REAL,
  radius_m INTEGER NOT NULL DEFAULT 300,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  organisation_id TEXT NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  password_hash TEXT NOT NULL,          -- pbkdf2$iterations$saltB64$hashB64
  role TEXT NOT NULL CHECK (role IN ('admin','lecturer','manager','member')),
  legacy_auth_id TEXT,                  -- Supabase auth.users id, for import mapping
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (organisation_id, email)
);
CREATE INDEX idx_users_org ON users(organisation_id);
CREATE INDEX idx_users_legacy ON users(legacy_auth_id);

CREATE TABLE departments (
  id TEXT PRIMARY KEY,
  organisation_id TEXT NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'department',  -- department|unit|branch|faculty
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (organisation_id, name)
);

-- Students and employees unified. Institution fields and company fields coexist;
-- the organisation type decides which the interface shows.
CREATE TABLE members (
  id TEXT PRIMARY KEY,                  -- Supabase students.id imports unchanged
  organisation_id TEXT NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  department_id TEXT REFERENCES departments(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  external_id TEXT NOT NULL,            -- matric number OR staff ID
  department_name TEXT,                 -- legacy free-text department (import)
  programme TEXT, year_of_study TEXT,
  session_year TEXT, semester TEXT, semester_year TEXT,
  credential_id TEXT UNIQUE,            -- WebAuthn credential id (base64url)
  device_signal_hash TEXT,              -- hash only, never raw fingerprint
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','left')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (organisation_id, external_id)
);
CREATE INDEX idx_members_org ON members(organisation_id);
CREATE INDEX idx_members_department ON members(department_id);

CREATE TABLE courses (
  id TEXT PRIMARY KEY,                  -- Supabase classes.id imports unchanged
  organisation_id TEXT NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  department_id TEXT REFERENCES departments(id) ON DELETE SET NULL,
  lecturer_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  course_name TEXT NOT NULL,
  department_name TEXT,
  session_year TEXT, semester TEXT, programme TEXT, year_of_study TEXT,
  session_year_start TEXT, session_year_end TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_courses_org ON courses(organisation_id);
CREATE INDEX idx_courses_lecturer ON courses(lecturer_id);

CREATE TABLE enrollments (
  id TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (member_id, course_id)
);

CREATE TABLE teams (
  id TEXT PRIMARY KEY,
  organisation_id TEXT NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  department_id TEXT REFERENCES departments(id) ON DELETE SET NULL,
  manager_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  shift_start TEXT,                     -- 'HH:MM' local
  shift_end TEXT,
  grace_minutes INTEGER NOT NULL DEFAULT 10,
  latitude REAL, longitude REAL, radius_m INTEGER NOT NULL DEFAULT 300,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE team_members (
  id TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (member_id, team_id)
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,                  -- Supabase sessions.id imports unchanged
  organisation_id TEXT REFERENCES organisations(id) ON DELETE CASCADE,
  course_id TEXT REFERENCES courses(id) ON DELETE CASCADE,
  team_id TEXT REFERENCES teams(id) ON DELETE CASCADE,
  host_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  title TEXT,
  start_time TEXT NOT NULL DEFAULT (datetime('now')),
  end_time TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  latitude REAL, longitude REAL, location_accuracy REAL,
  radius_m INTEGER NOT NULL DEFAULT 300,
  code_secret TEXT,                     -- rotating-code HMAC secret, server only
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_sessions_course ON sessions(course_id);
CREATE INDEX idx_sessions_active ON sessions(is_active);

CREATE TABLE attendance (
  id TEXT PRIMARY KEY,                  -- Supabase attendance.id imports unchanged
  organisation_id TEXT REFERENCES organisations(id) ON DELETE CASCADE,
  session_id TEXT REFERENCES sessions(id) ON DELETE CASCADE,
  team_id TEXT REFERENCES teams(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'session' CHECK (kind IN ('session','clock_in','clock_out')),
  status TEXT NOT NULL DEFAULT 'verified'
    CHECK (status IN ('verified','flagged','blocked','manual','present','late')),
  risk_score INTEGER NOT NULL DEFAULT 0,
  reasons TEXT,                         -- JSON array of plain-language reasons
  timestamp TEXT NOT NULL DEFAULT (datetime('now')),
  latitude REAL, longitude REAL, location_accuracy REAL,
  distance_m REAL,
  device_signal_hash TEXT,
  passkey_verified INTEGER NOT NULL DEFAULT 0,
  is_manual_override INTEGER NOT NULL DEFAULT 0,
  override_reason TEXT, override_note TEXT,
  reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  review_decision TEXT, review_note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- One session sign-in per member (blocked attempts are kept as evidence rows
-- with kind='session' too, so uniqueness is enforced in the API decision
-- logic for verified/flagged/manual rows, not by a blanket DB constraint).
CREATE INDEX idx_attendance_session ON attendance(session_id);
CREATE INDEX idx_attendance_member ON attendance(member_id, timestamp);
CREATE INDEX idx_attendance_device ON attendance(device_signal_hash, timestamp);
CREATE INDEX idx_attendance_org_time ON attendance(organisation_id, timestamp);

CREATE TABLE webauthn_credentials (
  id TEXT PRIMARY KEY,                  -- credential id, base64url
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  public_key_jwk TEXT NOT NULL,         -- JSON JWK extracted from COSE key
  sign_count INTEGER NOT NULL DEFAULT 0,
  transports TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE webauthn_challenges (
  id TEXT PRIMARY KEY,
  member_id TEXT REFERENCES members(id) ON DELETE CASCADE,
  challenge TEXT NOT NULL,              -- base64url
  purpose TEXT NOT NULL CHECK (purpose IN ('register','authenticate')),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE audit_log (
  id TEXT PRIMARY KEY,
  organisation_id TEXT REFERENCES organisations(id) ON DELETE CASCADE,
  actor_id TEXT,
  action TEXT NOT NULL,
  entity_type TEXT, entity_id TEXT,
  details TEXT,                         -- JSON
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_audit_org_time ON audit_log(organisation_id, created_at);

CREATE TABLE ai_insights (
  id TEXT PRIMARY KEY,
  organisation_id TEXT NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('info','review','urgent')),
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  evidence TEXT NOT NULL,               -- JSON: attendance/member/session ids cited
  model_generated INTEGER NOT NULL DEFAULT 0,
  dismissed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  dismiss_note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_insights_org ON ai_insights(organisation_id, created_at);
