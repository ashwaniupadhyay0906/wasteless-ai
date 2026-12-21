// Integrations: API keys, webhooks, POS sales, IoT devices (smart scale / bin / thermometer), Excel/CSV import,
// OpenAPI docs, SMS commands, missed-call & IVR (Twilio), Telegram bot, and Razorpay subscriptions.
import { quote } from './v119.js';
import crypto from 'node:crypto';
import { q, tx, audit, notify } from '../db.js';
import { requireRole, requireManager, requireAdmin, adminCan, userById } from '../lib/auth.js';
import { v, today, addDays } from '../lib/validate.js';
import { bad, notFound, forbidden, rateLimit, HttpError } from '../lib/http.js';
import { sha256, randomCode } from '../lib/secrets.js';
import { cfg, getBlob, setBlob } from '../config-store.js';
import { config } from '../config.js';
import { WEBHOOK_EVENTS, fireWebhooks } from '../services/webhooks.js';
import { sendSms, sendTelegram, logMessage, normPhone } from '../services/channels.js';
import { callAI } from '../ml/ai-client.js';
import { invoke } from '../internal.js';
import { translate } from '../i18n.js';
import { featureOn } from '../flags.js';
import { RAW } from './admin.js';

const base = () => (config.publicUrl || '').replace(/\/$/, '');
const MEMBER = requireRole('provider', 'ngo'), PROV = requireRole('provider');
const feature = (k) => (ctx) => { if (ctx.user && !featureOn(ctx.user, k)) throw forbidden('This feature is turned off'); };
const canManageOrg = (user) => user.role === 'admin' ? adminCan(user, 'settings') : user.org_role === 'manager';
const xml = (res, body) => { res.writeHead(200, { 'Content-Type': 'text/xml; charset=utf-8' }); res.end(`<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>`); return RAW; };
const xesc = (s) => String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));

// Twilio signs webhooks: base64(HMAC-SHA1(auth_token, full URL + sorted key/value pairs))
function twilioOk(req, body) {
  const token = cfg('sms').auth_token; const sig = req.headers['x-twilio-signature'];
  if (!token || !sig) return false;
  const url = base() + req.url;
  const data = url + Object.keys(body).sort().map((k) => k + body[k]).join('');
  const want = crypto.createHmac('sha1', token).update(data).digest('base64');
  return want.length === sig.length && crypto.timingSafeEqual(Buffer.from(want), Buffer.from(sig));
}
const userByPhone = (phone) => {
  const p = normPhone(phone); if (!p) return null;
  const tail = p.replace(/\D/g, '').slice(-10);
  return q.all("SELECT id, phone FROM users WHERE status = 'active' AND phone IS NOT NULL").find((u) => String(u.phone).replace(/\D/g, '').slice(-10) === tail) || null;
};

