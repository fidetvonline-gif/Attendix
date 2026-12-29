import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { handleApi } from '../worker/api.js';
import {
  parseCourseCsv, validateCourseRows, buildCourseTemplate,
  courseTemplateFilename, existingCourseCodes, normalizeLevel, normalizeSemester,
} from '../worker/lib/course-import.js';

test('template: headers, 2 example rows, department pre-filled', () => {
  const csv = buildCourseTemplate('Computer Science');
  const lines = csv.trim().split('\n');
  assert.equal(lines[0], 'department,course_code,course_title,credit_units,level,semester,programme,session_year,lecturer_email');
  assert.equal(lines.length, 3);
  assert.ok(lines[1].startsWith('Computer Science,COM 111,'));
  assert.equal(courseTemplateFilename('Computer Science'), 'attendix-courses-computer-science.csv');
  const parsed = parseCourseCsv(csv);
  assert.equal(parsed.error, null);
  assert.equal(parsed.rows.length, 2);
  assert.equal(parsed.rows[0].rowNumber, 2);
});

test('CSV parse: quotes, commas, CRLF, BOM, header aliases, missing columns', () => {
  const csv = '﻿Code,Title,Units,Level,Semester\r\n"COM 211","Data Structures, Algorithms",3,nd 2,first semester\r\nCOM 212,"He said ""hi""",2,HND1,2\r\n';
  const parsed = parseCourseCsv(csv);
  assert.equal(parsed.error, null);
  assert.equal(parsed.rows[0].course_title, 'Data Structures, Algorithms');
  assert.equal(parsed.rows[1].course_title, 'He said "hi"');
  const bad = parseCourseCsv('foo,bar\n1,2\n');
  assert.match(bad.error, /Missing required column "course_code"/);
  assert.deepEqual(bad.unknownColumns, ['foo', 'bar']);
});

test('validation: normalisation, invalid fields, duplicates in file and existing', () => {
  assert.equal(normalizeLevel('nd1'), 'ND1');
  assert.equal(normalizeLevel('100'), '100 Level');
  assert.equal(normalizeLevel('ND3'), null);
  assert.equal(normalizeSemester('Second Semester'), 'Second');
  assert.equal(normalizeSemester('Third'), null);
  const rows = [
    { rowNumber: 2, course_code: 'com 111', course_title: 'Intro', credit_units: '3', level: 'ND 1', semester: '1' },
    { rowNumber: 3, course_code: 'COM 111', course_title: 'Intro again' },
    { rowNumber: 4, course_code: 'COM 112', course_title: '' },
    { rowNumber: 5, course_code: 'COM 113', course_title: 'X', credit_units: '99' },
    { rowNumber: 6, course_code: 'COM 114', course_title: 'Y', level: 'ND3', semester: 'Third' },
    { rowNumber: 7, course_code: 'MTH 111', course_title: 'Maths', lecturer_email: 'ghost@example.edu.ng' },
    { rowNumber: 8, course_code: 'GNS 101', course_title: 'English' },
  ];
  const out = validateCourseRows(rows, {
    existingCodes: new Set(['GNS 101']),
    lecturerEmails: new Set(['lecturer@example.edu.ng']),
    defaultDepartment: 'Computer Science',
  });
  assert.equal(out[0].status, 'ready');
  assert.equal(out[0].course.courseName, 'COM 111 Intro');
  assert.equal(out[0].course.level, 'ND1');
  assert.equal(out[0].course.semester, 'First');
  assert.equal(out[0].course.department, 'Computer Science');
  assert.equal(out[1].status, 'duplicate');
  assert.match(out[2].errors.join(' '), /Missing course_title/);
  assert.match(out[3].errors.join(' '), /credit_units/);
  assert.match(out[4].errors.join(' '), /level must be/);
  assert.match(out[4].errors.join(' '), /semester must be/);
  assert.match(out[5].errors.join(' '), /No lecturer\/admin account/);
  assert.equal(out[6].status, 'duplicate');
  // Legacy course_name codes count as existing.
  assert.ok(existingCourseCodes([{ course_name: 'COM 321 Web Development' }]).has('COM 321'));
});

