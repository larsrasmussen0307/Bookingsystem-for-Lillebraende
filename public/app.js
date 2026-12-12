// Lillebrænde booking – forside
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const MONTHS = ['januar', 'februar', 'marts', 'april', 'maj', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'december'];
const WEEKDAYS = ['Man', 'Tir', 'Ons', 'Tor', 'Fre', 'Lør', 'Søn'];
const WEEKDAYS_LONG = ['mandag', 'tirsdag', 'onsdag', 'torsdag', 'fredag', 'lørdag', 'søndag'];

const state = { user: null, categories: {}, message: null, year: 0, month: 0, bookings: [] };

// ---------- datoer ----------
const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
const todayIso = () => iso(new Date());
const dow = (s) => (parse(s).getDay() + 6) % 7; // 0 = mandag
function isoWeek(s) {
  const d = parse(s); d.setDate(d.getDate() + 3 - ((d.getDay() + 6) % 7));
  const w1 = new Date(d.getFullYear(), 0, 4);
  return 1 + Math.round(((d - w1) / 86400000 - 3 + ((w1.getDay() + 6) % 7)) / 7);
}
function fmt(s, { weekday = false, year = true } = {}) {
  const d = parse(s);
  return `${weekday ? WEEKDAYS_LONG[dow(s)] + ' ' : ''}${d.getDate()}. ${MONTHS[d.getMonth()]}${year ? ' ' + d.getFullYear() : ''}`;
}
function fmtRange(a, b) {
  if (a === b) return fmt(a, { weekday: true });
  const sameYear = a.slice(0, 4) === b.slice(0, 4);
  const days = Math.round((parse(b) - parse(a)) / 86400000) + 1;
  return `${fmt(a, { year: !sameYear })} – ${fmt(b)} · ${days} dage`;
}

// ---------- API ----------
async function api(path, opts = {}) {
  const init = { method: opts.method || 'GET', headers: {}, credentials: 'same-origin' };
  if (opts.body !== undefined) { init.headers['content-type'] = 'application/json'; init.body = JSON.stringify(opts.body); }
  const r = await fetch(path, init);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error || 'Der skete en fejl'), { status: r.status });
  return data;
}

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2600);
}

// ---------- kalender ----------
function gridRange() {
  const first = new Date(state.year, state.month, 1);
  const start = new Date(first); start.setDate(1 - ((first.getDay() + 6) % 7));
  const last = new Date(state.year, state.month + 1, 0);
  const end = new Date(last); end.setDate(last.getDate() + (6 - ((last.getDay() + 6) % 7)));
  return [iso(start), iso(end)];
}

async function loadMonth() {
  const [from, to] = gridRange();
  const key = `${state.year}-${state.month}`;
  state.loadKey = key;
  render(); // vis gitteret straks
  try {
    const { bookings } = await api(`/api/bookings?from=${from}&to=${to}`);
    if (state.loadKey !== key) return;
    state.bookings = bookings;
    render();
  } catch (e) { toast('Kunne ikke hente bookinger: ' + e.message); }
}

