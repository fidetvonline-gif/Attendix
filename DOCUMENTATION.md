# Attendix: Biometric Attendance & Intelligent Analytics System

## 1. Overview
Attendix is a full-stack web application designed for modern educational institutions to manage attendance securely and intelligently. It leverages biometric authentication (WebAuthn) to eliminate proxy attendance and uses Gemini AI to provide predictive analytics on student success.

---

## 2. Core Features

### 🔐 Biometric Authentication
- **Fingerprint/FaceID Enrollment:** Students register their hardware-bound credentials during the first-time setup.
- **Secure Check-In:** Uses the WebAuthn API to verify identity locally on the device. No biometric data is ever stored on the server.
- **Anti-Proxy:** Since credentials are bound to the physical device and biometric scan, students cannot "sign in" for their peers.

### 📊 Intelligent Analytics (AI-Powered)
- **Predictive Success Modeling:** Analyzes attendance trends to predict the probability of student success.
- **Risk Categorization:** Automatically flags students as High, Medium, or Low risk based on engagement.
- **Actionable AI Advice:** Uses Gemini 3 Flash to generate specific intervention strategies for lecturers to help struggling students.

### ⚡ Real-Time Monitoring
- **Live Session Tracking:** Lecturers see check-ins as they happen via Supabase Realtime (PostgreSQL changes).
- **Instant Feedback:** Students receive immediate confirmation upon successful biometric verification.

### 📋 Management Tools
- **Class Management:** Create, edit, and delete classes.
- **Attendance History:** Advanced filtering (Department, Date Range) with one-click CSV export.
- **Student ID Cards:** Digital ID cards with embedded QR codes and real-time attendance tracking.
- **Multi-Course Enrollment:** Unified biometric registration allowing students to link their identity to all enrolled courses.
- **Enrollment Documents:** Automatic PDF generation on registration for verifiable physical proof.
- **Administrative Overrides:** Lecturers can manually adjust student course lists to correct enrollment errors.

---

## 3. User Roles

### 🎓 Students
- Register biometric credentials once for multiple courses.
- Check-in to active sessions for any enrolled course.
- View and download digital Student ID cards.
- Automated PDF enrollment certificate download.

### 👨‍🏫 Lecturers
- Manage their own classes and start/stop live sessions.
- Dashboard with real-time session counters and predictive charts.
- AI-powered predictive analytics for student success.
- Manual override for student course registration.
- Export attendance data with granular filters.

### 🛠️ Administrators
- Full oversight of all classes in the system.
- Manage lecturers and student records.
- Access global attendance history.

---

## 4. Technical Architecture

### Frontend
- **Framework:** React 19 with Vite.
- **Styling:** Tailwind CSS with Shadcn UI components.
- **Icons:** Lucide React.
- **Animations:** Motion (formerly Framer Motion).
- **Charts:** Recharts for data visualization.
- **Documentation:** jsPDF and jsPDF-AutoTable for automated report generation.

### Backend & Database
- **Database:** Supabase (PostgreSQL).
- **Authentication:** Supabase Auth (Email/Password for Lecturers, WebAuthn for Students).
- **Real-time:** Supabase Realtime for live attendance updates.

### AI Integration
- **Model:** Gemini 3 Flash via `@google/genai` SDK.
- **Purpose:** Analyzing attendance patterns and generating natural language predictions and advice.

---

## 5. Security & Privacy
- **WebAuthn:** The gold standard for web security. Actual biometric data (fingerprints) stays on the student's device secure enclave.
- **Admin Controls:** Restricted access to sensitive management features based on user metadata and email verification.

---

## 6. Setup Instructions
1. **Environment Variables:**
   - `VITE_SUPABASE_URL`: Your Supabase project URL.
   - `VITE_SUPABASE_ANON_KEY`: Your Supabase anonymous key.
   - `GEMINI_API_KEY`: Your Gemini API key.
2. **Database:** Run the provided migrations to set up `students`, `classes`, `sessions`, and `attendance` tables.
3. **Deployment:** Compatible with any modern static hosting (Vercel, Netlify, Cloud Run).

---
*Built with ❤️ by Fidetvmedia Studio*

---

## 7. Version 2 — Cloudflare Upgrade (Phase 1, 2026-12-29)

Attendix is moving from Supabase/Vercel to Cloudflare: Pages hosting,
Workers API (Pages Functions at `/api/*`), and a D1 database. One product,
two interfaces — organisation type `institution` (departments, course
registration, course sessions, matric numbers) or `company` (units,
teams/shifts, clock-in/out with late marking, staff IDs, payroll-ready CSV).

Built and tested in Phase 1:
- D1 schema (`migrations/0001_init.sql`): organisations, users, members
  (students/employees unified), departments, courses, enrollments, teams,
  team_members, sessions, attendance (verified/flagged/blocked/manual/
  present/late + risk score + reasons), WebAuthn credentials/challenges,
  audit log, AI insights. Exported Supabase UUIDs import unchanged via
  `scripts/import-supabase.mjs`.
- Server-side enforcement of every rule (the old database had row-level
  security disabled on most tables): enrollment/shift membership, 300 m
  geofence plus GPS-accuracy tolerance, rotating 30-second session codes,
  duplicate prevention, same-device/burst/new-device risk scoring,
  manual override with required reason, flag review, audit log.
- Auth: PBKDF2 password hashing, signed HttpOnly session cookie, role
  checks on every route. No API secrets in the frontend bundle.
- WebAuthn: registration parsing (COSE -> JWK) and ES256/RS256 assertion
  verification with challenge, origin, RP-ID and sign-counter checks.
  Attestation statement verification beyond `none`/`packed` parsing is not
  performed; every assertion is verified cryptographically.
- Artificial Intelligence insights: deterministic anomaly detection
  (same-device multiple members, possible proxy pairs, geofence-edge drift,
  sudden behaviour change, time clustering) with cited evidence and
  possible/review wording. Optional Gemini narrative wording only when a
  server-side key is configured; otherwise deterministic text, labelled
  `modelGenerated: false`. No automatic punishment.
- Tests: 20 unit/integration tests (geofence, rule engine, anomaly rules,
  auth/session, rotating codes, WebAuthn assertion, full API flows against
  the real migration). Local Cloudflare Pages + D1 smoke test passed.

Pending (Phase 2): migrate existing screens to `/api`, company-interface
screens, organisation setup UI, live board polling (replacing realtime),
data import of the existing 51 rows, Cloudflare preview deploy, then
Fidelis's approval before replacing the original release.
