import crypto from 'node:crypto';
import { q, tx, audit, notify } from '../db.js';
import {
  hashPassword, verifyPassword, signToken, verifyToken, requireRole, passwordProblem, createSession, destroySession,
  newTotpSecret, verifyTotp, newRecoveryCodes, hashRecovery,
} from '../lib/auth.js';
import { v } from '../lib/validate.js';
import { HttpError, bad, rateLimit } from '../lib/http.js';
import { config } from '../config.js';
import { ensureCity, defaultCountry } from '../geo.js';
import { randomCode } from '../lib/secrets.js';
import { getSetting } from '../settings.js';
import { flagsFor } from '../flags.js';

const PROVIDER_TYPES = ['restaurant', 'canteen', 'hotel', 'vendor', 'caterer', 'hostel_mess', 'religious_kitchen', 'grocery', 'event_venue'];
const PARTNER_TYPES = ['ngo', 'shelter', 'volunteer_group', 'community_kitchen', 'food_bank', 'animal_shelter', 'gaushala', 'compost', 'biogas'];
import { LANGS } from '../i18n.js';
import { locate, placeText, withPlace } from '../lib/geoip.js';
const THEMES = ['system', 'light', 'dark', 'night', 'contrast'];
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

// Finish a successful login: cookie session for browsers, bearer token when an API client asks for one
// v1.22: every sign-in attempt is kept for the Security page (no passwords or codes are ever stored)
export function loginEvent(ctx, { userId = null, email = null, success, reason = null, method = 'password' }) {
  try {
    q.run('INSERT INTO login_events (user_id, email, success, reason, method, ip, user_agent, location) VALUES (?,?,?,?,?,?,?,?)',
      userId, email ? String(email).toLowerCase().slice(0, 120) : null, success ? 1 : 0, reason, method, ctx.ip || null, String(ctx.req?.headers?.['user-agent'] || '').slice(0, 200), placeText(locate(ctx.ip, ctx.req?.headers || {})));
    if (!success && userId) {
      // three failures from one address within 10 minutes: tell the person once
      const n = q.get("SELECT COUNT(*) AS n FROM login_events WHERE user_id = ? AND success = 0 AND created_at >= datetime('now','-10 minutes')", userId).n;
      if (n === 3) notify({ userId, kind: 'security', message: 'Several failed sign-in attempts on your account. If this was not you, change your password.' });
    }
  } catch { /* logging never blocks a sign-in */ }
}

function finishLogin(ctx, u, method = 'password') {
  // v1.24: the sign-in before this one, shown on the success screen so the person can spot a sign-in that was not theirs
  const prev = withPlace(q.get('SELECT ip, user_agent, location, method, created_at FROM login_events WHERE user_id = ? AND success = 1 ORDER BY id DESC LIMIT 1', u.id));
  q.run("UPDATE users SET last_login_at = datetime('now'), failed_logins = 0, locked_until = NULL WHERE id = ?", u.id);
  audit(u.id, 'login', 'user', u.id, null, ctx.ip);
  loginEvent(ctx, { userId: u.id, email: u.email, success: true, method });
  const csrf = createSession(ctx.res, u.id, ctx.req, { remember: ctx.body?.remember === true ? true : ctx.body?.remember === false ? false : undefined });
  const out = { user: { id: u.id, name: u.name, role: u.role }, csrf, previous_login: prev ? { at: prev.created_at, location: prev.location || null, ip: prev.ip || null, user_agent: prev.user_agent || null } : null };
  if (ctx.body.api === true) out.token = signToken({ sub: u.id, role: u.role });
  const sec = getSetting('security');
  if (u.role === 'admin' && sec.require_admin_2fa && !u.totp_enabled) out.must_setup_2fa = true;
  return out;
}

