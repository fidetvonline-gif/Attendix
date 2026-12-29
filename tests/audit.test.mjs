import { test } from 'node:test';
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

test('audit log records organisation, login, course, registration, session lifecycle with actor names and filters', async () => {
  const e = { DB: makeDb(), SESSION_SECRET: 'test-secret' };
  let res = await handleApi(req('/api/organisations', 'POST', {
    name: 'Federal Polytechnic Ukana', type: 'institution',
    admin: { name: 'Admin Person', email: 'admin@example.edu.ng', password: 'secret-pass' },
  }), e);
  assert.equal(res.status, 201);
  const adminCookie = cookieOf(res);
  const invite = (await res.json()).organisation.invite_code;

  // Failed then successful login.
  res = await handleApi(req('/api/auth/login', 'POST', { email: 'admin@example.edu.ng', password: 'wrong-pass' }), e);
  assert.equal(res.status, 401);
  res = await handleApi(req('/api/auth/login', 'POST', { email: 'admin@example.edu.ng', password: 'secret-pass' }), e);
  assert.equal(res.status, 200);

  // Department + course create/update.
  res = await handleApi(req('/api/departments', 'POST', { name: 'Computer Science' }, adminCookie), e);
  assert.equal(res.status, 201);
  res = await handleApi(req('/api/courses', 'POST', { courseName: 'COM 321', departmentName: 'Computer Science' }, adminCookie), e);
  const courseId = (await res.json()).id;
  res = await handleApi(req(`/api/courses/${courseId}`, 'PATCH', { courseName: 'COM 321 Data Structures' }, adminCookie), e);
  assert.equal(res.status, 200);

  // Public self-registration (no staff actor).
  res = await handleApi(req(`/api/public/organisations/${invite}/register`, 'POST', {
    name: 'Ada Student', externalId: 'HND/CS/010', courseIds: [courseId],
  }), e);
  assert.equal(res.status, 201);
  const memberId = (await res.json()).member.id;

  // Session start, manual sign-in, session end, report export.
  res = await handleApi(req('/api/sessions', 'POST', { courseId, latitude: 5, longitude: 7 }, adminCookie), e);
  const sessionId = (await res.json()).id;
  res = await handleApi(req('/api/attendance/manual', 'POST',
    { sessionId, memberId, reason: 'Phone battery flat, verified in class' }, adminCookie), e);
  assert.equal(res.status, 201);
  res = await handleApi(req(`/api/sessions/${sessionId}/end`, 'POST', {}, adminCookie), e);
  assert.equal(res.status, 200);
  res = await handleApi(req('/api/reports/attendance?format=csv', 'GET', null, adminCookie), e);
  assert.equal(res.status, 200);
  await res.text();

  // Full audit list: actions present, actor names resolved, no secrets.
  res = await handleApi(req('/api/audit', 'GET', null, adminCookie), e);
  assert.equal(res.status, 200);
  const { audit } = await res.json();
  const actions = audit.map((a) => a.action);
  for (const expected of [
    'organisation.created', 'auth.login_failed', 'auth.login', 'department.created',
    'course.created', 'course.updated', 'member.created', 'session.started',
    'attendance.manual', 'session.ended', 'report.exported',
  ]) assert.ok(actions.includes(expected), `missing audit action ${expected}; got ${actions.join(', ')}`);

  const orgEntry = audit.find((a) => a.action === 'organisation.created');
  assert.equal(orgEntry.actor_name, 'Admin Person');
  assert.ok(JSON.parse(orgEntry.details).name.includes('Federal Polytechnic'));
  const memberEntry = audit.find((a) => a.action === 'member.created');
  assert.equal(memberEntry.actor_name, 'System / member');
  assert.equal(JSON.parse(memberEntry.details).source, 'public-self-registration');
  assert.ok(!JSON.stringify(audit).includes('secret-pass'), 'audit details must never contain passwords');

  // Newest first.
  const times = audit.map((a) => a.created_at);
  assert.deepEqual(times, [...times].sort().reverse());

  // Action-prefix filter and search.
  res = await handleApi(req('/api/audit?action=session.', 'GET', null, adminCookie), e);
  const sessionEntries = (await res.json()).audit;
  assert.ok(sessionEntries.length >= 2);
  assert.ok(sessionEntries.every((a) => a.action.startsWith('session.')));
  res = await handleApi(req('/api/audit?q=Ada%20Student', 'GET', null, adminCookie), e);
  assert.ok((await res.json()).audit.length >= 1);
  res = await handleApi(req('/api/audit?limit=2', 'GET', null, adminCookie), e);
  assert.equal((await res.json()).audit.length, 2);

  // Unauthenticated access denied.
  res = await handleApi(req('/api/audit'), e);
  assert.equal(res.status, 401);
});

test('audit log records staff/member/team changes and deletions', async () => {
  const e = { DB: makeDb(), SESSION_SECRET: 'test-secret' };
  let res = await handleApi(req('/api/organisations', 'POST', {
    name: 'Example Parastatal', type: 'company',
    admin: { name: 'HR Admin', email: 'hr@example.edu.ng', password: 'secret-pass' },
  }), e);
  const cookie = cookieOf(res); await res.json();

  res = await handleApi(req('/api/teams', 'POST', { name: 'Registry', shiftStart: '08:00' }, cookie), e);
  const teamId = (await res.json()).id;
  res = await handleApi(req(`/api/teams/${teamId}`, 'PATCH', { shiftStart: '08:30' }, cookie), e);
  assert.equal(res.status, 200);
  res = await handleApi(req('/api/users', 'POST',
    { name: 'Manager One', email: 'manager@example.edu.ng', password: 'secret-pass', role: 'manager' }, cookie), e);
  const userId = (await res.json()).id;
  res = await handleApi(req('/api/members', 'POST', { name: 'Staff One', externalId: 'STF-001', teamId }, cookie), e);
  const memberId = (await res.json()).id;
  res = await handleApi(req(`/api/members/${memberId}`, 'PATCH', { status: 'active' }, cookie), e);
  assert.equal(res.status, 200);
  res = await handleApi(req(`/api/members/${memberId}/team`, 'POST', { teamId }, cookie), e);
  assert.equal(res.status, 200);
  res = await handleApi(req(`/api/users/${userId}`, 'DELETE', null, cookie), e);
  assert.equal(res.status, 200);
  res = await handleApi(req(`/api/members/${memberId}`, 'DELETE', null, cookie), e);
  assert.equal(res.status, 200);
  res = await handleApi(req(`/api/teams/${teamId}`, 'DELETE', null, cookie), e);
  assert.equal(res.status, 200);

  res = await handleApi(req('/api/audit', 'GET', null, cookie), e);
  const actions = (await res.json()).audit.map((a) => a.action);
  for (const expected of [
    'team.created', 'team.updated', 'user.created', 'member.created',
    'member.updated', 'team_member.added', 'user.deleted', 'member.deleted', 'team.deleted',
  ]) assert.ok(actions.includes(expected), `missing audit action ${expected}; got ${actions.join(', ')}`);
});
