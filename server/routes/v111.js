// WAI v1.11: password recovery (security questions, email code, SMS code, administrator link),
// support tickets (kitchen / NGO panels + website → admin inbox → reply by email) and Appearance (style, density, preloader).
import crypto from 'node:crypto';
import { q, tx, audit, notify } from '../db.js';
import { requireRole, requireAdmin, hashPassword, verifyPassword, passwordProblem, passwordChanged } from '../lib/auth.js';
import { v } from '../lib/validate.js';
import { bad, notFound, rateLimit } from '../lib/http.js';
import { channelStatus, sendEmail, sendSms } from '../services/channels.js';
import { getBlob, setBlob } from '../config-store.js';
import { publish } from '../live.js';
import { config } from '../config.js';
import { issueResetToken } from './common.js';
import { APP_NAME } from '../releases.js';

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const admins = (perm = 'support') => q.all("SELECT id, admin_role FROM users WHERE role = 'admin' AND status = 'active'")
  .filter((a) => !a.admin_role || a.admin_role === 'super' || ['moderator', 'country_admin', 'city_admin'].includes(a.admin_role) || perm !== 'support');
const siteName = () => { try { return JSON.parse(q.get("SELECT value FROM settings WHERE key = 'branding'")?.value || '{}').site_name || 'WasteLess AI'; } catch { return 'WasteLess AI'; } };
const baseUrl = (req) => config.publicUrl || `http://${req.headers.host}`;
const NEUTRAL = 'If this account exists and the method is available, a code has been sent. It is valid for 10 minutes.';

/* ---------------- security questions ---------------- */
export const SECURITY_QUESTIONS = [
  'In which town or village was your mother born?',
  'What was the name of your first school?',
  'What was the first dish you learnt to cook?',
  'What is the name of the street you grew up on?',
  'What was the make of your first bicycle or scooter?',
  'What is your oldest cousin’s first name?',
  'In which city did you get your first job?',
  'What was the name of your childhood best friend?',
];
// Lower case, no extra spaces, no punctuation: "  Ghazipur. " and "ghazipur" match
const normAnswer = (a) => String(a || '').toLowerCase().normalize('NFKC').replace(/[\p{P}\p{S}]/gu, ' ').replace(/\s+/g, ' ').trim();

/* ---------------- passwords: one place to finish any recovery ---------------- */
function finishReset(userId, password, method, ip) {
  const u = q.get('SELECT id, email, name FROM users WHERE id = ?', userId);
  const problem = passwordProblem(password, u.email);
  if (problem) throw bad(problem, { password: 'weak' });
  tx(() => {
    q.run('UPDATE users SET password_hash = ?, failed_logins = 0, locked_until = NULL WHERE id = ?', hashPassword(password), userId);
    passwordChanged(userId); // signed out everywhere, old API tokens stop working
    q.run('UPDATE reset_codes SET used = 1 WHERE user_id = ? AND used = 0', userId);
  });
  audit(userId, 'password_recovered', 'user', userId, { method }, ip);
  notify({ userId, kind: 'security', message: 'Your password was changed. If this was not you, contact the administrator at once.' });
  if (channelStatus().email) sendEmail(u.email, `${siteName()}: your password was changed`, `Hello ${u.name},\n\nThe password of your ${siteName()} account was changed just now (method: ${method}). You were signed out on every device.\n\nIf this was not you, reply to this email or contact the administrator at once.`, userId).catch(() => {});
  return { message: 'Password updated. You can log in now.' };
}

