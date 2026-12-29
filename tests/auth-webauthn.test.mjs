import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  hashPassword, verifyPassword, signSession, verifySession,
  rotatingCode, isCodeValid, b64url,
} from '../worker/lib/auth.js';
import { verifyAssertion, derToRawEcdsa, cborDecode } from '../worker/lib/webauthn.js';

test('password hash round-trip, wrong password rejected', async () => {
  const stored = await hashPassword('correct horse', 1000);
  assert.ok(stored.startsWith('pbkdf2$'));
  assert.equal(await verifyPassword('correct horse', stored), true);
  assert.equal(await verifyPassword('wrong', stored), false);
});

test('session token sign/verify, tamper and expiry rejected', async () => {
  const token = await signSession({ sub: 'u1', role: 'admin' }, 'test-secret');
  const payload = await verifySession(token, 'test-secret');
  assert.equal(payload.sub, 'u1');
  assert.equal(await verifySession(token, 'other-secret'), null);
  assert.equal(await verifySession(token.slice(0, -2) + 'xx', 'test-secret'), null);
  const expired = await signSession({ sub: 'u1' }, 'test-secret', -10);
  assert.equal(await verifySession(expired, 'test-secret'), null);
});

test('rotating code: current and previous window valid, wrong code invalid', async () => {
  const now = Date.now();
  const code = await rotatingCode('session-secret', now);
  assert.match(code, /^\d{6}$/);
  assert.equal(await isCodeValid('session-secret', code, now), true);
  assert.equal(await isCodeValid('session-secret', code, now + 30000), true); // previous window
  assert.equal(await isCodeValid('session-secret', code, now + 120000), false);
  assert.equal(await isCodeValid('session-secret', 'abcdef', now), false);
});

test('CBOR decoder: map with int keys and byte strings', () => {
  // {1: 2, 3: -7, -2: h'0102'}
  const bytes = Uint8Array.from([0xa3, 0x01, 0x02, 0x03, 0x26, 0x21, 0x42, 0x01, 0x02]);
  const { value } = cborDecode(bytes);
  assert.equal(value.get(1), 2);
  assert.equal(value.get(3), -7);
  assert.deepEqual([...value.get(-2)], [1, 2]);
});

test('WebAuthn assertion verification (synthetic ES256 authenticator)', async () => {
  const rpId = 'attendix.example.edu.ng';
  const origin = 'https://attendix.example.edu.ng';
  const challenge = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const keyPair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);

  const clientDataJSON = new TextEncoder().encode(JSON.stringify(
    { type: 'webauthn.get', challenge, origin }));
  const rpIdHash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rpId)));
  const authData = new Uint8Array(37);
  authData.set(rpIdHash, 0);
  authData[32] = 0x05; // user present + user verified
  authData[36] = 7;    // signCount = 7
  const clientDataHash = new Uint8Array(await crypto.subtle.digest('SHA-256', clientDataJSON));
  const signed = new Uint8Array(authData.length + clientDataHash.length);
  signed.set(authData); signed.set(clientDataHash, authData.length);
  const rawSig = new Uint8Array(await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, keyPair.privateKey, signed));
  // Convert raw r||s to DER, as real authenticators return
  const derInt = (b) => {
    let v = [...b];
    while (v.length > 1 && v[0] === 0) v = v.slice(1);
    if (v[0] & 0x80) v = [0, ...v];
    return [0x02, v.length, ...v];
  };
  const derBody = [...derInt(rawSig.slice(0, 32)), ...derInt(rawSig.slice(32))];
  const derSig = Uint8Array.from([0x30, derBody.length, ...derBody]);
  assert.deepEqual([...derToRawEcdsa(derSig)], [...rawSig]);

  const response = {
    clientDataJSON: b64url(clientDataJSON),
    authenticatorData: b64url(authData),
    signature: b64url(derSig),
  };
  const result = await verifyAssertion({
    response, publicKeyJwk: jwk, expectedChallenge: challenge,
    expectedOrigin: origin, rpId, storedSignCount: 3,
  });
  assert.equal(result.signCount, 7);
  assert.equal(result.userVerified, true);

  await assert.rejects(verifyAssertion({
    response, publicKeyJwk: jwk, expectedChallenge: 'wrong-challenge',
    expectedOrigin: origin, rpId,
  }), /Challenge mismatch/);
  await assert.rejects(verifyAssertion({
    response, publicKeyJwk: jwk, expectedChallenge: challenge,
    expectedOrigin: origin, rpId, storedSignCount: 7,
  }), /counter/);
});
