# Attendix

Biometric attendance for institutions, companies, private-sector organisations
and government parastatals. Members sign in with a fingerprint/face passkey
(WebAuthn) on their own phone — no special device — inside a 300-metre
geofence, with rotating session codes, QR sign-in, and Artificial
Intelligence-assisted anomaly insights that flag possible proxy patterns for
human review. Insights never claim proof and never punish automatically;
the lecturer or manager decides.

One product, two interfaces: the organisation type chosen at setup
(`institution` or `company`) selects the flow, terminology, navigation and
reports — departments, course registration and course sessions for
institutions; units, teams/shifts and check-in/check-out for companies and
parastatals. The verification core (passkey + geofence + rotating code +
device signal + audit log) is shared.

## Interfaces (Phase 2, v2.0.0-beta.2)

Public/member screens (no staff account needed, organisation invite code):

- Home with institution and company entry points
- Organisation setup with type selection; staff sign-in with role-based,
  organisation-type-aware routing and guards. Institution accounts are
  created with the institution profile code (NBTE register code, e.g.
  Federal Polytechnic, Ukana = 100253; universities select by name from the
  NUC list, whose stable list id is their code in our dataset): the
  institution name/type/state shows for confirmation, and one Attendix
  organisation per profile code + regulator is enforced server-side
  (migration 0004 unique index) — duplicates are refused. Existing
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

- Student/staff self-registration, passkey enrolment, registration PDF.
  Student flow: search school name → click your institution (all 3,668 NBTE-register
  institutions plus NUC-approved universities, labelled by regulator) →
  approved department → approved programme (accreditation status shown) →
  level (ND1/ND2, HND1/HND2, or 100–500 Level for universities) → session →
  semester → registered courses from the NBTE curriculum where sourced
  (20 programmes; plus Federal Polytechnic, Ukana-only uploaded courses
  shown only to that institution), otherwise institution courses, honestly labelled.
  Curriculum courses create/find real course records and enrollments.
  If the institution has no Attendix account yet, registration explains
  that clearly and points to institution setup. Invite code remains as a
  secondary entry ("Have an invite code?").
  Data: `public/data/nbte/` + `public/data/nuc/`, refresh with
  `node scripts/harvest-nbte.mjs` (polite, cached, resumable)
- Student check-in: camera QR scan or session ID + rotating 6-digit code,
  passkey assertion, live geolocation, verified/flagged/blocked result with
  distance, risk score and reasons
- Staff check-in/out against assigned team/shift with late marking
- Digital ID card with personal QR and own attendance history
- Help page and a complete Methodology technical paper (`/methodology`,
  modelled on the version 1 scholarly layout): abstract, architecture
  diagram, WebAuthn/geofence/rotating-code equations, risk-scoring and
  anomaly-detection tables, NBTE/NUC data methodology, security, testing,
  Federal Polytechnic Ukana case study, limitations and references, with
  summary-card view, print view and `Attendix_Scientific_Methodology.pdf`
  download (existing html2canvas/jsPDF deps, lazy-loaded). Every claim
  matches the built system; a content test guards against invented results.

Institution staff screens: dashboard, departments & staff accounts, courses
CRUD plus bulk course upload (select department -> download CSV template
with department pre-filled -> upload filled CSV -> preview with per-row
validation -> import; duplicates by course_code within the institution are
skipped, a department column in the file is honoured find-or-create,
max 500 rows per import, audit-logged), students with course-enrollment management, session start from lecturer
location, live session board (4-second polling) with rotating QR/code, flag
review (accept/reject with note), three ways to be marked present (own-device
check-in, lecturer scans student ID card QR with camera, lecturer manual
bypass selecting the student — card scan and bypass require a stated preset
reason: No device / phone, Injury / medical, Application or device failure,
Approved absence / off-site, ID card checked in hall, Other + detail;
recorded manual, duplicate-guarded, audit-logged), absent list, attendance history with filters + CSV, course
attendance percentages, Artificial Intelligence insights, audit log.

Company/parastatal staff screens: dashboard, units & staff accounts,
teams/shifts CRUD with workplace location, employees with team assignment,
live present/late/absent board (4-second polling), flagged check-in event
review, attendance history + CSV, monthly payroll-ready summary + CSV,
insights, audit log. Company manual check-in mirrors this (manager card scan
or bypass with preset reason).

**Analysis** (menu, both interfaces): analyse a course/class or department
(company: team/shift or unit) at an adjustable threshold (default 75% exam
eligibility) — members, sessions/workdays held, average attendance,
present/late/absent/flagged/blocked/manual counts, distribution, trend,
students liable to fail (below threshold), students not attending (none
attended or absent last 3+), strong attenders, manual-bypass count with
reasons breakdown, deterministic staff + student advice (possible/review
wording, no proof/punishment), CSV export and print. API: `GET /api/analysis?scope=course|department|team|unit&id=&threshold=`.

Legacy routes (`/student/*`, `/lecturer/*`, `/admin/dashboard`) redirect to
the new screens. The legacy Supabase client layer and screens were removed;
every screen now reads/writes through `/api`.

## Stack (v2, Cloudflare)

- Frontend: React 19 + TypeScript + Vite, hosted on Cloudflare Pages
  (SPA fallback via `public/_redirects`)
