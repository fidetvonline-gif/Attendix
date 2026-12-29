import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { handleApi } from '../worker/api.js';
import {
  splitProgrammeName, departmentOf, groupProgrammesByDepartment,
  levelsForProgramme, searchInstitutions, curriculumCourses, sessionOptions,
  isSchoolInstitution, filterSchoolInstitutions, classifyProfileCode,
  findInstitutionByProfileCode, nonSchoolProfileMessage,
  SCHOOL_INSTITUTION_TYPES, NON_SCHOOL_INSTITUTION_TYPES,
} from '../worker/lib/nbte.js';

test('programme name splitting and department grouping', () => {
  assert.deepEqual(splitProgrammeName('HND Software and Web Development'),
    { award: 'HND', discipline: 'Software and Web Development' });
  assert.equal(departmentOf('HND SLT (Microbiology Option)'), 'SLT');
  assert.equal(departmentOf('ND Computer Science'), 'Computer Science');
  const grouped = groupProgrammesByDepartment([
    { name: 'ND Computer Science', status: 'Active', accreditation: 'Full accreditation' },
    { name: 'HND Computer Science', status: 'Active' },
    { name: 'ND Accountancy', status: 'Active' },
    { name: 'Institutional Administration', status: 'Active' },
  ]);
  assert.equal(grouped.length, 2);
  const cs = grouped.find((g) => g.department === 'Computer Science');
  assert.equal(cs.programmes.length, 2);
});

test('level options depend on programme choice', () => {
  assert.deepEqual(levelsForProgramme('ND Computer Science', 'Polytechnic'), ['ND1', 'ND2']);
  assert.deepEqual(levelsForProgramme('HND Accountancy', 'Polytechnic'), ['HND1', 'HND2']);
  assert.deepEqual(levelsForProgramme('B.Sc. Computer Science', 'University'),
    ['100 Level', '200 Level', '300 Level', '400 Level', '500 Level']);
  assert.deepEqual(levelsForProgramme('MBBS Medicine and Surgery', 'University')[0], '100 Level');
  assert.deepEqual(levelsForProgramme('National Innovation Diploma', 'Innovation Enterprise Institution'),
    ['Year 1', 'Year 2', 'Year 3']);
  assert.ok(sessionOptions(new Date('2026-12-29')).includes('2026/2027'));
});

test('institution search across NBTE + NUC index', () => {
  const index = [
    { i: '100253', n: 'Federal Polytechnic, Ukana', t: 'Polytechnic', s: 'Akwa Ibom', regulator: 'NBTE' },
    { id: 'nuc-unilag', n: 'University of Lagos', t: 'University', s: 'Lagos', regulator: 'NUC' },
    { i: '1', n: 'Kano State Polytechnic', t: 'Polytechnic', s: 'Kano', regulator: 'NBTE' },
  ];
  assert.equal(searchInstitutions(index, 'ukana')[0].n, 'Federal Polytechnic, Ukana');
  assert.equal(searchInstitutions(index, 'university lagos')[0].regulator, 'NUC');
  assert.equal(searchInstitutions(index, 'u').length, 0);
});

