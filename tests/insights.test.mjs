import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { buildAnalyticsInsights } from '../worker/lib/core.js';
import { handleApi } from '../worker/api.js';

// Imported-like institution dataset: 8 members, 8 courses, 18 enrollments,
// 12 sessions, 5 manual attendance records, no device/passkey signals.
function importedLike() {
  const members = Array.from({ length: 8 }, (_, i) => ({
    id: `m${i + 1}`, name: `Student ${i + 1}`, external_id: `ND/CS/00${i + 1}`, credential_id: null,
  }));
  const groups = Array.from({ length: 8 }, (_, i) => ({
    id: `c${i + 1}`, name: `Course ${i + 1}`, memberCount: 0,
  }));
  const enrollments = [];
  for (let i = 0; i < 18; i++) {
    enrollments.push({ member_id: `m${(i % 8) + 1}`, course_id: `c${((i + Math.floor(i / 8)) % 8) + 1}` });
  }
  for (const g of groups) {
    g.memberCount = new Set(enrollments.filter((e) => e.course_id === g.id).map((e) => e.member_id)).size;
  }
  const sessions = Array.from({ length: 12 }, (_, i) => ({
    id: `s${i + 1}`, course_id: `c${(i % 8) + 1}`, team_id: null,
    is_active: i < 4 ? 1 : 0, start_time: '2026-09-29 09:00:00',
  }));
  const records = Array.from({ length: 5 }, (_, i) => ({
    id: `a${i + 1}`, member_id: `m${(i % 3) + 1}`, session_id: `s${i + 1}`,
    timestamp: '2026-09-29T09:05:00Z', status: 'manual', kind: 'session',
    device_signal_hash: null, distance_m: null, passkey_verified: 0,
    is_manual_override: 1, reviewed_by: null,
  }));
  return {
    organisationType: 'institution', members, groups, sessions, records,
    enrollments, teamMembers: [], now: '2026-12-29T12:00:00Z',
  };
}

test('analytics: imported-like small dataset yields several meaningful insights', () => {
  const insights = buildAnalyticsInsights(importedLike());
  const kinds = insights.map((i) => i.kind);
  assert.ok(insights.length >= 5, `expected >=5 insights, got ${kinds.join(',')}`);
  for (const kind of ['attendance_summary', 'members_low_attendance', 'groups_low_turnout',
    'stale_open_sessions', 'recent_activity_trend', 'data_quality_signals']) {
    assert.ok(kinds.includes(kind), `missing ${kind}`);
  }
  const summary = insights.find((i) => i.kind === 'attendance_summary');
  assert.match(summary.summary, /5 attendance record/);
  assert.match(summary.summary, /12 session/);
  assert.equal(summary.evidence.members, 8);
  assert.equal(summary.evidence.byStatus.manual, 5);
  const quality = insights.find((i) => i.kind === 'data_quality_signals');
  assert.match(quality.summary, /not proof/);
  // Titles stable (no numbers) so dismissals stick.
  for (const i of insights) assert.ok(!/\d/.test(i.title), `title has number: ${i.title}`);
});

test('analytics: zero data yields one honest not-enough-data insight', () => {
  const insights = buildAnalyticsInsights({
    organisationType: 'company', members: [], groups: [], sessions: [],
    records: [], enrollments: [], teamMembers: [],
  });
  assert.equal(insights.length, 1);
  assert.equal(insights[0].kind, 'not_enough_data');
  assert.match(insights[0].summary, /No staff/);
});

test('analytics: company late, stale staff and team turnout', () => {
  const now = '2026-12-29T12:00:00Z';
  const insights = buildAnalyticsInsights({
    organisationType: 'company',
    members: [
      { id: 'e1', name: 'Staff One', external_id: 'STF-1', credential_id: 'cred1' },
      { id: 'e2', name: 'Staff Two', external_id: 'STF-2', credential_id: null },
    ],
    groups: [{ id: 't1', name: 'Registry Unit', memberCount: 2 }],
    sessions: [],
    records: [
      { id: 'r1', member_id: 'e1', session_id: null, timestamp: '2026-12-29T09:30:00Z', status: 'late', kind: 'clock_in', device_signal_hash: 'd1', passkey_verified: 1, reviewed_by: null },
      { id: 'r2', member_id: 'e1', session_id: null, timestamp: '2026-12-28T09:30:00Z', status: 'late', kind: 'clock_in', device_signal_hash: 'd1', passkey_verified: 1, reviewed_by: null },
      { id: 'r3', member_id: 'e1', session_id: null, timestamp: '2026-12-27T08:00:00Z', status: 'present', kind: 'clock_in', device_signal_hash: 'd1', passkey_verified: 1, reviewed_by: null },
    ],
    enrollments: [],
    teamMembers: [{ member_id: 'e1', team_id: 't1' }, { member_id: 'e2', team_id: 't1' }],
    now,
  });
  const kinds = insights.map((i) => i.kind);
  assert.ok(kinds.includes('late_clock_ins'));
  assert.ok(kinds.includes('members_low_attendance')); // Staff Two never checked in
  assert.match(insights.find((i) => i.kind === 'members_low_attendance').summary, /Staff Two has never checked in/);
  assert.ok(kinds.includes('attendance_summary'));
});

