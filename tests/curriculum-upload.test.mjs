import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { curriculumCourses } from '../worker/lib/nbte.js';

const curriculum = JSON.parse(readFileSync(new URL('../public/data/nbte/curriculum.json', import.meta.url)));

test('uploaded ND Public Administration and Renewable Energy courses are in curriculum', () => {
  const pad = curriculum.programmes['ND Public Administration'];
  assert.equal(pad.courseCount, 46);
  assert.ok(curriculumCourses(curriculum, 'ND Public Administration', 'ND1', 'First').courses.some((c) => c.code === 'LIB 111'));
  assert.ok(curriculumCourses(curriculum, 'ND Public Administration', 'ND2', 'Second').courses.some((c) => c.code === 'MSQ 222'));
  const ret = curriculum.programmes['ND Renewable Energy Technology'];
  assert.equal(ret.courseCount, 38);
  assert.ok(curriculumCourses(curriculum, 'ND Renewable Energy Technology', 'ND1', 'First').courses.some((c) => c.code === 'RET 111'));
  assert.ok(curriculumCourses(curriculum, 'ND Renewable Energy Technology', 'ND2', 'Second').courses.some((c) => c.code === 'RET 226'));
  for (const entry of [pad, ret]) {
    for (const level of Object.values(entry.levels)) {
      for (const courses of Object.values(level)) {
        assert.equal(new Set(courses.map((c) => c.code)).size, courses.length);
      }
    }
  }
});