function render() {
  $('#month-title').textContent = `${MONTHS[state.month]} ${state.year}`;
  document.title = `Lillebrænde · ${MONTHS[state.month]} ${state.year}`;
  history.replaceState(null, '', `#${state.year}-${pad(state.month + 1)}`);
  const [from, to] = gridRange();
  const today = todayIso();
  const monthPrefix = `${state.year}-${pad(state.month + 1)}`;
  let html = `<div class="weekdays" role="row"><div></div>${WEEKDAYS.map((d) => `<div role="columnheader">${d}</div>`).join('')}</div><div class="weeks">`;
  for (let ws = from; ws <= to; ws = addDays(ws, 7)) {
    const we = addDays(ws, 6);
    const inWeek = state.bookings.filter((b) => b.end >= ws && b.start <= we).sort((a, b) => a.start.localeCompare(b.start) || b.end.localeCompare(a.end));
    // Fordel bookinger i baner, så overlap ikke dækker hinanden
    const lanes = [];
    const placed = inWeek.map((b) => {
      const s = b.start < ws ? ws : b.start, e = b.end > we ? we : b.end;
      let lane = lanes.findIndex((end) => end < s);
      if (lane < 0) { lane = lanes.length; lanes.push(e); } else lanes[lane] = e;
      return { b, s, e, lane };
    });
    const maxLanes = 3;
    html += `<div class="week" role="row" style="--lanes:${Math.max(1, Math.min(lanes.length, maxLanes))}"><div class="wk" title="Uge">${isoWeek(ws)}</div>`;
    for (let i = 0; i < 7; i++) {
      const d = addDays(ws, i);
      const cls = ['day', d.startsWith(monthPrefix) ? '' : 'other', d === today ? 'today' : '', i >= 5 ? 'weekend' : ''].join(' ');
      html += `<button class="${cls}" style="grid-column:${i + 2}" data-day="${d}" role="gridcell" aria-label="${fmt(d, { weekday: true })}"><span class="num">${parse(d).getDate()}</span></button>`;
    }
    for (const p of placed) {
      if (p.lane >= maxLanes) continue;
      const c0 = dow(p.s) + 2, c1 = dow(p.e) + 3;
      const cls = ['bar', p.b.category, p.b.start < ws ? 'cont-l' : '', p.b.end > we ? 'cont-r' : ''].join(' ');
      const label = p.b.start < ws ? `↳ ${p.b.categoryName}${p.b.note ? ': ' + p.b.note : ''}` : `${p.b.categoryName}${p.b.note ? ': ' + p.b.note : ''}`;
      html += `<button class="${cls}" style="grid-column:${c0}/${c1};grid-row:${p.lane + 2};background:var(--${p.b.category})" data-id="${p.b.id}" title="${esc(p.b.title)} · ${esc(fmtRange(p.b.start, p.b.end))}">${esc(label)}</button>`;
    }
    const hidden = placed.filter((p) => p.lane >= maxLanes);
    if (hidden.length) html += `<button class="more" style="grid-column:2/9;grid-row:${maxLanes + 2}" data-day="${hidden[0].s}">+${hidden.length} mere</button>`;
    html += '</div>';
  }
  $('#cal').innerHTML = html + '</div>';
}

function go(delta) {
  const d = new Date(state.year, state.month + delta, 1);
  state.year = d.getFullYear(); state.month = d.getMonth();
  loadMonth();
}

// ---------- dialoger ----------
const dlg = $('#dlg');
function openDialog(html, { wide = false } = {}) {
  dlg.className = 'sheet' + (wide ? ' wide' : '');
  dlg.innerHTML = `<div class="dlg-body">${html}</div>`;
  if (!dlg.open) dlg.showModal();
  dlg.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => dlg.close()));
  const f = dlg.querySelector('[autofocus]') || dlg.querySelector('input, textarea, select');
  if (f && matchMedia('(pointer:fine)').matches) f.focus();
  return dlg;
}
dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });

function setBusy(form, busy) { form.querySelectorAll('button, input, textarea, select').forEach((el) => { el.disabled = busy; }); }

function rulesHtml() {
  return `<ul class="rules" id="rules"><li data-r="len">Mindst 8 tegn</li><li data-r="up">Et stort bogstav</li><li data-r="low">Et lille bogstav</li><li data-r="num">Et tal</li></ul>`;
}
function checkRules(pw) {
  const r = { len: pw.length >= 8, up: /[A-ZÆØÅ]/.test(pw), low: /[a-zæøå]/.test(pw), num: /[0-9]/.test(pw) };
  for (const [k, ok] of Object.entries(r)) dlg.querySelector(`[data-r="${k}"]`)?.classList.toggle('ok', ok);
  return Object.values(r).every(Boolean);
}

function showLogin(after) {
  openDialog(`
    <form id="f">
      <h3>Log ind</h3>
      <p class="sub">Kalenderen kan ses af alle. For at booke skal du logge ind med jeres families User ID.</p>
      <label class="f" for="uid">User ID</label>
      <input type="text" id="uid" autocomplete="username" autocapitalize="none" spellcheck="false" required autofocus>
      <label class="f" for="pw">Password</label>
      <input type="password" id="pw" autocomplete="current-password" required>
      <div class="f-hint">Første gang bruger du den startkode, du har fået. Du bliver husket på denne enhed.</div>
      <div class="err" id="err"></div>
      <div class="dlg-actions"><button type="button" class="btn" data-close>Annuller</button><button class="btn primary">Log ind</button></div>
    </form>`);
  $('#f', dlg).addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target, pw = $('#pw', dlg).value;
    setBusy(form, true);
    try {
      const { user } = await api('/api/login', { method: 'POST', body: { userId: $('#uid', dlg).value, password: pw } });
      state.user = user; renderUser();
      if (user.mustChange) showChangePassword({ first: true, current: pw, after });
      else { dlg.close(); toast(`Velkommen, ${user.name}`); after?.(); }
    } catch (err) { $('#err', dlg).textContent = err.message; setBusy(form, false); }
  });
}