- API: Cloudflare Workers via Pages Functions (`functions/api/[[path]].js`
  -> `worker/api.js`), all attendance rules enforced server-side
- Database: Cloudflare D1 (`migrations/0001_init.sql` …
  `migrations/0004_institution_profile.sql`)
- Auth: PBKDF2-hashed passwords + signed HttpOnly session cookie for
  admin/lecturer/manager; WebAuthn passkeys for members
  (`worker/lib/webauthn.js`, ES256/RS256 assertion verification)
- Insights: deterministic anomaly detection plus attendance analytics
  (summary, low/strong attendance, course/team turnout, trends, flagged
  queue, stale sessions, signal-coverage notes) computed from real records
  in `worker/lib/core.js`, with an optional Gemini narrative layer for
  anomaly summaries when `GEMINI_API_KEY` is set on the server. Without a
  key, insights still work and are labelled deterministic; model-worded
  summaries are labelled as such. Repeat views replace the previous
  undismissed set (no duplicate rows); dismissals are respected. No API
  secrets in the frontend bundle.

## Develop

```bash
npm install
cp .dev.vars.example .dev.vars   # set SESSION_SECRET
npm run build
npm run db:migrate:local
npm run dev:cloudflare           # Pages + API + local D1
npm test                         # unit + API integration tests (23)
npm run lint                     # typecheck
```

## Deploy (preview first, then production)

```bash
npx wrangler d1 create attendix          # paste the id into wrangler.toml
npm run db:migrate:remote
npx wrangler pages secret put SESSION_SECRET
# optional: npx wrangler pages secret put GEMINI_API_KEY
npm run build
npx wrangler pages deploy dist           # preview URL first
```

## Migrating existing data

Export the old tables (students, classes, sessions, attendance,
student_enrollments) as CSV or JSON, then:

```bash
node scripts/import-supabase.mjs <export-dir> <organisation-id> > import.sql
npx wrangler d1 execute attendix --remote --file=import.sql
```

IDs are preserved. The generated `import.sql` can contain personal records —
it is gitignored; never commit it. Lecturer passwords never export —
recreate lecturer accounts and reassign `courses.lecturer_id`. Passkey
credential IDs carry over, but members may need to re-enrol if the domain
(RP ID) changes. Import conversion was verified against the real export
(8 students, 8 classes, 12 sessions, 5 attendance, 18 enrollments; no
foreign-key violations) without committing the data.

## Status

Phase 1 (backend foundation) and Phase 2 (two-interface frontend wired to
`/api`) are built, tested and committed locally on the upgrade branch.
Nothing is pushed or deployed yet.

Honest pending items (Phase 3): create the remote D1 database and set
secrets, deploy a Cloudflare preview, import the existing 51 rows into the
preview/production organisation, recreate lecturer accounts, test passkey
enrolment/check-in on a real phone against the preview domain,
Fidelis tests the preview, and only on his approval merge to main and
release over the existing subdomain.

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
- Public menu: Register, Check-in (student/staff tabs), Digital ID, Methodology, Help (+ mobile menu, active states).
- Institution menu: Dashboard, Student Register, Courses, Sessions, Flag review, History, Course reports, Insights, Departments & staff, Audit log, Settings.
- Company menu: Dashboard, Employees, Teams & shifts, Live board, Flag review, History, Payroll summary, Insights, Units & staff, Audit log, Settings.
- Settings: account/invite/profile code, change password, admin organisation name/geofence/location.
- Company register now matches student register: bulk CSV employee upload (template/preview/dedupe/team auto-assign), unit/team filters, Manage teams (assign/remove all/reassign), ID & QR with team wording, manual check-in/out by manager with reason, team employee counts and unit link, department/unit editing.
- Tester fixes: no-passkey check-in recorded flagged (passkey-enrolled members must verify), blocked check-in attempts recorded as evidence, flagged check-in review accepts to present, duplicate records return calm messages (no technical errors).
- Check-in naming: company staff "check in/out" like students (no old clock wording
  wording user-facing). One public Check-in menu item with Student / Staff
  tabs (`/check-in?type=staff`); old `/clock-in` redirects there. Internal
  DB kind values (`clock_in`/`clock_out`) and API endpoints (`/api/clock`,
  `manual-clock`) stay stable for compatibility.
- NBTE/NUC breakdown everywhere department is needed (institution): course
  add/edit, bulk upload department select, student register form/filters,
  departments page, analysis department select — departments/programmes/
  levels/sessions derive from the institution's approved programmes by
  profile code, merged with org departments, find-or-create on select/save,
  labelled manual fallback. Course form flow: Department → Programme →
  Level → Semester → Session → course code + title together, picked from
  NBTE curriculum as "CODE — Title" (fills code/title/units) or entered
  together manually; courses display as "CODE — Title" everywhere.
  Departments page shows the breakdown with programme counts and one-click
  Add department. Company units/teams unchanged.
- Staff dashboard layout: normal vertical sidebar (desktop, collapsible to
  icons; logo + organisation at top, vertical icon menu with brand-soft
  active state, account + View public site + Logout at bottom) for both
  institution and company interfaces; mobile gets a top bar with hamburger
  drawer. Public pages keep the top horizontal header/menu. All staff pages
  render inside the sidebar layout with aligned content column.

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
