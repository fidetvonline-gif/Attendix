// Bulk course CSV import — shared by the staff UI (preview) and the
// Workers API (server-side re-validation) so both apply identical rules.
//
// Flow (institution interface): select department -> download template
// (department pre-filled) -> fill in Excel/Sheets -> upload -> preview
// with per-row validation -> import. The selected department applies to
// every row unless the row's own `department` column names another one,
// in which case that department is honoured (find-or-create server-side),
// so one file can cover several departments.
//
// Dedupe: by normalised course_code within the organisation. A row whose
// code already exists (in the file earlier, or as an existing course) is
// skipped, never overwritten.

export const COURSE_CSV_COLUMNS = [
  'department', 'course_code', 'course_title', 'credit_units',
  'level', 'semester', 'programme', 'session_year', 'lecturer_email',
];

export const MAX_BULK_COURSE_ROWS = 500;

const HEADER_ALIASES = {
  department: 'department', dept: 'department', department_name: 'department',
  course_code: 'course_code', code: 'course_code', coursecode: 'course_code',
  course_title: 'course_title', title: 'course_title', course_name: 'course_title',
  name: 'course_title', course: 'course_title',
  credit_units: 'credit_units', credit_unit: 'credit_units', units: 'credit_units',
  unit: 'credit_units', credit: 'credit_units',
  level: 'level', year_of_study: 'level', year: 'level', class: 'level',
  semester: 'semester', term: 'semester',
  programme: 'programme', program: 'programme',
  session_year: 'session_year', session: 'session_year', academic_session: 'session_year',
  lecturer_email: 'lecturer_email', lecturer: 'lecturer_email', email: 'lecturer_email',
};

export const normalizeCourseCode = (code) =>
  String(code ?? '').trim().toUpperCase().replace(/\s+/g, ' ');

const LEVELS = new Map();
for (const l of ['ND1', 'ND2', 'HND1', 'HND2']) LEVELS.set(l, l);
for (const n of [100, 200, 300, 400, 500]) {
  LEVELS.set(String(n), `${n} Level`);
  LEVELS.set(`${n}LEVEL`, `${n} Level`);
}
for (const n of [1, 2, 3, 4, 5]) {
  LEVELS.set(`YEAR${n}`, `Year ${n}`);
  LEVELS.set(`NCE${n}`, `NCE${n}`);
}

export function normalizeLevel(raw) {
  const key = String(raw ?? '').trim().toUpperCase().replace(/[\s_-]+/g, '');
  return LEVELS.get(key) ?? null;
}

export function normalizeSemester(raw) {
  const key = String(raw ?? '').trim().toLowerCase().replace(/[\s_-]+/g, ' ');
  if (['first', 'first semester', '1', '1st', 'semester 1', 'harmattan'].includes(key)) return 'First';
  if (['second', 'second semester', '2', '2nd', 'semester 2', 'rain'].includes(key)) return 'Second';
  return null;
}

/** Parse CSV text (quotes, embedded commas/newlines, CRLF, BOM) to rows of cells. */
export function parseCsv(text) {
  const src = String(text ?? '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      rows.push(row); row = [];
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => String(c).trim() !== ''));
}

/**
 * Parse a bulk-course CSV file into row objects.
 * Returns { rows, unknownColumns, error } — rows carry 1-based `rowNumber`
 * matching the spreadsheet line (header is line 1).
 */
export function parseCourseCsv(text) {
  const grid = parseCsv(text);
  if (!grid.length) return { rows: [], unknownColumns: [], error: 'The file is empty.' };
  const headers = grid[0].map((h) => String(h).trim().toLowerCase().replace(/[\s-]+/g, '_'));
  const mapped = headers.map((h) => HEADER_ALIASES[h] ?? null);
  const unknownColumns = headers.filter((h, i) => h && !mapped[i]);
  for (const required of ['course_code', 'course_title']) {
    if (!mapped.includes(required)) {
      return { rows: [], unknownColumns,
        error: `Missing required column "${required}". Download the template and keep its header row.` };
    }
  }
  const rows = grid.slice(1).map((cells, i) => {
    const row = { rowNumber: i + 2 };
    mapped.forEach((field, j) => { if (field) row[field] = String(cells[j] ?? '').trim(); });
    return row;
  });
  return { rows, unknownColumns, error: null };
}