function showChangePassword({ first = false, current = '', after } = {}) {
  openDialog(`
    <form id="f">
      <h3>${first ? 'Vælg jeres eget password' : 'Skift password'}</h3>
      <p class="sub">${first ? 'Det er første gang I logger ind. Vælg et password, som kun jeres familie kender.' : 'Andre enheder bliver logget ud, når du skifter password.'}</p>
      ${first ? '' : '<label class="f" for="cur">Nuværende password</label><input type="password" id="cur" autocomplete="current-password" required>'}
      <label class="f" for="np">Nyt password</label>
      <input type="password" id="np" autocomplete="new-password" required ${first ? 'autofocus' : ''}>
      ${rulesHtml()}
      <label class="f" for="np2">Gentag nyt password</label>
      <input type="password" id="np2" autocomplete="new-password" required>
      <div class="err" id="err"></div>
      <div class="dlg-actions">${first ? '' : '<button type="button" class="btn" data-close>Annuller</button>'}<button class="btn primary">Gem password</button></div>
    </form>`);
  if (first) dlg.addEventListener('cancel', preventClose);
  $('#np', dlg).addEventListener('input', (e) => checkRules(e.target.value));
  $('#f', dlg).addEventListener('submit', async (e) => {
    e.preventDefault();
    const np = $('#np', dlg).value;
    if (!checkRules(np)) return ($('#err', dlg).textContent = 'Passwordet opfylder ikke reglerne.');
    if (np !== $('#np2', dlg).value) return ($('#err', dlg).textContent = 'De to passwords er ikke ens.');
    setBusy(e.target, true);
    try {
      await api('/api/password', { method: 'POST', body: { current: first ? current : $('#cur', dlg).value, newPassword: np } });
      state.user.mustChange = false; renderUser();
      dlg.removeEventListener('cancel', preventClose);
      dlg.close(); toast('Password gemt'); after?.();
    } catch (err) { $('#err', dlg).textContent = err.message; setBusy(e.target, false); }
  });
}
function preventClose(e) { e.preventDefault(); }

function requireLogin(fn) {
  if (!state.user) return showLogin(fn);
  if (state.user.mustChange) return showChangePassword({ first: false, after: fn });
  fn();
}

function canEdit(b) {
  const u = state.user;
  return u && !u.mustChange && (b.category === u.category || (b.category === 'udlejning' && b.createdBy === u.id));
}

