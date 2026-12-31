// Attendix Workers API — all business rules enforced server-side.
// Runs as a Cloudflare Pages Function at /api/* (see functions/api/[[path]].js)
// with a D1 binding named DB. Env: SESSION_SECRET (required),
// GEMINI_API_KEY (optional narrative layer), RP_ID (optional, defaults to host).
import {
  hashPassword, verifyPassword, signSession, verifySession,
  sessionCookie, clearSessionCookie, readSessionCookie,
  rotatingCode, isCodeValid, sha256Hex, randomId, b64url,
} from './lib/auth.js';
import {
  DEFAULT_RADIUS_M, haversineMeters, evaluateAttempt, clockInStatus, lagosDateString, lagosDateOfTimestamp,
  detectAnomalies, buildAnalyticsInsights, toCsv,
  resolveBypassReason, parseMemberQr, buildAnalysis,
} from './lib/core.js';
import { verifyRegistration, verifyAssertion } from './lib/webauthn.js';
import {
  validateCourseRows, existingCourseCodes, MAX_BULK_COURSE_ROWS,
} from './lib/course-import.js';
import {
  isEduNgEmail, generateVerificationCode, generateVerificationToken, sendVerificationEmail,
  sendPasswordResetEmail, emailProviderConfigured,
  VERIFICATION_TTL_MINUTES, VERIFICATION_MAX_ATTEMPTS,
  VERIFICATION_RESEND_COOLDOWN_SECONDS,
} from './lib/email.js';
import { validateProfileImage } from './lib/profile-image.js';
import { filterScopedCurriculumCourses } from './lib/nbte.js';

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
const fail = (status, error) => json({ error }, status);
// course_code/credit_units arrived in migration 0003; fall back gracefully before it.
const stripCourseCode = (sql) => sql.replace(/,c\.course_code/g, '').replace(/course_code,credit_units,/g, '');
async function allWithCourseCode(db, sql, ...params) {
  try { return await db.prepare(sql).bind(...params).all(); }
  catch { return db.prepare(stripCourseCode(sql)).bind(...params).all(); }
}
async function firstWithCourseCode(db, sql, ...params) {
  try { return await db.prepare(sql).bind(...params).first(); }
  catch { return db.prepare(stripCourseCode(sql)).bind(...params).first(); }
}

/** Validate/normalise a team/shift payload. Empty-string ids from forms
 *  become NULL; returns { error } or clean fields (undefined = untouched). */
function readTeam(body, { partial = false } = {}) {
  const out = {};
  const time = (v) => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
  if (!partial || body.name !== undefined) {
    out.name = String(body.name ?? '').trim();
    if (!out.name) return { error: 'Team / shift name is required' };
  }
  for (const [key, col] of [['shiftStart', 'shift_start'], ['shiftEnd', 'shift_end']]) {
    if (body[key] !== undefined) {
      if (body[key] && !time(body[key])) return { error: 'Shift times must look like 08:00' };
      out[col] = body[key] || null;
    }
  }
  if (body.graceMinutes !== undefined) {
    const g = Number(body.graceMinutes);
    if (!Number.isInteger(g) || g < 0 || g > 720) return { error: 'Grace minutes must be between 0 and 720' };
    out.grace_minutes = g;
  }
  if (body.radiusM !== undefined) {
    const r = Number(body.radiusM);
    if (!Number.isFinite(r) || r < 50 || r > 2000) return { error: 'Geofence radius must be between 50 and 2000 metres' };
    out.radius_m = Math.round(r);
  }
  const hasLat = body.latitude !== undefined && body.latitude !== '' && body.latitude !== null;
  const hasLng = body.longitude !== undefined && body.longitude !== '' && body.longitude !== null;
  if (hasLat !== hasLng) return { error: 'Workplace location needs both latitude and longitude — use “Use workplace location”' };
  if (hasLat) {
    const lat = Number(body.latitude); const lng = Number(body.longitude);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
      return { error: 'Workplace location is not valid' };
    }
    out.latitude = lat; out.longitude = lng;
  } else if (body.latitude !== undefined || body.longitude !== undefined) {
    out.latitude = null; out.longitude = null;
  }
  if (body.departmentId !== undefined) out.department_id = body.departmentId || null;
  if (body.managerId !== undefined) out.manager_id = body.managerId || null;
  return { fields: out };
}

