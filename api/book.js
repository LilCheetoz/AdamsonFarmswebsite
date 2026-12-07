import { guard } from './_lib/auth.js';
import { createBooking, guestEmail, ownerEmail, BookingError } from './_lib/bookings.js';
import { clientIp, underLimit, StoreMissing } from './_lib/store.js';
import { sendEmail } from './_lib/email.js';

export default async function handler(req, res) {
  if (!guard(req, res)) return;
  const body = req.body ?? {};

  // Hidden field only bots fill in: pretend it worked
  if (body.website) return res.status(200).json({ ok: true, booking: { id: 'AF-RECEIVED' } });

  try {
    if (!(await underLimit(`book:${clientIp(req)}`, 10, 3600))) {
      return res.status(429).json({ error: 'Too many booking attempts. Please call us to book.' });
    }
    const booking = await createBooking(body);

    const sent = await Promise.allSettled([sendEmail(guestEmail(booking)), sendEmail(ownerEmail(booking))]);
    sent.filter(s => s.status === 'rejected').forEach(s => console.error(s.reason));

    const { id, rideName, date, time, guests, price, priceUnit, email } = booking;
    res.status(200).json({
      ok: true,
      booking: { id, rideName, date, time, guests, price, priceUnit, email },
      emailed: sent[0].status === 'fulfilled' && sent[0].value === true,
    });
  } catch (e) {
    if (e instanceof BookingError) return res.status(e.status).json({ error: e.message });
    console.error(e);
    res.status(e instanceof StoreMissing ? 503 : 500).json({ error: 'Something went wrong and your ride was not booked. Please try again, or give us a call.' });
  }
}
