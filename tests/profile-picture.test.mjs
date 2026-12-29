import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { handleApi } from '../worker/api.js';
import { validateProfileImage, MAX_PROFILE_IMAGE_BYTES } from '../worker/lib/profile-image.js';

const MIGRATIONS = ['0001_init.sql', '0002_invite_code.sql', '0003_nbte_registration.sql',
  '0004_institution_profile.sql', '0005_course_registration.sql', '0006_email_verification.sql',
  '0007_super_admin.sql', '0008_password_reset.sql', '0009_profile_pictures.sql'];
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
const env = (db) => ({ DB: db, SESSION_SECRET: 'test-secret', SUPER_ADMIN_SETUP_TOKEN: 'setup-token' });

// Tiny valid images (magic bytes + padding).
const jpeg = (pad = 32) => 'data:image/jpeg;base64,' +
  Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...Array(pad).fill(0)]).toString('base64');
const png = () => 'data:image/png;base64,' +
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).toString('base64');
const webp = () => 'data:image/webp;base64,' +
  Buffer.from('RIFF\x10\x00\x00\x00WEBPVP8 ', 'binary').toString('base64');

async function setup(e) {
  const mk = async (name, email) => {
    const res = await handleApi(req('/api/organisations', 'POST', {
      name, type: 'company', admin: { name: 'Admin', email, password: 'company-pass' },
    }), e);
    assert.equal(res.status, 201);
    return { body: await res.json(), cookie: cookieOf(res) };
  };
  const acme = await mk('Acme Ltd', 'hr@acme.example');
  const other = await mk('Other Co', 'ops@other.example');
  const superRes = await handleApi(req('/api/super/setup', 'POST', {
    name: 'Fidelis Emmanuel Sibe', email: 'fidetvonline@gmail.com',
    password: 'super-pass-123', setupToken: 'setup-token',
  }), e);
  assert.equal(superRes.status, 201);
  return { acme, other, superCookie: cookieOf(superRes) };
}
const upload = (e, cookie, body) => handleApi(req('/api/profile-picture', 'POST', body, cookie), e);

test('validateProfileImage: types, magic bytes, size, removal', () => {
  assert.equal(validateProfileImage(null).image, null);
  assert.equal(validateProfileImage('').image, null);
  assert.ok(validateProfileImage(jpeg()).ok);
  assert.ok(validateProfileImage(png()).ok);
  assert.ok(validateProfileImage(webp()).ok);
  // Wrong type / disguised payload / svg rejected calmly.
  assert.equal(validateProfileImage('data:image/gif;base64,R0lGODlh').ok, false);
  assert.equal(validateProfileImage('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=').ok, false);
  const disguised = 'data:image/jpeg;base64,' + Buffer.from('not an image at all').toString('base64');
  assert.equal(validateProfileImage(disguised).ok, false);
  assert.equal(validateProfileImage('hello').ok, false);
  assert.equal(validateProfileImage(42).ok, false);
  // Oversize rejected with the limit named.
  const big = jpeg(MAX_PROFILE_IMAGE_BYTES);
  const res = validateProfileImage(big);
  assert.equal(res.ok, false);
  assert.match(res.error, /too large/);
});

