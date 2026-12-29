# Attendix

Biometric attendance for institutions, companies, private-sector organisations
and government parastatals. Members sign in with a fingerprint/face passkey
(WebAuthn) on their own phone — no special device — inside a 300-metre
geofence, with rotating session codes, QR sign-in, and Artificial
Intelligence-assisted anomaly insights that flag possible proxy patterns for
human review. Insights never claim proof and never punish automatically;
the lecturer or manager decides.

One product, two interfaces: the organisation type chosen at setup
(`institution` or `company`) selects the flow — departments, course
registration and course sessions for institutions; units, teams/shifts and
clock-in/clock-out for companies and parastatals. The verification core
(passkey + geofence + rotating code + device signal + audit log) is shared.

## Stack (v2, Cloudflare)

- Frontend: React 19 + TypeScript + Vite, hosted on Cloudflare Pages
  (SPA fallback via `public/_redirects`)
- API: Cloudflare Workers via Pages Functions (`functions/api/[[path]].js`
  -> `worker/api.js`), all attendance rules enforced server-side
- Database: Cloudflare D1 (`migrations/0001_init.sql`)
- Auth: PBKDF2-hashed passwords + signed session cookie for
  admin/lecturer/manager; WebAuthn passkeys for members
  (`worker/lib/webauthn.js`, ES256/RS256 assertion verification)
- Insights: deterministic anomaly detection (`worker/lib/core.js`) with an
  optional Gemini narrative layer when `GEMINI_API_KEY` is set on the
  server. Without a key, insights still work and are labelled
  `modelGenerated: false`.

## Develop

```bash
npm install
cp .dev.vars.example .dev.vars   # set SESSION_SECRET
npm run build
npm run db:migrate:local
npm run dev:cloudflare           # Pages + API + local D1
npm test                         # unit + API integration tests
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

IDs are preserved. Lecturer passwords never export — recreate lecturer
accounts and reassign `courses.lecturer_id`. Passkey credential IDs carry
over, but members may need to re-enrol if the domain (RP ID) changes.

## Status

Phase 1 (backend foundation) is built and tested: D1 schema, Workers API,
two-interface data model, 300 m geofence, rotating codes, anomaly insights,
WebAuthn registration/assertion verification, CSV reports, import script.

Phase 2 pending: migrating the existing screens from the legacy data layer
to `/api` (see `src/lib/api.ts`), the company-interface screens, organisation
setup UI, live board polling, and the Cloudflare preview deploy. Until then
the legacy screens still read through the previous backend and the new API
runs alongside them.
