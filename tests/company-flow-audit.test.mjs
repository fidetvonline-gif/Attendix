import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { handleApi } from '../worker/api.js';
import { clockInStatus, lagosDateString } from '../worker/lib/core.js';

function makeDb() {
  const sqlite = new DatabaseSync(':memory:');
  const files = readdirSync(new URL('../migrations/', import.meta.url)).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) sqlite.exec(readFileSync(new URL(`../migrations/${f}`, import.meta.url), 'utf8'));
  const wrap = (sql, params = []) => ({
    bind: (...p) => wrap(sql, p),
    first: async () => sqlite.prepare(sql).get(...params) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...params) }),
    run: async () => { sqlite.prepare(sql).run(...params); return { success: true }; },
    _sql: sql, _params: params,
  });
  return { sqlite, prepare: (sql) => wrap(sql),
    batch: async (stmts) => { for (const s of stmts) sqlite.prepare(s._sql).run(...s._params); } };
}
const req = (path, method = 'GET', body, cookie) => new Request(`https://attendix.example.edu.ng${path}`, {
  method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
  body: body ? JSON.stringify(body) : undefined,
});
const cookieOf = (res) => res.headers.get('set-cookie')?.split(';')[0];

async function company() {
  const db = makeDb();
  const e = { DB: db, SESSION_SECRET: 'test-secret' };
  const res = await handleApi(req('/api/organisations', 'POST', {
    name: 'Example Ministry', type: 'company',
    admin: { name: 'Admin', email: 'admin@example.edu.ng', password: 'secret-pass' },
  }), e);
  assert.equal(res.status, 201);
  return { e, db, admin: cookieOf(res) };
}

test('late marking uses Nigeria time (WAT), incl. night shift after midnight', () => {
  // 07:30 UTC = 08:30 WAT: late for an 08:00 shift with 10 min grace.
  assert.equal(clockInStatus('08:00', 10, new Date(Date.UTC(2026, 0, 5, 7, 30))), 'late');
  // 07:05 UTC = 08:05 WAT: inside grace.
  assert.equal(clockInStatus('08:00', 10, new Date(Date.UTC(2026, 0, 5, 7, 5))), 'present');
  // Night shift 22:00, check-in 00:30 WAT next day (23:30 UTC): late.
  assert.equal(clockInStatus('22:00', 10, new Date(Date.UTC(2026, 0, 5, 23, 30))), 'late');
  assert.equal(lagosDateString(new Date(Date.UTC(2026, 0, 5, 23, 30))), '2026-01-06');
});

test('team create/edit with UI empty manager/unit fields; validation', async () => {
  const { e, admin } = await company();
  // Exact payload the Teams form sends when manager/unit are left unassigned.
  let res = await handleApi(req('/api/teams', 'POST', {
    name: 'Registry Unit', shiftStart: '08:00', shiftEnd: '16:00', graceMinutes: 10,
    managerId: '', departmentId: '', latitude: 5, longitude: 7, radiusM: 300,
  }, admin), e);
  assert.equal(res.status, 201);
  const teamId = (await res.json()).id;
  res = await handleApi(req(`/api/teams/${teamId}`, 'PATCH', {
    name: 'Registry Unit', shiftStart: '08:00', shiftEnd: '16:00', graceMinutes: 15,
    managerId: '', departmentId: '', radiusM: 300,
  }, admin), e);
  assert.equal(res.status, 200);
  // Invalid values are calm 400s, not stored.
  for (const bad of [
    { name: 'X', graceMinutes: -5 },
    { name: 'X', shiftStart: '25:99' },
    { name: 'X', latitude: 5 },
    { name: 'X', latitude: 95, longitude: 7 },
    { name: '  ' },
  ]) {
    res = await handleApi(req('/api/teams', 'POST', bad, admin), e);
    assert.equal(res.status, 400, JSON.stringify(bad));
  }
});

test('blocked attempt does not turn next check-in into check-out; payroll counts days', async () => {
  const { e, db, admin } = await company();
  let res = await handleApi(req('/api/teams', 'POST',
    { name: 'Registry', shiftStart: '00:00', graceMinutes: 240, latitude: 5, longitude: 7 }, admin), e);
  const teamId = (await res.json()).id;
  res = await handleApi(req('/api/members', 'POST', { name: 'Ada', externalId: 'STF1', teamId }, admin), e);
  const memberId = (await res.json()).id;
  // Outside geofence: blocked evidence row.
  res = await handleApi(req('/api/clock', 'POST',
    { memberId, teamId, latitude: 6, longitude: 7, gpsAccuracyM: 5 }, admin), e);
  assert.equal(res.status, 422);
  // Now inside: must be a check-IN, not a check-out.
  res = await handleApi(req('/api/clock', 'POST',
    { memberId, teamId, latitude: 5, longitude: 7, gpsAccuracyM: 5 }, admin), e);
  assert.equal(res.status, 201);
  assert.equal((await res.json()).kind, 'clock_in');
  // A second in/out pair the same day must not double-count present days.
  await handleApi(req('/api/clock', 'POST', { memberId, teamId, latitude: 5, longitude: 7, gpsAccuracyM: 5 }, admin), e);
  await handleApi(req('/api/clock', 'POST', { memberId, teamId, latitude: 5, longitude: 7, gpsAccuracyM: 5 }, admin), e);
  const month = lagosDateString(new Date()).slice(0, 7);
  res = await handleApi(req(`/api/reports/monthly?month=${month}`, 'GET', null, admin), e);
  const row = (await res.json()).summary.find((r) => r.external_id === 'STF1');
  assert.equal(row.present_days + row.late_days + row.flagged_days, 1);
  assert.ok(db.sqlite.prepare("SELECT COUNT(*) n FROM attendance WHERE status='blocked'").get().n >= 1);
});
