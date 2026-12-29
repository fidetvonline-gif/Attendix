import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { handleApi } from '../worker/api.js';

const MIGRATIONS = ['0001_init.sql', '0002_invite_code.sql', '0003_nbte_registration.sql',
  '0004_institution_profile.sql', '0005_course_registration.sql', '0006_email_verification.sql',
  '0007_super_admin.sql'];
function makeDb(migrations = MIGRATIONS) {
  const sqlite = new DatabaseSync(':memory:');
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

async function createSuper(e, overrides = {}) {
  const res = await handleApi(req('/api/super/setup', 'POST', {
    name: 'Fidelis Emmanuel Sibe', email: 'fidetvonline@gmail.com',
    password: 'super-secret-pass', setupToken: 'setup-token-123', ...overrides,
  }), e);
  return res;
}
async function createCompany(e, name = 'Acme Ltd', email = 'hr@acme.example') {
  const res = await handleApi(req('/api/organisations', 'POST', {
    name, type: 'company', admin: { name: 'HR', email, password: 'company-pass' },
  }), e);
  assert.equal(res.status, 201);
  return { body: await res.json(), cookie: cookieOf(res) };
}
async function createInstitution(e) {
  const res = await handleApi(req('/api/organisations', 'POST', {
    name: 'Federal Polytechnic, Ukana', type: 'institution',
    profileCode: '100253', profileRegulator: 'NBTE',
    institutionName: 'Federal Polytechnic, Ukana', institutionType: 'Polytechnic',
    institutionState: 'Akwa Ibom', institutionOwnership: 'Federal',
    admin: { name: 'Admin', email: 'admin@fedpolyukana.edu.ng', password: 'institution-pass' },
  }), e);
  assert.equal(res.status, 201);
  return res.json();
}

test('super setup: token + owner email gated, one-time only', async () => {
  const db = makeDb(); const e = env(db);
  let res = await handleApi(req('/api/super/status'), e);
  assert.deepEqual(await res.json(), { setupAvailable: true, migrated: true });

  res = await createSuper(e, { setupToken: 'wrong' });
  assert.equal(res.status, 403);
  res = await createSuper(e, { email: 'someone@gmail.com' });
  assert.equal(res.status, 403);
  res = await createSuper(e, { password: 'short' });
  assert.equal(res.status, 400);
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) n FROM super_admins').get().n, 0);

  res = await createSuper(e);
  assert.equal(res.status, 201);
  const created = await res.json();
  assert.equal(created.user.role, 'super_admin');
  assert.equal(created.organisation, null);
  assert.ok(cookieOf(res));
  // Password stored hashed only.
  const row = db.sqlite.prepare('SELECT * FROM super_admins').get();
  assert.ok(row.password_hash.startsWith('pbkdf2$'));
  assert.ok(!row.password_hash.includes('super-secret-pass'));

  // One-time: second setup refused even with the token.
  res = await createSuper(e);
  assert.equal(res.status, 409);
  res = await handleApi(req('/api/super/status'), e);
  assert.equal((await res.json()).setupAvailable, false);
});

test('super sign-in by password; org admin same email still works', async () => {
  const db = makeDb(); const e = env(db);
  // Ukana-style org admin sharing the super admin email.
  const company = await createCompany(e, 'FideTV', 'fidetvonline@gmail.com');
  await createSuper(e);

  let res = await handleApi(req('/api/auth/login', 'POST',
    { email: 'fidetvonline@gmail.com', password: 'super-secret-pass' }), e);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).user.role, 'super_admin');
  const superCookie = cookieOf(res);

  res = await handleApi(req('/api/auth/me', 'GET', undefined, superCookie), e);
  const me = await res.json();
  assert.equal(me.user.role, 'super_admin');
  assert.equal(me.organisation, null);

  // Organisation password still opens the organisation account.
  res = await handleApi(req('/api/auth/login', 'POST',
    { email: 'fidetvonline@gmail.com', password: 'company-pass' }), e);
  assert.equal(res.status, 200);
  const orgLogin = await res.json();
  assert.equal(orgLogin.user.role, 'admin');
  assert.equal(orgLogin.organisation.id, company.body.organisation.id);
});