test('self, organisation logo, staff and member pictures with audit + removal', async () => {
  const db = makeDb(); const e = env(db);
  const { acme, superCookie } = await setup(e);
  const orgId = acme.body.organisation.id;
  const adminId = acme.body.user.id;

  // Own staff picture shows on /auth/me.
  let res = await upload(e, acme.cookie, { target: 'self', image: jpeg() });
  assert.equal(res.status, 200);
  let me = await (await handleApi(req('/api/auth/me', 'GET', undefined, acme.cookie), e)).json();
  assert.equal(me.user.avatar, jpeg());
  assert.equal(me.organisation.logo ?? null, null);

  // Organisation logo shows on me + public organisation lookup.
  res = await upload(e, acme.cookie, { target: 'organisation', image: png() });
  assert.equal(res.status, 200);
  me = await (await handleApi(req('/api/auth/me', 'GET', undefined, acme.cookie), e)).json();
  assert.equal(me.organisation.logo, png());
  const pub = await (await handleApi(
    req(`/api/public/organisations/${acme.body.organisation.invite_code}`), e)).json();
  assert.equal(pub.organisation.logo, png());

  // Admin sets a staff picture; users list carries it.
  res = await handleApi(req('/api/users', 'POST',
    { name: 'Mgr', email: 'mgr@acme.example', password: 'manager-pass', role: 'manager' }, acme.cookie), e);
  const mgrId = (await res.json()).id;
  res = await upload(e, acme.cookie, { target: 'user', id: mgrId, image: webp() });
  assert.equal(res.status, 200);
  const users = (await (await handleApi(req('/api/users', 'GET', undefined, acme.cookie), e)).json()).users;
  assert.equal(users.find((u) => u.id === mgrId).avatar, webp());

  // Member photo: register, members list, public digital ID lookup.
  res = await handleApi(req('/api/members', 'POST',
    { name: 'Ada Lovelace', externalId: 'STF1' }, acme.cookie), e);
  const memberId = (await res.json()).id;
  res = await upload(e, acme.cookie, { target: 'member', id: memberId, image: jpeg(64) });
  assert.equal(res.status, 200);
  const members = (await (await handleApi(req('/api/members', 'GET', undefined, acme.cookie), e)).json()).members;
  assert.equal(members[0].photo, jpeg(64));
  const idCard = await (await handleApi(req(
    `/api/public/organisations/${acme.body.organisation.invite_code}/member?externalId=STF1`), e)).json();
  assert.equal(idCard.member.photo, jpeg(64));
  assert.equal(idCard.organisation.logo, png());

  // Super Admin own picture + platform staff picture.
  res = await upload(e, superCookie, { target: 'self', image: png() });
  assert.equal(res.status, 200);
  me = await (await handleApi(req('/api/auth/me', 'GET', undefined, superCookie), e)).json();
  assert.equal(me.user.avatar, png());
  res = await upload(e, superCookie, { target: 'user', id: adminId, image: jpeg(48) });
  assert.equal(res.status, 200);
  const superUsers = (await (await handleApi(req('/api/super/users', 'GET', undefined, superCookie), e)).json()).users;
  assert.equal(superUsers.find((u) => u.id === adminId).avatar, jpeg(48));
  const superOrgs = (await (await handleApi(req('/api/super/organisations', 'GET', undefined, superCookie), e)).json()).organisations;
  assert.equal(superOrgs.find((o) => o.id === orgId).logo, png());

  // Removal clears back to initials fallback (null).
  res = await upload(e, acme.cookie, { target: 'member', id: memberId, image: null });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).image, null);
  assert.equal(db.sqlite.prepare('SELECT photo FROM members WHERE id=?').get(memberId).photo, null);

  // Audit: updated/removed recorded, image data never in the log.
  const audit = db.sqlite.prepare(
    "SELECT action, details FROM audit_log WHERE action LIKE 'profile_picture.%'").all();
  assert.ok(audit.length >= 6);
  assert.ok(audit.some((a) => a.action === 'profile_picture.removed'));
  for (const a of audit) assert.ok(!a.details.includes('base64'), a.details);
});

