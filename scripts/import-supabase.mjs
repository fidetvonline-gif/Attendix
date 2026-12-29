#!/usr/bin/env node
// Convert exported Supabase tables (CSV or JSON) into D1 import SQL.
// Usage:
//   node scripts/import-supabase.mjs <export-dir> <organisation-id> > import.sql
//   npx wrangler d1 execute attendix --remote --file=import.sql
// Expected files (any subset): students, classes, sessions, attendance,
// student_enrollments — as .csv or .json (array of row objects).
// IDs are preserved. Lecturer auth users are NOT imported (passwords never
// export); courses.lecturer_id is left null and reassigned after admin setup.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const [dir, organisationId] = process.argv.slice(2);
if (!dir || !organisationId) {
  console.error('Usage: node scripts/import-supabase.mjs <export-dir> <organisation-id>');
  process.exit(1);
}

function parseCsv(text) {
  const rows = [];
  let row = [], field = '', inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') inQuotes = false;
      else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const [headers, ...data] = rows.filter((r) => r.some((v) => v !== ''));
  return data.map((r) => Object.fromEntries(headers.map((h, i) => [h.trim(), r[i] ?? ''])));
}

function loadTable(name) {
  const jsonPath = join(dir, `${name}.json`);
  const csvPath = join(dir, `${name}.csv`);
  if (existsSync(jsonPath)) return JSON.parse(readFileSync(jsonPath, 'utf8'));
  if (existsSync(csvPath)) return parseCsv(readFileSync(csvPath, 'utf8'));
  return [];
}

const q = (v) => {
  if (v === null || v === undefined || v === '') return 'NULL';
  if (typeof v === 'number') return String(v);
  if (typeof v === 'boolean') return v ? '1' : '0';
  return `'${String(v).replace(/'/g, "''")}'`;
};
const insert = (table, cols, values) =>
  `INSERT OR IGNORE INTO ${table} (${cols.join(',')}) VALUES (${values.map(q).join(',')});`;

const out = ['-- Attendix Supabase -> D1 import (generated)', 'PRAGMA foreign_keys = OFF;'];

for (const s of loadTable('students')) {
  out.push(insert('members',
    ['id', 'organisation_id', 'name', 'external_id', 'department_name', 'programme',
     'year_of_study', 'session_year', 'semester', 'semester_year', 'credential_id', 'created_at'],
    [s.id, organisationId, s.name, s.matric_no, s.department, s.programme,
     s.year_of_study, s.session_year, s.semester, s.semester_year, s.credential_id, s.created_at]));
}
for (const c of loadTable('classes')) {
  out.push(insert('courses',
    ['id', 'organisation_id', 'course_name', 'department_name', 'session_year', 'semester',
     'programme', 'year_of_study', 'session_year_start', 'session_year_end', 'created_at'],
    [c.id, organisationId, c.course_name, c.department, c.session_year, c.semester,
     c.programme, c.year_of_study, c.session_year_start, c.session_year_end, c.created_at]));
}
for (const e of loadTable('student_enrollments')) {
  out.push(insert('enrollments', ['id', 'member_id', 'course_id', 'created_at'],
    [e.id, e.student_id, e.class_id, e.created_at]));
}
for (const s of loadTable('sessions')) {
  out.push(insert('sessions',
    ['id', 'organisation_id', 'course_id', 'start_time', 'end_time', 'is_active',
     'latitude', 'longitude', 'location_accuracy', 'radius_m', 'created_at'],
    [s.id, organisationId, s.class_id, s.start_time, s.end_time,
     s.is_active === true || s.is_active === 'true' || s.is_active === 't' ? 1 : 0,
     s.latitude, s.longitude, s.location_accuracy, 300, s.created_at]));
}
for (const a of loadTable('attendance')) {
  const status = ['verified', 'flagged', 'blocked', 'manual'].includes(a.status)
    ? a.status : (a.is_manual_override ? 'manual' : 'verified');
  out.push(insert('attendance',
    ['id', 'organisation_id', 'session_id', 'member_id', 'kind', 'status', 'timestamp',
     'latitude', 'longitude', 'location_accuracy', 'is_manual_override',
     'override_reason', 'override_note', 'created_at'],
    [a.id, organisationId, a.session_id, a.student_id, 'session', status, a.timestamp,
     a.latitude, a.longitude, a.location_accuracy,
     a.is_manual_override === true || a.is_manual_override === 'true' || a.is_manual_override === 't' ? 1 : 0,
     a.override_reason, a.override_note, a.created_at]));
}
out.push('PRAGMA foreign_keys = ON;');
console.log(out.join('\n'));