export async function handleApi(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api\/?/, '');
  const segments = path.split('/').filter(Boolean);
  const method = request.method;
  const db = env.DB;
  if (!db) return fail(500, 'Database binding DB is not configured');
  if (!env.SESSION_SECRET) return fail(500, 'SESSION_SECRET is not configured');

  const body = method === 'GET' ? {} : await request.json().catch(() => ({}));
  const auth = await verifySession(readSessionCookie(request), env.SESSION_SECRET);
  // Super Admin "manage organisation" mode: the session carries the
  // selected organisationId with role super_admin (see
  // POST /super/organisations/:id/manage). In that mode the Super Admin
  // passes every organisation role check for THAT organisation only —
  // all org queries stay scoped to auth.organisationId, so nothing
  // leaks across organisations. Without a selected organisation the
  // Super Admin passes only super_admin checks.
  const superManaging = auth?.role === 'super_admin' && Boolean(auth.organisationId);
  // users(id) FK columns (session host, reviewer, insight dismisser):
  // Super Admin is not a users row, so store NULL there (audit keeps actor).
  const actorUserId = auth?.role === 'super_admin' ? null : (auth?.sub ?? null);
  const requireRole = (...roles) => {
    if (!auth) return fail(401, 'Sign in required');
    if (!roles.length) return null;
    if (roles.includes(auth.role)) return null;
    if (superManaging && roles.some((r) => ['admin', 'lecturer', 'manager'].includes(r))) return null;
    return fail(403, 'Not allowed for your role');
  };
  // Audit every meaningful state change. Details carry names/titles/codes
  // for readability — never passwords, secrets or tokens. Audit failures
  // must never break the main action, hence the catch.
  const audit = (action, entityType, entityId, details, opts = {}) =>
    db.prepare('INSERT INTO audit_log (id, organisation_id, actor_id, action, entity_type, entity_id, details) VALUES (?,?,?,?,?,?,?)')
      .bind(randomId(),
        opts.organisationId ?? auth?.organisationId ?? body.organisationId ?? null,
        opts.actorId !== undefined ? opts.actorId : (auth?.sub ?? null),
        action, entityType, entityId,
        JSON.stringify(auth?.role === 'super_admin'
          ? { ...(details ?? {}), actorRole: 'super_admin', ...(superManaging ? { via: 'super_admin_manage' } : {}) }
          : (details ?? {}))).run().catch(() => {});

  try {
    // ---------- health ----------
    if (path === 'health' && method === 'GET') return json({ ok: true, service: 'attendix-api' });

    // ---------- organisation setup (chooses the interface) ----------
    // Institution accounts are created with the institution profile code
    // (NBTE register code, or stable NUC list id for universities). One
    // Attendix organisation per profile code + regulator: no duplicates.
    if (path === 'organisations' && method === 'POST') {
      const { type, admin, latitude, longitude, radiusM } = body;
      const profile = type === 'institution' ? readProfile(body) : null;
      if (profile?.error) return fail(400, profile.error);
      const name = String(body.name || profile?.institutionName || '').trim();
      if (!name || !['institution', 'company'].includes(type)) return fail(400, 'name and type (institution|company) required');
      if (!admin?.name || !admin?.email || !admin?.password) return fail(400, 'admin name, email and password required');
      const adminEmail = String(admin.email).trim().toLowerCase();
      if (type === 'institution' && !isEduNgEmail(adminEmail)) {
        return fail(400, 'Institution sign-up requires your institution email address ending in .edu.ng (for example admin@yourinstitution.edu.ng). Personal emails such as Gmail cannot register an institution.');
      }
      let profileLinked = false;
      if (profile) {
        const existing = await orgByProfile(db, profile.regulator, profile.code);
        if (existing === 'unmigrated') {
          // Migration 0004 not applied yet: create the account, profile
          // linking completes once the migration lands (admin can link).
        } else if (existing) {
          return fail(409, `${existing.name} already has an Attendix account for profile code ${profile.code}. Sign in as its admin, or ask the institution admin for access — duplicate institution accounts are not created.`);
        } else profileLinked = true;
      }
      const orgId = randomId();
      const adminId = randomId();
      const inviteCode = makeInviteCode(name);
      const insertUser = db.prepare('INSERT INTO users (id,organisation_id,name,email,password_hash,role) VALUES (?,?,?,?,?,?)')
        .bind(adminId, orgId, admin.name, adminEmail, await hashPassword(admin.password), 'admin');
      // Institution accounts start unverified (migration 0006); existing
      // organisations are grandfathered verified by the column default.
      // Pre-migration the insert falls back and verification is reported
      // as pending_migration instead of locking the admin out.
      let verificationMigrated = true;
      const orgInsert = (withVerification) => profileLinked
        ? db.prepare(`INSERT INTO organisations (id,name,type,latitude,longitude,radius_m,invite_code,
            profile_code,profile_regulator,institution_type,institution_state,institution_ownership${withVerification ? ',email_verified,institution_email' : ''})
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?${withVerification ? ',?,?' : ''})`)
          .bind(orgId, name, type, latitude ?? null, longitude ?? null, radiusM ?? DEFAULT_RADIUS_M, inviteCode,
            profile.code, profile.regulator, profile.institutionType, profile.institutionState, profile.institutionOwnership,
            ...(withVerification ? [type === 'institution' ? 0 : 1, type === 'institution' ? adminEmail : null] : []))
        : db.prepare(`INSERT INTO organisations (id,name,type,latitude,longitude,radius_m,invite_code${withVerification ? ',email_verified,institution_email' : ''}) VALUES (?,?,?,?,?,?,?${withVerification ? ',?,?' : ''})`)
          .bind(orgId, name, type, latitude ?? null, longitude ?? null, radiusM ?? DEFAULT_RADIUS_M, inviteCode,
            ...(withVerification ? [type === 'institution' ? 0 : 1, type === 'institution' ? adminEmail : null] : []));
      try {
        try {
          await db.batch([orgInsert(true), insertUser]);
        } catch (err) {
          if (!/no such column|has no column/i.test(err.message ?? '')) throw err;
          verificationMigrated = false;
          await db.batch([orgInsert(false), insertUser]);
        }
      } catch (err) {
        if (/unique|constraint/i.test(err.message ?? '')) {
          return fail(409, 'This institution profile code already has an Attendix account. Sign in as its admin — duplicate institution accounts are not created.');
        }
        throw err;
      }
      await audit('organisation.created', 'organisation', orgId,
        { name, type, inviteCode, adminName: admin.name, adminEmail,
          profileCode: profile?.code ?? null, profileRegulator: profile?.regulator ?? null, profileLinked },
        { organisationId: orgId, actorId: adminId });
      const organisation = { id: orgId, name, type, invite_code: inviteCode,
        profile_code: profileLinked ? profile.code : null,
        profile_regulator: profileLinked ? profile.regulator : null,
        institution_type: profile?.institutionType ?? null,
        institution_state: profile?.institutionState ?? null,
        email_verified: type === 'institution' && verificationMigrated ? 0 : 1,
        institution_email: type === 'institution' ? adminEmail : null };
      if (type === 'institution' && verificationMigrated) {
        // Pending verification: send the 6-digit code, no session yet.
        // Sign-in stays blocked until the .edu.ng email is verified.
        const sent = await issueVerificationCode(db, env, audit,
          { orgId, userId: adminId, email: adminEmail, organisationName: name, origin: url.origin });
        return json({ organisation, user: { id: adminId, name: admin.name, role: 'admin' },
          profileLinked: profile ? profileLinked : undefined,
          emailVerification: { required: true, email: adminEmail, delivery: sent.delivery,
            provider: sent.provider, expiresMinutes: VERIFICATION_TTL_MINUTES } }, 201);
      }
      const token = await signSession({ sub: adminId, organisationId: orgId, role: 'admin', name: admin.name }, env.SESSION_SECRET);
      return json({ organisation,
        user: { id: adminId, name: admin.name, role: 'admin' },
        profileLinked: profile ? profileLinked : undefined,
        ...(type === 'institution'
          ? { emailVerification: { required: false, email: adminEmail, delivery: 'pending_migration', provider: null, expiresMinutes: VERIFICATION_TTL_MINUTES } }
          : {}) },
        201, { 'set-cookie': sessionCookie(token) });
    }

    // Link an existing organisation to its institution profile code
    // (e.g. an institution account created before profile codes existed).
    if (path === 'organisation/profile-link' && method === 'POST') {
      const denied = requireRole('admin'); if (denied) return denied;
      const org = await orgById(db, auth.organisationId);
      if (!org || org.type !== 'institution') return fail(400, 'Only institution accounts link a profile code');
      const profile = readProfile(body);
      if (!profile || profile.error) return fail(400, profile?.error ?? 'profileCode and profileRegulator (NBTE|NUC) required');
      const existing = await orgByProfile(db, profile.regulator, profile.code);
      if (existing === 'unmigrated') return fail(503, 'Profile linking is not available yet — database migration 0004 must be applied first.');
      if (existing && existing.id !== org.id) {
        return fail(409, `${existing.name} already holds profile code ${profile.code} on Attendix. One institution, one account — contact that admin instead of creating a duplicate.`);
      }
      await db.prepare(`UPDATE organisations SET profile_code=?, profile_regulator=?,
          institution_type=COALESCE(?,institution_type), institution_state=COALESCE(?,institution_state),
          institution_ownership=COALESCE(?,institution_ownership) WHERE id=?`)
        .bind(profile.code, profile.regulator, profile.institutionType, profile.institutionState,
          profile.institutionOwnership, org.id).run();
      await audit('organisation.profile_linked', 'organisation', org.id,
        { profileCode: profile.code, profileRegulator: profile.regulator, institutionName: profile.institutionName });
      return json({ organisation: await orgById(db, org.id) });
    }

    // Public: does this institution (by profile code) have an Attendix
    // account students can register into? Only public fields returned.
    if (segments[0] === 'public' && segments[1] === 'institutions' && segments[2] && segments[3] && method === 'GET') {
      const regulator = segments[2].toUpperCase();
      const code = decodeURIComponent(segments[3]).trim().toLowerCase();
      if (!['NBTE', 'NUC'].includes(regulator)) return fail(400, 'Regulator must be NBTE or NUC');
      const org = await orgByProfile(db, regulator, code);
      if (org === 'unmigrated' || !org) {
        return json({ registered: false, profileCode: code, regulator, organisation: null });
      }
      return json({ registered: true, profileCode: code, regulator,
        organisation: { id: org.id, name: org.name, type: org.type, invite_code: org.invite_code } });
    }

    // ---------- institution email verification ----------
    if (path === 'auth/verify-email' && method === 'POST') {
      const email = String(body.email ?? '').trim().toLowerCase();
      const code = String(body.code ?? '').trim();
      const token = String(body.token ?? '').trim();
      if (!email || (!/^\d{6}$/.test(code) && !token)) return fail(400, 'Enter your institution email and the 6-digit verification code, or open the verification link from the email.');
      const user = await db.prepare('SELECT * FROM users WHERE email=?').bind(email).first();
      const org = user ? await orgById(db, user.organisation_id) : null;
      if (!user || !org || org.type !== 'institution') return fail(400, 'No pending institution verification for that email.');
      if (org.email_verified) return json({ ok: true, alreadyVerified: true });
      let row;
      try {
        row = await db.prepare(`SELECT * FROM email_verifications
          WHERE organisation_id=? AND email=? AND consumed_at IS NULL ORDER BY created_at DESC, rowid DESC LIMIT 1`)
          .bind(org.id, email).first();
      } catch { return fail(503, 'Email verification is not available yet — database migration 0006 must be applied first.'); }
      if (!row) return fail(400, 'No verification code is pending. Request a new code.');
      if (new Date(row.expires_at).getTime() < Date.now()) {
        await audit('organisation.email_verification_failed', 'organisation', org.id,
          { email, reason: 'expired' }, { organisationId: org.id, actorId: user.id });
        return fail(400, 'That code has expired. Request a new code.');
      }
      if (row.attempts >= VERIFICATION_MAX_ATTEMPTS) {
        return fail(429, 'Too many incorrect attempts. Request a new code.');
      }
      const expected = token
        ? await verificationCodeHash(env, org.id, email, token)
        : await verificationCodeHash(env, org.id, email, code);
      const stored = token ? row.token_hash : row.code_hash;
      if (!stored || expected !== stored) {
        await db.prepare('UPDATE email_verifications SET attempts=attempts+1 WHERE id=?').bind(row.id).run();
        await audit('organisation.email_verification_failed', 'organisation', org.id,
          { email, reason: token ? 'incorrect_link' : 'incorrect_code', attempts: row.attempts + 1 },
          { organisationId: org.id, actorId: user.id });
        return fail(400, token ? 'That verification link is invalid or already used. Request a new code.' : 'Incorrect verification code. Check the code sent to your institution email and try again.');
      }
      await db.batch([
        db.prepare('UPDATE organisations SET email_verified=1 WHERE id=?').bind(org.id),
        db.prepare("UPDATE email_verifications SET consumed_at=datetime('now') WHERE id=?").bind(row.id),
      ]);
      await audit('organisation.email_verified', 'organisation', org.id,
        { email, institutionName: org.name }, { organisationId: org.id, actorId: user.id });
      return json({ ok: true, organisation: { id: org.id, name: org.name, type: org.type } });
    }
    if (path === 'auth/resend-verification' && method === 'POST') {
      const email = String(body.email ?? '').trim().toLowerCase();
      if (!email) return fail(400, 'Enter your institution email address.');
      const user = await db.prepare('SELECT * FROM users WHERE email=?').bind(email).first();
      const org = user ? await orgById(db, user.organisation_id) : null;
      // Generic response for unknown/verified emails: no account probing.
      if (!user || !org || org.type !== 'institution' || org.email_verified) {
        return json({ ok: true, delivery: 'not_required' });
      }
      let last;
      try {
        last = await db.prepare(`SELECT * FROM email_verifications
          WHERE organisation_id=? AND email=? ORDER BY created_at DESC, rowid DESC LIMIT 1`)
          .bind(org.id, email).first();
      } catch { return fail(503, 'Email verification is not available yet — database migration 0006 must be applied first.'); }
      if (last && Date.now() - new Date(last.last_sent_at).getTime() < VERIFICATION_RESEND_COOLDOWN_SECONDS * 1000) {
        return fail(429, `Please wait ${VERIFICATION_RESEND_COOLDOWN_SECONDS} seconds before requesting another code.`);
      }
      const sent = await issueVerificationCode(db, env, audit,
        { orgId: org.id, userId: user.id, email, organisationName: org.name, origin: url.origin });
      return json({ ok: true, delivery: sent.delivery, provider: sent.provider,
        expiresMinutes: VERIFICATION_TTL_MINUTES });
    }

    // ---------- Super Admin one-time setup ----------
    // The platform super admin is created once, gated by the
    // SUPER_ADMIN_SETUP_TOKEN secret (set in Cloudflare Pages secrets,
    // never committed). Once a super admin exists this endpoint refuses,
    // so the token can be removed/rotated after setup. Public sign-up
    // and staff creation can never grant super_admin.
    if (path === 'super/status' && method === 'GET') {
      const count = await superAdminCount(db);
      return json({ setupAvailable: count === 0 && Boolean(env.SUPER_ADMIN_SETUP_TOKEN),
        migrated: count !== null });
    }
    if (path === 'super/setup' && method === 'POST') {
      const count = await superAdminCount(db);
      if (count === null) return fail(503, 'Super Admin is not available yet — database migration 0007 must be applied first.');
      if (count > 0) return fail(409, 'Super Admin account already exists. Sign in with it instead.');
      if (!env.SUPER_ADMIN_SETUP_TOKEN) return fail(503, 'Super Admin setup is not configured. Set the SUPER_ADMIN_SETUP_TOKEN secret first.');
      const email = String(body.email ?? '').trim().toLowerCase();
      const expectedEmail = String(env.SUPER_ADMIN_EMAIL || SUPER_ADMIN_EMAIL).trim().toLowerCase();
      if (email !== expectedEmail) return fail(403, 'Super Admin setup is restricted to the platform owner email.');
      if (!(await tokenMatches(body.setupToken, env.SUPER_ADMIN_SETUP_TOKEN))) {
        return fail(403, 'Incorrect setup token.');
      }
      const name = String(body.name ?? '').trim() || 'Fidelis Emmanuel Sibe';
      if (!body.password || String(body.password).length < 10) {
        return fail(400, 'Choose a Super Admin password of at least 10 characters (use a different password from your organisation admin account).');
      }
      const id = randomId();
      await db.prepare('INSERT INTO super_admins (id,name,email,password_hash) VALUES (?,?,?,?)')
        .bind(id, name, email, await hashPassword(body.password)).run();
      await audit('super_admin.created', 'super_admin', id, { name, email },
        { organisationId: null, actorId: id });
      const token = await signSession(
        { sub: id, organisationId: null, role: 'super_admin', name }, env.SESSION_SECRET);
      return json({ user: { id, name, email, role: 'super_admin' }, organisation: null },
        201, { 'set-cookie': sessionCookie(token) });
    }

    // ---------- auth ----------
    if (path === 'auth/login' && method === 'POST') {
      const { email, password, organisationId } = body;
      if (!email || !password) return fail(400, 'email and password required');
      // Platform Super Admin sign-in. The super admin email may also be
      // an organisation admin email (Fidelis): the password decides which
      // account opens, so the Super Admin password must differ.
      if (!organisationId) {
        const superAdmin = await superAdminRow(db, email);
        if (superAdmin && await verifyPassword(password, superAdmin.password_hash)) {
          await audit('auth.login', 'super_admin', superAdmin.id,
            { email: email.toLowerCase(), name: superAdmin.name, role: 'super_admin' },
            { organisationId: null, actorId: superAdmin.id });
          const token = await signSession(
            { sub: superAdmin.id, organisationId: null, role: 'super_admin', name: superAdmin.name },
            env.SESSION_SECRET);
          return json({ user: { id: superAdmin.id, name: superAdmin.name, email: superAdmin.email, role: 'super_admin',
              avatar: superAdmin.avatar ?? null },
            organisation: null }, 200, { 'set-cookie': sessionCookie(token) });
        }
      }
      const user = organisationId
        ? await db.prepare('SELECT * FROM users WHERE organisation_id=? AND email=?').bind(organisationId, email.toLowerCase()).first()
        : await db.prepare('SELECT * FROM users WHERE email=?').bind(email.toLowerCase()).first();
      if (!user || !(await verifyPassword(password, user.password_hash))) {
        if (user) await audit('auth.login_failed', 'user', user.id,
          { email: email.toLowerCase(), name: user.name },
          { organisationId: user.organisation_id, actorId: user.id });
        return fail(401, 'Invalid email or password');
      }
      const org = await orgById(db, user.organisation_id);
      if (org?.suspended) {
        await audit('auth.login_blocked_suspended', 'user', user.id,
          { email: email.toLowerCase(), name: user.name },
          { organisationId: user.organisation_id, actorId: user.id });
        return json({ error: 'This organisation account has been suspended by the platform administrator. Contact Attendix support to resolve it.',
          code: 'organisation_suspended' }, 403);
      }
      if (org?.type === 'institution' && org.email_verified === 0) {
        await audit('auth.login_blocked_unverified', 'user', user.id,
          { email: email.toLowerCase(), name: user.name },
          { organisationId: user.organisation_id, actorId: user.id });
        return json({ error: 'Verify your institution email first. Enter the 6-digit code sent to your .edu.ng email address, then sign in.',
          code: 'email_not_verified', email: email.toLowerCase() }, 403);
      }
      await audit('auth.login', 'user', user.id,
        { email: email.toLowerCase(), name: user.name, role: user.role },
        { organisationId: user.organisation_id, actorId: user.id });
      const token = await signSession(
        { sub: user.id, organisationId: user.organisation_id, role: user.role, name: user.name }, env.SESSION_SECRET);
      return json({ user: { id: user.id, name: user.name, email: user.email, role: user.role,
          avatar: user.avatar ?? null,
          mustChangePassword: Boolean(user.must_change_password) }, organisation: org },
        200, { 'set-cookie': sessionCookie(token) });
    }
    if (path === 'auth/logout' && method === 'POST') {
      if (auth) await audit('auth.logout', 'user', auth.sub, { name: auth.name, role: auth.role });
      return json({ ok: true }, 200, { 'set-cookie': clearSessionCookie() });
    }
    if (path === 'auth/me' && method === 'GET') {
      const denied = requireRole(); if (denied) return denied;
      if (auth.role === 'super_admin') {
        const row = await db.prepare('SELECT id,name,email,avatar FROM super_admins WHERE id=?')
          .bind(auth.sub).first()
          .catch(() => db.prepare('SELECT id,name,email FROM super_admins WHERE id=?')
            .bind(auth.sub).first().catch(() => null));
        if (!row) return fail(401, 'Sign in required');
        // Manage mode: organisation is the selected organisation.
        const managedOrg = auth.organisationId ? await orgById(db, auth.organisationId) : null;
        return json({ user: { id: row.id, name: row.name, email: row.email, role: 'super_admin',
            avatar: row.avatar ?? null, managing: Boolean(managedOrg) },
          organisation: managedOrg });
      }
      const org = await orgById(db, auth.organisationId);
      const self = await db.prepare('SELECT email,must_change_password,avatar FROM users WHERE id=?')
        .bind(auth.sub).first()
        .catch(() => db.prepare('SELECT email,must_change_password FROM users WHERE id=?').bind(auth.sub).first()
          .catch(() => db.prepare('SELECT email FROM users WHERE id=?').bind(auth.sub).first().catch(() => null)));
      return json({ user: { id: auth.sub, name: auth.name, email: self?.email ?? null, role: auth.role,
          avatar: self?.avatar ?? null,
          mustChangePassword: Boolean(self?.must_change_password) }, organisation: org });
    }

    if (path === 'auth/change-password' && method === 'POST') {
      const denied = requireRole(); if (denied) return denied;
      const { currentPassword, newPassword } = body;
      if (!currentPassword || !newPassword) return fail(400, 'Current and new password required');
      if (String(newPassword).length < 8) return fail(400, 'New password must be at least 8 characters');
      if (auth.role === 'super_admin') {
        const row = await db.prepare('SELECT * FROM super_admins WHERE id=?')
          .bind(auth.sub).first().catch(() => null);
        if (!row || !(await verifyPassword(currentPassword, row.password_hash)))
          return fail(401, 'Current password is incorrect');
        await db.prepare('UPDATE super_admins SET password_hash=? WHERE id=?')
          .bind(await hashPassword(newPassword), row.id).run();
        await audit('auth.password_changed', 'super_admin', row.id,
          { name: row.name, role: 'super_admin' }, { organisationId: null, actorId: row.id });
        return json({ ok: true });
      }
      const user = await db.prepare('SELECT * FROM users WHERE id=? AND organisation_id=?')
        .bind(auth.sub, auth.organisationId).first();
      if (!user || !(await verifyPassword(currentPassword, user.password_hash)))
        return fail(401, 'Current password is incorrect');
      const newHash = await hashPassword(newPassword);
      await db.prepare('UPDATE users SET password_hash=?,must_change_password=0 WHERE id=?')
        .bind(newHash, user.id).run()
        .catch(() => db.prepare('UPDATE users SET password_hash=? WHERE id=?')
          .bind(newHash, user.id).run());
      await audit('auth.password_changed', 'user', user.id, { name: user.name, role: user.role });
      return json({ ok: true });
    }

    // ---------- profile pictures + organisation logo ----------
    // Free storage: browser resizes to <=256x256 / ~60 KB, image stored as
    // a data URL in D1 (migration 0009). Server validates type/magic/size.
    // Targets: self (own account incl. Super Admin), organisation logo
    // (admin / Super Admin managing), user (admin in org, Super Admin
    // anywhere), member photo (staff in org). image:null removes.
    if (path === 'profile-picture' && method === 'POST') {
      const denied = requireRole(); if (denied) return denied;
      const checked = validateProfileImage(body.image ?? null);
      if (!checked.ok) return fail(400, checked.error);
      const target = String(body.target ?? 'self');
      const image = checked.image;
      const save = async (sql, ...params) => {
        try { await db.prepare(sql).bind(image, ...params).run(); return true; }
        catch (err) {
          if (/no such column|has no column/i.test(err.message ?? '')) return false;
          throw err;
        }
      };
      const notMigrated = () => fail(503, 'Profile pictures are not available yet — database migration 0009 must be applied first.');
      const done = async (entityType, entityId, name, organisationId) => {
        await audit(image ? 'profile_picture.updated' : 'profile_picture.removed',
          entityType, entityId,
          { name: name ?? null, target, ...(image ? { bytes: checked.bytes, mime: checked.mime } : {}) },
          organisationId !== undefined ? { organisationId } : {});
        return json({ ok: true, image });
      };
      if (target === 'self') {
        if (auth.role === 'super_admin') {
          const row = await db.prepare('SELECT id,name FROM super_admins WHERE id=?')
            .bind(auth.sub).first().catch(() => null);
          if (!row) return fail(401, 'Sign in required');
          if (!(await save('UPDATE super_admins SET avatar=? WHERE id=?', row.id))) return notMigrated();
          return done('super_admin', row.id, row.name, null);
        }
        const row = await db.prepare('SELECT id,name FROM users WHERE id=? AND organisation_id=?')
          .bind(auth.sub, auth.organisationId).first();
        if (!row) return fail(401, 'Sign in required');
        if (!(await save('UPDATE users SET avatar=? WHERE id=? AND organisation_id=?', row.id, auth.organisationId))) return notMigrated();
        return done('user', row.id, row.name);
      }
      if (target === 'organisation') {
        const deniedAdmin = requireRole('admin'); if (deniedAdmin) return deniedAdmin;
        const org = await orgById(db, auth.organisationId);
        if (!org) return fail(404, 'Organisation not found');
        if (!(await save('UPDATE organisations SET logo=? WHERE id=?', org.id))) return notMigrated();
        return done('organisation', org.id, org.name);
      }
      if (target === 'user') {
        if (!body.id) return fail(400, 'Staff account id required');
        let row;
        if (auth.role === 'super_admin' && !superManaging) {
          row = await db.prepare('SELECT id,name,organisation_id FROM users WHERE id=?')
            .bind(body.id).first();
        } else {
          const deniedAdmin = requireRole('admin'); if (deniedAdmin) return deniedAdmin;
          row = await db.prepare('SELECT id,name,organisation_id FROM users WHERE id=? AND organisation_id=?')
            .bind(body.id, auth.organisationId).first();
        }
        if (!row) return fail(404, 'Staff account not found');
        if (!(await save('UPDATE users SET avatar=? WHERE id=?', row.id))) return notMigrated();
        return done('user', row.id, row.name, row.organisation_id);
      }
      if (target === 'member') {
        const deniedStaff = requireRole('admin', 'lecturer', 'manager'); if (deniedStaff) return deniedStaff;
        if (!body.id) return fail(400, 'Member id required');
        const member = await memberInOrg(db, body.id, auth.organisationId);
        if (!member) return fail(404, 'Member not found');
        if (!(await save('UPDATE members SET photo=? WHERE id=? AND organisation_id=?', member.id, auth.organisationId))) return notMigrated();
        return done('member', member.id, member.name);
      }
      return fail(400, 'Unknown picture target. Use self, organisation, user or member.');
    }
    if (path === 'organisation' && method === 'PATCH') {
      const denied = requireRole('admin'); if (denied) return denied;
      const radius = body.radiusM == null ? null : Number(body.radiusM);
      if (radius != null && (!Number.isFinite(radius) || radius < 50 || radius > 5000))
        return fail(400, 'Geofence radius must be between 50 and 5000 metres');
      // Institution email / verified / suspended are Super Admin controls.
      const superFields = ['institutionEmail', 'emailVerified', 'suspended']
        .filter((k) => body[k] !== undefined);
      if (superFields.length && auth.role !== 'super_admin')
        return fail(403, 'Only the Super Admin can change the institution email, verification or suspension status.');
      const org = await orgById(db, auth.organisationId);
      if (!org) return fail(404, 'Organisation not found');
      let institutionEmail;
      if (body.institutionEmail !== undefined) {
        institutionEmail = String(body.institutionEmail ?? '').trim().toLowerCase() || null;
        if (institutionEmail && org.type === 'institution' && !isEduNgEmail(institutionEmail))
          return fail(400, 'Institution email must end in .edu.ng (for example admin@yourinstitution.edu.ng).');
      }
      await db.prepare(`UPDATE organisations SET name=COALESCE(?,name),radius_m=COALESCE(?,radius_m),
          latitude=COALESCE(?,latitude),longitude=COALESCE(?,longitude) WHERE id=?`)
        .bind(body.name?.trim() || null, radius,
          body.latitude == null ? null : Number(body.latitude),
          body.longitude == null ? null : Number(body.longitude), auth.organisationId).run();
      if (superFields.length) {
        await db.prepare(`UPDATE organisations SET
            institution_email=CASE WHEN ? THEN ? ELSE institution_email END,
            email_verified=CASE WHEN ? THEN ? ELSE email_verified END,
            suspended=CASE WHEN ? THEN ? ELSE suspended END,
            suspended_at=CASE WHEN ? AND ?=1 THEN datetime('now') WHEN ? THEN NULL ELSE suspended_at END,
            suspension_reason=CASE WHEN ? THEN ? ELSE suspension_reason END
          WHERE id=?`)
          .bind(
            body.institutionEmail !== undefined ? 1 : 0, institutionEmail ?? null,
            body.emailVerified !== undefined ? 1 : 0, body.emailVerified ? 1 : 0,
            body.suspended !== undefined ? 1 : 0, body.suspended ? 1 : 0,
            body.suspended !== undefined ? 1 : 0, body.suspended ? 1 : 0,
            body.suspended !== undefined ? 1 : 0,
            body.suspended !== undefined ? 1 : 0,
            body.suspended ? (String(body.suspensionReason ?? '').trim().slice(0, 300) || 'Suspended by Super Admin') : null,
            auth.organisationId).run();
      }
      await audit('organisation.updated', 'organisation', auth.organisationId,
        { name: body.name ?? null, radiusM: radius,
          ...(superFields.length ? { institutionEmail: institutionEmail ?? null,
            emailVerified: body.emailVerified ?? null, suspended: body.suspended ?? null } : {}) });
      return json({ organisation: await orgById(db, auth.organisationId) });
    }
    if (segments[0] === 'departments' && segments[1] && method === 'PATCH') {
      const denied = requireRole('admin'); if (denied) return denied;
      if (!body.name?.trim()) return fail(400, 'Department/unit name required');
      await db.prepare('UPDATE departments SET name=?,kind=COALESCE(?,kind) WHERE id=? AND organisation_id=?')
        .bind(body.name.trim(), body.kind ?? null, segments[1], auth.organisationId).run();
      await audit('department.updated', 'department', segments[1], { name: body.name.trim(), kind: body.kind ?? null });
      return json({ ok: true });
    }

    // ---------- structure: departments / courses / teams ----------
    if (path === 'departments' && method === 'POST') {
      const denied = requireRole('admin', 'lecturer', 'manager'); if (denied) return denied;
      const id = randomId();
      await db.prepare('INSERT INTO departments (id,organisation_id,name,kind) VALUES (?,?,?,?)')
        .bind(id, auth.organisationId, body.name, body.kind ?? 'department').run();
      await audit('department.created', 'department', id, { name: body.name, kind: body.kind ?? 'department' });
      return json({ id }, 201);
    }
    if (path === 'departments' && method === 'GET') {
      const denied = requireRole('admin', 'lecturer', 'manager'); if (denied) return denied;
      const { results } = await db.prepare('SELECT * FROM departments WHERE organisation_id=? ORDER BY name')
        .bind(auth.organisationId).all();
      return json({ departments: results });
    }
    if (path === 'courses' && method === 'POST') {
      const denied = requireRole('admin', 'lecturer'); if (denied) return denied;
      if (!body.courseName) return fail(400, 'courseName required');
      const id = randomId();
      // Department chosen from NBTE/NUC breakdown: find-or-create in the org.
      let departmentId = body.departmentId ?? null;
      if (!departmentId && body.departmentName) {
        const existingDept = await db.prepare(
          'SELECT id FROM departments WHERE organisation_id=? AND lower(name)=lower(?)')
          .bind(auth.organisationId, body.departmentName).first();
        if (existingDept) departmentId = existingDept.id;
        else {
          departmentId = randomId();
          await db.prepare('INSERT INTO departments (id,organisation_id,name,kind) VALUES (?,?,?,?)')
            .bind(departmentId, auth.organisationId, body.departmentName, 'department').run();
          await audit('department.created', 'department', departmentId,
            { name: body.departmentName, kind: 'department', source: 'NBTE/NUC breakdown' });
        }
      }
      const lecturerId = body.lecturerId ?? (auth.role === 'lecturer' ? auth.sub : null);
      try {
        await db.prepare(`INSERT INTO courses (id,organisation_id,department_id,lecturer_id,course_name,
            department_name,session_year,semester,programme,year_of_study,session_year_start,session_year_end,
            course_code,credit_units,source)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
          .bind(id, auth.organisationId, departmentId, lecturerId,
            body.courseName, body.departmentName ?? null, body.sessionYear ?? null,
            body.semester ?? null, body.programme ?? null, body.yearOfStudy ?? null,
            body.sessionYearStart ?? null, body.sessionYearEnd ?? null,
            body.courseCode ?? null,
            Number.isFinite(Number(body.creditUnits)) && body.creditUnits !== '' && body.creditUnits != null ? Number(body.creditUnits) : null,
            body.source ?? null).run();
      } catch {
        await db.prepare(`INSERT INTO courses (id,organisation_id,department_id,lecturer_id,course_name,
            department_name,session_year,semester,programme,year_of_study,session_year_start,session_year_end)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
          .bind(id, auth.organisationId, departmentId, lecturerId,
            body.courseName, body.departmentName ?? null, body.sessionYear ?? null,
            body.semester ?? null, body.programme ?? null, body.yearOfStudy ?? null,
            body.sessionYearStart ?? null, body.sessionYearEnd ?? null).run();
      }
      await audit('course.created', 'course', id,
        { courseName: body.courseName, courseCode: body.courseCode ?? null, departmentName: body.departmentName ?? null, programme: body.programme ?? null });
      return json({ id, departmentId }, 201);
    }
    if (path === 'courses' && method === 'GET') {
      const denied = requireRole('admin', 'lecturer', 'manager'); if (denied) return denied;
      const { results } = await db.prepare('SELECT * FROM courses WHERE organisation_id=? ORDER BY course_name')
        .bind(auth.organisationId).all();
      return json({ courses: results });
    }
    // Bulk course upload (CSV template -> preview -> import). The client
    // parses the CSV; the server re-validates every row with the same
    // shared rules. Selected department applies to all rows; a row naming
    // another department is honoured (find-or-create), so one file can
    // cover several departments. Duplicates by course_code within the
    // organisation are skipped, invalid rows fail with reasons — every
    // row is reported, nothing fails silently.
    if (path === 'courses/bulk' && method === 'POST') {
      const denied = requireRole('admin', 'lecturer'); if (denied) return denied;
      const org = await orgById(db, auth.organisationId);
      if (!org || org.type !== 'institution') return fail(400, 'Bulk course upload is for institution accounts');
      const rows = Array.isArray(body.rows) ? body.rows : null;
      if (!rows || !rows.length) return fail(400, 'No course rows supplied');
      if (rows.length > MAX_BULK_COURSE_ROWS) {
        return fail(400, `Too many rows — import at most ${MAX_BULK_COURSE_ROWS} courses at a time`);
      }
      let department = body.departmentId
        ? await db.prepare('SELECT * FROM departments WHERE id=? AND organisation_id=?')
          .bind(body.departmentId, auth.organisationId).first()
        : null;
      if (!department && body.departmentName) {
        department = await db.prepare(
          'SELECT * FROM departments WHERE organisation_id=? AND lower(name)=lower(?)')
          .bind(auth.organisationId, body.departmentName).first();
        if (!department) {
          department = { id: randomId(), name: body.departmentName };
          await db.prepare('INSERT INTO departments (id,organisation_id,name,kind) VALUES (?,?,?,?)')
            .bind(department.id, auth.organisationId, department.name, 'department').run();
          await audit('department.created', 'department', department.id,
            { name: department.name, kind: 'department', source: 'NBTE/NUC breakdown' });
        }
      }
      if (body.departmentId && !department) return fail(404, 'Selected department not found');
      if (!department && rows.some((r) => !String(r?.department ?? '').trim())) {
        return fail(400, 'Select a department first, or fill the department column for every row');
      }
      const [{ results: existing }, { results: staff }, { results: departments }] = await Promise.all([
        db.prepare('SELECT course_code, course_name FROM courses WHERE organisation_id=?')
          .bind(auth.organisationId).all().catch(() => ({ results: [] })),
        db.prepare("SELECT id, email FROM users WHERE organisation_id=? AND role IN ('admin','lecturer')")
          .bind(auth.organisationId).all(),
        db.prepare('SELECT * FROM departments WHERE organisation_id=?').bind(auth.organisationId).all(),
      ]);
      const lecturerByEmail = new Map(staff.map((u) => [u.email.toLowerCase(), u.id]));
      const validated = validateCourseRows(
        rows.map((r, i) => ({ ...r, rowNumber: Number(r?.rowNumber) || i + 2 })),
        { existingCodes: existingCourseCodes(existing),
          lecturerEmails: new Set(lecturerByEmail.keys()),
          defaultDepartment: department?.name ?? '' });
      const deptByName = new Map(departments.map((d) => [d.name.toLowerCase(), d]));
      const results = [];
      let created = 0, skipped = 0, failed = 0;
      for (const v of validated) {
        if (v.status === 'duplicate') {
          skipped++;
          results.push({ row: v.rowNumber, courseCode: v.courseCode ?? null,
            status: 'skipped', reason: v.errors.join('; ') });
          continue;
        }
        if (v.status === 'error') {
          failed++;
          results.push({ row: v.rowNumber, courseCode: v.courseCode ?? null,
            status: 'failed', reason: v.errors.join('; ') });
          continue;
        }
        const c = v.course;
        let dept = deptByName.get(c.department.toLowerCase());
        if (!dept) {
          dept = { id: randomId(), name: c.department };
          await db.prepare('INSERT INTO departments (id,organisation_id,name,kind) VALUES (?,?,?,?)')
            .bind(dept.id, auth.organisationId, dept.name, 'department').run();
          deptByName.set(dept.name.toLowerCase(), dept);
          await audit('department.created', 'department', dept.id,
            { name: dept.name, kind: 'department', source: 'bulk course upload' });
        }
        const id = randomId();
        try {
          await db.prepare(`INSERT INTO courses (id,organisation_id,department_id,lecturer_id,course_name,
              department_name,session_year,semester,programme,year_of_study,course_code,credit_units,source)
              VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
            .bind(id, auth.organisationId, dept.id,
              c.lecturerEmail ? lecturerByEmail.get(c.lecturerEmail)
                : (auth.role === 'lecturer' ? auth.sub : null),
              c.courseName, dept.name, c.sessionYear, c.semester, c.programme, c.level,
              c.courseCode, c.creditUnits, 'Bulk CSV import').run();
          created++;
          results.push({ row: v.rowNumber, courseCode: c.courseCode, status: 'created', id });
        } catch (err) {
          failed++;
          results.push({ row: v.rowNumber, courseCode: c.courseCode, status: 'failed',
            reason: `Could not save: ${err.message ?? 'database error'}` });
        }
      }
      await audit('course.bulk_imported', 'course', null,
        { departmentName: department?.name ?? 'Multiple departments (from CSV)',
          total: rows.length, created, skipped, failed });
      return json({ created, skipped, failed, total: rows.length, results });
    }
    if (path === 'teams' && method === 'POST') {
      const denied = requireRole('admin', 'manager'); if (denied) return denied;
      const { fields, error } = readTeam(body);
      if (error) return fail(400, error);
      if (fields.department_id && !(await db.prepare('SELECT id FROM departments WHERE id=? AND organisation_id=?')
        .bind(fields.department_id, auth.organisationId).first())) return fail(400, 'Department / unit not found in this organisation');
      if (fields.manager_id && !(await db.prepare('SELECT id FROM users WHERE id=? AND organisation_id=?')
        .bind(fields.manager_id, auth.organisationId).first())) return fail(400, 'Manager not found in this organisation');
      const id = randomId();
      await db.prepare(`INSERT INTO teams (id,organisation_id,department_id,manager_id,name,shift_start,
          shift_end,grace_minutes,latitude,longitude,radius_m) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(id, auth.organisationId, fields.department_id ?? null,
          fields.manager_id ?? (auth.role === 'manager' ? auth.sub : null), fields.name,
          fields.shift_start ?? null, fields.shift_end ?? null, fields.grace_minutes ?? 10,
          fields.latitude ?? null, fields.longitude ?? null, fields.radius_m ?? DEFAULT_RADIUS_M).run();
      await audit('team.created', 'team', id,
        { name: fields.name, shiftStart: fields.shift_start ?? null, shiftEnd: fields.shift_end ?? null });
      return json({ id }, 201);
    }
    if (path === 'teams' && method === 'GET') {
      const denied = requireRole('admin', 'lecturer', 'manager'); if (denied) return denied;
      const { results } = await db.prepare('SELECT * FROM teams WHERE organisation_id=? ORDER BY name')
        .bind(auth.organisationId).all();
      return json({ teams: results });
    }

    // ---------- members ----------
    // Bulk employee/student upload (CSV rows parsed client-side, same
    // pattern as bulk courses): dedupe by matric/staff ID, team by name.
    if (path === 'members/bulk' && method === 'POST') {
      const denied = requireRole('admin', 'lecturer', 'manager'); if (denied) return denied;
      const rows = Array.isArray(body.rows) ? body.rows : [];
      if (!rows.length) return fail(400, 'No rows to import. Upload the filled CSV template.');
      if (rows.length > 500) return fail(400, 'Import is limited to 500 rows at a time. Split the file.');
      const org = await orgById(db, auth.organisationId);
      const { results: teamRows } = await db.prepare('SELECT id,name FROM teams WHERE organisation_id=?')
        .bind(auth.organisationId).all();
      const teamByName = new Map(teamRows.map((t) => [t.name.trim().toLowerCase(), t.id]));
      let created = 0, skipped = 0, failed = 0; const results = [];
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i] ?? {};
        const name = String(row.name ?? '').trim();
        const externalId = String(row.external_id ?? row.externalId ?? row.staff_id ?? row.matric ?? '').trim();
        const unit = String(row.unit ?? row.department ?? row.departmentName ?? '').trim();
        const teamName = String(row.team ?? row.team_name ?? '').trim();
        if (!name || !externalId) { failed++; results.push({ row: i + 2, externalId: externalId || null, status: 'failed', reason: 'Name and staff ID/matric are required' }); continue; }
        const existing = await db.prepare('SELECT id FROM members WHERE organisation_id=? AND external_id=?')
          .bind(auth.organisationId, externalId).first();
        if (existing) { skipped++; results.push({ row: i + 2, externalId, status: 'skipped', reason: 'Already registered in this organisation' }); continue; }
        const id = randomId();
        await db.prepare(`INSERT INTO members (id,organisation_id,name,external_id,department_name,programme,year_of_study)
            VALUES (?,?,?,?,?,?,?)`)
          .bind(id, auth.organisationId, name, externalId, unit || null,
            String(row.programme ?? '').trim() || null, String(row.level ?? row.year_of_study ?? '').trim() || null).run();
        let teamNote = null;
        if (teamName) {
          const teamId = teamByName.get(teamName.toLowerCase());
          if (teamId) await db.prepare('INSERT OR IGNORE INTO team_members (id,member_id,team_id) VALUES (?,?,?)')
            .bind(randomId(), id, teamId).run();
          else teamNote = `Team "${teamName}" not found — assign from Employees page`;
        }
        created++; results.push({ row: i + 2, externalId, status: 'created', ...(teamNote ? { reason: teamNote } : {}) });
      }
      await audit('member.bulk_imported', 'member', null,
        { organisationType: org?.type ?? null, total: rows.length, created, skipped, failed });
      return json({ created, skipped, failed, total: rows.length, results });
    }
    if (path === 'members' && method === 'POST') {
      const denied = requireRole('admin', 'lecturer', 'manager'); if (denied) return denied;
      const { name, externalId, courseIds = [], teamId } = body;
      const teamIds = [...new Set([...(Array.isArray(body.teamIds) ? body.teamIds : []), ...(teamId ? [teamId] : [])])];
      if (!name || !externalId) return fail(400, 'name and externalId (matric/staff ID) required');
      const id = randomId();
      const statements = [
        db.prepare(`INSERT INTO members (id,organisation_id,department_id,name,external_id,department_name,
            programme,year_of_study,session_year,semester,semester_year) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
          .bind(id, auth.organisationId, body.departmentId ?? null, name, externalId,
            body.departmentName ?? null, body.programme ?? null, body.yearOfStudy ?? null,
            body.sessionYear ?? null, body.semester ?? null, body.semesterYear ?? null),
        ...courseIds.map((courseId) =>
          db.prepare('INSERT OR IGNORE INTO enrollments (id,member_id,course_id) VALUES (?,?,?)')
            .bind(randomId(), id, courseId)),
      ];
      const validTeamIds = teamIds.length
        ? (await db.prepare(`SELECT id FROM teams WHERE organisation_id=? AND id IN (${teamIds.map(() => '?').join(',')})`)
            .bind(auth.organisationId, ...teamIds).all()).results.map((t) => t.id)
        : [];
      for (const tid of validTeamIds) statements.push(
        db.prepare('INSERT OR IGNORE INTO team_members (id,member_id,team_id) VALUES (?,?,?)')
          .bind(randomId(), id, tid));
      await db.batch(statements);
      await audit('member.created', 'member', id, { name, externalId, courseCount: courseIds.length, teamAssigned: validTeamIds.length > 0, source: 'staff' });
      return json({ id }, 201);
    }
    if (path === 'members' && method === 'GET') {
      const denied = requireRole('admin', 'lecturer', 'manager'); if (denied) return denied;
      let results;
      try {
        ({ results } = await db.prepare(
          'SELECT id,name,external_id,department_id,department_name,programme,year_of_study,session_year,semester,status,created_at,institution_name,institution_type,institution_regulator,photo,credential_id IS NOT NULL AS passkey_enrolled FROM members WHERE organisation_id=? ORDER BY name')
          .bind(auth.organisationId).all());
      } catch { try { // migration 0009 not applied yet
        ({ results } = await db.prepare(
          'SELECT id,name,external_id,department_id,department_name,programme,year_of_study,session_year,semester,status,created_at,institution_name,institution_type,institution_regulator,credential_id IS NOT NULL AS passkey_enrolled FROM members WHERE organisation_id=? ORDER BY name')
          .bind(auth.organisationId).all());
      } catch { // migration 0003 not applied yet
        ({ results } = await db.prepare(
          'SELECT id,name,external_id,department_id,department_name,programme,year_of_study,session_year,semester,status,created_at,credential_id IS NOT NULL AS passkey_enrolled FROM members WHERE organisation_id=? ORDER BY name')
          .bind(auth.organisationId).all());
      } }
      return json({ members: results });
    }
    if (segments[0] === 'members' && segments[2] === 'enrollments' && method === 'POST') {
      const denied = requireRole('admin', 'lecturer'); if (denied) return denied;
      const member = await memberInOrg(db, segments[1], auth.organisationId);
      if (!member) return fail(404, 'Member not found');
      const org = await orgById(db, auth.organisationId);
      const added = await addCoursesToMember(db, org, member,
        { courseIds: body.courseIds ?? [], curriculumCourses: body.curriculumCourses ?? [],
          status: ENROLLMENT_STATUSES.includes(body.status) ? body.status : 'registered',
          source: body.source ?? 'staff-assigned' });
      await audit('enrollment.added', 'member', member.id,
        { memberName: member.name, externalId: member.external_id, courseCount: added.length, courses: added });
      return json({ ok: true });
    }
    if (segments[0] === 'members' && segments[2] === 'team' && method === 'POST') {
      const denied = requireRole('admin', 'manager'); if (denied) return denied;
      const member = await memberInOrg(db, segments[1], auth.organisationId);
      if (!member) return fail(404, 'Member not found');
      await db.prepare('INSERT OR IGNORE INTO team_members (id,member_id,team_id) VALUES (?,?,?)')
        .bind(randomId(), member.id, body.teamId).run();
      const team = await db.prepare('SELECT name FROM teams WHERE id=?').bind(body.teamId).first();
      await audit('team_member.added', 'member', member.id,
        { memberName: member.name, externalId: member.external_id, teamName: team?.name ?? null });
      return json({ ok: true });
    }


    // Staff: set an employee's teams/shifts in one action (assign, remove,
    // or drop all then assign another set) — company mirror of manage courses.
    if (segments[0] === 'members' && segments[2] === 'teams' && method === 'POST') {
      const denied = requireRole('admin', 'manager'); if (denied) return denied;
      const member = await memberInOrg(db, segments[1], auth.organisationId);
      if (!member) return fail(404, 'Employee not found');
      const teamIds = Array.isArray(body.teamIds) ? body.teamIds : [];
      const { results: valid } = teamIds.length
        ? await db.prepare(`SELECT id,name FROM teams WHERE organisation_id=? AND id IN (${teamIds.map(() => '?').join(',')})`)
            .bind(auth.organisationId, ...teamIds).all()
        : { results: [] };
      await db.prepare('DELETE FROM team_members WHERE member_id=?').bind(member.id).run();
      if (valid.length) await db.batch(valid.map((t) =>
        db.prepare('INSERT OR IGNORE INTO team_members (id,member_id,team_id) VALUES (?,?,?)')
          .bind(randomId(), member.id, t.id)));
      await audit('team_member.updated', 'member', member.id,
        { memberName: member.name, externalId: member.external_id, teamCount: valid.length, teams: valid.map((t) => t.name) });
      return json({ ok: true, teams: valid });
    }

    // Staff: one student/employee with ID-card data + registered courses.
    if (segments[0] === 'members' && segments[1] && !segments[2] && method === 'GET') {
      const denied = requireRole('admin', 'lecturer', 'manager'); if (denied) return denied;
      const member = await memberInOrg(db, segments[1], auth.organisationId);
      if (!member) return fail(404, 'Member not found');
      const org = await orgById(db, auth.organisationId);
      const payload = await memberCoursePayload(db, member);
      return json({ organisation: org,
        member: { ...member, passkey_enrolled: member.credential_id ? 1 : 0 }, ...payload });
    }
    // Staff: assign/add courses to a student (org courses and/or NBTE curriculum).
    if (segments[0] === 'members' && segments[2] === 'courses' && !segments[3] && method === 'POST') {
      const denied = requireRole('admin', 'lecturer'); if (denied) return denied;
      const member = await memberInOrg(db, segments[1], auth.organisationId);
      if (!member) return fail(404, 'Member not found');
      const org = await orgById(db, auth.organisationId);
      const status = ENROLLMENT_STATUSES.includes(body.status) ? body.status : 'registered';
      const added = await addCoursesToMember(db, org, member, {
        courseIds: body.courseIds, curriculumCourses: body.curriculumCourses, status,
        source: body.source ?? 'staff-assigned', level: body.level ?? member.year_of_study,
        semester: body.semester ?? member.semester, sessionYear: body.sessionYear ?? member.session_year,
        programme: body.programme ?? member.programme, departmentName: member.department_name,
      });
      if (!added.length) return fail(400, 'Select at least one course to assign');
      await audit('enrollment.added', 'member', member.id,
        { memberName: member.name, externalId: member.external_id, status, courseCount: added.length, courses: added });
      return json({ ok: true, added, ...(await memberCoursePayload(db, member)) });
    }
    // Staff: drop ALL of a student's courses (then assign another set).
    if (segments[0] === 'members' && segments[2] === 'courses' && segments[3] === 'drop-all' && method === 'POST') {
      const denied = requireRole('admin', 'lecturer'); if (denied) return denied;
      const member = await memberInOrg(db, segments[1], auth.organisationId);
      if (!member) return fail(404, 'Member not found');
      const before = await enrollmentRows(db, member.id);
      await db.prepare('DELETE FROM enrollments WHERE member_id=?').bind(member.id).run();
      await audit('enrollment.dropped_all', 'member', member.id,
        { memberName: member.name, externalId: member.external_id, droppedCount: before.length,
          courses: before.map((e) => e.course_name) });
      return json({ ok: true, dropped: before.length, ...(await memberCoursePayload(db, member)) });
    }
    // Staff: drop one course from a student.
    if (segments[0] === 'members' && segments[2] === 'courses' && segments[3] && method === 'DELETE') {
      const denied = requireRole('admin', 'lecturer'); if (denied) return denied;
      const member = await memberInOrg(db, segments[1], auth.organisationId);
      if (!member) return fail(404, 'Member not found');
      const rows = await enrollmentRows(db, member.id);
      const target = rows.find((e) => e.course_id === segments[3]);
      await db.prepare('DELETE FROM enrollments WHERE member_id=? AND course_id=?')
        .bind(member.id, segments[3]).run();
      await audit('enrollment.dropped', 'member', member.id,
        { memberName: member.name, externalId: member.external_id, courseName: target?.course_name ?? null });
      return json({ ok: true, ...(await memberCoursePayload(db, member)) });
    }

    // ---------- sessions (institution) ----------
    if (path === 'sessions' && method === 'POST') {
      const denied = requireRole('admin', 'lecturer'); if (denied) return denied;
      if (!body.courseId) return fail(400, 'courseId required');
      const course = await db.prepare('SELECT * FROM courses WHERE id=? AND organisation_id=?')
        .bind(body.courseId, auth.organisationId).first();
      if (!course) return fail(404, 'Course not found');
      const id = randomId();
      const secret = b64url(crypto.getRandomValues(new Uint8Array(32)));
      await db.prepare(`INSERT INTO sessions (id,organisation_id,course_id,host_id,title,latitude,longitude,
          location_accuracy,radius_m,code_secret) VALUES (?,?,?,?,?,?,?,?,?,?)`)
        .bind(id, auth.organisationId, body.courseId, actorUserId, body.title ?? course.course_name,
          body.latitude ?? null, body.longitude ?? null, body.locationAccuracy ?? null,
          body.radiusM ?? DEFAULT_RADIUS_M, secret).run();
      await audit('session.started', 'session', id, { courseName: course.course_name, title: body.title ?? course.course_name, radiusM: body.radiusM ?? DEFAULT_RADIUS_M });
      return json({ id, code: await rotatingCode(secret), radiusM: body.radiusM ?? DEFAULT_RADIUS_M }, 201);
    }
    if (segments[0] === 'sessions' && segments[2] === 'code' && method === 'GET') {
      const denied = requireRole('admin', 'lecturer'); if (denied) return denied;
      const session = await sessionInOrg(db, segments[1], auth.organisationId);
      if (!session) return fail(404, 'Session not found');
      return json({ code: await rotatingCode(session.code_secret), rotatesInSeconds: 30 - (Math.floor(Date.now() / 1000) % 30) });
    }
    if (segments[0] === 'sessions' && segments[2] === 'end' && method === 'POST') {
      const denied = requireRole('admin', 'lecturer'); if (denied) return denied;
      const session = await sessionInOrg(db, segments[1], auth.organisationId);
      await db.prepare("UPDATE sessions SET is_active=0, end_time=datetime('now') WHERE id=? AND organisation_id=?")
        .bind(segments[1], auth.organisationId).run();
      await audit('session.ended', 'session', segments[1], { title: session?.title ?? null });
      return json({ ok: true });
    }
    if (segments[0] === 'sessions' && segments[2] === 'attendance' && method === 'GET') {
      const denied = requireRole('admin', 'lecturer', 'manager'); if (denied) return denied;
      const { results } = await db.prepare(
        `SELECT a.*, m.name AS member_name, m.external_id FROM attendance a
         JOIN members m ON m.id=a.member_id WHERE a.session_id=? ORDER BY a.timestamp`)
        .bind(segments[1]).all();
      return json({ attendance: results });
    }

    // ---------- check-in (institution) ----------
    if (path === 'check-in' && method === 'POST') {
      const { sessionId, memberId, code, latitude, longitude, gpsAccuracyM, deviceSignal, assertion } = body;
      if (!sessionId || !memberId) return fail(400, 'sessionId and memberId required');
      const session = await db.prepare('SELECT * FROM sessions WHERE id=?').bind(sessionId).first();
      if (!session) return fail(404, 'Session not found');
      const member = await memberInOrg(db, memberId, session.organisation_id);
      if (!member) return fail(404, 'Member not found');

      // Identity: signed-in member account, or a verified passkey assertion.
      let passkeyVerified = false;
      if (assertion) {
        passkeyVerified = await verifyMemberAssertion(db, env, request, member, assertion)
          .then(() => true).catch(() => false);
      }
      const signedInAsMember = auth && member.user_id && auth.sub === member.user_id;
      // No passkey enrolled yet: attempt is recorded flagged for lecturer
      // review (as the UI promises), never silently verified. A member WITH
      // a passkey must verify it — matric number alone is not identity.
      if (!passkeyVerified && !signedInAsMember && !['admin', 'lecturer'].includes(auth?.role ?? '')
          && member.credential_id) {
        return fail(401, 'Passkey verification required — this student has a passkey enrolled. Use the enrolled phone, or ask the lecturer for manual sign-in.');
      }

      const enrolled = session.course_id
        ? !!(await db.prepare('SELECT 1 FROM enrollments WHERE member_id=? AND course_id=?')
            .bind(memberId, session.course_id).first())
        : true;
      const existing = await db.prepare(
        `SELECT 1 FROM attendance WHERE session_id=? AND member_id=? AND status IN ('verified','flagged','manual')`)
        .bind(sessionId, memberId).first();
      const deviceHash = deviceSignal ? await sha256Hex(String(deviceSignal)) : null;
      const sameDevice = deviceHash
        ? !!(await db.prepare(
            `SELECT 1 FROM attendance WHERE session_id=? AND device_signal_hash=? AND member_id<>? AND status<>'blocked'`)
            .bind(sessionId, deviceHash, memberId).first())
        : false;
      const burst = deviceHash
        ? (await db.prepare(
            `SELECT COUNT(*) AS n FROM attendance WHERE device_signal_hash=? AND timestamp >= datetime('now','-60 seconds')`)
            .bind(deviceHash).first())?.n ?? 0
        : 0;
      const distanceM = (latitude != null && session.latitude != null)
        ? haversineMeters(session.latitude, session.longitude, latitude, longitude)
        : null;

      const result = evaluateAttempt({
        sessionLive: !!session.is_active,
        codeValid: await isCodeValid(session.code_secret, code),
        enrolled,
        alreadySignedIn: !!existing,
        distanceM,
        radiusM: session.radius_m ?? DEFAULT_RADIUS_M,
        gpsAccuracyM: gpsAccuracyM ?? session.location_accuracy ?? 0,
        sameDeviceOtherMember: sameDevice,
        passkeyVerified,
        knownDevice: !member.device_signal_hash || member.device_signal_hash === deviceHash,
        burstCount: burst,
      });

      const id = randomId();
      await db.prepare(`INSERT INTO attendance (id,organisation_id,session_id,member_id,kind,status,risk_score,
          reasons,latitude,longitude,location_accuracy,distance_m,device_signal_hash,passkey_verified)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(id, session.organisation_id, sessionId, memberId, 'session', result.decision,
          result.riskScore, JSON.stringify(result.reasons), latitude ?? null, longitude ?? null,
          gpsAccuracyM ?? null, distanceM, deviceHash, passkeyVerified ? 1 : 0).run();
      if (result.decision === 'verified' && deviceHash && !member.device_signal_hash) {
        await db.prepare('UPDATE members SET device_signal_hash=? WHERE id=?').bind(deviceHash, memberId).run();
      }
      await audit('attendance.checkin', 'attendance', id,
        { memberName: member.name, externalId: member.external_id, sessionTitle: session.title ?? null,
          decision: result.decision, riskScore: result.riskScore, reasons: result.reasons, passkeyVerified },
        { organisationId: session.organisation_id });
      return json({ id, ...result, distanceM: distanceM === null ? null : Math.round(distanceM) },
        result.decision === 'blocked' ? 422 : 201);
    }

    // ---------- manual bypass: card scan + lecturer/manager override ----------
    // Three ways to be marked present: (1) own-device check-in above,
    // (2) lecturer/manager scans the member's personal ID card QR,
    // (3) lecturer/manager manual bypass selecting the member.
    // Ways 2 and 3 always require a stated reason (preset + detail),
    // are recorded status='manual' (never silently verified), duplicate-
    // guarded, and audit-logged with the reason and the way used.
    const recordManualSession = async (memberId, via) => {
      const bypass = resolveBypassReason(body);
      if (!bypass.ok) return fail(400, bypass.error);
      if (!body.sessionId) return fail(400, 'sessionId required');
      const session = await sessionInOrg(db, body.sessionId, auth.organisationId);
      if (!session) return fail(404, 'Session not found');
      const member = await memberInOrg(db, memberId, auth.organisationId);
      if (!member) return fail(404, 'Student not found in this organisation');
      const alreadyIn = await db.prepare(
        `SELECT 1 FROM attendance WHERE session_id=? AND member_id=? AND status IN ('verified','flagged','manual','present')`)
        .bind(body.sessionId, memberId).first();
      if (alreadyIn) return fail(409, `${member.name} already has a sign-in for this session`);
      const id = randomId();
      const how = via === 'card_scan'
        ? 'ID card QR scanned by lecturer/admin — physical presence confirmed, review'
        : 'Manual bypass by lecturer/admin — physical presence confirmed, review';
      await db.prepare(`INSERT INTO attendance (id,organisation_id,session_id,member_id,kind,status,risk_score,
          reasons,is_manual_override,override_reason) VALUES (?,?,?,?,?,'manual',40,?,1,?)`)
        .bind(id, auth.organisationId, body.sessionId, memberId, 'session',
          JSON.stringify([how]), bypass.stored).run();
      await audit('attendance.manual', 'attendance', id,
        { memberName: member.name, externalId: member.external_id, via,
          reasonPreset: bypass.preset, reason: bypass.stored });
      return json({ id, status: 'manual', via, member: { id: member.id, name: member.name, externalId: member.external_id } }, 201);
    };
    if (path === 'attendance/manual' && method === 'POST') {
      const denied = requireRole('admin', 'lecturer', 'manager'); if (denied) return denied;
      if (!body.memberId) return fail(400, 'memberId required');
      return recordManualSession(body.memberId, 'manual_bypass');
    }
    if (path === 'attendance/manual-scan' && method === 'POST') {
      const denied = requireRole('admin', 'lecturer', 'manager'); if (denied) return denied;
      const card = parseMemberQr(body.qrPayload ?? body.qr ?? '');
      if (!card) return fail(400, 'That QR code is not an Attendix student ID card');
      if (card.organisationId && card.organisationId !== auth.organisationId) {
        return fail(403, 'That ID card belongs to a different organisation');
      }
      return recordManualSession(card.memberId, 'card_scan');
    }
    // Manual clock-in/out by manager: company equivalent, same reason rules.
    const recordManualClock = async (memberId, via) => {
      const bypass = resolveBypassReason(body);
      if (!bypass.ok) return fail(400, bypass.error);
      const { teamId } = body;
      const kind = body.kind === 'clock_out' ? 'clock_out' : 'clock_in';
      if (!teamId) return fail(400, 'Team/shift is required');
      const member = await memberInOrg(db, memberId, auth.organisationId);
      if (!member) return fail(404, 'Employee not found in this organisation');
      const team = await db.prepare('SELECT * FROM teams WHERE id=? AND organisation_id=?')
        .bind(teamId, auth.organisationId).first();
      if (!team) return fail(404, 'Team/shift not found');
      const id = randomId();
      const how = via === 'card_scan'
        ? 'ID card QR scanned by manager/admin — physical presence confirmed, review'
        : 'Manual bypass by manager/admin — physical presence confirmed, review';
      await db.prepare(`INSERT INTO attendance (id,organisation_id,team_id,member_id,kind,status,risk_score,
          reasons,is_manual_override,override_reason) VALUES (?,?,?,?,?,'manual',40,?,1,?)`)
        .bind(id, auth.organisationId, teamId, memberId, kind,
          JSON.stringify([how]), bypass.stored).run();
      await audit('attendance.manual', 'attendance', id,
        { memberName: member.name, externalId: member.external_id, teamName: team.name, kind, via,
          reasonPreset: bypass.preset, reason: bypass.stored });
      return json({ id, status: 'manual', kind, via, member: { id: member.id, name: member.name, externalId: member.external_id } }, 201);
    };
    if (path === 'attendance/manual-clock' && method === 'POST') {
      const denied = requireRole('admin', 'manager'); if (denied) return denied;
      if (!body.memberId) return fail(400, 'Employee is required');
      return recordManualClock(body.memberId, 'manual_bypass');
    }
    if (path === 'attendance/manual-clock-scan' && method === 'POST') {
      const denied = requireRole('admin', 'manager'); if (denied) return denied;
      const card = parseMemberQr(body.qrPayload ?? body.qr ?? '');
      if (!card) return fail(400, 'That QR code is not an Attendix employee ID card');
      if (card.organisationId && card.organisationId !== auth.organisationId) {
        return fail(403, 'That ID card belongs to a different organisation');
      }
      return recordManualClock(card.memberId, 'card_scan');
    }
    if (segments[0] === 'attendance' && segments[2] === 'review' && method === 'POST') {
      const denied = requireRole('admin', 'lecturer', 'manager'); if (denied) return denied;
      const record = await db.prepare('SELECT kind FROM attendance WHERE id=? AND organisation_id=?')
        .bind(segments[1], auth.organisationId).first();
      if (!record) return fail(404, 'Attendance record not found');
      const decision = body.decision === 'accept'
        ? (record.kind === 'session' ? 'verified' : 'present') : 'blocked';
      await db.prepare('UPDATE attendance SET status=?, reviewed_by=?, review_decision=?, review_note=? WHERE id=? AND organisation_id=?')
        .bind(decision, actorUserId, body.decision, body.note ?? null, segments[1], auth.organisationId).run();
      await audit('attendance.review', 'attendance', segments[1], { decision: body.decision, note: body.note ?? null });
      return json({ ok: true, status: decision });
    }

    // ---------- clock-in/out (company / parastatal) ----------
    if (path === 'clock' && method === 'POST') {
      const { memberId, teamId, latitude, longitude, gpsAccuracyM, deviceSignal, assertion } = body;
      if (!memberId || !teamId) return fail(400, 'memberId and teamId required');
      const team = await db.prepare('SELECT * FROM teams WHERE id=?').bind(teamId).first();
      if (!team) return fail(404, 'Team not found');
      const member = await memberInOrg(db, memberId, team.organisation_id);
      if (!member) return fail(404, 'Member not found');
      const inTeam = await db.prepare('SELECT 1 FROM team_members WHERE member_id=? AND team_id=?')
        .bind(memberId, teamId).first();
      if (!inTeam) return fail(403, 'Member is not assigned to this team/shift');

      let passkeyVerified = false;
      if (assertion) {
        passkeyVerified = await verifyMemberAssertion(db, env, request, member, assertion)
          .then(() => true).catch(() => false);
      }
      const signedInAsMember = auth && member.user_id && auth.sub === member.user_id;
      if (!passkeyVerified && !signedInAsMember && !['admin', 'manager'].includes(auth?.role ?? '')
          && member.credential_id) {
        return fail(401, 'Passkey verification required — this employee has a passkey enrolled. Use the enrolled phone, or ask your manager for manual check-in.');
      }

      const distanceM = (latitude != null && team.latitude != null)
        ? haversineMeters(team.latitude, team.longitude, latitude, longitude) : null;
      const radius = team.radius_m ?? DEFAULT_RADIUS_M;
      if (distanceM !== null && distanceM > radius + (gpsAccuracyM ?? 0)) {
        const reasons = [`Outside workplace area (${Math.round(distanceM)} m away, allowed ${radius} m plus GPS accuracy)`];
        const blockedId = randomId();
        await db.prepare(`INSERT INTO attendance (id,organisation_id,team_id,member_id,kind,status,risk_score,reasons,
            latitude,longitude,location_accuracy,distance_m,device_signal_hash,passkey_verified)
            VALUES (?,?,?,?,?,'blocked',80,?,?,?,?,?,?,?)`)
          .bind(blockedId, team.organisation_id, teamId, memberId, 'clock_in', JSON.stringify(reasons),
            latitude ?? null, longitude ?? null, gpsAccuracyM ?? null, distanceM,
            deviceSignal ? await sha256Hex(String(deviceSignal)) : null, passkeyVerified ? 1 : 0).run();
        await audit('attendance.clock', 'attendance', blockedId,
          { memberName: member.name, externalId: member.external_id, teamName: team.name, kind: 'clock_in', status: 'blocked', reasons },
          { organisationId: team.organisation_id });
        return json({ id: blockedId, decision: 'blocked', status: 'blocked', reasons, distanceM: Math.round(distanceM) }, 422);
      }
      const last = await db.prepare(
        `SELECT kind FROM attendance WHERE member_id=? AND team_id=? AND kind IN ('clock_in','clock_out')
         AND status<>'blocked' AND timestamp>=datetime('now','-18 hours')
         ORDER BY timestamp DESC LIMIT 1`)
        .bind(memberId, teamId).first();
      const kind = last?.kind === 'clock_in' ? 'clock_out' : 'clock_in';
      const status = kind === 'clock_in'
        ? clockInStatus(team.shift_start, team.grace_minutes, new Date())
        : 'present';
      const flagged = !passkeyVerified;
      const id = randomId();
      await db.prepare(`INSERT INTO attendance (id,organisation_id,team_id,member_id,kind,status,risk_score,reasons,
          latitude,longitude,location_accuracy,distance_m,device_signal_hash,passkey_verified)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(id, team.organisation_id, teamId, memberId, kind, flagged ? 'flagged' : status,
          flagged ? 40 : 0, JSON.stringify(flagged ? ['Passkey (fingerprint/face) not verified'] : []),
          latitude ?? null, longitude ?? null, gpsAccuracyM ?? null, distanceM,
          deviceSignal ? await sha256Hex(String(deviceSignal)) : null, passkeyVerified ? 1 : 0).run();
      await audit('attendance.clock', 'attendance', id,
        { memberName: member.name, externalId: member.external_id, teamName: team.name, kind, status: flagged ? 'flagged' : status, passkeyVerified },
        { organisationId: team.organisation_id });
      return json({ id, kind, status: flagged ? 'flagged' : status }, 201);
    }

    // ---------- Phase 2: public organisation / member entry ----------
    if (segments[0] === 'public' && segments[1] === 'organisations' && segments[2] && method === 'GET' && !segments[3]) {
      const org = await orgByInvite(db, decodeURIComponent(segments[2]));
      if (!org) return fail(404, 'Organisation not found. Check the invite code.');
      return json({ organisation: org });
    }
    if (segments[0] === 'public' && segments[1] === 'organisations' && segments[3] === 'courses' && method === 'GET') {
      const org = await orgByInvite(db, decodeURIComponent(segments[2]));
      if (!org) return fail(404, 'Organisation not found');
      const { results } = await allWithCourseCode(db, 'SELECT id,course_name,course_code,credit_units,department_name,programme,year_of_study,semester,session_year FROM courses WHERE organisation_id=? ORDER BY course_name', org.id);
      return json({ organisation: org, courses: results });
    }
    if (segments[0] === 'public' && segments[1] === 'organisations' && segments[3] === 'teams' && method === 'GET') {
      const org = await orgByInvite(db, decodeURIComponent(segments[2]));
      if (!org) return fail(404, 'Organisation not found');
      const { results } = await db.prepare('SELECT id,name,shift_start,shift_end,grace_minutes,radius_m,latitude,longitude FROM teams WHERE organisation_id=? ORDER BY name').bind(org.id).all();
      return json({ organisation: org, teams: results });
    }
    if (segments[0] === 'public' && segments[1] === 'organisations' && segments[3] === 'register' && method === 'POST') {
      const org = await orgByInvite(db, decodeURIComponent(segments[2]));
      if (!org) return fail(404, 'Organisation not found');
      const { name, externalId, courseIds = [], teamId } = body;
      const teamIds = [...new Set([...(Array.isArray(body.teamIds) ? body.teamIds : []), ...(teamId ? [teamId] : [])])];
      if (!name || !externalId) return fail(400, 'name and externalId (matric/staff ID) required');
      const existing = await db.prepare('SELECT *, credential_id IS NOT NULL AS passkey_enrolled FROM members WHERE organisation_id=? AND external_id=?').bind(org.id, externalId).first();
      if (existing) return json({ member: existing, organisation: org, alreadyRegistered: true,
        ...(await memberCoursePayload(db, existing)) });
      const id = randomId();
      // NBTE/NUC flow fields (migration 0003). Insert with them when the
      // columns exist; fall back gracefully until the migration is applied
      // to the live D1 database so registration never breaks.
      try {
        await db.prepare(`INSERT INTO members (id,organisation_id,department_id,name,external_id,department_name,programme,year_of_study,session_year,semester,semester_year,institution_name,institution_type,institution_regulator,nbte_institution_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
          .bind(id, org.id, body.departmentId ?? null, name, externalId, body.departmentName ?? null, body.programme ?? null, body.yearOfStudy ?? null, body.sessionYear ?? null, body.semester ?? null, body.semesterYear ?? null,
            body.institutionName ?? null, body.institutionType ?? null, body.institutionRegulator ?? null, body.nbteInstitutionId ?? null).run();
      } catch {
        await db.prepare(`INSERT INTO members (id,organisation_id,department_id,name,external_id,department_name,programme,year_of_study,session_year,semester,semester_year) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
          .bind(id, org.id, body.departmentId ?? null, name, externalId, body.departmentName ?? null, body.programme ?? null, body.yearOfStudy ?? null, body.sessionYear ?? null, body.semester ?? null, body.semesterYear ?? null).run();
      }
      // Automatically registered courses land as pre_registered; the student
      // confirms them with the Register courses step (or drops/adds first).
      const memberRow = { id, name, external_id: externalId, programme: body.programme ?? null,
        department_name: body.departmentName ?? null, year_of_study: body.yearOfStudy ?? null,
        semester: body.semester ?? null, session_year: body.sessionYear ?? null };
      const addedCourses = await addCoursesToMember(db, org, memberRow, {
        courseIds, curriculumCourses: body.curriculumCourses,
        status: org.type === 'institution' ? 'pre_registered' : 'registered',
        source: 'student-registration', level: body.yearOfStudy ?? null,
        semester: body.semester ?? null, sessionYear: body.sessionYear ?? null,
        programme: body.programme ?? null, departmentName: body.departmentName ?? null,
      });
      const curriculumEnrolled = addedCourses.length;
      const statements = [];
      if (teamId) {
        const team = await db.prepare('SELECT id FROM teams WHERE id=? AND organisation_id=?').bind(teamId, org.id).first();
        if (team) statements.push(db.prepare('INSERT OR IGNORE INTO team_members (id,member_id,team_id) VALUES (?,?,?)').bind(randomId(), id, teamId));
      }
      if (statements.length) await db.batch(statements);
      await audit('member.created', 'member', id,
        { name, externalId, courseCount: courseIds.length + curriculumEnrolled, curriculumCourseCount: curriculumEnrolled, institutionName: body.institutionName ?? null, programme: body.programme ?? null, teamAssigned: statements.length > 0, source: 'public-self-registration' },
        { organisationId: org.id, actorId: null });
      return json({ member: { id, name, external_id: externalId, passkey_enrolled: 0,
          programme: body.programme ?? null, year_of_study: body.yearOfStudy ?? null,
          semester: body.semester ?? null, session_year: body.sessionYear ?? null,
          department_name: body.departmentName ?? null },
        organisation: org, curriculumEnrolled, addedCourses,
        ...(await memberCoursePayload(db, memberRow)) }, 201);
    }
    if (segments[0] === 'public' && segments[1] === 'organisations' && segments[3] === 'member' && method === 'GET') {
      const org = await orgByInvite(db, decodeURIComponent(segments[2]));
      if (!org) return fail(404, 'Organisation not found');
      const externalId = url.searchParams.get('externalId');
      if (!externalId) return fail(400, 'externalId required');
      let member;
      try {
        member = await db.prepare('SELECT id,name,external_id,department_name,programme,year_of_study,session_year,semester,status,institution_name,institution_type,institution_regulator,photo,credential_id IS NOT NULL AS passkey_enrolled FROM members WHERE organisation_id=? AND external_id=?').bind(org.id, externalId).first();
      } catch { try {
        member = await db.prepare('SELECT id,name,external_id,department_name,programme,year_of_study,session_year,semester,status,institution_name,institution_type,institution_regulator,credential_id IS NOT NULL AS passkey_enrolled FROM members WHERE organisation_id=? AND external_id=?').bind(org.id, externalId).first();
      } catch {
        member = await db.prepare('SELECT id,name,external_id,department_name,programme,year_of_study,session_year,semester,status,credential_id IS NOT NULL AS passkey_enrolled FROM members WHERE organisation_id=? AND external_id=?').bind(org.id, externalId).first();
      } }
      if (!member) return fail(404, 'No member with that matric/staff ID in this organisation');
      const coursePayload = await memberCoursePayload(db, member);
      const enrollments = coursePayload.enrollments.map((e) => ({ id: e.course_id, ...e }));
      const { results: teams } = await db.prepare('SELECT t.id,t.name,t.shift_start,t.shift_end FROM team_members tm JOIN teams t ON t.id=tm.team_id WHERE tm.member_id=? ORDER BY t.name').bind(member.id).all();
      const { results: attendance } = await db.prepare('SELECT id,kind,status,timestamp,distance_m,reasons FROM attendance WHERE member_id=? ORDER BY timestamp DESC LIMIT 100').bind(member.id).all();
      return json({ organisation: org, member, enrollments, teams, attendance, totalCreditUnits: coursePayload.totalCreditUnits, preRegisteredCount: coursePayload.preRegisteredCount, carryoverCount: coursePayload.carryoverCount });
    }


    // Student course registration (public member flow: invite/school + matric,
    // same identity model as digital ID / check-in lookup).
    if (segments[0] === 'public' && segments[1] === 'organisations' && segments[3] === 'member'
        && segments[4] === 'courses' && method === 'POST') {
      const org = await orgByInvite(db, decodeURIComponent(segments[2]));
      if (!org) return fail(404, 'Organisation not found');
      if (org.type !== 'institution') return fail(400, 'Course registration is for institution accounts');
      const externalId = String(body.externalId ?? '').trim();
      if (!externalId) return fail(400, 'Matric number required');
      const member = await db.prepare('SELECT * FROM members WHERE organisation_id=? AND external_id=?')
        .bind(org.id, externalId).first();
      if (!member) return fail(404, 'No student with that matric number in this institution');
      const action = segments[5] ?? 'add';
      if (action === 'register') {
        // Confirm automatically registered (pre_registered) courses.
        let changed = 0;
        try {
          const before = await enrollmentRows(db, member.id);
          changed = before.filter((e) => e.status === 'pre_registered').length;
          await db.prepare(`UPDATE enrollments SET status='registered', registered_at=datetime('now')
            WHERE member_id=? AND status='pre_registered'`).bind(member.id).run();
        } catch { changed = 0; }
        await audit('enrollment.registered', 'member', member.id,
          { memberName: member.name, externalId: member.external_id, confirmedCount: changed },
          { organisationId: org.id, actorId: null });
        return json({ ok: true, confirmed: changed, ...(await memberCoursePayload(db, member)) });
      }
      if (action === 'drop') {
        if (body.all) {
          const before = await enrollmentRows(db, member.id);
          await db.prepare('DELETE FROM enrollments WHERE member_id=?').bind(member.id).run();
          await audit('enrollment.dropped_all', 'member', member.id,
            { memberName: member.name, externalId: member.external_id, droppedCount: before.length, source: 'student' },
            { organisationId: org.id, actorId: null });
          return json({ ok: true, dropped: before.length, ...(await memberCoursePayload(db, member)) });
        }
        if (!body.courseId) return fail(400, 'courseId required');
        const rows = await enrollmentRows(db, member.id);
        const target = rows.find((e) => e.course_id === body.courseId);
        if (!target) return fail(404, 'Course not in your register');
        await db.prepare('DELETE FROM enrollments WHERE member_id=? AND course_id=?')
          .bind(member.id, body.courseId).run();
        await audit('enrollment.dropped', 'member', member.id,
          { memberName: member.name, externalId: member.external_id, courseName: target.course_name, source: 'student' },
          { organisationId: org.id, actorId: null });
        return json({ ok: true, ...(await memberCoursePayload(db, member)) });
      }
      if (action === 'add') {
        const kind = ['carryover', 'borrowed'].includes(body.kind) ? body.kind
          : body.kind === 'pre_registered' ? 'pre_registered' : 'registered';
        const added = await addCoursesToMember(db, org, member, {
          courseIds: body.courseIds, curriculumCourses: body.curriculumCourses, status: kind,
          source: kind === 'carryover' ? 'carryover' : kind === 'borrowed' ? 'borrowed' : 'student',
          level: body.level ?? member.year_of_study, semester: body.semester ?? member.semester,
          sessionYear: body.sessionYear ?? member.session_year,
          programme: member.programme, departmentName: member.department_name,
        });
        if (!added.length) return fail(400, 'Select at least one course to add');
        await audit(kind === 'carryover' || kind === 'borrowed' ? 'enrollment.carryover_added' : 'enrollment.added',
          'member', member.id,
          { memberName: member.name, externalId: member.external_id, status: kind,
            level: body.level ?? null, semester: body.semester ?? null,
            sessionYear: body.sessionYear ?? null, courseCount: added.length, courses: added },
          { organisationId: org.id, actorId: null });
        return json({ ok: true, added, ...(await memberCoursePayload(db, member)) });
      }
      return fail(404, 'Unknown course registration action');
    }

    // ---------- Phase 2: staff accounts ----------
    if (path === 'users' && method === 'GET') {
      const denied = requireRole('admin'); if (denied) return denied;
      let results;
      try {
        ({ results } = await db.prepare('SELECT id,name,email,role,created_at,avatar FROM users WHERE organisation_id=? ORDER BY name').bind(auth.organisationId).all());
      } catch {
        ({ results } = await db.prepare('SELECT id,name,email,role,created_at FROM users WHERE organisation_id=? ORDER BY name').bind(auth.organisationId).all());
      }
      return json({ users: results });
    }
    if (path === 'users' && method === 'POST') {
      const denied = requireRole('admin'); if (denied) return denied;
      const { name, email, password, role } = body;
      if (!name || !email || !password || !['admin','lecturer','manager'].includes(role)) return fail(400, 'name, email, password and role (admin|lecturer|manager) required');
      const id = randomId();
      try {
        await db.prepare('INSERT INTO users (id,organisation_id,name,email,password_hash,role) VALUES (?,?,?,?,?,?)')
          .bind(id, auth.organisationId, name, email.toLowerCase(), await hashPassword(password), role).run();
      } catch { return fail(409, 'A staff account with that email already exists in this organisation'); }
      await audit('user.created', 'user', id, { name, email: email.toLowerCase(), role });
      return json({ id }, 201);
    }
    if (segments[0] === 'users' && segments[1] && method === 'DELETE') {
      const denied = requireRole('admin'); if (denied) return denied;
      if (segments[1] === auth.sub && auth.role !== 'super_admin') return fail(400, 'You cannot delete your own account');
      const target = await db.prepare('SELECT name,email,role FROM users WHERE id=? AND organisation_id=?').bind(segments[1], auth.organisationId).first();
      if (!target) return fail(404, 'Staff account not found');
      await db.prepare('DELETE FROM users WHERE id=? AND organisation_id=?').bind(segments[1], auth.organisationId).run();
      await audit('user.deleted', 'user', segments[1], { name: target.name, email: target.email, role: target.role });
      return json({ ok: true });
    }
    if (segments[0] === 'users' && segments[1] && !segments[2] && method === 'PATCH') {
      const denied = requireRole('admin'); if (denied) return denied;
      const target = await db.prepare('SELECT * FROM users WHERE id=? AND organisation_id=?')
        .bind(segments[1], auth.organisationId).first();
      if (!target) return fail(404, 'Staff account not found');
      if (body.role !== undefined && !['admin', 'lecturer', 'manager'].includes(body.role))
        return fail(400, 'Role must be admin, lecturer or manager. Super Admin cannot be granted here.');
      const email = body.email !== undefined ? String(body.email).trim().toLowerCase() : null;
      if (email !== null && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(400, 'Enter a valid email address');
      try {
        await db.prepare(`UPDATE users SET name=COALESCE(?,name),email=COALESCE(?,email),
            role=COALESCE(?,role) WHERE id=? AND organisation_id=?`)
          .bind(body.name?.trim() || null, email, body.role ?? null, segments[1], auth.organisationId).run();
      } catch { return fail(409, 'A staff account with that email already exists in this organisation'); }
      await audit('user.updated', 'user', segments[1],
        { name: body.name?.trim() || target.name, email: email ?? target.email, role: body.role ?? target.role });
      return json({ ok: true });
    }
    if (segments[0] === 'users' && segments[1] && segments[2] === 'reset-password' && method === 'POST') {
      const denied = requireRole('admin'); if (denied) return denied;
      const target = await db.prepare('SELECT * FROM users WHERE id=? AND organisation_id=?')
        .bind(segments[1], auth.organisationId).first();
      if (!target) return fail(404, 'Staff account not found');
      const org = await orgById(db, auth.organisationId);
      return resetUserPassword(db, env, audit, { target, org, body, origin: url.origin });
    }

    // ---------- Phase 2: dashboard / lists / boards ----------
    if (path === 'dashboard' && method === 'GET') {
      const denied = requireRole('admin','lecturer','manager'); if (denied) return denied;
      const one = async (sql, ...p) => (await db.prepare(sql).bind(...p).first())?.n ?? 0;
      const orgId = auth.organisationId;
      const [members, courses, teams, departments, activeSessions, flagged, todayAttendance, presentToday, lateToday] = await Promise.all([
        one('SELECT COUNT(*) n FROM members WHERE organisation_id=?', orgId),
        one('SELECT COUNT(*) n FROM courses WHERE organisation_id=?', orgId),
        one('SELECT COUNT(*) n FROM teams WHERE organisation_id=?', orgId),
        one('SELECT COUNT(*) n FROM departments WHERE organisation_id=?', orgId),
        one('SELECT COUNT(*) n FROM sessions WHERE organisation_id=? AND is_active=1', orgId),
        one("SELECT COUNT(*) n FROM attendance WHERE organisation_id=? AND status='flagged'", orgId),
        one("SELECT COUNT(*) n FROM attendance WHERE organisation_id=? AND date(timestamp,'+1 hour')=date('now','+1 hour')", orgId),
        one("SELECT COUNT(DISTINCT member_id) n FROM attendance WHERE organisation_id=? AND date(timestamp,'+1 hour')=date('now','+1 hour') AND kind='clock_in' AND status IN ('present','verified','manual')", orgId),
        one("SELECT COUNT(DISTINCT member_id) n FROM attendance WHERE organisation_id=? AND date(timestamp,'+1 hour')=date('now','+1 hour') AND kind='clock_in' AND status='late'", orgId),
      ]);
      let recent;
      try {
        ({ results: recent } = await db.prepare(
          `SELECT a.id,a.kind,a.status,a.timestamp,a.risk_score,m.name AS member_name,m.external_id,m.photo AS member_photo
           FROM attendance a JOIN members m ON m.id=a.member_id WHERE a.organisation_id=? ORDER BY a.timestamp DESC LIMIT 12`).bind(orgId).all());
      } catch {
        ({ results: recent } = await db.prepare(
          `SELECT a.id,a.kind,a.status,a.timestamp,a.risk_score,m.name AS member_name,m.external_id
           FROM attendance a JOIN members m ON m.id=a.member_id WHERE a.organisation_id=? ORDER BY a.timestamp DESC LIMIT 12`).bind(orgId).all());
      }
      return json({ stats: { members, courses, teams, departments, activeSessions, flagged, todayAttendance, presentToday, lateToday, absentToday: Math.max(members - presentToday - lateToday, 0) }, recent });
    }
    if (path === 'sessions' && method === 'GET') {
      const denied = requireRole('admin','lecturer','manager'); if (denied) return denied;
      const { results } = await allWithCourseCode(db,
        `SELECT s.id,s.course_id,s.title,s.start_time,s.end_time,s.is_active,s.radius_m,s.latitude,s.longitude,
                c.course_name,c.course_code,
                (SELECT COUNT(*) FROM attendance a WHERE a.session_id=s.id AND a.status IN ('verified','present')) AS verified_count,
                (SELECT COUNT(*) FROM attendance a WHERE a.session_id=s.id AND a.status='flagged') AS flagged_count,
                (SELECT COUNT(*) FROM attendance a WHERE a.session_id=s.id AND a.status='blocked') AS blocked_count,
                (SELECT COUNT(*) FROM enrollments e WHERE e.course_id=s.course_id) AS enrolled_count
         FROM sessions s LEFT JOIN courses c ON c.id=s.course_id
         WHERE s.organisation_id=? ORDER BY s.start_time DESC LIMIT 200`, auth.organisationId);
      return json({ sessions: results });
    }
    if (segments[0] === 'sessions' && segments[1] && !segments[2] && method === 'GET') {
      const denied = requireRole('admin','lecturer','manager'); if (denied) return denied;
      const session = await firstWithCourseCode(db,
        `SELECT s.id,s.course_id,s.title,s.start_time,s.end_time,s.is_active,s.radius_m,s.latitude,s.longitude,c.course_name,c.course_code
         FROM sessions s LEFT JOIN courses c ON c.id=s.course_id WHERE s.id=? AND s.organisation_id=?`,
        segments[1], auth.organisationId);
      if (!session) return fail(404, 'Session not found');
      let enrolled, attendance;
      try {
        ({ results: enrolled } = await db.prepare(
          'SELECT m.id,m.name,m.external_id,m.department_name,m.photo FROM enrollments e JOIN members m ON m.id=e.member_id WHERE e.course_id=? ORDER BY m.name')
          .bind(session.course_id).all());
        ({ results: attendance } = await db.prepare(
          `SELECT a.*,m.name AS member_name,m.external_id,m.photo AS member_photo FROM attendance a JOIN members m ON m.id=a.member_id
           WHERE a.session_id=? ORDER BY a.timestamp`).bind(session.id).all());
      } catch { // migration 0009 not applied yet
        ({ results: enrolled } = await db.prepare(
          'SELECT m.id,m.name,m.external_id,m.department_name FROM enrollments e JOIN members m ON m.id=e.member_id WHERE e.course_id=? ORDER BY m.name')
          .bind(session.course_id).all());
        ({ results: attendance } = await db.prepare(
          `SELECT a.*,m.name AS member_name,m.external_id FROM attendance a JOIN members m ON m.id=a.member_id
           WHERE a.session_id=? ORDER BY a.timestamp`).bind(session.id).all());
      }
      return json({ session, enrolled, attendance });
    }
    if (path === 'attendance' && method === 'GET') {
      const denied = requireRole('admin','lecturer','manager'); if (denied) return denied;
      const status = url.searchParams.get('status');
      const kind = url.searchParams.get('kind');
      const from = url.searchParams.get('from');
      const to = url.searchParams.get('to');
      const search = url.searchParams.get('search');
      let sql = `SELECT a.id,a.session_id,a.team_id,a.member_id,a.kind,a.status,a.risk_score,a.reasons,a.timestamp,
                        a.distance_m,a.passkey_verified,a.is_manual_override,a.override_reason,a.review_decision,a.review_note,
                        m.name AS member_name,m.external_id,m.department_name,c.course_name,c.course_code,t.name AS team_name
                 FROM attendance a JOIN members m ON m.id=a.member_id
                 LEFT JOIN sessions s ON s.id=a.session_id LEFT JOIN courses c ON c.id=s.course_id
                 LEFT JOIN teams t ON t.id=a.team_id WHERE a.organisation_id=?`;
      const params = [auth.organisationId];
      if (status) { sql += ' AND a.status=?'; params.push(status); }
      if (kind) { sql += ' AND a.kind=?'; params.push(kind); }
      if (from) { sql += " AND date(a.timestamp,'+1 hour')>=date(?)"; params.push(from); }
      if (to) { sql += " AND date(a.timestamp,'+1 hour')<=date(?)"; params.push(to); }
      if (search) { sql += ' AND (m.name LIKE ? OR m.external_id LIKE ?)'; params.push(`%${search}%`, `%${search}%`); }
      sql += ' ORDER BY a.timestamp DESC LIMIT 1000';
      let results;
      try {
        ({ results } = await allWithCourseCode(db,
          sql.replace('m.name AS member_name', 'm.name AS member_name,m.photo AS member_photo'), ...params));
      } catch { // migration 0009 not applied yet
        ({ results } = await allWithCourseCode(db, sql, ...params));
      }
      return json({ attendance: results });
    }
    if (path === 'enrollments' && method === 'GET') {
      const denied = requireRole('admin','lecturer','manager'); if (denied) return denied;
      let results;
      try {
        ({ results } = await db.prepare(
          `SELECT e.member_id,e.course_id,e.status,e.source,e.level,e.semester,e.session_year,
                  c.course_name,c.course_code,c.credit_units
           FROM enrollments e JOIN courses c ON c.id=e.course_id WHERE c.organisation_id=?`)
          .bind(auth.organisationId).all());
      } catch {
        ({ results } = await db.prepare(
          `SELECT e.member_id,e.course_id,'registered' AS status,c.course_name
           FROM enrollments e JOIN courses c ON c.id=e.course_id WHERE c.organisation_id=?`)
          .bind(auth.organisationId).all());
      }
      return json({ enrollments: results });
    }
    if (path === 'team-members' && method === 'GET') {
      const denied = requireRole('admin','lecturer','manager'); if (denied) return denied;
      const { results } = await db.prepare(
        `SELECT tm.member_id,tm.team_id,t.name AS team_name FROM team_members tm JOIN teams t ON t.id=tm.team_id
         WHERE t.organisation_id=?`).bind(auth.organisationId).all();
      return json({ teamMembers: results });
    }
    if (path === 'audit' && method === 'GET') {
      const denied = requireRole('admin','lecturer','manager'); if (denied) return denied;
      const actionPrefix = url.searchParams.get('action');
      const search = url.searchParams.get('q');
      const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit') ?? '200', 10) || 200, 1), 500);
      let sql = `SELECT a.id,a.actor_id,u.name AS actor_name,u.role AS actor_role,a.action,
                        a.entity_type,a.entity_id,a.details,a.created_at
                 FROM audit_log a LEFT JOIN users u ON u.id=a.actor_id
                 WHERE a.organisation_id=?`;
      const params = [auth.organisationId];
      if (actionPrefix) { sql += ' AND a.action LIKE ?'; params.push(`${actionPrefix}%`); }
      if (search) { sql += ' AND (a.action LIKE ? OR a.details LIKE ? OR a.entity_type LIKE ? OR u.name LIKE ?)';
        params.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`); }
      sql += ' ORDER BY a.created_at DESC, a.rowid DESC LIMIT ?';
      params.push(limit);
      const { results } = await db.prepare(sql).bind(...params).all();
      return json({ audit: results.map((r) => ({ ...r, actor_name: r.actor_name ?? 'System / member' })) });
    }
    if (path === 'reports/monthly' && method === 'GET') {
      const denied = requireRole('admin','manager'); if (denied) return denied;
      const month = url.searchParams.get('month') || lagosDateString().slice(0, 7);
      const { results } = await db.prepare(
        `SELECT m.id AS member_id,m.name,m.external_id,m.department_name,
           COUNT(DISTINCT CASE WHEN a.kind='clock_in' AND a.status IN ('present','verified','manual') THEN date(a.timestamp,'+1 hour') END) AS present_days,
           COUNT(DISTINCT CASE WHEN a.kind='clock_in' AND a.status='late' THEN date(a.timestamp,'+1 hour') END) AS late_days,
           COUNT(DISTINCT CASE WHEN a.kind='clock_in' AND a.status='flagged' THEN date(a.timestamp,'+1 hour') END) AS flagged_days,
           SUM(CASE WHEN a.kind='clock_out' THEN 1 ELSE 0 END) AS check_outs,
           MIN(CASE WHEN a.kind='clock_in' THEN a.timestamp END) AS first_check_in,
           MAX(CASE WHEN a.kind='clock_out' THEN a.timestamp END) AS last_check_out
         FROM members m LEFT JOIN attendance a ON a.member_id=m.id AND strftime('%Y-%m',a.timestamp,'+1 hour')=?
         WHERE m.organisation_id=? GROUP BY m.id ORDER BY m.name`).bind(month, auth.organisationId).all();
      await audit(url.searchParams.get('format') === 'csv' ? 'report.exported' : 'report.generated', 'report', null,
        { report: 'monthly-payroll', month, format: url.searchParams.get('format') ?? 'json', rows: results.length });
      if (url.searchParams.get('format') === 'csv') {
        return new Response(toCsv(['member_id','name','external_id','department_name','present_days','late_days','flagged_days','check_outs','first_check_in','last_check_out'], results),
          { headers: { 'content-type': 'text/csv', 'content-disposition': `attachment; filename="attendix-payroll-${month}.csv"` } });
      }
      return json({ month, summary: results });
    }
    if (path === 'reports/course-attendance' && method === 'GET') {
      const denied = requireRole('admin','lecturer'); if (denied) return denied;
      const { results } = await allWithCourseCode(db,
        `SELECT c.id AS course_id,c.course_name,c.course_code,m.id AS member_id,m.name,m.external_id,
           (SELECT COUNT(*) FROM sessions s WHERE s.course_id=c.id) AS total_sessions,
           (SELECT COUNT(DISTINCT a.session_id) FROM attendance a JOIN sessions s2 ON s2.id=a.session_id
             WHERE s2.course_id=c.id AND a.member_id=m.id AND a.status IN ('verified','present','manual','flagged')) AS attended_sessions
         FROM enrollments e JOIN courses c ON c.id=e.course_id JOIN members m ON m.id=e.member_id
         WHERE c.organisation_id=? ORDER BY c.course_name,m.name`, auth.organisationId);
      await audit('report.generated', 'report', null, { report: 'course-attendance', rows: results.length });
      return json({ courseAttendance: results });
    }

    // ---------- Phase 2: structure/member maintenance ----------
    if (segments[0] === 'departments' && segments[1] && method === 'DELETE') {
      const denied = requireRole('admin'); if (denied) return denied;
      const dept = await db.prepare('SELECT name,kind FROM departments WHERE id=? AND organisation_id=?').bind(segments[1], auth.organisationId).first();
      await db.prepare('DELETE FROM departments WHERE id=? AND organisation_id=?').bind(segments[1], auth.organisationId).run();
      await audit('department.deleted', 'department', segments[1], { name: dept?.name ?? null, kind: dept?.kind ?? null });
      return json({ ok: true });
    }
    if (segments[0] === 'courses' && segments[1] && method === 'PATCH') {
      const denied = requireRole('admin','lecturer'); if (denied) return denied;
      let departmentId = body.departmentId ?? null;
      if (!departmentId && body.departmentName) {
        const existingDept = await db.prepare(
          'SELECT id FROM departments WHERE organisation_id=? AND lower(name)=lower(?)')
          .bind(auth.organisationId, body.departmentName).first();
        if (existingDept) departmentId = existingDept.id;
        else {
          departmentId = randomId();
          await db.prepare('INSERT INTO departments (id,organisation_id,name,kind) VALUES (?,?,?,?)')
            .bind(departmentId, auth.organisationId, body.departmentName, 'department').run();
          await audit('department.created', 'department', departmentId,
            { name: body.departmentName, kind: 'department', source: 'NBTE/NUC breakdown' });
        }
      }
      try {
        await db.prepare(`UPDATE courses SET course_name=COALESCE(?,course_name),department_name=COALESCE(?,department_name),
            department_id=COALESCE(?,department_id),
            lecturer_id=COALESCE(?,lecturer_id),programme=COALESCE(?,programme),year_of_study=COALESCE(?,year_of_study),
            semester=COALESCE(?,semester),session_year=COALESCE(?,session_year),
            course_code=COALESCE(?,course_code),credit_units=COALESCE(?,credit_units),source=COALESCE(?,source)
            WHERE id=? AND organisation_id=?`)
          .bind(body.courseName ?? null, body.departmentName ?? null, departmentId, body.lecturerId ?? null, body.programme ?? null,
            body.yearOfStudy ?? null, body.semester ?? null, body.sessionYear ?? null,
            body.courseCode ?? null,
            Number.isFinite(Number(body.creditUnits)) && body.creditUnits !== '' && body.creditUnits != null ? Number(body.creditUnits) : null,
            body.source ?? null, segments[1], auth.organisationId).run();
      } catch {
        await db.prepare(`UPDATE courses SET course_name=COALESCE(?,course_name),department_name=COALESCE(?,department_name),
            lecturer_id=COALESCE(?,lecturer_id),programme=COALESCE(?,programme),year_of_study=COALESCE(?,year_of_study),
            semester=COALESCE(?,semester),session_year=COALESCE(?,session_year) WHERE id=? AND organisation_id=?`)
          .bind(body.courseName ?? null, body.departmentName ?? null, body.lecturerId ?? null, body.programme ?? null,
            body.yearOfStudy ?? null, body.semester ?? null, body.sessionYear ?? null, segments[1], auth.organisationId).run();
      }
      await audit('course.updated', 'course', segments[1],
        { courseName: body.courseName ?? null, departmentName: body.departmentName ?? null });
      return json({ ok: true });
    }
    if (segments[0] === 'courses' && segments[1] && method === 'DELETE') {
      const denied = requireRole('admin','lecturer'); if (denied) return denied;
      const course = await db.prepare('SELECT course_name FROM courses WHERE id=? AND organisation_id=?').bind(segments[1], auth.organisationId).first();
      await db.prepare('DELETE FROM courses WHERE id=? AND organisation_id=?').bind(segments[1], auth.organisationId).run();
      await audit('course.deleted', 'course', segments[1], { courseName: course?.course_name ?? null });
      return json({ ok: true });
    }
    if (segments[0] === 'teams' && segments[1] && method === 'PATCH') {
      const denied = requireRole('admin','manager'); if (denied) return denied;
      const existing = await db.prepare('SELECT * FROM teams WHERE id=? AND organisation_id=?')
        .bind(segments[1], auth.organisationId).first();
      if (!existing) return fail(404, 'Team / shift not found');
      const { fields, error } = readTeam(body, { partial: true });
      if (error) return fail(400, error);
      if (fields.department_id && !(await db.prepare('SELECT id FROM departments WHERE id=? AND organisation_id=?')
        .bind(fields.department_id, auth.organisationId).first())) return fail(400, 'Department / unit not found in this organisation');
      if (fields.manager_id && !(await db.prepare('SELECT id FROM users WHERE id=? AND organisation_id=?')
        .bind(fields.manager_id, auth.organisationId).first())) return fail(400, 'Manager not found in this organisation');
      const merged = { ...existing, ...fields };
      await db.prepare(`UPDATE teams SET name=?,shift_start=?,shift_end=?,grace_minutes=?,
          manager_id=?,department_id=?,latitude=?,longitude=?,radius_m=? WHERE id=? AND organisation_id=?`)
        .bind(merged.name, merged.shift_start ?? null, merged.shift_end ?? null, merged.grace_minutes ?? 10,
          merged.manager_id ?? null, merged.department_id ?? null, merged.latitude ?? null,
          merged.longitude ?? null, merged.radius_m ?? DEFAULT_RADIUS_M, segments[1], auth.organisationId).run();
      await audit('team.updated', 'team', segments[1],
        { name: merged.name, shiftStart: merged.shift_start ?? null, shiftEnd: merged.shift_end ?? null });
      return json({ ok: true });
    }
    if (segments[0] === 'teams' && segments[1] && method === 'DELETE') {
      const denied = requireRole('admin','manager'); if (denied) return denied;
      const team = await db.prepare('SELECT name FROM teams WHERE id=? AND organisation_id=?').bind(segments[1], auth.organisationId).first();
      await db.prepare('DELETE FROM teams WHERE id=? AND organisation_id=?').bind(segments[1], auth.organisationId).run();
      await audit('team.deleted', 'team', segments[1], { name: team?.name ?? null });
      return json({ ok: true });
    }
    if (segments[0] === 'members' && segments[1] && !segments[2] && method === 'PATCH') {
      const denied = requireRole('admin','lecturer','manager'); if (denied) return denied;
      const member = await memberInOrg(db, segments[1], auth.organisationId);
      if (!member) return fail(404, 'Member not found');
      if (body.externalId && String(body.externalId).trim() !== member.external_id) {
        const clash = await db.prepare('SELECT id FROM members WHERE organisation_id=? AND external_id=? AND id<>?')
          .bind(auth.organisationId, String(body.externalId).trim(), member.id).first();
        if (clash) return fail(409, 'Another student already uses that matric/staff ID in this organisation');
      }
      try {
        await db.prepare(`UPDATE members SET name=COALESCE(?,name),external_id=COALESCE(?,external_id),
            department_name=COALESCE(?,department_name),programme=COALESCE(?,programme),
            year_of_study=COALESCE(?,year_of_study),session_year=COALESCE(?,session_year),
            semester=COALESCE(?,semester),status=COALESCE(?,status),
            institution_name=COALESCE(?,institution_name),institution_type=COALESCE(?,institution_type),
            institution_regulator=COALESCE(?,institution_regulator)
            WHERE id=? AND organisation_id=?`)
          .bind(body.name ?? null, body.externalId ? String(body.externalId).trim() : null,
            body.departmentName ?? null, body.programme ?? null, body.yearOfStudy ?? null,
            body.sessionYear ?? null, body.semester ?? null, body.status ?? null,
            body.institutionName ?? null, body.institutionType ?? null, body.institutionRegulator ?? null,
            segments[1], auth.organisationId).run();
      } catch {
        await db.prepare(`UPDATE members SET name=COALESCE(?,name),external_id=COALESCE(?,external_id),
            department_name=COALESCE(?,department_name),programme=COALESCE(?,programme),
            year_of_study=COALESCE(?,year_of_study),session_year=COALESCE(?,session_year),
            semester=COALESCE(?,semester),status=COALESCE(?,status)
            WHERE id=? AND organisation_id=?`)
          .bind(body.name ?? null, body.externalId ? String(body.externalId).trim() : null,
            body.departmentName ?? null, body.programme ?? null, body.yearOfStudy ?? null,
            body.sessionYear ?? null, body.semester ?? null, body.status ?? null,
            segments[1], auth.organisationId).run();
      }
      if (Array.isArray(body.courseIds)) {
        await db.prepare('DELETE FROM enrollments WHERE member_id=?').bind(member.id).run();
        const org = await orgById(db, auth.organisationId);
        await addCoursesToMember(db, org, member,
          { courseIds: body.courseIds, status: 'registered', source: 'staff-assigned' });
      }
      if (Array.isArray(body.teamIds)) {
        await db.prepare('DELETE FROM team_members WHERE member_id=?').bind(member.id).run();
        if (body.teamIds.length) await db.batch(body.teamIds.map((teamId) =>
          db.prepare('INSERT OR IGNORE INTO team_members (id,member_id,team_id) VALUES (?,?,?)').bind(randomId(), member.id, teamId)));
      }
      await audit('member.updated', 'member', member.id,
        { memberName: body.name ?? member.name, externalId: member.external_id, status: body.status ?? null,
          enrollmentsChanged: Array.isArray(body.courseIds), courseCount: Array.isArray(body.courseIds) ? body.courseIds.length : null,
          teamsChanged: Array.isArray(body.teamIds), teamCount: Array.isArray(body.teamIds) ? body.teamIds.length : null });
      return json({ ok: true });
    }
    if (segments[0] === 'members' && segments[1] && !segments[2] && method === 'DELETE') {
      const denied = requireRole('admin'); if (denied) return denied;
      const member = await memberInOrg(db, segments[1], auth.organisationId);
      if (!member) return fail(404, 'Member not found');
      const enrollments = await enrollmentRows(db, member.id).catch(() => []);
      const attendanceCount = (await db.prepare('SELECT COUNT(*) n FROM attendance WHERE member_id=?')
        .bind(member.id).first())?.n ?? 0;
      // Hard delete: enrollments, attendance, passkey credentials and team
      // links cascade with the member row. The audit entry remains.
      await db.prepare('DELETE FROM members WHERE id=? AND organisation_id=?').bind(segments[1], auth.organisationId).run();
      await audit('member.deleted', 'member', segments[1],
        { memberName: member.name, externalId: member.external_id,
          droppedCourseCount: enrollments.length, attendanceRecordsRemoved: attendanceCount });
      return json({ ok: true });
    }

    // ---------- reports ----------
    if (path === 'reports/attendance' && method === 'GET') {
      const denied = requireRole('admin', 'lecturer', 'manager'); if (denied) return denied;
      const { results } = await db.prepare(
        `SELECT a.timestamp, m.name AS member_name, m.external_id, a.kind, a.status,
                a.risk_score, a.distance_m, a.reasons
         FROM attendance a JOIN members m ON m.id=a.member_id
         WHERE a.organisation_id=? ORDER BY a.timestamp DESC LIMIT 5000`)
        .bind(auth.organisationId).all();
      await audit(url.searchParams.get('format') === 'csv' ? 'report.exported' : 'report.generated', 'report', null,
        { report: 'attendance', format: url.searchParams.get('format') ?? 'json', rows: results.length });
      if (url.searchParams.get('format') === 'csv') {
        return new Response(toCsv(
          ['timestamp', 'member_name', 'external_id', 'kind', 'status', 'risk_score', 'distance_m', 'reasons'], results),
          { headers: { 'content-type': 'text/csv', 'content-disposition': 'attachment; filename="attendix-attendance.csv"' } });
      }
      return json({ attendance: results });
    }

    // ---------- Class / department (team / unit) analysis ----------
    if (path === 'analysis' && method === 'GET') {
      const denied = requireRole('admin', 'lecturer', 'manager'); if (denied) return denied;
      const scope = url.searchParams.get('scope') ?? 'course';
      const scopeId = url.searchParams.get('id');
      const threshold = url.searchParams.get('threshold') ?? 75;
      if (!scopeId) return fail(400, 'Choose a course/class, department, team or unit to analyse');
      const orgId = auth.organisationId;
      let scopeName; let members = []; let events = []; let records = []; const expectedByMember = {};
      const memberRow = (m) => ({ id: m.id, name: m.name, externalId: m.external_id, departmentName: m.department_name ?? null });
      const recordRow = (a, eventId) => ({ memberId: a.member_id, eventId, status: a.status,
        overrideReason: a.override_reason ?? null, isManual: !!a.is_manual_override, timestamp: a.timestamp });

      if (scope === 'course' || scope === 'department') {
        let courseIds;
        if (scope === 'course') {
          const course = await db.prepare('SELECT * FROM courses WHERE id=? AND organisation_id=?')
            .bind(scopeId, orgId).first();
          if (!course) return fail(404, 'Course/class not found');
          scopeName = course.course_name; courseIds = [course.id];
          ({ results: members } = await db.prepare(
            `SELECT m.* FROM enrollments e JOIN members m ON m.id=e.member_id
             WHERE e.course_id=? AND m.organisation_id=? ORDER BY m.name`).bind(scopeId, orgId).all());
        } else {
          const dept = await db.prepare('SELECT * FROM departments WHERE id=? AND organisation_id=?')
            .bind(scopeId, orgId).first();
          if (!dept) return fail(404, 'Department not found');
          scopeName = dept.name;
          const { results: courses } = await db.prepare(
            'SELECT id FROM courses WHERE organisation_id=? AND (department_id=? OR department_name=?)')
            .bind(orgId, dept.id, dept.name).all();
          courseIds = courses.map((c) => c.id);
          ({ results: members } = await db.prepare(
            `SELECT * FROM members WHERE organisation_id=? AND (department_id=? OR department_name=?) ORDER BY name`)
            .bind(orgId, dept.id, dept.name).all());
        }
        const sessions = courseIds.length ? (await db.prepare(
          `SELECT s.id,s.course_id,s.title,s.start_time,c.course_name FROM sessions s LEFT JOIN courses c ON c.id=s.course_id
           WHERE s.organisation_id=? AND s.course_id IN (${courseIds.map(() => '?').join(',')})
           ORDER BY s.start_time`).bind(orgId, ...courseIds).all()).results : [];
        events = sessions.map((s) => ({ id: s.id, label: s.title || s.course_name || 'Session', timestamp: s.start_time }));
        const sessionIds = sessions.map((s) => s.id);
        records = sessionIds.length ? (await db.prepare(
          `SELECT * FROM attendance WHERE organisation_id=? AND kind='session'
           AND session_id IN (${sessionIds.map(() => '?').join(',')})`).bind(orgId, ...sessionIds).all())
          .results.map((a) => recordRow(a, a.session_id)) : [];
        // Expected = sessions of in-scope courses each student is enrolled in.
        const enrollments = courseIds.length ? (await db.prepare(
          `SELECT member_id,course_id FROM enrollments WHERE course_id IN (${courseIds.map(() => '?').join(',')})`)
          .bind(...courseIds).all()).results : [];
        const courseOfSession = Object.fromEntries(sessions.map((s) => [s.id, s.course_id]));
        for (const m of members) {
          const myCourses = new Set(enrollments.filter((e) => e.member_id === m.id).map((e) => e.course_id));
          expectedByMember[m.id] = scope === 'course'
            ? sessionIds
            : sessionIds.filter((sid) => myCourses.has(courseOfSession[sid]));
        }
      } else if (scope === 'team' || scope === 'unit') {
        let teamIds;
        if (scope === 'team') {
          const team = await db.prepare('SELECT * FROM teams WHERE id=? AND organisation_id=?')
            .bind(scopeId, orgId).first();
          if (!team) return fail(404, 'Team/shift not found');
          scopeName = team.name; teamIds = [team.id];
          ({ results: members } = await db.prepare(
            `SELECT m.* FROM team_members tm JOIN members m ON m.id=tm.member_id
             WHERE tm.team_id=? AND m.organisation_id=? ORDER BY m.name`).bind(scopeId, orgId).all());
        } else {
          const dept = await db.prepare('SELECT * FROM departments WHERE id=? AND organisation_id=?')
            .bind(scopeId, orgId).first();
          if (!dept) return fail(404, 'Unit not found');
          scopeName = dept.name;
          const { results: teams } = await db.prepare(
            'SELECT id FROM teams WHERE organisation_id=? AND department_id=?').bind(orgId, dept.id).all();
          teamIds = teams.map((t) => t.id);
          ({ results: members } = await db.prepare(
            `SELECT DISTINCT m.* FROM members m LEFT JOIN team_members tm ON tm.member_id=m.id
             WHERE m.organisation_id=? AND (m.department_id=? OR m.department_name=?
               OR tm.team_id IN (${teamIds.length ? teamIds.map(() => '?').join(',') : "''"}))
             ORDER BY m.name`).bind(orgId, dept.id, dept.name, ...teamIds).all());
        }
        const clockRows = teamIds.length ? (await db.prepare(
          `SELECT * FROM attendance WHERE organisation_id=? AND kind='clock_in'
           AND team_id IN (${teamIds.map(() => '?').join(',')}) ORDER BY timestamp`)
          .bind(orgId, ...teamIds).all()).results : [];
        const days = [...new Set(clockRows.map((a) => lagosDateOfTimestamp(a.timestamp)))].sort();
        events = days.map((d) => ({ id: d, label: d, timestamp: `${d}T00:00:00` }));
        records = clockRows.map((a) => recordRow(a, lagosDateOfTimestamp(a.timestamp)));
        for (const m of members) expectedByMember[m.id] = days;
      } else {
        return fail(400, 'scope must be course, department, team or unit');
      }

      const analysis = buildAnalysis({
        scopeType: scope, scopeName, threshold,
        members: members.map(memberRow), events, records, expectedByMember,
      });
      await audit(url.searchParams.get('format') === 'csv' ? 'report.exported' : 'report.generated', 'report', null,
        { report: 'analysis', scope, scopeName, threshold: analysis.threshold, members: members.length });
      if (url.searchParams.get('format') === 'csv') {
        const rows = analysis.members.map((r) => ({
          name: r.name, external_id: r.externalId, department: r.departmentName ?? '',
          expected: r.expected, attended: r.attended, absent: r.absent, late: r.late,
          flagged: r.flagged, manual_bypass: r.manual, attendance_pct: r.attendancePct ?? '',
          absence_streak: r.absenceStreak,
          category: r.notAttending ? 'Not attending' : r.atRisk ? `Below ${analysis.threshold}% — liable to fail` : r.strong ? 'Strong' : 'On track',
        }));
        return new Response(toCsv(
          ['name', 'external_id', 'department', 'expected', 'attended', 'absent', 'late', 'flagged', 'manual_bypass', 'attendance_pct', 'absence_streak', 'category'], rows),
          { headers: { 'content-type': 'text/csv', 'content-disposition': `attachment; filename="attendix-analysis-${scope}.csv"` } });
      }
      return json({ analysis });
    }

    // ---------- Artificial Intelligence insights ----------
    if (path === 'insights' && method === 'GET') {
      const denied = requireRole('admin', 'lecturer', 'manager'); if (denied) return denied;
      const orgId = auth.organisationId;
      const [org, recordsQ, membersQ, coursesQ, teamsQ, sessionsQ, enrollmentsQ, teamMembersQ, dismissedQ] =
        await Promise.all([
          db.prepare('SELECT type FROM organisations WHERE id=?').bind(orgId).first(),
          db.prepare(
            `SELECT a.id, a.member_id, a.session_id, a.timestamp, a.status, a.kind,
                    a.device_signal_hash, a.distance_m, a.passkey_verified,
                    a.is_manual_override, a.reviewed_by, s.radius_m
             FROM attendance a LEFT JOIN sessions s ON s.id=a.session_id
             WHERE a.organisation_id=? ORDER BY a.timestamp`).bind(orgId).all(),
          db.prepare('SELECT id,name,external_id,credential_id FROM members WHERE organisation_id=?')
            .bind(orgId).all(),
          db.prepare(
            `SELECT c.id, c.course_name AS name,
                    (SELECT COUNT(*) FROM enrollments e WHERE e.course_id=c.id) AS memberCount
             FROM courses c WHERE c.organisation_id=?`).bind(orgId).all(),
          db.prepare(
            `SELECT t.id, t.name,
                    (SELECT COUNT(*) FROM team_members tm WHERE tm.team_id=t.id) AS memberCount
             FROM teams t WHERE t.organisation_id=?`).bind(orgId).all(),
          db.prepare('SELECT id,course_id,team_id,is_active,start_time FROM sessions WHERE organisation_id=?')
            .bind(orgId).all(),
          db.prepare(
            `SELECT e.member_id, e.course_id FROM enrollments e
             JOIN members m ON m.id=e.member_id WHERE m.organisation_id=?`).bind(orgId).all(),
          db.prepare(
            `SELECT tm.member_id, tm.team_id FROM team_members tm
             JOIN members m ON m.id=tm.member_id WHERE m.organisation_id=?`).bind(orgId).all(),
          db.prepare(
            `SELECT kind, title FROM ai_insights
             WHERE organisation_id=? AND dismissed_by IS NOT NULL`).bind(orgId).all(),
        ]);
      const institution = org?.type !== 'company';
      // Anomaly/proxy patterns first, then analytics from whatever data exists.
      let anomalies = detectAnomalies(recordsQ.results);
      let modelGenerated = false;
      if (env.GEMINI_API_KEY && anomalies.length) {
        const narrative = await geminiNarrative(env.GEMINI_API_KEY, anomalies).catch(() => null);
        if (narrative) { anomalies = narrative; modelGenerated = true; }
      }
      anomalies = anomalies.map((i) => ({ ...i, modelGenerated }));
      const analytics = buildAnalyticsInsights({
        organisationType: org?.type,
        members: membersQ.results,
        groups: institution ? coursesQ.results : teamsQ.results,
        sessions: sessionsQ.results,
        records: recordsQ.results,
        enrollments: enrollmentsQ.results,
        teamMembers: teamMembersQ.results,
      }).map((i) => ({ ...i, modelGenerated: false }));
      // Dedupe: respect dismissals (stable kind+title), replace the previous
      // undismissed generated set instead of accumulating rows on every GET.
      const dismissed = new Set(dismissedQ.results.map((d) => `${d.kind}|${d.title}`));
      const seen = new Set();
      const insights = [...anomalies, ...analytics].filter((i) => {
        const key = `${i.kind}|${i.title}`;
        if (dismissed.has(key) || seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      await db.prepare('DELETE FROM ai_insights WHERE organisation_id=? AND dismissed_by IS NULL')
        .bind(orgId).run();
      for (const insight of insights) {
        insight.id = randomId();
        await db.prepare(`INSERT INTO ai_insights (id,organisation_id,kind,severity,title,summary,evidence,model_generated)
            VALUES (?,?,?,?,?,?,?,?)`)
          .bind(insight.id, orgId, insight.kind, insight.severity, insight.title,
            insight.summary, JSON.stringify(insight.evidence), insight.modelGenerated ? 1 : 0).run();
      }
      return json({
        insights,
        modelGenerated: insights.some((i) => i.modelGenerated),
        note: 'Insights flag patterns for human review; they do not prove proxy sign-in.',
      });
    }
    if (segments[0] === 'insights' && segments[2] === 'dismiss' && method === 'POST') {
      const denied = requireRole('admin', 'lecturer', 'manager'); if (denied) return denied;
      await db.prepare('UPDATE ai_insights SET dismissed_by=?, dismiss_note=? WHERE id=? AND organisation_id=?')
        .bind(actorUserId, body.note ?? null, segments[1], auth.organisationId).run();
      await audit('insight.dismissed', 'ai_insight', segments[1], { note: body.note ?? null });
      return json({ ok: true });
    }

    // ---------- Super Admin platform oversight + full management ----------
    // Oversight across every organisation, manage-organisation mode
    // (full organisation dashboard), password resets, user edit/delete,
    // verify/unverify, suspend/activate and organisation deletion.
    // Server-enforced super_admin only; every action audit-logged.
    if (segments[0] === 'super' && segments[1] && !['status', 'setup'].includes(segments[1])) {
      const denied = requireRole('super_admin'); if (denied) return denied;
      if ((await superAdminCount(db)) === null) {
        return fail(503, 'Super Admin is not available yet — database migration 0007 must be applied first.');
      }
      const count = async (sql, ...params) => {
        try { const row = await db.prepare(sql).bind(...params).first(); return row?.n ?? 0; }
        catch { return 0; }
      };

      if (path === 'super/overview' && method === 'GET') {
        const today = lagosDateString();
        const [orgTotal, orgInstitution, orgCompany, orgVerified, orgPending, orgSuspended,
          users, members, students, employees, courses, sessions, activeSessions,
          attendanceTotal, attendanceToday, flagged, blocked, manual] = await Promise.all([
          count('SELECT COUNT(*) n FROM organisations'),
          count("SELECT COUNT(*) n FROM organisations WHERE type='institution'"),
          count("SELECT COUNT(*) n FROM organisations WHERE type='company'"),
          count('SELECT COUNT(*) n FROM organisations WHERE email_verified=1'),
          count('SELECT COUNT(*) n FROM organisations WHERE email_verified=0'),
          count('SELECT COUNT(*) n FROM organisations WHERE suspended=1'),
          count('SELECT COUNT(*) n FROM users'),
          count('SELECT COUNT(*) n FROM members'),
          count(`SELECT COUNT(*) n FROM members m JOIN organisations o ON o.id=m.organisation_id WHERE o.type='institution'`),
          count(`SELECT COUNT(*) n FROM members m JOIN organisations o ON o.id=m.organisation_id WHERE o.type='company'`),
          count('SELECT COUNT(*) n FROM courses'),
          count('SELECT COUNT(*) n FROM sessions'),
          count('SELECT COUNT(*) n FROM sessions WHERE is_active=1'),
          count('SELECT COUNT(*) n FROM attendance'),
          count("SELECT COUNT(*) n FROM attendance WHERE date(timestamp,'+1 hour')=date(?)", today),
          count("SELECT COUNT(*) n FROM attendance WHERE status='flagged'"),
          count("SELECT COUNT(*) n FROM attendance WHERE status='blocked'"),
          count("SELECT COUNT(*) n FROM attendance WHERE status='manual'"),
        ]);
        return json({ overview: {
          organisations: { total: orgTotal, institution: orgInstitution, company: orgCompany,
            verified: orgVerified, pendingVerification: orgPending, suspended: orgSuspended },
          users, members, students, employees, courses,
          sessions, activeSessions,
          attendance: { total: attendanceTotal, today: attendanceToday, flagged, blocked, manual },
          emailProvider: emailProviderConfigured(env),
        } });
      }

      if (path === 'super/organisations' && method === 'GET') {
        const q = (url.searchParams.get('q') || '').trim().toLowerCase();
        const type = url.searchParams.get('type');
        const status = url.searchParams.get('status');
        let results;
        const base = (cols) => `SELECT o.${cols.split(',').join(',o.')},o.created_at,
            (SELECT COUNT(*) FROM members m WHERE m.organisation_id=o.id) AS members_count,
            (SELECT COUNT(*) FROM users u WHERE u.organisation_id=o.id) AS users_count,
            (SELECT COUNT(*) FROM attendance a WHERE a.organisation_id=o.id) AS attendance_count
          FROM organisations o ORDER BY o.created_at DESC`;
        try {
          ({ results } = await db.prepare(base(ORG_LOGO_COLUMNS)).all());
        } catch {
         try {
          ({ results } = await db.prepare(base(ORG_PROFILE_COLUMNS)).all());
         } catch {
          ({ results } = await db.prepare(base(ORG_PROFILE_COLUMNS_NO_SUSPEND)).all());
          results = results.map((r) => ({ ...r, suspended: 0, suspended_at: null, suspension_reason: null }));
         }
        }
        const filtered = results.filter((o) =>
          (!type || o.type === type) &&
          (!status || (status === 'verified' ? o.email_verified === 1
            : status === 'pending' ? o.email_verified === 0
            : status === 'suspended' ? Boolean(o.suspended)
            : status === 'active' ? !o.suspended : true)) &&
          (!q || [o.name, o.profile_code, o.institution_email, o.invite_code]
            .some((v) => String(v ?? '').toLowerCase().includes(q))));
        return json({ organisations: filtered });
      }

      if (segments[1] === 'organisations' && segments[2] && !segments[3] && method === 'GET') {
        const org = await orgById(db, segments[2]);
        if (!org) return fail(404, 'Organisation not found');
        const [usersQ, counts, recentAudit] = await Promise.all([
          db.prepare('SELECT id,name,email,role,created_at,avatar FROM users WHERE organisation_id=? ORDER BY created_at')
            .bind(org.id).all()
            .catch(() => db.prepare('SELECT id,name,email,role,created_at FROM users WHERE organisation_id=? ORDER BY created_at')
              .bind(org.id).all()),
          Promise.all([
            count('SELECT COUNT(*) n FROM members WHERE organisation_id=?', org.id),
            count('SELECT COUNT(*) n FROM courses WHERE organisation_id=?', org.id),
            count('SELECT COUNT(*) n FROM teams WHERE organisation_id=?', org.id),
            count('SELECT COUNT(*) n FROM sessions WHERE organisation_id=?', org.id),
            count('SELECT COUNT(*) n FROM attendance WHERE organisation_id=?', org.id),
            count("SELECT COUNT(*) n FROM attendance WHERE organisation_id=? AND status='flagged'", org.id),
          ]),
          db.prepare(`SELECT a.id,a.action,a.entity_type,a.entity_id,a.details,a.created_at,
              COALESCE(u.name, s.name) AS actor_name, COALESCE(u.role, CASE WHEN s.id IS NOT NULL THEN 'super_admin' END) AS actor_role
            FROM audit_log a LEFT JOIN users u ON u.id=a.actor_id
            LEFT JOIN super_admins s ON s.id=a.actor_id
            WHERE a.organisation_id=? ORDER BY a.created_at DESC, a.rowid DESC LIMIT 25`)
            .bind(org.id).all().catch(() => ({ results: [] })),
        ]);
        const [members, courses, teams, sessions, attendance, flagged] = counts;
        return json({ organisation: org, users: usersQ.results,
          counts: { members, courses, teams, sessions, attendance, flagged },
          recentAudit: recentAudit.results });
      }

      if (path === 'super/exit-manage' && method === 'POST') {
        const managedOrgId = auth.organisationId ?? null;
        const row = await db.prepare('SELECT id,name,email FROM super_admins WHERE id=?')
          .bind(auth.sub).first().catch(() => null);
        if (!row) return fail(401, 'Sign in required');
        await audit('super.manage_exited', 'organisation', managedOrgId,
          { organisationId: managedOrgId }, { organisationId: managedOrgId });
        const token = await signSession(
          { sub: row.id, organisationId: null, role: 'super_admin', name: row.name }, env.SESSION_SECRET);
        return json({ user: { id: row.id, name: row.name, email: row.email, role: 'super_admin', managing: false },
          organisation: null }, 200, { 'set-cookie': sessionCookie(token) });
      }

      if (segments[1] === 'organisations' && segments[2] && segments[3] && method === 'POST') {
        const org = await orgById(db, segments[2]);
        if (!org) return fail(404, 'Organisation not found');
        const action = segments[3];
        const reason = String(body.reason ?? '').trim().slice(0, 300);
        if (action === 'manage') {
          // Enter full organisation dashboard as Super Admin. Session
          // carries this organisationId; every org API stays scoped to it.
          const row = await db.prepare('SELECT id,name,email FROM super_admins WHERE id=?')
            .bind(auth.sub).first().catch(() => null);
          if (!row) return fail(401, 'Sign in required');
          await audit('super.manage_started', 'organisation', org.id,
            { name: org.name, type: org.type }, { organisationId: org.id });
          const token = await signSession(
            { sub: row.id, organisationId: org.id, role: 'super_admin', name: row.name, managing: true },
            env.SESSION_SECRET);
          return json({ user: { id: row.id, name: row.name, email: row.email, role: 'super_admin', managing: true },
            organisation: org }, 200, { 'set-cookie': sessionCookie(token) });
        }
        if (action === 'unverify') {
          if (!reason) return fail(400, 'State the reason for removing verification from this organisation.');
          await db.prepare('UPDATE organisations SET email_verified=0 WHERE id=?').bind(org.id).run();
          await audit('super.organisation_unverified', 'organisation', org.id,
            { name: org.name, type: org.type, reason }, { organisationId: org.id });
          return json({ ok: true, organisation: await orgById(db, org.id) });
        }
        if (action === 'suspend') {
          if (!reason) return fail(400, 'State the reason for suspending this organisation.');
          await db.prepare("UPDATE organisations SET suspended=1,suspended_at=datetime('now'),suspension_reason=? WHERE id=?")
            .bind(reason, org.id).run();
          await audit('super.organisation_suspended', 'organisation', org.id,
            { name: org.name, type: org.type, reason }, { organisationId: org.id });
          return json({ ok: true, organisation: await orgById(db, org.id) });
        }
        if (action === 'activate') {
          await db.prepare('UPDATE organisations SET suspended=0,suspended_at=NULL,suspension_reason=NULL WHERE id=?')
            .bind(org.id).run();
          await audit('super.organisation_activated', 'organisation', org.id,
            { name: org.name, type: org.type, reason: reason || null }, { organisationId: org.id });
          return json({ ok: true, organisation: await orgById(db, org.id) });
        }
        if (action === 'verify') {
          if (!reason) return fail(400, 'State the reason for manually verifying this organisation.');
          await db.prepare('UPDATE organisations SET email_verified=1 WHERE id=?').bind(org.id).run();
          await db.prepare("UPDATE email_verifications SET consumed_at=datetime('now') WHERE organisation_id=? AND consumed_at IS NULL")
            .bind(org.id).run().catch(() => {});
          await audit('super.organisation_manually_verified', 'organisation', org.id,
            { name: org.name, type: org.type, reason }, { organisationId: org.id });
          return json({ ok: true, organisation: await orgById(db, org.id) });
        }
        if (action === 'resend-verification') {
          if (org.type !== 'institution') return fail(400, 'Only institution accounts verify an institution email.');
          if (org.email_verified) return fail(400, 'This organisation email is already verified.');
          const admin = await db.prepare("SELECT id,email FROM users WHERE organisation_id=? AND role='admin' ORDER BY created_at LIMIT 1")
            .bind(org.id).first();
          const email = org.institution_email || admin?.email;
          if (!admin || !email) return fail(400, 'No admin email found for this organisation.');
          const sent = await issueVerificationCode(db, env, audit,
            { orgId: org.id, userId: admin.id, email, organisationName: org.name, origin: url.origin });
          await audit('super.verification_resent', 'organisation', org.id,
            { name: org.name, email, delivery: sent.delivery, provider: sent.provider },
            { organisationId: org.id });
          return json({ ok: true, delivery: sent.delivery, provider: sent.provider, email });
        }
        return fail(404, 'Unknown Super Admin action');
      }

      if (segments[1] === 'organisations' && segments[2] && !segments[3] && method === 'DELETE') {
        const org = await orgById(db, segments[2]);
        if (!org) return fail(404, 'Organisation not found');
        if (String(body.confirmName ?? '').trim() !== org.name) {
          return fail(400, `Type the organisation name exactly to delete it: ${org.name}`);
        }
        const counts = {
          users: await count('SELECT COUNT(*) n FROM users WHERE organisation_id=?', org.id),
          members: await count('SELECT COUNT(*) n FROM members WHERE organisation_id=?', org.id),
          courses: await count('SELECT COUNT(*) n FROM courses WHERE organisation_id=?', org.id),
          attendance: await count('SELECT COUNT(*) n FROM attendance WHERE organisation_id=?', org.id),
        };
        // Platform audit entry (organisation_id NULL) survives the cascade.
        await audit('super.organisation_deleted', 'organisation', org.id,
          { name: org.name, type: org.type, profileCode: org.profile_code ?? null,
            institutionEmail: org.institution_email ?? null, ...counts },
          { organisationId: null });
        // Explicit child deletes (email_verifications has no FK cascade);
        // the rest cascade from organisations, but delete in order anyway
        // so behaviour does not depend on FK enforcement.
        const del = (sql) => db.prepare(sql).bind(org.id);
        await db.batch([
          del('DELETE FROM email_verifications WHERE organisation_id=?'),
          del('DELETE FROM attendance WHERE organisation_id=?'),
          del('DELETE FROM sessions WHERE organisation_id=?'),
          del('DELETE FROM ai_insights WHERE organisation_id=?'),
          del('DELETE FROM audit_log WHERE organisation_id=?'),
          del('DELETE FROM courses WHERE organisation_id=?'),
          del('DELETE FROM teams WHERE organisation_id=?'),
          del('DELETE FROM members WHERE organisation_id=?'),
          del('DELETE FROM departments WHERE organisation_id=?'),
          del('DELETE FROM users WHERE organisation_id=?'),
          del('DELETE FROM organisations WHERE id=?'),
        ]).catch(async () => {
          // Pre-migration tables may be absent; fall back to cascade delete.
          await db.prepare('DELETE FROM organisations WHERE id=?').bind(org.id).run();
        });
        const gone = await orgById(db, org.id);
        if (gone) return fail(400, 'Organisation could not be deleted. Try again.');
        return json({ ok: true, deleted: { id: org.id, name: org.name, ...counts } });
      }

      if (segments[1] === 'users' && segments[2] && segments[3] === 'reset-password' && method === 'POST') {
        const target = await db.prepare('SELECT * FROM users WHERE id=?').bind(segments[2]).first();
        if (!target) return fail(404, 'Staff account not found');
        const org = await orgById(db, target.organisation_id);
        return resetUserPassword(db, env, audit, { target, org, body, origin: url.origin });
      }
      if (segments[1] === 'users' && segments[2] && !segments[3] && method === 'PATCH') {
        const target = await db.prepare('SELECT * FROM users WHERE id=?').bind(segments[2]).first();
        if (!target) return fail(404, 'Staff account not found');
        if (body.role !== undefined && !['admin', 'lecturer', 'manager'].includes(body.role))
          return fail(400, 'Role must be admin, lecturer or manager. Super Admin cannot be granted here.');
        const email = body.email !== undefined ? String(body.email).trim().toLowerCase() : null;
        if (email !== null && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(400, 'Enter a valid email address');
        try {
          await db.prepare('UPDATE users SET name=COALESCE(?,name),email=COALESCE(?,email),role=COALESCE(?,role) WHERE id=?')
            .bind(body.name?.trim() || null, email, body.role ?? null, target.id).run();
        } catch { return fail(409, 'A staff account with that email already exists in this organisation'); }
        await audit('user.updated', 'user', target.id,
          { name: body.name?.trim() || target.name, email: email ?? target.email, role: body.role ?? target.role },
          { organisationId: target.organisation_id });
        return json({ ok: true });
      }
      if (segments[1] === 'users' && segments[2] && !segments[3] && method === 'DELETE') {
        const target = await db.prepare('SELECT * FROM users WHERE id=?').bind(segments[2]).first();
        if (!target) return fail(404, 'Staff account not found');
        await db.prepare('DELETE FROM users WHERE id=?').bind(target.id).run();
        await audit('user.deleted', 'user', target.id,
          { name: target.name, email: target.email, role: target.role },
          { organisationId: target.organisation_id });
        return json({ ok: true });
      }

      if (path === 'super/users' && method === 'GET') {
        const q = (url.searchParams.get('q') || '').trim().toLowerCase();
        let results;
        try {
          ({ results } = await db.prepare(
            `SELECT u.id,u.name,u.email,u.role,u.created_at,u.organisation_id,u.avatar,
                    o.name AS organisation_name,o.type AS organisation_type
             FROM users u JOIN organisations o ON o.id=u.organisation_id
             ORDER BY u.created_at DESC LIMIT 500`).all());
        } catch {
          ({ results } = await db.prepare(
            `SELECT u.id,u.name,u.email,u.role,u.created_at,u.organisation_id,
                    o.name AS organisation_name,o.type AS organisation_type
             FROM users u JOIN organisations o ON o.id=u.organisation_id
             ORDER BY u.created_at DESC LIMIT 500`).all());
        }
        const filtered = q ? results.filter((u) =>
          [u.name, u.email, u.role, u.organisation_name]
            .some((v) => String(v ?? '').toLowerCase().includes(q))) : results;
        return json({ users: filtered });
      }

      if (path === 'super/audit' && method === 'GET') {
        const actionPrefix = url.searchParams.get('action');
        const search = url.searchParams.get('q');
        const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit') ?? '200', 10) || 200, 1), 500);
        let sql = `SELECT a.id,a.organisation_id,o.name AS organisation_name,a.actor_id,
              COALESCE(u.name, s.name) AS actor_name,
              COALESCE(u.role, CASE WHEN s.id IS NOT NULL THEN 'super_admin' END) AS actor_role,
              a.action,a.entity_type,a.entity_id,a.details,a.created_at
            FROM audit_log a
            LEFT JOIN organisations o ON o.id=a.organisation_id
            LEFT JOIN users u ON u.id=a.actor_id
            LEFT JOIN super_admins s ON s.id=a.actor_id
            WHERE 1=1`;
        const params = [];
        if (actionPrefix) { sql += ' AND a.action LIKE ?'; params.push(`${actionPrefix}%`); }
        if (search) {
          sql += ' AND (a.action LIKE ? OR a.details LIKE ? OR o.name LIKE ? OR u.name LIKE ? OR s.name LIKE ?)';
          params.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`);
        }
        sql += ' ORDER BY a.created_at DESC, a.rowid DESC LIMIT ?';
        params.push(limit);
        const { results } = await db.prepare(sql).bind(...params).all();
        return json({ audit: results.map((r) => ({ ...r, actor_name: r.actor_name ?? 'System / member' })) });
      }

      if (path === 'super/health' && method === 'GET') {
        const tables = ['organisations', 'users', 'super_admins', 'members', 'courses', 'teams',
          'sessions', 'attendance', 'audit_log', 'ai_insights', 'email_verifications'];
        const counts = {};
        for (const table of tables) counts[table] = await count(`SELECT COUNT(*) n FROM ${table}`);
        return json({ health: {
          emailProvider: emailProviderConfigured(env),
          emailFromConfigured: Boolean(env.EMAIL_FROM),
          geminiConfigured: Boolean(env.GEMINI_API_KEY),
          superAdmins: counts.super_admins,
          counts,
        } });
      }
      return fail(404, 'Unknown Super Admin route');
    }

    // ---------- WebAuthn ----------
    if (path === 'webauthn/register/options' && method === 'POST') {
      const member = await db.prepare('SELECT * FROM members WHERE id=?').bind(body.memberId).first();
      if (!member) return fail(404, 'Member not found');
      const challenge = b64url(crypto.getRandomValues(new Uint8Array(32)));
      await storeChallenge(db, member.id, challenge, 'register');
      return json({
        challenge,
        rp: { id: rpId(env, request), name: 'Attendix' },
        user: { id: b64url(new TextEncoder().encode(member.id)), name: member.external_id, displayName: member.name },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { userVerification: 'preferred', residentKey: 'preferred' },
        attestation: 'none',
        timeout: 60000,
      });
    }
    if (path === 'webauthn/register/verify' && method === 'POST') {
      const member = await db.prepare('SELECT * FROM members WHERE id=?').bind(body.memberId).first();
      if (!member) return fail(404, 'Member not found');
      const challenge = await takeChallenge(db, member.id, 'register');
      if (!challenge) return fail(400, 'No pending registration challenge (expired or already used)');
      const verified = await verifyRegistration({
        response: body.response, expectedChallenge: challenge,
        expectedOrigin: new URL(request.url).origin, rpId: rpId(env, request),
      });
      await db.batch([
        db.prepare('INSERT OR REPLACE INTO webauthn_credentials (id,member_id,public_key_jwk,sign_count,transports) VALUES (?,?,?,?,?)')
          .bind(verified.credentialId, member.id, JSON.stringify(verified.publicKeyJwk),
            verified.signCount, JSON.stringify(body.response?.transports ?? [])),
        db.prepare('UPDATE members SET credential_id=? WHERE id=?').bind(verified.credentialId, member.id),
      ]);
      await audit('member.passkey_enrolled', 'member', member.id,
        { memberName: member.name, externalId: member.external_id },
        { organisationId: member.organisation_id, actorId: null });
      return json({ ok: true, credentialId: verified.credentialId, userVerified: verified.userVerified });
    }
    if (path === 'webauthn/auth/options' && method === 'POST') {
      const member = await db.prepare('SELECT * FROM members WHERE id=?').bind(body.memberId).first();
      if (!member?.credential_id) return fail(404, 'No passkey enrolled for this member');
      const challenge = b64url(crypto.getRandomValues(new Uint8Array(32)));
      await storeChallenge(db, member.id, challenge, 'authenticate');
      return json({
        challenge, rpId: rpId(env, request), timeout: 60000,
        allowCredentials: [{ type: 'public-key', id: member.credential_id }],
        userVerification: 'preferred',
      });
    }

    return fail(404, 'Unknown API route');
  } catch (err) {
    // Never show technical errors to users (tester finding: raw UNIQUE
    // constraint text reached the UI). Map known cases, calm fallback else.
    const msg = String(err?.message ?? '');
    if (/UNIQUE constraint failed: members/i.test(msg)) return fail(409, 'That matric/staff ID is already registered in this organisation.');
    if (/UNIQUE constraint failed: departments/i.test(msg)) return fail(409, 'A department/unit with that name already exists.');
    if (/UNIQUE constraint failed: users/i.test(msg)) return fail(409, 'A staff account with that email already exists in this organisation.');
    if (/UNIQUE|constraint/i.test(msg)) return fail(409, 'That record already exists. Check for a duplicate and try again.');
    if (/FOREIGN KEY/i.test(msg)) return fail(400, 'A linked record was not found. Refresh and try again.');
    return fail(400, 'Something could not be completed. Check the details and try again.');
  }
}

function makeTemporaryPassword() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  const chars = [...bytes].map((b) => alphabet[b % alphabet.length]);
  return `Attendix-${chars.slice(0, 4).join('')}-${chars.slice(4, 8).join('')}-${chars.slice(8).join('')}`;
}
/**
 * Admin/Super Admin password reset: sets a temporary password (returned
 * once to the caller, optionally emailed to the user), flags the account
 * must_change_password (migration 0008, graceful before it), audit-logged
 * with target name/email — the password itself is never logged/stored.
 */
async function resetUserPassword(db, env, audit, { target, org, body, origin }) {
  const temporaryPassword = makeTemporaryPassword();
  const passwordHash = await hashPassword(temporaryPassword);
  let mustChangeFlagged = true;
  try {
    await db.prepare('UPDATE users SET password_hash=?,must_change_password=1 WHERE id=?')
      .bind(passwordHash, target.id).run();
  } catch {
    mustChangeFlagged = false;
    await db.prepare('UPDATE users SET password_hash=? WHERE id=?')
      .bind(passwordHash, target.id).run();
  }
  let delivery = 'not_requested'; let provider = null;
  if (body?.sendEmail) {
    const base = String(env.APP_URL || origin || 'https://attendixv2.fidetv.online').replace(/\/$/, '');
    const sent = await sendPasswordResetEmail(env, {
      to: target.email, name: target.name,
      organisationName: org?.name ?? 'your organisation',
      temporaryPassword, loginUrl: `${base}/login`,
    });
    delivery = sent.delivery; provider = sent.provider;
  }
  await audit('user.password_reset', 'user', target.id,
    { name: target.name, email: target.email, role: target.role,
      organisationName: org?.name ?? null, emailed: Boolean(body?.sendEmail), delivery },
    { organisationId: target.organisation_id });
  return json({ ok: true, temporaryPassword, mustChangePassword: mustChangeFlagged,
    delivery, provider, user: { id: target.id, name: target.name, email: target.email } });
}

async function verificationCodeHash(env, orgId, email, code) {
  return sha256Hex(`${orgId}:${email}:${code}:${env.SESSION_SECRET}`);
}
/** Create + send a fresh 6-digit code. Code itself is never stored/logged. */
async function issueVerificationCode(db, env, audit, { orgId, userId, email, organisationName, origin }) {
  const code = generateVerificationCode();
  const token = generateVerificationToken();
  const now = new Date();
  const expires = new Date(now.getTime() + VERIFICATION_TTL_MINUTES * 60000);
  await db.prepare(`INSERT INTO email_verifications
      (id,organisation_id,user_id,email,code_hash,token_hash,expires_at,attempts,last_sent_at)
      VALUES (?,?,?,?,?,?,?,0,?)`)
    .bind(randomId(), orgId, userId, email,
      await verificationCodeHash(env, orgId, email, code),
      await verificationCodeHash(env, orgId, email, token),
      expires.toISOString(), now.toISOString()).run();
  const base = String(env.APP_URL || origin || 'https://attendixv2.fidetv.online').replace(/\/$/, '');
  const verifyUrl = `${base}/verify-email?email=${encodeURIComponent(email)}&token=${encodeURIComponent(token)}`;
  const sent = await sendVerificationEmail(env, { to: email, code, organisationName, verifyUrl });
  await audit('organisation.email_verification_sent', 'organisation', orgId,
    { email, delivery: sent.delivery, provider: sent.provider },
    { organisationId: orgId, actorId: userId });
  return sent;
}
function makeInviteCode(name) {
  const prefix = String(name || 'ATT').replace(/[^a-z0-9]/gi, '').slice(0, 4).toUpperCase() || 'ATT';
  const suffix = b64url(crypto.getRandomValues(new Uint8Array(4))).replace(/[^a-z0-9]/gi, '').slice(0, 5).toUpperCase();
  return `${prefix}-${suffix}`;
}
const ORG_COLUMNS = 'id,name,type,radius_m,invite_code,latitude,longitude';
const ORG_PROFILE_COLUMNS = `${ORG_COLUMNS},profile_code,profile_regulator,institution_type,institution_state,institution_ownership,email_verified,institution_email,suspended,suspended_at,suspension_reason`;
const ORG_LOGO_COLUMNS = `${ORG_PROFILE_COLUMNS},logo`;
const ORG_PROFILE_COLUMNS_NO_SUSPEND = `${ORG_COLUMNS},profile_code,profile_regulator,institution_type,institution_state,institution_ownership,email_verified,institution_email`;
async function orgSelect(db, where, ...params) {
  try {
    // Migration 0009: organisation logo.
    return await db.prepare(`SELECT ${ORG_LOGO_COLUMNS} FROM organisations WHERE ${where}`).bind(...params).first();
  } catch {
   try {
    return await db.prepare(`SELECT ${ORG_PROFILE_COLUMNS} FROM organisations WHERE ${where}`).bind(...params).first();
   } catch {
    try {
      // Migration 0007 not applied yet: suspension fields absent.
      return await db.prepare(`SELECT ${ORG_PROFILE_COLUMNS_NO_SUSPEND} FROM organisations WHERE ${where}`).bind(...params).first();
    } catch {
      try {
        // Migration 0006 not applied yet: verification fields absent.
        return await db.prepare(`SELECT ${ORG_COLUMNS},profile_code,profile_regulator,institution_type,institution_state,institution_ownership FROM organisations WHERE ${where}`).bind(...params).first();
      } catch {
        // Migration 0004 not applied yet: profile fields simply absent.
        return db.prepare(`SELECT ${ORG_COLUMNS} FROM organisations WHERE ${where}`).bind(...params).first();
      }
    }
   }
  }
}
async function orgByInvite(db, code) {
  if (!code) return null;
  return orgSelect(db, 'invite_code=? OR id=?', String(code).trim().toUpperCase(), String(code).trim());
}
async function orgById(db, id) {
  return orgSelect(db, 'id=?', id);
}
/** Organisation holding a profile code, null if none, 'unmigrated' if 0004 pending. */
async function orgByProfile(db, regulator, code) {
  const where = 'profile_regulator=? AND lower(profile_code)=?';
  const params = [regulator, String(code).trim().toLowerCase()];
  try {
    return await db.prepare(`SELECT ${ORG_LOGO_COLUMNS} FROM organisations WHERE ${where}`)
      .bind(...params).first() ?? null;
  } catch {
   try {
    return await db.prepare(`SELECT ${ORG_PROFILE_COLUMNS} FROM organisations WHERE ${where}`)
      .bind(...params).first() ?? null;
   } catch {
    try {
      return await db.prepare(`SELECT ${ORG_PROFILE_COLUMNS_NO_SUSPEND} FROM organisations WHERE ${where}`)
        .bind(...params).first() ?? null;
    } catch {
      try {
        return await db.prepare(`SELECT ${ORG_COLUMNS},profile_code,profile_regulator,institution_type,institution_state,institution_ownership FROM organisations WHERE ${where}`)
          .bind(...params).first() ?? null;
      } catch {
        return 'unmigrated';
      }
    }
   }
  }
}
/** Validate institution profile fields from a setup/link request body. */
function readProfile(body) {
  const code = String(body.profileCode ?? '').trim().toLowerCase();
  const regulator = String(body.profileRegulator ?? '').trim().toUpperCase();
  if (!code && !regulator) return null;
  if (!code || !['NBTE', 'NUC'].includes(regulator)) {
    return { error: 'Enter the institution profile code and regulator (NBTE or NUC), or search by institution name to find the code.' };
  }
  if (code.length > 120) return { error: 'Profile code is too long — check the code and try again.' };
  return {
    code, regulator,
    institutionName: String(body.institutionName ?? '').trim().slice(0, 200) || null,
    institutionType: String(body.institutionType ?? '').trim().slice(0, 80) || null,
    institutionState: String(body.institutionState ?? '').trim().slice(0, 80) || null,
    institutionOwnership: String(body.institutionOwnership ?? '').trim().slice(0, 80) || null,
  };
}

// ---------- course registration (migration 0005, graceful pre-migration) ----------
const ENROLLMENT_STATUSES = ['pre_registered', 'registered', 'carryover', 'borrowed'];
async function enrollmentRows(db, memberId) {
  try {
    const { results } = await db.prepare(
      `SELECT e.id AS enrollment_id,e.course_id,e.status,e.source,e.level,e.semester,e.session_year,e.registered_at,
              c.course_name,c.course_code,c.credit_units,c.department_name,c.programme,c.year_of_study,c.semester AS course_semester,c.source AS course_source
       FROM enrollments e JOIN courses c ON c.id=e.course_id WHERE e.member_id=? ORDER BY c.course_name`)
      .bind(memberId).all();
    return results;
  } catch {
    try {
      const { results } = await db.prepare(
        `SELECT e.id AS enrollment_id,e.course_id,'registered' AS status,NULL AS source,NULL AS level,NULL AS semester,NULL AS session_year,NULL AS registered_at,
                c.course_name,c.course_code,c.credit_units,c.department_name,c.programme,c.year_of_study,c.semester AS course_semester,c.source AS course_source
         FROM enrollments e JOIN courses c ON c.id=e.course_id WHERE e.member_id=? ORDER BY c.course_name`)
        .bind(memberId).all();
      return results;
    } catch {
      const { results } = await db.prepare(
        `SELECT e.id AS enrollment_id,e.course_id,'registered' AS status,c.course_name,c.department_name,c.programme,c.year_of_study
         FROM enrollments e JOIN courses c ON c.id=e.course_id WHERE e.member_id=? ORDER BY c.course_name`)
        .bind(memberId).all();
      return results.map((r) => ({ ...r, course_code: null, credit_units: null, source: null }));
    }
  }
}
const creditTotal = (rows) => rows.reduce((sum, r) => sum + (Number(r.credit_units) || 0), 0);
async function insertEnrollment(db, memberId, courseId, opts = {}) {
  const status = ENROLLMENT_STATUSES.includes(opts.status) ? opts.status : 'registered';
  try {
    await db.prepare(
      `INSERT INTO enrollments (id,member_id,course_id,status,source,level,semester,session_year,registered_at)
       VALUES (?,?,?,?,?,?,?,?, CASE WHEN ?='pre_registered' THEN NULL ELSE datetime('now') END)
       ON CONFLICT(member_id,course_id) DO UPDATE SET status=excluded.status,source=excluded.source,
         level=excluded.level,semester=excluded.semester,session_year=excluded.session_year,
         registered_at=COALESCE(enrollments.registered_at,excluded.registered_at)`)
      .bind(randomId(), memberId, courseId, status, opts.source ?? null, opts.level ?? null,
        opts.semester ?? null, opts.sessionYear ?? null, status).run();
  } catch {
    await db.prepare('INSERT OR IGNORE INTO enrollments (id,member_id,course_id) VALUES (?,?,?)')
      .bind(randomId(), memberId, courseId).run();
  }
}
async function findOrCreateCurriculumCourse(db, org, cc, ctx = {}) {
  const code = String(cc?.code ?? '').trim().slice(0, 20);
  const title = String(cc?.title ?? '').trim().slice(0, 160);
  if (!code || !title) return null;
  const courseName = `${code} — ${title}`;
  let course = null;
  try {
    course = await db.prepare('SELECT id,course_name,course_code,credit_units FROM courses WHERE organisation_id=? AND course_code=? AND programme IS ? AND year_of_study IS ? AND semester IS ?')
      .bind(org.id, code, ctx.programme ?? null, ctx.level ?? null, ctx.semester ?? null).first();
  } catch { /* course_code column not migrated yet */ }
  if (!course) {
    course = await db.prepare('SELECT id,course_name FROM courses WHERE organisation_id=? AND course_name=?')
      .bind(org.id, courseName).first();
  }
  if (!course) {
    const courseId = randomId();
    try {
      await db.prepare(`INSERT INTO courses (id,organisation_id,course_name,department_name,programme,year_of_study,semester,session_year,course_code,credit_units,source) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(courseId, org.id, courseName, ctx.departmentName ?? null, ctx.programme ?? null,
          ctx.level ?? null, ctx.semester ?? null, ctx.sessionYear ?? null,
          code, Number.isFinite(Number(cc.creditUnits)) ? Number(cc.creditUnits) : null,
          String(cc.source ?? 'NBTE curriculum').slice(0, 60)).run();
    } catch {
      await db.prepare(`INSERT INTO courses (id,organisation_id,course_name,department_name,programme,year_of_study,semester,session_year) VALUES (?,?,?,?,?,?,?,?)`)
        .bind(courseId, org.id, courseName, ctx.departmentName ?? null, ctx.programme ?? null,
          ctx.level ?? null, ctx.semester ?? null, ctx.sessionYear ?? null).run();
    }
    course = { id: courseId, course_name: courseName, course_code: code, credit_units: cc.creditUnits ?? null };
  }
  return course;
}
/** Add org courses and/or curriculum courses to a member. Returns added course names. */
async function addCoursesToMember(db, org, member, input = {}) {
  const added = [];
  for (const courseId of (Array.isArray(input.courseIds) ? input.courseIds.slice(0, 60) : [])) {
    const course = await db.prepare('SELECT id,course_name FROM courses WHERE id=? AND organisation_id=?')
      .bind(courseId, org.id).first();
    if (!course) continue;
    await insertEnrollment(db, member.id, course.id, input);
    added.push(course.course_name);
  }
  // Institution-scoped uploads (e.g. Federal Polytechnic, Ukana courses)
  // are never assigned inside another institution, even if a client
  // submits them directly.
  const allowedCurriculum = filterScopedCurriculumCourses(
    org,
    input.programme ?? member.programme ?? null,
    input.level ?? member.year_of_study ?? null,
    input.semester ?? member.semester ?? null,
    Array.isArray(input.curriculumCourses) ? input.curriculumCourses.slice(0, 30) : [],
  );
  for (const cc of allowedCurriculum) {
    const course = await findOrCreateCurriculumCourse(db, org, cc, {
      programme: input.programme ?? member.programme ?? null,
      departmentName: input.departmentName ?? member.department_name ?? null,
      level: input.level ?? member.year_of_study ?? null,
      semester: input.semester ?? member.semester ?? null,
      sessionYear: input.sessionYear ?? member.session_year ?? null,
    });
    if (!course) continue;
    await insertEnrollment(db, member.id, course.id,
      { ...input, source: input.source ?? String(cc.source ?? 'NBTE curriculum') });
    added.push(course.course_name);
  }
  return added;
}
async function memberCoursePayload(db, member) {
  const enrollments = await enrollmentRows(db, member.id);
  return { enrollments, totalCreditUnits: creditTotal(enrollments),
    preRegisteredCount: enrollments.filter((e) => e.status === 'pre_registered').length,
    carryoverCount: enrollments.filter((e) => e.status === 'carryover' || e.status === 'borrowed').length };
}

// ---------- Super Admin (platform oversight, migration 0007) ----------
const SUPER_ADMIN_EMAIL = 'fidetvonline@gmail.com';
async function superAdminRow(db, email) {
  try {
    return await db.prepare('SELECT * FROM super_admins WHERE email=?')
      .bind(String(email).trim().toLowerCase()).first();
  } catch { return null; } // migration 0007 not applied yet
}
async function superAdminCount(db) {
  try {
    const row = await db.prepare('SELECT COUNT(*) AS n FROM super_admins').first();
    return row?.n ?? 0;
  } catch { return null; } // null = table absent (pre-migration)
}
async function tokenMatches(provided, expected) {
  if (!provided || !expected) return false;
  const [a, b] = await Promise.all([sha256Hex(String(provided)), sha256Hex(String(expected))]);
  return a === b;
}
function rpId(env, request) {
  return env.RP_ID || new URL(request.url).hostname;
}
async function memberInOrg(db, memberId, organisationId) {
  return db.prepare('SELECT * FROM members WHERE id=? AND organisation_id=?').bind(memberId, organisationId).first();
}
async function sessionInOrg(db, sessionId, organisationId) {
  return db.prepare('SELECT * FROM sessions WHERE id=? AND organisation_id=?').bind(sessionId, organisationId).first();
}
async function storeChallenge(db, memberId, challenge, purpose) {
  await db.prepare(`INSERT INTO webauthn_challenges (id,member_id,challenge,purpose,expires_at)
      VALUES (?,?,?,?,datetime('now','+5 minutes'))`)
    .bind(randomId(), memberId, challenge, purpose).run();
}
async function takeChallenge(db, memberId, purpose) {
  const row = await db.prepare(
    `SELECT * FROM webauthn_challenges WHERE member_id=? AND purpose=? AND expires_at>datetime('now')
     ORDER BY created_at DESC LIMIT 1`).bind(memberId, purpose).first();
  if (!row) return null;
  await db.prepare('DELETE FROM webauthn_challenges WHERE id=?').bind(row.id).run();
  return row.challenge;
}
async function verifyMemberAssertion(db, env, request, member, assertion) {
  const credential = await db.prepare('SELECT * FROM webauthn_credentials WHERE member_id=?')
    .bind(member.id).first();
  if (!credential) throw new Error('No passkey enrolled');
  const challenge = await takeChallenge(db, member.id, 'authenticate');
  if (!challenge) throw new Error('No pending authentication challenge');
  const result = await verifyAssertion({
    response: assertion,
    publicKeyJwk: JSON.parse(credential.public_key_jwk),
    expectedChallenge: challenge,
    expectedOrigin: new URL(request.url).origin,
    rpId: rpId(env, request),
    storedSignCount: credential.sign_count,
  });
  await db.prepare('UPDATE webauthn_credentials SET sign_count=? WHERE id=?')
    .bind(result.signCount, credential.id).run();
  return result;
}

/** Optional Gemini narrative wording over deterministic insights. */
async function geminiNarrative(apiKey, insights) {
  const prompt = `Rewrite each attendance-pattern insight summary in plain, careful language. ` +
    `Keep "possible/review" wording, never claim proof of cheating, keep every number unchanged. ` +
    `Return ONLY a JSON array of strings, one per insight, same order.\n` +
    JSON.stringify(insights.map((i) => i.summary));
  const res = await fetch(
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
    });
  if (!res.ok) return null;
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
  const summaries = JSON.parse(text.replace(/^```json\s*|\s*```$/g, ''));
  if (!Array.isArray(summaries) || summaries.length !== insights.length) return null;
  return insights.map((insight, i) => ({ ...insight, summary: String(summaries[i]) }));
}