// CSV parser (quotes, commas, newlines in quotes)
export function parseCsv(text) {
  const rows = []; let row = [], cell = '', inq = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inq) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') inq = false; else cell += c; }
    else if (c === '"') inq = true;
    else if (c === ',' || c === ';' || c === '\t') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => String(x).trim()));
}
const normDate = (s) => {
  s = String(s ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/.exec(s); // DD/MM/YYYY (India)
  if (m) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  if (/^\d{5}$/.test(s)) return new Date(Date.UTC(1899, 11, 30) + +s * 864e5).toISOString().slice(0, 10); // Excel serial
  return null;
};

export function openApi(router) {
  const paths = {};
  for (const r of router.routes) {
    if (!r.pattern?.startsWith('/api/')) continue;
    const p = r.pattern.replace(/:([a-zA-Z_]+)/g, '{$1}');
    const tag = r.pattern.split('/')[2];
    const params = r.keys.map((k) => ({ name: k, in: 'path', required: true, schema: { type: 'string' } }));
    (paths[p] ||= {})[r.method.toLowerCase()] = { tags: [tag], summary: `${r.method} ${r.pattern}`, parameters: params.length ? params : undefined,
      ...(['POST', 'PATCH'].includes(r.method) ? { requestBody: { content: { 'application/json': { schema: { type: 'object' } } } } } : {}),
      responses: { 200: { description: 'OK' }, 400: { description: 'Validation error {error, details}' }, 401: { description: 'Login needed' }, 403: { description: 'Not allowed' } } };
  }
  return {
    openapi: '3.0.3',
    info: { title: 'WasteLess AI API', version: '1.02', description: 'Every dashboard uses this API. Authenticate with the X-API-Key header (create keys in Integrations), or a Bearer token from POST /api/auth/token. Keys are read-only unless given the pos, iot or write scope. All errors are JSON {error, details}.' },
    servers: [{ url: base() || '/' }],
    components: { securitySchemes: { apiKey: { type: 'apiKey', in: 'header', name: 'X-API-Key' }, bearer: { type: 'http', scheme: 'bearer' }, deviceKey: { type: 'apiKey', in: 'header', name: 'X-Device-Key' } } },
    security: [{ apiKey: [] }, { bearer: [] }],
    'x-webhook-events': WEBHOOK_EVENTS,
    paths,
  };
}

export default function (r) {
  // ---------------- API keys
  r.get('/api/api-keys', requireRole(), ({ user }) => ({ keys: q.all(`SELECT id, name, prefix, scopes, last_used, revoked, created_at FROM api_keys WHERE ${user.role === 'admin' ? 'org_id IS NULL' : 'org_id = ?'} ORDER BY id DESC`, ...(user.role === 'admin' ? [] : [user.org_id])) }));
  r.post('/api/api-keys', requireRole(), ({ user, body, ip }) => {
    if (!canManageOrg(user)) throw forbidden('Only managers can create API keys');
    const d = v(body, { name: ['string', { min: 2, max: 60 }] });
    const scopes = (Array.isArray(body.scopes) ? body.scopes : ['read']).filter((s) => ['read', 'pos', 'iot', 'write'].includes(s));
    const prefix = randomCode(8).toLowerCase(), secret = crypto.randomBytes(24).toString('base64url'), key = `wl_${prefix}_${secret}`;
    const { id } = q.run('INSERT INTO api_keys (org_id, user_id, name, prefix, key_hash, scopes) VALUES (?,?,?,?,?,?)', user.role === 'admin' ? null : user.org_id, user.id, d.name, prefix, sha256(key), (scopes.length ? scopes : ['read']).join(','));
    audit(user.id, 'api_key_create', 'api_key', id, { scopes }, ip);
    return { id, key, message: 'Copy this key now — it will not be shown again.' };
  });
  r.delete('/api/api-keys/:id', requireRole(), ({ user, params, ip }) => {
    if (!canManageOrg(user)) throw forbidden('Only managers can revoke API keys');
    q.run(`UPDATE api_keys SET revoked = 1 WHERE id = ? AND ${user.role === 'admin' ? 'org_id IS NULL' : 'org_id = ?'}`, params.id, ...(user.role === 'admin' ? [] : [user.org_id]));
    audit(user.id, 'api_key_revoke', 'api_key', +params.id, null, ip); return { ok: true };
  });

  // ---------------- webhooks
  r.get('/api/webhooks', requireRole(), ({ user }) => ({ events: WEBHOOK_EVENTS, webhooks: q.all(`SELECT id, url, events, active, last_status, last_at, created_at FROM webhooks WHERE ${user.role === 'admin' ? 'org_id IS NULL' : 'org_id = ?'} ORDER BY id DESC`, ...(user.role === 'admin' ? [] : [user.org_id])) }));
  r.post('/api/webhooks', requireRole(), ({ user, body, ip }) => {
    if (!canManageOrg(user)) throw forbidden('Only managers can add webhooks');
    const d = v(body, { url: ['string', { min: 10, max: 300 }] });
    if (!/^https:\/\//.test(d.url) && config.isProd) throw bad('Webhook URL must start with https://', { url: 'https only' });
    const u = new URL(d.url); if (/^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(u.hostname) && config.isProd) throw bad('Webhook URL cannot point to a private network', { url: 'private address' });
    const events = (Array.isArray(body.events) ? body.events : ['*']).filter((e) => e === '*' || WEBHOOK_EVENTS.includes(e));
    const secret = crypto.randomBytes(20).toString('hex');
    const { id } = q.run('INSERT INTO webhooks (org_id, url, events, secret, created_by) VALUES (?,?,?,?,?)', user.role === 'admin' ? null : user.org_id, d.url, (events.length ? events : ['*']).join(','), secret, user.id);
    audit(user.id, 'webhook_create', 'webhook', id, { url: d.url }, ip);
    return { id, secret, message: 'Use this secret to check the X-WasteLess-Signature header. It is shown only once.' };
  });
  r.patch('/api/webhooks/:id', requireRole(), ({ user, params, body }) => { if (!canManageOrg(user)) throw forbidden('Only managers'); q.run(`UPDATE webhooks SET active = ? WHERE id = ? AND ${user.role === 'admin' ? 'org_id IS NULL' : 'org_id = ?'}`, body.active ? 1 : 0, params.id, ...(user.role === 'admin' ? [] : [user.org_id])); return { ok: true }; });
  r.delete('/api/webhooks/:id', requireRole(), ({ user, params }) => { if (!canManageOrg(user)) throw forbidden('Only managers'); q.run(`DELETE FROM webhooks WHERE id = ? AND ${user.role === 'admin' ? 'org_id IS NULL' : 'org_id = ?'}`, params.id, ...(user.role === 'admin' ? [] : [user.org_id])); return { ok: true }; });
  r.post('/api/webhooks/:id/test', requireRole(), async ({ user, params }) => {
    const h = q.get(`SELECT * FROM webhooks WHERE id = ? AND ${user.role === 'admin' ? 'org_id IS NULL' : 'org_id = ?'}`, params.id, ...(user.role === 'admin' ? [] : [user.org_id])); if (!h) throw notFound('Webhook not found');
    const body = JSON.stringify({ event: 'test', at: new Date().toISOString(), data: { message: 'Test from WasteLess AI' } });
    try {
      const res = await fetch(h.url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-WasteLess-Event': 'test', 'X-WasteLess-Signature': 'sha256=' + crypto.createHmac('sha256', h.secret).update(body).digest('hex') }, body, signal: AbortSignal.timeout(10000) });
      q.run("UPDATE webhooks SET last_status = ?, last_at = datetime('now') WHERE id = ?", String(res.status), h.id); return { ok: res.ok, status: res.status };
    } catch (e) { q.run("UPDATE webhooks SET last_status = ?, last_at = datetime('now') WHERE id = ?", 'error: ' + e.message.slice(0, 80), h.id); return { ok: false, error: e.message }; }
  });

  // ---------------- POS: sales from the billing system become "sold" in the daily log
  r.post('/api/integrations/pos/sales', PROV, feature('pos'), ({ user, body, ip }) => {
    // Generic: {date, items:[{name|item_id, sold, prepared?}]}.  Petpooja-style: {order:{created_on, items:[{name, quantity}]}}
    const date = normDate(body.date || body.order?.created_on || body.order?.order_date || today());
    if (!date || date > today()) throw bad('date must be today or earlier (YYYY-MM-DD)');
    const raw = Array.isArray(body.items) ? body.items : Array.isArray(body.order?.items) ? body.order.items : Array.isArray(body.OrderItem) ? body.OrderItem : [];
    if (!raw.length) throw bad('No items in the sale');
    const items = q.all('SELECT id, name FROM food_items WHERE org_id = ?', user.org_id);
    const byName = new Map(items.map((i) => [i.name.toLowerCase().trim(), i.id]));
    const mapping = getBlob(`pos_map:${user.org_id}`, {});
    const sums = new Map(), unmapped = [];
    for (const it of raw) {
      const name = String(it.name ?? it.item_name ?? it.ItemName ?? '').trim();
      const id = it.item_id ? (items.find((x) => x.id === +it.item_id)?.id) : byName.get(name.toLowerCase()) ?? (mapping[name.toLowerCase()] || null);
      const qty = Number(it.sold ?? it.quantity ?? it.qty ?? it.Quantity ?? 0);
      if (!id) { unmapped.push(name || String(it.item_id)); continue; }
      if (!(qty >= 0)) continue;
      const s = sums.get(id) || { sold: 0, prepared: null }; s.sold += qty; if (it.prepared !== undefined) s.prepared = Number(it.prepared); sums.set(id, s);
    }
    tx(() => {
      for (const [id, s] of sums) {
        const cur = q.get('SELECT * FROM daily_logs WHERE item_id = ? AND log_date = ?', id, date);
        const sold = (cur?.sold || 0) + s.sold, prepared = Math.max(s.prepared ?? cur?.prepared ?? 0, sold);
        if (cur) q.run('UPDATE daily_logs SET sold = ?, prepared = ? WHERE id = ?', sold, prepared, cur.id);
        else q.run('INSERT INTO daily_logs (org_id, item_id, log_date, prepared, sold, wasted) VALUES (?,?,?,?,?,0)', user.org_id, id, date, prepared, sold);
      }
    });
    if (unmapped.length) audit(user.id, 'pos_unmapped', 'daily_log', null, { names: [...new Set(unmapped)].slice(0, 20) }, ip);
    return { date, updated: sums.size, unmapped: [...new Set(unmapped)] };
  });
  r.get('/api/integrations/pos/mapping', PROV, ({ user }) => ({ mapping: getBlob(`pos_map:${user.org_id}`, {}) }));
  r.patch('/api/integrations/pos/mapping', PROV, requireManager, ({ user, body }) => {
    const m = {}; for (const [k, val] of Object.entries(body.mapping || {})) if (q.get('SELECT id FROM food_items WHERE id = ? AND org_id = ?', val, user.org_id)) m[k.toLowerCase().trim()] = +val;
    setBlob(`pos_map:${user.org_id}`, m); return { mapping: m };
  });

  // ---------------- IoT devices
  r.get('/api/iot/devices', PROV, feature('iot'), ({ user }) => ({ devices: q.all('SELECT d.id, d.kind, d.name, d.item_id, d.min_c, d.max_c, d.last_value, d.last_seen, d.created_at, fi.name AS item_name FROM iot_devices d LEFT JOIN food_items fi ON fi.id = d.item_id WHERE d.org_id = ? ORDER BY d.id', user.org_id) }));
  r.post('/api/iot/devices', PROV, requireManager, feature('iot'), ({ user, body, ip }) => {
    const d = v(body, { kind: ['string', { oneOf: ['scale', 'bin', 'temperature'] }], name: ['string', { min: 2, max: 60 }], item_id: ['number', { optional: true, int: true }], min_c: ['number', { optional: true, min: -40, max: 100 }], max_c: ['number', { optional: true, min: -40, max: 120 }] });
    if (d.item_id && !q.get('SELECT id FROM food_items WHERE id = ? AND org_id = ?', d.item_id, user.org_id)) throw bad('Item not found');
    const key = 'dev_' + crypto.randomBytes(20).toString('base64url');
    const { id } = q.run('INSERT INTO iot_devices (org_id, kind, name, key_hash, item_id, min_c, max_c) VALUES (?,?,?,?,?,?,?)', user.org_id, d.kind, d.name, sha256(key), d.item_id ?? null,
      d.kind === 'temperature' ? d.min_c ?? null : null, d.kind === 'temperature' ? d.max_c ?? null : null);
    audit(user.id, 'iot_add', 'iot_device', id, { kind: d.kind }, ip);
    return { id, device_key: key, endpoint: `${base()}/api/iot/readings`, message: 'Put this key in the device. It is shown only once.' };
  });
  // DELETE /api/iot/devices/:id → moved to the trash (routes/trash.js)
  r.get('/api/iot/devices/:id/readings', PROV, ({ user, params, query }) => {
    const d = q.get('SELECT * FROM iot_devices WHERE id = ? AND org_id = ?', params.id, user.org_id); if (!d) throw notFound('Device not found');
    return { readings: q.all("SELECT value, unit, created_at FROM iot_readings WHERE device_id = ? AND created_at >= datetime('now', ?) ORDER BY id", d.id, `-${Math.min(30, +query.days || 1)} day`) };
  });
  // devices post here with X-Device-Key (no login): {value, unit?}
  r.post('/api/iot/readings', ({ req, body, ip }) => {
    const key = String(req.headers['x-device-key'] || ''); if (!key) throw new HttpError(401, 'X-Device-Key header missing');
    const dev = q.get('SELECT * FROM iot_devices WHERE key_hash = ?', sha256(key)); if (!dev) throw new HttpError(401, 'Unknown device');
    rateLimit('iot:' + dev.id, 120, 60e3);
    const list = Array.isArray(body.readings) ? body.readings.slice(0, 100) : [body];
    const out = [];
    for (const rd of list) {
      const value = Number(rd.value); if (!Number.isFinite(value)) continue;
      const unit = String(rd.unit || (dev.kind === 'temperature' ? 'C' : 'kg')).slice(0, 8);
      q.run('INSERT INTO iot_readings (device_id, value, unit, item_id) VALUES (?,?,?,?)', dev.id, value, unit, dev.item_id);
      out.push(value);
      if (dev.kind === 'temperature' && ((dev.min_c !== null && value < dev.min_c) || (dev.max_c !== null && value > dev.max_c))) {
        const last = getBlob(`iot_alert:${dev.id}`, 0);
        if (Date.now() - last > 30 * 60e3) {
          setBlob(`iot_alert:${dev.id}`, Date.now());
          notify({ orgId: dev.org_id, kind: 'temperature', message: `Temperature alert: ${dev.name} reads ${value} °C (allowed ${dev.min_c ?? '–'} to ${dev.max_c ?? '–'} °C). Check the food.` });
          fireWebhooks('iot.alert', dev.org_id, { device: dev.name, value, min_c: dev.min_c, max_c: dev.max_c });
        }
      }
      // a waste scale/bin tied to a menu item sold in kg adds the weight to today's waste (never more than what was left over)
      if (['scale', 'bin'].includes(dev.kind) && dev.item_id && value > 0 && unit === 'kg') {
        const it = q.get('SELECT unit FROM food_items WHERE id = ?', dev.item_id);
        const lg = q.get('SELECT * FROM daily_logs WHERE item_id = ? AND log_date = ?', dev.item_id, today());
        if (it?.unit === 'kg' && lg) q.run('UPDATE daily_logs SET wasted = MIN(prepared - sold, wasted + ?) WHERE id = ?', value, lg.id);
      }
    }
    if (out.length) q.run("UPDATE iot_devices SET last_value = ?, last_seen = datetime('now') WHERE id = ?", out[out.length - 1], dev.id);
    return { ok: true, saved: out.length };
  });

  // ---------------- Excel / CSV import of daily logs
  r.post('/api/provider/import', PROV, requireManager, async ({ user, body, ip }) => {
    const d = v(body, { filename: ['string', { max: 200 }], data: ['string', { min: 10 }], commit: ['bool', { optional: true, default: 0 }], create_items: ['bool', { optional: true, default: 0 }] });
    let rows;
    if (/\.xlsx?$/i.test(d.filename)) {
      const out = await callAI('/v1/import/xlsx', { data: d.data.replace(/^data:[^,]+,/, '') }, 60000);
      if (!out) throw new HttpError(503, 'Reading Excel files needs the Python AI service. Save the sheet as CSV, or start the service with: npm run ai');
      rows = out.rows;
    } else rows = parseCsv(Buffer.from(d.data.replace(/^data:[^,]+,/, ''), 'base64').toString('utf8').replace(/^﻿/, ''));
    if (!rows?.length || rows.length < 2) throw bad('The file has no rows');
    const head = rows[0].map((h) => String(h).toLowerCase().trim());
    const col = (...names) => head.findIndex((h) => names.some((n) => h === n || h.includes(n)));
    const ci = { date: col('date', 'tarikh', 'day'), item: col('item', 'dish', 'name', 'menu'), prepared: col('prepared', 'cooked', 'made', 'banaya'), sold: col('sold', 'served', 'eaten', 'bika'), wasted: col('wasted', 'waste', 'bacha', 'thrown') };
    if (ci.date < 0 || ci.item < 0 || ci.prepared < 0 || ci.sold < 0) throw bad('Columns needed: date, item, prepared, sold (and optionally wasted)', { columns: head.join(', ') });
    const items = new Map(q.all('SELECT id, name FROM food_items WHERE org_id = ?', user.org_id).map((i) => [i.name.toLowerCase().trim(), i.id]));
    const good = [], errors = [], newItems = new Set();
    rows.slice(1, 5001).forEach((rw, i) => {
      const date = normDate(rw[ci.date]), name = String(rw[ci.item] ?? '').trim(), prepared = Number(rw[ci.prepared]), sold = Number(rw[ci.sold]), wasted = ci.wasted >= 0 && rw[ci.wasted] !== '' ? Number(rw[ci.wasted]) : Math.max(0, prepared - sold);
      const line = i + 2;
      if (!date) return errors.push({ line, error: 'bad date' });
      if (date > today()) return errors.push({ line, error: 'future date' });
      if (!name) return errors.push({ line, error: 'no item' });
      if (!(prepared >= 0) || !(sold >= 0) || sold > prepared) return errors.push({ line, error: 'prepared/sold not valid' });
      if (!items.has(name.toLowerCase())) { if (!d.create_items) return errors.push({ line, error: `unknown item "${name}"` }); newItems.add(name); }
      good.push({ name, log_date: date, prepared, sold, wasted: Math.min(Math.max(0, wasted || 0), prepared - sold) });
    });
    if (!d.commit) return { preview: good.slice(0, 20), rows: good.length, errors: errors.slice(0, 50), error_count: errors.length, new_items: [...newItems] };
    for (const n of newItems) { const { id } = q.run('INSERT INTO food_items (org_id, name) VALUES (?,?)', user.org_id, n.slice(0, 80)); items.set(n.toLowerCase(), id); }
    let saved = 0;
    for (let i = 0; i < good.length; i += 200) {
      const r2 = await invoke(user, 'POST', '/api/provider/logs', { entries: good.slice(i, i + 200).map((g) => ({ item_id: items.get(g.name.toLowerCase()), log_date: g.log_date, prepared: g.prepared, sold: g.sold, wasted: g.wasted })) });
      saved += r2.saved;
    }
    audit(user.id, 'import_logs', 'daily_log', null, { saved, errors: errors.length, file: d.filename }, ip);
    return { saved, errors: errors.slice(0, 50), error_count: errors.length, new_items: [...newItems] };
  });

  // ---------------- SMS commands (works on any phone): "SURPLUS 20 dal chawal", "STATUS", "HELP"
  r.post('/api/integrations/sms/inbound', async ({ req, body, res, query }) => {
    const twilio = !!req.headers['x-twilio-signature'];
    if (twilio ? !twilioOk(req, body) : query.key !== sha256('sms:' + config.jwtSecret).slice(0, 24)) throw new HttpError(403, 'Bad signature');
    const from = body.From || body.from || body.sender, text = String(body.Body || body.text || body.message || '').trim();
    logMessage('sms', from, text, 'received', null, null, null, 'in');
    const reply = await smsCommand(from, text);
    if (twilio) return xml(res, `<Message>${xesc(reply)}</Message>`);
    return { reply };
  });
  r.get('/api/integrations/sms/info', requireAdmin('settings'), () => ({ inbound_url: `${base()}/api/integrations/sms/inbound?key=${sha256('sms:' + config.jwtSecret).slice(0, 24)}`, twilio_url: `${base()}/api/integrations/sms/inbound`, voice_url: `${base()}/api/integrations/ivr/voice`, telegram_url: `${base()}/api/integrations/telegram/${sha256('tg:' + (cfg('telegram').bot_token || '')).slice(0, 24)}` }));

  // ---------------- Missed call & IVR (Twilio Voice)
  r.post('/api/integrations/ivr/voice', ({ req, body, res }) => {
    if (!twilioOk(req, body)) throw new HttpError(403, 'Bad signature');
    if (cfg('voice').missed_call === 'true' || body.mode === 'missed') { // missed-call number: hang up, send SMS (free for the caller)
      const u = userByPhone(body.From);
      sendSms(body.From, u ? 'WasteLess AI: reply SURPLUS <meals> <food> to list food, or STATUS to see your pickups.' : `WasteLess AI: to give extra food, open ${base()}/donate`).catch(() => {});
      return xml(res, '<Reject reason="busy"/>');
    }
    return xml(res, `<Gather numDigits="1" action="${xesc(base() + '/api/integrations/ivr/menu')}" method="POST" timeout="6">
      <Say language="hi-IN">WasteLess AI mein swagat hai. Bacha hua khana dene ke liye 1 dabaiye. Aaj ka impact sunne ke liye 2 dabaiye.</Say>
      <Say language="en-IN">Welcome to WasteLess AI. Press 1 to give surplus food. Press 2 to hear today's impact.</Say></Gather><Say language="en-IN">Goodbye.</Say>`);
  });
  r.post('/api/integrations/ivr/menu', ({ req, body, res }) => {
    if (!twilioOk(req, body)) throw new HttpError(403, 'Bad signature');
    if (body.Digits === '1') {
      const u = userByPhone(body.From);
      sendSms(body.From, u ? 'WasteLess AI: reply to this SMS with SURPLUS <meals> <food>, e.g. SURPLUS 20 dal chawal' : `WasteLess AI: fill this short form and an NGO nearby will collect: ${base()}/donate`).catch(() => {});
      return xml(res, '<Say language="hi-IN">Humne aapko SMS bheja hai. Dhanyavaad.</Say><Say language="en-IN">We have sent you an SMS. Thank you.</Say>');
    }
    if (body.Digits === '2') {
      const m = q.get("SELECT COALESCE(SUM(meals_delivered),0) AS m FROM pickup_requests WHERE status = 'delivered' AND delivered_at >= date('now')").m;
      const all = q.get("SELECT COALESCE(SUM(meals_delivered),0) AS m FROM pickup_requests WHERE status = 'delivered'").m;
      return xml(res, `<Say language="en-IN">Today ${m} meals reached people. In total, ${all} meals have been saved. Thank you.</Say>`);
    }
    return xml(res, '<Redirect method="POST">' + xesc(base() + '/api/integrations/ivr/voice') + '</Redirect>');
  });

  // ---------------- Telegram bot: /start CODE links the chat to a user for alerts
  r.post('/api/me/telegram-link', requireRole(), ({ user }) => {
    const c = cfg('telegram'); if (!c.bot_token || !c.bot_username) throw bad('Telegram is not set up by the admin yet');
    const code = randomCode(8), links = getBlob('tg_links', {});
    for (const [k, x] of Object.entries(links)) if (Date.now() - x.at > 30 * 60e3) delete links[k];
    links[code] = { user: user.id, at: Date.now() }; setBlob('tg_links', links);
    return { url: `https://t.me/${c.bot_username}?start=${code}`, code };
  });
  r.post('/api/integrations/telegram/:secret', async ({ params, body }) => {
    const tok = cfg('telegram').bot_token;
    if (!tok || params.secret !== sha256('tg:' + tok).slice(0, 24)) throw new HttpError(403, 'Bad secret');
    const msg = body.message; if (!msg?.text) return { ok: true };
    const chat = msg.chat.id, text = msg.text.trim();
    const m = /^\/start\s+([A-Z0-9]{8})$/i.exec(text);
    if (m) {
      const links = getBlob('tg_links', {}), l = links[m[1].toUpperCase()];
      if (!l) { await sendTelegram(chat, 'This link has expired. Open WasteLess AI → Settings → Notifications and try again.'); return { ok: true }; }
      delete links[m[1].toUpperCase()]; setBlob('tg_links', links);
      const u = q.get('SELECT notif_prefs, lang FROM users WHERE id = ?', l.user);
      const p = { ...(u.notif_prefs ? JSON.parse(u.notif_prefs) : {}), telegram: true, telegram_chat_id: chat };
      q.run('UPDATE users SET notif_prefs = ? WHERE id = ?', JSON.stringify(p), l.user);
      await sendTelegram(chat, translate(u.lang || 'en', 'Connected! You will get WasteLess AI alerts here. Send /stop to turn them off.'), l.user);
      return { ok: true };
    }
    if (text === '/stop') {
      for (const u of q.all("SELECT id, notif_prefs FROM users WHERE notif_prefs LIKE ?", `%"telegram_chat_id":${chat}%`)) { const p = JSON.parse(u.notif_prefs); delete p.telegram_chat_id; p.telegram = false; q.run('UPDATE users SET notif_prefs = ? WHERE id = ?', JSON.stringify(p), u.id); }
      await sendTelegram(chat, 'Alerts turned off.'); return { ok: true };
    }
    const all = q.get("SELECT COALESCE(SUM(meals_delivered),0) AS m FROM pickup_requests WHERE status = 'delivered'").m;
    await sendTelegram(chat, `WasteLess AI — ${all} meals saved so far.\nCommands: /start <code> to link your account, /stop to turn off alerts.\n${base()}`);
    return { ok: true };
  });

  // ---------------- Billing (Razorpay) and plans
  const plans = () => { try { return JSON.parse(cfg('billing').plans || '[]'); } catch { return []; } };
  r.get('/api/billing', MEMBER, feature('billing'), ({ user }) => ({ plans: plans(), current: user.plan || 'free', key_id: cfg('billing').razorpay_key_id || null,
    subscriptions: q.all('SELECT id, plan, amount, currency, status, period_end, created_at, invoice_no, promo_code, discount, gst_amount FROM subscriptions WHERE org_id = ? ORDER BY id DESC LIMIT 20', user.org_id) }));
  r.post('/api/billing/order', MEMBER, requireManager, feature('billing'), async ({ user, body }) => {
    const c = cfg('billing'), plan = plans().find((p) => p.id === body.plan);
    if (!plan || !plan.amount) throw bad('Choose a paid plan');
    if (!c.razorpay_key_id || !c.razorpay_key_secret) throw bad('Online payment is not set up yet — contact the admin');
    const qt = quote(body.plan, body.code); // v1.19: promo code and GST
    const res = await fetch('https://api.razorpay.com/v1/orders', { method: 'POST', headers: { Authorization: 'Basic ' + Buffer.from(`${c.razorpay_key_id}:${c.razorpay_key_secret}`).toString('base64'), 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: Math.round(qt.total * 100), currency: qt.currency, receipt: `org${user.org_id}-${Date.now()}`, notes: { org_id: String(user.org_id), plan: plan.id, promo: qt.code || '' } }) });
    const o = await res.json(); if (!o.id) throw bad('Payment gateway error: ' + (o.error?.description || res.status));
    q.run('INSERT INTO subscriptions (org_id, plan, amount, currency, gateway_order_id, promo_code, discount, gst_amount, base_amount) VALUES (?,?,?,?,?,?,?,?,?)', user.org_id, plan.id, qt.total, qt.currency, o.id, qt.code, qt.discount, qt.gst, qt.base);
    return { order_id: o.id, amount: o.amount, currency: o.currency, key_id: c.razorpay_key_id, name: plan.name };
  });
  const activate = (orderId, paymentId) => {
    const s = q.get('SELECT * FROM subscriptions WHERE gateway_order_id = ?', orderId); if (!s || s.status === 'active') return s;
    const end = addDays(today(), 30);
    q.run("UPDATE subscriptions SET status = 'active', gateway_payment_id = ?, period_end = ? WHERE id = ?", paymentId, end, s.id);
    q.run('UPDATE organizations SET plan = ? WHERE id = ?', s.plan, s.org_id);
    if (s.promo_code) q.run('UPDATE promo_codes SET used = used + 1 WHERE code = ?', s.promo_code);
    notify({ orgId: s.org_id, kind: 'billing', message: `Payment received — your ${s.plan} plan is active until ${end}.` });
    return s;
  };
  r.post('/api/billing/verify', MEMBER, ({ user, body }) => {
    const d = v(body, { razorpay_order_id: ['string', { max: 60 }], razorpay_payment_id: ['string', { max: 60 }], razorpay_signature: ['string', { max: 200 }] });
    // v1.08: never verify with an empty secret, and compare in constant time
    const secret = cfg('billing').razorpay_key_secret;
    if (!secret) throw bad('Online payment is not set up');
    const want = crypto.createHmac('sha256', secret).update(`${d.razorpay_order_id}|${d.razorpay_payment_id}`).digest('hex');
    if (want.length !== d.razorpay_signature.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(d.razorpay_signature))) throw bad('Payment could not be verified');
    const s = q.get('SELECT org_id FROM subscriptions WHERE gateway_order_id = ?', d.razorpay_order_id); if (!s || s.org_id !== user.org_id) throw notFound('Order not found');
    activate(d.razorpay_order_id, d.razorpay_payment_id); return { ok: true };
  });
  r.post('/api/integrations/razorpay/webhook', ({ req, body }) => {
    const sec = cfg('billing').razorpay_webhook_secret; const sig = String(req.headers['x-razorpay-signature'] || '');
    const want = sec ? crypto.createHmac('sha256', sec).update(req.rawBody || '').digest('hex') : '';
    if (!sec || want.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(sig))) throw new HttpError(403, 'Bad signature');
    const p = body.payload?.payment?.entity;
    if (['payment.captured', 'order.paid'].includes(body.event) && p?.order_id) activate(p.order_id, p.id);
    if (body.event === 'payment.failed' && p?.order_id) q.run("UPDATE subscriptions SET status = 'failed' WHERE gateway_order_id = ? AND status = 'created'", p.order_id);
    return { ok: true };
  });
  // v1.08: the admin panel lists the plans set in Integrations → Billing, to change an organisation's plan by hand
  r.get('/api/admin/plans', requireAdmin('settings'), () => ({ plans: plans() }));
  r.patch('/api/admin/organizations/:id/plan', requireAdmin('settings'), ({ user, params, body, ip }) => {
    const plan = plans().find((p) => p.id === body.plan); if (!plan) throw bad('Unknown plan');
    q.run('UPDATE organizations SET plan = ? WHERE id = ?', plan.id, params.id);
    audit(user.id, 'plan_set', 'organization', +params.id, { plan: plan.id }, ip); return { ok: true };
  });
  r.patch('/api/org/white-label', MEMBER, requireManager, ({ user, body }) => {
    if (!['pro', 'enterprise'].includes(user.plan || 'free')) throw forbidden('White-label is part of the Pro and Enterprise plans');
    const wl = { name: String(body.name || '').slice(0, 60) || null, color: /^#[0-9a-f]{6}$/i.test(body.color || '') ? body.color : null, logo: /^uploads\//.test(body.logo || '') ? body.logo : null };
    q.run('UPDATE organizations SET white_label = ? WHERE id = ?', JSON.stringify(wl), user.org_id); return { white_label: wl };
  });
}

export function expireSubscriptions() {
  for (const s of q.all("SELECT * FROM subscriptions WHERE status = 'active' AND period_end < date('now')")) {
    q.run("UPDATE subscriptions SET status = 'expired' WHERE id = ?", s.id);
    if (!q.get("SELECT id FROM subscriptions WHERE org_id = ? AND status = 'active' AND period_end >= date('now')", s.org_id)) {
      q.run("UPDATE organizations SET plan = 'free' WHERE id = ?", s.org_id);
      notify({ orgId: s.org_id, kind: 'billing', message: `Your ${s.plan} plan has ended. Renew it in Billing to keep its features.` });
    }
  }
}

// SMS command handler, shared with WhatsApp/Telegram if wanted
export async function smsCommand(from, text) {
  const words = text.split(/\s+/); const cmd = (words[0] || '').toUpperCase();
  const u = userByPhone(from);
  if (cmd === 'HELP' || !cmd) return 'WasteLess AI: SURPLUS <meals> <food> to list food · STATUS for your pickups · Donors: ' + base() + '/donate';
  if (!u) return `This number is not linked to an account. Add it in Settings → Notifications. To give food as a donor: ${base()}/donate`;
  const user = userById(u.id);
  if (cmd === 'SURPLUS' || cmd === 'BACHA' || cmd === 'KHANA') {
    if (user.role !== 'provider') return 'Only kitchens can list surplus by SMS.';
    const meals = parseInt(words[1], 10); const title = words.slice(2).join(' ').slice(0, 100) || 'Surplus food';
    if (!(meals > 0)) return 'Write it like: SURPLUS 20 dal chawal';
    try {
      const out = await invoke({ ...user, org_role: user.org_role === 'staff' ? 'manager' : user.org_role }, 'POST', '/api/provider/listings', { title, quantity: meals, unit: 'meals', meals_estimate: meals, is_veg: !/(chicken|mutton|fish|egg|anda|meat)/i.test(title), best_before: new Date(Date.now() + 3 * 3600e3).toISOString() });
      return `Listed "${title}" (${meals} meals, good for 3 h). ${out.notified ?? 0} partners told. Reply STATUS to follow.`;
    } catch (e) { return 'Could not list: ' + e.message; }
  }
  if (cmd === 'STATUS') {
    const rows = user.role === 'provider'
      ? q.all("SELECT l.title, l.status FROM surplus_listings l WHERE l.org_id = ? AND l.created_at >= date('now','-1 day') ORDER BY l.id DESC LIMIT 3", user.org_id)
      : q.all("SELECT l.title, pr.status FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id WHERE pr.partner_org_id = ? AND pr.status IN ('requested','accepted','picked_up') ORDER BY pr.id DESC LIMIT 3", user.org_id);
    return rows.length ? rows.map((x) => `${x.title}: ${x.status}`).join(' | ') : 'Nothing active right now.';
  }
  return 'Unknown command. Send HELP.';
}