/* ---------------- support tickets: shared helpers ---------------- */
const CATS = ['login', 'pickup', 'listing', 'food_log', 'volunteers', 'receipts', 'documents', 'billing', 'food_safety', 'account', 'bug', 'other'];
const SENSITIVE = new Set(['billing', 'documents', 'food_safety', 'account']); // never answered automatically
const words = (s) => new Set(normAnswer(s).split(' ').filter((w) => w.length > 3));
// A help article whose words overlap the ticket enough to be worth sending (the ticket stays open for the admin)
function matchFaq(text) {
  const tw = words(text); if (tw.size < 2) return null;
  let best = null;
  for (const f of q.all('SELECT id, question, answer FROM faqs WHERE active = 1')) {
    const fw = words(f.question); if (!fw.size) continue;
    let hit = 0; for (const w of fw) if (tw.has(w)) hit++;
    const score = hit / fw.size;
    if (hit >= 2 && score >= 0.5 && (!best || score > best.score)) best = { ...f, score };
  }
  return best;
}
export async function openTicket({ user, org, source, panel, name, email, category, subject, body }) {
  const priority = category === 'food_safety' ? 'high' : 'normal';
  const id = q.run(`INSERT INTO support_tickets (user_id, org_id, source, panel, name, email, category, subject, body, priority) VALUES (?,?,?,?,?,?,?,?,?,?)`,
    user?.id ?? null, org ?? null, source, panel, name, email, category, subject, body, priority).id;
  q.run('INSERT INTO support_messages (ticket_id, author_id, body) VALUES (?,?,?)', id, user?.id ?? null, body);
  for (const a of admins()) notify({ userId: a.id, kind: 'support', message: `New support ticket #${id} (${category.replace('_', ' ')}): ${subject}` });
  publish({ all: true }, { type: 'support' });
  const mail = channelStatus().email;
  let auto = null;
  if (!SENSITIVE.has(category)) {
    const f = matchFaq(subject + ' ' + body);
    if (f) {
      auto = f;
      const txt = `This help article may answer your question:\n\n${f.question}\n${f.answer}\n\nYour ticket stays open. If this does not solve it, reply in the panel and the administrator will help.`;
      q.run('UPDATE support_tickets SET faq_id = ? WHERE id = ?', f.id, id);
      q.run('INSERT INTO support_messages (ticket_id, from_admin, automatic, body, emailed) VALUES (?,1,1,?,?)', id, txt, mail ? 1 : 0);
    }
  }
  if (mail) {
    const extra = auto ? `\n\nThis help article may answer it:\n${auto.question}\n${auto.answer}\n` : '';
    sendEmail(email, `${siteName()}: ticket #${id} received — ${subject}`, `Hello ${name || ''},\n\nWe received your support ticket #${id} (“${subject}”). The administrator will reply to this email address.${extra}\n\n— ${siteName()}`, user?.id ?? null).catch(() => {});
  }
  return { id, auto_reply: !!auto, emailed: mail };
}


