// NBTE / NUC registration helpers — pure functions shared by the Workers API,
// the frontend registration flow and tests.
//
// Institutions come from two regulators:
//  - NBTE (National Board for Technical Education): polytechnics and other
//    technical institutions, ND/HND and related awards.
//  - NUC (National Universities Commission): universities, degree programmes.
// Level options depend on the programme the student chooses.
//
// Schools only: the NBTE register also lists skills training centres,
// master craft persons and vocational enterprise institutions. Those are
// not schools and must never appear in institution search/pickers or be
// able to register an institution account. This shared filter is applied
// at data load AND inside search/profile-code lookup, so a future harvest
// stays filtered even if the raw dataset contains non-schools again.

export const SCHOOL_INSTITUTION_TYPES = [
  'Polytechnic',
  'College of Nursing',
  'College of Health Technology',
  'Allied Institution',
  'University',
];

export const NON_SCHOOL_INSTITUTION_TYPES = [
  'Skills Training Centre',
  'Master Craft Person',
  'Vocational Enterprise Institution',
];

export const SCHOOLS_ONLY_MESSAGE =
  'Only schools can register on Attendix — polytechnics, colleges of nursing, '
  + 'colleges of health technology, allied institutions and universities. '
  + 'Skills training centres, master craft persons and vocational enterprise '
  + 'institutions are not included.';

/** True for polytechnics, colleges, allied institutions and universities. */
export function isSchoolInstitution(inst) {
  if (!inst) return false;
  if (inst.regulator === 'NUC') return true;
  const type = String(inst.t ?? inst.type ?? '').trim();
  return SCHOOL_INSTITUTION_TYPES.includes(type);
}

export function filterSchoolInstitutions(index = []) {
  return index.filter(isSchoolInstitution);
}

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

/** Search the combined institution index (NBTE compact rows + universities).
 *  Schools only — non-school NBTE entries are always excluded. */
export function searchInstitutions(index = [], query = '', limit = 30) {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  const terms = q.split(/\s+/);
  const scored = [];
  for (const inst of index) {
    if (!isSchoolInstitution(inst)) continue;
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
 * Curriculum courses for programme + level + semester.
 * curriculum: { programmes: { "ND Computer Science": { levels: { ND1: { First: [...] } } } } }
 * Returns { courses, source } or null when not sourced (caller falls back
 * to organisation courses with honest labelling — never invent courses).
 */
export function curriculumCourses(curriculum, programmeName, level, semester) {
  if (!curriculum?.programmes || !programmeName) return null;
  const entry = curriculum.programmes[programmeName]
    ?? Object.entries(curriculum.programmes)
      .find(([key]) => key.toLowerCase() === String(programmeName).toLowerCase())?.[1];
  if (!entry) return null;
  const courses = entry.levels?.[level]?.[semester];
  if (!courses?.length) return null;
  return { courses, sourceTitle: entry.sourceTitle ?? programmeName, sourceUrl: entry.sourceUrl ?? null };
}

/** Institution profile code: NBTE register id, or stable NUC list id. */
export function normalizeProfileCode(code = '') {
  return String(code).trim().toLowerCase();
}
export function profileCodeOf(inst) {
  return String(inst?.id ?? inst?.i ?? '').trim();
}
/** School lookup by profile code; non-schools never resolve as schools. */
export function findInstitutionByProfileCode(index = [], regulator, code) {
  const wanted = normalizeProfileCode(code);
  if (!wanted) return null;
  return index.find((inst) =>
    isSchoolInstitution(inst)
    && (!regulator || inst.regulator === regulator)
    && normalizeProfileCode(profileCodeOf(inst)) === wanted) ?? null;
}

/**
 * Classify a profile code against the full (unfiltered) index so setup can
 * explain a skills-centre code instead of a silent "not found".
 * Returns { status: 'school' | 'non-school' | 'not-found', institution }.
 */
export function classifyProfileCode(index = [], regulator, code) {
  const wanted = normalizeProfileCode(code);
  if (!wanted) return { status: 'not-found', institution: null };
  const institution = index.find((inst) =>
    (!regulator || inst.regulator === regulator)
    && normalizeProfileCode(profileCodeOf(inst)) === wanted) ?? null;
  if (!institution) return { status: 'not-found', institution: null };
  return {
    status: isSchoolInstitution(institution) ? 'school' : 'non-school',
    institution,
  };
}

/** Clear setup/link error for a non-school profile code. */
export function nonSchoolProfileMessage(institution) {
  const type = institution?.t ?? institution?.type ?? 'non-school institution';
  const name = institution?.n ?? institution?.name;
  return `${name ? `${name} is listed by NBTE as a ${type}. ` : ''}${SCHOOLS_ONLY_MESSAGE}`;
}
