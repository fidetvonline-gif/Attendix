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
  DEFAULT_RADIUS_M, haversineMeters, evaluateAttempt, clockInStatus,
  detectAnomalies, toCsv,
} from './lib/core.js';
import { verifyRegistration, verifyAssertion } from './lib/webauthn.js';

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
const fail = (status, error) => json({ error }, status);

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
  const requireRole = (...roles) => {
    if (!auth) return fail(401, 'Sign in required');
    if (roles.length && !roles.includes(auth.role)) return fail(403, 'Not allowed for your role');
    return null;
  };
  const audit = (action, entityType, entityId, details) =>
    db.prepare('INSERT INTO audit_log (id, organisation_id, actor_id, action, entity_type, entity_id, details) VALUES (?,?,?,?,?,?,?)')
      .bind(randomId(), auth?.organisationId ?? body.organisationId ?? null, auth?.sub ?? null,
        action, entityType, entityId, JSON.stringify(details ?? {})).run().catch(() => {});

  try {
    // ---------- health ----------
    if (path === 'health' && method === 'GET') return json({ ok: true, service: 'attendix-api' });

    // ---------- organisation setup (chooses the interface) ----------
    if (path === 'organisations' && method === 'POST') {
      const { name, type, admin, latitude, longitude, radiusM } = body;
      if (!name || !['institution', 'company'].includes(type)) return fail(400, 'name and type (institution|company) required');
      if (!admin?.name || !admin?.email || !admin?.password) return fail(400, 'admin name, email and password required');
      const orgId = randomId();
      const adminId = randomId();
      await db.batch([
        db.prepare('INSERT INTO organisations (id,name,type,latitude,longitude,radius_m) VALUES (?,?,?,?,?,?)')
          .bind(orgId, name, type, latitude ?? null, longitude ?? null, radiusM ?? DEFAULT_RADIUS_M),
        db.prepare('INSERT INTO users (id,organisation_id,name,email,password_hash,role) VALUES (?,?,?,?,?,?)')
          .bind(adminId, orgId, admin.name, admin.email.toLowerCase(), await hashPassword(admin.password), 'admin'),
      ]);
      const token = await signSession({ sub: adminId, organisationId: orgId, role: 'admin', name: admin.name }, env.SESSION_SECRET);
      return json({ organisation: { id: orgId, name, type }, user: { id: adminId, role: 'admin' } },
        201, { 'set-cookie': sessionCookie(token) });
    }

    // ---------- auth ----------
    if (path === 'auth/login' && method === 'POST') {
      const { email, password, organisationId } = body;
      if (!email || !password) return fail(400, 'email and password required');
      const user = organisationId
        ? await db.prepare('SELECT * FROM users WHERE organisation_id=? AND email=?').bind(organisationId, email.toLowerCase()).first()
        : await db.prepare('SELECT * FROM users WHERE email=?').bind(email.toLowerCase()).first();
      if (!user || !(await verifyPassword(password, user.password_hash))) return fail(401, 'Invalid email or password');
      const org = await db.prepare('SELECT id,name,type FROM organisations WHERE id=?').bind(user.organisation_id).first();
      const token = await signSession(
        { sub: user.id, organisationId: user.organisation_id, role: user.role, name: user.name }, env.SESSION_SECRET);
      return json({ user: { id: user.id, name: user.name, role: user.role }, organisation: org },
        200, { 'set-cookie': sessionCookie(token) });
    }
    if (path === 'auth/logout' && method === 'POST') {
      return json({ ok: true }, 200, { 'set-cookie': clearSessionCookie() });
    }
    if (path === 'auth/me' && method === 'GET') {
      const denied = requireRole(); if (denied) return denied;
      const org = await db.prepare('SELECT id,name,type,radius_m FROM organisations WHERE id=?').bind(auth.organisationId).first();
      return json({ user: { id: auth.sub, name: auth.name, role: auth.role }, organisation: org });
    }

    // ---------- structure: departments / courses / teams ----------
    if (path === 'departments' && method === 'POST') {
      const denied = requireRole('admin'); if (denied) return denied;
      const id = randomId();
      await db.prepare('INSERT INTO departments (id,organisation_id,name,kind) VALUES (?,?,?,?)')
        .bind(id, auth.organisationId, body.name, body.kind ?? 'department').run();
      return json({ id }, 201);
    }
    if (path === 'departments' && method === 'GET') {
      const denied = requireRole(); if (denied) return denied;
      const { results } = await db.prepare('SELECT * FROM departments WHERE organisation_id=? ORDER BY name')
        .bind(auth.organisationId).all();
      return json({ departments: results });
    }
    if (path === 'courses' && method === 'POST') {
      const denied = requireRole('admin', 'lecturer'); if (denied) return denied;
      if (!body.courseName) return fail(400, 'courseName required');
      const id = randomId();
      await db.prepare(`INSERT INTO courses (id,organisation_id,department_id,lecturer_id,course_name,
          department_name,session_year,semester,programme,year_of_study,session_year_start,session_year_end)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(id, auth.organisationId, body.departmentId ?? null,
          body.lecturerId ?? (auth.role === 'lecturer' ? auth.sub : null),
          body.courseName, body.departmentName ?? null, body.sessionYear ?? null,
          body.semester ?? null, body.programme ?? null, body.yearOfStudy ?? null,
          body.sessionYearStart ?? null, body.sessionYearEnd ?? null).run();
      return json({ id }, 201);
    }
    if (path === 'courses' && method === 'GET') {
      const denied = requireRole(); if (denied) return denied;
      const { results } = await db.prepare('SELECT * FROM courses WHERE organisation_id=? ORDER BY course_name')
        .bind(auth.organisationId).all();
      return json({ courses: results });
    }
    if (path === 'teams' && method === 'POST') {
      const denied = requireRole('admin', 'manager'); if (denied) return denied;
      if (!body.name) return fail(400, 'name required');
      const id = randomId();
      await db.prepare(`INSERT INTO teams (id,organisation_id,department_id,manager_id,name,shift_start,
          shift_end,grace_minutes,latitude,longitude,radius_m) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(id, auth.organisationId, body.departmentId ?? null,
          body.managerId ?? (auth.role === 'manager' ? auth.sub : null), body.name,
          body.shiftStart ?? null, body.shiftEnd ?? null, body.graceMinutes ?? 10,
          body.latitude ?? null, body.longitude ?? null, body.radiusM ?? DEFAULT_RADIUS_M).run();
      return json({ id }, 201);
    }
    if (path === 'teams' && method === 'GET') {
      const denied = requireRole(); if (denied) return denied;
      const { results } = await db.prepare('SELECT * FROM teams WHERE organisation_id=? ORDER BY name')
        .bind(auth.organisationId).all();
      return json({ teams: results });
    }

    // ---------- members ----------
    if (path === 'members' && method === 'POST') {
      const denied = requireRole('admin', 'lecturer', 'manager'); if (denied) return denied;
      const { name, externalId, courseIds = [], teamId } = body;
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
      if (teamId) statements.push(
        db.prepare('INSERT OR IGNORE INTO team_members (id,member_id,team_id) VALUES (?,?,?)')
          .bind(randomId(), id, teamId));
      await db.batch(statements);
      await audit('member.created', 'member', id, { externalId });
      return json({ id }, 201);
    }
    if (path === 'members' && method === 'GET') {
      const denied = requireRole('admin', 'lecturer', 'manager'); if (denied) return denied;
      const { results } = await db.prepare(
        'SELECT id,name,external_id,department_name,programme,year_of_study,status,credential_id IS NOT NULL AS passkey_enrolled FROM members WHERE organisation_id=? ORDER BY name')
        .bind(auth.organisationId).all();
      return json({ members: results });
    }
    if (segments[0] === 'members' && segments[2] === 'enrollments' && method === 'POST') {
      const denied = requireRole('admin', 'lecturer'); if (denied) return denied;
      const member = await memberInOrg(db, segments[1], auth.organisationId);
      if (!member) return fail(404, 'Member not found');
      await db.batch((body.courseIds ?? []).map((courseId) =>
        db.prepare('INSERT OR IGNORE INTO enrollments (id,member_id,course_id) VALUES (?,?,?)')
          .bind(randomId(), member.id, courseId)));
      return json({ ok: true });
    }
    if (segments[0] === 'members' && segments[2] === 'team' && method === 'POST') {
      const denied = requireRole('admin', 'manager'); if (denied) return denied;
      const member = await memberInOrg(db, segments[1], auth.organisationId);
      if (!member) return fail(404, 'Member not found');
      await db.prepare('INSERT OR IGNORE INTO team_members (id,member_id,team_id) VALUES (?,?,?)')
        .bind(randomId(), member.id, body.teamId).run();
      return json({ ok: true });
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
        .bind(id, auth.organisationId, body.courseId, auth.sub, body.title ?? course.course_name,
          body.latitude ?? null, body.longitude ?? null, body.locationAccuracy ?? null,
          body.radiusM ?? DEFAULT_RADIUS_M, secret).run();
      await audit('session.started', 'session', id, { courseId: body.courseId });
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
      await db.prepare("UPDATE sessions SET is_active=0, end_time=datetime('now') WHERE id=? AND organisation_id=?")
        .bind(segments[1], auth.organisationId).run();
      await audit('session.ended', 'session', segments[1], {});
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
      if (!passkeyVerified && !signedInAsMember && !['admin', 'lecturer'].includes(auth?.role ?? '')) {
        return fail(401, 'Passkey verification or member sign-in required');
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
      await audit('attendance.checkin', 'attendance', id, { decision: result.decision, reasons: result.reasons });
      return json({ id, ...result, distanceM: distanceM === null ? null : Math.round(distanceM) },
        result.decision === 'blocked' ? 422 : 201);
    }

    // ---------- manual override / personal-QR path ----------
    if (path === 'attendance/manual' && method === 'POST') {
      const denied = requireRole('admin', 'lecturer', 'manager'); if (denied) return denied;
      if (!body.sessionId || !body.memberId || !body.reason) return fail(400, 'sessionId, memberId and reason required');
      const session = await sessionInOrg(db, body.sessionId, auth.organisationId);
      if (!session) return fail(404, 'Session not found');
      const id = randomId();
      await db.prepare(`INSERT INTO attendance (id,organisation_id,session_id,member_id,kind,status,risk_score,
          reasons,is_manual_override,override_reason) VALUES (?,?,?,?,?,'manual',40,?,1,?)`)
        .bind(id, auth.organisationId, body.sessionId, body.memberId, 'session',
          JSON.stringify(['Manual sign-in confirmed by lecturer/manager — review']), body.reason).run();
      await audit('attendance.manual', 'attendance', id, { reason: body.reason });
      return json({ id, status: 'manual' }, 201);
    }
    if (segments[0] === 'attendance' && segments[2] === 'review' && method === 'POST') {
      const denied = requireRole('admin', 'lecturer', 'manager'); if (denied) return denied;
      const decision = body.decision === 'accept' ? 'verified' : 'blocked';
      await db.prepare('UPDATE attendance SET status=?, reviewed_by=?, review_decision=?, review_note=? WHERE id=? AND organisation_id=?')
        .bind(decision, auth.sub, body.decision, body.note ?? null, segments[1], auth.organisationId).run();
      await audit('attendance.review', 'attendance', segments[1], { decision: body.decision });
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
      if (!passkeyVerified && !signedInAsMember && !['admin', 'manager'].includes(auth?.role ?? '')) {
        return fail(401, 'Passkey verification or member sign-in required');
      }

      const distanceM = (latitude != null && team.latitude != null)
        ? haversineMeters(team.latitude, team.longitude, latitude, longitude) : null;
      const radius = team.radius_m ?? DEFAULT_RADIUS_M;
      if (distanceM !== null && distanceM > radius + (gpsAccuracyM ?? 0)) {
        return json({ decision: 'blocked', reasons: [`Outside workplace area (${Math.round(distanceM)} m away, allowed ${radius} m plus GPS accuracy)`] }, 422);
      }
      const last = await db.prepare(
        `SELECT kind FROM attendance WHERE member_id=? AND team_id=? AND kind IN ('clock_in','clock_out')
         AND date(timestamp)=date('now') ORDER BY timestamp DESC LIMIT 1`)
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
      await audit('attendance.clock', 'attendance', id, { kind, status });
      return json({ id, kind, status: flagged ? 'flagged' : status }, 201);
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
      if (url.searchParams.get('format') === 'csv') {
        return new Response(toCsv(
          ['timestamp', 'member_name', 'external_id', 'kind', 'status', 'risk_score', 'distance_m', 'reasons'], results),
          { headers: { 'content-type': 'text/csv', 'content-disposition': 'attachment; filename="attendix-attendance.csv"' } });
      }
      return json({ attendance: results });
    }

    // ---------- Artificial Intelligence insights ----------
    if (path === 'insights' && method === 'GET') {
      const denied = requireRole('admin', 'lecturer', 'manager'); if (denied) return denied;
      const { results: records } = await db.prepare(
        `SELECT a.id, a.member_id, a.session_id, a.timestamp, a.status, a.device_signal_hash,
                a.distance_m, s.radius_m
         FROM attendance a LEFT JOIN sessions s ON s.id=a.session_id
         WHERE a.organisation_id=? ORDER BY a.timestamp`)
        .bind(auth.organisationId).all();
      let insights = detectAnomalies(records);
      let modelGenerated = false;
      if (env.GEMINI_API_KEY && insights.length) {
        const narrative = await geminiNarrative(env.GEMINI_API_KEY, insights).catch(() => null);
        if (narrative) { insights = narrative; modelGenerated = true; }
      }
      for (const insight of insights) {
        await db.prepare(`INSERT INTO ai_insights (id,organisation_id,kind,severity,title,summary,evidence,model_generated)
            VALUES (?,?,?,?,?,?,?,?)`)
          .bind(randomId(), auth.organisationId, insight.kind, insight.severity, insight.title,
            insight.summary, JSON.stringify(insight.evidence), modelGenerated ? 1 : 0).run();
      }
      return json({ insights, modelGenerated, note: 'Insights flag patterns for human review; they do not prove proxy sign-in.' });
    }
    if (segments[0] === 'insights' && segments[2] === 'dismiss' && method === 'POST') {
      const denied = requireRole('admin', 'lecturer', 'manager'); if (denied) return denied;
      await db.prepare('UPDATE ai_insights SET dismissed_by=?, dismiss_note=? WHERE id=? AND organisation_id=?')
        .bind(auth.sub, body.note ?? null, segments[1], auth.organisationId).run();
      await audit('insight.dismissed', 'ai_insight', segments[1], { note: body.note ?? null });
      return json({ ok: true });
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
    return fail(400, err.message || 'Request failed');
  }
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