export default function (r) {
  /* ============ password recovery ============ */
  // Which ways are switched on for this website (not per account, so nobody can learn whether an email is registered)
  // which alert channels the administrator has connected (true/false only)
  r.get('/api/me/channels', requireRole(), () => channelStatus());
  r.get('/api/public/recovery-methods', () => { const c = channelStatus(); return { question: true, email: c.email, sms: c.sms, admin: true }; });

  // Step 1 of the question method: show the account's two questions
  r.post('/api/auth/recover/questions', ({ body, ip }) => {
    rateLimit('recq:' + ip, 10, 3600e3);
    const d = v(body, { email: ['string', { email: true }] });
    const u = q.get('SELECT id FROM users WHERE email = ? AND status != ?', d.email.toLowerCase(), 'suspended');
    const sa = u && q.get('SELECT q1, q2, locked_until FROM security_answers WHERE user_id = ?', u.id);
    if (!sa) return { questions: null, message: 'Security questions are not set up for this account (or the email is not registered). Choose another way below.' };
    if (sa.locked_until && sa.locked_until > new Date().toISOString()) throw bad('Too many wrong answers. Try again after 30 minutes or choose another way.');
    return { questions: [sa.q1, sa.q2] };
  });
  r.post('/api/auth/recover/answer', ({ body, ip }) => {
    rateLimit('reca:' + ip, 10, 3600e3);
    const d = v(body, { email: ['string', { email: true }], a1: ['string', { min: 1, max: 120 }], a2: ['string', { min: 1, max: 120 }], password: ['string', { min: 8, max: 128 }] });
    const u = q.get('SELECT id FROM users WHERE email = ?', d.email.toLowerCase());
    const sa = u && q.get('SELECT * FROM security_answers WHERE user_id = ?', u.id);
    if (!sa) throw bad('The answers do not match.');
    if (sa.locked_until && sa.locked_until > new Date().toISOString()) throw bad('Too many wrong answers. Try again after 30 minutes or choose another way.');
    const ok = verifyPassword(normAnswer(d.a1), sa.a1_hash) & verifyPassword(normAnswer(d.a2), sa.a2_hash); // both checked, no early exit
    if (!ok) {
      const n = sa.fail_count + 1;
      q.run('UPDATE security_answers SET fail_count = ?, locked_until = ? WHERE user_id = ?', n >= 5 ? 0 : n, n >= 5 ? new Date(Date.now() + 30 * 60e3).toISOString() : null, u.id);
      audit(u.id, 'recovery_answer_failed', 'user', u.id, null, ip);
      throw bad(n >= 5 ? 'Too many wrong answers. Try again after 30 minutes or choose another way.' : 'The answers do not match.');
    }
    q.run('UPDATE security_answers SET fail_count = 0, locked_until = NULL WHERE user_id = ?', u.id);
    return finishReset(u.id, d.password, 'security questions', ip);
  });

  // Email or SMS: send a 6-digit code (same answer whether or not the account exists)
  r.post('/api/auth/recover/send', async ({ body, ip }) => {
    rateLimit('recs:' + ip, 6, 3600e3);
    const d = v(body, { email: ['string', { email: true }], channel: ['string', { oneOf: ['email', 'sms'] }] });
    const c = channelStatus();
    if (!c[d.channel]) throw bad(d.channel === 'sms' ? 'SMS codes are not available yet: the administrator has not connected an SMS provider.' : 'Email codes are not available yet: the administrator has not connected email.');
    const u = q.get('SELECT id, name, email, phone FROM users WHERE email = ? AND status = ?', d.email.toLowerCase(), 'active');
    if (!u) return { message: NEUTRAL };
    rateLimit('recs-user:' + u.id, 3, 3600e3);
    const phone = u.phone || q.get('SELECT phone FROM organizations o JOIN users x ON x.org_id = o.id WHERE x.id = ?', u.id)?.phone;
    if (d.channel === 'sms' && !phone) return { message: NEUTRAL };
    const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
    q.run('UPDATE reset_codes SET used = 1 WHERE user_id = ? AND used = 0', u.id);
    q.run("INSERT INTO reset_codes (user_id, channel, code_hash, expires_at) VALUES (?,?,?, datetime('now', '+10 minutes'))", u.id, d.channel, sha(u.id + ':' + code));
    const text = `${siteName()}: your password reset code is ${code}. It is valid for 10 minutes. Do not share it with anyone.`;
    if (d.channel === 'email') await sendEmail(u.email, `${siteName()}: password reset code`, `Hello ${u.name},\n\n${text}\n\nIf you did not ask for this, ignore this email; your password stays the same.`, u.id, '[password reset code — hidden from the log]');
    else await sendSms(phone, text, u.id, '[password reset code — hidden from the log]');
    audit(u.id, 'recovery_code_sent', 'user', u.id, { channel: d.channel }, ip);
    return { message: NEUTRAL };
  });
  r.post('/api/auth/recover/verify', ({ body, ip }) => {
    rateLimit('recv:' + ip, 15, 3600e3);
    const d = v(body, { email: ['string', { email: true }], code: ['string', { min: 6, max: 6 }], password: ['string', { min: 8, max: 128 }] });
    const u = q.get('SELECT id FROM users WHERE email = ? AND status = ?', d.email.toLowerCase(), 'active');
    const rc = u && q.get("SELECT * FROM reset_codes WHERE user_id = ? AND used = 0 AND expires_at > datetime('now') ORDER BY id DESC LIMIT 1", u.id);
    if (!rc) throw bad('This code is wrong or has expired. Ask for a new one.');
    const want = Buffer.from(rc.code_hash), got = Buffer.from(sha(u.id + ':' + d.code.trim()));
    if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) {
      q.run('UPDATE reset_codes SET attempts = attempts + 1, used = CASE WHEN attempts + 1 >= 5 THEN 1 ELSE 0 END WHERE id = ?', rc.id);
      throw bad(rc.attempts + 1 >= 5 ? 'Too many wrong codes. Ask for a new one.' : 'This code is wrong or has expired. Ask for a new one.');
    }
    return finishReset(u.id, d.password, rc.channel === 'sms' ? 'SMS code' : 'email code', ip);
  });

  // Signed-in user: set or change the two questions (current password needed)
  r.get('/api/auth/security-questions', requireRole(), ({ user }) => {
    const sa = q.get('SELECT q1, q2, updated_at FROM security_answers WHERE user_id = ?', user.id);
    return { options: SECURITY_QUESTIONS, set: !!sa, q1: sa?.q1 || null, q2: sa?.q2 || null, updated_at: sa?.updated_at || null };
  });
  r.post('/api/auth/security-questions', requireRole(), ({ user, body, ip }) => {
    const d = v(body, { password: ['string', { min: 1, max: 128 }], q1: ['string', { oneOf: SECURITY_QUESTIONS }], q2: ['string', { oneOf: SECURITY_QUESTIONS }],
      a1: ['string', { min: 2, max: 120 }], a2: ['string', { min: 2, max: 120 }] });
    if (d.q1 === d.q2) throw bad('Choose two different questions', { q2: 'same' });
    const me = q.get('SELECT password_hash FROM users WHERE id = ?', user.id);
    if (!verifyPassword(d.password, me.password_hash)) throw bad('Current password is wrong', { password: 'wrong' });
    if (normAnswer(d.a1).length < 2 || normAnswer(d.a2).length < 2) throw bad('Answers must have at least 2 letters or numbers');
    q.run(`INSERT INTO security_answers (user_id, q1, a1_hash, q2, a2_hash) VALUES (?,?,?,?,?)
           ON CONFLICT(user_id) DO UPDATE SET q1 = excluded.q1, a1_hash = excluded.a1_hash, q2 = excluded.q2, a2_hash = excluded.a2_hash, fail_count = 0, locked_until = NULL, updated_at = datetime('now')`,
      user.id, d.q1, hashPassword(normAnswer(d.a1)), d.q2, hashPassword(normAnswer(d.a2)));
    audit(user.id, 'security_questions_set', 'user', user.id, null, ip);
    return { ok: true, message: 'Security questions saved' };
  });
  r.delete('/api/auth/security-questions', requireRole(), ({ user, ip }) => {
    q.run('DELETE FROM security_answers WHERE user_id = ?', user.id);
    audit(user.id, 'security_questions_removed', 'user', user.id, null, ip);
    return { ok: true };
  });

  // Administrator: send the reset link straight to the registered email (and an SMS note), instead of copying it by hand
  r.post('/api/admin/password-resets/:id/send', requireAdmin('resets'), async ({ user, params, req, ip }) => {
    const pr = q.get("SELECT pr.*, u.email, u.name, u.phone FROM password_resets pr JOIN users u ON u.id = pr.user_id WHERE pr.id = ? AND pr.status IN ('requested','link_issued')", params.id);
    if (!pr) throw notFound('Request not found');
    const c = channelStatus();
    if (!c.email) throw bad('Email is not connected (Integrations → Email). Use “Create link” and send it yourself.');
    const token = issueResetToken(pr.id);
    const link = `${baseUrl(req)}/?reset=${token}`;
    const emailed = await sendEmail(pr.email, `${siteName()}: reset your password`, `Hello ${pr.name},\n\nThe administrator has sent you a link to choose a new password:\n${link}\n\nThe link works once and expires in 24 hours. If you did not ask for this, ignore this email.`, pr.user_id, '[password reset link — hidden from the log]');
    let sms = false;
    if (c.sms && pr.phone) sms = await sendSms(pr.phone, `${siteName()}: a password reset link was sent to your registered email (${pr.email.replace(/^(.).*(@.*)$/, '$1***$2')}).`, pr.user_id);
    audit(user.id, 'reset_link_sent', 'user', pr.user_id, { emailed, sms }, ip);
    if (!emailed) throw bad('The email could not be sent. Check Integrations → Email, or use “Create link”.');
    return { ok: true, emailed, sms, message: sms ? 'Reset link emailed; an SMS note was sent too.' : 'Reset link emailed to the registered address.' };
  });

  /* ============ support tickets ============ */
  const member = requireRole('provider', 'ngo');
  r.get('/api/support/categories', () => ({ categories: CATS, sensitive: [...SENSITIVE], email: channelStatus().email }));
  r.post('/api/support/tickets', member, async ({ user, body, ip }) => {
    rateLimit('ticket:' + user.id, 10, 3600e3);
    const d = v(body, { category: ['string', { oneOf: CATS }], subject: ['string', { min: 4, max: 120 }], body: ['string', { min: 10, max: 4000 }] });
    const res = await openTicket({ user, org: user.org_id, source: 'panel', panel: user.role, name: user.name, email: user.email, ...d });
    audit(user.id, 'ticket_create', 'support_ticket', res.id, { category: d.category }, ip);
    return { ...res, message: res.auto_reply ? 'Ticket sent. A help article that may answer it was added to the ticket.' : 'Ticket sent. The administrator will reply.' };
  });
  const ticketOut = (t) => ({ ...t, messages: q.all('SELECT m.id, m.body, m.from_admin, m.automatic, m.created_at, u.name AS author FROM support_messages m LEFT JOIN users u ON u.id = m.author_id WHERE m.ticket_id = ? ORDER BY m.id', t.id) });
  r.get('/api/support/tickets', member, ({ user }) => ({
    tickets: q.all('SELECT * FROM support_tickets WHERE org_id = ? ORDER BY id DESC LIMIT 100', user.org_id).map(ticketOut),
  }));
  r.post('/api/support/tickets/:id/reply', member, ({ user, params, body }) => {
    const t = q.get('SELECT * FROM support_tickets WHERE id = ? AND org_id = ?', params.id, user.org_id);
    if (!t) throw notFound('Ticket not found');
    const d = v(body, { body: ['string', { min: 2, max: 4000 }] });
    q.run('INSERT INTO support_messages (ticket_id, author_id, body) VALUES (?,?,?)', t.id, user.id, d.body);
    q.run("UPDATE support_tickets SET status = CASE WHEN status IN ('solved','closed') THEN 'open' ELSE status END, updated_at = datetime('now') WHERE id = ?", t.id);
    for (const a of admins()) notify({ userId: a.id, kind: 'support', message: `Reply on ticket #${t.id}: ${t.subject}` });
    publish({ all: true }, { type: 'support' });
    return { ok: true };
  });

  // admin inbox
  const SA = requireAdmin('support');
  r.get('/api/admin/support', SA, ({ query }) => {
    const st = ['open', 'in_progress', 'solved', 'closed'].includes(query?.status) ? query.status : null;
    const rows = q.all(`SELECT t.*, o.name AS org_name FROM support_tickets t LEFT JOIN organizations o ON o.id = t.org_id
      ${st ? 'WHERE t.status = ?' : ''} ORDER BY t.status IN ('solved','closed'), t.priority = 'high' DESC, t.id DESC LIMIT 300`, ...(st ? [st] : []));
    const counts = Object.fromEntries(q.all('SELECT status, COUNT(*) AS n FROM support_tickets GROUP BY status').map((x) => [x.status, x.n]));
    return { tickets: rows, counts, email: channelStatus().email };
  });
  r.get('/api/admin/support/:id', SA, ({ params }) => {
    const t = q.get('SELECT t.*, o.name AS org_name FROM support_tickets t LEFT JOIN organizations o ON o.id = t.org_id WHERE t.id = ?', params.id);
    if (!t) throw notFound('Ticket not found');
    return { ticket: ticketOut(t) };
  });
  r.post('/api/admin/support/:id/reply', SA, async ({ user, params, body, ip }) => {
    const t = q.get('SELECT * FROM support_tickets WHERE id = ?', params.id);
    if (!t) throw notFound('Ticket not found');
    const d = v(body, { body: ['string', { optional: true, max: 4000 }], status: ['string', { optional: true, oneOf: ['open', 'in_progress', 'solved', 'closed'] }] });
    if (!d.body && !d.status) throw bad('Write a reply or change the status');
    const mail = channelStatus().email;
    let emailed = false;
    if (d.body) {
      if (mail) emailed = await sendEmail(t.email, `${siteName()}: reply to ticket #${t.id} — ${t.subject}`, `Hello ${t.name || ''},\n\n${d.body}\n\n${d.status === 'solved' ? 'We have marked this ticket as solved. If the problem is still there, reply in the panel and it opens again.' : ''}\n— ${siteName()}`, t.user_id);
      q.run('INSERT INTO support_messages (ticket_id, author_id, from_admin, body, emailed) VALUES (?,?,1,?,?)', t.id, user.id, d.body, emailed ? 1 : 0);
    }
    if (d.status) {
      q.run(`UPDATE support_tickets SET status = ?, updated_at = datetime('now'), solved_at = CASE WHEN ? = 'solved' THEN datetime('now') ELSE solved_at END WHERE id = ?`, d.status, d.status, t.id);
      // solved without a written reply: a short automatic email so the person is not left waiting
      if (d.status === 'solved' && !d.body && mail) emailed = await sendEmail(t.email, `${siteName()}: ticket #${t.id} solved`, `Hello ${t.name || ''},\n\nYour ticket #${t.id} (“${t.subject}”) has been marked as solved. If the problem is still there, reply in the panel and it opens again.\n\n— ${siteName()}`, t.user_id);
    } else q.run("UPDATE support_tickets SET status = CASE WHEN status = 'open' THEN 'in_progress' ELSE status END, updated_at = datetime('now') WHERE id = ?", t.id);
    if (t.user_id) notify({ userId: t.user_id, kind: 'support', message: d.body ? `Reply on your ticket #${t.id}: ${t.subject}` : `Ticket #${t.id} is now ${d.status.replace('_', ' ')}` });
    audit(user.id, 'ticket_reply', 'support_ticket', t.id, { status: d.status || null, emailed }, ip);
    return { ok: true, emailed, message: d.body ? (emailed ? 'Reply saved and emailed' : mail ? 'Reply saved, but the email failed (see Integrations → message log)' : 'Reply saved. Email is not connected, so it shows only in their panel.') : 'Status updated' };
  });

  /* ============ appearance ============ */
  r.get('/api/public/appearance', () => appearance());
  r.patch('/api/admin/appearance', requireAdmin('branding'), ({ user, body, ip }) => {
    const d = v(body, { style: ['string', { optional: true, oneOf: STYLES }], density: ['string', { optional: true, oneOf: DENSITIES }],
      preloader: ['string', { optional: true, oneOf: PRELOADERS }], preloader_mode: ['string', { optional: true, oneOf: ['once', 'always', 'off'] }],
      preloader_speed: ['string', { optional: true, oneOf: ['slow', 'normal', 'fast'] }], preloader_brand: ['bool', { optional: true }] });
    const { brand_name, brand_short, ...cur } = appearance(); // eslint-disable-line no-unused-vars
    const next = { ...cur, ...Object.fromEntries(Object.entries(d).filter(([, x]) => x !== undefined)), updated_at: new Date().toISOString() };
    setBlob('appearance', next);
    audit(user.id, 'appearance_update', 'settings', null, d, ip);
    publish({ all: true }, { type: 'branding' });
    return { appearance: appearance() };
  });
}

