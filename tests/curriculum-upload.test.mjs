import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  curriculumCourses, filterScopedCurriculumCourses,
  INSTITUTION_SCOPED_UPLOADS, UKANA_SCOPE,
} from '../worker/lib/nbte.js';

const curriculum = JSON.parse(readFileSync(new URL('../public/data/nbte/curriculum.json', import.meta.url)));
const ukana = { regulator: 'NBTE', id: '100253', n: 'Federal Polytechnic, Ukana' };
const ukanaOrg = { profile_regulator: 'NBTE', profile_code: '100253', name: 'Federal Polytechnic, Ukana' };
const other = { regulator: 'NBTE', id: '100001', n: 'Another Polytechnic' };
const otherOrg = { profile_regulator: 'NBTE', profile_code: '100001', name: 'Another Polytechnic' };

test('uploaded courses are Federal Polytechnic Ukana only', () => {
  const pad = curriculum.programmes['ND Public Administration'];
  assert.equal(pad.courseCount, 46);
  const ret = curriculum.programmes['ND Renewable Energy Technology'];
  assert.equal(ret.courseCount, 38);
  assert.deepEqual(ret.institutionScope, UKANA_SCOPE);

  // Ukana sees everything uploaded, in its department/level/semester.
  assert.ok(curriculumCourses(curriculum, 'ND Public Administration', 'ND1', 'First', ukana)
    .courses.some((c) => c.code === 'LIB 111'));
  assert.ok(curriculumCourses(curriculum, 'ND Public Administration', 'ND2', 'Second', ukanaOrg)
    .courses.some((c) => c.code === 'MSQ 222'));
  assert.ok(curriculumCourses(curriculum, 'ND Renewable Energy Technology', 'ND1', 'First', ukana)
    .courses.some((c) => c.code === 'RET 111'));
  assert.ok(curriculumCourses(curriculum, 'ND Renewable Energy Technology', 'ND2', 'Second', ukanaOrg)
    .courses.some((c) => c.code === 'RET 226'));

  // Other institutions (and no institution) never see the uploads:
  // Renewable programme is absent entirely, Public Administration keeps
  // only the generic NBTE courses.
  for (const inst of [other, otherOrg, null, undefined]) {
    assert.equal(
      curriculumCourses(curriculum, 'ND Renewable Energy Technology', 'ND1', 'First', inst), null);
    const padOther = curriculumCourses(curriculum, 'ND Public Administration', 'ND1', 'First', inst);
    assert.ok(padOther.courses.length > 0);
    assert.ok(!padOther.courses.some((c) => ['CEM 114', 'LIB 111', 'GNS 111'].includes(c.code)));
    const padOther2 = curriculumCourses(curriculum, 'ND Public Administration', 'ND2', 'Second', inst);
    assert.ok(!padOther2.courses.some((c) => c.code === 'MSQ 222'));
  }

  // Server-side guard drops scoped uploads submitted for another org,
  // keeps them for Ukana, and keeps generic courses for everyone.
  const submitted = [{ code: 'RET 111' }, { code: 'GNS 101' }];
  assert.deepEqual(
    filterScopedCurriculumCourses(otherOrg, 'ND Renewable Energy Technology', 'ND1', 'First', submitted)
      .map((c) => c.code), []);
  assert.equal(
    filterScopedCurriculumCourses(ukanaOrg, 'ND Renewable Energy Technology', 'ND1', 'First', submitted).length, 2);
  assert.deepEqual(
    filterScopedCurriculumCourses(otherOrg, 'ND Public Administration', 'ND1', 'First',
      [{ code: 'LIB 111' }, { code: 'PAD 111' }]).map((c) => c.code), ['PAD 111']);

  // Registry in code matches scope recorded in the data file.
  for (const upload of INSTITUTION_SCOPED_UPLOADS) {
    const entry = curriculum.programmes[upload.programme];
    if (upload.courses === '*') assert.deepEqual(entry.institutionScope, upload.scope);
    else {
      for (const c of upload.courses) {
        const course = entry.levels[c.level][c.semester].find((x) => x.code === c.code);
        assert.deepEqual(course.institutionScope, upload.scope, `${upload.programme} ${c.code}`);
      }
    }
  }

  for (const entry of [pad, ret]) {
    for (const level of Object.values(entry.levels)) {
      for (const courses of Object.values(level)) {
        assert.equal(new Set(courses.map((c) => c.code)).size, courses.length);
      }
    }
  }
});
