// Profile picture / logo validation (free D1 storage, no paid service).
// The browser resizes to at most 256x256 and compresses under the byte
// limit below; the server re-validates everything so a hand-crafted
// request cannot store an oversize or non-image payload in D1.

export const MAX_PROFILE_IMAGE_BYTES = 60 * 1024; // ~60 KB binary
export const MAX_PROFILE_IMAGE_DIMENSION = 256;
const ALLOWED = new Map([
  ['image/jpeg', [0xff, 0xd8, 0xff]],
  ['image/png', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
  ['image/webp', null], // RIFF....WEBP checked separately
]);
const DATA_URL_RE = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/;

function decodeBase64(b64) {
  // atob exists in Workers and modern Node; reject anything malformed.
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * Validate a profile image data URL (or null to remove).
 * Returns { ok: true, image: string|null, bytes, mime } or
 * { ok: false, error } with a calm user-facing message.
 */
export function validateProfileImage(value) {
  if (value === null || value === undefined || value === '') {
    return { ok: true, image: null, bytes: 0, mime: null };
  }
  if (typeof value !== 'string') {
    return { ok: false, error: 'Choose an image file (JPEG, PNG or WebP) for the picture.' };
  }
  const match = DATA_URL_RE.exec(value.trim());
  if (!match) {
    return { ok: false, error: 'That file is not a supported picture. Use a JPEG, PNG or WebP image.' };
  }
  const [, mime, b64] = match;
  if (b64.length % 4 !== 0) {
    return { ok: false, error: 'That picture could not be read. Choose the image again.' };
  }
  let bytes;
  try { bytes = decodeBase64(b64); } catch {
    return { ok: false, error: 'That picture could not be read. Choose the image again.' };
  }
  if (bytes.length === 0) {
    return { ok: false, error: 'That picture is empty. Choose another image.' };
  }
  if (bytes.length > MAX_PROFILE_IMAGE_BYTES) {
    return { ok: false, error: `That picture is too large (${Math.ceil(bytes.length / 1024)} KB). Pictures are resized to 256×256 and must be under ${MAX_PROFILE_IMAGE_BYTES / 1024} KB — choose a smaller image.` };
  }
  // Magic bytes must match the declared type (no disguised payloads).
  if (mime === 'image/webp') {
    const riff = String.fromCharCode(...bytes.slice(0, 4));
    const webp = String.fromCharCode(...bytes.slice(8, 12));
    if (riff !== 'RIFF' || webp !== 'WEBP') {
      return { ok: false, error: 'That file is not a valid WebP picture. Choose another image.' };
    }
  } else {
    const magic = ALLOWED.get(mime);
    if (!magic.every((b, i) => bytes[i] === b)) {
      return { ok: false, error: 'That file does not look like a real picture. Choose a JPEG, PNG or WebP image.' };
    }
  }
  return { ok: true, image: `data:${mime};base64,${b64}`, bytes: bytes.length, mime };
}
