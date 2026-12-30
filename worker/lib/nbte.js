// NBTE / NUC registration helpers — pure functions shared by the Workers API,
// the frontend registration flow and tests.
//
// Institutions come from two regulators:
//  - NBTE (National Board for Technical Education): polytechnics and other
//    technical institutions, ND/HND and related awards.
//  - NUC (National Universities Commission): universities, degree programmes.
// Level options depend on the programme the student chooses.

export const AWARD_PREFIXES = [
  'HND', 'ND', 'NID', 'HID', 'NVC', 'ANTC', 'ANBC', 'P-HND', 'PGD',
];

/** "HND Software and Web Development" -> { award: 'HND', discipline: 'Software and Web Development' } */
export function splitProgrammeName(name = '') {
  const clean = String(name).replace(/\s+/g, ' ').trim();
  for (const award of AWARD_PREFIXES) {
    if (clean.toUpperCase().startsWith(`${award} `)) {
      return { award, discipline: clean.slice(award.length + 1).trim() };
    }
  }
  const degree = clean.match(/^(B\.?\s?(?:Sc|Eng|Tech|A|Ed|Pharm|NSc)|LL\.?B|MBBS|BDS|DVM|B\.?Agric|B\.?F\.?A|B\.?Mus)\.?\s+(.+)$/i);
  if (degree) return { award: degree[1].replace(/\s+/g, ''), discipline: degree[2].trim() };
  return { award: null, discipline: clean };
}

