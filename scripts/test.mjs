// Booking API tests against the in-memory store. Usage: npm test
import assert from 'node:assert/strict';

delete process.env.VERCEL;
delete process.env.KV_REST_API_URL;
delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.RESEND_API_KEY;
process.env.ADMIN_PASSWORD = 'test-password';
process.env.SESSION_SECRET = 'x'.repeat(40);

const { config, now } = await import('../api/_lib/bookings.js');
const { dayStatus, openTimes } = await import('../js/schedule.js');
const book = (await import('../api/book.js')).default;
const availability = (await import('../api/availability.js')).default;
const admin = (await import('../api/admin.js')).default;
const login = (await import('../api/login.js')).default;

// Keep the tests working after the configured season ends
const t = now();
config.season = { start: t.date, end: `${Number(t.date.slice(0, 4)) + 1}-12-31` };
config.closedDates = [];

function call(handler, { method = 'POST', body, query = {}, cookie, ip = '1.1.1.1' } = {}) {
  return new Promise(resolve => {
    const req = { method, body, query, headers: { host: 'localhost', 'x-real-ip': ip, ...(cookie && { cookie }) } };
    const headers = {};
    const res = {
      statusCode: 200,
      setHeader: (k, v) => { headers[k.toLowerCase()] = v; },
      status(c) { this.statusCode = c; return this; },
      json(data) { resolve({ status: this.statusCode, data, headers }); return this; },
    };
    handler(req, res);
  });
}

// First two open dates from tomorrow on
const dates = [];
for (let i = 1; dates.length < 2 && i < 400; i++) {
  const d = new Date(Date.parse(t.date + 'T00:00:00Z') + i * 864e5).toISOString().slice(0, 10);
  if (dayStatus(config, d, t) === 'open') dates.push(d);
}
const [d1, d2] = dates;
const classic = config.rides[0];
const twilight = config.rides.find(r => r.times);
const guest = { name: 'Test Guest', email: 'guest@example.com', phone: '555 123 4567', guests: 2 };
let ipN = 0;
const freshIp = () => `10.0.0.${++ipN}`;

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log('  ok', name);
}

await test('books an open slot', async () => {
  const r = await call(book, { body: { ...guest, ride: classic.id, date: d1, time: config.times[0] }, ip: freshIp() });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.match(r.data.booking.id, /^AF-[A-Z0-9]{6}$/);
});

await test('refuses the same slot twice', async () => {
  const r = await call(book, { body: { ...guest, ride: classic.id, date: d1, time: config.times[0] }, ip: freshIp() });
  assert.equal(r.status, 409);
});

await test('only one of many simultaneous bookings for a slot wins', async () => {
  const results = await Promise.all(Array.from({ length: 8 }, () =>
    call(book, { body: { ...guest, ride: classic.id, date: d1, time: config.times[1] }, ip: freshIp() })));
  assert.equal(results.filter(r => r.status === 200).length, config.sleighs);
});

await test('availability reports booked slots', async () => {
  const r = await call(availability, { method: 'GET', query: { month: d1.slice(0, 7) } });
  assert.equal(r.status, 200);
  assert.equal(r.data.booked[d1][config.times[0]], 1);
  assert.ok(!openTimes(config, classic, d1, r.data.now, r.data.booked[d1]).includes(config.times[0]));
});

await test('rejects bad input', async () => {
  const bad = [
    { ride: 'nope', date: d1, time: config.times[2] },
    { ride: classic.id, date: '2020-01-01', time: config.times[2] },
    { ride: classic.id, date: d1, time: '03:00' },
    ...(twilight ? [{ ride: twilight.id, date: d1, time: config.times[0] }] : []),
    { ride: classic.id, date: d1, time: config.times[2], guests: classic.maxGuests + 1 },
    { ride: classic.id, date: d1, time: config.times[2], email: 'not-an-email' },
    { ride: classic.id, date: d1, time: config.times[2], phone: '12' },
  ];
  for (const b of bad) {
    const r = await call(book, { body: { ...guest, ...b }, ip: freshIp() });
    assert.equal(r.status, 400, JSON.stringify(b));
  }
});

await test('honeypot pretends success but books nothing', async () => {
  const r = await call(book, { body: { ...guest, ride: classic.id, date: d1, time: config.times[3], website: 'spam.com' }, ip: freshIp() });
  assert.equal(r.status, 200);
  const again = await call(book, { body: { ...guest, ride: classic.id, date: d1, time: config.times[3] }, ip: freshIp() });
  assert.equal(again.status, 200);
});

await test('rate limits one visitor', async () => {
  const statuses = [];
  for (let i = 0; i < 11; i++) statuses.push((await call(book, { body: { ride: 'nope' }, ip: '9.9.9.9' })).status);
  assert.equal(statuses.at(-1), 429);
});

await test('admin needs login', async () => {
  assert.equal((await call(admin, { method: 'GET' })).status, 401);
  assert.equal((await call(login, { body: { password: 'wrong' } })).status, 401);
});

let cookie;
await test('admin login, list, cancel frees the slot', async () => {
  const l = await call(login, { body: { password: 'test-password' }, ip: freshIp() });
  assert.equal(l.status, 200);
  cookie = l.headers['set-cookie'].split(';')[0];
  const list = await call(admin, { method: 'GET', cookie });
  const target = list.data.bookings.find(b => b.date === d1 && b.time === config.times[0]);
  assert.ok(target);
  const c = await call(admin, { body: { action: 'cancel', id: target.id }, cookie });
  assert.equal(c.data.bookings.find(b => b.id === target.id).status, 'cancelled');
  const rebook = await call(book, { body: { ...guest, ride: classic.id, date: d1, time: config.times[0] }, ip: freshIp() });
  assert.equal(rebook.status, 200);
});

await test('closed days cannot be booked until reopened', async () => {
  await call(admin, { body: { action: 'block', date: d2 }, cookie });
  const r = await call(book, { body: { ...guest, ride: classic.id, date: d2, time: config.times[0] }, ip: freshIp() });
  assert.equal(r.status, 409);
  const a = await call(availability, { method: 'GET', query: { month: d2.slice(0, 7) } });
  assert.ok(a.data.blocked.includes(d2));
  await call(admin, { body: { action: 'unblock', date: d2 }, cookie });
  const r2 = await call(book, { body: { ...guest, ride: classic.id, date: d2, time: config.times[0] }, ip: freshIp() });
  assert.equal(r2.status, 200);
});

await test('login locks out after 5 wrong passwords', async () => {
  const statuses = [];
  for (let i = 0; i < 6; i++) statuses.push((await call(login, { body: { password: 'nope' }, ip: '8.8.8.8' })).status);
  assert.deepEqual(statuses, [401, 401, 401, 401, 401, 429]);
});

console.log(`\n${passed} tests passed`);
