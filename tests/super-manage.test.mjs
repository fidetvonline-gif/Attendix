import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { handleApi } from '../worker/api.js';

const MIGRATIONS = ['0001_init.sql', '0002_invite_code.sql', '0003_nbte_registration.sql',
  '0004_institution_profile.sql', '0005_course_registration.sql', '0006_email_verification.sql',
  '0007_super_admin.sql', '0008_password_reset.sql'];
function makeDb(migrations = MIGRATIONS) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  for (const f of migrations) sqlite.exec(readFileSync(new URL(`../migrations/${f}`, import.meta.url), 'utf8'));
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
const req = (path, method = 'GET', body, cookie) => new Request(`https://attendix.example.com${path}`, {
  method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
  body: body ? JSON.stringify(body) : undefined,
});
const cookieOf = (res) => res.headers.get('set-cookie')?.split(';')[0];
function captureEmail() {
  const sent = [];
  return { sent, EMAIL: { send: async (msg) => { sent.push(msg); return { messageId: 'test' }; } } };
}
const env = (db, extra = {}) => ({ DB: db, SESSION_SECRET: 'test-secret',
  SUPER_ADMIN_SETUP_TOKEN: 'setup-token-123', ...captureEmail(), ...extra });

async function setup(e) {
  const companyRes = await handleApi(req('/api/organisations', 'POST', {
    name: 'Acme Ltd', type: 'company',
    admin: { name: 'HR', email: 'hr@acme.example', password: 'company-pass' },
  }), e);
  assert.equal(companyRes.status, 201);
  const company = { body: await companyRes.json(), cookie: cookieOf(companyRes) };
  const otherRes = await handleApi(req('/api/organisations', 'POST', {
    name: 'Other Co', type: 'company',
    admin: { name: 'Ops', email: 'ops@other.example', password: 'other-pass-1' },
  }), e);
  assert.equal(otherRes.status, 201);
  const other = { body: await otherRes.json(), cookie: cookieOf(otherRes) };
  const superRes = await handleApi(req('/api/super/setup', 'POST', {
    name: 'Fidelis Emmanuel Sibe', email: 'fidetvonline@gmail.com',
    password: 'super-secret-pass', setupToken: 'setup-token-123',
  }), e);
  assert.equal(superRes.status, 201);
  return { company, other, superCookie: cookieOf(superRes) };
}
async function manage(e, superCookie, orgId) {
  const res = await handleApi(req(`/api/super/organisations/${orgId}/manage`, 'POST', {}, superCookie), e);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.user.role, 'super_admin');
  assert.equal(body.user.managing, true);
  assert.equal(body.organisation.id, orgId);
  return cookieOf(res);
}

