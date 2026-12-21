// Platform operations: integration settings & test messages, push subscriptions, feature flags, backups,
// monitoring, "view as user", personal data export / delete, help center, and the advanced ML endpoints.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, q, audit, notify } from '../db.js';
import { requireRole, requireAdmin, adminCan, parseCookies, setCookie, COOKIE, cookieFor, realmOf, verifyPassword, clientIp } from '../lib/auth.js';
import { v, today, addDays } from '../lib/validate.js';
import { bad, notFound, forbidden, HttpError } from '../lib/http.js';
import { CONFIG_SCHEMA, cfg, cfgPublic, setCfg, getBlob, setBlob } from '../config-store.js';
import { config } from '../config.js';
import { getSetting } from '../settings.js';
import { FEATURES, flagsFor } from '../flags.js';
import { vapidKeys, channelStatus, sendEmail, sendSms, sendWhatsApp, sendTelegram, pushToUser } from '../services/channels.js';
import { snapshot } from '../services/monitor.js';
import { s3Put } from '../lib/s3.js';
import { activeModel } from '../ml/service.js';
import { researchComparison, researchDatasetCsv, privacyBudget, anomalies, rootCauses, menuSuggestions, priceSuggestion, whatIf, explainForecast, freshness, morningBriefing } from '../ml/advanced.js';
import { RAW } from './admin.js';

const SUPER = (ctx) => { requireAdmin('settings')(ctx); };
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const backupDir = () => { const d = path.join(path.dirname(config.dbFile), 'backups'); fs.mkdirSync(d, { recursive: true }); return d; };

export async function runBackup(reason = 'scheduled') {
  const s = getSetting('backups');
  const name = `wasteless-${new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)}.db`;
  const file = path.join(backupDir(), name);
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  let uploaded = null;
  if (s.upload) {
    const c = cfg('storage');
    if (c.bucket && c.access_key && c.secret_key) {
      try { await s3Put({ endpoint: c.endpoint, region: c.region || 'auto', bucket: c.bucket, accessKey: c.access_key, secretKey: c.secret_key }, `backups/${name}`, fs.readFileSync(file), 'application/x-sqlite3'); uploaded = true; }
      catch (e) { uploaded = false; for (const a of q.all("SELECT id FROM users WHERE role = 'admin' AND admin_role = 'super' AND status = 'active'")) notify({ userId: a.id, kind: 'backup', message: `Backup upload to cloud storage failed: ${e.message.slice(0, 120)}` }); }
    }
  }
  const all = fs.readdirSync(backupDir()).filter((f) => f.endsWith('.db')).sort();
  for (const f of all.slice(0, Math.max(0, all.length - s.keep))) fs.rmSync(path.join(backupDir(), f));
  setBlob('last_backup', { name, at: new Date().toISOString(), size: fs.statSync(file).size, uploaded, reason });
  return { name, uploaded };
}
let lastBackupDay = null;
export async function backupJob() {
  const s = getSetting('backups'); if (!s.enabled) return;
  const now = new Date(), day = now.toISOString().slice(0, 10);
  if (now.getHours() === s.hour && lastBackupDay !== day && getBlob('last_backup')?.at?.slice(0, 10) !== day) { lastBackupDay = day; await runBackup(); }
}

const HELP_ROLES = ['all', 'provider', 'ngo', 'admin', 'volunteer'];