test('schools only: skills centres etc. excluded from search and profile lookup', () => {
  const index = [
    { i: '100253', n: 'Federal Polytechnic, Ukana', t: 'Polytechnic', s: 'Akwa Ibom', regulator: 'NBTE' },
    { i: '2', n: 'Example College of Nursing', t: 'College of Nursing', regulator: 'NBTE' },
    { i: '3', n: 'Example College of Health Technology', t: 'College of Health Technology', regulator: 'NBTE' },
    { i: '4', n: 'Example Allied Institution', t: 'Allied Institution', regulator: 'NBTE' },
    { id: 'nuc-unilag', n: 'University of Lagos', t: 'University', regulator: 'NUC' },
    { i: '104023', n: '02 INNOVATION LAB', t: 'Skills Training Centre', regulator: 'NBTE' },
    { i: '104708', n: 'A.A DOGA GLOBAL TECH LTD', t: 'Master Craft Person', regulator: 'NBTE' },
    { i: '107959', n: 'Adhama innovation enterprise institute', t: 'Vocational Enterprise Institution', regulator: 'NBTE' },
  ];
  for (const inst of index.slice(0, 5)) assert.equal(isSchoolInstitution(inst), true, inst.t);
  for (const inst of index.slice(5)) assert.equal(isSchoolInstitution(inst), false, inst.t);
  assert.deepEqual(SCHOOL_INSTITUTION_TYPES,
    ['Polytechnic', 'College of Nursing', 'College of Health Technology', 'Allied Institution', 'University']);
  assert.deepEqual(NON_SCHOOL_INSTITUTION_TYPES,
    ['Skills Training Centre', 'Master Craft Person', 'Vocational Enterprise Institution']);
  assert.equal(filterSchoolInstitutions(index).length, 5);
  // Non-schools never appear in search, even on exact name/type terms.
  assert.equal(searchInstitutions(index, 'innovation lab').length, 0);
  assert.equal(searchInstitutions(index, 'skills training').length, 0);
  assert.equal(searchInstitutions(index, 'master craft').length, 0);
  assert.equal(searchInstitutions(index, 'vocational enterprise').length, 0);
  assert.equal(searchInstitutions(index, 'example').length, 3);
  // Ukana resolution unchanged; non-school codes do not resolve as schools.
  assert.equal(findInstitutionByProfileCode(index, 'NBTE', '100253').n, 'Federal Polytechnic, Ukana');
  assert.equal(findInstitutionByProfileCode(index, 'NBTE', '104023'), null);
  // ...but classification explains them clearly at setup.
  const classified = classifyProfileCode(index, 'NBTE', '104023');
  assert.equal(classified.status, 'non-school');
  assert.match(nonSchoolProfileMessage(classified.institution), /Skills Training Centre/);
  assert.match(nonSchoolProfileMessage(classified.institution), /Only schools can register/);
  assert.equal(classifyProfileCode(index, 'NBTE', '100253').status, 'school');
  assert.equal(classifyProfileCode(index, 'NBTE', '999999').status, 'not-found');
});

test('curriculum lookup and honest fallback', () => {
  const curriculum = { programmes: { 'ND Computer Science': {
    sourceTitle: 'ND Computer Science', levels: { ND1: { First: [{ code: 'COM 111', title: 'Introduction to Computing', creditUnits: 3 }] } },
  } } };
  assert.equal(curriculumCourses(curriculum, 'ND Computer Science', 'ND1', 'First').courses[0].code, 'COM 111');
  assert.equal(curriculumCourses(curriculum, 'ND Computer Science', 'ND2', 'First'), null);
  assert.equal(curriculumCourses(curriculum, 'HND Underwater Basket Weaving', 'HND1', 'First'), null);
  assert.equal(curriculumCourses(null, 'ND Computer Science', 'ND1', 'First'), null);
});

test('harvested NBTE dataset is present and sane (when harvested)', () => {
  const path = new URL('../public/data/nbte/institutions.json', import.meta.url);
  if (!existsSync(path)) return; // dataset generated by scripts/harvest-nbte.mjs
  const institutions = JSON.parse(readFileSync(path, 'utf8'));
  // Schools-only counts: 817 NBTE schools + 355 NUC universities = 1,172.
  const schools = filterSchoolInstitutions(institutions.map((i) => ({ ...i, regulator: 'NBTE' })));
  assert.equal(schools.length, 817, `expected 817 NBTE schools, got ${schools.length}`);
  const byType = {};
  for (const i of schools) byType[i.t] = (byType[i.t] ?? 0) + 1;
  assert.deepEqual(byType, {
    Polytechnic: 208, 'College of Nursing': 241,
    'College of Health Technology': 159, 'Allied Institution': 209,
  });
  for (const t of NON_SCHOOL_INSTITUTION_TYPES) {
    assert.ok(!schools.some((i) => i.t === t), `${t} excluded`);
    // Searching the excluded type name may match schools whose NAME contains
    // those words, but every result must still be a school.
    const hits = searchInstitutions(institutions.map((i) => ({ ...i, regulator: 'NBTE' })), t.toLowerCase(), 100);
    assert.ok(hits.every((i) => isSchoolInstitution({ ...i, regulator: 'NBTE' })), `${t} search returns schools only`);
  }
  const nucPath = new URL('../public/data/nuc/universities.json', import.meta.url);
  if (existsSync(nucPath)) {
    const universities = JSON.parse(readFileSync(nucPath, 'utf8')).universities;
    assert.equal(universities.length, 355);
    assert.equal(schools.length + universities.length, 1172);
  }
  const ukana = institutions.find((i) => /ukana/i.test(i.n) && i.t === 'Polytechnic');
  assert.ok(ukana, 'Federal Polytechnic Ukana in index');
  const progPath = new URL(`../public/data/nbte/programmes/${ukana.i}.json`, import.meta.url);
  assert.ok(existsSync(progPath), 'Ukana programmes harvested');
  const { programmes } = JSON.parse(readFileSync(progPath, 'utf8'));
  assert.ok(programmes.length >= 40, `Ukana programmes >=40, got ${programmes.length}`);
  assert.ok(programmes.some((p) => p.name === 'ND Computer Science'));
});

