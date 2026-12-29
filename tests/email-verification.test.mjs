import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { handleApi } from '../worker/api.js';
import { isEduNgEmail, emailProviderConfigured } from '../worker/lib/email.js';
import { searchInstitutions } from '../worker/lib/nbte.js';

const MIGRATIONS = ['0001_init.sql', '0002_invite_code.sql', '0003_nbte_registration.sql',
  '0004_institution_profile.sql', '0005_course_registration.sql', '0006_email_verification.sql'];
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
const setupBody = (email) => ({
  name: 'Federal Polytechnic, Ukana', type: 'institution',
  profileCode: '100253', profileRegulator: 'NBTE',
  institutionName: 'Federal Polytechnic, Ukana', institutionType: 'Polytechnic',
  institutionState: 'Akwa Ibom', institutionOwnership: 'Federal',
  admin: { name: 'Admin', email, password: 'secret-pass' },
});
function captureEmail() {
  const sent = [];
  return { sent, EMAIL: { send: async (msg) => { sent.push(msg); return { messageId: 'test' }; } } };
}
const codeFrom = (msg) => msg.text.match(/\b(\d{6})\b/)[1];

test('.edu.ng validation', () => {
  assert.equal(isEduNgEmail('admin@fedpolyukana.edu.ng'), true);
  assert.equal(isEduNgEmail('ict@mail.unilag.edu.ng'), true);
  assert.equal(isEduNgEmail('admin@gmail.com'), false);
  assert.equal(isEduNgEmail('admin@school.edu'), false);
  assert.equal(isEduNgEmail('admin@edu.ng'), false);
  assert.equal(isEduNgEmail('not-an-email'), false);
  assert.equal(emailProviderConfigured({}), null);
  assert.equal(emailProviderConfigured({ EMAIL: { send: async () => {} } }), 'cloudflare');
  assert.equal(emailProviderConfigured({ RESEND_API_KEY: 'x', EMAIL_FROM: 'a@b.c' }), 'resend');
});

test('institution sign-up requires .edu.ng; company does not', async () => {
  const db = makeDb();
  const e = { DB: db, SESSION_SECRET: 'test-secret', ...captureEmail() };
  let res = await handleApi(req('/api/organisations', 'POST', setupBody('admin@gmail.com')), e);
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /\.edu\.ng/);
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) n FROM organisations').get().n, 0);

  res = await handleApi(req('/api/organisations', 'POST', {
    name: 'Acme Ltd', type: 'company',
    admin: { name: 'HR', email: 'hr@gmail.com', password: 'secret-pass' },
  }), e);
  assert.equal(res.status, 201);
  assert.ok(res.headers.get('set-cookie'), 'company setup signs in immediately');
});