function showBookingForm(b = null, preset = {}) {
  const u = state.user;
  const cats = [u.category, 'udlejning'];
  const cat = b?.category || preset.category || u.category;
  const start = b?.start || preset.start || todayIso();
  const end = b?.end || preset.end || start;
  openDialog(`
    <form id="f">
      <h3>${b ? 'Ret booking' : 'Book Lillebrænde'}</h3>
      <p class="sub">Bookinger er hele dage. Vælg første og sidste dag.</p>
      <div class="seg" role="radiogroup" aria-label="Hvem booker">
        ${cats.map((c) => `<label><input type="radio" name="cat" value="${c}" ${c === cat ? 'checked' : ''}><span class="dot" style="background:var(--${c})"></span>${esc(state.categories[c].name)}</label>`).join('')}
      </div>
      <div class="row2">
        <div><label class="f" for="s">Fra</label><input type="date" id="s" value="${start}" required></div>
        <div><label class="f" for="e">Til og med</label><input type="date" id="e" value="${end}" required></div>
      </div>
      <label class="f" for="n">Kort beskrivelse <span style="color:var(--muted);font-weight:400">(valgfri)</span></label>
      <input type="text" id="n" maxlength="120" placeholder="Fx: Basse holder nytårsaften" value="${esc(b?.note || '')}">
      <div class="err" id="err"></div>
      <div class="dlg-actions">
        ${b ? '<button type="button" class="btn danger" id="del">Slet</button><span class="spacer"></span>' : ''}
        <button type="button" class="btn" data-close>Annuller</button>
        <button class="btn primary">${b ? 'Gem' : 'Book'}</button>
      </div>
    </form>`);
  const s = $('#s', dlg), e = $('#e', dlg);
  s.addEventListener('change', () => { if (e.value < s.value) e.value = s.value; e.min = s.value; });
  e.min = s.value;
  $('#f', dlg).addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const body = { category: dlg.querySelector('input[name=cat]:checked').value, start: s.value, end: e.value, note: $('#n', dlg).value };
    setBusy(ev.target, true);
    try {
      const { booking } = await api(b ? `/api/bookings/${b.id}` : '/api/bookings', { method: b ? 'PUT' : 'POST', body });
      dlg.close();
      toast(b ? 'Bookingen er rettet' : 'Lillebrænde er booket');
      const d = parse(booking.start);
      if (!b && (d.getFullYear() !== state.year || d.getMonth() !== state.month)) { state.year = d.getFullYear(); state.month = d.getMonth(); }
      loadMonth();
    } catch (err) { $('#err', dlg).textContent = err.message; setBusy(ev.target, false); }
  });
  $('#del', dlg)?.addEventListener('click', () => confirmDelete(b));
}

function confirmDelete(b) {
  openDialog(`
    <h3>Slet booking?</h3>
    <p class="sub">${esc(b.title)}<br>${esc(fmtRange(b.start, b.end))}</p>
    <div class="err" id="err"></div>
    <div class="dlg-actions"><button class="btn" data-close>Behold</button><button class="btn primary" id="yes" style="background:#c0392b;border-color:#c0392b">Slet booking</button></div>`);
  $('#yes', dlg).addEventListener('click', async () => {
    try { await api(`/api/bookings/${b.id}`, { method: 'DELETE' }); dlg.close(); toast('Bookingen er slettet'); loadMonth(); }
    catch (err) { $('#err', dlg).textContent = err.message; }
  });
}

function bookingItem(b) {
  return `<li><span class="dot" style="background:var(--${b.category});width:12px;height:12px"></span>
    <div class="info"><div class="t">${esc(b.title)}</div><div class="d">${esc(fmtRange(b.start, b.end))}</div></div>
    ${canEdit(b) ? `<button class="btn small" data-edit="${b.id}">Ret</button>` : ''}</li>`;
}

function showDay(day) {
  const list = state.bookings.filter((b) => b.start <= day && b.end >= day);
  openDialog(`
    <h3 style="text-transform:capitalize">${esc(fmt(day, { weekday: true }))}</h3>
    <p class="sub">${list.length ? 'Lillebrænde er booket:' : 'Lillebrænde er ledigt denne dag.'}</p>
    ${list.length ? `<ul class="blist">${list.map(bookingItem).join('')}</ul>` : ''}
    <div class="dlg-actions"><button class="btn" data-close>Luk</button>${list.length ? '' : '<button class="btn primary" id="book">Book denne dag</button>'}</div>`);
  $('#book', dlg)?.addEventListener('click', () => requireLogin(() => showBookingForm(null, { start: day, end: day })));
  wireEdit();
}

function showBooking(b) {
  openDialog(`
    <h3><span class="dot" style="background:var(--${b.category});width:12px;height:12px;margin-right:8px"></span>${esc(b.categoryName)}</h3>
    <p class="sub">${esc(fmtRange(b.start, b.end))}</p>
    ${b.note ? `<p style="font-size:15px;margin:0 0 6px">${esc(b.note)}</p>` : ''}
    <div class="dlg-actions"><button class="btn" data-close>Luk</button>${canEdit(b) ? `<button class="btn primary" data-edit="${b.id}">Ret eller slet</button>` : ''}</div>`);
  wireEdit();
}
function wireEdit() {
  dlg.querySelectorAll('[data-edit]').forEach((btn) => btn.addEventListener('click', () => {
    const b = state.bookings.find((x) => x.id === +btn.dataset.edit);
    if (b) showBookingForm(b);
  }));
}

