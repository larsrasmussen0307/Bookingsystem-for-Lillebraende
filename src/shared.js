// Kategorier, datoer og iCalendar (.ics) – samme format som Google Kalender bruger.
export const CATEGORIES = {
  linelars: { name: 'Line & Lars', color: '#34a65f' },
  bonnechristina: { name: 'Bønne & Christina', color: '#f2c94c' },
  christiangry: { name: 'Christian & Gry', color: '#e05252' },
  udlejning: { name: 'Udlejning', color: '#9a9aa0' },
};

export const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + 'T00:00:00Z'));
export const addDays = (d, n) => {
  const t = new Date(d + 'T00:00:00Z');
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
};
const compact = (d) => d.replace(/-/g, '');
const expand = (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;

const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const unesc = (s) => s.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');

function fold(line) {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;
  const out = [];
  let cur = '', len = 0;
  for (const ch of line) {
    const l = new TextEncoder().encode(ch).length;
    if (len + l > (out.length ? 74 : 75)) { out.push(cur); cur = ''; len = 0; }
    cur += ch; len += l;
  }
  out.push(cur);
  return out.join('\r\n ');
}

export function summaryOf(b) {
  const name = CATEGORIES[b.category]?.name || b.category;
  return b.note ? `${name}: ${b.note}` : name;
}

export function toICS(bookings, { calName = 'Lillebrænde', host = 'lillebraende' } = {}) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Lillebraende//Booking//DA', 'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH', `X-WR-CALNAME:${esc(calName)}`, 'X-WR-TIMEZONE:Europe/Copenhagen',
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H',
  ];
  for (const b of bookings) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${b.ext_uid ? esc(b.ext_uid) : `booking-${b.id}@${host}`}`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${compact(b.start_date)}`,
      `DTEND;VALUE=DATE:${compact(addDays(b.end_date, 1))}`,
      `SUMMARY:${esc(summaryOf(b))}`,
      `CATEGORIES:${esc(CATEGORIES[b.category]?.name || b.category)}`,
      `X-LILLEBRAENDE-CATEGORY:${b.category}`,
      'TRANSP:OPAQUE',
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

// Gætter familie ud fra tekst (bruges ved import fra den gamle Google-kalender).
export function guessCategory(text) {
  const t = (text || '').toLowerCase();
  if (/udlej|lejer|leje\b|rental/.test(t)) return 'udlejning';
  if (/line|lars/.test(t)) return 'linelars';
  if (/bønne|bonne|christina/.test(t)) return 'bonnechristina';
  if (/christian\b|christian &|christian og|gry/.test(t)) return 'christiangry';
  return null;
}

export function parseICS(text) {
  const raw = String(text || '').replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '').split(/\r?\n/);
  const events = [];
  let cur = null;
  for (const line of raw) {
    if (line === 'BEGIN:VEVENT') { cur = {}; continue; }
    if (line === 'END:VEVENT') { if (cur) events.push(cur); cur = null; continue; }
    if (!cur) continue;
    const i = line.indexOf(':');
    if (i < 0) continue;
    const [name, ...params] = line.slice(0, i).split(';');
    cur[name.toUpperCase()] = { value: line.slice(i + 1), params: params.join(';') };
  }
  const out = [];
  for (const e of events) {
    if (!e.DTSTART) continue;
    if (e.STATUS && /CANCELLED/i.test(e.STATUS.value)) continue;
    const s = e.DTSTART.value.match(/^(\d{8})(T(\d{2})(\d{2}))?/);
    if (!s) continue;
    const start = expand(s[1]);
    let end = start;
    if (e.DTEND) {
      const m = e.DTEND.value.match(/^(\d{8})(T(\d{2})(\d{2}))?/);
      if (m) {
        const d = expand(m[1]);
        // Heldags-slut og slut kl. 00:00 er eksklusive → sidste dag er dagen før
        end = (!m[2] || (m[3] === '00' && m[4] === '00')) ? addDays(d, -1) : d;
      }
    } else if (e.DURATION) {
      const dm = e.DURATION.value.match(/P(\d+)D|P(\d+)W/);
      if (dm) end = addDays(start, (dm[1] ? +dm[1] : +dm[2] * 7) - 1);
    }
    if (end < start) end = start;
    const summary = e.SUMMARY ? unesc(e.SUMMARY.value) : '';
    const desc = e.DESCRIPTION ? unesc(e.DESCRIPTION.value) : '';
    const explicit = e['X-LILLEBRAENDE-CATEGORY']?.value;
    let category = CATEGORIES[explicit] ? explicit : guessCategory(summary) || guessCategory(desc);
    // Fjern familienavnet fra overskriften, så det ikke står dobbelt
    let note = summary;
    for (const c of Object.values(CATEGORIES)) {
      if (note.toLowerCase().startsWith(c.name.toLowerCase())) note = note.slice(c.name.length).replace(/^\s*[:\-–]\s*/, '');
    }
    out.push({ uid: e.UID ? unesc(e.UID.value) : null, start, end, note: note.trim().slice(0, 120), summary, category, recurring: !!e.RRULE });
  }
  return out;
}