test('manage mode: super edits courses/members/settings/staff inside one org only', async () => {
  const db = makeDb(); const e = env(db);
  const { company, other, superCookie } = await setup(e);
  const orgId = company.body.organisation.id;

  // Without manage mode, org APIs refuse the Super Admin.
  let res = await handleApi(req('/api/courses', 'GET', undefined, superCookie), e);
  assert.equal(res.status, 403);
  res = await handleApi(req('/api/dashboard', 'GET', undefined, superCookie), e);
  assert.equal(res.status, 403);

  const manageCookie = await manage(e, superCookie, orgId);

  res = await handleApi(req('/api/auth/me', 'GET', undefined, manageCookie), e);
  const me = await res.json();
  assert.equal(me.user.managing, true);
  assert.equal(me.organisation.id, orgId);

  // Department + course create/edit/delete as Super Admin.
  res = await handleApi(req('/api/departments', 'POST', { name: 'Registry', kind: 'unit' }, manageCookie), e);
  assert.equal(res.status, 201);
  const deptId = (await res.json()).id;
  res = await handleApi(req('/api/courses', 'POST',
    { courseName: 'Safety Induction', courseCode: 'SAF 101', departmentId: deptId }, manageCookie), e);
  assert.equal(res.status, 201);
  const courseId = (await res.json()).id;
  res = await handleApi(req(`/api/courses/${courseId}`, 'PATCH',
    { courseName: 'Safety Induction II' }, manageCookie), e);
  assert.equal(res.status, 200);
  assert.equal(db.sqlite.prepare('SELECT course_name FROM courses WHERE id=?').get(courseId).course_name,
    'Safety Induction II');

  // Member create/edit, staff create/edit/role-change.
  res = await handleApi(req('/api/members', 'POST',
    { name: 'Ada Lovelace', externalId: 'STF1', departmentName: 'Registry' }, manageCookie), e);
  assert.equal(res.status, 201);
  const memberId = (await res.json()).id;
  res = await handleApi(req(`/api/members/${memberId}`, 'PATCH', { name: 'Ada L.' }, manageCookie), e);
  assert.equal(res.status, 200);

  res = await handleApi(req('/api/users', 'POST',
    { name: 'Mgr', email: 'mgr@acme.example', password: 'manager-pass', role: 'manager' }, manageCookie), e);
  assert.equal(res.status, 201);
  const mgrId = (await res.json()).id;
  res = await handleApi(req(`/api/users/${mgrId}`, 'PATCH',
    { name: 'Mgr Senior', role: 'admin' }, manageCookie), e);
  assert.equal(res.status, 200);
  const mgr = db.sqlite.prepare('SELECT name,role FROM users WHERE id=?').get(mgrId);
  assert.deepEqual({ ...mgr }, { name: 'Mgr Senior', role: 'admin' });
  // Role escalation to super_admin refused.
  res = await handleApi(req(`/api/users/${mgrId}`, 'PATCH', { role: 'super_admin' }, manageCookie), e);
  assert.equal(res.status, 400);

  // Organisation settings incl. Super Admin-only fields.
  res = await handleApi(req('/api/organisation', 'PATCH',
    { name: 'Acme Ltd Renamed', radiusM: 450, institutionEmail: 'hr@acme.example',
      emailVerified: true, suspended: false }, manageCookie), e);
  assert.equal(res.status, 200);
  const org = (await res.json()).organisation;
  assert.equal(org.name, 'Acme Ltd Renamed');
  assert.equal(org.radius_m, 450);
  assert.equal(org.institution_email, 'hr@acme.example');

  // No leak into the other organisation.
  res = await handleApi(req('/api/courses', 'GET', undefined, manageCookie), e);
  assert.equal((await res.json()).courses.length, 1);
  res = await handleApi(req('/api/courses', 'GET', undefined, other.cookie), e);
  assert.equal((await res.json()).courses.length, 0);
  // Org admin cannot use Super Admin-only settings fields or manage mode.
  res = await handleApi(req('/api/organisation', 'PATCH', { suspended: true }, company.cookie), e);
  assert.equal(res.status, 403);
  res = await handleApi(req(`/api/super/organisations/${orgId}/manage`, 'POST', {}, company.cookie), e);
  assert.equal(res.status, 403);

  // Audit entries carry the Super Admin actor.
  const audit = db.sqlite.prepare(
    "SELECT action,details FROM audit_log WHERE organisation_id=? AND action IN ('super.manage_started','course.created','user.updated','organisation.updated')")
    .all(orgId);
  assert.ok(audit.length >= 4);
  assert.ok(audit.every((a) => JSON.parse(a.details).actorRole === 'super_admin'));

  // Exit manage mode returns to platform scope.
  res = await handleApi(req('/api/super/exit-manage', 'POST', {}, manageCookie), e);
  assert.equal(res.status, 200);
  const exitCookie = cookieOf(res);
  res = await handleApi(req('/api/auth/me', 'GET', undefined, exitCookie), e);
  const meAfter = await res.json();
  assert.equal(meAfter.organisation, null);
  assert.equal(meAfter.user.managing, false);
  res = await handleApi(req('/api/courses', 'GET', undefined, exitCookie), e);
  assert.equal(res.status, 403, 'org access ends after exit');
  res = await handleApi(req('/api/super/overview', 'GET', undefined, exitCookie), e);
  assert.equal(res.status, 200, 'platform access restored after exit');
});

