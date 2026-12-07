import { dayStatus, openTimes, farmNow, formatDate, formatTime, formatPrice, weekday } from './schedule.js';

const $ = (sel, root = document) => root.querySelector(sel);
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('aria')) node.setAttribute('aria-' + k.slice(4).toLowerCase(), v);
    else node[k] = v;
  }
  node.append(...children.flat().filter(c => c != null));
  return node;
}

const state = { config: null, ride: null, date: null, time: null, view: null, months: {}, now: null };

const monthOf = date => date.slice(0, 7);
function addMonth(month, n) {
  const d = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7) - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}
const ride = () => state.config.rides.find(r => r.id === state.ride);

init();

async function init() {
  snow();
  navOnScroll();
  try {
    state.config = await fetch('/data/booking-config.json', { cache: 'no-cache' }).then(r => r.json());
  } catch {
    $('#booking-form').replaceWith(el('p', { className: 'form-error', textContent: 'Online booking is unavailable right now. Please call us to book.' }));
    return;
  }
  const c = state.config;
  state.now = farmNow(c.business.timeZone);
  state.ride = c.rides[0].id;

  fillBusiness(c);
  renderRideCards(c);
  renderRideOptions(c);
  renderGuests();

  const first = c.season.start > state.now.date ? c.season.start : state.now.date;
  state.view = monthOf(first > c.season.end ? c.season.end : first);
  renderCalendar();
  loadMonth(state.view);

  $('#calendar').addEventListener('click', onCalendarClick);
  $('#times').addEventListener('click', onTimeClick);
  $('#booking-form').addEventListener('submit', onSubmit);
  $('#booking-form').addEventListener('input', e => { e.target.removeAttribute('aria-invalid'); updateSummary(); });
  $('#book-another').addEventListener('click', bookAnother);
}

// ---------- Static content from the config ----------

function fillBusiness(c) {
  document.querySelectorAll('[data-biz]').forEach(n => {
    const v = c.business[n.dataset.biz];
    n.hidden = !v;
    if (!v) return;
    n.textContent = (n.dataset.prefix || '') + v;
    if (n.dataset.href === 'tel') n.href = 'tel:' + v.replace(/[^\d+]/g, '');
    if (n.dataset.href === 'mailto') n.href = 'mailto:' + v;
  });
  const longDays = { Sun: 'Sunday', Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday' };
  // Show runs like Wed–Sun as "Wednesday to Sunday" (week starting Monday)
  const order = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].filter(d => c.openDays.includes(d));
  const idx = order.map(d => ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(d));
  const run = idx.every((v, i) => i === 0 || v === idx[i - 1] + 1);
  $('#open-days').textContent = order.length === 7 ? 'every day'
    : run && order.length > 2 ? `${longDays[order[0]]} to ${longDays[order.at(-1)]}`
    : order.map(d => longDays[d] + 's').join(', ').replace(/, ([^,]*)$/, ' and $1');
  const fmt = d => formatDate(d, { month: 'long', day: 'numeric' });
  $('#season-range').textContent = `${fmt(c.season.start)} to ${fmt(c.season.end)}`;
  $('#year').textContent = state.now.date.slice(0, 4);
}

function renderRideCards(c) {
  const box = $('#ride-cards');
  box.replaceChildren(...c.rides.map(r => {
    const btn = el('a', { className: 'btn', href: '#book', textContent: 'Book this ride' });
    btn.addEventListener('click', () => selectRide(r.id));
    const times = r.times ? ` · ${formatTime(r.times[0])} onwards` : '';
    return el('article', { className: 'ride-card' },
      el('h3', { textContent: r.name }),
      el('p', { className: 'meta', textContent: `${r.duration} · up to ${r.maxGuests} guests${times}` }),
      el('p', { textContent: r.description }),
      r.includes?.length ? el('ul', { className: 'includes' }, r.includes.map(i => el('li', { textContent: i }))) : null,
      el('p', { className: 'price' }, formatPrice(r.price), el('small', { textContent: r.priceUnit })),
      btn);
  }));
  box.classList.toggle('single', c.rides.length === 1);
}

function renderRideOptions(c) {
  // Nothing to choose with only one ride: drop that step and renumber the rest
  if (c.rides.length === 1) {
    $('#ride-step').remove();
    document.querySelectorAll('.step .num').forEach((n, i) => { n.textContent = i + 1; });
    return;
  }
  $('#ride-options').replaceChildren(...c.rides.map(r => {
    const input = el('input', { type: 'radio', name: 'ride', value: r.id, checked: r.id === state.ride });
    input.addEventListener('change', () => selectRide(r.id));
    return el('label', { className: 'choice' }, input,
      el('span', {}, el('strong', { textContent: r.name }), el('small', { textContent: `${r.duration} · ${formatPrice(r.price)} ${r.priceUnit}` })));
  }));
}

