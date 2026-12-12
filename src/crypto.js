// Fælles krypto-hjælpere (virker både i Cloudflare Workers og Node).
const enc = new TextEncoder();
const ITER = 100000; // Workers' maksimum for PBKDF2

export const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
export const randomToken = (n = 32) =>
  b64(crypto.getRandomValues(new Uint8Array(n))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export async function sha256(text) {
  return b64(await crypto.subtle.digest('SHA-256', enc.encode(text)));
}

export async function hashPassword(password, saltB64) {
  const salt = saltB64 ? Uint8Array.from(atob(saltB64), c => c.charCodeAt(0)) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITER }, key, 256);
  return { hash: b64(bits), salt: b64(salt) };
}

export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

export function passwordProblem(pw) {
  if (typeof pw !== 'string' || pw.length < 8) return 'Mindst 8 tegn';
  if (!/[a-zæøå]/.test(pw)) return 'Mindst ét lille bogstav';
  if (!/[A-ZÆØÅ]/.test(pw)) return 'Mindst ét stort bogstav';
  if (!/[0-9]/.test(pw)) return 'Mindst ét tal';
  return null;
}
