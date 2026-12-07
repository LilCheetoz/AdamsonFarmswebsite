import { guard } from './_lib/auth.js';
import { monthAvailability, BookingError } from './_lib/bookings.js';
import { StoreMissing } from './_lib/store.js';

// GET /api/availability?month=YYYY-MM -> blocked dates and booked counts for that month
export default async function handler(req, res) {
  if (!guard(req, res, { methods: ['GET'] })) return;
  try {
    res.status(200).json(await monthAvailability(String(req.query.month || '')));
  } catch (e) {
    if (e instanceof BookingError) return res.status(e.status).json({ error: e.message });
    console.error(e);
    res.status(e instanceof StoreMissing ? 503 : 500).json({ error: 'Could not load availability. Please try again, or give us a call.' });
  }
}