function renderGuests() {
  const sel = $('#guests');
  const prev = Number(sel.value) || 2;
  const max = ride().maxGuests;
  sel.replaceChildren(...Array.from({ length: max }, (_, i) => el('option', { value: i + 1, textContent: i + 1 })));
  sel.value = Math.min(prev, max);
}

function selectRide(id) {
  state.ride = id;
  document.querySelectorAll('input[name="ride"]').forEach(i => { i.checked = i.value === id; });
  renderGuests();
  renderCalendar();
  renderTimes();
}

// ---------- Calendar ----------

async function loadMonth(month, { force = false } = {}) {
  if (state.months[month] && !force) return;
  try {
    const res = await fetch(`/api/availability?month=${month}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    state.months[month] = data;
    state.now = data.now;
    $('#cal-note').textContent = '';
  } catch (e) {
    $('#cal-note').textContent = e.message || 'Could not load availability. Please refresh, or call us to book.';
    return;
  }
  if (month === state.view) { renderCalendar(); renderTimes(); }
}

function bounds() {
  const c = state.config;
  const start = monthOf(c.season.start > state.now.date ? c.season.start : state.now.date);
  return { min: start, max: monthOf(c.season.end) };
}

function freeTimes(date) {
  const data = state.months[monthOf(date)];
  if (!data || data.blocked.includes(date)) return [];
  return openTimes(state.config, ride(), date, data.now, data.booked[date]);
}

function renderCalendar() {
  const c = state.config;
  const month = state.view;
  const data = state.months[month];
  const { min, max } = bounds();
  $('.cal-title').textContent = formatDate(month + '-01', { month: 'long', year: 'numeric' });
  $('.cal-nav[data-dir="-1"]').disabled = month <= min;
  $('.cal-nav[data-dir="1"]').disabled = month >= max;

  const days = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 0)).getUTCDate();
  const cells = Array.from({ length: weekday(month + '-01') }, () => el('span'));
  let anyOpen = false;
  for (let i = 1; i <= days; i++) {
    const date = `${month}-${String(i).padStart(2, '0')}`;
    const status = dayStatus(c, date, state.now);
    const times = status === 'open' ? freeTimes(date) : [];
    const blocked = data?.blocked.includes(date);
    if (status === 'open' && !blocked) anyOpen = true;
    const label = formatDate(date, { weekday: 'long', month: 'long', day: 'numeric' });
    const why = !data && status === 'open' ? 'loading' : blocked ? 'closed' : status !== 'open' ? (status === 'past' ? 'past' : 'no rides') : times.length ? `${times.length} time${times.length > 1 ? 's' : ''} open` : 'fully booked';
    cells.push(el('button', {
      type: 'button', textContent: i, disabled: !times.length,
      className: [status === 'open' && data && !blocked && !times.length ? 'full' : '', date === state.now.date ? 'today' : ''].join(' ').trim(),
      ariaLabel: `${label}, ${why}`,
      ariaPressed: String(date === state.date),
    }));
    cells.at(-1).dataset.date = date;
  }
  $('.cal-dates').replaceChildren(...cells);
  if (data) $('#cal-note').textContent = anyOpen ? 'Crossed-out days are fully booked for this ride.' : 'No rides this month. Try the next one.';

  // Selected date no longer works for this ride: clear it
  if (state.date && data && monthOf(state.date) === month && !freeTimes(state.date).length) {
    state.date = null; state.time = null;
  }
  updateSummary();
}

function onCalendarClick(e) {
  const nav = e.target.closest('.cal-nav');
  if (nav && !nav.disabled) {
    state.view = addMonth(state.view, Number(nav.dataset.dir));
    renderCalendar();
    loadMonth(state.view);
    return;
  }
  const day = e.target.closest('.cal-dates button');
  if (!day || day.disabled) return;
  state.date = day.dataset.date;
  state.time = null;
  document.querySelectorAll('.cal-dates button').forEach(b => { b.setAttribute('aria-pressed', String(b === day)); });
  renderTimes();
  updateSummary();
}

// ---------- Times ----------

function renderTimes() {
  const box = $('#times');
  if (!state.date) {
    box.replaceChildren(el('p', { className: 'muted', textContent: 'Pick a date to see open times.' }));
    return;
  }
  const times = freeTimes(state.date);
  if (!times.includes(state.time)) state.time = null;
  if (!times.length) {
    box.replaceChildren(el('p', { className: 'muted', textContent: 'No times left that day. Please pick another date.' }));
    return;
  }
  box.replaceChildren(...times.map(t => {
    const b = el('button', { type: 'button', textContent: formatTime(t), ariaPressed: String(t === state.time) });
    b.dataset.time = t;
    return b;
  }));
}

function onTimeClick(e) {
  const b = e.target.closest('button[data-time]');
  if (!b) return;
  state.time = b.dataset.time;
  document.querySelectorAll('#times button').forEach(x => { x.setAttribute('aria-pressed', String(x === b)); });
  updateSummary();
}

// ---------- Summary and submit ----------

function updateSummary() {
  const r = ride();
  $('#sum-ride').textContent = r.name;
  $('#sum-date').textContent = state.date ? formatDate(state.date, { weekday: 'short', month: 'short', day: 'numeric' }) : '–';
  $('#sum-time').textContent = state.time ? formatTime(state.time) : '–';
  $('#sum-guests').textContent = $('#guests').value || '–';
  $('#sum-price').textContent = formatPrice(r.price);
}

function showError(msg, field) {
  $('#form-error').textContent = msg;
  if (field) { field.setAttribute('aria-invalid', 'true'); field.focus(); }
}

async function onSubmit(e) {
  e.preventDefault();
  const form = e.target;
  $('#form-error').textContent = '';
  if (!state.date) return showError('Please pick a date.', $('.cal-dates button:not(:disabled)'));
  if (!state.time) return showError('Please pick a time.', $('#times button'));
  for (const name of ['name', 'email', 'phone']) {
    const f = form.elements[name];
    if (!f.value.trim() || !f.checkValidity()) return showError(name === 'email' ? 'Please enter a valid email address.' : `Please enter your ${name}.`, f);
  }

  const btn = $('#submit');
  btn.disabled = true;
  btn.textContent = 'Booking…';
  try {
    const res = await fetch('/api/book', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ride: state.ride, date: state.date, time: state.time, guests: Number(form.elements.guests.value),
        name: form.elements.name.value, email: form.elements.email.value, phone: form.elements.phone.value,
        notes: form.elements.notes.value, website: form.elements.website.value,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 409) { await loadMonth(monthOf(state.date), { force: true }); }
      return showError(data.error || 'Something went wrong. Please try again, or give us a call.');
    }
    showDone(data);
  } catch {
    showError('Could not reach the booking system. Check your connection and try again.');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Book my ride';
  }
}

function showDone({ booking: b, emailed }) {
  $('#booking-form').hidden = true;
  const done = $('#booking-done');
  done.hidden = false;
  if (b.date) {
    $('#done-text').textContent = `${b.rideName} on ${formatDate(b.date)} at ${formatTime(b.time)} for ${b.guests} guest${b.guests > 1 ? 's' : ''}. Please arrive 15 minutes early.`;
  }
  $('#done-ref').textContent = b.id;
  $('#done-email').textContent = emailed ? `A confirmation is on its way to ${b.email}.` : 'Please note your booking reference. We will be in touch if anything changes.';
  done.focus();
  done.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}

function bookAnother() {
  const form = $('#booking-form');
  form.reset();
  ['name', 'email', 'phone'].forEach(n => form.elements[n].removeAttribute('aria-invalid'));
  state.date = null; state.time = null;
  selectRide(state.config.rides[0].id);
  $('#booking-done').hidden = true;
  form.hidden = false;
  loadMonth(state.view, { force: true });
  $('#book').scrollIntoView();
}

// ---------- Decoration ----------

function navOnScroll() {
  const nav = $('.nav');
  new IntersectionObserver(([e]) => nav.classList.toggle('solid', !e.isIntersecting), { rootMargin: '-70px 0px 0px 0px' })
    .observe($('.hero'));
}

function snow() {
  const canvas = $('.snow');
  const ctx = canvas.getContext('2d');
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let flakes = [], w = 0, h = 0, running = true;

  function size() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    w = canvas.clientWidth; h = canvas.clientHeight;
    canvas.width = w * dpr; canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    flakes = Array.from({ length: Math.round(w / 9) }, () => ({
      x: Math.random() * w, y: Math.random() * h, r: Math.random() * 2.2 + .6,
      s: Math.random() * .6 + .3, d: Math.random() * Math.PI * 2,
    }));
    if (still) draw();
  }
  function draw() {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(255,255,255,.85)';
    for (const f of flakes) { ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2); ctx.fill(); }
  }
  function tick() {
    if (!running) return;
    for (const f of flakes) {
      f.d += .01; f.y += f.s * f.r * .6; f.x += Math.sin(f.d) * .35;
      if (f.y > h + 4) { f.y = -4; f.x = Math.random() * w; }
    }
    draw();
    requestAnimationFrame(tick);
  }
  size();
  addEventListener('resize', size);
  if (still) return;
  new IntersectionObserver(([e]) => {
    const was = running; running = e.isIntersecting;
    if (running && !was) requestAnimationFrame(tick);
  }).observe(canvas);
  requestAnimationFrame(tick);
}
