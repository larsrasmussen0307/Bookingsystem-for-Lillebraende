// Lillebrænde booking – Cloudflare Worker (API, kalender-feed, nyheder, MCP for ChatGPT/Claude)
import { hashPassword, sha256, randomToken, safeEqual, passwordProblem } from './crypto.js';
import { CATEGORIES, isDate, addDays, toICS, parseICS, summaryOf } from './shared.js';
import { SCHEMA } from './schema.js';
import { SEED } from './seed.js';

// Opretter tabeller og startkoder automatisk første gang (ingen manuelle databasekommandoer).
let ready = null;
function ensureDb(env) {
  if (!ready) ready = (async () => {
    const stmts = SCHEMA.split(';').map((x) => x.replace(/--.*$/gm, '').trim()).filter(Boolean);
    await env.DB.batch(stmts.map((x) => env.DB.prepare(x)));
    await env.DB.batch(Object.entries(SEED).map(([id, h]) =>
      env.DB.prepare('UPDATE users SET pw_hash = ?, pw_salt = ?, must_change = 1 WHERE id = ? AND pw_hash IS NULL').bind(h.hash, h.salt, id)));
  })().catch((e) => { ready = null; throw e; });
  return ready;
}

const SESSION_DAYS = 365;
const COOKIE = 'lb_session';
const MAX_NOTE = 120;
const MAX_DAYS = 120;

// ---------- hjælpere ----------
const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
const fail = (status, message) => json({ error: message }, status);
const now = () => Math.floor(Date.now() / 1000);

function getCookie(req, name) {
  const m = (req.headers.get('cookie') || '').match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'));
  return m ? m[1] : null;
}

async function readJson(req) {
  if (!(req.headers.get('content-type') || '').includes('application/json')) throw new HttpError(415, 'Forventer JSON');
  try { return await req.json(); } catch { throw new HttpError(400, 'Ugyldig JSON'); }
}

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

const publicUser = (u) => u && ({ id: u.id, name: u.name, category: u.category, mustChange: !!u.must_change, hasApiKey: !!u.api_key_hash });
const publicBooking = (b) => ({
  id: b.id, category: b.category, categoryName: CATEGORIES[b.category]?.name, start: b.start_date, end: b.end_date,
  note: b.note, createdBy: b.created_by, title: summaryOf(b),
});

// ---------- login ----------
async function sessionUser(req, env) {
  const token = getCookie(req, COOKIE);
  if (!token) return null;
  const h = await sha256(token);
  return env.DB.prepare(
    'SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?'
  ).bind(h, now()).first();
}

async function apiKeyUser(key, env) {
  if (!key || key.length < 20) return null;
  const h = await sha256(key);
  return env.DB.prepare('SELECT * FROM users WHERE api_key_hash = ?').bind(h).first();
}

function bearer(req) {
  const m = (req.headers.get('authorization') || '').match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : null;
}

async function login(req, env) {
  const { userId, password } = await readJson(req);
  const id = String(userId || '').trim().toLowerCase();
  const user = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
  if (!user || !user.pw_hash) return fail(401, 'Forkert User ID eller password');
  if (user.locked_until > now()) return fail(429, 'For mange forsøg. Prøv igen om lidt.');
  const { hash } = await hashPassword(String(password || ''), user.pw_salt);
  if (!safeEqual(hash, user.pw_hash)) {
    const count = user.failed_count + 1;
    const lock = count >= 5 ? now() + 60 * Math.min(60, 2 ** (count - 5)) : 0;
    await env.DB.prepare('UPDATE users SET failed_count = ?, locked_until = ? WHERE id = ?').bind(count, lock, id).run();
    return fail(401, 'Forkert User ID eller password');
  }
  const token = randomToken();
  await env.DB.batch([
    env.DB.prepare('UPDATE users SET failed_count = 0, locked_until = 0 WHERE id = ?').bind(id),
    env.DB.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
      .bind(await sha256(token), id, now(), now() + SESSION_DAYS * 86400),
    env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now()),
  ]);
  return json({ user: publicUser(user) }, 200, {
    'set-cookie': `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`,
  });
}

async function logout(req, env) {
  const token = getCookie(req, COOKIE);
  if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run();
  return json({ ok: true }, 200, { 'set-cookie': `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0` });
}