// ---------- servicemeddelelse ----------
function renderMessage() {
  const m = state.message, el = $('#service');
  el.classList.toggle('empty', !m);
  $('#service-text').innerHTML = m
    ? `${esc(m.text)}<small>— ${esc(m.by)}, ${esc(new Date(m.at).toLocaleDateString('da-DK', { day: 'numeric', month: 'short' }))}</small>`
    : 'Ingen servicemeddelelser lige nu.';
  $('#service-edit').hidden = !(state.user && !state.user.mustChange);
  $('#service-edit').textContent = m ? 'Rediger' : 'Skriv meddelelse';
}
function showMessageEditor() {
  openDialog(`
    <form id="f">
      <h3>Servicemeddelelse</h3>
      <p class="sub">Vises nederst på siden for alle. Lad feltet være tomt for at fjerne meddelelsen.</p>
      <textarea id="t" maxlength="300" placeholder="Fx: Der kommer elektriker og kigger på vaskemaskinen mandag den 12. januar 2027.">${esc(state.message?.text || '')}</textarea>
      <div class="err" id="err"></div>
      <div class="dlg-actions">${state.message ? '<button type="button" class="btn danger" id="clear">Fjern</button><span class="spacer"></span>' : ''}<button type="button" class="btn" data-close>Annuller</button><button class="btn primary">Gem</button></div>
    </form>`);
  const save = async (text) => {
    try { const { message } = await api('/api/message', { method: 'PUT', body: { text } }); state.message = message; renderMessage(); dlg.close(); toast(message ? 'Meddelelsen er gemt' : 'Meddelelsen er fjernet'); }
    catch (err) { $('#err', dlg).textContent = err.message; }
  };
  $('#f', dlg).addEventListener('submit', (e) => { e.preventDefault(); save($('#t', dlg).value); });
  $('#clear', dlg)?.addEventListener('click', () => save(''));
}