// --- API endpoint ---
function makeDb() {
  const sqlite = new DatabaseSync(':memory:');
  for (const m of ['0001_init.sql', '0002_invite_code.sql', '0003_nbte_registration.sql', '0004_institution_profile.sql']) {
    sqlite.exec(readFileSync(new URL(`../migrations/${m}`, import.meta.url), 'utf8'));
  }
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

test('bulk endpoint: create, skip duplicates, fail invalid, honour department column, audit', async () => {
  const db = makeDb();
  const e = { DB: db, SESSION_SECRET: 'test-secret' };
  let res = await handleApi(req('/api/organisations', 'POST', {
    name: 'Federal Polytechnic Ukana', type: 'institution',
    admin: { name: 'Admin', email: 'admin@example.edu.ng', password: 'secret-pass' },
  }), e);
  const cookie = cookieOf(res);
  res = await handleApi(req('/api/departments', 'POST', { name: 'Computer Science' }, cookie), e);
  const departmentId = (await res.json()).id;
  // Existing legacy course (code only in course_name) must dedupe.
  await handleApi(req('/api/courses', 'POST', { courseName: 'COM 321 Web Development' }, cookie), e);

  const rows = [
    { rowNumber: 2, course_code: 'COM 111', course_title: 'Introduction to Computing', credit_units: '3', level: 'ND1', semester: 'First', programme: 'ND Computer Science', session_year: '2026/2027', lecturer_email: 'admin@example.edu.ng' },
    { rowNumber: 3, course_code: 'COM 321', course_title: 'Web Development' },
    { rowNumber: 4, course_code: 'COM 111', course_title: 'Duplicate in file' },
    { rowNumber: 5, course_code: '', course_title: 'No code' },
    { rowNumber: 6, department: 'Accountancy', course_code: 'ACC 111', course_title: 'Principles of Accounting', credit_units: '3', level: 'ND1', semester: 'First' },
  ];
  res = await handleApi(req('/api/courses/bulk', 'POST', { departmentId, rows }, cookie), e);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.deepEqual(
    { created: data.created, skipped: data.skipped, failed: data.failed, total: data.total },
    { created: 2, skipped: 2, failed: 1, total: 5 });
  assert.equal(data.results.find((r) => r.row === 5).status, 'failed');
  assert.match(data.results.find((r) => r.row === 3).reason, /already exists/);

  const courses = db.sqlite.prepare('SELECT * FROM courses ORDER BY course_code').all();
  assert.equal(courses.length, 3);
  const com111 = courses.find((c) => c.course_code === 'COM 111');
  assert.equal(com111.course_name, 'COM 111 Introduction to Computing');
  assert.equal(com111.credit_units, 3);
  assert.equal(com111.department_name, 'Computer Science');
  assert.equal(com111.department_id, departmentId);
  assert.equal(com111.source, 'Bulk CSV import');
  assert.ok(com111.lecturer_id);
  const acc = courses.find((c) => c.course_code === 'ACC 111');
  assert.equal(acc.department_name, 'Accountancy'); // find-or-created from CSV column
  const audit = db.sqlite.prepare("SELECT * FROM audit_log WHERE action='course.bulk_imported'").all();
  assert.equal(audit.length, 1);
  const details = JSON.parse(audit[0].details);
  assert.equal(details.departmentName, 'Computer Science');
  assert.equal(details.created, 2);
});

test('bulk endpoint: department scoping, role and organisation guards', async () => {
  const db = makeDb();
  const e = { DB: db, SESSION_SECRET: 'test-secret' };
  let res = await handleApi(req('/api/organisations', 'POST', {
    name: 'Example Parastatal', type: 'company',
    admin: { name: 'HR', email: 'hr@example.edu.ng', password: 'secret-pass' },
  }), e);
  const companyCookie = cookieOf(res);
  res = await handleApi(req('/api/courses/bulk', 'POST',
    { rows: [{ course_code: 'X 101', course_title: 'X', department: 'Unit' }] }, companyCookie), e);
  assert.equal(res.status, 400); // company interface unchanged

  res = await handleApi(req('/api/organisations', 'POST', {
    name: 'Another Polytechnic', type: 'institution',
    admin: { name: 'Admin', email: 'a@example.edu.ng', password: 'secret-pass' },
  }), e);
  const cookie = cookieOf(res);
  // No department selected and row has none -> clear error.
  res = await handleApi(req('/api/courses/bulk', 'POST',
    { rows: [{ course_code: 'X 101', course_title: 'X' }] }, cookie), e);
  assert.equal(res.status, 400);
  // Unknown department id -> 404.
  res = await handleApi(req('/api/courses/bulk', 'POST',
    { departmentId: 'nope', rows: [{ course_code: 'X 101', course_title: 'X' }] }, cookie), e);
  assert.equal(res.status, 404);
  // Unauthenticated -> 401.
  res = await handleApi(req('/api/courses/bulk', 'POST',
    { rows: [{ course_code: 'X 101', course_title: 'X', department: 'CS' }] }), e);
  assert.equal(res.status, 401);
});
