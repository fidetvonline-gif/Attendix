# Attendix: Artificial Intelligence-Assisted Biometric Attendance System

Attendix verifies attendance with four signals together — who (WebAuthn
passkey on the member's own phone), where (300-metre GPS geofence), when /
which session (rotating 30-second code/QR), and how (hashed device signal
and timing patterns scored server-side). One product serves two interfaces,
selected by organisation type at setup.

## 1. Institution interface

Flow preserved from the original Attendix, upgraded with regulator data:
institution creates its account with its profile code (NBTE register code;
universities select by name from the NUC list and use its stable list id),
the institution name shows for confirmation, and duplicates are refused
server-side (unique profile code + regulator, migration 0004). Existing
institution accounts link their profile code once from the dashboard.
- Institution sign-up is visible on the homepage ("Register your
  institution" / "Institution sign-up"). Institutions find themselves by
  searching their name OR entering their NBTE/NUC profile code, and must
  register with an institution email ending in `.edu.ng`. A 6-digit code
  AND a single-use verification link (both expire in 30 minutes, hashed
  storage, 5 attempts, 60-second resend cooldown) are sent to that email;
  either completes verification, and sign-in is blocked until verified
  (migration `0006_email_verification.sql`; existing organisations are
  grandfathered verified). Company sign-up has no .edu.ng rule.
  Email delivery needs one provider configured (never faked):
  Cloudflare Email Service `EMAIL` send_email binding with an onboarded
  sending domain (Workers Free delivers only to verified destination
  addresses; arbitrary recipients need Workers Paid), or Resend via
  `RESEND_API_KEY` + `EMAIL_FROM` secrets with a verified sending domain.
  Until one is configured, sign-up reports `delivery: not_configured`.

Student registers once — search school name, click the institution (invite
code remains a secondary entry); if the institution has no Attendix account
yet, registration says so clearly. Institutions come from the
NBTE public register (all 3,668 institutions; accredited programmes
harvested for all 208 polytechnics, 5,166 programmes) or the NUC-approved
universities list, labelled by regulator. Approved departments are derived
by grouping the institution's accredited programmes; programme shows
accreditation status. Level depends on the programme: ND1/ND2, HND1/HND2,
100–500 Level for university degrees. Registered courses come from NBTE
Curriculum and Course Specifications where sourced (20 programmes, 742
courses in `public/data/nbte/curriculum.json`, source URL per programme;
plus 44 courses uploaded for Federal Polytechnic, Ukana only — ND Renewable
Energy Technology and six ND Public Administration additions — scoped by
NBTE profile code 100253 and never offered to other institutions);
otherwise institution courses with honest labelling — courses are never
invented. Curriculum selections find-or-create organisation course records
(code, credit units, source labelled) and real enrollments. One passkey
enrolment covers all courses; registration PDF; digital ID QR. Member
records store institution name/type/regulator (migration 0003; API falls
back gracefully until it is applied to live D1). Refresh NBTE data with
`node scripts/harvest-nbte.mjs` (sequential, delayed, cached in
`.nbte-cache/`, stops on 429; `--programmes=all` extends programme
coverage beyond polytechnics).

- Lecturer/admin: departments, staff accounts (admin/lecturer), courses
  CRUD with lecturer assignment, bulk course upload by CSV (department
  first, downloadable template, preview validation, duplicate course codes
  skipped, per-row created/skipped/failed report, audit entry), student management with course-enrollment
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
  digital ID, check-in/out with passkey + workplace geofence; server marks
  present/late against shift start + grace.
- Manager: live present/late/absent board (4-second polling), flagged
  check-in event review, attendance history + CSV, monthly payroll-ready
  summary (present/late/flagged days, check-outs, first-in/last-out) with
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
enrolment, session start/end, check-in/manual/review, report
generation/export, insight dismissal) with actor name, entity and readable
non-sensitive details — never passwords or secrets. `GET /api/audit`
supports `action` prefix, `q` search and `limit` (max 500); the Audit log
screen shows human-readable labels with category filter, search and refresh.

Deterministic anomaly detection flags same-device patterns across sessions,
possible proxy pairs, geofence-edge drift, sudden behaviour change and time
clustering. Alongside it, attendance analytics insights are computed from
whatever records exist (both interfaces): overall summary with status
breakdown, students/staff with low or strong attendance, courses/teams with
low turnout, late check-ins, flagged records awaiting review, stale open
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
- Database: D1 — organisations (institution|company, invite code,
  institution profile code + regulator, unique per institution), users,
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
  -> staff registration -> check-in/out -> monthly summary; SPA routes 200.
- Import conversion verified against the real export format and counts
  (51 rows, no foreign-key violations) without committing personal data.

## 6. Pending (Phase 3)

Create remote D1 + set `SESSION_SECRET` (optional `GEMINI_API_KEY`), deploy
Cloudflare preview, import the existing 51 rows, recreate lecturer
accounts and reassign courses, real-device passkey test on the preview
domain (re-enrol members if RP ID changes), Fidelis preview approval, then
merge and release as the new version over the existing subdomain with
rollback to the previous deployment available.

## Student register & course registration

- Staff dashboard has a **Manage Students** button; the Student Register
  (search + department/programme/level/session filters) gives per-student
  actions: **View ID & QR** (printable digital ID card with personal QR),
  **Manage courses** (see registered courses with status and credit units,
  drop one, drop all, assign another course from institution courses or the
  NBTE curriculum for the student's programme), **Edit** student details
  (name, matric, department, programme, level, session, semester,
  institution) and **Delete** (admin only, confirmed; hard delete cascades
  enrollments/attendance/passkey, audit entry remains).
- After student registration, curriculum courses are automatically
  registered as `pre_registered`. The student reviews them, can drop/add,
  then clicks **Register courses** to confirm for the semester (total
  credit units shown). Returning students manage this from
  Digital ID & course registration (invite/school code + matric number).
- **Carryover / borrowed courses:** the student chooses the previous
  level and semester (and session), sees that level/semester's NBTE
  curriculum courses for their programme, and adds selected courses marked
  `carryover` (or borrows an institution course, marked `borrowed`).
  Staff see the carryover flag in the Student Register.
- Enrollment status/source/level/semester/session live in migration
  `0005_course_registration.sql`; the API falls back gracefully until it
  is applied to the live D1 database. Every action is audit-logged
  (`enrollment.registered`, `enrollment.carryover_added`,
  `enrollment.dropped`, `enrollment.dropped_all`, `enrollment.added`).
- UI: Blue Theme design system (60-30-10) — exact CSS tokens in
  `src/index.css` (`--bg-canvas #F3F4F6`, `--bg-surface`, `--text-primary`,
  `--text-secondary`, `--border-subtle`, `--brand-primary #1D4ED8`,
  `--brand-hover`, `--brand-soft`, status present/late/absent tokens);
  components use token utilities only (no raw Tailwind palette colours or
  hardcoded hex, guarded by `tests/theme.test.mjs`). Anti-AI restraint:
  no gradients/glows, no pill badge, left-aligned plain hero, 1px borders,
  no glass/heavy shadows/excessive rounding; blue reserved for primary
  buttons, active states and links; status colours only on status badges.

## Menu & company parity (2026-12-29 tester pass)
Menus are workflow-ordered per interface (see README). Settings adds password change and admin organisation controls. The company flow mirrors the institution flow: bulk employee CSV upload, employee register actions (ID & QR, edit, manage teams, delete), manual check-in/out with reason for no-device/approved off-site, flag review, payroll summary, insights and audit. Blocked check-in attempts are recorded as evidence; members without a passkey are flagged for review, members with a passkey must verify it.

## Manual bypass + analysis (2026-12-29)
Three ways to be marked present: (1) own-device check-in (passkey +
geofence + rotating code), (2) lecturer/manager scans the member's personal
ID card QR with the camera on the live board (paste-code fallback;
`POST /api/attendance/manual-scan`, company `manual-clock-scan`; foreign-org
cards refused), (3) lecturer/manager manual bypass selecting the member
(`attendance/manual`, `attendance/manual-clock`). Ways 2-3 require a stated
preset reason (No device / phone; Injury / medical; Application or device
failure; Approved absence / off-site; ID card checked in hall; Other +
required detail), are recorded `manual` (never silently verified),
duplicate-guarded, shown with reason in history, and audit-logged with
`via` (card_scan/manual_bypass) + preset. Analysis page (`/app/analysis`,
menu after Insights) + `GET /api/analysis`: course/department or team/unit
at adjustable threshold (default 75%) with liable-to-fail and not-attending
lists, distribution, trend, manual-bypass reasons, deterministic advice for
staff and students, CSV/print. Flagged records are not counted as confirmed
attendance in analysis until reviewed.

## NBTE/NUC breakdown + check-in naming (2026-12-29)
Company attendance is "check in/out" everywhere user-facing (menu, pages,
insights, audit labels, methodology, docs); one public Check-in item with
Student/Staff tabs, `/clock-in` redirects to `/check-in?type=staff`.
Internal `clock_in`/`clock_out` kind values and `/api/clock` /
`manual-clock` endpoints remain for compatibility. Institution department
selects (course form, bulk upload, student register form/filters,
departments page, analysis) derive from the org's NBTE/NUC approved
programmes grouped into departments via profile code
(`loadOrgDepartments` + `mergeDepartmentOptions`), merged with org
departments and find-or-created on select/save; manual entry is a labelled
fallback. Course add/edit: Department → Programme → Level → Semester →
Session → "CODE — Title" curriculum picker (fills code/title/units) or
manual code+title together; `courseDisplayLabel` renders code+title
together across courses, sessions, history, reports, register and student
pages. Departments page lists the breakdown with programme counts and
one-click add. Company interface unchanged.

## Staff sidebar layout (2026-12-29)
Signed-in `/app/*` pages render in `StaffShell` (src/App.tsx): left
vertical sidebar on desktop (w-72, collapsible to w-20 icons, sticky
full-height, 1px border, no heavy shadow), logo + organisation name/type/
invite code at top, `staffNav` items vertical with icons (active =
brand-soft background + brand text, Flag review vs History distinguished
by query), account name/role/email, View public site and Logout at the
bottom. Mobile: sticky top bar with organisation name and hamburger
opening a left drawer (overlay, Escape/close, closes on navigation).
Public home/header remains the top horizontal menu (Register, Check-in,
Digital ID, Methodology, Help; Staff sign in + Set up your organisation).

## Super Admin (platform oversight + full management)
- A platform-level `super_admin` account oversees every organisation on
  Attendix (migration `0007_super_admin.sql`: separate `super_admins`
  table, not tied to one organisation; organisations gain a `suspended`
  flag). Public sign-up and staff creation can never grant this role.
- One-time creation: set the `SUPER_ADMIN_SETUP_TOKEN` secret in Cloudflare
  Pages (Settings → Variables and secrets, Production), redeploy, then open
  `/super/setup`, enter the token and choose the Super Admin password
  (owner email `fidetvonline@gmail.com`, or `SUPER_ADMIN_EMAIL` if set).
  Use a different password from the organisation admin account — at sign-in
  the password decides which account opens. Once created, setup refuses
  further attempts; remove/rotate the token secret afterwards. No password
  is seeded or committed anywhere.
- Dashboard at `/super` (vertical sidebar): Platform overview (organisations
  by type, verified/pending/suspended, users, students/employees, courses,
  sessions, attendance today/total, flagged/blocked/manual), Organisations
  (search/filter, detail, suspend/activate with reason — suspended users
  cannot sign in — manual verify / remove verification with reason, resend
  verification, delete organisation with typed-name confirmation), Users
  across organisations (edit name/email/role, reset password, delete),
  cross-platform Audit log, Platform health (email provider configured or
  not, database counts), Super Admin settings (own password change).
- **Manage organisation mode**: from Organisations, the Super Admin enters
  any institution/company and gets its full dashboard (dashboard, student/
  employee register, courses incl. bulk upload, sessions/live board, flag
  review, history, reports, insights, analysis, departments/units & staff,
  audit, settings) with full create/edit/delete access and a clear
  "Super Admin managing [organisation]" banner; Exit returns to `/super`.
  The session carries the selected organisation, so every API stays scoped
  to that organisation — nothing leaks across organisations, and org
  admins remain isolated (403 on Super Admin routes). Organisation
  settings in manage mode also expose Super Admin controls: institution
  email (.edu.ng), verified and suspended status.
- **Password reset**: Super Admin (platform Users, or Departments & staff
  inside manage mode) and organisation admins can reset any staff password.
  A temporary password is shown once to the admin and can optionally be
  emailed to the user (Resend/Cloudflare provider); migration
  `0008_password_reset.sql` adds `users.must_change_password` so the user
  must choose a new password at next sign-in (graceful before migration).
  Passwords are never logged; resets are audit-logged with target name/email.
- Every Super Admin action is audit-logged with the Super Admin as actor;
  organisation deletion writes a platform audit entry that survives the
  cascade delete.

## Profile pictures + organisation logo

- Upload a profile picture for the Super Admin account (Super Admin
  settings), staff users (own Settings; admins/Super Admin can set staff
  pictures), students/employees (register add/edit), and an organisation
  logo (Settings, admin only). Pictures show in sidebars/header, register,
  digital ID card, live boards, history and Super Admin lists, with
  initials fallback when none is set. Remove returns to initials.
- Free storage only: the browser resizes to at most 256×256 and compresses
  under ~60 KB (JPEG/PNG/WebP, drag & drop or phone camera), stored as a
  data URL in D1 — no R2 or paid service. The server re-validates type,
  magic bytes and size (`worker/lib/profile-image.js`); migration
  `0009_profile_pictures.sql` adds `users.avatar`, `super_admins.avatar`,
  `members.photo`, `organisations.logo` (graceful 503 before migration).
- `POST /api/profile-picture` targets `self`, `organisation`, `user`,
  `member`; cross-organisation access is refused and every update/removal
  is audit-logged (`profile_picture.updated` / `.removed`, no image data).