async function changePassword(req, env, user) {
  const { current, newPassword } = await readJson(req);
  const { hash } = await hashPassword(String(current || ''), user.pw_salt);
  if (!safeEqual(hash, user.pw_hash)) return fail(400, 'Det nuværende password er forkert');
  const problem = passwordProblem(newPassword);
  if (problem) return fail(400, 'Password: ' + problem.toLowerCase());
  if (newPassword === current) return fail(400, 'Vælg et nyt password');
  const h = await hashPassword(newPassword);
  const keep = await sha256(getCookie(req, COOKIE) || '');
  await env.DB.batch([
    env.DB.prepare('UPDATE users SET pw_hash = ?, pw_salt = ?, must_change = 0 WHERE id = ?').bind(h.hash, h.salt, user.id),
    // Log andre enheder ud, men behold denne
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').bind(user.id, keep),
  ]);
  return json({ ok: true });
}

// ---------- bookinger ----------
async function listBookings(env, from, to) {
  if (!isDate(from) || !isDate(to)) throw new HttpError(400, 'from og to skal være datoer (ÅÅÅÅ-MM-DD)');
  const { results } = await env.DB.prepare(
    'SELECT * FROM bookings WHERE end_date >= ? AND start_date <= ? ORDER BY start_date, id'
  ).bind(from, to).all();
  return results;
}

function canEdit(user, b) {
  return b.category === user.category || (b.category === 'udlejning' && b.created_by === user.id);
}

function validateBooking(user, input, { allowAnyCategory = false } = {}) {
  const category = input.category || user.category;
  const start = input.start, end = input.end || input.start;
  const note = String(input.note || '').trim().replace(/\s+/g, ' ');
  if (!CATEGORIES[category]) throw new HttpError(400, 'Ukendt kategori');
  if (!allowAnyCategory && category !== user.category && category !== 'udlejning')
    throw new HttpError(403, 'Du kan kun booke i din egen farve eller som udlejning');
  if (!isDate(start) || !isDate(end)) throw new HttpError(400, 'Vælg en gyldig start- og slutdato');
  if (end < start) throw new HttpError(400, 'Slutdatoen ligger før startdatoen');
  if ((Date.parse(end) - Date.parse(start)) / 86400000 + 1 > MAX_DAYS) throw new HttpError(400, `En booking kan højst være ${MAX_DAYS} dage`);
  if (note.length > MAX_NOTE) throw new HttpError(400, `Beskrivelsen må højst være ${MAX_NOTE} tegn`);
  return { category, start, end, note };
}

async function conflicts(env, start, end, exceptId = 0) {
  const { results } = await env.DB.prepare(
    'SELECT * FROM bookings WHERE end_date >= ? AND start_date <= ? AND id != ? ORDER BY start_date'
  ).bind(start, end, exceptId).all();
  return results;
}

