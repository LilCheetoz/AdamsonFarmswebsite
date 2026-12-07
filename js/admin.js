import { formatDate, formatTime, formatPrice } from './schedule.js';

const $ = s => document.querySelector(s);
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.flat().filter(c => c != null));
  return node;
}

async function api(method, body) {
  const res = await fetch('/api/admin', {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body && JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { showLogin(); throw new Error(''); }
  if (!res.ok) throw new Error(data.error || 'Something went wrong');
  return data;
}

function showLogin() {
  $('#app').hidden = true;
  $('#login').hidden = false;
  $('#password').focus();
}

async function load(method = 'GET', body) {
  $('#app-error').textContent = '';
  try {
    render(await api(method, body));
  } catch (e) {
    $('#app-error').textContent = e.message;
  }
}

function render({ today, bookings, blocked }) {
  $('#login').hidden = true;
  $('#app').hidden = false;
  $('#block-date').min = today;

  $('#blocked').replaceChildren(...blocked.map(d => {
    const btn = el('button', { className: 'link-btn', type: 'button', textContent: 'Reopen' });
    btn.addEventListener('click', () => load('POST', { action: 'unblock', date: d }));
    return el('span', { className: 'chip' }, 'Closed ' + formatDate(d, { weekday: 'short', month: 'short', day: 'numeric' }), btn);
  }));

  const byDate = Map.groupBy ? Map.groupBy(bookings, b => b.date) : bookings.reduce((m, b) => m.set(b.date, [...(m.get(b.date) || []), b]), new Map());
  if (!bookings.length) {
    $('#days').replaceChildren(el('p', { className: 'panel muted', textContent: 'No upcoming bookings yet.' }));
    return;
  }
  $('#days').replaceChildren(...[...byDate].map(([date, list]) => {
    const live = list.filter(b => b.status !== 'cancelled');
    const guests = live.reduce((n, b) => n + b.guests, 0);
    return el('section', { className: 'panel day' },
      el('h2', {}, (date === today ? 'Today · ' : '') + formatDate(date),
        el('small', { textContent: `${live.length} ride${live.length === 1 ? '' : 's'}, ${guests} guest${guests === 1 ? '' : 's'}` })),
      ...list.map(row));
  }));
}

function row(b) {
  const cancelled = b.status === 'cancelled';
  let action = el('span', { className: 'tag', textContent: 'Cancelled' });
  if (!cancelled) {
    action = el('button', { className: 'link-btn', type: 'button', textContent: 'Cancel' });
    action.addEventListener('click', () => {
      if (confirm(`Cancel ${b.name}'s ride on ${formatDate(b.date)} at ${formatTime(b.time)}?\n\nThis frees the time slot. It does not email the guest, so let them know.`)) {
        load('POST', { action: 'cancel', id: b.id });
      }
    });
  }
  return el('div', { className: 'bk' + (cancelled ? ' cancelled' : '') },
    el('div', { className: 't', textContent: formatTime(b.time) }),
    el('div', { className: 'who' },
      el('strong', { textContent: `${b.name} · ${b.guests} guest${b.guests === 1 ? '' : 's'}` }),
      el('div', { className: 'tag', textContent: `${b.rideName} · ${formatPrice(b.price)} ${b.priceUnit} · ${b.id}` }),
      el('a', { href: 'tel:' + b.phone.replace(/[^\d+]/g, ''), textContent: b.phone }),
      el('a', { href: 'mailto:' + b.email, textContent: b.email }),
      b.notes ? el('p', { className: 'notes', textContent: b.notes }) : null),
    action);
}

$('#login-form').addEventListener('submit', async e => {
  e.preventDefault();
  $('#login-error').textContent = '';
  const res = await fetch('/api/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: $('#password').value }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { $('#login-error').textContent = data.error || 'Sign-in failed'; return; }
  $('#password').value = '';
  load();
});

$('#block-form').addEventListener('submit', e => {
  e.preventDefault();
  load('POST', { action: 'block', date: $('#block-date').value });
  $('#block-date').value = '';
});

$('#refresh').addEventListener('click', () => load());
$('#logout').addEventListener('click', async () => {
  await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ logout: true }) });
  showLogin();
});

load();
