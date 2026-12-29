// WebAuthn (passkey) registration parsing + assertion verification.
// Implemented on WebCrypto with a minimal CBOR decoder — no dependencies.
// Supports ES256 (-7) and RS256 (-257) credentials, which covers
// platform authenticators on Android/iOS/Windows/macOS.
// Attestation statement verification (fmt other than 'none') is NOT
// performed: we accept 'none' attestation and verify every later
// assertion cryptographically. Documented in DOCUMENTATION.md.
import { b64url, b64urlDecode, timingSafeEqual } from './auth.js';

// ---- minimal CBOR decoder (maps, arrays, byte/text strings, ints, bool/null)
export function cborDecode(bytes, offset = 0) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let pos = offset;
  function readArg(ai) {
    if (ai < 24) return ai;
    if (ai === 24) return view[pos++];
    if (ai === 25) { const v = (view[pos] << 8) | view[pos + 1]; pos += 2; return v; }
    if (ai === 26) {
      const v = ((view[pos] << 24) | (view[pos + 1] << 16) | (view[pos + 2] << 8) | view[pos + 3]) >>> 0;
      pos += 4; return v;
    }
    if (ai === 27) {
      let v = 0n;
      for (let i = 0; i < 8; i++) v = (v << 8n) | BigInt(view[pos++]);
      return v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : v;
    }
    throw new Error('Unsupported CBOR additional info ' + ai);
  }
  function decode() {
    const initial = view[pos++];
    const major = initial >> 5;
    const ai = initial & 0x1f;
    switch (major) {
      case 0: return readArg(ai);
      case 1: return -1 - readArg(ai);
      case 2: { const len = readArg(ai); const v = view.slice(pos, pos + len); pos += len; return v; }
      case 3: { const len = readArg(ai); const v = new TextDecoder().decode(view.slice(pos, pos + len)); pos += len; return v; }
      case 4: { const len = readArg(ai); const arr = []; for (let i = 0; i < len; i++) arr.push(decode()); return arr; }
      case 5: {
        const len = readArg(ai); const map = new Map();
        for (let i = 0; i < len; i++) { const k = decode(); map.set(k, decode()); }
        return map;
      }
      case 7:
        if (ai === 20) return false;
        if (ai === 21) return true;
        if (ai === 22) return null;
        throw new Error('Unsupported CBOR simple value ' + ai);
      default: throw new Error('Unsupported CBOR major type ' + major);
    }
  }
  const value = decode();
  return { value, bytesRead: pos - offset };
}

/** Parse authenticatorData; returns rpIdHash, flags, signCount, attested credential data. */
export function parseAuthData(authData) {
  const bytes = authData instanceof Uint8Array ? authData : new Uint8Array(authData);
  if (bytes.length < 37) throw new Error('authenticatorData too short');
  const rpIdHash = bytes.slice(0, 32);
  const flags = bytes[32];
  const signCount = ((bytes[33] << 24) | (bytes[34] << 16) | (bytes[35] << 8) | bytes[36]) >>> 0;
  const result = {
    rpIdHash,
    userPresent: !!(flags & 0x01),
    userVerified: !!(flags & 0x04),
    attestedCredentialData: !!(flags & 0x40),
    signCount,
  };
  if (result.attestedCredentialData) {
    let pos = 37 + 16; // skip AAGUID
    const credIdLen = (bytes[pos] << 8) | bytes[pos + 1];
    pos += 2;
    result.credentialId = bytes.slice(pos, pos + credIdLen);
    pos += credIdLen;
    const { value: coseKey } = cborDecode(bytes, pos);
    result.coseKey = coseKey;
  }
  return result;
}

/** COSE_Key Map -> JWK for ES256 / RS256. */
export function coseToJwk(coseKey) {
  const kty = coseKey.get(1);
  const alg = coseKey.get(3);
  if (kty === 2 && alg === -7) {
    return { kty: 'EC', crv: 'P-256', x: b64url(coseKey.get(-2)), y: b64url(coseKey.get(-3)), alg: 'ES256' };
  }
  if (kty === 3 && alg === -257) {
    return { kty: 'RSA', n: b64url(coseKey.get(-1)), e: b64url(coseKey.get(-2)), alg: 'RS256' };
  }
  throw new Error(`Unsupported credential key type kty=${kty} alg=${alg}`);
}