const fmtDa = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('da-DK', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
function conflictMessage(list) {
  const c = list[0];
  return `Lillebrænde er allerede booket af ${CATEGORIES[c.category].name} ${c.start_date === c.end_date ? 'den ' + fmtDa(c.start_date) : `fra ${fmtDa(c.start_date)} til ${fmtDa(c.end_date)}`}`;
}

async function createBooking(env, user, input) {
  const v = validateBooking(user, input);
  const clash = await conflicts(env, v.start, v.end);
  if (clash.length) throw new HttpError(409, conflictMessage(clash));
  const row = await env.DB.prepare(
    'INSERT INTO bookings (category, start_date, end_date, note, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING *'
  ).bind(v.category, v.start, v.end, v.note, user.id, now(), now()).first();
  return row;
}

async function updateBooking(env, user, id, input) {
  const b = await env.DB.prepare('SELECT * FROM bookings WHERE id = ?').bind(id).first();
  if (!b) throw new HttpError(404, 'Bookingen findes ikke');
  if (!canEdit(user, b)) throw new HttpError(403, 'Du kan kun ændre jeres egne bookinger');
  const v = validateBooking(user, { category: b.category, start: b.start_date, end: b.end_date, note: b.note, ...input });
  const clash = await conflicts(env, v.start, v.end, id);
  if (clash.length) throw new HttpError(409, conflictMessage(clash));
  return env.DB.prepare('UPDATE bookings SET category = ?, start_date = ?, end_date = ?, note = ?, updated_at = ? WHERE id = ? RETURNING *')
    .bind(v.category, v.start, v.end, v.note, now(), id).first();
}

async function deleteBooking(env, user, id) {
  const b = await env.DB.prepare('SELECT * FROM bookings WHERE id = ?').bind(id).first();
  if (!b) throw new HttpError(404, 'Bookingen findes ikke');
  if (!canEdit(user, b)) throw new HttpError(403, 'Du kan kun slette jeres egne bookinger');
  await env.DB.prepare('DELETE FROM bookings WHERE id = ?').bind(id).run();
  return b;
}

async function importICS(env, user, { ics, defaultCategory, allowOverlap }) {
  if (typeof ics !== 'string' || ics.length > 2_000_000) throw new HttpError(400, 'Filen er tom eller for stor');
  if (!ics.includes('BEGIN:VCALENDAR')) throw new HttpError(400, 'Det ligner ikke en kalenderfil (.ics)');
  const fallback = CATEGORIES[defaultCategory] ? defaultCategory : user.category;
  const events = parseICS(ics);
  const res = { imported: 0, updated: 0, skipped: [], total: events.length };
  for (const e of events) {
    const label = `${e.start}${e.end !== e.start ? ' – ' + e.end : ''} ${e.summary}`.trim();
    if (e.recurring) { res.skipped.push({ event: label, reason: 'Gentagende aftale' }); continue; }
    const own = e.uid && e.uid.match(/^booking-(\d+)@/);
    if (own && await env.DB.prepare('SELECT 1 FROM bookings WHERE id = ?').bind(+own[1]).first()) {
      res.skipped.push({ event: label, reason: 'Findes allerede' }); continue;
    }
    let v;
    try {
      // Import bruges til at flytte den gamle fælles-kalender over, så alle farver er tilladt her.
      v = validateBooking(user, { category: e.category || fallback, start: e.start, end: e.end, note: e.note.slice(0, MAX_NOTE) }, { allowAnyCategory: true });
    } catch (err) { res.skipped.push({ event: label, reason: err.message }); continue; }
    const existing = e.uid && !own ? await env.DB.prepare('SELECT * FROM bookings WHERE ext_uid = ?').bind(e.uid).first() : null;
    if (!allowOverlap) {
      const clash = await conflicts(env, v.start, v.end, existing?.id || 0);
      if (clash.length) { res.skipped.push({ event: label, reason: 'Overlapper ' + CATEGORIES[clash[0].category].name }); continue; }
    }
    if (existing) {
      await env.DB.prepare('UPDATE bookings SET category=?, start_date=?, end_date=?, note=?, updated_at=? WHERE id=?')
        .bind(v.category, v.start, v.end, v.note, now(), existing.id).run();
      res.updated++;
    } else {
      await env.DB.prepare('INSERT INTO bookings (category, start_date, end_date, note, created_by, ext_uid, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)')
        .bind(v.category, v.start, v.end, v.note, user.id, e.uid && !own ? e.uid : null, now(), now()).run();
      res.imported++;
    }
  }
  return res;
}

// ---------- servicemeddelelse ----------
async function getMessage(env) {
  const r = await env.DB.prepare("SELECT value FROM settings WHERE key = 'service_message'").first();
  return r ? JSON.parse(r.value) : null;
}
async function setMessage(env, user, text) {
  text = String(text || '').trim();
  if (text.length > 300) throw new HttpError(400, 'Meddelelsen må højst være 300 tegn');
  if (!text) { await env.DB.prepare("DELETE FROM settings WHERE key = 'service_message'").run(); return null; }
  const msg = { text, by: user.name, at: new Date().toISOString() };
  await env.DB.prepare("INSERT INTO settings (key, value) VALUES ('service_message', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .bind(JSON.stringify(msg)).run();
  return msg;
}

// ---------- nyheder (Breaking News-bjælke) ----------
async function news(env, ctx) {
  const q = env.NEWS_QUERY || 'Stubbekøbing OR Guldborgsund OR Falster OR Lolland';
  const cacheKey = new Request('https://cache.lillebraende/news2?q=' + encodeURIComponent(q));
  const cache = caches.default;
  const hit = await cache.match(cacheKey);
  if (hit) return hit;
  const sources = [
    'https://www.dr.dk/nyheder/service/feeds/regionale/sjaelland',
    `https://news.google.com/rss/search?q=${encodeURIComponent(q + ' when:7d')}&hl=da&gl=DK&ceid=DK:da`,
    `https://www.bing.com/news/search?format=RSS&q=${encodeURIComponent(q)}&mkt=da-DK`,
  ];
  // Til brede regionale feeds: foretræk historier om Lolland-Falster, ellers vis hele regionen
  const local = /lolland|falster|guldborgsund|stubbekøbing|nykøbing|sakskøbing|maribo|nakskov|marielyst|gedser|nysted|rødby|møn\b|bogø|farø/i;
  let items = [];
  const tried = [];
  for (const url of sources) {
    try {
      const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15', 'accept-language': 'da-DK,da;q=0.9' } });
      const text = r.ok ? await r.text() : '';
      items = parseRSS(text);
      if (url.includes('dr.dk')) {
        const near = items.filter((i) => local.test(i.title + ' ' + (i.desc || '')));
        if (near.length >= 3) items = near;
        items = items.map((i) => ({ ...i, source: i.source || 'DR Sjælland' }));
      }
      items = items.slice(0, 12);
      tried.push(`${new URL(url).hostname}:${r.status}:${items.length}`);
      if (items.length) break;
    } catch (e) { tried.push(`${new URL(url).hostname}:error`); }
  }
  const res = json({ items, tried }, 200, { 'cache-control': 'public, max-age=900' });
  if (items.length) ctx.waitUntil(cache.put(cacheKey, res.clone()));
  return res;
}

function decode(s) {
  return s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&amp;/g, '&').trim();
}
export function parseRSS(xml) {
  const items = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const get = (tag) => { const t = m[1].match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`)); return t ? decode(t[1]) : ''; };
    let title = get('title');
    const source = get('source') || get('News:Source');
    let link = get('link');
    const real = link.match(/[?&]url=([^&]+)/);
    if (real && /bing\.com/.test(link)) { try { link = decodeURIComponent(real[1]); } catch {} }
    if (source && title.endsWith(' - ' + source)) title = title.slice(0, -(source.length + 3));
    if (title && /^https?:\/\//.test(link)) items.push({ title, link, source, date: get('pubDate'), desc: get('description').slice(0, 300) });
  }
  return items;
}

// ---------- MCP (Claude / ChatGPT) ----------
const MCP_TOOLS = [
  {
    name: 'list_bookings',
    description: 'Vis bookinger af sommerhuset Lillebrænde i en periode. Datoer er ÅÅÅÅ-MM-DD, slutdato er inklusiv.',
    inputSchema: { type: 'object', properties: { from: { type: 'string', description: 'Første dag (ÅÅÅÅ-MM-DD)' }, to: { type: 'string', description: 'Sidste dag (ÅÅÅÅ-MM-DD)' } }, required: ['from', 'to'] },
  },
  {
    name: 'check_availability',
    description: 'Tjek om Lillebrænde er ledigt i en periode. Returnerer ledige dage og evt. bookinger der overlapper.',
    inputSchema: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' } }, required: ['from', 'to'] },
  },
  {
    name: 'create_booking',
    description: 'Book Lillebrænde for den indloggede familie (eller som udlejning). Hele dage; end er sidste dag (inklusiv).',
    inputSchema: {
      type: 'object',
      properties: {
        start: { type: 'string', description: 'Første dag (ÅÅÅÅ-MM-DD)' },
        end: { type: 'string', description: 'Sidste dag (ÅÅÅÅ-MM-DD)' },
        note: { type: 'string', description: 'Kort beskrivelse, fx "Basse holder nytårsaften"' },
        udlejning: { type: 'boolean', description: 'true hvis det er en udlejning' },
      },
      required: ['start', 'end'],
    },
  },
  {
    name: 'delete_booking',
    description: 'Slet en af familiens egne bookinger (id fra list_bookings).',
    inputSchema: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] },
  },
  {
    name: 'get_service_message',
    description: 'Læs den aktuelle servicemeddelelse om huset.',
    inputSchema: { type: 'object', properties: {} },
  },
];

async function mcpTool(env, user, name, args = {}) {
  switch (name) {
    case 'list_bookings':
      return { bookings: (await listBookings(env, args.from, args.to)).map(publicBooking) };
    case 'check_availability': {
      const list = await listBookings(env, args.from, args.to);
      const busy = new Set();
      for (const b of list) for (let d = b.start_date; d <= b.end_date; d = addDays(d, 1)) busy.add(d);
      const free = [];
      for (let d = args.from, i = 0; d <= args.to && i < 400; d = addDays(d, 1), i++) if (!busy.has(d)) free.push(d);
      return { available: list.length === 0, freeDays: free, bookings: list.map(publicBooking) };
    }
    case 'create_booking':
      return { created: publicBooking(await createBooking(env, user, { start: args.start, end: args.end, note: args.note, category: args.udlejning ? 'udlejning' : user.category })) };
    case 'delete_booking':
      return { deleted: publicBooking(await deleteBooking(env, user, +args.id)) };
    case 'get_service_message':
      return { message: await getMessage(env) };
    default:
      throw new HttpError(400, 'Ukendt værktøj: ' + name);
  }
}

async function mcp(req, env, user) {
  if (req.method === 'GET') return new Response('Method Not Allowed', { status: 405, headers: { allow: 'POST' } });
  if (req.method !== 'POST') return new Response(null, { status: 405 });
  let msg;
  try { msg = await req.json(); } catch { return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); }
  const handle = async (m) => {
    const reply = (result) => ({ jsonrpc: '2.0', id: m.id, result });
    if (m.id === undefined || m.id === null) return null; // notifikation
    switch (m.method) {
      case 'initialize':
        return reply({
          protocolVersion: m.params?.protocolVersion || '2025-06-18',
          capabilities: { tools: {} },
          serverInfo: { name: 'lillebraende-booking', version: '1.0.0' },
          instructions: `Bookingsystem for sommerhuset Lillebrænde. Du er logget ind som ${user.name}. Datoer er ÅÅÅÅ-MM-DD, og bookinger er hele dage.`,
        });
      case 'ping': return reply({});
      case 'tools/list': return reply({ tools: MCP_TOOLS });
      case 'tools/call':
        try {
          const out = await mcpTool(env, user, m.params?.name, m.params?.arguments || {});
          return reply({ content: [{ type: 'text', text: JSON.stringify(out, null, 2) }], structuredContent: out });
        } catch (e) {
          return reply({ content: [{ type: 'text', text: e.message }], isError: true });
        }
      default:
        return { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Method not found' } };
    }
  };
  if (Array.isArray(msg)) {
    const out = (await Promise.all(msg.map(handle))).filter(Boolean);
    return out.length ? json(out) : new Response(null, { status: 202 });
  }
  const out = await handle(msg);
  return out ? json(out) : new Response(null, { status: 202 });
}

function openapi(origin) {
  const dateParam = (name) => ({ name, in: 'query', required: true, schema: { type: 'string', format: 'date' } });
  return {
    openapi: '3.1.0',
    info: { title: 'Lillebrænde booking', version: '1.0.0', description: 'Se og lav bookinger af sommerhuset Lillebrænde. Bookinger er hele dage; end er sidste dag (inklusiv).' },
    servers: [{ url: origin }],
    components: { securitySchemes: { apiKey: { type: 'http', scheme: 'bearer' } } },
    security: [{ apiKey: [] }],
    paths: {
      '/api/v1/bookings': {
        get: { operationId: 'listBookings', summary: 'Vis bookinger i en periode', parameters: [dateParam('from'), dateParam('to')], responses: { 200: { description: 'OK' } } },
        post: {
          operationId: 'createBooking', summary: 'Book Lillebrænde',
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['start', 'end'], properties: { start: { type: 'string', format: 'date' }, end: { type: 'string', format: 'date' }, note: { type: 'string' }, udlejning: { type: 'boolean' } } } } } },
          responses: { 200: { description: 'Oprettet' }, 409: { description: 'Allerede booket' } },
        },
      },
      '/api/v1/availability': {
        get: { operationId: 'checkAvailability', summary: 'Er Lillebrænde ledigt?', parameters: [dateParam('from'), dateParam('to')], responses: { 200: { description: 'OK' } } },
      },
      '/api/v1/bookings/{id}': {
        delete: { operationId: 'deleteBooking', summary: 'Slet egen booking', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }], responses: { 200: { description: 'Slettet' } } },
      },
    },
  };
}

// ---------- router ----------
async function route(req, env, ctx) {
  const url = new URL(req.url);
  if (/^\/(api|mcp|calendar\.ics)/.test(url.pathname)) await ensureDb(env);
  const p = url.pathname;
  const m = req.method;

  // Offentlige
  if (p === '/calendar.ics' || p === '/api/export.ics') {
    const { results } = await env.DB.prepare('SELECT * FROM bookings ORDER BY start_date').all();
    const headers = { 'content-type': 'text/calendar; charset=utf-8', 'cache-control': 'public, max-age=300' };
    if (p === '/api/export.ics') headers['content-disposition'] = `attachment; filename="lillebraende-${new Date().toISOString().slice(0, 10)}.ics"`;
    return new Response(toICS(results, { host: url.hostname }), { headers });
  }
  if (p === '/openapi.json') return json(openapi(url.origin), 200, { 'access-control-allow-origin': '*' });
  if (p === '/api/news') return news(env, ctx);
  if (p === '/api/bookings' && m === 'GET')
    return json({ bookings: (await listBookings(env, url.searchParams.get('from'), url.searchParams.get('to'))).map(publicBooking) });
  if (p === '/api/state' && m === 'GET') {
    const user = await sessionUser(req, env);
    return json({ user: publicUser(user), message: await getMessage(env), categories: CATEGORIES });
  }
  if (p === '/api/login' && m === 'POST') return login(req, env);
  if (p === '/api/logout' && m === 'POST') return logout(req, env);

  // MCP + REST for ChatGPT/Claude (API-nøgle)
  if (p === '/mcp' || p.startsWith('/mcp/') || p.startsWith('/api/v1/')) {
    const key = p.startsWith('/mcp/') ? decodeURIComponent(p.slice(5)) : bearer(req);
    const user = await apiKeyUser(key, env);
    if (!user) return json({ error: 'Mangler eller forkert API-nøgle' }, 401, { 'www-authenticate': 'Bearer' });
    if (p.startsWith('/mcp')) return mcp(req, env, user);
    const sub = p.slice('/api/v1/'.length);
    if (sub === 'bookings' && m === 'GET') return json(await mcpTool(env, user, 'list_bookings', Object.fromEntries(url.searchParams)));
    if (sub === 'availability' && m === 'GET') return json(await mcpTool(env, user, 'check_availability', Object.fromEntries(url.searchParams)));
    if (sub === 'bookings' && m === 'POST') return json(await mcpTool(env, user, 'create_booking', await readJson(req)));
    const dm = sub.match(/^bookings\/(\d+)$/);
    if (dm && m === 'DELETE') return json(await mcpTool(env, user, 'delete_booking', { id: +dm[1] }));
    return fail(404, 'Ikke fundet');
  }

  // Kræver login
  if (p.startsWith('/api/')) {
    const user = await sessionUser(req, env);
    if (!user) return fail(401, 'Log ind først');
    if (p === '/api/password' && m === 'POST') return changePassword(req, env, user);
    if (user.must_change) return fail(403, 'Vælg dit eget password først');

    if (p === '/api/bookings' && m === 'POST') return json({ booking: publicBooking(await createBooking(env, user, await readJson(req))) });
    const bm = p.match(/^\/api\/bookings\/(\d+)$/);
    if (bm && m === 'PUT') return json({ booking: publicBooking(await updateBooking(env, user, +bm[1], await readJson(req))) });
    if (bm && m === 'DELETE') return json({ deleted: publicBooking(await deleteBooking(env, user, +bm[1])) });
    if (p === '/api/message' && m === 'PUT') return json({ message: await setMessage(env, user, (await readJson(req)).text) });
    if (p === '/api/import' && m === 'POST') return json(await importICS(env, user, await readJson(req)));
    if (p === '/api/apikey' && m === 'POST') {
      const key = 'lb_' + randomToken(24);
      await env.DB.prepare('UPDATE users SET api_key_hash = ? WHERE id = ?').bind(await sha256(key), user.id).run();
      return json({ key, mcpUrl: `${url.origin}/mcp/${key}`, openapiUrl: `${url.origin}/openapi.json` });
    }
    if (p === '/api/apikey' && m === 'DELETE') {
      await env.DB.prepare('UPDATE users SET api_key_hash = NULL WHERE id = ?').bind(user.id).run();
      return json({ ok: true });
    }
    return fail(404, 'Ikke fundet');
  }

  return env.ASSETS.fetch(req);
}

export default {
  async fetch(req, env, ctx) {
    try {
      return await route(req, env, ctx);
    } catch (e) {
      if (e instanceof HttpError) return fail(e.status, e.message);
      console.error(e);
      return fail(500, 'Der skete en fejl. Prøv igen.');
    }
  },
};
