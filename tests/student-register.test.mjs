import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { handleApi } from '../worker/api.js';

function makeDb(migrations = ['0001_init.sql', '0002_invite_code.sql', '0003_nbte_registration.sql', '0004_institution_profile.sql', '0005_course_registration.sql']) {
  const sqlite = new DatabaseSync(':memory:');
  for (const f of migrations) sqlite.exec(readFileSync(new URL(`../migrations/${f}`, import.meta.url), 'utf8'));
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

let e, adminCookie, invite, memberId;
const matric = 'ND/CS/001';
before(async () => {
  e = { DB: makeDb(), SESSION_SECRET: 'test-secret' };
  const res = await handleApi(req('/api/organisations', 'POST', {
    name: 'Federal Polytechnic, Ukana', type: 'institution',
    profileCode: '100253', profileRegulator: 'NBTE', institutionName: 'Federal Polytechnic, Ukana',
    admin: { name: 'Admin', email: 'admin@example.edu.ng', password: 'secret-pass' },
  }), e);
  assert.equal(res.status, 201);
  adminCookie = cookieOf(res);
  invite = (await res.json()).organisation.invite_code;
});

test('student registration auto-registers curriculum courses as pre_registered, then Register confirms', async () => {
  let res = await handleApi(req(`/api/public/organisations/${invite}/register`, 'POST', {
    name: 'Ada Student', externalId: matric, departmentName: 'Computer Science',
    programme: 'ND Computer Science', yearOfStudy: 'ND2', sessionYear: '2026/2027', semester: 'First',
    institutionName: 'Federal Polytechnic, Ukana', institutionType: 'Polytechnic', institutionRegulator: 'NBTE',
    curriculumCourses: [
      { code: 'COM 211', title: 'Programming in Java', creditUnits: 3, source: 'NBTE curriculum' },
      { code: 'COM 212', title: 'Database Design', creditUnits: 2, source: 'NBTE curriculum' },
    ],
  }), e);
  assert.equal(res.status, 201);
  const data = await res.json();
  memberId = data.member.id;
  assert.equal(data.enrollments.length, 2);
  assert.equal(data.preRegisteredCount, 2);
  assert.equal(data.totalCreditUnits, 5);
  assert.ok(data.enrollments.every((c) => c.status === 'pre_registered'));

  // Drop one before finalising, then click Register.
  const dropId = data.enrollments.find((c) => c.course_code === 'COM 212').course_id;
  res = await handleApi(req(`/api/public/organisations/${invite}/member/courses/drop`, 'POST',
    { externalId: matric, courseId: dropId }), e);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).enrollments.length, 1);

  res = await handleApi(req(`/api/public/organisations/${invite}/member/courses/register`, 'POST',
    { externalId: matric }), e);
  const confirmed = await res.json();
  assert.equal(confirmed.confirmed, 1);
  assert.equal(confirmed.enrollments[0].status, 'registered');
  assert.equal(confirmed.totalCreditUnits, 3);
});

test('carryover: student borrows a previous level/semester course, marked carryover', async () => {
  let res = await handleApi(req(`/api/public/organisations/${invite}/member/courses/add`, 'POST', {
    externalId: matric, kind: 'carryover', level: 'ND1', semester: 'First', sessionYear: '2025/2026',
    curriculumCourses: [{ code: 'COM 111', title: 'Introduction to Computing', creditUnits: 2, source: 'NBTE curriculum' }],
  }), e);
  assert.equal(res.status, 200);
  const data = await res.json();
  const carry = data.enrollments.find((c) => c.course_code === 'COM 111');
  assert.equal(carry.status, 'carryover');
  assert.equal(carry.level, 'ND1');
  assert.equal(carry.semester, 'First');
  assert.equal(data.carryoverCount, 1);
  assert.equal(data.totalCreditUnits, 5);

  // Staff see the carryover flag in student management data.
  res = await handleApi(req(`/api/members/${memberId}`, 'GET', null, adminCookie), e);
  const detail = await res.json();
  assert.equal(detail.member.name, 'Ada Student');
  assert.equal(detail.enrollments.find((c) => c.course_code === 'COM 111').status, 'carryover');
  res = await handleApi(req('/api/enrollments', 'GET', null, adminCookie), e);
  assert.ok((await res.json()).enrollments.some((c) => c.status === 'carryover'));
});