async function checkClientData(clientDataJSON, expectedType, expectedChallenge, expectedOrigin) {
  const clientData = JSON.parse(new TextDecoder().decode(clientDataJSON));
  if (clientData.type !== expectedType) throw new Error('Unexpected clientData type');
  if (clientData.challenge !== expectedChallenge) throw new Error('Challenge mismatch');
  if (expectedOrigin && clientData.origin !== expectedOrigin) throw new Error('Origin mismatch');
  return clientData;
}

async function checkRpId(rpIdHash, rpId) {
  const expected = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rpId)));
  if (!timingSafeEqual(rpIdHash, expected)) throw new Error('RP ID hash mismatch');
}

/**
 * Verify a registration response ({id, response:{clientDataJSON, attestationObject}} base64url).
 * Returns { credentialId, publicKeyJwk, signCount, userVerified }.
 */
export async function verifyRegistration({ response, expectedChallenge, expectedOrigin, rpId }) {
  const clientDataJSON = b64urlDecode(response.clientDataJSON);
  await checkClientData(clientDataJSON, 'webauthn.create', expectedChallenge, expectedOrigin);
  const attestation = cborDecode(b64urlDecode(response.attestationObject)).value;
  const fmt = attestation.get('fmt');
  if (fmt !== 'none' && fmt !== 'packed') throw new Error(`Unsupported attestation format: ${fmt}`);
  // Note: packed attestation statement signature is not verified (see header).
  const authData = parseAuthData(attestation.get('authData'));
  await checkRpId(authData.rpIdHash, rpId);
  if (!authData.userPresent) throw new Error('User presence not confirmed');
  if (!authData.credentialId) throw new Error('No attested credential data');
  return {
    credentialId: b64url(authData.credentialId),
    publicKeyJwk: coseToJwk(authData.coseKey),
    signCount: authData.signCount,
    userVerified: authData.userVerified,
  };
}

/**
 * Verify an authentication assertion against a stored JWK.
 * response: {clientDataJSON, authenticatorData, signature} base64url.
 */
export async function verifyAssertion({ response, publicKeyJwk, expectedChallenge, expectedOrigin, rpId, storedSignCount = 0 }) {
  const clientDataJSON = b64urlDecode(response.clientDataJSON);
  await checkClientData(clientDataJSON, 'webauthn.get', expectedChallenge, expectedOrigin);
  const authDataBytes = b64urlDecode(response.authenticatorData);
  const authData = parseAuthData(authDataBytes);
  await checkRpId(authData.rpIdHash, rpId);
  if (!authData.userPresent) throw new Error('User presence not confirmed');
  if (storedSignCount > 0 && authData.signCount > 0 && authData.signCount <= storedSignCount) {
    throw new Error('Signature counter did not increase (possible cloned authenticator)');
  }
  const clientDataHash = new Uint8Array(await crypto.subtle.digest('SHA-256', clientDataJSON));
  const signed = new Uint8Array(authDataBytes.length + clientDataHash.length);
  signed.set(authDataBytes, 0);
  signed.set(clientDataHash, authDataBytes.length);

  const isEc = publicKeyJwk.kty === 'EC';
  const key = await crypto.subtle.importKey('jwk', publicKeyJwk,
    isEc ? { name: 'ECDSA', namedCurve: 'P-256' } : { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false, ['verify']);
  let signature = b64urlDecode(response.signature);
  if (isEc) signature = derToRawEcdsa(signature); // WebAuthn ES256 signatures are ASN.1 DER
  const ok = await crypto.subtle.verify(
    isEc ? { name: 'ECDSA', hash: 'SHA-256' } : { name: 'RSASSA-PKCS1-v1_5' },
    key, signature, signed);
  if (!ok) throw new Error('Assertion signature verification failed');
  return { signCount: authData.signCount, userVerified: authData.userVerified };
}

/** Convert ASN.1 DER ECDSA signature to raw r||s (64 bytes for P-256). */
export function derToRawEcdsa(der) {
  if (der.length === 64) return der; // already raw
  let pos = 0;
  if (der[pos++] !== 0x30) throw new Error('Invalid DER signature');
  pos++; // sequence length (short form for P-256)
  const readInt = () => {
    if (der[pos++] !== 0x02) throw new Error('Invalid DER integer');
    const len = der[pos++];
    let bytes = der.slice(pos, pos + len);
    pos += len;
    while (bytes.length > 32 && bytes[0] === 0) bytes = bytes.slice(1);
    const out = new Uint8Array(32);
    out.set(bytes, 32 - bytes.length);
    return out;
  };
  const r = readInt();
  const s = readInt();
  const raw = new Uint8Array(64);
  raw.set(r, 0); raw.set(s, 32);
  return raw;
}