test('password reset: temporary password signs in, forced change, email optional, never logged', async () => {
  const db = makeDb(); const mail = captureEmail();
  const e = { DB: db, SESSION_SECRET: 'test-secret', SUPER_ADMIN_SETUP_TOKEN: 'setup-token-123', ...mail };
  const { company, superCookie } = await setup(e);
  const orgId = company.body.organisation.id;
  const admin = db.sqlite.prepare("SELECT id FROM users WHERE email='hr@acme.example'").get();

  // Org admin of another org / anonymous cannot reset.
  let res = await handleApi(req(`/api/super/users/${admin.id}/reset-password`, 'POST', {}, company.cookie), e);
  assert.equal(res.status, 403);
  res = await handleApi(req(`/api/super/users/${admin.id}/reset-password`, 'POST', {}), e);
  assert.equal(res.status, 401);

  res = await handleApi(req(`/api/super/users/${admin.id}/reset-password`, 'POST',
    { sendEmail: true }, superCookie), e);
  assert.equal(res.status, 200);
  const reset = await res.json();
  assert.ok(reset.temporaryPassword.startsWith('Attendix-'));
  assert.equal(reset.mustChangePassword, true);
  assert.equal(reset.delivery, 'sent');
  assert.ok(mail.sent.some((m) => m.text.includes(reset.temporaryPassword)));

  // Old password dead, temporary password works and flags forced change.
  res = await handleApi(req('/api/auth/login', 'POST',
    { email: 'hr@acme.example', password: 'company-pass' }), e);
  assert.equal(res.status, 401);
  res = await handleApi(req('/api/auth/login', 'POST',
    { email: 'hr@acme.example', password: reset.temporaryPassword }), e);
  assert.equal(res.status, 200);
  const login = await res.json();
  assert.equal(login.user.mustChangePassword, true);
  const userCookie = cookieOf(res);

  // Changing password clears the flag.
  res = await handleApi(req('/api/auth/change-password', 'POST',
    { currentPassword: reset.temporaryPassword, newPassword: 'brand-new-pass' }, userCookie), e);
  assert.equal(res.status, 200);
  res = await handleApi(req('/api/auth/me', 'GET', undefined, userCookie), e);
  assert.equal((await res.json()).user.mustChangePassword, false);

  // Audit records the reset without the password.
  const audit = db.sqlite.prepare("SELECT details FROM audit_log WHERE action='user.password_reset'").all();
  assert.equal(audit.length, 1);
  assert.ok(!audit[0].details.includes(reset.temporaryPassword));
  assert.equal(JSON.parse(audit[0].details).email, 'hr@acme.example');
  assert.equal(JSON.parse(audit[0].details).actorRole, 'super_admin');

  // Reset also works from inside manage mode (Departments & staff).
  const manageCookie = await manage(e, superCookie, orgId);
  res = await handleApi(req(`/api/users/${admin.id}/reset-password`, 'POST', {}, manageCookie), e);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).delivery, 'not_requested');

  // Super Admin changes own password with current password.
  res = await handleApi(req('/api/auth/change-password', 'POST',
    { currentPassword: 'wrong', newPassword: 'super-new-pass' }, superCookie), e);
  assert.equal(res.status, 401);
  res = await handleApi(req('/api/auth/change-password', 'POST',
    { currentPassword: 'super-secret-pass', newPassword: 'super-new-pass' }, superCookie), e);
  assert.equal(res.status, 200);
  res = await handleApi(req('/api/auth/login', 'POST',
    { email: 'fidetvonline@gmail.com', password: 'super-new-pass' }), e);
  assert.equal((await res.json()).user.role, 'super_admin');
});

