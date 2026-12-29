import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { handleApi } from '../worker/api.js';
import { BYPASS_REASONS, resolveBypassReason, parseMemberQr, buildAnalysis } from '../worker/lib/core.js';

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

async function institution() {
  const e = { DB: makeDb(), SESSION_SECRET: 'test-secret' };
  let res = await handleApi(req('/api/organisations', 'POST', {
    name: 'Federal Polytechnic, Ukana', type: 'institution',
    admin: { name: 'Admin', email: 'admin@example.edu.ng', password: 'secret-pass' },
  }), e);
  assert.equal(res.status, 201);
  const admin = cookieOf(res);
  const org = (await res.clone().json()).organisation;
  res = await handleApi(req('/api/departments', 'POST', { name: 'Computer Science', kind: 'department' }, admin), e);
  const deptId = (await res.json()).id;
  res = await handleApi(req('/api/courses', 'POST',
    { courseName: 'COM 321 Web Development', departmentName: 'Computer Science' }, admin), e);
  const courseId = (await res.json()).id;
  const memberIds = [];
  for (const [name, externalId] of [['Adaeze Okafor', 'FPU/CS/001'], ['Ibrahim Musa', 'FPU/CS/002'], ['Chiamaka Eze', 'FPU/CS/003']]) {
    res = await handleApi(req('/api/members', 'POST',
      { name, externalId, departmentId: deptId, departmentName: 'Computer Science', courseIds: [courseId] }, admin), e);
    assert.equal(res.status, 201, await res.clone().text());
    memberIds.push((await res.json()).id);
  }
  return { e, admin, org, deptId, courseId, memberIds };
}
async function startSession(e, admin, courseId) {
  const res = await handleApi(req('/api/sessions', 'POST', { courseId, title: 'COM 321 Lecture' }, admin), e);
  assert.equal(res.status, 201, await res.clone().text());
  return (await res.json()).id;
}

test('bypass reason presets: required, Other needs detail, legacy accepted', () => {
  assert.ok(BYPASS_REASONS.includes('No device / phone'));
  assert.ok(BYPASS_REASONS.includes('Injury / medical'));
  assert.ok(BYPASS_REASONS.includes('Application or device failure'));
  assert.equal(resolveBypassReason({}).ok, false);
  assert.equal(resolveBypassReason({ reasonPreset: 'Other' }).ok, false);
  assert.equal(resolveBypassReason({ reasonPreset: 'Made up' }).ok, false);
  assert.equal(resolveBypassReason({ reasonPreset: 'Injury / medical', reasonDetail: 'bandaged hand' }).stored,
    'Injury / medical — bandaged hand');
  assert.equal(resolveBypassReason({ reason: 'legacy free text' }).stored, 'legacy free text');
  assert.equal(parseMemberQr('not json'), null);
  assert.equal(parseMemberQr('{"attendix":"session","memberId":"x"}'), null);
});

test('three ways: card scan + manual bypass with preset reasons, duplicate guard, audit', async () => {
  const { e, admin, org, courseId, memberIds } = await institution();
  const sessionId = await startSession(e, admin, courseId);
  const [ada, ibrahim] = memberIds;

  // No reason -> refused.
  let res = await handleApi(req('/api/attendance/manual', 'POST', { sessionId, memberId: ada }, admin), e);
  assert.equal(res.status, 400);
  // Bad preset -> refused.
  res = await handleApi(req('/api/attendance/manual', 'POST',
    { sessionId, memberId: ada, reasonPreset: 'Whatever' }, admin), e);
  assert.equal(res.status, 400);

  // Way 2: lecturer scans student ID card QR.
  const card = JSON.stringify({ attendix: 'member', organisationId: org.id, inviteCode: org.invite_code, memberId: ada, externalId: 'FPU/CS/001' });
  res = await handleApi(req('/api/attendance/manual-scan', 'POST',
    { sessionId, qrPayload: card, reasonPreset: 'No device / phone', reasonDetail: 'phone at home' }, admin), e);
  assert.equal(res.status, 201, await res.clone().text());
  const scanned = await res.json();
  assert.equal(scanned.status, 'manual');
  assert.equal(scanned.via, 'card_scan');
  assert.equal(scanned.member.name, 'Adaeze Okafor');

  // Duplicate scan -> 409, never double-marked.
  res = await handleApi(req('/api/attendance/manual-scan', 'POST',
    { sessionId, qrPayload: card, reasonPreset: 'No device / phone' }, admin), e);
  assert.equal(res.status, 409);
  // Foreign organisation card -> 403; non-card QR -> 400.
  res = await handleApi(req('/api/attendance/manual-scan', 'POST',
    { sessionId, qrPayload: JSON.stringify({ attendix: 'member', organisationId: 'other-org', memberId: ibrahim }), reasonPreset: 'No device / phone' }, admin), e);
  assert.equal(res.status, 403);
  res = await handleApi(req('/api/attendance/manual-scan', 'POST',
    { sessionId, qrPayload: 'https://example.edu.ng', reasonPreset: 'No device / phone' }, admin), e);
  assert.equal(res.status, 400);

  // Way 3: lecturer manual bypass selecting the student, injury reason.
  res = await handleApi(req('/api/attendance/manual', 'POST',
    { sessionId, memberId: ibrahim, reasonPreset: 'Injury / medical', reasonDetail: 'bandaged hand, seen in hall' }, admin), e);
  assert.equal(res.status, 201);
  assert.equal((await res.json()).via, 'manual_bypass');

  // History shows manual status + stored reason; audit carries via + preset.
  res = await handleApi(req('/api/attendance?status=manual', 'GET', null, admin), e);
  const rows = (await res.json()).attendance;
  assert.equal(rows.length, 2);
  assert.ok(rows.some((r) => r.override_reason === 'No device / phone — phone at home'));
  assert.ok(rows.some((r) => r.override_reason.startsWith('Injury / medical')));
  res = await handleApi(req('/api/audit?action=attendance.manual', 'GET', null, admin), e);
  const audit = (await res.json()).audit;
  assert.equal(audit.length, 2);
  assert.ok(audit.some((a) => JSON.parse(a.details).via === 'card_scan'));
  assert.ok(audit.some((a) => JSON.parse(a.details).reasonPreset === 'Injury / medical'));
});

