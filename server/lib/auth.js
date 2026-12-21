// Authentication & authorisation
//  - Browsers: random session id in an HttpOnly cookie (+ CSRF token for every change)
//  - API clients/tests: signed bearer token (JWT, HS256)
//  - Passwords: scrypt; lockout after repeated failures
//  - 2FA: TOTP (RFC 6238) with one-time recovery codes
import crypto from 'node:crypto';
import { config } from '../config.js';
import { q } from '../db.js';
import { HttpError } from './http.js';
import { locate, placeText } from './geoip.js';

/* ---------------- passwords ---------------- */
export function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}
export function verifyPassword(pw, stored) {
  const [, saltHex, hashHex] = String(stored).split('$');
  if (!saltHex || !hashHex) return false;
  const hash = crypto.scryptSync(pw, Buffer.from(saltHex, 'hex'), 64);
  const expected = Buffer.from(hashHex, 'hex');
  return expected.length === hash.length && crypto.timingSafeEqual(hash, expected);
}

const COMMON = new Set(['password', 'password1', 'password123', '12345678', '123456789', '1234567890', 'qwerty123', 'qwertyuiop', 'iloveyou1', 'admin123', 'admin@123',
  'welcome1', 'welcome123', 'abc12345', 'letmein1', 'india123', 'india@123', 'pass@123', 'password@123', 'test1234', 'changeme', 'sunshine1', '11111111', '00000000']);
// Returns an English message (translated later) or null when the password is acceptable
export function passwordProblem(pw, email = '') {
  if (pw.length < 8) return 'Password must be at least 8 characters';
  if (COMMON.has(pw.toLowerCase())) return 'This password is too common. Choose another one.';
  const local = String(email).split('@')[0].toLowerCase();
  if (local.length >= 4 && pw.toLowerCase().includes(local)) return 'Password must not contain your email name';
  if (!/[a-zA-Z]/.test(pw) || !/[0-9]/.test(pw)) return 'Use letters and numbers in your password';
  return null;
}

/* ---------------- bearer tokens (API clients) ---------------- */
const b64u = (b) => Buffer.from(b).toString('base64url');
export function signToken(payload, ttlSeconds = config.tokenTtlHours * 3600) {
  const header = b64u(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const body = b64u(JSON.stringify({ ...payload, iat: now, ims: Date.now(), exp: now + ttlSeconds }));
  const sig = crypto.createHmac('sha256', config.jwtSecret).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}
// v1.11: call after every password change; signs out cookie sessions and makes older API tokens invalid
export function passwordChanged(userId, keepSessionId = null) {
  q.run('UPDATE users SET pw_changed_at = ? WHERE id = ?', Date.now(), userId); // milliseconds
  if (keepSessionId) q.run('DELETE FROM sessions WHERE user_id = ? AND id != ?', userId, keepSessionId); else q.run('DELETE FROM sessions WHERE user_id = ?', userId);
}
export function verifyToken(token) {
  const [h, b, s] = String(token || '').split('.');
  if (!h || !b || !s) return null;
  const expected = crypto.createHmac('sha256', config.jwtSecret).update(`${h}.${b}`).digest('base64url');
  if (s.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(s), Buffer.from(expected))) return null;
  try { const p = JSON.parse(Buffer.from(b, 'base64url').toString()); return p.exp > Date.now() / 1000 ? p : null; } catch { return null; }
}

