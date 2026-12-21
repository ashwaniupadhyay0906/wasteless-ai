// WAI v1.14: the remaining panel features from the screenshot review.
// Kitchen: start checklist, listing photo, weekly email report. NGO: recall acknowledgement, container reminders.
// Admin: plan prices, backup restore, complaint assignment + SLA, document expiry. All panels: staff roles, single notifications read.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { q, audit, notify } from '../db.js';
import { requireRole, requireAdmin, requireManager } from '../lib/auth.js';
import { v } from '../lib/validate.js';
import { bad, notFound, forbidden } from '../lib/http.js';
import { RAW } from './admin.js';
import { channelStatus, sendEmail } from '../services/channels.js';
import { getBlob, setBlob, setCfg } from '../config-store.js';
import { config } from '../config.js';
import { runBackup } from './ops.js';
import { appendLedger } from '../services/ledger.js';

const PROV = requireRole('provider');
const NGO = requireRole('ngo');
const MEMBER = requireRole('provider', 'ngo');
const privDir = (sub) => { const d = path.join(config.documentDir, sub); fs.mkdirSync(d, { recursive: true }); return d; };
const siteName = () => { try { return JSON.parse(q.get("SELECT value FROM settings WHERE key = 'branding'")?.value || '{}').site_name || 'WasteLess AI'; } catch { return 'WasteLess AI'; } };
// complaint answer times (hours): food safety first
export const SLA_HOURS = { food_safety: 24, no_show: 72, late: 72, behaviour: 72, other: 120 };

/* ---------------- weekly email report (kitchens that switched it on) ---------------- */
export async function weeklyReports(force = false) {
  const wk = new Date().toISOString().slice(0, 10);
  const now = new Date();
  if (!force && (now.getDay() !== 1 || now.getHours() < 8 || getBlob('weekly_report_last') === wk)) return 0;
  if (!channelStatus().email) return 0;
  setBlob('weekly_report_last', wk);
  let n = 0;
  for (const o of q.all("SELECT id, name FROM organizations WHERE kind = 'provider' AND weekly_report = 1")) {
    const w = q.get("SELECT COALESCE(SUM(prepared),0) AS p, COALESCE(SUM(sold),0) AS s, COALESCE(SUM(wasted),0) AS w, COUNT(DISTINCT log_date) AS days FROM daily_logs WHERE org_id = ? AND log_date BETWEEN date('now','-7 days') AND date('now','-1 days')", o.id);
    const prev = q.get("SELECT COALESCE(SUM(prepared),0) AS p, COALESCE(SUM(wasted),0) AS w FROM daily_logs WHERE org_id = ? AND log_date BETWEEN date('now','-14 days') AND date('now','-8 days')", o.id);
    const don = q.get("SELECT COUNT(*) AS n, COALESCE(SUM(pr.meals_delivered),0) AS meals FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id WHERE l.org_id = ? AND pr.status = 'delivered' AND pr.delivered_at >= datetime('now','-7 days')", o.id);
    const top = q.all("SELECT fi.name, SUM(dl.wasted) AS w FROM daily_logs dl JOIN food_items fi ON fi.id = dl.item_id WHERE dl.org_id = ? AND dl.log_date >= date('now','-7 days') GROUP BY fi.id HAVING w > 0 ORDER BY w DESC LIMIT 3", o.id);
    if (!w.days && !don.n) continue; // nothing recorded this week: no empty email
    const rate = w.p ? (w.w / w.p) * 100 : null, prate = prev.p ? (prev.w / prev.p) * 100 : null;
    const lines = [
      `Weekly report for ${o.name} (last 7 days)`, '',
      `Days logged: ${w.days}`,
      `Prepared: ${Math.round(w.p)} · Sold: ${Math.round(w.s)} · Wasted: ${Math.round(w.w)}`,
      rate === null ? 'Waste rate: no logs' : `Waste rate: ${rate.toFixed(1)}%${prate !== null ? ` (week before: ${prate.toFixed(1)}%)` : ''}`,
      `Food donated: ${don.n} pickup(s), ${don.meals} meals delivered`,
      top.length ? `Most wasted: ${top.map((x) => `${x.name} (${Math.round(x.w)})`).join(', ')}` : '',
      '', 'Open the panel for charts and the forecast. You can switch this email off in Reports.',
    ].filter((x) => x !== '');
    for (const m of q.all("SELECT id, email FROM users WHERE org_id = ? AND status = 'active' AND (org_role IS NULL OR org_role = 'manager')", o.id)) {
      if (await sendEmail(m.email, `${siteName()}: weekly report — ${o.name}`, lines.join('\n'), m.id)) n++;
    }
  }
  return n;
}