test('company: manager card scan + manual clock bypass with presets', async () => {
  const e = { DB: makeDb(), SESSION_SECRET: 'test-secret' };
  let res = await handleApi(req('/api/organisations', 'POST', {
    name: 'Example Ministry', type: 'company',
    admin: { name: 'Admin', email: 'admin@example.edu.ng', password: 'secret-pass' },
  }), e);
  const admin = cookieOf(res); const org = (await res.clone().json()).organisation;
  res = await handleApi(req('/api/teams', 'POST', { name: 'Registry Unit', shiftStart: '08:00' }, admin), e);
  const teamId = (await res.json()).id;
  res = await handleApi(req('/api/members', 'POST', { name: 'Adaeze Okafor', externalId: 'STF001', teamIds: [teamId] }, admin), e);
  const memberId = (await res.json()).id;

  res = await handleApi(req('/api/attendance/manual-clock', 'POST', { memberId, teamId }, admin), e);
  assert.equal(res.status, 400, 'reason required');
  const card = JSON.stringify({ attendix: 'member', organisationId: org.id, memberId, externalId: 'STF001' });
  res = await handleApi(req('/api/attendance/manual-clock-scan', 'POST',
    { qrPayload: card, teamId, kind: 'clock_in', reasonPreset: 'Application or device failure' }, admin), e);
  assert.equal(res.status, 201, await res.clone().text());
  assert.equal((await res.json()).via, 'card_scan');
  res = await handleApi(req('/api/attendance/manual-clock', 'POST',
    { memberId, teamId, kind: 'clock_out', reasonPreset: 'Approved absence / off-site', reasonDetail: 'official duty' }, admin), e);
  assert.equal(res.status, 201);
});