test('staff actions: edit details, assign course, drop one, drop all, view ID data', async () => {
  let res = await handleApi(req(`/api/members/${memberId}`, 'PATCH', {
    name: 'Adaeze Student', externalId: 'ND/CS/002', departmentName: 'Computer Science',
    programme: 'ND Computer Science', yearOfStudy: 'ND2', sessionYear: '2026/2027', semester: 'Second',
    institutionName: 'Federal Polytechnic, Ukana',
  }, adminCookie), e);
  assert.equal(res.status, 200);
  res = await handleApi(req(`/api/members/${memberId}`, 'GET', null, adminCookie), e);
  let detail = await res.json();
  assert.equal(detail.member.name, 'Adaeze Student');
  assert.equal(detail.member.external_id, 'ND/CS/002');
  assert.equal(detail.member.semester, 'Second');
  assert.equal(detail.organisation.name, 'Federal Polytechnic, Ukana');

  // Assign another course (org course + curriculum course).
  res = await handleApi(req('/api/courses', 'POST', { courseName: 'GNS 201 Communication in English', departmentName: 'General Studies' }, adminCookie), e);
  const gnsId = (await res.json()).id;
  res = await handleApi(req(`/api/members/${memberId}/courses`, 'POST', {
    courseIds: [gnsId],
    curriculumCourses: [{ code: 'COM 221', title: 'Web Development', creditUnits: 3, source: 'NBTE curriculum' }],
  }, adminCookie), e);
  assert.equal(res.status, 200);
  detail = await res.json();
  assert.equal(detail.added.length, 2);
  assert.equal(detail.enrollments.length, 4);

  // Drop one, then drop all.
  res = await handleApi(req(`/api/members/${memberId}/courses/${gnsId}`, 'DELETE', null, adminCookie), e);
  assert.equal((await res.json()).enrollments.length, 3);
  res = await handleApi(req(`/api/members/${memberId}/courses/drop-all`, 'POST', {}, adminCookie), e);
  const dropped = await res.json();
  assert.equal(dropped.dropped, 3);
  assert.equal(dropped.enrollments.length, 0);
  assert.equal(dropped.totalCreditUnits, 0);

  // Assign a fresh set after drop-all.
  res = await handleApi(req(`/api/members/${memberId}/courses`, 'POST', { courseIds: [gnsId] }, adminCookie), e);
  assert.equal((await res.json()).enrollments.length, 1);
});

test('audit entries cover register, carryover, drop-all, edit; delete cascades', async () => {
  let res = await handleApi(req('/api/audit?action=enrollment.&limit=100', 'GET', null, adminCookie), e);
  const actions = (await res.json()).audit.map((a) => a.action);
  for (const expected of ['enrollment.registered', 'enrollment.carryover_added', 'enrollment.dropped', 'enrollment.dropped_all', 'enrollment.added']) {
    assert.ok(actions.includes(expected), `missing audit ${expected}: ${actions.join(',')}`);
  }
  res = await handleApi(req(`/api/members/${memberId}`, 'DELETE', null, adminCookie), e);
  assert.equal(res.status, 200);
  res = await handleApi(req(`/api/members/${memberId}`, 'GET', null, adminCookie), e);
  assert.equal(res.status, 404);
  res = await handleApi(req('/api/enrollments', 'GET', null, adminCookie), e);
  assert.equal((await res.json()).enrollments.length, 0);
  res = await handleApi(req('/api/audit?action=member.deleted', 'GET', null, adminCookie), e);
  assert.equal((await res.json()).audit.length, 1);
});

test('graceful before migration 0005: registration and course add still work', async () => {
  const e2 = { DB: makeDb(['0001_init.sql', '0002_invite_code.sql', '0003_nbte_registration.sql', '0004_institution_profile.sql']), SESSION_SECRET: 'test-secret' };
  let res = await handleApi(req('/api/organisations', 'POST', {
    name: 'Example Polytechnic', type: 'institution',
    admin: { name: 'Admin', email: 'a@example.edu.ng', password: 'secret-pass' },
  }), e2);
  const cookie = cookieOf(res); const code = (await res.json()).organisation.invite_code;
  res = await handleApi(req(`/api/public/organisations/${code}/register`, 'POST', {
    name: 'Bala Student', externalId: 'ND/CS/009', programme: 'ND Computer Science',
    yearOfStudy: 'ND1', semester: 'First', sessionYear: '2026/2027',
    curriculumCourses: [{ code: 'COM 111', title: 'Introduction to Computing', creditUnits: 2 }],
  }), e2);
  assert.equal(res.status, 201);
  const data = await res.json();
  assert.equal(data.enrollments.length, 1);
  res = await handleApi(req(`/api/public/organisations/${code}/member/courses/register`, 'POST', { externalId: 'ND/CS/009' }), e2);
  assert.equal(res.status, 200);
  res = await handleApi(req(`/api/members/${data.member.id}`, 'GET', null, cookie), e2);
  assert.equal(res.status, 200);
});
