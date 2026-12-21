// WAI v1.22: notification engine (per-person read / important / hidden, categories, priorities, sidebar counts,
// preferences), admin sign-in options (Google only when set up), Account Security Center and My Profile.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { q, tx, audit, notify } from '../db.js';
import { requireRole, requireAdmin, verifyPassword, createSession, signToken, verifyToken, parseCookies, setCookie, adminCan } from '../lib/auth.js';
import { newRecoveryCodes, hashRecovery } from '../lib/auth.js';
import { v } from '../lib/validate.js';
import { bad, notFound, forbidden, rateLimit, HttpError } from '../lib/http.js';
import { config } from '../config.js';
import { cfg } from '../config-store.js';
import { channelStatus, sendEmail, sendSms } from '../services/channels.js';
import { CATEGORIES, CATEGORY_LABEL, sectionOf, categoryOf, priorityOf, titleOf } from '../lib/notify-meta.js';
import { saveUpload } from './cms.js';
import { RAW } from './admin.js';
import { loginEvent } from './auth.js';
import { withPlace } from '../lib/geoip.js';

const ANY = requireRole();
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

/* ============================== notifications ============================== */
// the notifications a person can see: their own, and their organisation's, minus the ones they removed
const VIS = `FROM notifications n LEFT JOIN notification_state s ON s.notification_id = n.id AND s.user_id = ?
  WHERE (n.user_id = ? OR (n.org_id IS NOT NULL AND n.org_id = ?)) AND COALESCE(s.hidden, 0) = 0`;
const visArgs = (u) => [u.id, u.id, u.org_id ?? -1];
const READ = 'COALESCE(s.is_read, n.is_read)';
const shape = (u) => (n) => ({ id: n.id, kind: n.kind, title: n.title || titleOf(n.kind), message: n.message, category: n.category || categoryOf(n.kind), priority: n.priority || priorityOf(n.kind),
  is_read: n.eff_read ? 1 : 0, is_important: n.is_important ? 1 : 0, read_at: n.read_at || null, created_at: n.created_at,
  section: sectionOf(n.kind, u.role), target_url: n.target_url || null, resource_type: n.resource_type || null, resource_id: n.resource_id ?? null });
function ownNotification(u, id) {
  const n = q.get(`SELECT n.* ${VIS} AND n.id = ?`, ...visArgs(u), id);
  if (!n) throw notFound('Notification not found');
  return n;
}
function setState(u, id, patch) {
  const cur = q.get('SELECT * FROM notification_state WHERE user_id = ? AND notification_id = ?', u.id, id);
  const base = cur || { is_read: q.get('SELECT is_read FROM notifications WHERE id = ?', id)?.is_read ? 1 : 0, is_important: 0, hidden: 0, read_at: null };
  const next = { ...base, ...patch };
  if (patch.is_read === 1 && !base.is_read) next.read_at = new Date().toISOString().slice(0, 19).replace('T', ' ');
  if (patch.is_read === 0) next.read_at = null;
  q.run(`INSERT INTO notification_state (user_id, notification_id, is_read, is_important, hidden, read_at) VALUES (?,?,?,?,?,?)
    ON CONFLICT(user_id, notification_id) DO UPDATE SET is_read = excluded.is_read, is_important = excluded.is_important, hidden = excluded.hidden, read_at = excluded.read_at`,
  u.id, id, next.is_read ? 1 : 0, next.is_important ? 1 : 0, next.hidden ? 1 : 0, next.read_at);
}
function counts(u) {
  const c = q.get(`SELECT COUNT(*) AS total, SUM(${READ} = 0) AS unread, SUM(COALESCE(s.is_important,0) = 1) AS important,
    SUM(${READ} = 0 AND n.priority = 'critical') AS critical ${VIS}`, ...visArgs(u));
  const cats = Object.fromEntries(CATEGORIES.map((k) => [k, 0]));
  for (const r of q.all(`SELECT COALESCE(n.category,'system') AS c, COUNT(*) AS n ${VIS} GROUP BY c`, ...visArgs(u))) cats[CATEGORIES.includes(r.c) ? r.c : 'system'] += r.n;
  return { all: c.total || 0, unread: c.unread || 0, read: (c.total || 0) - (c.unread || 0), important: c.important || 0, critical: c.critical || 0, categories: cats };
}
const NP_DEF = { in_app: 1, sound: 1, sound_critical: 1, desktop: 0, categories: '[]' };
const prefsRow = (uid) => q.get('SELECT * FROM notification_preferences WHERE user_id = ?', uid) || NP_DEF;