// --- API level: dedupe + dismissal ---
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
    sqlite,
    prepare: (sql) => wrap(sql),
    batch: async (stmts) => { for (const s of stmts) sqlite.prepare(s._sql).run(...s._params); },
  };
}
const req = (path, method = 'GET', body, cookie) => new Request(`https://attendix.example.edu.ng${path}`, {
  method,
  headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
  body: body ? JSON.stringify(body) : undefined,
});

test('insights API: no duplicate rows on repeat GET, dismissal respected', async () => {
  const db = makeDb();
  const env = { DB: db, SESSION_SECRET: 'test-secret' };
  let res = await handleApi(req('/api/organisations', 'POST', {
    name: 'Test Polytechnic', type: 'institution',
    admin: { name: 'Admin', email: 'admin@example.edu.ng', password: 'secret-pass' },
  }), env);
  const cookie = res.headers.get('set-cookie')?.split(';')[0];
  const orgId = (await res.json()).organisation.id;

  // Seed imported-like rows directly.
  const data = importedLike();
  for (const m of data.members) {
    db.sqlite.prepare('INSERT INTO members (id,organisation_id,name,external_id) VALUES (?,?,?,?)')
      .run(m.id, orgId, m.name, m.external_id);
  }
  for (const g of data.groups) {
    db.sqlite.prepare('INSERT INTO courses (id,organisation_id,course_name) VALUES (?,?,?)')
      .run(g.id, orgId, g.name);
  }
  data.enrollments.forEach((e, i) => {
    db.sqlite.prepare('INSERT INTO enrollments (id,member_id,course_id) VALUES (?,?,?)')
      .run(`en${i}`, e.member_id, e.course_id);
  });
  for (const s of data.sessions) {
    db.sqlite.prepare('INSERT INTO sessions (id,organisation_id,course_id,is_active,start_time) VALUES (?,?,?,?,?)')
      .run(s.id, orgId, s.course_id, s.is_active, s.start_time);
  }
  for (const r of data.records) {
    db.sqlite.prepare(`INSERT INTO attendance (id,organisation_id,session_id,member_id,kind,status,timestamp,is_manual_override)
      VALUES (?,?,?,?,?,?,?,1)`).run(r.id, orgId, r.session_id, r.member_id, r.kind, r.status, r.timestamp);
  }

  res = await handleApi(req('/api/insights', 'GET', null, cookie), env);
  const first = await res.json();
  assert.ok(first.insights.length >= 5);
  assert.equal(first.modelGenerated, false);
  assert.ok(first.insights.every((i) => i.modelGenerated === false && i.id));
  const countAfterFirst = db.sqlite.prepare('SELECT COUNT(*) AS n FROM ai_insights').get().n;
  assert.equal(countAfterFirst, first.insights.length);

  res = await handleApi(req('/api/insights', 'GET', null, cookie), env);
  const second = await res.json();
  assert.equal(second.insights.length, first.insights.length);
  const countAfterSecond = db.sqlite.prepare('SELECT COUNT(*) AS n FROM ai_insights').get().n;
  assert.equal(countAfterSecond, countAfterFirst, 'repeat GET must not accumulate rows');

  // Dismiss the summary; it must not reappear on the next GET.
  const summary = second.insights.find((i) => i.kind === 'attendance_summary');
  res = await handleApi(req(`/api/insights/${summary.id}/dismiss`, 'POST', { note: 'seen' }, cookie), env);
  assert.equal(res.status, 200);
  res = await handleApi(req('/api/insights', 'GET', null, cookie), env);
  const third = await res.json();
  assert.ok(!third.insights.some((i) => i.kind === 'attendance_summary'));
  assert.equal(third.insights.length, first.insights.length - 1);
});
