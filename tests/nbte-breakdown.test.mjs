import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { handleApi } from '../worker/api.js';
import {
  groupProgrammesByDepartment, mergeDepartmentOptions, courseDisplayLabel,
  curriculumCourses, levelsForProgramme,
} from '../worker/lib/nbte.js';

const readJson = (p) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'));

test('Ukana NBTE programmes derive department breakdown', () => {
  const { programmes } = readJson('public/data/nbte/programmes/100253.json');
  assert.equal(programmes.length, 45);
  const departments = groupProgrammesByDepartment(programmes);
  const names = departments.map((d) => d.department);
  assert.ok(names.includes('Computer Science'), names.join(', '));
  assert.ok(names.includes('Accountancy'));
  assert.ok(!names.includes('Institutional Administration'));
  const cs = departments.find((d) => d.department === 'Computer Science');
  assert.deepEqual(cs.programmes.map((p) => p.name), ['ND Computer Science']);
  assert.deepEqual(levelsForProgramme('ND Computer Science', 'Polytechnic'), ['ND1', 'ND2']);
  const merged = mergeDepartmentOptions(departments, [{ id: 'd1', name: 'computer science' }]);
  const mergedCs = merged.find((d) => d.name === 'Computer Science');
  assert.equal(mergedCs.orgId, 'd1');
  assert.equal(mergedCs.source, 'both');
  assert.equal(mergedCs.programmeCount, 1);
});

test('course code and title together in picker/display format', () => {
  const curriculum = readJson('public/data/nbte/curriculum.json');
  const result = curriculumCourses(curriculum, 'ND Computer Science', 'ND1', 'First');
  assert.ok(result.courses.length >= 5);
  const first = result.courses.find((c) => c.code === 'COM 111');
  assert.equal(courseDisplayLabel(first), 'COM 111 — Introduction to Computing');
  assert.equal(courseDisplayLabel({ course_code: 'COM 111', course_name: 'COM 111 Introduction to Computing' }),
    'COM 111 — Introduction to Computing');
  assert.equal(courseDisplayLabel({ course_code: 'COM 111', course_name: 'COM 111 — Introduction to Computing' }),
    'COM 111 — Introduction to Computing');
  assert.equal(courseDisplayLabel({ course_name: 'Introduction to Computing' }), 'Introduction to Computing');
});

function makeDb() {
  const sqlite = new DatabaseSync(':memory:');
  for (const f of ['0001_init.sql', '0002_invite_code.sql', '0003_nbte_registration.sql',
    '0004_institution_profile.sql', '0005_course_registration.sql']) {
    sqlite.exec(readFileSync(new URL(`../migrations/${f}`, import.meta.url), 'utf8'));
  }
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

test('course add from NBTE breakdown find-or-creates department, stores code+units', async () => {
  const e = { DB: makeDb(), SESSION_SECRET: 'test-secret' };
  let res = await handleApi(req('/api/organisations', 'POST', {
    name: 'Federal Polytechnic Ukana', type: 'institution',
    profileCode: '100253', profileRegulator: 'NBTE',
    admin: { name: 'Admin', email: 'admin@example.edu.ng', password: 'secret-pass' },
  }), e);
  assert.equal(res.status, 201);
  const admin = res.headers.get('set-cookie')?.split(';')[0];

  res = await handleApi(req('/api/courses', 'POST', {
    courseName: 'COM 111 — Introduction to Computing', courseCode: 'COM 111',
    creditUnits: 4, source: 'NBTE curriculum', departmentName: 'Computer Science',
    programme: 'ND Computer Science', yearOfStudy: 'ND1', semester: 'First', sessionYear: '2026/2027',
  }, admin), e);
  assert.equal(res.status, 201);
  const { departmentId } = await res.json();
  assert.ok(departmentId);

  res = await handleApi(req('/api/departments', 'GET', undefined, admin), e);
  const departments = (await res.json()).departments;
  assert.deepEqual(departments.map((d) => d.name), ['Computer Science']);

  res = await handleApi(req('/api/courses', 'GET', undefined, admin), e);
  const [course] = (await res.json()).courses;
  assert.equal(course.course_code, 'COM 111');
  assert.equal(course.credit_units, 4);
  assert.equal(course.department_id, departmentId);
  assert.equal(courseDisplayLabel(course), 'COM 111 — Introduction to Computing');

  // Bulk upload selecting an NBTE department by name also find-or-creates it.
  res = await handleApi(req('/api/courses/bulk', 'POST', {
    departmentName: 'Accountancy',
    rows: [{ course_code: 'ACC 111', course_title: 'Principles of Accounting I', credit_units: '3', level: 'ND1', semester: 'First', programme: 'ND Accountancy' }],
  }, admin), e);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).created, 1);
  res = await handleApi(req('/api/departments', 'GET', undefined, admin), e);
  assert.deepEqual((await res.json()).departments.map((d) => d.name).sort(),
    ['Accountancy', 'Computer Science']);
});