/* ---------------- cookie sessions ---------------- */
export const COOKIE = 'wl_sid';
// v1.18: admins have their own session cookie, so an admin tab and a partner tab in the same browser
// stay signed in as different people. The admin app lives at /console, partner panels at /app.
export const ADMIN_COOKIE = 'wl_asid';
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const REALMS = ['admin', 'panel', 'public'];
// Which session a request belongs to: the apps send X-WL-Realm; plain requests (images, WebSocket,
// links) are decided by ?realm=, by the page they came from (/console = admin) or by /api/admin paths.
export function realmOf(req) {
  const h = String(req.headers['x-wl-realm'] || '');
  if (REALMS.includes(h)) return h;
  const url = new URL(req.url, 'http://x');
  const qr = url.searchParams.get('realm');
  if (REALMS.includes(qr)) return qr;
  try {
    const ref = req.headers.referer ? new URL(req.headers.referer) : null;
    if (ref && ref.host === req.headers.host) {
      if (ref.pathname === '/console' || ref.pathname.startsWith('/console/')) return 'admin';
      if (ref.pathname === '/app' || ref.pathname.startsWith('/app/')) return 'panel';
    }
  } catch { /* bad referer */ }
  if (url.pathname.startsWith('/api/admin/')) return 'admin';
  return 'panel';
}
export const cookieFor = (realm) => (realm === 'admin' ? ADMIN_COOKIE : COOKIE);

