// Booking emails through Resend. Without RESEND_API_KEY, emails are skipped
// (the booking itself still goes through and shows on the admin page).

export async function sendEmail({ to, subject, text, replyTo }) {
  const { RESEND_API_KEY, BOOKING_FROM = 'Adamson Farms <onboarding@resend.dev>' } = process.env;
  if (!RESEND_API_KEY || !to) return false;
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: BOOKING_FROM, to: [to], subject, text, ...(replyTo && { reply_to: replyTo }) }),
  });
  if (!res.ok) throw new Error(`Email failed: ${res.status} ${await res.text()}`);
  return true;
}