test('verification flow: pending, sign-in blocked, wrong/expired code, verify, sign-in', async () => {
  const db = makeDb();
  const mail = captureEmail();
  const e = { DB: db, SESSION_SECRET: 'test-secret', ...mail };

  let res = await handleApi(req('/api/organisations', 'POST', setupBody('admin@fedpolyukana.edu.ng')), e);
  assert.equal(res.status, 201);
  const created = await res.json();
  assert.equal(created.emailVerification.required, true);
  assert.equal(created.emailVerification.delivery, 'sent');
  assert.equal(res.headers.get('set-cookie'), null, 'no session before verification');
  assert.equal(mail.sent.length, 1);
  assert.equal(mail.sent[0].to, 'admin@fedpolyukana.edu.ng');
  const code = codeFrom(mail.sent[0]);

  // Stored hashed, never plaintext; audit carries no code.
  const row = db.sqlite.prepare('SELECT * FROM email_verifications').get();
  assert.notEqual(row.code_hash, code);
  assert.equal(row.code_hash.length, 64);
  const auditText = JSON.stringify(db.sqlite.prepare('SELECT action,details FROM audit_log').all());
  assert.ok(!auditText.includes(code), 'code must not appear in audit log');
  assert.match(auditText, /email_verification_sent/);

  // Sign-in blocked until verified.
  res = await handleApi(req('/api/auth/login', 'POST',
    { email: 'admin@fedpolyukana.edu.ng', password: 'secret-pass' }), e);
  assert.equal(res.status, 403);
  assert.equal((await res.json()).code, 'email_not_verified');

  // Wrong code counts an attempt.
  const wrong = code === '000000' ? '111111' : '000000';
  res = await handleApi(req('/api/auth/verify-email', 'POST',
    { email: 'admin@fedpolyukana.edu.ng', code: wrong }), e);
  assert.equal(res.status, 400);
  assert.equal(db.sqlite.prepare('SELECT attempts FROM email_verifications').get().attempts, 1);

  // Correct code verifies; sign-in then works.
  res = await handleApi(req('/api/auth/verify-email', 'POST',
    { email: 'admin@fedpolyukana.edu.ng', code }), e);
  assert.equal(res.status, 200);
  assert.equal(db.sqlite.prepare('SELECT email_verified FROM organisations').get().email_verified, 1);
  res = await handleApi(req('/api/auth/login', 'POST',
    { email: 'admin@fedpolyukana.edu.ng', password: 'secret-pass' }), e);
  assert.equal(res.status, 200);
  assert.ok(res.headers.get('set-cookie'));
});

test('expired code, attempt limit and resend cooldown', async () => {
  const db = makeDb();
  const mail = captureEmail();
  const e = { DB: db, SESSION_SECRET: 'test-secret', ...mail };
  await handleApi(req('/api/organisations', 'POST', setupBody('admin@fedpolyukana.edu.ng')), e);
  const code = codeFrom(mail.sent[0]);

  // Resend inside cooldown is refused.
  let res = await handleApi(req('/api/auth/resend-verification', 'POST',
    { email: 'admin@fedpolyukana.edu.ng' }), e);
  assert.equal(res.status, 429);

  // Expire the code: verification refuses.
  db.sqlite.prepare("UPDATE email_verifications SET expires_at=datetime('now','-1 minute')").run();
  res = await handleApi(req('/api/auth/verify-email', 'POST',
    { email: 'admin@fedpolyukana.edu.ng', code }), e);
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /expired/);

  // After cooldown, resend issues a fresh code that verifies.
  db.sqlite.prepare("UPDATE email_verifications SET last_sent_at=datetime('now','-2 minutes')").run();
  res = await handleApi(req('/api/auth/resend-verification', 'POST',
    { email: 'admin@fedpolyukana.edu.ng' }), e);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).delivery, 'sent');
  const fresh = codeFrom(mail.sent[1]);
  // Exhaust attempts on the fresh code, then even the right code is refused.
  const wrong = fresh === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) {
    await handleApi(req('/api/auth/verify-email', 'POST',
      { email: 'admin@fedpolyukana.edu.ng', code: wrong }), e);
  }
  res = await handleApi(req('/api/auth/verify-email', 'POST',
    { email: 'admin@fedpolyukana.edu.ng', code: fresh }), e);
  assert.equal(res.status, 429);
});

test('no email provider configured: honest not_configured, never faked', async () => {
  const db = makeDb();
  const e = { DB: db, SESSION_SECRET: 'test-secret' };
  const res = await handleApi(req('/api/organisations', 'POST', setupBody('admin@fedpolyukana.edu.ng')), e);
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.emailVerification.required, true);
  assert.equal(body.emailVerification.delivery, 'not_configured');
  assert.equal(body.emailVerification.provider, null);
});