export function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function createSession(res, userId, req, opts = {}) {
  const raw = crypto.randomBytes(32).toString('base64url');
  const csrf = crypto.randomBytes(24).toString('base64url');
  // v1.22: "Remember me" keeps the sign-in for 14 days; otherwise the cookie ends when the browser closes
  const hours = opts.remember ? Math.max(config.tokenTtlHours, 14 * 24) : config.tokenTtlHours;
  q.run(`INSERT INTO sessions (id, user_id, csrf, ip, user_agent, location, expires_at) VALUES (?,?,?,?,?,?, datetime('now', ?))`,
    sha(raw), userId, csrf, clientIp(req), String(req.headers['user-agent'] || '').slice(0, 200), placeText(locate(clientIp(req), req.headers)), `+${hours} hours`);
  const isAdmin = q.get('SELECT role FROM users WHERE id = ?', userId)?.role === 'admin';
  setCookie(res, isAdmin ? ADMIN_COOKIE : COOKIE, raw, opts.remember === false ? null : hours * 3600);
  return csrf;
}
export function destroySession(req, res) {
  const name = cookieFor(realmOf(req));
  const raw = parseCookies(req)[name];
  if (raw) q.run('DELETE FROM sessions WHERE id = ?', sha(raw));
  setCookie(res, name, '', 0);
}
export function setCookie(res, name, value, maxAge) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', ...(maxAge == null ? [] : [`Max-Age=${maxAge}`])];
  if (config.isProd) parts.push('Secure');
  const prev = res.getHeader('Set-Cookie');
  res.setHeader('Set-Cookie', [...(Array.isArray(prev) ? prev : prev ? [prev] : []), parts.join('; ')]);
}
export const clientIp = (req) => (req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').toString().split(',')[0].trim();

const USER_SQL = `SELECT u.id, u.name, u.email, u.role, u.status, u.org_id, u.org_role, u.admin_role, u.lang, u.theme, u.totp_enabled,
    u.scope_country_id, u.scope_city_id, u.pw_changed_at, u.notif_prefs, u.text_size, u.onboarded, u.phone AS user_phone, u.avatar_media_id, u.session_timeout_min,
    o.name AS org_name, o.org_type, o.kind AS org_kind, o.verified AS org_verified, o.lat, o.lng, o.city, o.capacity_meals,
    o.address, o.phone, o.veg_only, o.fl_opt_in, o.city_id, o.rsvp_code, o.referral_code, o.plan, o.white_label, o.reg_80g,
    ci.country_id, co.code AS country_code, co.currency, co.units, co.timezone, co.meal_value
  FROM users u LEFT JOIN organizations o ON o.id = u.org_id LEFT JOIN cities ci ON ci.id = o.city_id LEFT JOIN countries co ON co.id = ci.country_id WHERE u.id = ?`;

export const userById = (id) => q.get(USER_SQL, id);

// Resolve the signed-in user from the session cookie or a bearer token. Sets ctx.via = 'cookie' | 'bearer'.
export function resolveUser(req) {
  // API keys for integrations (POS, IoT, scripts): X-API-Key: wl_xxx
  const apiKey = req.headers['x-api-key'];
  if (apiKey) {
    const k = q.get('SELECT * FROM api_keys WHERE key_hash = ? AND revoked = 0', sha(apiKey));
    if (!k) return { user: null };
    if (Date.now() - Date.parse(String(k.last_used || '1970-01-01').replace(' ', 'T') + 'Z') > 60e3) q.run("UPDATE api_keys SET last_used = datetime('now') WHERE id = ?", k.id);
    const u = q.get(USER_SQL, k.user_id);
    return { user: u && u.status === 'active' ? u : null, via: 'apikey', apiKey: k };
  }
  const h = req.headers.authorization || '';
  if (h.startsWith('Bearer ')) {
    const p = verifyToken(h.slice(7));
    if (!p || p.purpose) return { user: null };
    const u = q.get(USER_SQL, p.sub);
    if (u && u.pw_changed_at && (p.ims ?? p.iat * 1000) < u.pw_changed_at) return { user: null }; // v1.11: issued before the last password change
    return { user: u && u.status === 'active' ? u : null, via: 'bearer' };
  }
  const realm = realmOf(req);
  if (realm === 'public') return { user: null }; // website pages (chat widget) never use a panel or admin session
  const raw = parseCookies(req)[cookieFor(realm)];
  if (!raw) return { user: null };
  const s = q.get("SELECT * FROM sessions WHERE id = ? AND expires_at > datetime('now')", sha(raw));
  if (!s) return { user: null };
  const u = q.get(USER_SQL, s.user_id);
  if (!u || (u.status !== 'active' && !s.impersonator_id)) return { user: null };
  // an admin session works only in the admin app, a partner session only in the panels
  if ((realm === 'admin') !== (u.role === 'admin')) return { user: null };
  if (s.impersonator_id) u.viewed_by = s.impersonator_id;
  // v1.22: the person's own "sign me out after N minutes of no activity" setting
  if (u.session_timeout_min > 0 && Date.now() - Date.parse(s.last_seen.replace(' ', 'T') + 'Z') > u.session_timeout_min * 60e3) { q.run('DELETE FROM sessions WHERE id = ?', s.id); return { user: null }; }
  if (Date.now() - Date.parse(s.last_seen.replace(' ', 'T') + 'Z') > 60e3) q.run("UPDATE sessions SET last_seen = datetime('now') WHERE id = ?", s.id);
  return { user: u, via: 'cookie', session: s };
}

// CSRF: every state-changing request made with the session cookie must send the session's token
export function checkCsrf(ctx) {
  // "View as user" sessions are read-only, except for leaving the view
  if (ctx.session?.impersonator_id && !['GET', 'HEAD'].includes(ctx.req.method) && !/\/api\/(auth\/view-as\/stop|auth\/logout)$/.test(new URL(ctx.req.url, 'http://x').pathname)) {
    throw new HttpError(403, 'You are viewing as another user — this view is read-only');
  }
  // API keys: read-only unless the key has the needed scope
  if (ctx.via === 'apikey') {
    const path = new URL(ctx.req.url, 'http://x').pathname, sc = String(ctx.apiKey?.scopes || 'read').split(',');
    const okWrite = sc.includes('write') || (sc.includes('pos') && path.startsWith('/api/integrations/pos')) || (sc.includes('iot') && path.startsWith('/api/iot'));
    if (!['GET', 'HEAD'].includes(ctx.req.method) && !okWrite) throw new HttpError(403, 'This API key cannot change data');
    return;
  }
  if (['GET', 'HEAD', 'OPTIONS'].includes(ctx.req.method) || ctx.via !== 'cookie') return;
  const sent = String(ctx.req.headers['x-csrf-token'] || '');
  const want = ctx.session?.csrf || '';
  if (!sent || sent.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sent), Buffer.from(want))) {
    throw new HttpError(403, 'Security check failed. Please reload the page and try again.');
  }
}

