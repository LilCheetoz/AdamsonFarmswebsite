import { guard, checkPassword, sessionCookie, clearCookie } from './_lib/auth.js';
import { clientIp, redis } from './_lib/store.js';

const MAX_ATTEMPTS = 5;
const LOCK_SECONDS = 15 * 60;

// POST {password} logs in; POST {logout: true} logs out
export default async function handler(req, res) {
  if (!guard(req, res)) return;
  if (req.body?.logout) {
    res.setHeader('Set-Cookie', clearCookie());
    return res.status(200).json({ ok: true });
  }

  const key = `login-attempts:${clientIp(req)}`;
  try {
    // Count every attempt before checking it, so parallel guesses can't slip past the limit
    const [attempts, , ttl] = await redis(['INCR', key], ['EXPIRE', key, LOCK_SECONDS, 'NX'], ['TTL', key]);
    if (attempts > MAX_ATTEMPTS) {
      res.setHeader('Retry-After', String(ttl));
      return res.status(429).json({ error: `Too many wrong passwords. Try again in ${Math.ceil(ttl / 60)} minutes.` });
    }
    if (!checkPassword(req.body?.password)) {
      await new Promise(r => setTimeout(r, 1000));
      return res.status(401).json({ error: 'Wrong password' });
    }
    await redis(['DEL', key]);
    res.setHeader('Set-Cookie', sessionCookie());
    res.status(200).json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Sign-in is not available right now.' });
  }
}