test('role guards: org admin and anonymous cannot use super endpoints; staff creation cannot grant super_admin', async () => {
  const db = makeDb(); const e = env(db);
  const company = await createCompany(e);
  await createSuper(e);

  let res = await handleApi(req('/api/super/overview'), e);
  assert.equal(res.status, 401);
  res = await handleApi(req('/api/super/overview', 'GET', undefined, company.cookie), e);
  assert.equal(res.status, 403);
  res = await handleApi(req('/api/super/organisations', 'GET', undefined, company.cookie), e);
  assert.equal(res.status, 403);

  res = await handleApi(req('/api/users', 'POST',
    { name: 'Evil', email: 'evil@acme.example', password: 'evil-pass-1', role: 'super_admin' },
    company.cookie), e);
  assert.equal(res.status, 400);
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) n FROM users WHERE role='super_admin'").get().n, 0);
});

test('overview counts, organisations list/detail, users, health', async () => {
  const db = makeDb(); const e = env(db);
  const company = await createCompany(e);
  const institution = await createInstitution(e);
  const superRes = await createSuper(e);
  const superCookie = cookieOf(superRes);
  const orgId = company.body.organisation.id;
  db.sqlite.prepare("INSERT INTO members (id,organisation_id,name,external_id) VALUES ('m1',?,'Ada','STF1')").run(orgId);
  db.sqlite.prepare("INSERT INTO attendance (id,organisation_id,member_id,kind,status) VALUES ('a1',?,'m1','clock_in','flagged')").run(orgId);
  db.sqlite.prepare("INSERT INTO attendance (id,organisation_id,member_id,kind,status,timestamp) VALUES ('a2',?,'m1','clock_in','blocked',datetime('now','-2 days'))").run(orgId);

  let res = await handleApi(req('/api/super/overview', 'GET', undefined, superCookie), e);
  assert.equal(res.status, 200);
  const { overview } = await res.json();
  assert.equal(overview.organisations.total, 2);
  assert.equal(overview.organisations.institution, 1);
  assert.equal(overview.organisations.company, 1);
  assert.equal(overview.organisations.pendingVerification, 1);
  assert.equal(overview.organisations.suspended, 0);
  assert.equal(overview.users, 2);
  assert.equal(overview.employees, 1);
  assert.equal(overview.attendance.total, 2);
  assert.equal(overview.attendance.today, 1);
  assert.equal(overview.attendance.flagged, 1);
  assert.equal(overview.attendance.blocked, 1);
  assert.equal(overview.emailProvider, 'cloudflare');

  res = await handleApi(req('/api/super/organisations?status=pending', 'GET', undefined, superCookie), e);
  const pending = (await res.json()).organisations;
  assert.equal(pending.length, 1);
  assert.equal(pending[0].id, institution.organisation.id);
  assert.equal(pending[0].profile_code, '100253');

  res = await handleApi(req(`/api/super/organisations/${orgId}`, 'GET', undefined, superCookie), e);
  const detail = await res.json();
  assert.equal(detail.counts.members, 1);
  assert.equal(detail.counts.flagged, 1);
  assert.equal(detail.users.length, 1);
  assert.ok(detail.recentAudit.length >= 1);

  res = await handleApi(req('/api/super/users?q=hr@acme', 'GET', undefined, superCookie), e);
  const users = (await res.json()).users;
  assert.equal(users.length, 1);
  assert.equal(users[0].organisation_name, 'Acme Ltd');

  res = await handleApi(req('/api/super/health', 'GET', undefined, superCookie), e);
  const { health } = await res.json();
  assert.equal(health.superAdmins, 1);
  assert.equal(health.counts.organisations, 2);
});