const csvCell = (v) => {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Template CSV for a department: headers + 2 example rows, department pre-filled. */
export function buildCourseTemplate(departmentName) {
  const dept = String(departmentName ?? '').trim();
  const examples = [
    [dept, 'COM 111', 'Introduction to Computing', '3', 'ND1', 'First', 'ND Computer Science', '2026/2027', ''],
    [dept, 'COM 112', 'Introduction to Programming', '3', 'ND1', 'First', 'ND Computer Science', '2026/2027', ''],
  ];
  return [COURSE_CSV_COLUMNS.join(','),
    ...examples.map((r) => r.map(csvCell).join(','))].join('\n') + '\n';
}

export const courseTemplateFilename = (departmentName) =>
  `attendix-courses-${String(departmentName ?? 'department').trim().toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'department'}.csv`;

/**
 * Validate parsed rows. Options:
 *  - existingCodes: Set of normalised course codes already in the organisation
 *  - lecturerEmails: Set of lower-case staff emails (lecturer/admin) in the org,
 *    or null to skip the lecturer check
 *  - defaultDepartment: department applied when a row leaves it blank
 * Returns one result per row: { rowNumber, status: 'ready'|'duplicate'|'error',
 * errors: [], course: normalised fields when ready }.
 */
export function validateCourseRows(rows, { existingCodes = new Set(), lecturerEmails = null, defaultDepartment = '' } = {}) {
  const seenInFile = new Set();
  return rows.map((row) => {
    const errors = [];
    const code = normalizeCourseCode(row.course_code);
    const title = String(row.course_title ?? '').trim().replace(/\s+/g, ' ');
    if (!code) errors.push('Missing course_code');
    else if (code.length > 20) errors.push('course_code is too long (max 20 characters)');
    if (!title) errors.push('Missing course_title');

    let creditUnits = null;
    const unitsRaw = String(row.credit_units ?? '').trim();
    if (unitsRaw) {
      if (!/^\d+$/.test(unitsRaw) || +unitsRaw < 1 || +unitsRaw > 12) {
        errors.push('credit_units must be a whole number between 1 and 12');
      } else creditUnits = +unitsRaw;
    }

    let level = null;
    if (String(row.level ?? '').trim()) {
      level = normalizeLevel(row.level);
      if (!level) errors.push('level must be ND1, ND2, HND1, HND2, 100–500 Level, NCE1–NCE3 or Year 1–5');
    }

    let semester = null;
    if (String(row.semester ?? '').trim()) {
      semester = normalizeSemester(row.semester);
      if (!semester) errors.push('semester must be First or Second');
    }

    const sessionYear = String(row.session_year ?? '').trim() || null;
    if (sessionYear && !/^\d{4}(\/\d{4})?$/.test(sessionYear)) {
      errors.push('session_year must look like 2026/2027');
    }

    const lecturerEmail = String(row.lecturer_email ?? '').trim().toLowerCase() || null;
    if (lecturerEmail) {
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(lecturerEmail)) {
        errors.push('lecturer_email is not a valid email address');
      } else if (lecturerEmails && !lecturerEmails.has(lecturerEmail)) {
        errors.push(`No lecturer/admin account with email ${lecturerEmail} in this institution — add the staff account first or leave it blank`);
      }
    }

    const department = String(row.department ?? '').trim() || String(defaultDepartment ?? '').trim();
    if (!department) errors.push('Missing department — select a department or fill the department column');

    if (errors.length) return { rowNumber: row.rowNumber, status: 'error', errors, course: null, courseCode: code || null };

    if (seenInFile.has(code)) {
      return { rowNumber: row.rowNumber, status: 'duplicate', courseCode: code,
        errors: [`Duplicate course_code ${code} in this file`], course: null };
    }
    seenInFile.add(code);
    if (existingCodes.has(code)) {
      return { rowNumber: row.rowNumber, status: 'duplicate', courseCode: code,
        errors: [`Course ${code} already exists in this institution`], course: null };
    }

    return { rowNumber: row.rowNumber, status: 'ready', errors: [], courseCode: code, course: {
      courseCode: code,
      courseTitle: title,
      courseName: `${code} ${title}`,
      creditUnits,
      level,
      semester,
      programme: String(row.programme ?? '').trim() || null,
      sessionYear,
      department,
      lecturerEmail,
    } };
  });
}

/**
 * Normalised codes of existing course records, including legacy records
 * whose code only appears at the start of course_name ("COM 321 Web…").
 */
export function existingCourseCodes(courses) {
  const codes = new Set();
  for (const c of courses ?? []) {
    if (c.course_code) codes.add(normalizeCourseCode(c.course_code));
    const m = String(c.course_name ?? '').trim().match(/^([A-Za-z]{2,}\s?\d{2,4}[A-Za-z]?)\b/);
    if (m) codes.add(normalizeCourseCode(m[1]));
  }
  return codes;
}