// ---------- indstillinger ----------
function showSettings(tab = 'password') {
  const origin = location.origin;
  const tabs = { password: 'Password', kalender: 'Eksport og import', google: 'Google Kalender', ai: 'ChatGPT / Claude' };
  const body = {
    password: `<div class="settings-sec"><h4>Skift password</h4><p>Passwordet deles af jeres familie. Skifter du det, bliver andre enheder logget ud.</p><button class="btn primary" id="chpw">Skift password…</button></div>`,
    kalender: `
      <div class="settings-sec"><h4>Eksporter kalender</h4><p>Hent alle bookinger som en .ics-fil – samme format som Google Kalender, Apple Kalender og Outlook bruger.</p>
        <a class="btn" href="/api/export.ics" download>Hent lillebraende.ics</a></div>
      <div class="settings-sec"><h4>Importer kalender</h4><p>Vælg en .ics-fil, fx eksporteret fra jeres gamle Google-kalender. Familien findes ud fra teksten (fx "Lars", "Bønne", "Gry", "udlejning"). Hvor det ikke kan ses, bruges valget herunder.</p>
        <label class="f" for="defcat">Hvis familien ikke kan ses af teksten</label>
        <select id="defcat">${Object.entries(state.categories).map(([k, c]) => `<option value="${k}" ${k === state.user.category ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
        <label style="display:flex;gap:8px;align-items:center;font-size:13px;margin-top:10px"><input type="checkbox" id="overlap"> Importer også bookinger, der overlapper eksisterende</label>
        <div style="margin-top:12px"><input type="file" id="file" accept=".ics,text/calendar"></div>
        <div class="err" id="ierr"></div><div id="iresult"></div></div>`,
    google: `
      <div class="settings-sec"><h4>Vis Lillebrænde i Google Kalender</h4>
        <p>Google Kalender kan abonnere på bookingerne, så de altid er opdaterede (Google henter typisk ændringer et par gange i døgnet).</p>
        <div class="copy"><input type="text" readonly value="${origin}/calendar.ics" id="feed"><button class="btn" data-copy="feed">Kopiér</button></div>
        <p style="margin-top:12px">I Google Kalender på computeren: <b>Andre kalendere → + → Fra webadresse</b>, indsæt adressen og klik <b>Tilføj kalender</b>.<br>
        På iPhone: <b>Indstillinger → Kalender → Konti → Tilføj konto → Andet → Tilføj abonnementskalender</b>.</p>
        <a class="btn" target="_blank" rel="noopener" href="https://calendar.google.com/calendar/r/settings/addbyurl">Åbn Google Kalender</a></div>`,
    ai: `
      <div class="settings-sec"><h4>Spørg Lillebrænde fra ChatGPT eller Claude</h4>
        <p>Lav en personlig nøgle til jeres familie. Med den kan Claude eller ChatGPT se, om huset er ledigt, og booke i jeres farve. Nøglen vises kun én gang – lav en ny, hvis den bliver væk (den gamle holder så op med at virke).</p>
        <button class="btn primary" id="mkkey">${state.user.hasApiKey ? 'Lav ny nøgle' : 'Lav nøgle'}</button>
        ${state.user.hasApiKey ? '<button class="btn danger" id="rmkey">Slå adgang fra</button>' : ''}
        <div id="keyout"></div></div>`,
  };
  openDialog(`
    <h3>Indstillinger</h3>
    <p class="sub">Logget ind som ${esc(state.user.name)}</p>
    <div class="tabs" role="tablist">${Object.entries(tabs).map(([k, v]) => `<button role="tab" data-tab="${k}" aria-selected="${k === tab}">${v}</button>`).join('')}</div>
    ${body[tab]}
    <div class="dlg-actions"><button class="btn" data-close>Luk</button></div>`, { wide: true });
  dlg.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => showSettings(b.dataset.tab)));
  wireCopy();
  $('#chpw', dlg)?.addEventListener('click', () => showChangePassword());
  $('#file', dlg)?.addEventListener('change', async (e) => {
    const file = e.target.files[0]; if (!file) return;
    $('#ierr', dlg).textContent = ''; $('#iresult', dlg).textContent = 'Importerer…';
    try {
      const r = await api('/api/import', { method: 'POST', body: { ics: await file.text(), defaultCategory: $('#defcat', dlg).value, allowOverlap: $('#overlap', dlg).checked } });
      $('#iresult', dlg).innerHTML = `<p style="color:var(--text);margin-top:10px"><b>${r.imported}</b> nye og <b>${r.updated}</b> opdaterede bookinger af ${r.total} i filen.</p>`
        + (r.skipped.length ? `<p>Sprunget over (${r.skipped.length}):</p><ul class="small-list">${r.skipped.map((s) => `<li>${esc(s.event)} – ${esc(s.reason)}</li>`).join('')}</ul>` : '');
      loadMonth();
    } catch (err) { $('#iresult', dlg).textContent = ''; $('#ierr', dlg).textContent = err.message; }
    e.target.value = '';
  });
  $('#mkkey', dlg)?.addEventListener('click', async () => {
    try {
      const r = await api('/api/apikey', { method: 'POST' });
      state.user.hasApiKey = true;
      $('#keyout', dlg).innerHTML = `
        <p style="margin-top:14px"><b>Claude</b> (Indstillinger → Connectors → Tilføj brugerdefineret connector) og <b>ChatGPT</b> (Indstillinger → Apps → Udviklertilstand → Opret): indsæt denne adresse:</p>
        <div class="copy"><input type="text" readonly value="${esc(r.mcpUrl)}" id="mcp"><button class="btn" data-copy="mcp">Kopiér</button></div>
        <p style="margin-top:12px"><b>Egen GPT eller andre værktøjer</b>: brug API-beskrivelsen <code>${esc(r.openapiUrl)}</code> med nøglen som "Bearer"-token:</p>
        <div class="copy"><input type="text" readonly value="${esc(r.key)}" id="key"><button class="btn" data-copy="key">Kopiér</button></div>
        <p style="margin-top:10px">Behandl adressen og nøglen som et password.</p>`;
      wireCopy();
    } catch (err) { toast(err.message); }
  });
  $('#rmkey', dlg)?.addEventListener('click', async () => {
    await api('/api/apikey', { method: 'DELETE' }); state.user.hasApiKey = false; toast('Adgang fra ChatGPT/Claude er slået fra'); showSettings('ai');
  });
}
function wireCopy() {
  dlg.querySelectorAll('[data-copy]').forEach((b) => {
    if (b.dataset.wired) return; b.dataset.wired = 1;
    b.addEventListener('click', async () => {
      const input = $('#' + b.dataset.copy, dlg);
      try { await navigator.clipboard.writeText(input.value); } catch { input.select(); document.execCommand('copy'); }
      toast('Kopieret');
    });
  });
}

// ---------- bruger ----------
function renderUser() {
  const u = state.user;
  $('#btn-login').hidden = !!u;
  $('#user-menu-wrap').hidden = !u;
  $('#btn-book').hidden = !u;
  if (u) { $('#user-name').textContent = u.name; $('#user-dot').style.background = `var(--${u.category})`; }
  renderMessage();
}

function toggleMenu(open) {
  const m = $('#user-menu'); const want = open ?? m.hidden;
  m.hidden = !want; $('#btn-user').setAttribute('aria-expanded', want);
  if (want) m.querySelector('button').focus();
}

// ---------- nyheder ----------
async function loadNews() {
  try {
    const { items } = await api('/api/news');
    if (!items?.length) return;
    const one = items.map((i) => `<a href="${esc(i.link)}" target="_blank" rel="noopener">${esc(i.title)}<span class="src">${esc(i.source)}</span></a>`).join('');
    const el = $('#news-items');
    el.innerHTML = one + one; // dobbelt, så rulningen er sømløs
    el.style.setProperty('--ticker-dur', `${Math.max(40, items.length * 9)}s`);
    $('#news').hidden = false;
  } catch { /* valgfri */ }
}

// ---------- start ----------
function legend() {
  $('#legend').innerHTML = Object.entries(state.categories).map(([k, c]) => `<span><span class="dot" style="background:var(--${k})"></span>${esc(c.name)}</span>`).join('');
}

async function init() {
  const m = location.hash.match(/^#(\d{4})-(\d{2})$/);
  const now = new Date();
  state.year = m ? +m[1] : now.getFullYear();
  state.month = m ? +m[2] - 1 : now.getMonth();

  $('#prev').addEventListener('click', () => go(-1));
  $('#next').addEventListener('click', () => go(1));
  $('#today').addEventListener('click', () => { state.year = now.getFullYear(); state.month = now.getMonth(); loadMonth(); });
  $('#btn-login').addEventListener('click', () => showLogin());
  $('#btn-settings').addEventListener('click', () => requireLogin(() => showSettings()));
  $('#btn-book').addEventListener('click', () => requireLogin(() => showBookingForm()));
  $('#btn-user').addEventListener('click', (e) => { e.stopPropagation(); toggleMenu(); });
  document.addEventListener('click', () => toggleMenu(false));
  $('#user-menu').addEventListener('click', async (e) => {
    const a = e.target.dataset.action; toggleMenu(false);
    if (a === 'settings') requireLogin(() => showSettings());
    if (a === 'logout') { await api('/api/logout', { method: 'POST' }); state.user = null; renderUser(); render(); toast('Du er logget ud'); }
  });
  $('#service-edit').addEventListener('click', () => requireLogin(showMessageEditor));
  $('#cal').addEventListener('click', (e) => {
    const bar = e.target.closest('.bar');
    if (bar) return showBooking(state.bookings.find((b) => b.id === +bar.dataset.id));
    const day = e.target.closest('[data-day]');
    if (day) showDay(day.dataset.day);
  });
  document.addEventListener('keydown', (e) => {
    if (dlg.open || e.target.matches('input, textarea, select')) return;
    if (e.key === 'ArrowLeft') go(-1);
    if (e.key === 'ArrowRight') go(1);
    if (e.key === 't' || e.key === 'T') $('#today').click();
    if (e.key === 'Escape') toggleMenu(false);
  });
  // Swipe på mobil
  let sx = null, sy = 0;
  $('#cal').addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
  $('#cal').addEventListener('touchend', (e) => {
    if (sx === null) return;
    const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy; sx = null;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1);
  }, { passive: true });

  try {
    const s = await api('/api/state');
    Object.assign(state, { user: s.user, categories: s.categories, message: s.message });
  } catch { toast('Kunne ikke kontakte serveren'); }
  legend(); renderUser();
  await loadMonth();
  if (state.user?.mustChange) showChangePassword({ first: false });
  loadNews();
}
init();