export default function (r) {
  r.post('/api/auth/register', ({ body, ip }) => {
    rateLimit('reg:' + ip, 10, 3600e3);
    const d = v(body, {
      name: ['string', { min: 2, max: 80 }],
      email: ['string', { email: true, max: 120 }],
      password: ['string', { min: 8, max: 128 }],
      role: ['string', { oneOf: ['provider', 'ngo'] }],
      org_name: ['string', { min: 2, max: 120 }],
      org_type: ['string', { oneOf: [...PROVIDER_TYPES, ...PARTNER_TYPES] }],
      city: ['string', { min: 2, max: 60 }],
      address: ['string', { optional: true, max: 200 }],
      phone: ['string', { optional: true, max: 20 }],
      lat: ['number', { optional: true, min: -90, max: 90 }],
      lng: ['number', { optional: true, min: -180, max: 180 }],
      capacity_meals: ['number', { optional: true, min: 0, max: 100000, int: true, default: 0 }],
      lang: ['string', { optional: true, oneOf: LANGS, default: 'en' }],
      consent: ['bool', { optional: true, default: 0 }],
      country_code: ['string', { optional: true, max: 2 }],
      city_id: ['number', { optional: true, int: true }],
      state: ['string', { optional: true, max: 80 }], city_lat: ['number', { optional: true, min: -90, max: 90 }], city_lng: ['number', { optional: true, min: -180, max: 180 }],
      ref: ['string', { optional: true, max: 20 }],
      utm: ['string', { optional: true, max: 20 }],
    });
    if (!d.consent) throw bad('Please accept the privacy policy and terms to continue', { consent: 'required' });
    const pp = passwordProblem(d.password, d.email);
    if (pp) throw bad(pp, { password: pp });
    const okType = d.role === 'provider' ? PROVIDER_TYPES : PARTNER_TYPES;
    if (!okType.includes(d.org_type)) throw bad('Organisation type does not match the selected role', { org_type: 'does not match role' });
    const email = d.email.toLowerCase();
    if (q.get('SELECT id FROM users WHERE email = ?', email)) throw bad('An account with this email already exists', { email: 'already registered' });

    const status = config.autoApprove ? 'active' : 'pending';
    // country + city (multi-city): a listed city, or a new one in the chosen country
    let city = d.city_id ? q.get('SELECT * FROM cities WHERE id = ?', d.city_id) : null;
    if (!city) {
      const country = d.country_code ? q.get('SELECT * FROM countries WHERE code = ? AND active = 1', d.country_code.toUpperCase()) : defaultCountry();
      if (!country) throw bad('This country is not available yet', { country_code: 'not available' });
      city = ensureCity(country.id, d.city, d.city_lat ?? d.lat ?? null, d.city_lng ?? d.lng ?? null, d.state ?? null);
      if (!city) throw bad('Your city is not on WasteLess AI yet — join the waiting list and we will tell you when it opens', { city: 'not available' });
    }
    if (city.status !== 'live') throw bad('Your city is not on WasteLess AI yet — join the waiting list and we will tell you when it opens', { city: 'not available' });
    const referrer = d.ref ? q.get('SELECT id FROM organizations WHERE referral_code = ?', d.ref.toUpperCase()) : null;
    const user = tx(() => {
      const org = q.run(`INSERT INTO organizations (name, kind, org_type, address, city, city_id, lat, lng, phone, capacity_meals, referral_code, referred_by, rsvp_code) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        d.org_name, d.role === 'provider' ? 'provider' : 'partner', d.org_type, d.address ?? null, city.name, city.id, d.lat ?? null, d.lng ?? null, d.phone ?? null, d.capacity_meals ?? 0,
        randomCode(6), referrer?.id ?? null, d.org_type === 'hostel_mess' ? randomCode(8) : null);
      const u = q.run('INSERT INTO users (name, email, password_hash, role, status, org_id, lang, phone, utm_code) VALUES (?,?,?,?,?,?,?,?,?)',
        d.name, email, hashPassword(d.password), d.role, status, org.id, d.lang, d.phone ?? null, d.utm ?? null);
      if (d.utm) q.run('UPDATE tracked_links SET registrations = registrations + 1 WHERE code = ?', d.utm);
      if (referrer) q.run("UPDATE tracked_links SET registrations = registrations + 1 WHERE org_id = ? AND source = 'referral'", referrer.id);
      return { id: u.id, orgId: org.id };
    });
    if (referrer) notify({ orgId: referrer.id, kind: 'referral', message: `${d.org_name} joined WasteLess AI with your invite link. Thank you!` });
    audit(user.id, 'register', 'user', user.id, { role: d.role, org: d.org_name }, ip);
    for (const a of q.all("SELECT id FROM users WHERE role = 'admin' AND status = 'active'")) {
      notify({ userId: a.id, kind: 'approval', message: `New ${d.role === 'provider' ? 'food provider' : 'partner'} registration: ${d.org_name} (${d.city})` });
    }
    if (status === 'pending') return { pending: true, message: 'Account created. An administrator will verify your organisation before you can log in.' };
    return { pending: false };
  });

  r.post('/api/auth/login', (ctx) => {
    const { body, ip } = ctx;
    if (ctx.body && body.remember !== undefined) body.remember = body.remember === true;
    rateLimit('login:' + ip, 20, 15 * 60e3);
    const d = v(body, { email: ['string', { email: true }], password: ['string', { min: 1 }], portal: ['string', { optional: true, oneOf: ['public', 'admin'] }] });
    const u = q.get('SELECT * FROM users WHERE email = ?', d.email.toLowerCase());
    if (u?.locked_until && Date.parse(u.locked_until.replace(' ', 'T') + 'Z') > Date.now()) {
      loginEvent(ctx, { userId: u.id, email: d.email, success: false, reason: 'locked' });
      const mins = Math.max(1, Math.ceil((Date.parse(u.locked_until.replace(' ', 'T') + 'Z') - Date.now()) / 60e3));
      throw new HttpError(423, 'Too many failed attempts. Try again in 15 minutes or reset your password.', { locked: true, minutes: mins });
    }
    if (!u || !verifyPassword(d.password, u.password_hash)) {
      let left = null;
      if (u) {
        const n = u.failed_logins + 1;
        q.run(`UPDATE users SET failed_logins = ?, locked_until = CASE WHEN ? >= 5 THEN datetime('now', '+15 minutes') ELSE locked_until END WHERE id = ?`, n >= 5 ? 0 : n, n, u.id);
        if (n >= 5) { audit(u.id, 'account_locked', 'user', u.id, null, ip); notify({ userId: u.id, kind: 'security', message: 'Your account was locked for 15 minutes after 5 wrong passwords.' }); }
        left = Math.max(0, 5 - n);
        loginEvent(ctx, { userId: u.id, email: d.email, success: false, reason: n >= 5 ? 'locked_now' : 'wrong_password' });
        if (n >= 5) throw new HttpError(423, 'Too many failed attempts. Try again in 15 minutes or reset your password.', { locked: true, minutes: 15 });
      } else loginEvent(ctx, { email: d.email, success: false, reason: 'unknown_email' });
      // the number of tries left is shown only at the admin door, where the email is already private
      throw new HttpError(401, 'Incorrect email or password', d.portal === 'admin' && left != null && u?.role === 'admin' ? { attempts_left: left } : undefined);
    }
    // admins sign in only at /admin, partners only from the website; the other door looks like a wrong password
    const isAdmin = u.role === 'admin';
    if ((d.portal === 'public' && isAdmin) || (d.portal === 'admin' && !isAdmin)) { loginEvent(ctx, { userId: u.id, email: d.email, success: false, reason: 'wrong_portal' }); throw new HttpError(401, 'Incorrect email or password'); }
    if (u.status === 'pending') throw new HttpError(403, 'Your account is waiting for admin approval.');
    if (u.status === 'suspended') throw new HttpError(403, 'This account has been suspended. Please contact the administrator.');
    if (u.totp_enabled) {
      // password was right; ask for the 6-digit code with a short-lived challenge
      return { twofa_required: true, challenge: signToken({ sub: u.id, purpose: '2fa', remember: d.portal === 'admin' ? body.remember === true : undefined }, 300) };
    }
    return finishLogin(ctx, u);
  });

  r.post('/api/auth/2fa', (ctx) => {
    rateLimit('2fa:' + ctx.ip, 20, 15 * 60e3);
    const d = v(ctx.body, { challenge: ['string', { min: 10 }], code: ['string', { min: 6, max: 20 }] });
    const p = verifyToken(d.challenge);
    if (!p || p.purpose !== '2fa') throw new HttpError(401, 'The login step expired. Please log in again.');
    const u = q.get('SELECT * FROM users WHERE id = ?', p.sub);
    if (!u || u.status !== 'active' || !u.totp_enabled) throw new HttpError(401, 'Please log in again');
    let ok = verifyTotp(u.totp_secret, d.code);
    if (!ok) { // one-time recovery code
      const hashes = JSON.parse(u.recovery_codes || '[]'); const h = hashRecovery(d.code);
      if (hashes.includes(h)) { ok = true; q.run('UPDATE users SET recovery_codes = ? WHERE id = ?', JSON.stringify(hashes.filter((x) => x !== h)), u.id); audit(u.id, 'recovery_code_used', 'user', u.id, null, ctx.ip); }
    }
    if (!ok) { loginEvent(ctx, { userId: u.id, email: u.email, success: false, reason: 'wrong_2fa_code', method: '2fa' }); throw bad('That code is not correct', { code: 'incorrect' }); }
    if (p.remember !== undefined) ctx.body.remember = p.remember;
    return finishLogin(ctx, u, '2fa');
  });

  r.post('/api/auth/logout', (ctx) => { destroySession(ctx.req, ctx.res); if (ctx.user) audit(ctx.user.id, 'logout', 'user', ctx.user.id, null, ctx.ip); return { ok: true }; });

  r.get('/api/auth/me', requireRole(), ({ user, session }) => {
    const sec = getSetting('security');
    return { user, csrf: session?.csrf ?? null, must_setup_2fa: user.role === 'admin' && sec.require_admin_2fa && !user.totp_enabled && !user.viewed_by,
      flags: flagsFor(user), viewed_by: user.viewed_by ? q.get('SELECT name FROM users WHERE id = ?', user.viewed_by)?.name : null };
  });

  r.patch('/api/auth/preferences', requireRole(), ({ user, body }) => {
    const d = v(body, { lang: ['string', { optional: true, oneOf: LANGS }], theme: ['string', { optional: true, oneOf: THEMES }],
      text_size: ['string', { optional: true, oneOf: ['normal', 'large', 'xlarge'] }], phone: ['string', { optional: true, max: 20 }], onboarded: ['bool', { optional: true }] });
    q.run(`UPDATE users SET lang = COALESCE(?, lang), theme = COALESCE(?, theme), text_size = COALESCE(?, text_size), phone = COALESCE(?, phone),
           onboarded = COALESCE(?, onboarded) WHERE id = ?`, d.lang ?? null, d.theme ?? null, d.text_size ?? null, d.phone ?? null, d.onboarded ?? null, user.id);
    if (body.notif_prefs && typeof body.notif_prefs === 'object') {
      const cur = user.notif_prefs ? JSON.parse(user.notif_prefs) : {}, np = body.notif_prefs, out = { ...cur };
      for (const k of ['email', 'sms', 'whatsapp', 'telegram', 'push']) if (k in np) out[k] = !!np[k];
      if (['important', 'all'].includes(np.kinds)) out.kinds = np.kinds;
      q.run('UPDATE users SET notif_prefs = ? WHERE id = ?', JSON.stringify(out), user.id);
    }
    return { ok: true };
  });

  r.post('/api/auth/password', requireRole(), ({ user, body, ip, session }) => {
    const d = v(body, { current: ['string', { min: 1 }], next: ['string', { min: 8, max: 128 }] });
    const u = q.get('SELECT password_hash FROM users WHERE id = ?', user.id);
    if (!verifyPassword(d.current, u.password_hash)) throw bad('Current password is incorrect', { current: 'incorrect' });
    const pp = passwordProblem(d.next, user.email);
    if (pp) throw bad(pp, { next: pp });
    q.run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(d.next), user.id);
    passwordChanged(user.id, session?.id ?? ''); // v1.11: sign out other devices and stop older API tokens
    audit(user.id, 'password_change', 'user', user.id, null, ip);
    return { ok: true };
  });

  /* ---- two-factor setup ---- */
  r.post('/api/auth/2fa/setup', requireRole(), ({ user }) => {
    if (user.totp_enabled) throw bad('Two-step verification is already on');
    const secret = newTotpSecret();
    q.run('UPDATE users SET totp_secret = ? WHERE id = ?', secret, user.id);
    const label = encodeURIComponent(`WasteLess AI:${user.email}`);
    return { secret, uri: `otpauth://totp/${label}?secret=${secret}&issuer=WasteLess%20AI&digits=6&period=30` };
  });
  r.post('/api/auth/2fa/enable', requireRole(), ({ user, body, ip }) => {
    const d = v(body, { code: ['string', { min: 6, max: 8 }] });
    const u = q.get('SELECT totp_secret, totp_enabled FROM users WHERE id = ?', user.id);
    if (!u.totp_secret) throw bad('Start the setup first');
    if (!verifyTotp(u.totp_secret, d.code)) throw bad('That code is not correct', { code: 'incorrect' });
    const { codes, hashes } = newRecoveryCodes();
    q.run('UPDATE users SET totp_enabled = 1, recovery_codes = ? WHERE id = ?', JSON.stringify(hashes), user.id);
    audit(user.id, '2fa_enabled', 'user', user.id, null, ip);
    return { recovery_codes: codes };
  });
  r.post('/api/auth/2fa/disable', requireRole(), ({ user, body, ip }) => {
    const d = v(body, { password: ['string', { min: 1 }] });
    const u = q.get('SELECT password_hash FROM users WHERE id = ?', user.id);
    if (!verifyPassword(d.password, u.password_hash)) throw bad('Current password is incorrect', { password: 'incorrect' });
    if (user.role === 'admin' && getSetting('security').require_admin_2fa) throw bad('Two-step verification is required for administrators');
    q.run('UPDATE users SET totp_enabled = 0, totp_secret = NULL, recovery_codes = NULL WHERE id = ?', user.id);
    audit(user.id, '2fa_disabled', 'user', user.id, null, ip);
    return { ok: true };
  });

  /* ---- sessions (devices) ---- */
  r.get('/api/auth/sessions', requireRole(), ({ user, session }) => ({
    sessions: q.all("SELECT id, ip, user_agent, location, created_at, last_seen FROM sessions WHERE user_id = ? AND expires_at > datetime('now') ORDER BY last_seen DESC", user.id)
      .map((s) => ({ ...withPlace(s), id: s.id.slice(0, 12), current: s.id === session?.id })),
  }));
  r.post('/api/auth/sessions/revoke-others', requireRole(), ({ user, session, ip }) => {
    const { changes } = q.run('DELETE FROM sessions WHERE user_id = ? AND id != ?', user.id, session?.id ?? '');
    audit(user.id, 'sessions_revoked', 'user', user.id, { count: changes }, ip);
    return { revoked: changes };
  });

  // notifications moved to routes/v122.js (v1.22 engine)
}
export { sha };
