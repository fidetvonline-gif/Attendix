import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { handleApi } from '../worker/api.js';

const MIGRATIONS = ['0001_init.sql', '0002_invite_code.sql', '0003_nbte_registration.sql',
  '0004_institution_profile.sql', '0005_course_registration.sql'];
function makeDb() {
  const sqlite = new DatabaseSync(':memory:');
  for (const f of MIGRATIONS) sqlite.exec(readFileSync(new URL(`../migrations/${f}`, import.meta.url), 'utf8'));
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

async function company() {
  const e = { DB: makeDb(), SESSION_SECRET: 'test-secret' };
  let res = await handleApi(req('/api/organisations', 'POST', {
    name: 'Example Ministry', type: 'company',
    admin: { name: 'Admin', email: 'admin@example.edu.ng', password: 'secret-pass' },
  }), e);
  assert.equal(res.status, 201);
  const admin = cookieOf(res);
  const invite = (await res.clone().json()).organisation.invite_code;
  res = await handleApi(req('/api/teams', 'POST',
    { name: 'Registry Unit', shiftStart: '08:00', shiftEnd: '16:00', graceMinutes: 10, latitude: 5, longitude: 7 }, admin), e);
  const teamId = (await res.json()).id;
  return { e, admin, invite, teamId };
}

test('menu structure: important items per interface, mobile menu, settings route', () => {
  const staff = readFileSync(new URL('../src/pages/Staff.tsx', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  for (const label of ['Dashboard', 'Student Register', 'Employees', 'Courses', 'Teams & shifts',
    'Sessions', 'Live board', 'Flag review', 'History', 'Course reports', 'Payroll summary',
    'Insights', 'Departments & staff', 'Units & staff', 'Audit log', 'Settings']) {
    assert.ok(staff.includes(`label: '${label}'`) || staff.includes(`'${label}'`), `menu missing ${label}`);
  }
  assert.ok(app.includes('PUBLIC_NAV') && app.includes('Mobile menu'), 'public + mobile menu present');
  assert.ok(app.includes('path="/app/settings"'), 'settings route present');
  assert.ok(!staff.includes('ShieldIcon'), 'fake duplicate audit icon removed');
});

test('company parity: bulk employees, manage teams, manual clock, flagged review', async () => {
  const { e, admin, invite, teamId } = await company();
  // Bulk upload with dedupe + team auto-assign + invalid row.
  let res = await handleApi(req('/api/members/bulk', 'POST', { rows: [
    { name: 'Adaeze Okafor', staff_id: 'STF001', unit: 'Registry', team: 'Registry Unit' },
    { name: 'Ibrahim Musa', staff_id: 'STF002', unit: 'Accounts', team: 'No Such Team' },
    { name: 'Duplicate', staff_id: 'STF001', unit: 'Registry' },
    { name: '', staff_id: '' },
  ] }, admin), e);
  assert.equal(res.status, 200);
  const bulk = await res.json();
  assert.deepEqual([bulk.created, bulk.skipped, bulk.failed], [2, 1, 1]);
  res = await handleApi(req('/api/team-members', 'GET', null, admin), e);
  assert.equal((await res.json()).teamMembers.length, 1);

  // Public clock without passkey: recorded flagged (UI promise), not 401.
  res = await handleApi(req(`/api/public/organisations/${invite}/member?externalId=STF001`), e);
  const member = (await res.json()).member;
  res = await handleApi(req('/api/clock', 'POST',
    { memberId: member.id, teamId, latitude: 5, longitude: 7, gpsAccuracyM: 5, deviceSignal: 'phone-1' }), e);
  assert.equal(res.status, 201);
  const clock = await res.json();
  assert.equal(clock.status, 'flagged');
  // Manager accepts flagged clock -> present (not verified).
  res = await handleApi(req(`/api/attendance/${clock.id}/review`, 'POST', { decision: 'accept', note: 'Seen at desk' }, admin), e);
  assert.equal((await res.json()).status, 'present');

  // Outside geofence: blocked AND recorded as evidence.
  res = await handleApi(req('/api/clock', 'POST',
    { memberId: member.id, teamId, latitude: 6, longitude: 7, gpsAccuracyM: 5 }, admin), e);
  assert.equal(res.status, 422);
  res = await handleApi(req('/api/attendance?status=blocked', 'GET', null, admin), e);
  assert.equal((await res.json()).attendance.length, 1);

  // Manual clock by manager with reason; reason required.
  res = await handleApi(req('/api/attendance/manual-clock', 'POST',
    { memberId: member.id, teamId, kind: 'clock_out', reason: 'No phone; ID checked' }, admin), e);
  assert.equal(res.status, 201);
  assert.equal((await res.json()).status, 'manual');
  res = await handleApi(req('/api/attendance/manual-clock', 'POST',
    { memberId: member.id, teamId, kind: 'clock_in' }, admin), e);
  assert.equal(res.status, 400);

  // Manage teams: reassign then drop all.
  res = await handleApi(req('/api/teams', 'POST', { name: 'Accounts', shiftStart: '09:00' }, admin), e);
  const team2 = (await res.json()).id;
  res = await handleApi(req(`/api/members/${member.id}/teams`, 'POST', { teamIds: [team2] }, admin), e);
  assert.equal((await res.json()).teams[0].name, 'Accounts');
  res = await handleApi(req(`/api/members/${member.id}/teams`, 'POST', { teamIds: [] }, admin), e);
  assert.equal((await res.json()).teams.length, 0);

  // Monthly payroll summary sees the employee.
  const month = new Date().toISOString().slice(0, 7);
  res = await handleApi(req(`/api/reports/monthly?month=${month}`, 'GET', null, admin), e);
  assert.ok((await res.json()).summary.some((r) => r.external_id === 'STF001'));
});

test('settings: change password, organisation update, department edit', async () => {
  const { e, admin } = await company();
  let res = await handleApi(req('/api/auth/change-password', 'POST',
    { currentPassword: 'wrong', newPassword: 'new-secret-1' }, admin), e);
  assert.equal(res.status, 401);
  res = await handleApi(req('/api/auth/change-password', 'POST',
    { currentPassword: 'secret-pass', newPassword: 'short' }, admin), e);
  assert.equal(res.status, 400);
  res = await handleApi(req('/api/auth/change-password', 'POST',
    { currentPassword: 'secret-pass', newPassword: 'new-secret-1' }, admin), e);
  assert.equal(res.status, 200);
  res = await handleApi(req('/api/auth/login', 'POST', { email: 'admin@example.edu.ng', password: 'secret-pass' }), e);
  assert.equal(res.status, 401);
  res = await handleApi(req('/api/auth/login', 'POST', { email: 'admin@example.edu.ng', password: 'new-secret-1' }), e);
  assert.equal(res.status, 200);

  res = await handleApi(req('/api/organisation', 'PATCH', { name: 'Renamed Ministry', radiusM: 250 }, admin), e);
  const org = (await res.json()).organisation;
  assert.equal(org.name, 'Renamed Ministry'); assert.equal(org.radius_m, 250);
  res = await handleApi(req('/api/organisation', 'PATCH', { radiusM: 10 }, admin), e);
  assert.equal(res.status, 400);

  res = await handleApi(req('/api/departments', 'POST', { name: 'Registry', kind: 'unit' }, admin), e);
  const deptId = (await res.json()).id;
  res = await handleApi(req(`/api/departments/${deptId}`, 'PATCH', { name: 'Registry & Records', kind: 'unit' }, admin), e);
  assert.equal(res.status, 200);
  res = await handleApi(req('/api/departments', 'GET', null, admin), e);
  assert.equal((await res.json()).departments[0].name, 'Registry & Records');
});

test('tester bugs: calm duplicate errors, manual sign-in guards', async () => {
  const { e, admin, teamId } = await company();
  let res = await handleApi(req('/api/members', 'POST', { name: 'One', externalId: 'STF1', teamId }, admin), e);
  assert.equal(res.status, 201);
  res = await handleApi(req('/api/members', 'POST', { name: 'Two', externalId: 'STF1' }, admin), e);
  assert.equal(res.status, 409);
  const dup = await res.json();
  assert.ok(!/UNIQUE|constraint/i.test(dup.error), `technical error leaked: ${dup.error}`);
  res = await handleApi(req('/api/departments', 'POST', { name: 'Registry', kind: 'unit' }, admin), e);
  res = await handleApi(req('/api/departments', 'POST', { name: 'Registry', kind: 'unit' }, admin), e);
  assert.equal(res.status, 409);
  assert.ok(!/UNIQUE|constraint/i.test((await res.json()).error));
});
