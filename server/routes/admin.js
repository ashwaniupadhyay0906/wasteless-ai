// Admin panel API: approvals, organisations, listings oversight, stories, messages, audit log
import { q, tx, audit, notify } from '../db.js';
import { requireAdmin, hashPassword, scopeSql, inScope } from '../lib/auth.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { config } from '../config.js';
import { db } from '../db.js';
import { issueResetToken } from './common.js';
import { allSettings, setSetting, DEFAULT_SETTINGS } from '../settings.js';
import { currentRelease } from './releases.js';
import { recentErrors, startedAt } from '../lib/errors.js';
import { v } from '../lib/validate.js';
import { bad, notFound } from '../lib/http.js';
import { HttpError } from '../lib/http.js';
import { cfg } from '../config-store.js';
import { llmReady } from '../ai/llm.js';
import { pingAI } from '../ml/ai-client.js';
import { launcher, aiLiveStatus } from '../ai-launcher.js';
import { SLA_HOURS } from './v114.js';
import { channelStatus } from '../services/channels.js';
import { sendAnnouncement } from '../lib/announce.js';
import { geoStatus } from '../lib/geoip.js';

const A = requireAdmin;
export const RAW = Symbol('raw');
const ROLES = ['super', 'verifier', 'moderator', 'content', 'analyst', 'country_admin', 'city_admin', 'inspector', 'marketing'];


