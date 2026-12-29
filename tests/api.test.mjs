import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { handleApi } from '../worker/api.js';

// Minimal D1-compatible adapter over node:sqlite so the real migration
// and real API SQL run in tests.
function makeDb() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(new URL('../migrations/0001_init.sql', import.meta.url), 'utf8'));
  sqlite.exec(readFileSync(new URL('../migrations/0002_invite_code.sql', import.meta.url), 'utf8'));
  const wrap = (sql, params = []) => ({
    bind: (...p) => wrap(sql, p),
    first: async () => sqlite.prepare(sql).get(...params) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...params) }),
    run: async () => { sqlite.prepare(sql).run(...params); return { success: true }; },
    _sql: sql, _params: params,
  });
  return {
    prepare: (sql) => wrap(sql),
    batch: async (stmts) => { for (const s of stmts) sqlite.prepare(s._sql).run(...s._params); },
  };
}

const env = () => ({ DB: makeDb(), SESSION_SECRET: 'test-secret' });
const req = (path, method = 'GET', body, cookie) => new Request(`https://attendix.example.edu.ng${path}`, {
  method,
  headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
  body: body ? JSON.stringify(body) : undefined,
});
const cookieOf = (res) => res.headers.get('set-cookie')?.split(';')[0];

let e, adminCookie, orgId, courseId, memberId, sessionId, sessionCode;

before(async () => {
  e = env();
  const res = await handleApi(req('/api/organisations', 'POST', {
    name: 'Federal Polytechnic Ukana', type: 'institution',
    admin: { name: 'Admin', email: 'admin@example.edu.ng', password: 'secret-pass' },
  }), e);
  assert.equal(res.status, 201);
  adminCookie = cookieOf(res);
  orgId = (await res.json()).organisation.id;
});

test('health + auth me + wrong login rejected', async () => {
  assert.equal((await handleApi(req('/api/health'), e)).status, 200);
  const me = await (await handleApi(req('/api/auth/me', 'GET', null, adminCookie), e)).json();
  assert.equal(me.organisation.type, 'institution');
  const bad = await handleApi(req('/api/auth/login', 'POST',
    { email: 'admin@example.edu.ng', password: 'wrong' }), e);
  assert.equal(bad.status, 401);
  const unauth = await handleApi(req('/api/members'), e);
  assert.equal(unauth.status, 401);
});

test('institution flow: course, member, enrollment, session, check-in', async () => {
  let res = await handleApi(req('/api/courses', 'POST',
    { courseName: 'COM 321 Web Development', departmentName: 'HND Software and Web Development' }, adminCookie), e);
  courseId = (await res.json()).id;

  res = await handleApi(req('/api/members', 'POST',
    { name: 'Test Student', externalId: 'HND/CS/001', courseIds: [courseId] }, adminCookie), e);
  assert.equal(res.status, 201);
  memberId = (await res.json()).id;

  res = await handleApi(req('/api/sessions', 'POST',
    { courseId, latitude: 5.0, longitude: 7.0, locationAccuracy: 10 }, adminCookie), e);
  const session = await res.json();
  sessionId = session.id;
  sessionCode = session.code;
  assert.equal(session.radiusM, 300);

  // Lecturer-recorded check-in inside geofence, no passkey -> flagged (R6)
  res = await handleApi(req('/api/check-in', 'POST', {
    sessionId, memberId, code: sessionCode, latitude: 5.0005, longitude: 7.0,
    gpsAccuracyM: 10, deviceSignal: 'phone-1',
  }, adminCookie), e);
  let data = await res.json();
  assert.equal(data.decision, 'flagged');
  assert.ok(data.reasons.join(' ').includes('Passkey'));

  // Duplicate -> blocked
  res = await handleApi(req('/api/check-in', 'POST', {
    sessionId, memberId, code: sessionCode, latitude: 5.0, longitude: 7.0, gpsAccuracyM: 10,
  }, adminCookie), e);
  assert.equal(res.status, 422);
  assert.equal((await res.json()).decision, 'blocked');

  // Outside geofence -> blocked with distance reason
  res = await handleApi(req('/api/members', 'POST',
    { name: 'Far Student', externalId: 'HND/CS/002', courseIds: [courseId] }, adminCookie), e);
  const farId = (await res.json()).id;
  res = await handleApi(req('/api/check-in', 'POST', {
    sessionId, memberId: farId, code: sessionCode, latitude: 5.01, longitude: 7.0, gpsAccuracyM: 10,
  }, adminCookie), e);
  data = await res.json();
  assert.equal(data.decision, 'blocked');
  assert.ok(data.reasons.join(' ').includes('Outside venue'));
});

test('company flow: team, shift assignment, clock in/out', async () => {
  const e2 = env();
  let res = await handleApi(req('/api/organisations', 'POST', {
    name: 'Example Parastatal', type: 'company',
    admin: { name: 'HR', email: 'hr@example.edu.ng', password: 'secret-pass' },
  }), e2);
  const cookie = cookieOf(res);
  res = await handleApi(req('/api/teams', 'POST',
    { name: 'Registry Unit', shiftStart: '00:00', graceMinutes: 100000, latitude: 5.0, longitude: 7.0 }, cookie), e2);
  const teamId = (await res.json()).id;
  res = await handleApi(req('/api/members', 'POST',
    { name: 'Staff One', externalId: 'STF-001', teamId }, cookie), e2);
  const staffId = (await res.json()).id;

  res = await handleApi(req('/api/clock', 'POST',
    { memberId: staffId, teamId, latitude: 5.0, longitude: 7.0, gpsAccuracyM: 5 }, cookie), e2);
  let data = await res.json();
  assert.equal(data.kind, 'clock_in');
  res = await handleApi(req('/api/clock', 'POST',
    { memberId: staffId, teamId, latitude: 5.0, longitude: 7.0, gpsAccuracyM: 5 }, cookie), e2);
  data = await res.json();
  assert.equal(data.kind, 'clock_out');

  // CSV report
  res = await handleApi(req('/api/reports/attendance?format=csv', 'GET', null, cookie), e2);
  assert.match(res.headers.get('content-type'), /text\/csv/);
  assert.ok((await res.text()).includes('Staff One'));
});

test('insights endpoint returns deterministic results without API key', async () => {
  const res = await handleApi(req('/api/insights', 'GET', null, adminCookie), e);
  const data = await res.json();
  assert.equal(data.modelGenerated, false);
  assert.ok(Array.isArray(data.insights));
  assert.ok(data.note.includes('human review'));
});
