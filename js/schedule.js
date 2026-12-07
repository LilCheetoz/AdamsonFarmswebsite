// Schedule rules shared by the booking page (browser) and the API (server),
// so both always agree on which days and times can be booked.
// Dates are farm-local 'YYYY-MM-DD' strings and times are 'HH:MM'.

export const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function isDateStr(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !isNaN(d) && d.toISOString().slice(0, 10) === s;
}

export const isMonthStr = s => typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);

const dayNumber = date => Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10)) / 86400000;

export const weekday = date => new Date(date + 'T00:00:00Z').getUTCDay();

export function toMinutes(time) {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

// Current date and minutes-past-midnight at the farm, whatever the visitor's time zone
export function farmNow(timeZone, at = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(at).map(p => [p.type, p.value])
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: +parts.hour * 60 + +parts.minute };
}

// 'open' | 'past' | 'closed' | 'out-of-season' (blocked dates are checked separately, server side)
export function dayStatus(config, date, now) {
  if (date < config.season.start || date > config.season.end) return 'out-of-season';
  if (date < now.date) return 'past';
  if (!config.openDays.includes(DAY_NAMES[weekday(date)])) return 'closed';
  if ((config.closedDates || []).includes(date)) return 'closed';
  return 'open';
}

export function rideTimes(config, ride) {
  return ride.times ? config.times.filter(t => ride.times.includes(t)) : config.times;
}

export function tooSoon(config, date, time, now) {
  const minutesAway = (dayNumber(date) - dayNumber(now.date)) * 1440 + toMinutes(time) - now.minutes;
  return minutesAway < (config.minNoticeHours || 0) * 60;
}

// Times still free for this ride on this date. `booked` maps time -> parties booked.
export function openTimes(config, ride, date, now, booked = {}) {
  if (dayStatus(config, date, now) !== 'open') return [];
  return rideTimes(config, ride).filter(t => !tooSoon(config, date, t, now) && (booked[t] || 0) < config.sleighs);
}

export function formatTime(time) {
  const [h, m] = time.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}

export function formatDate(date, opts = { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) {
  return new Date(date + 'T12:00:00Z').toLocaleDateString('en-US', { ...opts, timeZone: 'UTC' });
}

export const formatPrice = n => '$' + Number(n).toLocaleString('en-US');