// v1.11: verifying an organisation that has not uploaded any document needs an explicit "verify anyway" (force)
function needDocument(orgId) {
  const n = q.get("SELECT COUNT(*) AS n FROM org_documents WHERE org_id = ? AND status != 'rejected'", orgId).n;
  if (!n) throw new HttpError(409, 'This organisation has not uploaded any licence or registration document. Verified organisations rank higher in matching, so check a document first.', { no_documents: 'none' });
}
export default function (r) {
  r.get('/api/admin/overview', A(), async ({ query }) => {
    const days = [7, 30, 90, 365].includes(+query?.days) ? +query.days : 30; // v1.14: date range
    const since = `-${days} days`;
    const users = q.all('SELECT role, status, COUNT(*) AS n FROM users GROUP BY role, status');
    const orgs = q.get(`SELECT SUM(kind='provider') AS providers, SUM(kind='partner') AS partners,
                        SUM(verified=0) AS unverified FROM organizations`);
    const listings = q.all('SELECT status, COUNT(*) AS n FROM surplus_listings GROUP BY status');
    const impact = q.get(`SELECT COUNT(*) AS rescues, COALESCE(SUM(meals_delivered),0) AS meals FROM pickup_requests WHERE status='delivered'`);
    const waste = q.get(`SELECT COALESCE(SUM(prepared),0) AS prepared, COALESCE(SUM(wasted),0) AS wasted
                         FROM daily_logs WHERE log_date >= date('now', ?)`, since);
    const deliveries = q.all(`SELECT date(delivered_at) AS date, SUM(meals_delivered) AS meals FROM pickup_requests
                              WHERE status='delivered' AND delivered_at >= datetime('now', ?) GROUP BY date(delivered_at) ORDER BY date`, since);
    const wasteTrend = q.all(`SELECT log_date AS date, SUM(wasted) AS wasted, SUM(prepared) AS prepared FROM daily_logs
                              WHERE log_date >= date('now', ?) GROUP BY log_date ORDER BY log_date`, since);
    const pending = q.get("SELECT COUNT(*) AS n FROM users WHERE status='pending'").n;
    const messages = q.get("SELECT COUNT(*) AS n FROM contact_messages WHERE status='new'").n;
    const stories = q.get("SELECT COUNT(*) AS n FROM stories WHERE status='pending'").n;
    const complaints = q.get("SELECT COUNT(*) AS n FROM complaints WHERE status IN ('open','investigating')").n;
    const documents = q.get("SELECT COUNT(*) AS n FROM org_documents WHERE status = 'pending'").n;
    const resets = q.get("SELECT COUNT(*) AS n FROM password_resets WHERE status = 'requested'").n;
    // v1.14: things about to expire
    const expiring = {
      listings: q.get("SELECT COUNT(*) AS n FROM surplus_listings WHERE status = 'open' AND best_before > datetime('now') AND best_before <= datetime('now','+2 hours')").n,
      documents: q.get("SELECT COUNT(*) AS n FROM org_documents WHERE status = 'approved' AND expires_on IS NOT NULL AND expires_on <= date('now','+30 days')").n,
      overdue_complaints: q.all("SELECT kind, created_at FROM complaints WHERE status IN ('open','investigating')").filter((c) => Date.now() - Date.parse(c.created_at.replace(' ', 'T') + 'Z') > (SLA_HOURS[c.kind] || 72) * 3600e3).length,
    };
    // v1.20: blocks of the reference overview, all from real records
    const prevImpact = q.get(`SELECT COALESCE(SUM(meals_delivered),0) AS meals FROM pickup_requests WHERE status='delivered' AND delivered_at < datetime('now', ?) AND delivered_at >= datetime('now', ?)`, since, `-${days * 2} days`);
    const rangeImpact = q.get(`SELECT COUNT(*) AS rescues, COALESCE(SUM(meals_delivered),0) AS meals FROM pickup_requests WHERE status='delivered' AND delivered_at >= datetime('now', ?)`, since);
    const topOrgs = q.all(`SELECT o.name, COALESCE(SUM(pr.meals_delivered),0) AS meals, COUNT(*) AS pickups FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id JOIN organizations o ON o.id = l.org_id
      WHERE pr.status = 'delivered' AND pr.delivered_at >= datetime('now', ?) GROUP BY o.id ORDER BY meals DESC LIMIT 5`, since);
    const cities = q.all(`SELECT COALESCE(o.city, '—') AS city, COALESCE(SUM(pr.meals_delivered),0) AS meals FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id JOIN organizations o ON o.id = l.org_id
      WHERE pr.status = 'delivered' AND pr.delivered_at >= datetime('now', ?) GROUP BY COALESCE(o.city, '—') ORDER BY meals DESC LIMIT 6`, since);
    const recent = q.all(`SELECT a.action, a.entity, a.created_at, u.name AS user_name FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id
      WHERE a.action NOT IN ('login','logout','login_failed') ORDER BY a.id DESC LIMIT 6`);
    const ch = channelStatus();
    const aiS = await Promise.race([aiLiveStatus().catch(() => null), new Promise((r) => setTimeout(() => r(null), 1500))]);
    const health = { db: true, ai: aiS ? !!aiS.ok : null, email: ch.email, sms: ch.sms, whatsapp: ch.whatsapp,
      last_backup: q.get("SELECT created_at FROM audit_logs WHERE action IN ('backup_download','backup_auto','backup') ORDER BY id DESC LIMIT 1")?.created_at ?? null,
      errors_24h: recentErrors.filter((e) => Date.now() - Date.parse(e.time || 0) < 864e5).length };
    const usersTotal = q.get("SELECT COUNT(*) AS n FROM users WHERE status = 'active'").n;
    return { users, orgs, listings, impact, waste, deliveries, wasteTrend, pending, messages, stories, complaints, documents, resets, expiring, days, version: currentRelease(),
      range_impact: rangeImpact, prev_meals: prevImpact.meals, top_orgs: topOrgs, cities, recent, health, users_total: usersTotal };
  });

  // ---- Users
  r.get('/api/admin/users', A('users'), ({ query, user }) => {
    const where = []; const p = [];
    const sc = scopeSql(user, 'o'); if (sc.sql) { where.push('1=1' + sc.sql); p.push(...sc.params); }
    if (query.status) { where.push('u.status = ?'); p.push(query.status); }
    if (query.role) { where.push('u.role = ?'); p.push(query.role); }
    if (query.q) { where.push('(u.name LIKE ? OR u.email LIKE ? OR o.name LIKE ?)'); p.push(`%${query.q}%`, `%${query.q}%`, `%${query.q}%`); }
    return { users: q.all(`SELECT u.id, u.name, u.email, u.role, u.status, u.created_at, u.last_login_at, u.admin_role, u.org_role, u.totp_enabled, u.locked_until, u.scope_country_id, u.scope_city_id,
                           o.id AS org_id, o.name AS org_name, o.org_type, o.city, o.verified
                           FROM users u LEFT JOIN organizations o ON o.id = u.org_id
                           ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
                           ORDER BY CASE u.status WHEN 'pending' THEN 0 ELSE 1 END, u.id DESC LIMIT 500`, ...p) };
  });
  r.patch('/api/admin/users/:id', A('users'), ({ user, params, body, ip }) => {
    const target = q.get('SELECT * FROM users WHERE id = ?', params.id);
    if (!target || (target.org_id && !inScope(user, target.org_id))) throw notFound('User not found');
    const d = v(body, { status: ['string', { optional: true, oneOf: ['active', 'suspended', 'pending'] }],
      verify_org: ['bool', { optional: true }], force: ['bool', { optional: true }] });
    if (target.id === user.id && d.status && d.status !== 'active') throw bad('You cannot suspend your own account');
    if (d.verify_org && target.org_id && !d.force) needDocument(target.org_id);
    tx(() => {
      if (d.status) q.run('UPDATE users SET status = ? WHERE id = ?', d.status, target.id);
      if (d.status && d.status !== 'active') q.run('DELETE FROM sessions WHERE user_id = ?', target.id); // sign them out everywhere
      if (d.verify_org !== undefined && target.org_id) q.run('UPDATE organizations SET verified = ? WHERE id = ?', d.verify_org, target.org_id);
    });
    if (d.status === 'active' && target.status === 'pending') notify({ userId: target.id, kind: 'approved', message: 'Your account has been approved. Welcome to WasteLess AI!' });
    audit(user.id, 'user_update', 'user', target.id, d, ip);
    return { ok: true };
  });
  r.post('/api/admin/users', A('admins'), ({ user, body, ip }) => {
    const d = v(body, { name: ['string', { min: 2, max: 80 }], email: ['string', { email: true }], password: ['string', { min: 8, max: 128 }],
      admin_role: ['string', { optional: true, oneOf: ROLES, default: 'super' }],
      scope_country_id: ['number', { optional: true, int: true }], scope_city_id: ['number', { optional: true, int: true }] });
    const email = d.email.toLowerCase();
    if (q.get('SELECT id FROM users WHERE email = ?', email)) throw bad('Email already registered', { email: 'duplicate' });
    if (d.admin_role === 'country_admin' && !d.scope_country_id) throw bad('Choose the country this admin manages', { scope_country_id: 'required' });
    if (d.admin_role === 'city_admin' && !d.scope_city_id) throw bad('Choose the city this admin manages', { scope_city_id: 'required' });
    const { id } = q.run("INSERT INTO users (name, email, password_hash, role, admin_role, status, scope_country_id, scope_city_id) VALUES (?,?,?,'admin',?,'active',?,?)", d.name, email, hashPassword(d.password), d.admin_role,
      d.admin_role === 'country_admin' ? d.scope_country_id : null, d.admin_role === 'city_admin' ? d.scope_city_id : null);
    audit(user.id, 'admin_create', 'user', id, { email }, ip);
    return { id };
  });

  // ---- Organisations
  r.get('/api/admin/organizations', A('orgs'), ({ user }) => { const sc = scopeSql(user, 'o'); return {
    organizations: q.all(`SELECT o.*, ci.name AS city_name, co.code AS country_code, (SELECT COUNT(*) FROM users u WHERE u.org_id = o.id) AS users,
                          (SELECT COUNT(*) FROM surplus_listings l WHERE l.org_id = o.id) AS listings,
                          (SELECT COALESCE(SUM(meals_delivered),0) FROM pickup_requests pr WHERE pr.partner_org_id = o.id AND pr.status='delivered') AS meals_received,
                          (SELECT COALESCE(SUM(pr.meals_delivered),0) FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id
                             WHERE l.org_id = o.id AND pr.status='delivered') AS meals_donated
                          FROM organizations o LEFT JOIN cities ci ON ci.id = o.city_id LEFT JOIN countries co ON co.id = ci.country_id
                          WHERE 1=1${sc.sql} ORDER BY o.verified, o.id DESC`, ...sc.params),
  }; });
  r.patch('/api/admin/organizations/:id', A('orgs'), ({ user, params, body, ip }) => {
    const o = q.get('SELECT * FROM organizations WHERE id = ?', params.id);
    if (!o || !inScope(user, o.id)) throw notFound('Organisation not found');
    const d = v(body, { verified: ['bool', {}], force: ['bool', { optional: true }] });
    if (d.verified && !d.force) needDocument(o.id);
    q.run('UPDATE organizations SET verified = ? WHERE id = ?', d.verified, o.id);
    if (d.verified) notify({ orgId: o.id, kind: 'verified', message: 'Your organisation is now verified.' });
    audit(user.id, d.verified ? 'org_verify' : 'org_unverify', 'organization', o.id, null, ip);
    return { ok: true };
  });

  // ---- All listings & pickups
  r.get('/api/admin/listings', A('listings'), ({ query, user }) => { const sc = scopeSql(user, 'o'); return {
    listings: q.all(`SELECT l.*, o.name AS provider_name, o.city,
                     (SELECT po.name FROM pickup_requests pr JOIN organizations po ON po.id = pr.partner_org_id
                      WHERE pr.listing_id = l.id AND pr.status IN ('accepted','picked_up','delivered') LIMIT 1) AS partner_name,
                     (SELECT COUNT(*) FROM pickup_requests pr WHERE pr.listing_id = l.id) AS requests
                     FROM surplus_listings l JOIN organizations o ON o.id = l.org_id
                     WHERE 1=1${sc.sql} ${query.status ? 'AND l.status = ?' : ''} ORDER BY l.id DESC LIMIT 300`, ...sc.params, ...(query.status ? [query.status] : [])),
  }; });

  // admin can stop an unsafe / wrong listing; the kitchen and any NGO already involved are told why
  r.patch('/api/admin/listings/:id', A('listings'), ({ user, params, body, ip }) => {
    const d = v(body, { status: ['string', { oneOf: ['cancelled'] }], reason: ['string', { min: 3, max: 300 }] });
    const l = q.get('SELECT * FROM surplus_listings WHERE id = ?', params.id);
    if (!l || !inScope(user, l.org_id)) throw notFound('Listing not found');
    if (!['open', 'reserved'].includes(l.status)) throw bad('Only open or reserved listings can be cancelled');
    tx(() => {
      q.run("UPDATE surplus_listings SET status = 'cancelled' WHERE id = ?", l.id);
      notify({ orgId: l.org_id, kind: 'listing_cancelled', message: `An administrator cancelled "${l.title}": ${d.reason}` });
      for (const pr of q.all("SELECT * FROM pickup_requests WHERE listing_id = ? AND status IN ('requested','accepted')", l.id)) {
        q.run("UPDATE pickup_requests SET status = 'cancelled' WHERE id = ?", pr.id);
        notify({ orgId: pr.partner_org_id, kind: 'listing_cancelled', message: `"${l.title}" was cancelled by an administrator: ${d.reason}` });
      }
    });
    audit(user.id, 'listing_cancel_admin', 'listing', l.id, { reason: d.reason }, ip);
    return { ok: true };
  });

  // ---- Stories moderation
  r.get('/api/admin/stories', A('stories'), () => ({
    stories: q.all(`SELECT s.*, o.name AS org_name, u.name AS author FROM stories s
                    LEFT JOIN organizations o ON o.id = s.org_id LEFT JOIN users u ON u.id = s.author_id ORDER BY s.id DESC`),
  }));
  r.post('/api/admin/stories', A('stories'), ({ user, body, ip }) => {
    const d = v(body, { title: ['string', { min: 5, max: 120 }], body: ['string', { min: 20, max: 2000 }] });
    const { id } = q.run("INSERT INTO stories (title, body, author_id, status) VALUES (?,?,?,'published')", d.title, d.body, user.id);
    audit(user.id, 'story_create', 'story', id, null, ip);
    return { id };
  });
  r.patch('/api/admin/stories/:id', A('stories'), ({ user, params, body, ip }) => {
    const d = v(body, { status: ['string', { oneOf: ['published', 'rejected', 'pending'] }], review_note: ['string', { optional: true, max: 400 }] });
    const s = q.get('SELECT * FROM stories WHERE id = ?', params.id);
    if (!s) throw notFound('Story not found');
    if (d.status === 'rejected' && !d.review_note) throw bad('Write a short note so the organisation knows what to change', { review_note: 'required' });
    q.run('UPDATE stories SET status = ?, review_note = ? WHERE id = ?', d.status, d.review_note ?? null, s.id);
    if (s.org_id && d.status !== 'pending') notify({ orgId: s.org_id, kind: 'story', message: d.status === 'published' ? `Your story "${s.title}" is published.` : `Your story "${s.title}" was not published: ${d.review_note}` });
    audit(user.id, 'story_' + d.status, 'story', s.id, null, ip);
    return { ok: true };
  });

  // DELETE /api/admin/stories/:id → moved to the trash (routes/trash.js)

  // ---- Contact messages
  r.get('/api/admin/messages', A('messages'), () => ({ messages: q.all('SELECT * FROM contact_messages ORDER BY id DESC LIMIT 300') }));
  r.patch('/api/admin/messages/:id', A('messages'), ({ params, body }) => {
    const d = v(body, { status: ['string', { oneOf: ['new', 'read', 'resolved'] }] });
    const { changes } = q.run('UPDATE contact_messages SET status = ? WHERE id = ?', d.status, params.id);
    if (!changes) throw notFound('Message not found');
    return { ok: true };
  });

  // DELETE /api/admin/messages/:id → moved to the trash (routes/trash.js)

  // ---- Audit log
  r.get('/api/admin/audit', A('audit'), ({ query }) => ({
    logs: q.all(`SELECT a.*, u.name AS user_name, u.role FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id
                 ${query.action ? 'WHERE a.action = ?' : ''} ORDER BY a.id DESC LIMIT 300`, ...(query.action ? [query.action] : [])),
  }));

  // ---- admin roles
  r.patch('/api/admin/admins/:id', A('admins'), ({ user, params, body, ip }) => {
    const t = q.get("SELECT * FROM users WHERE id = ? AND role = 'admin'", params.id);
    if (!t) throw notFound('Administrator not found');
    const d = v(body, { admin_role: ['string', { oneOf: ROLES }], scope_country_id: ['number', { optional: true, int: true }], scope_city_id: ['number', { optional: true, int: true }] });
    if (t.id === user.id && d.admin_role !== 'super') throw bad('You cannot remove your own super admin role');
    if (d.admin_role === 'country_admin' && !d.scope_country_id && !t.scope_country_id) throw bad('Choose the country this admin manages', { scope_country_id: 'required' });
    if (d.admin_role === 'city_admin' && !d.scope_city_id && !t.scope_city_id) throw bad('Choose the city this admin manages', { scope_city_id: 'required' });
    q.run('UPDATE users SET admin_role = ?, scope_country_id = ?, scope_city_id = ? WHERE id = ?', d.admin_role,
      d.admin_role === 'country_admin' ? (d.scope_country_id ?? t.scope_country_id) : null, d.admin_role === 'city_admin' ? (d.scope_city_id ?? t.scope_city_id) : null, t.id);
    audit(user.id, 'admin_role_change', 'user', t.id, d, ip);
    return { ok: true };
  });

  // ---- complaints & food safety incidents
  r.get('/api/admin/complaints', A('complaints'), ({ user }) => { const sc = scopeSql(user, 'ao'); return {
    complaints: q.all(`SELECT c.*, fo.name AS from_name, ao.name AS against_name, u.name AS author, l.title AS listing_title, asg.name AS assignee_name
                       FROM complaints c LEFT JOIN organizations fo ON fo.id = c.from_org_id LEFT JOIN organizations ao ON ao.id = c.against_org_id
                       LEFT JOIN users u ON u.id = c.created_by LEFT JOIN users asg ON asg.id = c.assigned_to LEFT JOIN pickup_requests pr ON pr.id = c.request_id
                       LEFT JOIN surplus_listings l ON l.id = pr.listing_id
                       WHERE 1=1${sc.sql.replace('ao.city_id', 'COALESCE(ao.city_id, fo.city_id)')}
                       ORDER BY CASE c.status WHEN 'open' THEN 0 WHEN 'investigating' THEN 1 ELSE 2 END, c.id DESC LIMIT 300`, ...sc.params),
    counts: q.all(`SELECT ao.name, COUNT(*) AS n FROM complaints c JOIN organizations ao ON ao.id = c.against_org_id WHERE 1=1${sc.sql} GROUP BY ao.id HAVING n > 1 ORDER BY n DESC`, ...sc.params),
  }; });
  r.patch('/api/admin/complaints/:id', A('complaints'), ({ user, params, body, ip }) => {
    const c = q.get('SELECT * FROM complaints WHERE id = ?', params.id);
    if (!c) throw notFound('Complaint not found');
    const d = v(body, { status: ['string', { oneOf: ['open', 'investigating', 'resolved', 'dismissed'] }], resolution: ['string', { optional: true, max: 1000 }] });
    if (['resolved', 'dismissed'].includes(d.status) && !d.resolution) throw bad('Write what was decided', { resolution: 'required' });
    q.run(`UPDATE complaints SET status = ?, resolution = COALESCE(?, resolution), resolved_at = CASE WHEN ? IN ('resolved','dismissed') THEN datetime('now') END WHERE id = ?`,
      d.status, d.resolution ?? null, d.status, c.id);
    if (c.from_org_id && d.resolution) notify({ orgId: c.from_org_id, kind: 'complaint_update', message: `Your complaint is ${d.status}: ${d.resolution}` });
    audit(user.id, 'complaint_' + d.status, 'complaint', c.id, null, ip);
    return { ok: true };
  });

  // ---- verification documents
  r.get('/api/admin/documents', A('documents'), ({ user }) => { const sc = scopeSql(user, 'o'); return {
    documents: q.all(`SELECT d.*, m.path, m.filename, m.mime, o.name AS org_name, o.org_type, o.verified FROM org_documents d
                      JOIN media m ON m.id = d.media_id JOIN organizations o ON o.id = d.org_id WHERE 1=1${sc.sql}
                      ORDER BY d.status = 'pending' DESC, d.id DESC LIMIT 300`, ...sc.params),
  }; });
  r.patch('/api/admin/documents/:id', A('documents'), ({ user, params, body, ip }) => {
    const doc = q.get('SELECT * FROM org_documents WHERE id = ?', params.id);
    if (!doc) throw notFound('Document not found');
    const d = v(body, { status: ['string', { oneOf: ['approved', 'rejected'] }], review_note: ['string', { optional: true, max: 300 }] });
    if (d.status === 'rejected' && !d.review_note) throw bad('Say why the document was rejected', { review_note: 'required' });
    tx(() => {
      q.run('UPDATE org_documents SET status = ?, review_note = ? WHERE id = ?', d.status, d.review_note ?? null, doc.id);
      if (d.status === 'approved') q.run('UPDATE organizations SET verified = 1 WHERE id = ?', doc.org_id);
    });
    notify({ orgId: doc.org_id, kind: 'document_review', message: d.status === 'approved' ? `Your ${doc.doc_type} was approved — your organisation is verified.` : `Your ${doc.doc_type} was rejected: ${d.review_note}` });
    audit(user.id, 'document_' + d.status, 'org_document', doc.id, null, ip);
    return { ok: true };
  });
  // documents are served only to admins (and the owning organisation through /api/documents/:id/file)
  r.get('/api/files/:id', A('documents'), ({ params, res }) => {
    const m = q.get('SELECT * FROM media WHERE id = ?', params.id);
    if (!m) throw notFound('File not found');
    const file = path.join(m.purpose === 'document' ? config.documentDir : config.uploadDir, path.basename(m.path));
    if (!fs.existsSync(file)) throw notFound('File missing on disk');
    res.writeHead(200, { 'Content-Type': m.mime, 'Content-Disposition': `inline; filename="${m.filename.replace(/[^\w.-]/g, '_')}"`, 'X-Content-Type-Options': 'nosniff' });
    fs.createReadStream(file).pipe(res);
    return RAW;
  });

  // ---- password reset requests
  r.get('/api/admin/password-resets', A('resets'), () => ({
    resets: q.all(`SELECT pr.id, pr.status, pr.created_at, pr.expires_at, u.name, u.email, u.role FROM password_resets pr
                   JOIN users u ON u.id = pr.user_id ORDER BY pr.status = 'requested' DESC, pr.id DESC LIMIT 200`),
  }));
  r.post('/api/admin/password-resets/:id/issue', A('resets'), ({ user, params, req, ip }) => {
    const pr = q.get("SELECT * FROM password_resets WHERE id = ? AND status IN ('requested','link_issued')", params.id);
    if (!pr) throw notFound('Request not found');
    const token = issueResetToken(pr.id);
    const base = config.publicUrl || `http://${req.headers.host}`;
    audit(user.id, 'reset_link_issued', 'user', pr.user_id, null, ip);
    return { link: `${base}/?reset=${token}`, expires_in_hours: 24 };
  });

  // ---- announcements
  r.get('/api/admin/announcements', A('announcements'), () => ({
    announcements: q.all('SELECT a.*, u.name AS sender FROM announcements a LEFT JOIN users u ON u.id = a.sent_by ORDER BY a.id DESC LIMIT 100'),
  }));
  r.post('/api/admin/announcements', A('announcements'), ({ user, body, ip }) => {
    const d = v(body, { audience: ['string', { oneOf: ['all', 'provider', 'ngo'] }], message: ['string', { min: 5, max: 500 }],
      title: ['string', { optional: true, max: 100 }], scheduled_at: ['string', { optional: true, max: 20 }] });
    // v1.21: channels limit outside delivery (the bell list always gets it); scheduled_at sends later from the minute job
    const channels = Array.isArray(body.channels) ? [...new Set(body.channels.filter((c) => ['push', 'email', 'sms', 'whatsapp', 'telegram'].includes(c)))] : [];
    let when = null;
    if (d.scheduled_at) {
      when = d.scheduled_at.replace('T', ' ').slice(0, 16);
      if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(when)) throw bad('Pick a date and time', { scheduled_at: 'invalid' });
      if (Date.parse(when.replace(' ', 'T') + 'Z') <= Date.now()) when = null; // a time already past sends now
      else when += ':00';
    }
    const { id } = q.run('INSERT INTO announcements (audience, message, sent_by, recipients, title, channels, scheduled_at, status) VALUES (?,?,?,?,?,?,?,?)',
      d.audience, d.message, user.id, 0, d.title || null, channels.length ? channels.join(',') : null, when, when ? 'scheduled' : 'sending');
    const a = q.get('SELECT * FROM announcements WHERE id = ?', id);
    const recipients = when ? 0 : sendAnnouncement(a);
    audit(user.id, when ? 'announcement_schedule' : 'announcement', 'announcement', id, { audience: d.audience, recipients, channels, scheduled_at: when }, ip);
    return { id, recipients, scheduled_at: when };
  });

  // ---- reports
  r.get('/api/admin/reports', A('reports'), ({ query }) => {
    const ok = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
    const from = ok(query.from) ? query.from : new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10);
    const to = ok(query.to) ? query.to : new Date().toISOString().slice(0, 10);
    const dw = "pr.status = 'delivered' AND date(pr.delivered_at) BETWEEN ? AND ?";
    return {
      from, to,
      byCity: q.all(`SELECT po.city, COUNT(*) AS rescues, SUM(pr.meals_delivered) AS meals FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id
                     JOIN organizations po ON po.id = l.org_id WHERE ${dw} GROUP BY po.city ORDER BY meals DESC`, from, to),
      byMonth: q.all(`SELECT strftime('%Y-%m', pr.delivered_at) AS month, COUNT(*) AS rescues, SUM(pr.meals_delivered) AS meals FROM pickup_requests pr WHERE ${dw} GROUP BY 1 ORDER BY 1`, from, to),
      topProviders: q.all(`SELECT po.name, po.city, COUNT(*) AS rescues, SUM(pr.meals_delivered) AS meals FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id
                           JOIN organizations po ON po.id = l.org_id WHERE ${dw} GROUP BY po.id ORDER BY meals DESC LIMIT 10`, from, to),
      topPartners: q.all(`SELECT o.name, o.city, COUNT(*) AS rescues, SUM(pr.meals_delivered) AS meals FROM pickup_requests pr JOIN organizations o ON o.id = pr.partner_org_id
                          WHERE ${dw} GROUP BY o.id ORDER BY meals DESC LIMIT 10`, from, to),
      waste: q.all(`SELECT o.name, SUM(d.prepared) AS prepared, SUM(d.wasted) AS wasted FROM daily_logs d JOIN organizations o ON o.id = d.org_id
                    WHERE d.log_date BETWEEN ? AND ? GROUP BY o.id ORDER BY wasted DESC`, from, to),
      listings: q.all('SELECT status, COUNT(*) AS n FROM surplus_listings WHERE date(created_at) BETWEEN ? AND ? GROUP BY status', from, to),
    };
  });

  // ---- live map
  r.get('/api/admin/map', A('map'), ({ user }) => { const sc = scopeSql(user, 'o'); return {
    organizations: q.all(`SELECT o.id, o.name, o.kind, o.org_type, o.city, o.lat, o.lng, o.verified, o.capacity_meals FROM organizations o WHERE o.lat IS NOT NULL AND o.lng IS NOT NULL${sc.sql}`, ...sc.params),
    listings: q.all(`SELECT l.id, l.title, l.meals_estimate, l.status, l.best_before, l.grade, o.lat, o.lng, o.name AS provider_name
                     FROM surplus_listings l JOIN organizations o ON o.id = l.org_id WHERE l.status IN ('open','reserved','picked_up') AND o.lat IS NOT NULL${sc.sql}`, ...sc.params),
    hotspots: q.all('SELECT * FROM hotspots WHERE active = 1'),
    fridges: q.all('SELECT * FROM fridges'),
    emergencies: q.all("SELECT * FROM emergencies WHERE status = 'active' AND lat IS NOT NULL"),
    unlocated: q.get(`SELECT COUNT(*) AS n FROM organizations o WHERE (o.lat IS NULL OR o.lng IS NULL)${sc.sql}`, ...sc.params).n,
  }; });

  // ---- platform settings
  r.get('/api/admin/settings', A('settings'), () => ({ settings: allSettings(), defaults: DEFAULT_SETTINGS }));
  r.patch('/api/admin/settings/:key', A('settings'), ({ user, params, body, ip }) => {
    if (!DEFAULT_SETTINGS[params.key]) throw notFound('Unknown settings group');
    const def = DEFAULT_SETTINGS[params.key], clean = {};
    for (const [k, val] of Object.entries(body || {})) {
      if (!(k in def)) throw bad(`Unknown setting "${k}"`);
      if (typeof def[k] === 'boolean') clean[k] = val === true || val === 'true';
      else { const n = Number(val); if (!Number.isFinite(n) || n < 0 || n > 10000) throw bad(`"${k}" must be a number between 0 and 10000`, { [k]: 'invalid' }); clean[k] = n; }
    }
    if (params.key === 'matching' && clean.radius_km !== undefined && clean.radius_km < 1) throw bad('Radius must be at least 1 km', { radius_km: 'too small' });
    const saved = setSetting(params.key, clean);
    audit(user.id, 'settings_update', 'settings', null, { key: params.key, ...clean }, ip);
    return { settings: saved };
  });

  // ---- system health & backup
  // v1.06: what is connected and what still needs setting up, with where to fix it
  r.get('/api/admin/setup-check', requireAdmin(), async () => {
    const ai = await aiLiveStatus();
    const em = cfg('email'), sms = cfg('sms'), wa = cfg('whatsapp');
    const https = /^https:\/\//.test(config.publicUrl || '');
    const checks = [
      { key: 'ai_service', ok: !!ai.ok, need: true, page: 'ml', starting: ai.starting,
        fix: ai.ok ? '' : ai.starting ? 'Starting… the first start can take a minute. This page checks again by itself.' : launcher.state === 'no_python' ? 'Install Python 3.10+, then run  npm run setup-ai  and restart' : launcher.state === 'no_packages' ? 'Run  npm run setup-ai  once, then restart' : 'Restart with  npm start  (the AI service starts with it)' },
      { key: 'email', ok: !!(em.host && em.from), need: true, page: 'integrations', fix: 'Add SMTP details, for example Gmail with an app password' },
      { key: 'assistant_ai', ok: llmReady(), need: false, page: 'integrations', fix: 'For smarter answers. The built-in assistant already works.' },
      { key: 'sms', ok: !!(sms.provider && sms.provider !== 'none'), need: false, page: 'integrations', fix: 'Choose an SMS provider for text alerts' },
      { key: 'whatsapp', ok: !!(wa.phone_number_id && wa.access_token), need: false, page: 'integrations', fix: 'Add WhatsApp Cloud API details' },
      // v1.24: city / country next to sign-ins
      (() => { const g = geoStatus(); return { key: 'login_places', ok: !!(g.database || g.headers), need: false, page: 'securitycenter', fix: 'To show the city of each sign-in, put a free IP-to-city file (DB-IP “IP to City Lite”, .mmdb) at data/geoip-city.mmdb, or set GEO_HEADERS=on when the site runs behind Cloudflare, Vercel or CloudFront.' }; })(),
      // v1.09: Remove text on slide photos (optional)
      (() => {
        const it = ai.info?.image_tools || {};
        const fix = !ai.ok ? 'Needs the AI service (first line of this list)'
          : !it.opencv ? 'Run  npm run setup-ai  once, then restart (installs OpenCV)'
          : !it.tesseract ? 'Works: draw boxes by hand. For "Find text automatically" install Tesseract OCR on this computer, then restart.' : '';
        return { key: 'photo_text', ok: !!(ai.ok && it.opencv), note: !!(ai.ok && it.opencv && !it.tesseract), need: false, page: 'cms', fix };
      })(),
      { key: 'domain', ok: config.isProd && https, need: config.isProd, page: 'system', fix: config.isProd ? 'Set PUBLIC_URL to your https:// address in .env' : 'Running on this computer. README has the steps to go live.' },
    ];
    return { checks, ready: checks.filter((c) => c.ok).length, total: checks.length, missing_required: checks.filter((c) => c.need && !c.ok).length };
  });

  r.get('/api/admin/system', A('system'), () => {
    const tables = q.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .map((t) => ({ table: t.name, rows: q.get(`SELECT COUNT(*) AS n FROM "${t.name}"`).n }));
    let dbSize = 0; try { dbSize = fs.statSync(config.dbFile).size; } catch {}
    let uploads = 0; try { uploads = fs.readdirSync(config.uploadDir).reduce((a, f) => a + fs.statSync(path.join(config.uploadDir, f)).size, 0); } catch {}
    return { version: currentRelease(), node: process.version, platform: `${os.type()} ${os.release()}`, started_at: startedAt,
      uptime_s: Math.round(process.uptime()), memory_mb: Math.round(process.memoryUsage().rss / 1048576),
      db_bytes: dbSize, uploads_bytes: uploads, tables, errors: recentErrors.slice(-50).reverse(),
      last_backup: q.get("SELECT created_at FROM audit_logs WHERE action = 'backup_download' ORDER BY id DESC LIMIT 1")?.created_at ?? null };
  });
  r.get('/api/admin/system/backup', A('system'), ({ user, res, ip }) => {
    const tmp = path.join(os.tmpdir(), `wasteless-backup-${Date.now()}.db`);
    db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    audit(user.id, 'backup_download', 'system', null, null, ip);
    const name = `wasteless-backup-${new Date().toISOString().slice(0, 10)}.db`;
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${name}"`, 'Content-Length': fs.statSync(tmp).size });
    fs.createReadStream(tmp).on('close', () => fs.rmSync(tmp, { force: true })).pipe(res);
    return RAW;
  });
}