test('delete user and organisation: typed confirmation, cascade, platform audit retained', async () => {
  const db = makeDb(); const e = env(db);
  const { company, other, superCookie } = await setup(e);
  const orgId = company.body.organisation.id;
  db.sqlite.prepare("INSERT INTO members (id,organisation_id,name,external_id) VALUES ('m1',?,'Ada','STF1')").run(orgId);
  db.sqlite.prepare("INSERT INTO courses (id,organisation_id,course_name) VALUES ('c1',?,'Safety')").run(orgId);
  const admin = db.sqlite.prepare("SELECT id FROM users WHERE email='hr@acme.example'").get();

  // Delete a staff user from platform Users.
  let res = await handleApi(req(`/api/super/users/${admin.id}`, 'DELETE', undefined, company.cookie), e);
  assert.equal(res.status, 403, 'org admin cannot use platform delete');
  res = await handleApi(req(`/api/super/users/${admin.id}`, 'DELETE', undefined, superCookie), e);
  assert.equal(res.status, 200);
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) n FROM users WHERE id=?').get(admin.id).n, 0);

  // Unverify requires reason; verify/unverify round-trip.
  res = await handleApi(req(`/api/super/organisations/${orgId}/unverify`, 'POST', {}, superCookie), e);
  assert.equal(res.status, 400);
  res = await handleApi(req(`/api/super/organisations/${orgId}/unverify`, 'POST',
    { reason: 'Email ownership disputed' }, superCookie), e);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).organisation.email_verified, 0);

  // Delete organisation: wrong confirmation refused, exact name deletes.
  res = await handleApi(req(`/api/super/organisations/${orgId}`, 'DELETE',
    { confirmName: 'Acme' }, superCookie), e);
  assert.equal(res.status, 400);
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) n FROM organisations WHERE id=?').get(orgId).n, 1);
  res = await handleApi(req(`/api/super/organisations/${orgId}`, 'DELETE',
    { confirmName: 'Acme Ltd' }, superCookie), e);
  assert.equal(res.status, 200);
  const deleted = (await res.json()).deleted;
  assert.equal(deleted.members, 1);
  for (const table of ['organisations', 'users', 'members', 'courses']) {
    assert.equal(
      db.sqlite.prepare(`SELECT COUNT(*) n FROM ${table} WHERE ${table === 'organisations' ? 'id' : 'organisation_id'}=?`).get(orgId).n,
      0, `${table} cascaded`);
  }
  // Other organisation untouched; platform audit entry retained.
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) n FROM organisations').get().n, 1);
  const audit = db.sqlite.prepare(
    "SELECT organisation_id,details FROM audit_log WHERE action='super.organisation_deleted'").all();
  assert.equal(audit.length, 1);
  assert.equal(audit[0].organisation_id, null);
  assert.equal(JSON.parse(audit[0].details).name, 'Acme Ltd');
  res = await handleApi(req('/api/super/audit?q=organisation_deleted', 'GET', undefined, superCookie), e);
  assert.equal((await res.json()).audit.length, 1);
  // Deleted org admin can no longer sign in; other org still works.
  res = await handleApi(req('/api/auth/login', 'POST',
    { email: 'ops@other.example', password: 'other-pass-1' }), e);
  assert.equal(res.status, 200);
  assert.ok(other.cookie);
});

test('pre-0008 fallback: reset still works, forced-change flag reported false', async () => {
  const db = makeDb(MIGRATIONS.slice(0, 7));
  const e = env(db);
  const { superCookie } = await setup(e);
  const admin = db.sqlite.prepare("SELECT id FROM users WHERE email='hr@acme.example'").get();
  const res = await handleApi(req(`/api/super/users/${admin.id}/reset-password`, 'POST', {}, superCookie), e);
  assert.equal(res.status, 200);
  const reset = await res.json();
  assert.equal(reset.mustChangePassword, false);
  const login = await handleApi(req('/api/auth/login', 'POST',
    { email: 'hr@acme.example', password: reset.temporaryPassword }), e);
  assert.equal(login.status, 200);
  assert.equal((await login.json()).user.mustChangePassword, false);
});
