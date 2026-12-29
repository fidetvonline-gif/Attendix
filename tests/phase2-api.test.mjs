import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { handleApi } from '../worker/api.js';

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
  return { prepare: (sql) => wrap(sql), batch: async (stmts) => { for (const s of stmts) sqlite.prepare(s._sql).run(...s._params); } };
}
const req = (path, method = 'GET', body, cookie) => new Request(`https://attendix.example.edu.ng${path}`, {
  method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
  body: body ? JSON.stringify(body) : undefined,
});
const cookieOf = (res) => res.headers.get('set-cookie')?.split(';')[0];

let e, adminCookie, invite, courseId, sessionId, code, memberId;
before(async () => {
  e = { DB: makeDb(), SESSION_SECRET: 'test-secret' };
  const res = await handleApi(req('/api/organisations', 'POST', {
    name: 'Federal Polytechnic Ukana', type: 'institution',
    admin: { name: 'Admin', email: 'admin@example.edu.ng', password: 'secret-pass' },
  }), e);
  assert.equal(res.status, 201);
  adminCookie = cookieOf(res);
  const data = await res.json();
  invite = data.organisation.invite_code;
  assert.ok(invite.includes('-'));
});

test('public invite lookup, course list and student self-registration', async () => {
  let res = await handleApi(req(`/api/public/organisations/${invite}`), e);
  assert.equal((await res.json()).organisation.type, 'institution');
  res = await handleApi(req('/api/courses', 'POST', { courseName: 'COM 321', departmentName: 'Computer Science' }, adminCookie), e);
  courseId = (await res.json()).id;
  res = await handleApi(req(`/api/public/organisations/${invite}/courses`), e);
  assert.equal((await res.json()).courses.length, 1);
  res = await handleApi(req(`/api/public/organisations/${invite}/register`, 'POST', {
    name: 'Ada Student', externalId: 'HND/CS/010', departmentName: 'Computer Science', courseIds: [courseId],
  }), e);
  assert.equal(res.status, 201);
  memberId = (await res.json()).member.id;
  // Duplicate registration returns existing profile, no second row.
  res = await handleApi(req(`/api/public/organisations/${invite}/register`, 'POST', {
    name: 'Ada Student', externalId: 'HND/CS/010', courseIds: [courseId],
  }), e);
  assert.equal((await res.json()).alreadyRegistered, true);
  res = await handleApi(req(`/api/public/organisations/${invite}/member?externalId=HND%2FCS%2F010`), e);
  const profile = await res.json();
  assert.equal(profile.enrollments.length, 1);
});

test('staff accounts, dashboard, sessions list/board, history filters, reports', async () => {
  let res = await handleApi(req('/api/users', 'POST',
    { name: 'Lecturer One', email: 'lecturer@example.edu.ng', password: 'secret-pass', role: 'lecturer' }, adminCookie), e);
  assert.equal(res.status, 201);
  res = await handleApi(req('/api/auth/login', 'POST', { email: 'lecturer@example.edu.ng', password: 'secret-pass' }), e);
  assert.equal(res.status, 200);
  const lecturerCookie = cookieOf(res);

  res = await handleApi(req('/api/sessions', 'POST', { courseId, latitude: 5, longitude: 7, locationAccuracy: 10 }, lecturerCookie), e);
  const session = await res.json(); sessionId = session.id; code = session.code;
  res = await handleApi(req('/api/check-in', 'POST', {
    sessionId, memberId, code, latitude: 5.0005, longitude: 7, gpsAccuracyM: 10, deviceSignal: 'phone-a',
  }, lecturerCookie), e);
  assert.equal((await res.json()).decision, 'flagged'); // no passkey yet

  res = await handleApi(req('/api/dashboard', 'GET', null, adminCookie), e);
  const dash = await res.json();
  assert.equal(dash.stats.members, 1); assert.equal(dash.stats.activeSessions, 1); assert.equal(dash.stats.flagged, 1);

  res = await handleApi(req('/api/sessions', 'GET', null, adminCookie), e);
  assert.equal((await res.json()).sessions[0].enrolled_count, 1);
  res = await handleApi(req(`/api/sessions/${sessionId}`, 'GET', null, adminCookie), e);
  const board = await res.json();
  assert.equal(board.enrolled.length, 1); assert.equal(board.attendance.length, 1);

  res = await handleApi(req('/api/attendance?status=flagged', 'GET', null, adminCookie), e);
  assert.equal((await res.json()).attendance.length, 1);
  res = await handleApi(req('/api/reports/course-attendance', 'GET', null, adminCookie), e);
  const report = await res.json();
  assert.equal(report.courseAttendance[0].attended_sessions, 1);
  assert.equal(report.courseAttendance[0].total_sessions, 1);
});

test('company public registration, monthly payroll summary and member maintenance', async () => {
  const e2 = { DB: makeDb(), SESSION_SECRET: 'test-secret' };
  let res = await handleApi(req('/api/organisations', 'POST', {
    name: 'Example Parastatal', type: 'company',
    admin: { name: 'HR', email: 'hr@example.edu.ng', password: 'secret-pass' },
  }), e2);
  const cookie = cookieOf(res); const orgInvite = (await res.json()).organisation.invite_code;
  res = await handleApi(req('/api/teams', 'POST', { name: 'Registry', shiftStart: '00:00', graceMinutes: 100000, latitude: 5, longitude: 7 }, cookie), e2);
  const teamId = (await res.json()).id;
  res = await handleApi(req(`/api/public/organisations/${orgInvite}/register`, 'POST', {
    name: 'Staff One', externalId: 'STF-010', departmentName: 'Registry', teamId,
  }), e2);
  const staffId = (await res.json()).member.id;
  res = await handleApi(req('/api/clock', 'POST', { memberId: staffId, teamId, latitude: 5, longitude: 7, gpsAccuracyM: 5 }, cookie), e2);
  assert.equal((await res.json()).kind, 'clock_in');
  const month = new Date().toISOString().slice(0, 7);
  res = await handleApi(req(`/api/reports/monthly?month=${month}`, 'GET', null, cookie), e2);
  const summary = await res.json();
  assert.equal(summary.summary.length, 1);
  assert.equal(summary.summary[0].flagged_days, 1); // no passkey -> flagged, honestly counted
  res = await handleApi(req(`/api/reports/monthly?month=${month}&format=csv`, 'GET', null, cookie), e2);
  assert.ok((await res.text()).includes('Staff One'));
  // Member maintenance: clear team assignment via PATCH.
  res = await handleApi(req(`/api/members/${staffId}`, 'PATCH', { teamIds: [] }, cookie), e2);
  assert.equal(res.status, 200);
  res = await handleApi(req('/api/team-members', 'GET', null, cookie), e2);
  assert.equal((await res.json()).teamMembers.length, 0);
});
