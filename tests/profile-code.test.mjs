import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { handleApi } from '../worker/api.js';
import { findInstitutionByProfileCode, normalizeProfileCode } from '../worker/lib/nbte.js';

function makeDb(migrations = ['0001_init.sql', '0002_invite_code.sql', '0003_nbte_registration.sql', '0004_institution_profile.sql']) {
  const sqlite = new DatabaseSync(':memory:');
  for (const f of migrations) sqlite.exec(readFileSync(new URL(`../migrations/${f}`, import.meta.url), 'utf8'));
  const wrap = (sql, params = []) => ({
    bind: (...p) => wrap(sql, p),
    first: async () => sqlite.prepare(sql).get(...params) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...params) }),
    run: async () => { sqlite.prepare(sql).run(...params); return { success: true }; },
    _sql: sql, _params: params,
  });
  return { sqlite, prepare: (sql) => wrap(sql), batch: async (stmts) => { for (const s of stmts) sqlite.prepare(s._sql).run(...s._params); } };
}
const req = (path, method = 'GET', body, cookie) => new Request(`https://attendix.example.edu.ng${path}`, {
  method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
  body: body ? JSON.stringify(body) : undefined,
});
const cookieOf = (res) => res.headers.get('set-cookie').split(';')[0];
const ukanaSetup = {
  name: 'Federal Polytechnic, Ukana', type: 'institution',
  profileCode: '100253', profileRegulator: 'NBTE',
  institutionName: 'Federal Polytechnic, Ukana', institutionType: 'Polytechnic',
  institutionState: 'Akwa Ibom', institutionOwnership: 'Federal',
  admin: { name: 'Admin', email: 'admin@example.edu.ng', password: 'secret-pass' },
};

test('profile code lookup in institution index (NBTE + NUC)', () => {
  const index = [
    { id: '100253', n: 'Federal Polytechnic, Ukana', t: 'Polytechnic', regulator: 'NBTE' },
    { id: 'nuc-university-of-lagos', n: 'University of Lagos', t: 'University', regulator: 'NUC' },
  ];
  assert.equal(findInstitutionByProfileCode(index, 'NBTE', ' 100253 ').n, 'Federal Polytechnic, Ukana');
  assert.equal(findInstitutionByProfileCode(index, 'NUC', 'NUC-UNIVERSITY-OF-LAGOS').n, 'University of Lagos');
  assert.equal(findInstitutionByProfileCode(index, 'NBTE', '999999'), null);
  assert.equal(findInstitutionByProfileCode(index, 'NUC', '100253'), null);
  assert.equal(normalizeProfileCode(' 100253 '), '100253');
});

test('institution setup with profile code; duplicate blocked; student resolution', async () => {
  const db = makeDb();
  const e = { DB: db, SESSION_SECRET: 'test-secret' };

  // Unregistered institution resolves as not registered.
  let res = await handleApi(req('/api/public/institutions/NBTE/100253'), e);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).registered, false);

  res = await handleApi(req('/api/organisations', 'POST', ukanaSetup), e);
  assert.equal(res.status, 201);
  const created = await res.json();
  assert.equal(created.organisation.profile_code, '100253');
  assert.equal(created.organisation.profile_regulator, 'NBTE');
  assert.equal(created.profileLinked, true);
  const invite = created.organisation.invite_code;
  assert.ok(invite);

  // Duplicate institution account for same profile code is refused.
  res = await handleApi(req('/api/organisations', 'POST', {
    ...ukanaSetup, admin: { name: 'Other', email: 'other@example.edu.ng', password: 'secret-pass' },
  }), e);
  assert.equal(res.status, 409);
  assert.match((await res.json()).error, /already has an Attendix account/);
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) n FROM organisations').get().n, 1);

  // Student school-search resolution now finds the organisation + invite.
  res = await handleApi(req('/api/public/institutions/NBTE/100253'), e);
  const resolved = await res.json();
  assert.equal(resolved.registered, true);
  assert.equal(resolved.organisation.name, 'Federal Polytechnic, Ukana');
  assert.equal(resolved.organisation.invite_code, invite);

  // Invite code entry still works.
  res = await handleApi(req(`/api/public/organisations/${invite}`), e);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).organisation.profile_code, '100253');

  // Invalid regulator rejected.
  res = await handleApi(req('/api/public/institutions/XXX/100253'), e);
  assert.equal(res.status, 400);
});

test('existing org links profile code; another org cannot claim it', async () => {
  const db = makeDb();
  const e = { DB: db, SESSION_SECRET: 'test-secret' };
  // Legacy org created without a profile code (like Fidelis's existing org).
  let res = await handleApi(req('/api/organisations', 'POST', {
    name: 'Federal Polytechnic Ukana', type: 'institution',
    admin: { name: 'Fidelis', email: 'fid@example.edu.ng', password: 'secret-pass' },
  }), e);
  assert.equal(res.status, 201);
  const cookie = cookieOf(res);
  await res.json();

  res = await handleApi(req('/api/organisation/profile-link', 'POST', {
    profileCode: '100253', profileRegulator: 'NBTE',
    institutionName: 'Federal Polytechnic, Ukana', institutionType: 'Polytechnic',
    institutionState: 'Akwa Ibom', institutionOwnership: 'Federal',
  }, cookie), e);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).organisation.profile_code, '100253');

  // New duplicate setup now blocked, resolution points at existing org.
  res = await handleApi(req('/api/organisations', 'POST', ukanaSetup), e);
  assert.equal(res.status, 409);
  res = await handleApi(req('/api/public/institutions/NBTE/100253'), e);
  assert.equal((await res.json()).registered, true);

  // auth/me carries the profile code for dashboard display.
  res = await handleApi(req('/api/auth/me', 'GET', undefined, cookie), e);
  assert.equal((await res.json()).organisation.profile_code, '100253');
});

test('company setup unchanged; institution without profile still allowed by API', async () => {
  const db = makeDb();
  const e = { DB: db, SESSION_SECRET: 'test-secret' };
  let res = await handleApi(req('/api/organisations', 'POST', {
    name: 'Example Ministry', type: 'company', profileCode: '100253', profileRegulator: 'NBTE',
    admin: { name: 'HR', email: 'hr@example.edu.ng', password: 'secret-pass' },
  }), e);
  assert.equal(res.status, 201);
  const org = (await res.json()).organisation;
  assert.equal(org.profile_code, null);

  res = await handleApi(req('/api/organisations', 'POST', {
    name: 'Profile Without Regulator', type: 'institution', profileCode: '123',
    admin: { name: 'A', email: 'a@example.edu.ng', password: 'secret-pass' },
  }), e);
  assert.equal(res.status, 400);
});

test('graceful before migration 0004: setup + resolution do not crash', async () => {
  const db = makeDb(['0001_init.sql', '0002_invite_code.sql', '0003_nbte_registration.sql']);
  const e = { DB: db, SESSION_SECRET: 'test-secret' };
  let res = await handleApi(req('/api/organisations', 'POST', ukanaSetup), e);
  assert.equal(res.status, 201);
  assert.equal((await res.json()).profileLinked, false);
  res = await handleApi(req('/api/public/institutions/NBTE/100253'), e);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).registered, false);
});
