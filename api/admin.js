import { guard } from './_lib/auth.js';
import { listBookings, blockedDates, cancelBooking, setBlocked, now, BookingError } from './_lib/bookings.js';

// GET: upcoming bookings and blocked dates (401 when logged out)
// POST {action: 'cancel', id} | {action: 'block' | 'unblock', date}
export default async function handler(req, res) {
  if (!guard(req, res, { methods: ['GET', 'POST'], auth: true })) return;
  try {
    if (req.method === 'POST') {
      const { action, id, date } = req.body ?? {};
      if (action === 'cancel') await cancelBooking(id);
      else if (action === 'block' || action === 'unblock') await setBlocked(date, action === 'block');
      else return res.status(400).json({ error: 'Unknown action' });
    }
    const [bookings, blocked] = await Promise.all([listBookings(), blockedDates()]);
    res.status(200).json({ today: now().date, bookings, blocked });
  } catch (e) {
    if (e instanceof BookingError) return res.status(e.status).json({ error: e.message });
    console.error(e);
    res.status(500).json({ error: 'Something went wrong. Please try again.' });
  }
}