/** Department a programme belongs to: discipline without option suffix. */
export function departmentOf(programmeName = '') {
  const { discipline } = splitProgrammeName(programmeName);
  return discipline
    .replace(/\s*\((?:[^)]*option[^)]*)\)\s*$/i, '')
    .replace(/\s*\(SLT\)\s*/i, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Group an institution's accredited programmes into departments.
 * programmes: [{ name, accreditation, validUntil, status }]
 * Returns [{ department, programmes: [...] }] sorted, active first.
 */
export function groupProgrammesByDepartment(programmes = []) {
  const byDept = new Map();
  for (const p of programmes) {
    if (!p?.name || /^institutional administration$/i.test(p.name)) continue;
    const dept = departmentOf(p.name);
    if (!byDept.has(dept)) byDept.set(dept, []);
    byDept.get(dept).push({ ...p, ...splitProgrammeName(p.name) });
  }
  return [...byDept.entries()]
    .map(([department, progs]) => ({
      department,
      programmes: progs.sort((a, b) =>
        (a.status === 'Active' ? 0 : 1) - (b.status === 'Active' ? 0 : 1)
        || a.name.localeCompare(b.name)),
    }))
    .sort((a, b) => a.department.localeCompare(b.department));
}

/**
 * Level options depend on what the student chooses:
 *  ND -> ND1, ND2 · HND -> HND1, HND2 · degree -> 100..500 level ·
 *  other awards -> Year 1..3 (honest generic fallback).
 */
export function levelsForProgramme(programmeName = '', institutionType = '') {
  const { award } = splitProgrammeName(programmeName);
  if (award === 'ND') return ['ND1', 'ND2'];
  if (award === 'HND' || award === 'P-HND') return ['HND1', 'HND2'];
  if (award === 'NID') return ['NID1', 'NID2'];
  if (award === 'HID') return ['HID1', 'HID2'];
  if (/university/i.test(institutionType) || (award && /^(B|LL|MBBS|DVM)/i.test(award))) {
    return ['100 Level', '200 Level', '300 Level', '400 Level', '500 Level'];
  }
  return ['Year 1', 'Year 2', 'Year 3'];
}

/** Academic sessions around the current year, newest first. */
export function sessionOptions(now = new Date()) {
  const year = now.getFullYear();
  const sessions = [];
  for (let start = year + 1; start >= year - 6; start--) {
    sessions.push(`${start}/${start + 1}`);
  }
  return sessions;
}

/** Search the combined institution index (NBTE compact rows + universities). */
export function searchInstitutions(index = [], query = '', limit = 30) {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  const terms = q.split(/\s+/);
  const scored = [];
  for (const inst of index) {
    const haystack = `${inst.n} ${inst.s ?? ''} ${inst.t ?? ''}`.toLowerCase();
    if (!terms.every((t) => haystack.includes(t))) continue;
    let score = 0;
    if (inst.n.toLowerCase().startsWith(q)) score += 3;
    if (/polytechnic|university/i.test(inst.t ?? '')) score += 1;
    scored.push({ inst, score });
  }
  return scored.sort((a, b) => b.score - a.score || a.inst.n.localeCompare(b.inst.n))
    .slice(0, limit).map((s) => s.inst);
}

/**
 * Institution-scoped curriculum uploads. Some courses were supplied by one
 * institution for itself only (Federal Polytechnic, Ukana, NBTE 100253 —
 * the ND Renewable Energy Technology list and six ND Public Administration
 * additions, uploaded 2026-12-30). They must never be offered to other
 * institutions. Generic NBTE curriculum stays available to everyone.
 * The same scope is recorded in public/data/nbte/curriculum.json
 * (institutionScope on the entry / individual courses); this registry lets
 * the Workers API enforce it server-side. Keep the two in step (tests do).
 */
export const UKANA_SCOPE = {
  regulator: 'NBTE', profileCode: '100253',
  institutionName: 'Federal Polytechnic, Ukana',
};
export const INSTITUTION_SCOPED_UPLOADS = [
  { programme: 'ND Renewable Energy Technology', scope: UKANA_SCOPE, courses: '*' },
  {
    programme: 'ND Public Administration', scope: UKANA_SCOPE,
    courses: [
      { level: 'ND1', semester: 'First', code: 'CEM 114' },
      { level: 'ND1', semester: 'First', code: 'LIB 111' },
      { level: 'ND1', semester: 'First', code: 'GNS 111' },
      { level: 'ND1', semester: 'Second', code: 'GNS 121' },
      { level: 'ND2', semester: 'First', code: 'MSQ 221' },
      { level: 'ND2', semester: 'Second', code: 'MSQ 222' },
    ],
  },
];

/** Normalise institution identity from the shapes used across the app. */
export function institutionIdentity(inst) {
  if (!inst) return null;
  const regulator = String(
    inst.regulator ?? inst.profile_regulator ?? inst.profileRegulator
    ?? inst.institution_regulator ?? inst.institutionRegulator ?? '',
  ).trim().toUpperCase();
  const profileCode = String(
    inst.profileCode ?? inst.profile_code ?? inst.id ?? inst.i
    ?? inst.nbte_institution_id ?? inst.nbteInstitutionId ?? '',
  ).trim().toLowerCase();
  const name = String(inst.institutionName ?? inst.institution_name ?? inst.name ?? inst.n ?? '')
    .replace(/\s+/g, ' ').trim().toLowerCase();
  if (!regulator && !profileCode && !name) return null;
  return { regulator, profileCode, name };
}

/** True when an institution may see institution-scoped curriculum. */
export function scopeAllows(scope, institution) {
  if (!scope) return true;
  const id = institutionIdentity(institution);
  if (!id) return false;
  if (scope.profileCode) {
    return id.profileCode === String(scope.profileCode).toLowerCase()
      && (!scope.regulator || !id.regulator
        || id.regulator === String(scope.regulator).toUpperCase());
  }
  return !!scope.institutionName
    && id.name === String(scope.institutionName).replace(/\s+/g, ' ').trim().toLowerCase();
}

/** Scope governing one uploaded course, or null when it is generic. */
export function uploadScopeFor(programmeName, level, semester, code) {
  const programme = String(programmeName ?? '').trim().toLowerCase();
  const courseCode = String(code ?? '').trim().toUpperCase();
  for (const upload of INSTITUTION_SCOPED_UPLOADS) {
    if (upload.programme.toLowerCase() !== programme) continue;
    if (upload.courses === '*') return upload.scope;
    if (upload.courses.some((c) => c.level === level && c.semester === semester
      && c.code === courseCode)) return upload.scope;
  }
  return null;
}

/**
 * Drop institution-scoped uploaded courses an organisation may not use.
 * Server-side guard for curriculumCourses submitted by clients.
 */
export function filterScopedCurriculumCourses(organisation, programmeName, level, semester, courses = []) {
  return (Array.isArray(courses) ? courses : []).filter((c) => {
    const scope = c?.institutionScope
      ?? uploadScopeFor(programmeName, level, semester, c?.code ?? c?.course_code);
    return scopeAllows(scope, organisation);
  });
}

/**
 * Curriculum courses for programme + level + semester.
 * curriculum: { programmes: { "ND Computer Science": { levels: { ND1: { First: [...] } } } } }
 * Institution-scoped uploads (entry- or course-level institutionScope) are
 * returned only for that institution; pass the selected institution /
 * organisation as `institution`. Without it, scoped courses are hidden.
 * Returns { courses, source } or null when not sourced (caller falls back
 * to organisation courses with honest labelling — never invent courses).
 */
export function curriculumCourses(curriculum, programmeName, level, semester, institution = null) {
  if (!curriculum?.programmes || !programmeName) return null;
  const entry = curriculum.programmes[programmeName]
    ?? Object.entries(curriculum.programmes)
      .find(([key]) => key.toLowerCase() === String(programmeName).toLowerCase())?.[1];
  if (!entry) return null;
  if (!scopeAllows(entry.institutionScope, institution)) return null;
  const courses = (entry.levels?.[level]?.[semester] ?? [])
    .filter((c) => scopeAllows(
      c.institutionScope ?? entry.institutionScope
        ?? uploadScopeFor(programmeName, level, semester, c.code),
      institution,
    ))
    .map((c) => (c.institutionScope || !entry.institutionScope
      ? c : { ...c, institutionScope: entry.institutionScope }));
  if (!courses.length) return null;
  return {
    courses,
    sourceTitle: entry.sourceTitle ?? programmeName,
    sourceUrl: entry.sourceUrl ?? null,
    institutionScope: entry.institutionScope ?? null,
  };
}

/** Institution profile code: NBTE register id, or stable NUC list id. */
export function normalizeProfileCode(code = '') {
  return String(code).trim().toLowerCase();
}
export function profileCodeOf(inst) {
  return String(inst?.id ?? inst?.i ?? '').trim();
}
export function findInstitutionByProfileCode(index = [], regulator, code) {
  const wanted = normalizeProfileCode(code);
  if (!wanted) return null;
  return index.find((inst) =>
    (!regulator || inst.regulator === regulator)
    && normalizeProfileCode(profileCodeOf(inst)) === wanted) ?? null;
}

/** Merge NBTE/NUC breakdown departments with existing org departments. */
export function mergeDepartmentOptions(breakdown = [], orgDepartments = []) {
  const byName = new Map();
  for (const d of breakdown) {
    const name = typeof d === 'string' ? d : d?.department;
    if (!name) continue;
    byName.set(name.toLowerCase(), {
      name, programmes: d?.programmes ?? [], programmeCount: d?.programmes?.length ?? 0,
      source: 'regulator', orgId: null,
    });
  }
  for (const d of orgDepartments) {
    const name = typeof d === 'string' ? d : d?.name;
    if (!name) continue;
    const existing = byName.get(name.toLowerCase());
    if (existing) { existing.orgId = d?.id ?? null; existing.source = 'both'; }
    else byName.set(name.toLowerCase(), {
      name, programmes: [], programmeCount: 0, source: 'organisation', orgId: d?.id ?? null,
    });
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Course code and title together: "COM 111 — Introduction to Computing". */
export function courseDisplayLabel(course = {}) {
  const code = String(course.course_code ?? course.code ?? '').trim();
  const name = String(course.course_name ?? course.title ?? course.name ?? '').trim();
  if (!code) return name;
  if (!name) return code;
  if (name.toLowerCase().startsWith(code.toLowerCase())) {
    return name.replace(new RegExp(`^${code.replace(/[.*+?^${'{}'}()|[\\]\\\\]/g, '\\$&')}\\s*[—-]?\\s*`, 'i'), `${code} — `);
  }
  return `${code} — ${name}`;
}