export default function (r) {
  // ---------------- integration settings (secrets never leave the server)
  r.get('/api/admin/config', SUPER, () => ({ groups: Object.fromEntries(Object.keys(CONFIG_SCHEMA).map((g) => [g, { fields: CONFIG_SCHEMA[g], values: cfgPublic(g) }])), status: channelStatus(), public_url: config.publicUrl || null }));
  r.patch('/api/admin/config/:group', SUPER, ({ user, params, body, ip }) => {
    if (!CONFIG_SCHEMA[params.group]) throw notFound('Unknown settings group');
    if (params.group === 'billing' && body.plans) { try { const p = JSON.parse(body.plans); if (!Array.isArray(p) || p.some((x) => !x.id || !x.name || !(x.amount >= 0))) throw 0; } catch { throw bad('Plans must be a JSON list like [{"id":"pro","name":"Pro","amount":999}]', { plans: 'invalid' }); } }
    let out; try { out = setCfg(params.group, body); } catch (e) { throw bad(e.message); }
    audit(user.id, 'config_update', 'settings', null, { group: params.group, fields: Object.keys(body) }, ip);
    return { values: out, status: channelStatus() };
  });
  r.post('/api/admin/config/test/:channel', SUPER, async ({ user, params, body }) => {
    const to = String(body.to || '').trim(), msg = 'Test message from WasteLess AI ✔';
    let ok;
    if (params.channel === 'email') ok = await sendEmail(to || user.email, 'WasteLess AI test', msg, user.id);
    else if (params.channel === 'sms') ok = await sendSms(to || user.user_phone, msg, user.id);
    else if (params.channel === 'whatsapp') ok = await sendWhatsApp(to || user.user_phone, msg, user.id);
    else if (params.channel === 'telegram') ok = await sendTelegram(to, msg, user.id);
    else if (params.channel === 'push') { await pushToUser(user.id, 'WasteLess AI', msg); ok = !!q.get('SELECT id FROM push_subscriptions WHERE user_id = ?', user.id); }
    else throw bad('Unknown channel');
    const last = q.get('SELECT status, error FROM messages_log WHERE user_id = ? ORDER BY id DESC LIMIT 1', user.id);
    return { ok, error: ok ? null : last?.error || 'Not configured' };
  });
  r.get('/api/admin/messages', requireAdmin('messages'), ({ query }) => ({ messages: q.all(`SELECT * FROM messages_log ${query.channel ? 'WHERE channel = ?' : ''} ORDER BY id DESC LIMIT 300`, ...(query.channel ? [query.channel] : [])) }));

  // ---------------- web push
  r.get('/api/push/key', () => ({ key: vapidKeys().publicKey }));
  r.post('/api/push/subscribe', requireRole(), ({ user, body }) => {
    const s = body.subscription || body;
    if (!s?.endpoint || !/^https:\/\//.test(s.endpoint) || !s.keys?.p256dh || !s.keys?.auth) throw bad('Invalid push subscription');
    q.run('INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES (?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth', user.id, s.endpoint, s.keys.p256dh, s.keys.auth);
    return { ok: true };
  });
  r.post('/api/push/unsubscribe', requireRole(), ({ user, body }) => { q.run('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?', user.id, String(body.endpoint || '')); return { ok: true }; });

  // ---------------- feature flags
  r.get('/api/admin/flags', SUPER, () => ({ features: FEATURES, flags: getBlob('flags', {}), cities: q.all('SELECT id, name FROM cities ORDER BY name') }));
  r.patch('/api/admin/flags', SUPER, ({ user, body, ip }) => {
    const cur = getBlob('flags', {});
    for (const [k, f] of Object.entries(body.flags || {})) {
      if (!FEATURES[k]) continue;
      cur[k] = { enabled: f.enabled !== false, roles: (f.roles || []).filter((x) => ['admin', 'provider', 'ngo'].includes(x)), cities: (f.cities || []).map(Number).filter(Boolean) };
    }
    setBlob('flags', cur); audit(user.id, 'flags_update', 'settings', null, body.flags, ip);
    return { flags: cur };
  });

  // ---------------- backups
  r.get('/api/admin/backups', SUPER, () => ({ last: getBlob('last_backup'), settings: getSetting('backups'), storage: !!cfg('storage').bucket,
    files: fs.readdirSync(backupDir()).filter((f) => f.endsWith('.db')).sort().reverse().map((f) => { const st = fs.statSync(path.join(backupDir(), f)); return { name: f, size: st.size, at: st.mtime.toISOString() }; }) }));
  r.post('/api/admin/backups', SUPER, async ({ user, ip }) => { const out = await runBackup('manual'); audit(user.id, 'backup', 'settings', null, out, ip); return out; });
  r.get('/api/admin/backups/:name', SUPER, ({ user, params, res, ip }) => {
    if (!/^wasteless-[\d-]+\.db$/.test(params.name)) throw bad('Bad name');
    const f = path.join(backupDir(), params.name); if (!fs.existsSync(f)) throw notFound('Backup not found');
    audit(user.id, 'backup_download', 'settings', null, { name: params.name }, ip);
    res.writeHead(200, { 'Content-Type': 'application/x-sqlite3', 'Content-Disposition': `attachment; filename="${params.name}"`, 'Content-Length': fs.statSync(f).size }); fs.createReadStream(f).pipe(res); return RAW;
  });
  r.delete('/api/admin/backups/:name', SUPER, ({ params }) => { if (!/^wasteless-[\d-]+\.db$/.test(params.name)) throw bad('Bad name'); fs.rmSync(path.join(backupDir(), params.name), { force: true }); return { ok: true }; });

  // ---------------- monitoring
  r.get('/api/admin/monitoring', requireAdmin('settings'), ({ query }) => snapshot(Math.min(24, Math.max(1, +query.hours || 6))));

  // ---------------- view as user (super admin, read-only, audited)
  r.post('/api/admin/view-as/:id', SUPER, ({ user, params, req, res, ip }) => {
    if (user.viewed_by) throw bad('Leave the current view first');
    const t = q.get('SELECT id, name, role FROM users WHERE id = ?', params.id); if (!t) throw notFound('User not found');
    if (t.role === 'admin') throw forbidden('You cannot view as another admin');
    const raw = crypto.randomBytes(32).toString('base64url'), csrf = crypto.randomBytes(24).toString('base64url');
    q.run("INSERT INTO sessions (id, user_id, csrf, ip, user_agent, expires_at, impersonator_id) VALUES (?,?,?,?,?, datetime('now','+1 hour'), ?)", sha(raw), t.id, csrf, clientIp(req), 'view-as', user.id);
    // v1.18: the view opens in the partner app (/app); the admin's own session (wl_asid) is not touched
    setCookie(res, COOKIE, raw, 3600);
    audit(user.id, 'view_as_start', 'user', t.id, { name: t.name }, ip);
    return { ok: true, name: t.name };
  });
  r.post('/api/auth/view-as/stop', requireRole(), ({ user, req, res, session }) => {
    if (!session?.impersonator_id) throw bad('You are not viewing as another user');
    q.run('DELETE FROM sessions WHERE id = ?', session.id);
    setCookie(res, COOKIE, '', 0);
    audit(session.impersonator_id, 'view_as_stop', 'user', user.id, null, clientIp(req));
    return { ok: true, relogin: false };
  });

  // ---------------- personal data (DPDP Act / GDPR): export and delete
  r.get('/api/me/export', requireRole(), ({ user, res }) => {
    const pick = (sql, ...p) => q.all(sql, ...p);
    const data = {
      exported_at: new Date().toISOString(), account: q.get('SELECT id, name, email, role, org_role, admin_role, lang, theme, phone, text_size, created_at, last_login_at FROM users WHERE id = ?', user.id),
      organisation: user.org_id ? q.get('SELECT * FROM organizations WHERE id = ?', user.org_id) : null,
      notifications: pick('SELECT kind, message, created_at FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 1000', user.id),
      chat: pick('SELECT role, content, created_at FROM chat_messages WHERE user_id = ? ORDER BY id', user.id),
      studio_files: pick('SELECT kind, title, path, created_at FROM studio_assets WHERE user_id = ?', user.id),
      activity: pick('SELECT action, entity, entity_id, created_at FROM audit_logs WHERE user_id = ? ORDER BY id DESC LIMIT 2000', user.id),
      sessions: pick('SELECT ip, user_agent, created_at, last_seen FROM sessions WHERE user_id = ?', user.id),
      ...(user.org_id && user.org_role === 'manager' ? {
        menu_items: pick('SELECT * FROM food_items WHERE org_id = ?', user.org_id), daily_logs: pick('SELECT * FROM daily_logs WHERE org_id = ?', user.org_id),
        listings: pick('SELECT * FROM surplus_listings WHERE org_id = ?', user.org_id), pickups: pick('SELECT * FROM pickup_requests WHERE partner_org_id = ?', user.org_id),
      } : {}),
    };
    audit(user.id, 'data_export', 'user', user.id, null);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="wasteless-my-data-${today()}.json"` });
    res.end(JSON.stringify(data, null, 2)); return RAW;
  });
  r.post('/api/me/delete', requireRole(), ({ user, body, req, res, ip }) => {
    if (user.viewed_by) throw forbidden('Not possible while viewing as a user');
    const u = q.get('SELECT password_hash FROM users WHERE id = ?', user.id);
    if (!verifyPassword(String(body.password || ''), u.password_hash)) throw bad('Password is incorrect', { password: 'incorrect' });
    if (user.role === 'admin' && q.get("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND status = 'active' AND (admin_role = 'super' OR admin_role IS NULL)").n <= 1 && (user.admin_role || 'super') === 'super') throw bad('You are the last super admin — add another one first');
    if (user.org_role === 'manager' && user.org_id && q.get("SELECT COUNT(*) AS n FROM users WHERE org_id = ? AND org_role = 'manager' AND status = 'active'", user.org_id).n <= 1 && q.get('SELECT COUNT(*) AS n FROM users WHERE org_id = ?', user.org_id).n > 1)
      throw bad('Make another staff member a manager first, so your organisation keeps working');
    // personal data is removed; records needed for food-safety traceability stay but no longer point to a person
    const anon = `deleted-${user.id}-${crypto.randomBytes(4).toString('hex')}@deleted.invalid`;
    q.run("UPDATE users SET name = 'Deleted user', email = ?, password_hash = '!', status = 'suspended', phone = NULL, totp_secret = NULL, totp_enabled = 0, recovery_codes = NULL, notif_prefs = NULL WHERE id = ?", anon, user.id);
    q.run('DELETE FROM sessions WHERE user_id = ?', user.id);
    q.run('DELETE FROM push_subscriptions WHERE user_id = ?', user.id);
    q.run('DELETE FROM chat_messages WHERE user_id = ?', user.id);
    q.run('DELETE FROM notifications WHERE user_id = ?', user.id);
    q.run('UPDATE volunteers SET user_id = NULL WHERE user_id = ?', user.id);
    audit(null, 'account_deleted', 'user', user.id, null, ip);
    setCookie(res, cookieFor(realmOf(req)), '', 0);
    return { ok: true };
  });

  // ---------------- help center (articles managed in CMS key "help")
  r.get('/api/help', ({ user, lang, query }) => {
    const raw = (q.get('SELECT value FROM site_content WHERE key = ?', `help:${lang}`) || q.get("SELECT value FROM site_content WHERE key = 'help'"))?.value;
    let list = []; try { list = (raw ? JSON.parse(raw) : []).map((a, i) => ({ id: a.id || String(i), title: a.q, body: a.a, roles: a.roles || [], tags: a.tags || '' })); } catch { list = []; }
    const role = user ? (user.org_role === 'volunteer' ? 'volunteer' : user.role) : 'all';
    list = list.filter((a) => !a.roles.length || a.roles.includes('all') || a.roles.includes(role));
    if (query.q) { const t = String(query.q).toLowerCase(); list = list.filter((a) => (a.title + ' ' + a.body + ' ' + a.tags).toLowerCase().includes(t)); }
    return { articles: list, roles: HELP_ROLES };
  });

  // ---------------- advanced ML for kitchens
  const PROV = requireRole('provider');
  r.get('/api/provider/insights', PROV, ({ user }) => ({ anomalies: anomalies(user.org_id), root_causes: rootCauses(user.org_id), menu: menuSuggestions(user.org_id), briefing: morningBriefing(user.org_id) }));
  r.get('/api/provider/briefing', PROV, ({ user }) => morningBriefing(user.org_id));
  r.get('/api/provider/why/:itemId', PROV, ({ user, params, query }) => {
    if (!q.get('SELECT id FROM food_items WHERE id = ? AND org_id = ?', params.itemId, user.org_id)) throw notFound('Item not found');
    const out = explainForecast(+params.itemId, query.date || addDays(today(), 1)); if (!out) throw bad('No trained model or not enough history for this item yet');
    return out;
  });
  r.get('/api/provider/what-if/:itemId', PROV, ({ user, params, query }) => {
    const it = q.get('SELECT id, name FROM food_items WHERE id = ? AND org_id = ?', params.itemId, user.org_id); if (!it) throw notFound('Item not found');
    const date = query.date || addDays(today(), 1);
    const f = q.get('SELECT predicted_demand AS mean, recommended_prep FROM forecasts WHERE item_id = ? AND target_date = ?', it.id, date), m = activeModel();
    if (!f || !m) throw bad('No forecast for this item yet — train the model and refresh forecasts first');
    const sd = Math.max(1, f.mean * m.sigma);
    const points = []; const lo = Math.max(0, Math.floor(f.mean - 3 * sd)), hi = Math.ceil(f.mean + 3 * sd), step = Math.max(1, Math.round((hi - lo) / 24));
    for (let p = lo; p <= hi; p += step) points.push(whatIf(f.mean, sd, p));
    const planned = query.planned !== undefined ? Number(query.planned) : f.recommended_prep;
    return { item: it.name, date, mean: +f.mean.toFixed(1), sd: +sd.toFixed(1), recommended: +f.recommended_prep.toFixed(0), at: whatIf(f.mean, sd, planned), curve: points, pricing: priceSuggestion(whatIf(f.mean, sd, planned).expected_waste, planned) };
  });
  r.post('/api/provider/freshness', PROV, ({ body }) => {
    const d = v(body, { food_type: ['string', { optional: true, oneOf: ['cooked_veg', 'cooked_nonveg', 'rice', 'dairy', 'bakery', 'raw_veg', 'fruit', 'packaged', 'dry'], default: 'cooked_veg' }], cooked_at: ['string', { optional: true, datetime: true }], temp_c: ['number', { optional: true, min: -30, max: 120 }], storage: ['string', { optional: true, oneOf: ['room', 'fridge', 'hot'], default: 'room' }] });
    return freshness(d);
  });

  // ---------------- research (admins with research permission)
  const RES = requireAdmin('research');
  // v1.03: training runs on the event loop, so the default comparison is cached for 10 minutes
  // (one admin opening Research must not stall everyone else's requests).
  let researchCache = null;
  r.get('/api/ml/research', RES, ({ query }) => {
    const rounds = Math.min(60, +query.rounds || 0) || undefined;
    if (!rounds && researchCache && Date.now() - researchCache.at < 10 * 60e3) return researchCache.out;
    const out = researchComparison({ rounds });
    if (!out) throw bad('Not enough kitchen data yet — at least two kitchens with a few weeks of logs are needed');
    if (!rounds) researchCache = { at: Date.now(), out };
    return out;
  });
  r.get('/api/ml/privacy', RES, ({ query }) => {
    const rounds = Math.min(200, Math.max(1, +query.rounds || getSetting('ml').rounds)), delta = Number(query.delta) || 1e-5;
    return { rounds, delta, curve: [0.1, 0.2, 0.3, 0.5, 0.75, 1, 1.5, 2, 3, 5].map((z) => ({ noise: z, ...privacyBudget(z, rounds, delta) })) };
  });
  r.get('/api/ml/research/dataset.csv', RES, ({ user, res, ip }) => {
    if (!flagsFor(user).research) throw forbidden('Research export is turned off');
    const csv = researchDatasetCsv(); audit(user.id, 'research_export', 'daily_log', null, { bytes: csv.length }, ip);
    res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="wasteless-research-${today()}.csv"` }); res.end(csv); return RAW;
  });
}