export default function (r) {
  /* ============ kitchen: start checklist ============ */
  r.get('/api/provider/checklist', PROV, ({ user }) => {
    const o = q.get('SELECT lat, lng, verified FROM organizations WHERE id = ?', user.org_id);
    const has = (sql) => !!q.get(sql, user.org_id);
    const steps = [
      { key: 'location', label: 'Add your location', done: o.lat !== null && o.lng !== null, href: '#profile' },
      { key: 'menu', label: 'Add your menu items', done: has('SELECT id FROM food_items WHERE org_id = ? LIMIT 1'), href: '#items' },
      { key: 'log', label: 'Record your first daily food log', done: has('SELECT id FROM daily_logs WHERE org_id = ? LIMIT 1'), href: '#log' },
      { key: 'listing', label: 'List extra food for NGOs', done: has('SELECT id FROM surplus_listings WHERE org_id = ? LIMIT 1'), href: '#listings' },
      { key: 'document', label: 'Upload a licence or registration document', done: has("SELECT id FROM org_documents WHERE org_id = ? AND status != 'rejected' LIMIT 1"), href: '#support' },
    ];
    return { steps, done: steps.filter((s) => s.done).length };
  });

  /* ============ kitchen: listing photo ============ */
  r.post('/api/provider/listings/:id/photo', PROV, ({ user, params, body }) => {
    const l = q.get('SELECT id FROM surplus_listings WHERE id = ? AND org_id = ?', params.id, user.org_id);
    if (!l) throw notFound('Listing not found');
    const m = /^data:image\/(jpeg|jpg|png|webp);base64,(.+)$/.exec(String(body.photo || ''));
    if (!m) throw bad('The photo must be a JPEG, PNG or WebP image', { photo: 'invalid' });
    const buf = Buffer.from(m[2], 'base64');
    if (buf.length > 3e6) throw bad('Photo is too large (max 3 MB)', { photo: 'too large' });
    const name = `${l.id}-${crypto.randomBytes(6).toString('hex')}.${m[1] === 'jpg' ? 'jpeg' : m[1]}`;
    const old = q.get('SELECT photo FROM surplus_listings WHERE id = ?', l.id)?.photo;
    fs.writeFileSync(path.join(privDir('listing'), name), buf);
    q.run('UPDATE surplus_listings SET photo = ? WHERE id = ?', name, l.id);
    if (old) fs.rmSync(path.join(privDir('listing'), old), { force: true });
    return { ok: true };
  });
  // the kitchen, any NGO (to judge the food before asking) and admins may see it
  r.get('/api/listings/:id/photo', requireRole(), ({ user, params, res }) => {
    const l = q.get('SELECT org_id, photo FROM surplus_listings WHERE id = ?', params.id);
    if (!l?.photo) throw notFound('No photo for this listing');
    if (!(user.role === 'admin' || user.role === 'ngo' || l.org_id === user.org_id)) throw forbidden('Not allowed');
    const f = path.join(privDir('listing'), path.basename(l.photo));
    if (!fs.existsSync(f)) throw notFound('No photo for this listing');
    res.writeHead(200, { 'Content-Type': /\.png$/.test(f) ? 'image/png' : /\.webp$/.test(f) ? 'image/webp' : 'image/jpeg', 'Cache-Control': 'private, max-age=300' });
    fs.createReadStream(f).pipe(res); return RAW;
  });

  /* ============ kitchen: impact certificate with a QR that anyone can check ============ */
  // The figures are written to the tamper-evident ledger once; the same code is reused until they change.
  r.post('/api/provider/certificate', PROV, ({ user }) => {
    const m = q.get("SELECT COUNT(*) AS rescues, COALESCE(SUM(pr.meals_delivered),0) AS meals, COUNT(DISTINCT pr.partner_org_id) AS partners FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id WHERE l.org_id = ? AND pr.status = 'delivered'", user.org_id);
    if (!m.meals) throw bad('The certificate is issued once your first donation is delivered');
    const key = `cert_org_${user.org_id}`, old = getBlob(key);
    if (old && old.meals === m.meals && old.rescues === m.rescues) return { hash: old.hash, issued: old.at };
    const at = new Date().toISOString().slice(0, 10);
    const hash = appendLedger('impact_certificate', user.org_id, { org: user.org_name, meals: m.meals, rescues: m.rescues, partners: m.partners });
    setBlob(key, { meals: m.meals, rescues: m.rescues, hash, at });
    return { hash, issued: at };
  });

  /* ============ kitchen: weekly email report switch ============ */
  r.get('/api/org/weekly-report', PROV, ({ user }) => ({ on: !!q.get('SELECT weekly_report FROM organizations WHERE id = ?', user.org_id)?.weekly_report, email: channelStatus().email }));
  r.post('/api/org/weekly-report', PROV, requireManager, ({ user, body, ip }) => {
    const d = v(body, { on: ['bool', {}] });
    q.run('UPDATE organizations SET weekly_report = ? WHERE id = ?', d.on ? 1 : 0, user.org_id);
    audit(user.id, 'weekly_report_' + (d.on ? 'on' : 'off'), 'organization', user.org_id, null, ip);
    return { on: !!d.on };
  });

  /* ============ NGO: recall acknowledgement ============ */
  r.post('/api/ngo/recalls/:id/ack', NGO, ({ user, params, body, ip }) => {
    const rc = q.get('SELECT id, org_id, reason, affected FROM recalls WHERE id = ?', params.id);
    const reached = rc && JSON.parse(rc.affected || '[]').some((a) => a.partner_org_id === user.org_id);
    if (!reached) throw notFound('Recall not found');
    const d = v(body, { note: ['string', { optional: true, max: 300 }] });
    q.run('INSERT OR IGNORE INTO recall_acks (recall_id, org_id, user_id, note) VALUES (?,?,?,?)', rc.id, user.org_id, user.id, d.note ?? null);
    notify({ orgId: rc.org_id, kind: 'recall', message: `${user.org_name} confirmed they stopped serving the recalled food (${rc.reason}).` });
    audit(user.id, 'recall_ack', 'recall', rc.id, null, ip);
    return { ok: true };
  });
  r.get('/api/recall-acks', MEMBER, ({ user }) => ({
    acks: user.role === 'ngo'
      ? q.all('SELECT recall_id, acked_at FROM recall_acks WHERE org_id = ?', user.org_id)
      : q.all('SELECT a.recall_id, a.acked_at, o.name AS org_name, a.note FROM recall_acks a JOIN recalls r ON r.id = a.recall_id JOIN organizations o ON o.id = a.org_id WHERE r.org_id = ?', user.org_id),
  }));

  /* ============ containers: reminder to the NGO holding them ============ */
  r.post('/api/containers/:id/remind', PROV, requireManager, ({ user, params }) => {
    const c = q.get("SELECT * FROM containers WHERE id = ? AND org_id = ? AND status = 'out' AND holder_org_id IS NOT NULL", params.id, user.org_id);
    if (!c) throw notFound('Container not found');
    const last = getBlob(`cont_remind_${c.id}`);
    if (last && Date.now() - Date.parse(last) < 24 * 3600e3) throw bad('A reminder was already sent in the last 24 hours');
    notify({ orgId: c.holder_org_id, kind: 'container', message: `Please return container ${c.code} to ${user.org_name}. Mark it returned in Containers.` });
    setBlob(`cont_remind_${c.id}`, new Date().toISOString());
    return { ok: true };
  });

  /* ============ staff: role change (manager / staff) ============ */
  r.post('/api/org/staff/:id/role', MEMBER, requireManager, ({ user, params, body, ip }) => {
    const s = q.get('SELECT id, org_role FROM users WHERE id = ? AND org_id = ?', params.id, user.org_id);
    if (!s) throw notFound('Staff member not found');
    if (s.id === user.id) throw bad('You cannot change your own role');
    const d = v(body, { org_role: ['string', { oneOf: ['manager', 'staff'] }] });
    if (s.org_role === 'manager' && d.org_role === 'staff' && q.get("SELECT COUNT(*) AS n FROM users WHERE org_id = ? AND org_role = 'manager' AND status = 'active'", user.org_id).n <= 1) throw bad('Keep at least one manager');
    q.run('UPDATE users SET org_role = ? WHERE id = ?', d.org_role, s.id);
    audit(user.id, 'staff_role', 'user', s.id, { org_role: d.org_role }, ip);
    return { ok: true };
  });

  /* ============ admin: plan prices (monthly, in rupees; payments activate a plan for 30 days) ============ */
  r.post('/api/admin/plans', requireAdmin('settings'), ({ user, body, ip }) => {
    if (!Array.isArray(body.plans) || !body.plans.length || body.plans.length > 6) throw bad('Give between 1 and 6 plans');
    const ids = new Set();
    const plans = body.plans.map((p, i) => {
      const d = v(p, { id: ['string', { min: 2, max: 20 }], name: ['string', { min: 2, max: 40 }], amount: ['number', { min: 0, max: 1e7 }], features: ['string', { optional: true, max: 400 }] });
      const id = d.id.toLowerCase().replace(/[^a-z0-9_-]/g, '');
      if (!id || ids.has(id)) throw bad(`Plan ${i + 1}: the short code must be unique`);
      ids.add(id);
      // v1.19: optional limits shown on the organisation's Usage card (empty = no limit)
      const lim = {};
      for (const k of ['staff', 'listings_month', 'studio_month']) { const n = Number(p.limits?.[k]); if (p.limits?.[k] !== undefined && p.limits?.[k] !== '' && p.limits?.[k] !== null && Number.isInteger(n) && n >= 0 && n <= 1e6) lim[k] = n; }
      return { id, name: d.name, amount: Math.round(d.amount), currency: 'INR', features: d.features ? d.features.split('\n').map((x) => x.trim().slice(0, 60)).filter(Boolean).slice(0, 5) : [], ...(Object.keys(lim).length ? { limits: lim } : {}) };
    });
    if (!plans.some((p) => p.amount === 0)) throw bad('Keep one free plan (amount 0) for organisations that do not pay');
    const json = JSON.stringify(plans);
    if (json.length > 3000) throw bad('Too much text in the plan features; keep them shorter');
    setCfg('billing', { plans: json });
    audit(user.id, 'plans_update', 'settings', null, { plans: plans.map((p) => [p.id, p.amount]) }, ip);
    return { plans };
  });

  /* ============ admin: restore a backup (applied at the next start, after a fresh safety backup) ============ */
  r.post('/api/admin/backups/:name/restore', requireAdmin('*'), async ({ user, params, body, ip }) => {
    if (user.admin_role && user.admin_role !== 'super') throw forbidden('Only a super admin can restore a backup');
    if (!/^wasteless-[\d-]+\.db$/.test(params.name)) throw bad('Bad name');
    if (body.confirm !== 'RESTORE') throw bad('Type RESTORE to confirm');
    const dir = path.join(path.dirname(config.dbFile), 'backups');
    if (!fs.existsSync(path.join(dir, params.name))) throw notFound('Backup not found');
    const safety = await runBackup('before-restore');
    fs.writeFileSync(path.join(path.dirname(config.dbFile), 'restore-pending.json'), JSON.stringify({ name: params.name, by: user.id, at: new Date().toISOString(), safety: safety.name }));
    audit(user.id, 'backup_restore_scheduled', 'settings', null, { name: params.name, safety: safety.name }, ip);
    return { ok: true, safety: safety.name, message: 'Restore is ready. Restart the app (stop it and run npm start again) to finish. The current data was saved first as ' + safety.name + '.' };
  });
  r.delete('/api/admin/backups-restore', requireAdmin('*'), ({ user, ip }) => {
    fs.rmSync(path.join(path.dirname(config.dbFile), 'restore-pending.json'), { force: true });
    audit(user.id, 'backup_restore_cancelled', 'settings', null, null, ip);
    return { ok: true };
  });
  r.get('/api/admin/backups-restore', requireAdmin('*'), () => {
    const f = path.join(path.dirname(config.dbFile), 'restore-pending.json');
    const done = path.join(path.dirname(config.dbFile), 'restore-done.json');
    return { pending: fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null, last: fs.existsSync(done) ? JSON.parse(fs.readFileSync(done, 'utf8')) : null };
  });

  /* ============ admin: complaint assignment ============ */
  r.post('/api/admin/complaints/:id/assign', requireAdmin('complaints'), ({ user, params, body, ip }) => {
    const c = q.get('SELECT id FROM complaints WHERE id = ?', params.id);
    if (!c) throw notFound('Complaint not found');
    const d = v(body, { admin_id: ['number', { optional: true, int: true }] });
    if (d.admin_id && !q.get("SELECT id FROM users WHERE id = ? AND role = 'admin' AND status = 'active'", d.admin_id)) throw bad('Choose an active admin');
    q.run("UPDATE complaints SET assigned_to = ?, status = CASE WHEN status = 'open' AND ? IS NOT NULL THEN 'investigating' ELSE status END WHERE id = ?", d.admin_id ?? null, d.admin_id ?? null, c.id);
    if (d.admin_id && d.admin_id !== user.id) notify({ userId: d.admin_id, kind: 'complaint', message: `Complaint #${c.id} was assigned to you.` });
    audit(user.id, 'complaint_assign', 'complaint', c.id, { admin_id: d.admin_id ?? null }, ip);
    return { ok: true };
  });
  r.get('/api/admin/assignees', requireAdmin('complaints'), () => ({ admins: q.all("SELECT id, name, admin_role FROM users WHERE role = 'admin' AND status = 'active' ORDER BY name"), sla_hours: SLA_HOURS }));

  /* ============ documents: expiry date ============ */
  r.post('/api/documents/:id/expiry', MEMBER, requireManager, ({ user, params, body }) => {
    const d = v(body, { expires_on: ['string', { optional: true, max: 10 }] });
    if (d.expires_on && !/^\d{4}-\d{2}-\d{2}$/.test(d.expires_on)) throw bad('Use a date like 2027-03-31');
    const ch = q.run('UPDATE org_documents SET expires_on = ? WHERE id = ? AND org_id = ?', d.expires_on || null, params.id, user.org_id).changes;
    if (!ch) throw notFound('Document not found');
    return { ok: true };
  });
  r.post('/api/admin/documents/:id/expiry', requireAdmin('documents'), ({ user, params, body, ip }) => {
    const d = v(body, { expires_on: ['string', { optional: true, max: 10 }] });
    if (d.expires_on && !/^\d{4}-\d{2}-\d{2}$/.test(d.expires_on)) throw bad('Use a date like 2027-03-31');
    const ch = q.run('UPDATE org_documents SET expires_on = ? WHERE id = ?', d.expires_on || null, params.id).changes;
    if (!ch) throw notFound('Document not found');
    audit(user.id, 'document_expiry', 'org_document', +params.id, { expires_on: d.expires_on || null }, ip);
    return { ok: true };
  });
}

// Daily: tell organisations whose document expires within 30 days (once per document per week)
export function documentExpiryJob() {
  const rows = q.all("SELECT d.id, d.org_id, d.doc_type, d.expires_on FROM org_documents d WHERE d.status = 'approved' AND d.expires_on IS NOT NULL AND d.expires_on <= date('now','+30 days')");
  for (const d of rows) {
    const k = `docexp_${d.id}`, last = getBlob(k);
    if (last && Date.now() - Date.parse(last) < 7 * 864e5) continue;
    const gone = d.expires_on < new Date().toISOString().slice(0, 10);
    notify({ orgId: d.org_id, kind: 'document', message: gone ? `Your ${d.doc_type} expired on ${d.expires_on}. Upload the new one in Verification & support.` : `Your ${d.doc_type} expires on ${d.expires_on}. Upload the renewed one in Verification & support.` });
    setBlob(k, new Date().toISOString());
  }
  return rows.length;
}