function makeDb() {
  const sqlite = new DatabaseSync(':memory:');
  for (const f of ['0001_init.sql', '0002_invite_code.sql', '0003_nbte_registration.sql']) {
    sqlite.exec(readFileSync(new URL(`../migrations/${f}`, import.meta.url), 'utf8'));
  }
  const wrap = (sql, params = []) => ({
    bind: (...p) => wrap(sql, p),
    first: async () => sqlite.prepare(sql).get(...params) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...params) }),
    run: async () => { sqlite.prepare(sql).run(...params); return { success: true }; },
    _sql: sql, _params: params,
  });
  return { sqlite, prepare: (sql) => wrap(sql), batch: async (stmts) => { for (const s of stmts) sqlite.prepare(s._sql).run(...s._params); } };
}
const req = (path, method = 'GET', body, cookie) => new Request(`https://attendix.example.com${path}`, {
  method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
  body: body ? JSON.stringify(body) : undefined,
});

test('registration with NBTE institution + curriculum courses creates real enrollments', async () => {
  const db = makeDb();
  const e = { DB: db, SESSION_SECRET: 'test-secret' };
  let res = await handleApi(req('/api/organisations', 'POST', {
    name: 'Federal Polytechnic Ukana', type: 'institution',
    admin: { name: 'Admin', email: 'admin@example.com', password: 'secret-pass' },
  }), e);
  assert.equal(res.status, 201);
  const invite = (await res.json()).organisation.invite_code;

  const payload = {
    name: 'Ada Student', externalId: 'ND/CS/001',
    institutionName: 'Federal Polytechnic, Ukana', institutionType: 'Polytechnic',
    institutionRegulator: 'NBTE', nbteInstitutionId: '100253',
    departmentName: 'Computer Science', programme: 'ND Computer Science',
    yearOfStudy: 'ND1', sessionYear: '2026/2027', semester: 'First',
    curriculumCourses: [
      { code: 'COM 111', title: 'Introduction to Computing', creditUnits: 3, source: 'NBTE curriculum' },
      { code: 'COM 113', title: 'Introduction to Programming', creditUnits: 4, source: 'NBTE curriculum' },
    ],
  };
  res = await handleApi(req(`/api/public/organisations/${invite}/register`, 'POST', payload), e);
  assert.equal(res.status, 201);
  assert.equal((await res.json()).curriculumEnrolled, 2);

  const member = db.sqlite.prepare('SELECT * FROM members WHERE external_id=?').get('ND/CS/001');
  assert.equal(member.institution_name, 'Federal Polytechnic, Ukana');
  assert.equal(member.institution_regulator, 'NBTE');
  assert.equal(member.programme, 'ND Computer Science');
  assert.equal(member.year_of_study, 'ND1');

  const courses = db.sqlite.prepare('SELECT * FROM courses ORDER BY course_code').all();
  assert.equal(courses.length, 2);
  assert.equal(courses[0].course_code, 'COM 111');
  assert.equal(courses[0].source, 'NBTE curriculum');
  assert.equal(courses[0].credit_units, 3);
  const enrollments = db.sqlite.prepare('SELECT COUNT(*) n FROM enrollments WHERE member_id=?').get(member.id);
  assert.equal(enrollments.n, 2);

  // Second student, same curriculum: courses are reused, not duplicated.
  res = await handleApi(req(`/api/public/organisations/${invite}/register`, 'POST',
    { ...payload, name: 'Bala Student', externalId: 'ND/CS/002' }), e);
  assert.equal(res.status, 201);
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) n FROM courses').get().n, 2);
});
