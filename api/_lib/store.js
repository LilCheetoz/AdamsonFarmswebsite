// Bookings live in Upstash Redis (the KV_REST_API_* or UPSTASH_REDIS_REST_*
// variables Vercel's Upstash integration adds). Without them, a local run
// (npm run dev, tests) uses an in-memory store that forgets everything on
// restart; on Vercel a missing store is an error, so bookings are never lost.

export class StoreMissing extends Error {}

function remote() {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url, token } : null;
}

// Runs the commands in order and returns their results.
export async function redis(...commands) {
  const r = remote();
  if (!r) {
    if (process.env.VERCEL) throw new StoreMissing('No Upstash Redis store is connected to this project');
    return commands.map(runMemory);
  }
  const res = await fetch(r.url + '/pipeline', {
    method: 'POST',
    headers: { Authorization: `Bearer ${r.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(commands.map(c => c.map(String))),
  });
  if (!res.ok) throw new Error(`Upstash ${res.status}: ${await res.text()}`);
  const out = await res.json();
  const failed = out.find(o => o.error);
  if (failed) throw new Error(`Upstash: ${failed.error}`);
  return out.map(o => o.result);
}

// --- In-memory stand-in for local development: just the commands this site uses ---

const mem = new Map();
const expiries = new Map();

function live(key) {
  const exp = expiries.get(key);
  if (exp && exp <= Date.now()) { mem.delete(key); expiries.delete(key); }
  return mem.get(key);
}

function runMemory([cmd, key, ...args]) {
  const v = live(key);
  switch (cmd.toUpperCase()) {
    case 'GET': return v ?? null;
    case 'SET': mem.set(key, String(args[0])); return 'OK';
    case 'INCR': { const n = Number(v ?? 0) + 1; mem.set(key, String(n)); return n; }
    case 'EXPIRE': if (!(args[1] === 'NX' && expiries.has(key))) expiries.set(key, Date.now() + args[0] * 1000); return 1;
    case 'TTL': return expiries.has(key) ? Math.ceil((expiries.get(key) - Date.now()) / 1000) : -1;
    case 'DEL': return mem.delete(key) ? 1 : 0;
    case 'HINCRBY': {
      const h = v ?? new Map(); mem.set(key, h);
      const n = Number(h.get(args[0]) ?? 0) + Number(args[1]); h.set(args[0], String(n)); return n;
    }
    case 'HGETALL': return v ? [...v].flat() : [];
    case 'SADD': { const s = v ?? new Set(); mem.set(key, s); const had = s.has(String(args[0])); s.add(String(args[0])); return had ? 0 : 1; }
    case 'SREM': return v?.delete(String(args[0])) ? 1 : 0;
    case 'SMEMBERS': return v ? [...v] : [];
    case 'SISMEMBER': return v?.has(String(args[0])) ? 1 : 0;
    case 'ZADD': { const z = v ?? new Map(); mem.set(key, z); z.set(String(args[1]), Number(args[0])); return 1; }
    case 'ZRANGE': { // ZRANGE key min max BYSCORE LIMIT offset count
      const [min, max, , , offset, count] = args;
      const num = x => (x === '+inf' ? Infinity : x === '-inf' ? -Infinity : Number(x));
      return [...(v ?? [])].filter(([, s]) => s >= num(min) && s <= num(max))
        .sort((a, b) => a[1] - b[1]).slice(Number(offset), Number(offset) + Number(count)).map(([m]) => m);
    }
    default: throw new Error(`Memory store does not support ${cmd}`);
  }
}

// Turns HGETALL's flat [field, value, ...] reply into an object of numbers
export function hashToCounts(flat) {
  const out = {};
  for (let i = 0; i < flat.length; i += 2) if (Number(flat[i + 1]) > 0) out[flat[i]] = Number(flat[i + 1]);
  return out;
}

export function clientIp(req) {
  // Vercel sets these itself; a client can't spoof them
  return String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || 'unknown').split(',')[0].trim();
}

// Counts one hit against a fixed window. Returns true while under the limit.
export async function underLimit(name, limit, windowSeconds) {
  const key = `rl:${name}`;
  const [count] = await redis(['INCR', key], ['EXPIRE', key, windowSeconds, 'NX']);
  return count <= limit;
}