// v1.12: twelve styles; each one also picks a page layout (see public/js/preloader.js LAYOUT)
export const STYLES = ['classic', 'premium', 'minimal', 'saffron', 'glass', 'corporate', 'royal', 'neon', 'earth', 'bento', 'compact', 'ocean'];
export const DENSITIES = ['comfortable', 'compact', 'dense'];
export const PRELOADERS = ['leaf', 'bowl', 'cloche', 'pulse', 'arcs', 'dots', 'orbit', 'breath', 'blob', 'bars', 'ripple', 'shimmer'];
export const appearance = () => {
  const a = { style: 'classic', density: 'comfortable', preloader: 'leaf', preloader_mode: 'once', preloader_speed: 'normal', preloader_brand: true, updated_at: null, ...(getBlob('appearance') || {}) };
  if (!PRELOADERS.includes(a.preloader)) a.preloader = 'leaf';
  if (!STYLES.includes(a.style)) a.style = 'classic';
  a.preloader_brand = a.preloader_brand !== false && a.preloader_brand !== 0; // the validator gives 0/1
  // name under the preloader animation (from Logo & branding)
  let site = 'WasteLess AI'; try { site = JSON.parse(q.get("SELECT value FROM settings WHERE key = 'branding'")?.value || '{}').site_name || site; } catch { /* default */ }
  return { ...a, brand_name: site, brand_short: APP_NAME };
};