test('existing organisation grandfathered verified by migration default', async () => {
  // Create org on pre-0006 schema, then apply 0006 like production will.
  const db = makeDb(MIGRATIONS.slice(0, 5));
  const e = { DB: db, SESSION_SECRET: 'test-secret' };
  let res = await handleApi(req('/api/organisations', 'POST', {
    ...setupBody('fidetvonline@gmail.com'),
  }), e);
  // .edu.ng rule applies to new sign-ups even pre-migration.
  assert.equal(res.status, 400);
  db.sqlite.exec(`INSERT INTO organisations (id,name,type,radius_m,invite_code,profile_code,profile_regulator)
    VALUES ('org-1','Federal Polytechnic Ukana','institution',300,'FEDE-TEST','100253','NBTE')`);
  db.sqlite.exec(readFileSync(new URL('../migrations/0006_email_verification.sql', import.meta.url), 'utf8'));
  assert.equal(db.sqlite.prepare('SELECT email_verified FROM organisations').get().email_verified, 1);
  void res;
});

test('pre-migration institution sign-up falls back without lockout', async () => {
  const db = makeDb(MIGRATIONS.slice(0, 5));
  const e = { DB: db, SESSION_SECRET: 'test-secret' };
  const res = await handleApi(req('/api/organisations', 'POST', setupBody('admin@fedpolyukana.edu.ng')), e);
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.emailVerification.delivery, 'pending_migration');
  assert.ok(res.headers.get('set-cookie'), 'session issued pre-migration');
});

test('search by institution name finds NBTE and NUC institutions', () => {
  const index = [
    { id: '100253', n: 'Federal Polytechnic, Ukana', t: 'Polytechnic', regulator: 'NBTE' },
    { id: 'nuc-university-of-lagos', n: 'University of Lagos', t: 'University', regulator: 'NUC' },
    { id: '104023', n: '02 Innovation Lab', t: 'Skills Training Centre', regulator: 'NBTE' },
  ];
  assert.equal(searchInstitutions(index, 'ukana')[0].id, '100253');
  assert.equal(searchInstitutions(index, 'lagos')[0].regulator, 'NUC');
  assert.equal(searchInstitutions(index, 'innovation')[0].id, '104023');
});

test('homepage and setup expose institution sign-up and name search', () => {
  const pub = readFileSync(new URL('../src/pages/Public.tsx', import.meta.url), 'utf8');
  assert.match(pub, /Register your institution/);
  assert.match(pub, /Institution sign-up/);
  assert.match(pub, /Search by institution name/);
  assert.match(pub, /OR ENTER PROFILE CODE/);
  assert.match(pub, /Institution email \(\.edu\.ng\)/);
  assert.match(pub, /export function VerifyEmail/);
});

test('verification link in same email verifies; single-use', async () => {
  const db = makeDb();
  const mail = captureEmail();
  const e = { DB: db, SESSION_SECRET: 'test-secret', ...mail };
  await handleApi(req('/api/organisations', 'POST', setupBody('admin@fedpolyukana.edu.ng')), e);
  const text = mail.sent[0].text;
  assert.match(text, /\b\d{6}\b/, 'code present');
  const link = text.match(/https:\/\/[^\s]+\/verify-email\?[^\s]+/)[0];
  const token = new URL(link).searchParams.get('token');
  assert.ok(token && token.length >= 32);
  // Token stored hashed only.
  const row = db.sqlite.prepare('SELECT token_hash FROM email_verifications').get();
  assert.notEqual(row.token_hash, token);
  assert.ok(!JSON.stringify(db.sqlite.prepare('SELECT details FROM audit_log').all()).includes(token));
  // Wrong token refused, right token verifies.
  let res = await handleApi(req('/api/auth/verify-email', 'POST',
    { email: 'admin@fedpolyukana.edu.ng', token: 'wrong-token' }), e);
  assert.equal(res.status, 400);
  res = await handleApi(req('/api/auth/verify-email', 'POST',
    { email: 'admin@fedpolyukana.edu.ng', token }), e);
  assert.equal(res.status, 200);
  assert.equal(db.sqlite.prepare('SELECT email_verified FROM organisations').get().email_verified, 1);
  // Single-use: already verified, and consumed row cannot verify another org state.
  res = await handleApi(req('/api/auth/verify-email', 'POST',
    { email: 'admin@fedpolyukana.edu.ng', token }), e);
  assert.equal((await res.json()).alreadyVerified, true);
});