test('suspend blocks sign-in, activate restores; manual verify + resend; cross-org audit', async () => {
  const db = makeDb(); const mail = captureEmail();
  const e = { DB: db, SESSION_SECRET: 'test-secret', SUPER_ADMIN_SETUP_TOKEN: 'setup-token-123', ...mail };
  const company = await createCompany(e);
  const institution = await createInstitution(e);
  const superCookie = cookieOf(await createSuper(e));
  const companyId = company.body.organisation.id;
  const institutionId = institution.organisation.id;

  // Suspend requires a reason.
  let res = await handleApi(req(`/api/super/organisations/${companyId}/suspend`, 'POST', {}, superCookie), e);
  assert.equal(res.status, 400);
  res = await handleApi(req(`/api/super/organisations/${companyId}/suspend`, 'POST',
    { reason: 'Policy review' }, superCookie), e);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).organisation.suspended, 1);

  // Suspended org users cannot sign in, with a clear message.
  res = await handleApi(req('/api/auth/login', 'POST',
    { email: 'hr@acme.example', password: 'company-pass' }), e);
  assert.equal(res.status, 403);
  assert.equal((await res.json()).code, 'organisation_suspended');

  // Activate restores sign-in.
  res = await handleApi(req(`/api/super/organisations/${companyId}/activate`, 'POST',
    { reason: 'Resolved' }, superCookie), e);
  assert.equal(res.status, 200);
  res = await handleApi(req('/api/auth/login', 'POST',
    { email: 'hr@acme.example', password: 'company-pass' }), e);
  assert.equal(res.status, 200);

  // Resend verification, then manual verify with reason.
  const before = mail.sent.length;
  res = await handleApi(req(`/api/super/organisations/${institutionId}/resend-verification`, 'POST', {}, superCookie), e);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).delivery, 'sent');
  assert.equal(mail.sent.length, before + 1);

  res = await handleApi(req(`/api/super/organisations/${institutionId}/verify`, 'POST', {}, superCookie), e);
  assert.equal(res.status, 400, 'manual verify requires reason');
  res = await handleApi(req(`/api/super/organisations/${institutionId}/verify`, 'POST',
    { reason: 'Registrar confirmed by phone' }, superCookie), e);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).organisation.email_verified, 1);
  res = await handleApi(req('/api/auth/login', 'POST',
    { email: 'admin@fedpolyukana.edu.ng', password: 'institution-pass' }), e);
  assert.equal(res.status, 200, 'manually verified institution admin can sign in');

  // Cross-org audit shows super actions with super admin actor.
  res = await handleApi(req('/api/super/audit?q=super.', 'GET', undefined, superCookie), e);
  const audit = (await res.json()).audit;
  const actions = audit.map((a) => a.action);
  assert.ok(actions.includes('super.organisation_suspended'));
  assert.ok(actions.includes('super.organisation_activated'));
  assert.ok(actions.includes('super.organisation_manually_verified'));
  assert.ok(actions.includes('super.verification_resent'));
  assert.ok(audit.every((a) => a.actor_role === 'super_admin'));
  assert.ok(audit.some((a) => a.organisation_name === 'Acme Ltd'));

  // Org admin audit stays isolated to their own organisation.
  res = await handleApi(req('/api/audit', 'GET', undefined, company.cookie), e);
  const orgAudit = (await res.json()).audit;
  assert.ok(orgAudit.length >= 1);
  assert.ok(!JSON.stringify(orgAudit).includes('fedpolyukana'));
});

test('pre-migration fallback: org login unchanged, super unavailable with clear message', async () => {
  const db = makeDb(MIGRATIONS.slice(0, 6));
  const e = env(db);
  const company = await createCompany(e);
  assert.ok(company.cookie);

  let res = await handleApi(req('/api/super/status'), e);
  assert.deepEqual(await res.json(), { setupAvailable: false, migrated: false });
  res = await createSuper(e);
  assert.equal(res.status, 503);
  assert.match((await res.json()).error, /migration 0007/);

  res = await handleApi(req('/api/auth/login', 'POST',
    { email: 'hr@acme.example', password: 'company-pass' }), e);
  assert.equal(res.status, 200, 'existing org admin login unchanged pre-migration');
});