test('permissions: cross-org isolation, lecturer limits, unauthenticated', async () => {
  const db = makeDb(); const e = env(db);
  const { acme, other } = await setup(e);

  // Member + staff in Acme.
  let res = await handleApi(req('/api/members', 'POST',
    { name: 'Ada', externalId: 'STF1' }, acme.cookie), e);
  const memberId = (await res.json()).id;
  res = await handleApi(req('/api/users', 'POST',
    { name: 'Lec', email: 'lec@acme.example', password: 'lecturer-pass', role: 'lecturer' }, acme.cookie), e);
  const lecId = (await res.json()).id;
  const lecLogin = await handleApi(req('/api/auth/login', 'POST',
    { email: 'lec@acme.example', password: 'lecturer-pass' }), e);
  const lecCookie = cookieOf(lecLogin);

  // Other organisation admin cannot touch Acme member/staff/logo.
  res = await upload(e, other.cookie, { target: 'member', id: memberId, image: jpeg() });
  assert.equal(res.status, 404);
  res = await upload(e, other.cookie, { target: 'user', id: lecId, image: jpeg() });
  assert.equal(res.status, 404);
  assert.equal(db.sqlite.prepare('SELECT photo FROM members WHERE id=?').get(memberId).photo, null);

  // Lecturer: own picture + member photo allowed; logo + staff picture refused.
  res = await upload(e, lecCookie, { target: 'self', image: jpeg() });
  assert.equal(res.status, 200);
  res = await upload(e, lecCookie, { target: 'member', id: memberId, image: jpeg() });
  assert.equal(res.status, 200);
  res = await upload(e, lecCookie, { target: 'organisation', image: png() });
  assert.equal(res.status, 403);
  res = await upload(e, lecCookie, { target: 'user', id: lecId, image: jpeg() });
  assert.equal(res.status, 403);

  // Unauthenticated + invalid image + unknown target.
  res = await upload(e, undefined, { target: 'self', image: jpeg() });
  assert.equal(res.status, 401);
  res = await upload(e, acme.cookie, { target: 'self', image: 'data:image/gif;base64,R0lGODlh' });
  assert.equal(res.status, 400);
  res = await upload(e, acme.cookie, { target: 'self', image: jpeg(MAX_PROFILE_IMAGE_BYTES) });
  assert.equal(res.status, 400);
  res = await upload(e, acme.cookie, { target: 'nope', image: jpeg() });
  assert.equal(res.status, 400);
});

test('pre-migration graceful: upload 503s calmly, reads still work', async () => {
  const db = makeDb(MIGRATIONS.slice(0, -1)); const e = env(db);
  const { acme } = await setup(e);
  const res = await upload(e, acme.cookie, { target: 'self', image: jpeg() });
  assert.equal(res.status, 503);
  assert.match((await res.json()).error, /migration 0009/);
  const me = await handleApi(req('/api/auth/me', 'GET', undefined, acme.cookie), e);
  assert.equal(me.status, 200);
  const members = await handleApi(req('/api/members', 'GET', undefined, acme.cookie), e);
  assert.equal(members.status, 200);
});

test('UI wiring: upload surfaces, avatars and initials fallback present', () => {
  const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  const comp = read('src/components/profile-picture.tsx');
  assert.ok(comp.includes('accept="image/*"'), 'mobile camera/file picker');
  assert.ok(comp.includes('onDrop'), 'drag and drop');
  assert.ok(comp.includes('initialsOf'), 'initials fallback');
  assert.ok(comp.includes('MAX_IMAGE_DIMENSION = 256'));
  const staff = read('src/pages/Staff.tsx');
  for (const label of ['Your profile picture', 'Organisation logo', 'Staff profile picture', 'profile picture']) {
    assert.ok(staff.includes(label), label);
  }
  assert.ok(staff.includes('member.photo'), 'digital ID / register photo');
  const sup = read('src/pages/Super.tsx');
  assert.ok(sup.includes('Super Admin profile picture'));
  assert.ok(sup.includes('o.logo'), 'super organisations logo');
  const pub = read('src/pages/Public.tsx');
  assert.ok(pub.includes('member.photo'), 'public digital ID photo');
  const app = read('src/App.tsx');
  assert.ok(app.includes('organisation?.logo'), 'sidebar logo');
  assert.ok(app.includes('user.avatar'), 'sidebar/header avatar');
});
