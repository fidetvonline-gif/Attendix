// Browser-side helpers: device signal, geolocation and WebAuthn encoding.
// The server hashes the device signal and verifies every passkey assertion;
// no biometric data ever leaves the member's phone.
export function deviceSignal(): string {
  const key = 'attendix-device-signal';
  let value = localStorage.getItem(key);
  if (!value) {
    value = `${navigator.userAgent}|${screen.width}x${screen.height}|${Intl.DateTimeFormat().resolvedOptions().timeZone}|${crypto.randomUUID()}`;
    localStorage.setItem(key, value);
  }
  return value;
}
export interface GeoFix { latitude: number; longitude: number; gpsAccuracyM: number; }
export function getLocation(): Promise<GeoFix> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('Location is not available on this device/browser.'));
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ latitude: pos.coords.latitude, longitude: pos.coords.longitude, gpsAccuracyM: Math.round(pos.coords.accuracy) }),
      (err) => reject(new Error(err.code === err.PERMISSION_DENIED
        ? 'Location permission was denied. Allow location so Attendix can confirm you are inside the 300-metre area.'
        : 'Could not get your location. Move to an open area and try again.')),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  });
}
export function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000; const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(lat2 - lat1); const dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
const b64urlToBuffer = (value: string): ArrayBuffer => {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (value.length % 4)) % 4);
  const raw = atob(padded); const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes.buffer;
};
const bufferToB64url = (buffer: ArrayBuffer): string => {
  const bytes = new Uint8Array(buffer); let raw = '';
  bytes.forEach((b) => { raw += String.fromCharCode(b); });
  return btoa(raw).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
export const passkeySupported = () => typeof window !== 'undefined' && 'PublicKeyCredential' in window && !!navigator.credentials;

export async function createPasskey(options: any) {
  if (!passkeySupported()) throw new Error('Passkeys are not supported in this browser. Use a current Chrome/Edge/Safari on your phone.');
  const credential = await navigator.credentials.create({
    publicKey: {
      ...options,
      challenge: b64urlToBuffer(options.challenge),
      user: { ...options.user, id: b64urlToBuffer(options.user.id) },
    },
  }) as PublicKeyCredential | null;
  if (!credential) throw new Error('Passkey creation was cancelled.');
  const response = credential.response as AuthenticatorAttestationResponse;
  return {
    id: credential.id, rawId: bufferToB64url(credential.rawId), type: credential.type,
    response: {
      clientDataJSON: bufferToB64url(response.clientDataJSON),
      attestationObject: bufferToB64url(response.attestationObject),
      transports: typeof response.getTransports === 'function' ? response.getTransports() : [],
    },
  };
}
export async function getPasskeyAssertion(options: any) {
  if (!passkeySupported()) throw new Error('Passkeys are not supported in this browser.');
  const credential = await navigator.credentials.get({
    publicKey: {
      ...options,
      challenge: b64urlToBuffer(options.challenge),
      allowCredentials: (options.allowCredentials ?? []).map((c: any) => ({ ...c, id: b64urlToBuffer(c.id) })),
    },
  }) as PublicKeyCredential | null;
  if (!credential) throw new Error('Passkey verification was cancelled.');
  const response = credential.response as AuthenticatorAssertionResponse;
  return {
    id: credential.id, rawId: bufferToB64url(credential.rawId), type: credential.type,
    response: {
      clientDataJSON: bufferToB64url(response.clientDataJSON),
      authenticatorData: bufferToB64url(response.authenticatorData),
      signature: bufferToB64url(response.signature),
      userHandle: response.userHandle ? bufferToB64url(response.userHandle) : null,
    },
  };
}
export function parseReasons(reasons: unknown): string[] {
  if (Array.isArray(reasons)) return reasons.map(String);
  if (typeof reasons === 'string' && reasons) {
    try { const parsed = JSON.parse(reasons); return Array.isArray(parsed) ? parsed.map(String) : [reasons]; }
    catch { return [reasons]; }
  }
  return [];
}
export const fmtDateTime = (value?: string | null) => value ? new Date(value.replace(' ', 'T') + (value.includes('T') || value.endsWith('Z') ? '' : 'Z')).toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short' }) : '—';
