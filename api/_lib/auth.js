// Password login for the bookings admin page. A successful login sets a
// signed, HttpOnly session cookie; no session data is stored server side.

import crypto from 'node:crypto';

const COOKIE = 'af_admin';
const SESSION_HOURS = 12;

function secret() {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error('SESSION_SECRET must be set (32+ random characters)');
  return s;
}

const sign = payload => crypto.createHmac('sha256', secret()).update(payload).digest('base64url');

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

export function checkPassword(password) {
  const expected = process.env.ADMIN_PASSWORD;
  if (!expected) throw new Error('ADMIN_PASSWORD must be set');
  return typeof password === 'string' && safeEqual(password, expected);
}

const secure = () => (process.env.VERCEL ? '; Secure' : '');

export function sessionCookie() {
  const payload = Buffer.from(JSON.stringify({ exp: Date.now() + SESSION_HOURS * 3600e3 })).toString('base64url');
  return `${COOKIE}=${payload}.${sign(payload)}; HttpOnly${secure()}; SameSite=Strict; Path=/; Max-Age=${SESSION_HOURS * 3600}`;
}

export const clearCookie = () => `${COOKIE}=; HttpOnly${secure()}; SameSite=Strict; Path=/; Max-Age=0`;

export function isAuthed(req) {
  const raw = (req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith(COOKIE + '='));
  if (!raw) return false;
  const [payload, sig] = raw.slice(COOKIE.length + 1).split('.');
  if (!payload || !sig || !safeEqual(sig, sign(payload))) return false;
  try {
    return JSON.parse(Buffer.from(payload, 'base64url').toString()).exp > Date.now();
  } catch {
    return false;
  }
}

function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
}

// Shared request guard. Returns true if the request may proceed.
export function guard(req, res, { methods = ['POST'], auth = false } = {}) {
  res.setHeader('Cache-Control', 'no-store');
  if (!methods.includes(req.method)) {
    res.status(405).json({ error: 'Method not allowed' });
    return false;
  }
  if (req.method !== 'GET' && !sameOrigin(req)) {
    res.status(403).json({ error: 'Bad origin' });
    return false;
  }
  if (auth && !isAuthed(req)) {
    res.status(401).json({ error: 'Please log in again' });
    return false;
  }
  return true;
}
