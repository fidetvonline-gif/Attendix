// Institution email verification helpers + email provider abstraction.
//
// Delivery routes (first configured wins):
//  1. Cloudflare Email Service binding `EMAIL` (env.EMAIL.send) — needs a
//     sending domain onboarded in Cloudflare Email Service (DNS records
//     added by Cloudflare) and, on Workers Free, only delivers to verified
//     destination addresses; arbitrary recipients need Workers Paid.
//  2. Resend API — env.RESEND_API_KEY + env.EMAIL_FROM (verified domain in
//     Resend, DNS records added by the account owner). Free tier exists.
// If neither is configured, sendVerificationEmail returns
// { delivery: 'not_configured' } — the API never fakes a sent code.

export function isEduNgEmail(email) {
  const value = String(email ?? '').trim().toLowerCase();
  // local@sub.domain.edu.ng — Nigerian institution domain suffix.
  return /^[^\s@]+@([a-z0-9-]+\.)+edu\.ng$/.test(value);
}

export function generateVerificationToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function generateVerificationCode() {
  const n = crypto.getRandomValues(new Uint32Array(1))[0] % 1000000;
  return String(n).padStart(6, '0');
}

export const VERIFICATION_TTL_MINUTES = 30;
export const VERIFICATION_MAX_ATTEMPTS = 5;
export const VERIFICATION_RESEND_COOLDOWN_SECONDS = 60;

export function emailProviderConfigured(env) {
  if (env?.EMAIL && typeof env.EMAIL.send === 'function') return 'cloudflare';
  if (env?.RESEND_API_KEY && env?.EMAIL_FROM) return 'resend';
  return null;
}

export async function sendVerificationEmail(env, { to, code, organisationName, verifyUrl }) {
  const subject = `Your Attendix verification code: ${code}`;
  const text = [
    `Hello,`,
    ``,
    `Use this 6-digit code to verify the institution email for ${organisationName} on Attendix:`,
    ``,
    code,
    ``,
    ...(verifyUrl ? [`Or verify with this link (single use):`, verifyUrl, ``] : []),
    `The code and link expire in ${VERIFICATION_TTL_MINUTES} minutes. If you did not create this account, ignore this email.`,
    ``,
    `Attendix`,
  ].join('\n');
  return sendEmail(env, { to, subject, text });
}

/** Temporary-password email after an admin/Super Admin password reset. */
export async function sendPasswordResetEmail(env, { to, name, organisationName, temporaryPassword, loginUrl }) {
  const subject = 'Your Attendix password was reset';
  const text = [
    `Hello ${name || ''},`.trim(),
    ``,
    `Your Attendix password for ${organisationName} was reset by your administrator.`,
    `Sign in with this temporary password, then choose a new password in Settings:`,
    ``,
    temporaryPassword,
    ``,
    ...(loginUrl ? [`Sign in: ${loginUrl}`, ``] : []),
    `If you did not expect this reset, contact your organisation administrator immediately.`,
    ``,
    `Attendix`,
  ].join('\n');
  return sendEmail(env, { to, subject, text });
}

export async function sendEmail(env, { to, subject, text }) {
  const provider = emailProviderConfigured(env);
  if (!provider) return { delivery: 'not_configured', provider: null };
  try {
    if (provider === 'cloudflare') {
      const from = env.EMAIL_FROM || 'Attendix <no-reply@fidetv.online>';
      await env.EMAIL.send({ from, to, subject, text });
    } else {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${env.RESEND_API_KEY}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ from: env.EMAIL_FROM, to: [to], subject, text }),
      });
      if (!res.ok) return { delivery: 'failed', provider };
    }
    return { delivery: 'sent', provider };
  } catch {
    return { delivery: 'failed', provider };
  }
}