test('analysis: course + department at-risk, not attending, advice, CSV', async () => {
  const { e, admin, deptId, courseId, memberIds } = await institution();
  const [ada, ibrahim, chiamaka] = memberIds;
  // 4 sessions: Ada attends all (1 manual), Ibrahim 1, Chiamaka 0.
  for (let i = 0; i < 4; i += 1) {
    const sessionId = await startSession(e, admin, courseId);
    let res = await handleApi(req('/api/attendance/manual', 'POST',
      { sessionId, memberId: ada, reasonPreset: i === 0 ? 'No device / phone' : 'ID card checked in hall' }, admin), e);
    assert.equal(res.status, 201);
    if (i === 0) {
      res = await handleApi(req('/api/attendance/manual', 'POST',
        { sessionId, memberId: ibrahim, reasonPreset: 'Injury / medical' }, admin), e);
      assert.equal(res.status, 201);
    }
    await handleApi(req(`/api/sessions/${sessionId}/end`, 'POST', {}, admin), e);
  }
  void chiamaka;

  let res = await handleApi(req(`/api/analysis?scope=course&id=${courseId}&threshold=75`, 'GET', null, admin), e);
  assert.equal(res.status, 200, await res.clone().text());
  const { analysis } = await res.json();
  assert.equal(analysis.summary.members, 3);
  assert.equal(analysis.summary.eventsHeld, 4);
  assert.equal(analysis.summary.manualBypassCount, 5);
  assert.ok(analysis.manualByReason.some((r) => r.reason === 'No device / phone' && r.count === 1));
  const adaRow = analysis.members.find((m) => m.memberId === ada);
  assert.equal(adaRow.attendancePct, 100);
  assert.ok(analysis.strong.some((m) => m.memberId === ada));
  assert.ok(analysis.atRisk.some((m) => m.memberId === ibrahim && m.attendancePct === 25));
  assert.ok(analysis.notAttending.some((m) => m.name === 'Chiamaka Eze' && m.absenceStreak === 4));
  assert.ok(analysis.advice.some((x) => x.audience === 'staff' && /liable|below the 75%/.test(x.title + x.detail)));
  assert.ok(analysis.advice.some((x) => x.audience === 'students'));
  assert.equal(analysis.modelGenerated, false);
  assert.equal(analysis.trend.length, 4);
  assert.equal(analysis.distribution.reduce((s, b) => s + b.count, 0), 3);

  // Department scope sees the same class through enrolments.
  res = await handleApi(req(`/api/analysis?scope=department&id=${deptId}`, 'GET', null, admin), e);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).analysis.summary.atRiskCount, 2);

  // CSV export.
  res = await handleApi(req(`/api/analysis?scope=course&id=${courseId}&format=csv`, 'GET', null, admin), e);
  assert.equal(res.status, 200);
  const csv = await res.text();
  assert.ok(csv.includes('attendance_pct') && csv.includes('Chiamaka Eze') && csv.includes('Not attending'));

  // Unknown scope/id handled calmly.
  res = await handleApi(req('/api/analysis?scope=course&id=nope', 'GET', null, admin), e);
  assert.equal(res.status, 404);
});

test('analysis: company team/unit + pure buildAnalysis advice', async () => {
  const e = { DB: makeDb(), SESSION_SECRET: 'test-secret' };
  let res = await handleApi(req('/api/organisations', 'POST', {
    name: 'Example Ministry', type: 'company',
    admin: { name: 'Admin', email: 'admin@example.edu.ng', password: 'secret-pass' },
  }), e);
  const admin = cookieOf(res);
  res = await handleApi(req('/api/departments', 'POST', { name: 'Registry', kind: 'unit' }, admin), e);
  const unitId = (await res.json()).id;
  res = await handleApi(req('/api/teams', 'POST', { name: 'Registry Unit', shiftStart: '08:00', departmentId: unitId }, admin), e);
  const teamId = (await res.json()).id;
  const ids = [];
  for (const [name, externalId] of [['Adaeze Okafor', 'STF001'], ['Ibrahim Musa', 'STF002']]) {
    res = await handleApi(req('/api/members', 'POST',
      { name, externalId, departmentId: unitId, departmentName: 'Registry', teamIds: [teamId] }, admin), e);
    ids.push((await res.json()).id);
  }
  // Ada manual clock-in today; Ibrahim never clocks in.
  res = await handleApi(req('/api/attendance/manual-clock', 'POST',
    { memberId: ids[0], teamId, kind: 'clock_in', reasonPreset: 'No device / phone' }, admin), e);
  assert.equal(res.status, 201);

  res = await handleApi(req(`/api/analysis?scope=team&id=${teamId}`, 'GET', null, admin), e);
  assert.equal(res.status, 200, await res.clone().text());
  const { analysis } = await res.json();
  assert.equal(analysis.summary.members, 2);
  assert.equal(analysis.summary.eventsHeld, 1);
  assert.ok(analysis.notAttending.some((m) => m.name === 'Ibrahim Musa'));
  res = await handleApi(req(`/api/analysis?scope=unit&id=${unitId}`, 'GET', null, admin), e);
  assert.equal((await res.json()).analysis.summary.members, 2);

  const pure = buildAnalysis({ scopeType: 'course', scopeName: 'X', threshold: 75, members: [], events: [], records: [], expectedByMember: {} });
  assert.ok(pure.advice[0].title.includes('Not enough data'));
});

test('UI wiring: Analysis menu/route, card scanner, reason presets', () => {
  const staff = readFileSync(new URL('../src/pages/Staff.tsx', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.ok(staff.includes("label: 'Analysis'"), 'Analysis menu item');
  assert.ok(app.includes('path="/app/analysis"'), 'Analysis route');
  assert.ok(staff.includes('Scan student ID card') && staff.includes('Scan employee ID card'));
  assert.ok(staff.includes('Manual bypass (select student)') && staff.includes('Reason for bypass (required)'));
  assert.ok(staff.includes('Liable to fail') && staff.includes('Not attending'));
  for (const r of BYPASS_REASONS) assert.ok(staff.includes(r), `preset in UI: ${r}`);
});