/* ---------------- roles ---------------- */
export const requireRole = (...roles) => (ctx) => {
  if (!ctx.user) throw new HttpError(401, 'Please log in');
  if (roles.length && !roles.includes(ctx.user.role)) throw new HttpError(403, 'You do not have access to this panel');
};
const ADMIN_PERMS = {
  super: ['*'],
  verifier: ['users', 'orgs', 'documents', 'resets', 'reports', 'map'],
  moderator: ['stories', 'messages', 'complaints', 'support', 'announcements', 'listings'],
  content: ['cms', 'releases', 'stories', 'branding', 'translations', 'holidays'],
  analyst: ['ml', 'reports', 'map', 'listings', 'holidays', 'research'],
  // v1.02: regional admins see only their country / city; inspectors are read-only food-safety officers
  country_admin: ['users', 'orgs', 'documents', 'resets', 'complaints', 'support', 'listings', 'reports', 'map', 'announcements', 'holidays', 'geo', 'emergency', 'impact', 'social', 'studio'],
  city_admin: ['users', 'orgs', 'documents', 'resets', 'complaints', 'support', 'listings', 'reports', 'map', 'announcements', 'emergency', 'impact'],
  inspector: ['inspect', 'map'],
  marketing: ['social', 'studio', 'cms', 'reports'],
};
// SQL condition limiting rows to the admin's country / city (o = organizations alias)
export function scopeSql(user, alias = 'o') {
  if (user?.scope_city_id) return { sql: ` AND ${alias}.city_id = ?`, params: [user.scope_city_id] };
  if (user?.scope_country_id) return { sql: ` AND ${alias}.city_id IN (SELECT id FROM cities WHERE country_id = ?)`, params: [user.scope_country_id] };
  return { sql: '', params: [] };
}
export function inScope(user, orgId) {
  if (!user?.scope_city_id && !user?.scope_country_id) return true;
  const sc = scopeSql(user, 'o');
  return !!q.get(`SELECT o.id FROM organizations o WHERE o.id = ?${sc.sql}`, orgId, ...sc.params);
}
export const adminCan = (user, perm) => user?.role === 'admin' && (ADMIN_PERMS[user.admin_role || 'super'] || []).some((p) => p === '*' || p === perm);
export const requireAdmin = (perm) => (ctx) => {
  if (!ctx.user) throw new HttpError(401, 'Please log in');
  if (ctx.user.role !== 'admin') throw new HttpError(403, 'You do not have access to this panel');
  if (perm && !adminCan(ctx.user, perm)) throw new HttpError(403, 'Your admin role does not include this section');
};
export const requireManager = (ctx) => {
  if (ctx.user?.org_role === 'staff') throw new HttpError(403, 'Only the organisation manager can do this');
};

/* ---------------- TOTP (RFC 6238) ---------------- */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32Encode(buf) {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) { value = (value << 8) | byte; bits += 8; while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
export function base32Decode(str) {
  let bits = 0, value = 0; const out = [];
  for (const c of String(str).toUpperCase().replace(/[^A-Z2-7]/g, '')) { value = (value << 5) | B32.indexOf(c); bits += 5; if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
}
export function totpCode(secret, time = Date.now(), step = 30) {
  const counter = Math.floor(time / 1000 / step);
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', base32Decode(secret)).update(msg).digest();
  const o = h[h.length - 1] & 15;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1e6)).padStart(6, '0');
}
// accepts the previous, current and next 30-second window (clock drift)
export const verifyTotp = (secret, code) => [-30e3, 0, 30e3].some((d) => totpCode(secret, Date.now() + d) === String(code).replace(/\s/g, ''));
export const newTotpSecret = () => base32Encode(crypto.randomBytes(20));
export function newRecoveryCodes() {
  const codes = Array.from({ length: 8 }, () => crypto.randomBytes(5).toString('hex').replace(/(.{5})/, '$1-'));
  return { codes, hashes: codes.map((c) => sha(c)) };
}
export const hashRecovery = (c) => sha(String(c).trim().toLowerCase());
