// Booking rules and storage.
//
// Redis keys:
//   day:{date}      hash  time -> parties booked (never above config.sleighs)
//   booking:{id}    JSON  one booking
//   bookings        zset  booking ids, scored by ride start (for the admin list)
//   blocked         set   dates the owner has closed (weather, private events)

import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { redis, hashToCounts } from './store.js';
import { dayStatus, rideTimes, tooSoon, farmNow, isDateStr, isMonthStr, formatDate, formatTime, formatPrice } from '../../js/schedule.js';

export const config = JSON.parse(readFileSync(path.join(process.cwd(), 'data', 'booking-config.json'), 'utf8'));

export class BookingError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

export const now = () => farmNow(config.business.timeZone);

const score = (date, time) => Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10)) / 60000 + Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

export async function monthAvailability(month) {
  if (!isMonthStr(month)) throw new BookingError('Bad month');
  const [y, m] = month.split('-').map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const t = now();
  const dates = Array.from({ length: days }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)
    .filter(d => dayStatus(config, d, t) === 'open');
  const [blocked, ...hashes] = await redis(['SMEMBERS', 'blocked'], ...dates.map(d => ['HGETALL', `day:${d}`]));
  const booked = {};
  dates.forEach((d, i) => { const c = hashToCounts(hashes[i]); if (Object.keys(c).length) booked[d] = c; });
  return { month, now: t, blocked: blocked.filter(d => d.startsWith(month)), booked };
}

const clean = (v, max) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : '');

export function validate(body) {
  const ride = config.rides.find(r => r.id === body?.ride);
  if (!ride) throw new BookingError('Please choose a ride.');
  const { date, time } = body;
  if (!isDateStr(date)) throw new BookingError('Please choose a date.');
  const t = now();
  const status = dayStatus(config, date, t);
  if (status !== 'open') throw new BookingError(status === 'past' ? 'That date has passed.' : 'We are not running rides that day.');
  if (!rideTimes(config, ride).includes(time)) throw new BookingError('Please choose a time.');
  if (tooSoon(config, date, time, t)) throw new BookingError(`Rides need to be booked at least ${config.minNoticeHours} hours ahead. Please call us for same-day rides.`);
  const guests = Number(body.guests);
  if (!Number.isInteger(guests) || guests < 1 || guests > ride.maxGuests) throw new BookingError(`The ${ride.name} takes 1 to ${ride.maxGuests} guests.`);
  const name = clean(body.name, 80);
  const email = clean(body.email, 120).toLowerCase();
  const phone = clean(body.phone, 30);
  const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : '';
  if (name.length < 2) throw new BookingError('Please enter your name.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new BookingError('Please enter a valid email address.');
  if (phone.replace(/\D/g, '').length < 7) throw new BookingError('Please enter a phone number we can reach you on.');
  return { ride, date, time, guests, name, email, phone, notes };
}

function newId() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return 'AF-' + Array.from(crypto.randomBytes(6), b => alphabet[b % alphabet.length]).join('');
}

export async function createBooking(body) {
  const b = validate(body);
  const dayKey = `day:${b.date}`;

  const [isBlocked] = await redis(['SISMEMBER', 'blocked', b.date]);
  if (isBlocked) throw new BookingError('Sorry, we are closed that day. Please pick another date.', 409);

  // HINCRBY is atomic, so two people booking the last sleigh at once can't both get it
  const [count] = await redis(['HINCRBY', dayKey, b.time, 1]);
  if (count > config.sleighs) {
    await redis(['HINCRBY', dayKey, b.time, -1]);
    throw new BookingError('Sorry, that time was just booked. Please pick another.', 409);
  }

  const booking = {
    id: newId(), status: 'confirmed', createdAt: new Date().toISOString(),
    ride: b.ride.id, rideName: b.ride.name, price: b.ride.price, priceUnit: b.ride.priceUnit,
    date: b.date, time: b.time, guests: b.guests, name: b.name, email: b.email, phone: b.phone, notes: b.notes,
  };
  try {
    await redis(['SET', `booking:${booking.id}`, JSON.stringify(booking)], ['ZADD', 'bookings', score(b.date, b.time), booking.id]);
  } catch (e) {
    await redis(['HINCRBY', dayKey, b.time, -1]).catch(() => {});
    throw e;
  }
  return booking;
}

export async function getBooking(id) {
  const [raw] = await redis(['GET', `booking:${id}`]);
  return raw ? JSON.parse(raw) : null;
}

export async function listBookings({ from = now().date, limit = 500 } = {}) {
  const ids = await redis(['ZRANGE', 'bookings', score(from, '00:00'), '+inf', 'BYSCORE', 'LIMIT', 0, limit]).then(r => r[0]);
  if (!ids.length) return [];
  const raws = await redis(...ids.map(id => ['GET', `booking:${id}`]));
  return raws.filter(Boolean).map(r => JSON.parse(r));
}

export async function cancelBooking(id) {
  const b = typeof id === 'string' && (await getBooking(id));
  if (!b) throw new BookingError('Booking not found', 404);
  if (b.status === 'cancelled') return b;
  b.status = 'cancelled';
  b.cancelledAt = new Date().toISOString();
  await redis(['SET', `booking:${b.id}`, JSON.stringify(b)], ['HINCRBY', `day:${b.date}`, b.time, -1]);
  return b;
}

export async function setBlocked(date, blocked) {
  if (!isDateStr(date)) throw new BookingError('Bad date');
  await redis([blocked ? 'SADD' : 'SREM', 'blocked', date]);
}

export async function blockedDates() {
  const [dates] = await redis(['SMEMBERS', 'blocked']);
  return dates.filter(d => d >= now().date).sort();
}

// --- Email text ---

export function describe(b) {
  return [
    `Ride:    ${b.rideName}`,
    `When:    ${formatDate(b.date)} at ${formatTime(b.time)}`,
    `Guests:  ${b.guests}`,
    `Price:   ${formatPrice(b.price)} ${b.priceUnit}`,
    `Booking: ${b.id}`,
  ].join('\n');
}

export function guestEmail(b) {
  const biz = config.business;
  return {
    to: b.email,
    replyTo: process.env.OWNER_EMAIL,
    subject: `Your sleigh ride is booked: ${formatDate(b.date, { weekday: 'short', month: 'short', day: 'numeric' })} at ${formatTime(b.time)}`,
    text: `Hi ${b.name},

Thanks for booking with ${biz.name}! Here are your details:

${describe(b)}

Please arrive 15 minutes early to meet the horses and get settled.${biz.address ? '\n' + biz.address : ''}

${biz.payment}

Hot chocolate, coffee and cookies are on us, and the fire is yours for as long as you like after the ride.
Dress warmly: hats, gloves and boots. We bring the blankets.
If the weather turns unsafe for the horses we'll call you to reschedule.

Need to change or cancel? Call us at ${biz.phone} or reply to this email.

See you on the trail,
${biz.name}`,
  };
}

export function ownerEmail(b) {
  return {
    to: process.env.OWNER_EMAIL,
    replyTo: b.email,
    subject: `New booking: ${formatDate(b.date, { weekday: 'short', month: 'short', day: 'numeric' })} ${formatTime(b.time)}, ${b.name} (${b.guests})`,
    text: `${describe(b)}

Name:   ${b.name}
Email:  ${b.email}
Phone:  ${b.phone}
Notes:  ${b.notes || '(none)'}`,
  };
}
