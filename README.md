# Adamson Farms: Sleigh Rides

A one-page site with online booking. Static HTML/CSS/JS on Vercel, with a few serverless functions in `api/` and Upstash Redis for storage. There are no npm dependencies.

## Run locally

```
npm run dev     # http://localhost:3000  (admin at /admin, password: sleigh)
npm test        # booking API tests
```

Locally, bookings are kept in memory and are lost when the server restarts.

## Change rides, prices, times or the season

Everything lives in **`data/booking-config.json`**. The page, the booking calendar and the API all read from it.

| Field | Meaning |
|---|---|
| `business` | Name, phone, email, address, payment note, and the farm's `timeZone` |
| `season.start` / `season.end` | First and last bookable date |
| `openDays` | Days rides run (`"Sun"`…`"Sat"`) |
| `closedDates` | Holidays etc. (one-off closures can also be done from /admin) |
| `times` | Ride start times, `HH:MM` 24h |
| `sleighs` | How many parties can ride at the same time slot |
| `minNoticeHours` | How far ahead online bookings must be made |
| `rides[]` | Each ride: name, duration, price, `maxGuests`, and optional `times` to limit it to certain slots |

Don't rename a ride's `id` once bookings exist. Change the `name` instead.

## Deploy (Vercel)

1. Push to GitHub and import the repo in Vercel (framework preset: **Other**).
2. **Storage → Create → Upstash Redis**, then connect it to the project. This adds the `KV_REST_API_*` variables. Without it, booking returns an error on Vercel instead of losing bookings.
3. Add these environment variables (see `.env.example`):
   - `ADMIN_PASSWORD`: the owner's login for `/admin`
   - `SESSION_SECRET`: 32+ random characters
   - `RESEND_API_KEY`, `BOOKING_FROM`, `OWNER_EMAIL`: booking emails. Guest confirmations need a domain verified in Resend. The default `onboarding@resend.dev` sender can only email your own Resend account.
4. Redeploy.

## How booking works

- A guest picks a ride, date and time. The calendar only offers open days and free slots.
- `POST /api/book` checks everything again on the server and reserves the slot atomically, so the same slot can't be double-booked. It then emails the guest and the owner.
- `/admin` shows upcoming bookings by day, lets the owner cancel one (which frees the slot) and close or reopen whole days.
- Spam protection: a hidden honeypot field and 10 booking attempts per IP per hour. Admin login locks out for 15 minutes after 5 wrong passwords.
- No online payment: guests pay on arrival. Stripe deposits can be added later.