export default function (r) {
  r.get('/api/notifications', ANY, ({ user, query }) => {
    const per = Math.min(100, Math.max(5, +query.per || 20)), page = Math.max(1, +query.page || 1);
    const where = [], args = [];
    if (query.filter === 'unread') where.push(`${READ} = 0`);
    if (query.filter === 'read') where.push(`${READ} = 1`);
    if (query.filter === 'important') where.push('COALESCE(s.is_important,0) = 1');
    if (CATEGORIES.includes(query.category)) { where.push("COALESCE(n.category,'system') = ?"); args.push(query.category); }
    if (/^\d{4}-\d{2}-\d{2}$/.test(query.from || '')) { where.push('n.created_at >= ?'); args.push(query.from); }
    if (/^\d{4}-\d{2}-\d{2}$/.test(query.to || '')) { where.push("n.created_at < date(?, '+1 day')"); args.push(query.to); }
    if (query.q) { where.push('(n.message LIKE ? OR n.title LIKE ?)'); args.push(`%${String(query.q).slice(0, 80)}%`, `%${String(query.q).slice(0, 80)}%`); }
    const extra = where.length ? ' AND ' + where.join(' AND ') : '';
    const total = q.get(`SELECT COUNT(*) AS n ${VIS}${extra}`, ...visArgs(user), ...args).n;
    const rows = q.all(`SELECT n.*, ${READ} AS eff_read, s.is_important, s.read_at ${VIS}${extra} ORDER BY n.id DESC LIMIT ? OFFSET ?`, ...visArgs(user), ...args, per, (page - 1) * per);
    const items = rows.map(shape(user));
    return { items, notifications: items, total, page, per, pages: Math.max(1, Math.ceil(total / per)), counts: counts(user), category_labels: CATEGORY_LABEL };
  });
  r.get('/api/notifications/unread-count', ANY, ({ user }) => { const c = counts(user); return { unread: c.unread, critical: c.critical }; });
  r.get('/api/notifications/sidebar-counts', ANY, ({ user }) => {
    const sections = {};
    for (const n of q.all(`SELECT n.kind ${VIS} AND ${READ} = 0 ORDER BY n.id DESC LIMIT 1000`, ...visArgs(user))) { const k = sectionOf(n.kind, user.role); sections[k] = (sections[k] || 0) + 1; }
    return { sections, total: Object.values(sections).reduce((a, b) => a + b, 0) };
  });
  r.get('/api/notifications/preferences', ANY, ({ user }) => {
    const np = prefsRow(user.id);
    const ch = user.notif_prefs ? JSON.parse(user.notif_prefs) : {};
    return { in_app: !!np.in_app, sound: !!np.sound, sound_critical: !!np.sound_critical, desktop: !!np.desktop, muted: JSON.parse(np.categories || '[]'),
      email: !!ch.email, sms: !!ch.sms, push: ch.push !== false, whatsapp: !!ch.whatsapp, channels_ready: channelStatus(), categories: CATEGORIES, labels: CATEGORY_LABEL };
  });
  r.patch('/api/notifications/preferences', ANY, ({ user, body, ip }) => {
    const cur = prefsRow(user.id);
    const b = (k) => (k in body ? (body[k] ? 1 : 0) : cur[k]);
    const muted = Array.isArray(body.muted) ? body.muted.filter((c) => CATEGORIES.includes(c) && c !== 'safety') : JSON.parse(cur.categories || '[]'); // food-safety alerts cannot be muted
    q.run(`INSERT INTO notification_preferences (user_id, in_app, sound, sound_critical, desktop, categories, updated_at) VALUES (?,?,?,?,?,?, datetime('now'))
      ON CONFLICT(user_id) DO UPDATE SET in_app = excluded.in_app, sound = excluded.sound, sound_critical = excluded.sound_critical, desktop = excluded.desktop, categories = excluded.categories, updated_at = excluded.updated_at`,
    user.id, b('in_app'), b('sound'), b('sound_critical'), b('desktop'), JSON.stringify(muted));
    const chans = {};
    for (const k of ['email', 'sms', 'push', 'whatsapp']) if (k in body) chans[k] = !!body[k];
    if (Object.keys(chans).length) {
      const p = { ...(user.notif_prefs ? JSON.parse(user.notif_prefs) : {}), ...chans };
      q.run('UPDATE users SET notif_prefs = ? WHERE id = ?', JSON.stringify(p), user.id);
    }
    audit(user.id, 'notification_prefs', 'user', user.id, { muted, ...chans }, ip);
    return { ok: true };
  });

  r.get('/api/notifications/:id', ANY, ({ user, params }) => {
    const n = q.get(`SELECT n.*, ${READ} AS eff_read, s.is_important, s.read_at ${VIS} AND n.id = ?`, ...visArgs(user), params.id);
    if (!n) throw notFound('Notification not found');
    return { notification: shape(user)(n), deliveries: q.all('SELECT channel, delivery_status, created_at FROM notification_delivery_logs WHERE notification_id = ? AND user_id = ? ORDER BY id', n.id, user.id) };
  });
  r.patch('/api/notifications/read-all', ANY, ({ user }) => {
    const ids = q.all(`SELECT n.id ${VIS} AND ${READ} = 0`, ...visArgs(user)).map((x) => x.id);
    tx(() => { for (const id of ids) setState(user, id, { is_read: 1 }); });
    return { updated: ids.length };
  });
  // opening a page reads the notifications that belong to it (so its sidebar badge goes down, others stay)
  r.patch('/api/notifications/read-section', ANY, ({ user, body }) => {
    const sec = String(body.section || '').slice(0, 40);
    const ids = q.all(`SELECT n.id, n.kind ${VIS} AND ${READ} = 0`, ...visArgs(user)).filter((n) => sectionOf(n.kind, user.role) === sec).map((n) => n.id);
    tx(() => { for (const id of ids) setState(user, id, { is_read: 1 }); });
    return { updated: ids.length };
  });
  r.post('/api/notifications/read', ANY, ({ user }) => { // older clients: mark everything read
    const ids = q.all(`SELECT n.id ${VIS} AND ${READ} = 0`, ...visArgs(user)).map((x) => x.id);
    tx(() => { for (const id of ids) setState(user, id, { is_read: 1 }); });
    return { ok: true };
  });
  for (const [verb, pathx] of [['patch', '/api/notifications/:id/read'], ['post', '/api/notifications/:id/read']]) {
    r[verb](pathx, ANY, ({ user, params }) => { ownNotification(user, params.id); setState(user, +params.id, { is_read: 1 }); return { ok: true }; });
  }
  r.patch('/api/notifications/:id/unread', ANY, ({ user, params }) => { ownNotification(user, params.id); setState(user, +params.id, { is_read: 0 }); return { ok: true }; });
  r.patch('/api/notifications/:id/important', ANY, ({ user, params, body }) => { ownNotification(user, params.id); setState(user, +params.id, { is_important: body.important === false ? 0 : 1 }); return { ok: true }; });
  r.delete('/api/notifications/clear-all', ANY, ({ user, body, ip }) => {
    if (body?.confirm !== 'CLEAR') throw bad('Please confirm to clear all notifications');
    const ids = q.all(`SELECT n.id ${VIS}`, ...visArgs(user)).map((x) => x.id);
    tx(() => { for (const id of ids) setState(user, id, { hidden: 1, is_read: 1 }); });
    audit(user.id, 'notifications_cleared', 'notification', null, { n: ids.length }, ip);
    return { removed: ids.length };
  });
  r.delete('/api/notifications/:id', ANY, ({ user, params }) => { ownNotification(user, params.id); setState(user, +params.id, { hidden: 1, is_read: 1 }); return { ok: true }; });
  r.post('/api/notifications/bulk', ANY, ({ user, body }) => {
    const ids = (Array.isArray(body.ids) ? body.ids : []).map(Number).filter(Number.isInteger).slice(0, 500);
    const act = { read: { is_read: 1 }, unread: { is_read: 0 }, delete: { hidden: 1, is_read: 1 }, important: { is_important: 1 }, unimportant: { is_important: 0 } }[body.action];
    if (!act) throw bad('Unknown action');
    let n = 0;
    tx(() => { for (const id of ids) { if (q.get(`SELECT 1 ${VIS} AND n.id = ?`, ...visArgs(user), id)) { setState(user, id, act); n++; } } });
    return { updated: n };
  });
  /* ============================== admin sign-in options ============================== */
  const google = () => { const g = cfg('oauth_google'); return g.client_id && g.client_secret && config.publicUrl ? g : null; };
  r.get('/api/auth/login-options', () => {
    const c = channelStatus();
    return { google: !!google(), email_codes: !!c.email, sms_codes: !!c.sms, lock_after: 5, lock_minutes: 15 };
  });
  r.get('/api/auth/google/start', ({ query, res }) => {
    const g = google(); if (!g) throw notFound('Google sign-in is not set up');
    const portal = query.portal === 'admin' ? 'admin' : 'public';
    const nonce = crypto.randomBytes(16).toString('hex');
    setCookie(res, 'wl_gnonce', nonce, 600);
    const state = signToken({ purpose: 'google', portal, n: sha(nonce), remember: query.remember === '1' }, 600);
    const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    Object.entries({ client_id: g.client_id, redirect_uri: `${config.publicUrl}/api/auth/google/callback`, response_type: 'code', scope: 'openid email profile', state, prompt: 'select_account' }).forEach(([k, val]) => u.searchParams.set(k, val));
    res.writeHead(302, { Location: u.toString(), 'Cache-Control': 'no-store' }); res.end();
    return RAW;
  });
  r.get('/api/auth/google/callback', async (ctx) => {
    const { query, res, req } = ctx;
    const back = (p, msg) => { res.writeHead(302, { Location: `${p}${msg ? (p.includes('?') ? '&' : '?') + 'error=' + encodeURIComponent(msg) : ''}`, 'Cache-Control': 'no-store' }); res.end(); return RAW; };
    const g = google(); if (!g) return back('/admin', 'google_not_set_up');
    const st = verifyToken(String(query.state || ''));
    const nonce = parseCookies(req).wl_gnonce;
    setCookie(res, 'wl_gnonce', '', 0);
    const home = st?.portal === 'admin' ? '/admin' : '/?login=1';
    if (!st || st.purpose !== 'google' || !nonce || sha(nonce) !== st.n || !query.code) return back(home, 'google_failed');
    try {
      const tok = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ code: String(query.code), client_id: g.client_id, client_secret: g.client_secret, redirect_uri: `${config.publicUrl}/api/auth/google/callback`, grant_type: 'authorization_code' }) }).then((x) => x.json());
      if (!tok.id_token) return back(home, 'google_failed');
      const info = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(tok.id_token)).then((x) => x.json());
      if (info.aud !== g.client_id || String(info.email_verified) !== 'true' || !info.email) return back(home, 'google_failed');
      const u = q.get('SELECT * FROM users WHERE email = ?', String(info.email).toLowerCase());
      const isAdmin = u?.role === 'admin';
      if (!u || u.status !== 'active' || (st.portal === 'admin') !== isAdmin) { loginEvent(ctx, { userId: u?.id ?? null, email: info.email, success: false, reason: 'google_no_account', method: 'google' }); return back(home, 'google_no_account'); }
      if (u.totp_enabled) return back(`/admin?challenge=${encodeURIComponent(signToken({ sub: u.id, purpose: '2fa', remember: !!st.remember }, 300))}`);
      q.run("UPDATE users SET last_login_at = datetime('now'), failed_logins = 0, locked_until = NULL WHERE id = ?", u.id);
      createSession(res, u.id, req, { remember: !!st.remember });
      audit(u.id, 'login', 'user', u.id, { method: 'google' }, ctx.ip);
      loginEvent(ctx, { userId: u.id, email: u.email, success: true, method: 'google' });
      return back(isAdmin ? '/console' : '/app');
    } catch { return back(home, 'google_failed'); }
  });

  /* ============================== Account Security Center ============================== */
  r.get('/api/account/security', ANY, ({ user, session }) => {
    const u = q.get('SELECT totp_enabled, recovery_codes, recovery_email, email_verified_at, phone, phone_verified_at, pw_changed_at, created_at, security_alerts, session_timeout_min, last_login_at FROM users WHERE id = ?', user.id);
    const sessions = q.all("SELECT id, ip, user_agent, created_at, last_seen FROM sessions WHERE user_id = ? AND expires_at > datetime('now') ORDER BY last_seen DESC", user.id);
    const lastOk = withPlace(q.get('SELECT ip, user_agent, location, created_at FROM login_events WHERE user_id = ? AND success = 1 ORDER BY id DESC LIMIT 1', user.id));
    const fails7 = q.get("SELECT COUNT(*) AS n FROM login_events WHERE user_id = ? AND success = 0 AND created_at >= datetime('now','-7 day')", user.id).n;
    const questions = !!q.get('SELECT 1 FROM security_answers WHERE user_id = ?', user.id);
    const codesLeft = u.recovery_codes ? JSON.parse(u.recovery_codes).length : 0;
    // a simple, explainable score: each protection the person has turned on
    const checks = [['2fa', !!u.totp_enabled], ['backup_codes', codesLeft > 0], ['recovery', !!(u.recovery_email || questions || u.phone_verified_at)], ['email_verified', !!u.email_verified_at], ['no_recent_failures', fails7 === 0]];
    const score = checks.filter((c) => c[1]).length;
    return {
      level: score >= 5 ? 'strong' : score >= 3 ? 'good' : 'weak', score, max: checks.length, checks: Object.fromEntries(checks),
      two_factor: !!u.totp_enabled, backup_codes_left: codesLeft, sessions: sessions.length, other_sessions: sessions.filter((s) => s.id !== session?.id).length,
      last_login: lastOk || (u.last_login_at ? { created_at: u.last_login_at } : null), failed_7d: fails7,
      password_changed_at: u.pw_changed_at ? new Date(u.pw_changed_at).toISOString() : null,
      recovery: { email: u.recovery_email, email_verified: !!u.email_verified_at, phone: u.phone ? u.phone.replace(/.(?=.{4})/g, '•') : null, phone_verified: !!u.phone_verified_at, questions },
      prefs: { security_alerts: !!u.security_alerts, session_timeout_min: u.session_timeout_min || 0 },
    };
  });
  r.get('/api/account/login-activity', ANY, ({ user, query }) => {
    const per = Math.min(50, Math.max(5, +query.per || 10)), page = Math.max(1, +query.page || 1);
    const w = ['user_id = ?'], a = [user.id];
    if (query.status === 'success') w.push('success = 1'); if (query.status === 'failed') w.push('success = 0');
    if (query.q) { w.push('(ip LIKE ? OR user_agent LIKE ? OR location LIKE ?)'); a.push(...Array(3).fill(`%${String(query.q).slice(0, 60)}%`)); }
    const total = q.get(`SELECT COUNT(*) AS n FROM login_events WHERE ${w.join(' AND ')}`, ...a).n;
    const rows = q.all(`SELECT id, success, reason, method, ip, user_agent, location, created_at FROM login_events WHERE ${w.join(' AND ')} ORDER BY id DESC LIMIT ? OFFSET ?`, ...a, per, (page - 1) * per);
    // "suspicious": a failed attempt from an address that never signed in successfully
    const goodIps = new Set(q.all('SELECT DISTINCT ip FROM login_events WHERE user_id = ? AND success = 1', user.id).map((x) => x.ip));
    return { items: rows.map((x) => ({ ...withPlace(x), suspicious: !x.success && !goodIps.has(x.ip) })), total, page, pages: Math.max(1, Math.ceil(total / per)) };
  });
  r.delete('/api/auth/sessions/:id', ANY, ({ user, params, session, ip }) => {
    const id = String(params.id || '');
    if (!/^[a-f0-9]{12}$/.test(id)) throw bad('Unknown device');
    const s = q.get('SELECT id FROM sessions WHERE user_id = ? AND substr(id, 1, 12) = ?', user.id, id);
    if (!s) throw notFound('This device is already signed out');
    if (s.id === session?.id) throw bad('Use Log out to sign out of this device');
    q.run('DELETE FROM sessions WHERE id = ?', s.id);
    audit(user.id, 'session_revoked', 'user', user.id, null, ip);
    return { ok: true };
  });
  r.post('/api/auth/sessions/revoke-all', ANY, ({ user, body, ip, req, res }) => {
    const u = q.get('SELECT password_hash FROM users WHERE id = ?', user.id);
    if (!verifyPassword(String(body.password || ''), u.password_hash)) throw bad('Current password is incorrect', { password: 'incorrect' });
    const { changes } = q.run('DELETE FROM sessions WHERE user_id = ?', user.id);
    audit(user.id, 'sessions_revoked_all', 'user', user.id, { count: changes }, ip);
    void req; void res;
    return { revoked: changes, signed_out: true };
  });
  r.post('/api/auth/2fa/recovery-codes', ANY, ({ user, body, ip }) => {
    rateLimit('rc:' + user.id, 5, 3600e3);
    const u = q.get('SELECT password_hash, totp_enabled FROM users WHERE id = ?', user.id);
    if (!u.totp_enabled) throw bad('Turn on two-step verification first');
    if (!verifyPassword(String(body.password || ''), u.password_hash)) throw bad('Current password is incorrect', { password: 'incorrect' });
    const codes = newRecoveryCodes();
    q.run('UPDATE users SET recovery_codes = ? WHERE id = ?', JSON.stringify(codes.map(hashRecovery)), user.id);
    audit(user.id, 'recovery_codes_regenerated', 'user', user.id, null, ip); // the codes themselves are never logged
    return { recovery_codes: codes };
  });
  r.patch('/api/account/security-prefs', ANY, ({ user, body, ip }) => {
    const d = v(body, { security_alerts: ['bool', { optional: true }], session_timeout_min: ['number', { optional: true, int: true, min: 0, max: 1440 }], recovery_email: ['string', { optional: true, max: 120 }] });
    if (d.recovery_email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.recovery_email)) throw bad('Enter a valid email address', { recovery_email: 'invalid' });
    if (d.recovery_email && d.recovery_email.toLowerCase() === user.email) throw bad('Use a different address from your sign-in email', { recovery_email: 'same' });
    if (d.security_alerts !== undefined) q.run('UPDATE users SET security_alerts = ? WHERE id = ?', d.security_alerts ? 1 : 0, user.id);
    if (d.session_timeout_min !== undefined) { if (d.session_timeout_min && d.session_timeout_min < 5) throw bad('Choose at least 5 minutes'); q.run('UPDATE users SET session_timeout_min = ? WHERE id = ?', d.session_timeout_min || null, user.id); }
    if ('recovery_email' in body) q.run('UPDATE users SET recovery_email = ? WHERE id = ?', d.recovery_email ? d.recovery_email.toLowerCase() : null, user.id);
    audit(user.id, 'security_prefs', 'user', user.id, { session_timeout_min: d.session_timeout_min ?? null, security_alerts: d.security_alerts ?? null, recovery_email: 'recovery_email' in body }, ip);
    return { ok: true };
  });

  /* ============================== My Profile ============================== */
  const ROLE_FIELDS = {
    provider: ['name', 'org_type', 'legal_name', 'address', 'city', 'phone', 'fssai_no', 'gstin', 'website', 'description', 'verified'],
    ngo: ['name', 'org_type', 'legal_name', 'reg_80g', 'address', 'city', 'phone', 'service_radius_km', 'capacity_meals', 'website', 'description', 'verified'],
  };
  const accountId = (u) => `${u.role === 'admin' ? 'ADM' : u.role === 'ngo' ? 'NGO' : 'PRV'}-${String(u.id).padStart(6, '0')}`;
  r.get('/api/profile/me', ANY, ({ user }) => {
    const u = q.get('SELECT id, name, email, phone, role, status, org_role, admin_role, lang, theme, text_size, timezone, address, city, state, country, date_of_birth, avatar_media_id, email_verified_at, phone_verified_at, created_at, last_login_at, profile_updated_at, totp_enabled FROM users WHERE id = ?', user.id);
    let org = null;
    if (user.org_id) {
      const o = q.get('SELECT * FROM organizations WHERE id = ?', user.org_id);
      const keep = ROLE_FIELDS[user.role] || [];
      org = Object.fromEntries(keep.filter((k) => k in o).map((k) => [k, o[k]]));
      org.id = o.id; org.kind = o.kind;
      if (o.city_id) { const c = q.get('SELECT ci.name AS city, ci.state, co.name AS country FROM cities ci LEFT JOIN countries co ON co.id = ci.country_id WHERE ci.id = ?', o.city_id); if (c) Object.assign(org, { city: c.city || org.city, state: c.state || null, country: c.country || null }); }
      org.documents = q.all('SELECT doc_type, status, expires_on, created_at FROM org_documents WHERE org_id = ? ORDER BY id DESC LIMIT 10', o.id);
      org.can_edit = user.org_role !== 'staff' && user.org_role !== 'volunteer';
    }
    const perms = user.role === 'admin' ? (adminCan(user, '*') ? ['*'] : null) : null;
    return { user: { ...u, account_id: accountId(u), email_verified: !!u.email_verified_at, phone_verified: !!u.phone_verified_at, has_avatar: !!u.avatar_media_id }, org, permissions: perms,
      verification: { email_codes: !!channelStatus().email, sms_codes: !!channelStatus().sms } };
  });
  r.patch('/api/profile/me', ANY, ({ user, body, ip }) => {
    // role and status are never taken from this form
    const d = v(body, { name: ['string', { optional: true, min: 2, max: 80 }], phone: ['string', { optional: true, max: 20 }], address: ['string', { optional: true, max: 200 }], timezone: ['string', { optional: true, max: 60 }],
      city: ['string', { optional: true, max: 60 }], state: ['string', { optional: true, max: 60 }], country: ['string', { optional: true, max: 60 }], date_of_birth: ['string', { optional: true, max: 10 }] });
    const changed = [];
    // v1.23: city, state, country and (optional) date of birth
    for (const k of ['city', 'state', 'country']) if (k in body) { q.run(`UPDATE users SET ${k} = ? WHERE id = ?`, (d[k] || '').trim() || null, user.id); changed.push(k); }
    if ('date_of_birth' in body) {
      const dob = d.date_of_birth || '';
      if (dob && (!/^\d{4}-\d{2}-\d{2}$/.test(dob) || Date.parse(dob) > Date.now() || Date.parse(dob) < Date.parse('1900-01-01'))) throw bad('Enter a valid date of birth', { date_of_birth: 'invalid' });
      q.run('UPDATE users SET date_of_birth = ? WHERE id = ?', dob || null, user.id); changed.push('date_of_birth');
    }
    if (d.name !== undefined) { q.run('UPDATE users SET name = ? WHERE id = ?', d.name.trim(), user.id); changed.push('name'); }
    if ('phone' in body) {
      if (/[^\d+\s()-]/.test(String(body.phone || ''))) throw bad('Enter a valid phone number', { phone: 'invalid' });
      const ph = String(body.phone || '').replace(/[^\d+]/g, '');
      if (ph && !/^\+?\d{8,15}$/.test(ph)) throw bad('Enter a valid phone number', { phone: 'invalid' });
      const old = q.get('SELECT phone FROM users WHERE id = ?', user.id).phone;
      if ((old || '') !== ph) { q.run('UPDATE users SET phone = ?, phone_verified_at = NULL WHERE id = ?', ph || null, user.id); changed.push('phone'); }
    }
    if ('address' in body) { q.run('UPDATE users SET address = ? WHERE id = ?', d.address || null, user.id); changed.push('address'); }
    if ('timezone' in body) { if (d.timezone && !/^[A-Za-z_]+\/[A-Za-z_\-/]+$|^UTC$/.test(d.timezone)) throw bad('Unknown time zone'); q.run('UPDATE users SET timezone = ? WHERE id = ?', d.timezone || null, user.id); changed.push('timezone'); }
    if (changed.length) q.run("UPDATE users SET profile_updated_at = datetime('now') WHERE id = ?", user.id);
    audit(user.id, 'profile_update', 'user', user.id, { fields: changed }, ip);
    return { ok: true, changed };
  });
  r.post('/api/profile/avatar', ANY, ({ user, body, ip }) => {
    const m = saveUpload({ filename: body.filename, data: body.data, purpose: 'document', userId: user.id });
    if (!/^image\/(png|jpeg|webp)$/.test(m.mime)) throw bad('Use a PNG, JPG or WEBP photo');
    if (m.size > 2 * 1048576) throw bad('Photo must be 2 MB or smaller');
    q.run("UPDATE users SET avatar_media_id = ?, profile_updated_at = datetime('now') WHERE id = ?", m.id, user.id);
    audit(user.id, 'avatar_update', 'user', user.id, { size: m.size }, ip);
    return { id: m.id };
  });
  r.delete('/api/profile/avatar', ANY, ({ user, ip }) => { q.run("UPDATE users SET avatar_media_id = NULL, profile_updated_at = datetime('now') WHERE id = ?", user.id); audit(user.id, 'avatar_remove', 'user', user.id, null, ip); return { ok: true }; });
  // a person's photo: themselves, people in the same organisation, and administrators
  r.get('/api/profile/avatar/:uid', ANY, ({ user, params, res }) => {
    const t = q.get('SELECT id, org_id, avatar_media_id FROM users WHERE id = ?', params.uid);
    if (!t || !t.avatar_media_id) throw notFound('No photo');
    if (!(t.id === user.id || user.role === 'admin' || (user.org_id && t.org_id === user.org_id))) throw forbidden('Not allowed');
    const m = q.get('SELECT * FROM media WHERE id = ?', t.avatar_media_id); if (!m) throw notFound('No photo');
    const file = path.join(config.documentDir, path.basename(m.path));
    if (!fs.existsSync(file)) throw notFound('No photo');
    res.writeHead(200, { 'Content-Type': m.mime, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=600' });
    fs.createReadStream(file).pipe(res);
    return RAW;
  });
  // email / phone verification with a 6-digit code (email change too: the code goes to the new address)
  async function sendCode(user, channel, target, ip) {
    rateLimit(`vc:${user.id}:${channel}`, 3, 3600e3);
    const st = channelStatus();
    if (channel === 'email' && !st.email) throw bad('Email is not connected yet. The administrator can set it up in Integrations.');
    if (channel === 'phone' && !st.sms) throw bad('SMS is not connected yet. The administrator can set it up in Integrations.');
    const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
    q.run('UPDATE verify_codes SET used = 1 WHERE user_id = ? AND channel = ? AND used = 0', user.id, channel);
    q.run("INSERT INTO verify_codes (user_id, channel, target, code_hash, expires_at) VALUES (?,?,?,?, datetime('now','+10 minutes'))", user.id, channel, target, sha(`${user.id}:${channel}:${code}`));
    const text = `WasteLess AI: your verification code is ${code}. It is valid for 10 minutes. Do not share it with anyone.`;
    if (channel === 'email') await sendEmail(target, 'WasteLess AI: verification code', text, user.id, '[verification code — hidden from the log]');
    else await sendSms(target, text, user.id, '[verification code — hidden from the log]');
    audit(user.id, `verify_${channel}_sent`, 'user', user.id, null, ip);
  }
  function checkCode(user, channel, code) {
    rateLimit(`vcc:${user.id}`, 10, 3600e3);
    const rc = q.get("SELECT * FROM verify_codes WHERE user_id = ? AND channel = ? AND used = 0 AND expires_at > datetime('now') ORDER BY id DESC LIMIT 1", user.id, channel);
    if (!rc) throw bad('This code is wrong or has expired. Ask for a new one.');
    const ok = rc.code_hash === sha(`${user.id}:${channel}:${String(code || '').trim()}`);
    if (!ok) { q.run('UPDATE verify_codes SET attempts = attempts + 1, used = CASE WHEN attempts + 1 >= 5 THEN 1 ELSE 0 END WHERE id = ?', rc.id); throw bad('This code is wrong or has expired. Ask for a new one.'); }
    q.run('UPDATE verify_codes SET used = 1 WHERE id = ?', rc.id);
    return rc;
  }
  r.post('/api/profile/verify-email', ANY, async ({ user, body, ip }) => {
    if (body.step === 'confirm') {
      const rc = checkCode(user, 'email', body.code);
      if (rc.target !== user.email) {
        if (q.get('SELECT 1 FROM users WHERE email = ? AND id != ?', rc.target, user.id)) throw bad('This email is already used by another account');
        q.run('UPDATE users SET email = ? WHERE id = ?', rc.target, user.id);
        notify({ userId: user.id, kind: 'security', message: 'Your sign-in email was changed.' });
      }
      q.run("UPDATE users SET email_verified_at = datetime('now'), profile_updated_at = datetime('now') WHERE id = ?", user.id);
      audit(user.id, 'email_verified', 'user', user.id, { changed: rc.target !== user.email }, ip);
      return { ok: true, email: rc.target };
    }
    const target = body.new_email ? String(body.new_email).trim().toLowerCase() : user.email;
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(target) || target.length > 120) throw bad('Enter a valid email address', { new_email: 'invalid' });
    if (target !== user.email && q.get('SELECT 1 FROM users WHERE email = ?', target)) throw bad('This email is already used by another account');
    await sendCode(user, 'email', target, ip);
    return { sent: true };
  });
  r.post('/api/profile/verify-phone', ANY, async ({ user, body, ip }) => {
    const phone = q.get('SELECT phone FROM users WHERE id = ?', user.id).phone;
    if (!phone) throw bad('Add a phone number first');
    if (body.step === 'confirm') { checkCode(user, 'phone', body.code); q.run("UPDATE users SET phone_verified_at = datetime('now') WHERE id = ?", user.id); audit(user.id, 'phone_verified', 'user', user.id, null, ip); return { ok: true }; }
    await sendCode(user, 'phone', phone, ip);
    return { sent: true };
  });
  const ACT = { login: 'Signed in', logout: 'Signed out', password_change: 'Password changed', password_reset: 'Password reset', '2fa_enabled': 'Two-step verification turned on', '2fa_disabled': 'Two-step verification turned off',
    profile_update: 'Profile updated', avatar_update: 'Profile photo changed', avatar_remove: 'Profile photo removed', email_verified: 'Email verified', phone_verified: 'Phone verified', sessions_revoked: 'Other devices signed out',
    session_revoked: 'A device was signed out', sessions_revoked_all: 'All devices signed out', recovery_codes_regenerated: 'New backup codes made', security_prefs: 'Security settings changed', notification_prefs: 'Notification settings changed' };
  r.get('/api/profile/activity', ANY, ({ user, query }) => {
    const per = Math.min(50, Math.max(5, +query.per || 10));
    return { items: q.all(`SELECT action, ip, created_at FROM audit_logs WHERE user_id = ? AND action IN (${Object.keys(ACT).map(() => '?').join(',')}) ORDER BY id DESC LIMIT ?`, user.id, ...Object.keys(ACT), per)
      .map((x) => ({ ...withPlace(x), label: ACT[x.action] })) };
  });
  void HttpError; void requireAdmin;
}
