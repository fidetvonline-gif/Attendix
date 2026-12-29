# Attendix: Artificial Intelligence-Assisted Biometric Attendance System

Attendix verifies attendance with four signals together — who (WebAuthn
passkey on the member's own phone), where (300-metre GPS geofence), when /
which session (rotating 30-second code/QR), and how (hashed device signal
and timing patterns scored server-side). One product serves two interfaces,
selected by organisation type at setup.

## 1. Institution interface

Flow preserved from the original Attendix: student registers once (name,
matric number, department, session year, semester, programme, level) and
selects registered courses; one passkey enrolment covers all courses;
registration PDF download; digital ID card with personal QR.

- Lecturer/admin: departments, staff accounts (admin/lecturer), courses
  CRUD with lecturer assignment, student management with course-enrollment
  editing, attendance history with department/status/date/search filters
  and CSV export, course attendance percentages (below 75% highlighted).
- Sessions: lecturer starts from the venue (location anchors the 300 m
  geofence), rotating QR + 6-digit code with countdown, live board polling
  every 4 seconds (verified/flagged/blocked/manual/absent), flag review
  accept/reject with note, manual/personal-QR sign-in requiring lecturer
  confirmation and a reason (recorded manual/flagged, never silently
  verified), end session, session report.
- Student check-in: camera QR scan or session ID + code, passkey assertion,
  geolocation; result shows decision, distance, risk score and reasons.
  Only enrolled students can sign in; duplicate, expired-code and
  outside-geofence attempts are blocked and kept as evidence.

## 2. Company / private-sector / government-parastatal interface

- HR/admin: units/departments, staff accounts (admin/manager), teams/shifts
  CRUD (shift start/end, grace minutes, workplace location, 300 m radius),
  employee management with team assignment.
- Employee: self-registration with staff ID and team, passkey enrolment,
  digital ID, clock-in/out with passkey + workplace geofence; server marks
  present/late against shift start + grace.
- Manager: live present/late/absent board (4-second polling), flagged
  clock-event review, attendance history + CSV, monthly payroll-ready
  summary (present/late/flagged days, clock-outs, first-in/last-out) with
  CSV export.

## 3. Verification and Artificial Intelligence insights

Hard rules block: expired/invalid code, session not live, outside
300 m + GPS-accuracy tolerance, not enrolled/assigned, duplicate sign-in.
Soft signals add risk: same device for another member, passkey not
verified, new device, weak GPS, burst pattern. Score 40+ is flagged for
human review. Every attempt is stored with reasons and audit-logged;
manual overrides require a reason. The audit log records every meaningful
state change (organisation creation, staff sign-in success/failure and
sign-out, department/course/team/member/staff-account create-update-delete,
enrollment and team assignment, public self-registration, passkey
enrolment, session start/end, check-in/clock/manual/review, report
generation/export, insight dismissal) with actor name, entity and readable
non-sensitive details — never passwords or secrets. `GET /api/audit`
supports `action` prefix, `q` search and `limit` (max 500); the Audit log
screen shows human-readable labels with category filter, search and refresh.

Deterministic anomaly detection flags same-device patterns across sessions,
possible proxy pairs, geofence-edge drift, sudden behaviour change and time
clustering. Alongside it, attendance analytics insights are computed from
whatever records exist (both interfaces): overall summary with status
breakdown, students/staff with low or strong attendance, courses/teams with
low turnout, late clock-ins, flagged records awaiting review, stale open
sessions, recent-activity trend, and honest signal-coverage notes when
records are manual or lack device/passkey signals. With no data, one
not-enough-data insight explains what will appear. Each insight cites
evidence records/counts, uses possible/review wording, links to flagged
records, and can be dismissed with an audit-logged note; repeat views
replace the previous undismissed set instead of duplicating rows, and
dismissed insights do not immediately reappear. An optional server-side
Gemini key rewords anomaly summaries only; the UI labels deterministic vs
model-worded text. Insights never prove cheating and never punish
automatically — the lecturer/manager decides.

WebAuthn: registration parsing (COSE -> JWK) and ES256/RS256 assertion
verification with challenge, origin, RP-ID hash and sign-counter checks.
Attestation-statement verification beyond `none`/`packed` parsing is not
performed; every assertion is verified cryptographically. Real-phone
testing still needs the preview domain (Phase 3).

## 4. Architecture (Cloudflare)

- Frontend: React 19 + TypeScript + Vite on Cloudflare Pages; SPA fallback;
  legacy routes redirect to the new screens.
- API: Workers via Pages Functions at `/api/*`; every rule enforced
  server-side (the previous database had row-level security disabled on
  most tables). PBKDF2 password hashing, signed HttpOnly session cookie,
  role checks on every staff route, organisation invite codes for member
  entry, no secrets in the frontend bundle.
- Database: D1 — organisations (institution|company, invite code), users,
  members (students/employees unified), departments, courses, enrollments,
  teams, team_members, sessions, attendance
  (verified/flagged/blocked/manual/present/late + risk + reasons),
  WebAuthn credentials/challenges, audit log, AI insights. Exported legacy
  UUIDs import unchanged via `scripts/import-supabase.mjs`; generated
  import SQL is gitignored because it can contain personal records.

## 5. Verification status

- Tests: 23 unit/integration tests (geofence, rule engine, anomaly rules,
  auth/session, rotating codes, WebAuthn assertion, institution and company
  API flows, public invite registration, dashboard/boards/reports) against
  the real migrations.
- Build and typecheck pass. Local Cloudflare Pages + D1 smoke test passed:
  institution setup -> course -> student self-registration -> session ->
  flagged check-in (no passkey) -> board/dashboard; company setup -> team
  -> staff registration -> clock-in/out -> monthly summary; SPA routes 200.
- Import conversion verified against the real export format and counts
  (51 rows, no foreign-key violations) without committing personal data.

## 6. Pending (Phase 3)

Create remote D1 + set `SESSION_SECRET` (optional `GEMINI_API_KEY`), deploy
Cloudflare preview, import the existing 51 rows, recreate lecturer
accounts and reassign courses, real-device passkey test on the preview
domain (re-enrol members if RP ID changes), Fidelis preview approval, then
merge and release as the new version over the existing subdomain with
rollback to the previous deployment available.
