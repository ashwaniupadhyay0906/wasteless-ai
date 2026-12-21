// WAI v1.21: what was left from the panel briefs (K33).
// Today's kitchen: tasks with staff / time / priority, quality checklist, prep status per item, notes, day summary, item photos.
// Admin: growth and delivery charts, scheduled announcements with channels, language progress and review,
// host monitoring and job runs, integration delivery logs, food-safety inspections, emergency teams and resource requests.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { q, tx, audit, notify } from '../db.js';
import { requireRole, requireAdmin } from '../lib/auth.js';
import { v, today } from '../lib/validate.js';
import { bad, notFound, forbidden } from '../lib/http.js';
import { config } from '../config.js';
import { RAW } from './admin.js';
import { saveUpload } from './cms.js';
import { jobList, hostSamples, sampleHost } from '../lib/jobs.js';
import { languageList, missingPhrases } from '../i18n.js';
import { sendAnnouncement } from '../lib/announce.js';

const PROV = requireRole('provider');
const MEMBER = requireRole('provider', 'ngo');
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
const dayOf = (s) => (isDate(s) ? s : today());
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
import { CHANNELS } from '../lib/announce.js';
const stream = (res, m) => {
  const file = path.join(m.purpose === 'document' ? config.documentDir : config.uploadDir, path.basename(m.path));
  if (!fs.existsSync(file)) throw notFound('File missing on disk');
  res.writeHead(200, { 'Content-Type': m.mime, 'Content-Disposition': 'inline', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=300' });
  fs.createReadStream(file).pipe(res);
  return RAW;
};
// only show the end of a phone number or e-mail address in delivery logs
const maskAddr = (a) => {
  if (!a) return null;
  const s = String(a);
  if (s.includes('@')) { const [u, d] = s.split('@'); return `${u.slice(0, 1)}***@${d}`; }
  return s.length > 4 ? `${'*'.repeat(Math.min(6, s.length - 4))}${s.slice(-4)}` : '****';
};

export { sendDueAnnouncements } from '../lib/announce.js';

export default function (r) {
  /* ======================= Today's kitchen ======================= */
  const ownTask = (user, id) => {
    const t = q.get('SELECT * FROM kitchen_tasks WHERE id = ? AND org_id = ?', id, user.org_id);
    if (!t) throw notFound('Task not found');
    return t;
  };
  const staffOk = (user, id) => {
    if (id == null) return null;
    if (!q.get("SELECT 1 FROM users WHERE id = ? AND org_id = ? AND status = 'active'", id, user.org_id)) throw bad('That person is not in your team');
    return id;
  };

  r.get('/api/kitchen/day', PROV, ({ user, query }) => {
    const date = dayOf(query.date);
    const tasks = q.all(`SELECT t.*, u.name AS staff_name, d.name AS done_by_name FROM kitchen_tasks t LEFT JOIN users u ON u.id = t.assigned_to LEFT JOIN users d ON d.id = t.done_by
      WHERE t.org_id = ? AND t.task_date = ? ORDER BY t.status, COALESCE(t.due_time, '99:99'), CASE t.priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, t.id`, user.org_id, date);
    const prep = q.all(`SELECT i.id AS item_id, i.name, i.category, i.unit, i.meal_slot, i.is_veg, i.photo_media_id, p.planned_qty, COALESCE(p.status, 'planned') AS status, p.updated_at,
        (SELECT dl.prepared FROM daily_logs dl WHERE dl.org_id = i.org_id AND dl.item_id = i.id AND dl.log_date = ?) AS logged_prepared
      FROM food_items i LEFT JOIN prep_status p ON p.item_id = i.id AND p.org_id = i.org_id AND p.plan_date = ?
      WHERE i.org_id = ? AND i.active = 1 ORDER BY i.meal_slot, i.name`, date, date, user.org_id);
    const notes = q.all('SELECT n.id, n.body, n.created_at, u.name AS author FROM kitchen_notes n LEFT JOIN users u ON u.id = n.author_id WHERE n.org_id = ? AND n.note_date = ? ORDER BY n.id DESC', user.org_id, date);
    const staff = q.all("SELECT id, name, org_role FROM users WHERE org_id = ? AND status = 'active' ORDER BY name", user.org_id);
    const log = q.get('SELECT COUNT(*) AS items, COALESCE(SUM(prepared),0) AS prepared, COALESCE(SUM(sold),0) AS sold, COALESCE(SUM(wasted),0) AS wasted FROM daily_logs WHERE org_id = ? AND log_date = ?', user.org_id, date);
    const listed = q.get("SELECT COUNT(*) AS n, COALESCE(SUM(quantity),0) AS qty FROM surplus_listings WHERE org_id = ? AND date(created_at) = ?", user.org_id, date);
    const count = (arr, f) => arr.filter(f).length;
    const t = tasks.filter((x) => x.kind === 'task'), qc = tasks.filter((x) => x.kind === 'quality');
    return { date, tasks: t, quality: qc, prep, notes, staff,
      summary: { tasks_total: t.length, tasks_done: count(t, (x) => x.status === 'done'), quality_total: qc.length, quality_done: count(qc, (x) => x.status === 'done'),
        prep_total: prep.length, preparing: count(prep, (x) => x.status === 'preparing'), prepared: count(prep, (x) => x.status === 'prepared' || x.status === 'served'),
        served: count(prep, (x) => x.status === 'served'), log, listed } };
  });

  r.post('/api/kitchen/tasks', PROV, ({ user, body, ip }) => {
    const d = v(body, { title: ['string', { min: 2, max: 140 }], kind: ['string', { optional: true, oneOf: ['task', 'quality'] }], date: ['string', { optional: true, date: true }],
      assigned_to: ['number', { optional: true, int: true }], due_time: ['string', { optional: true, max: 5 }], priority: ['string', { optional: true, oneOf: ['low', 'medium', 'high'] }] });
    if (d.due_time && !TIME.test(d.due_time)) throw bad('Time must look like 14:30');
    const { id } = q.run('INSERT INTO kitchen_tasks (org_id, task_date, title, kind, assigned_to, due_time, priority, created_by) VALUES (?,?,?,?,?,?,?,?)',
      user.org_id, d.date || today(), d.title, d.kind || 'task', staffOk(user, d.assigned_to ?? null), d.due_time || null, d.priority || 'medium', user.id);
    if (d.assigned_to && d.assigned_to !== user.id) notify({ userId: d.assigned_to, kind: 'kitchen_task', message: `New kitchen task for you: ${d.title}` });
    audit(user.id, 'kitchen_task_add', 'kitchen_task', id, { kind: d.kind || 'task' }, ip);
    return { id };
  });
  r.patch('/api/kitchen/tasks/:id', PROV, ({ user, params, body, ip }) => {
    const t = ownTask(user, params.id);
    const d = v(body, { title: ['string', { optional: true, min: 2, max: 140 }], status: ['string', { optional: true, oneOf: ['pending', 'done'] }],
      assigned_to: ['number', { optional: true, int: true, nullable: true }], due_time: ['string', { optional: true, max: 5 }], priority: ['string', { optional: true, oneOf: ['low', 'medium', 'high'] }] });
    if (d.due_time && !TIME.test(d.due_time)) throw bad('Time must look like 14:30');
    if (d.title) q.run('UPDATE kitchen_tasks SET title = ? WHERE id = ?', d.title, t.id);
    if (d.priority) q.run('UPDATE kitchen_tasks SET priority = ? WHERE id = ?', d.priority, t.id);
    if (d.due_time !== undefined) q.run('UPDATE kitchen_tasks SET due_time = ? WHERE id = ?', d.due_time || null, t.id);
    if ('assigned_to' in body) q.run('UPDATE kitchen_tasks SET assigned_to = ? WHERE id = ?', staffOk(user, body.assigned_to == null || body.assigned_to === '' ? null : +body.assigned_to), t.id);
    if (d.status === 'done') q.run("UPDATE kitchen_tasks SET status = 'done', done_at = datetime('now'), done_by = ? WHERE id = ?", user.id, t.id);
    if (d.status === 'pending') q.run("UPDATE kitchen_tasks SET status = 'pending', done_at = NULL, done_by = NULL WHERE id = ?", t.id);
    audit(user.id, 'kitchen_task_update', 'kitchen_task', t.id, { status: d.status || null }, ip);
    return { ok: true };
  });
  r.delete('/api/kitchen/tasks/:id', PROV, ({ user, params, ip }) => {
    const t = ownTask(user, params.id);
    q.run('DELETE FROM kitchen_tasks WHERE id = ?', t.id);
    audit(user.id, 'kitchen_task_delete', 'kitchen_task', t.id, { title: t.title }, ip);
    return { ok: true };
  });
  // start a day's quality checklist from the last day that had one (titles only, all unticked)
  r.post('/api/kitchen/quality/copy', PROV, ({ user, body, ip }) => {
    const date = dayOf(body.date);
    if (q.get("SELECT 1 FROM kitchen_tasks WHERE org_id = ? AND task_date = ? AND kind = 'quality'", user.org_id, date)) throw bad('This day already has a checklist');
    const last = q.get("SELECT MAX(task_date) AS d FROM kitchen_tasks WHERE org_id = ? AND kind = 'quality' AND task_date < ?", user.org_id, date).d;
    if (!last) throw bad('There is no earlier checklist to copy. Add the checks once and they can be copied from then on.');
    const rows = q.all("SELECT title, due_time, priority, assigned_to FROM kitchen_tasks WHERE org_id = ? AND kind = 'quality' AND task_date = ? ORDER BY id", user.org_id, last);
    tx(() => { for (const x of rows) q.run("INSERT INTO kitchen_tasks (org_id, task_date, title, kind, assigned_to, due_time, priority, created_by) VALUES (?,?,?,'quality',?,?,?,?)", user.org_id, date, x.title, x.assigned_to, x.due_time, x.priority, user.id); });
    audit(user.id, 'kitchen_quality_copy', 'kitchen_task', null, { from: last, to: date, n: rows.length }, ip);
    return { copied: rows.length, from: last };
  });
  r.post('/api/kitchen/prep', PROV, ({ user, body, ip }) => {
    const d = v(body, { item_id: ['number', { int: true }], date: ['string', { optional: true, date: true }], status: ['string', { optional: true, oneOf: ['planned', 'preparing', 'prepared', 'served'] }],
      planned_qty: ['number', { optional: true, min: 0, max: 1e6, nullable: true }] });
    if (!q.get('SELECT 1 FROM food_items WHERE id = ? AND org_id = ?', d.item_id, user.org_id)) throw notFound('Menu item not found');
    const date = d.date || today();
    const cur = q.get('SELECT * FROM prep_status WHERE org_id = ? AND plan_date = ? AND item_id = ?', user.org_id, date, d.item_id);
    const status = d.status || cur?.status || 'planned';
    const qty = 'planned_qty' in body ? (d.planned_qty ?? null) : (cur?.planned_qty ?? null);
    q.run(`INSERT INTO prep_status (org_id, plan_date, item_id, planned_qty, status, updated_by) VALUES (?,?,?,?,?,?)
      ON CONFLICT(org_id, plan_date, item_id) DO UPDATE SET planned_qty = excluded.planned_qty, status = excluded.status, updated_by = excluded.updated_by, updated_at = datetime('now')`,
      user.org_id, date, d.item_id, qty, status, user.id);
    audit(user.id, 'kitchen_prep', 'food_item', d.item_id, { date, status }, ip);
    return { ok: true, status };
  });
  r.post('/api/kitchen/notes', PROV, ({ user, body, ip }) => {
    const d = v(body, { body: ['string', { min: 2, max: 1000 }], date: ['string', { optional: true, date: true }] });
    const { id } = q.run('INSERT INTO kitchen_notes (org_id, note_date, body, author_id) VALUES (?,?,?,?)', user.org_id, d.date || today(), d.body, user.id);
    audit(user.id, 'kitchen_note', 'kitchen_note', id, null, ip);
    return { id };
  });
  r.delete('/api/kitchen/notes/:id', PROV, ({ user, params, ip }) => {
    const n = q.get('SELECT * FROM kitchen_notes WHERE id = ? AND org_id = ?', params.id, user.org_id); if (!n) throw notFound('Note not found');
    if (n.author_id !== user.id && user.org_role !== 'manager' && user.org_role !== 'owner') throw forbidden('Only the writer or a manager can remove this note');
    q.run('DELETE FROM kitchen_notes WHERE id = ?', n.id);
    audit(user.id, 'kitchen_note_delete', 'kitchen_note', n.id, null, ip);
    return { ok: true };
  });
  // menu item photo (kept private to the organisation)
  r.post('/api/items/:id/photo', PROV, ({ user, params, body, ip }) => {
    const it = q.get('SELECT * FROM food_items WHERE id = ? AND org_id = ?', params.id, user.org_id); if (!it) throw notFound('Menu item not found');
    if (body.remove) { q.run('UPDATE food_items SET photo_media_id = NULL WHERE id = ?', it.id); audit(user.id, 'item_photo_remove', 'food_item', it.id, null, ip); return { ok: true }; }
    const m = saveUpload({ filename: body.filename, data: body.data, purpose: 'document', userId: user.id });
    if (m.mime === 'application/pdf') throw bad('Only photos can be added to a menu item');
    q.run('UPDATE food_items SET photo_media_id = ? WHERE id = ?', m.id, it.id);
    audit(user.id, 'item_photo', 'food_item', it.id, { media: m.id, size: m.size }, ip);
    return { id: m.id };
  });
  r.get('/api/items/:id/photo', MEMBER, ({ user, params, res }) => {
    const it = q.get('SELECT * FROM food_items WHERE id = ? AND org_id = ?', params.id, user.org_id);
    if (!it || !it.photo_media_id) throw notFound('Photo not found');
    const m = q.get('SELECT * FROM media WHERE id = ?', it.photo_media_id); if (!m) throw notFound('Photo not found');
    return stream(res, m);
  });

  // provider overview map: where today's and upcoming pickups are going (partner locations only, no personal data)
  r.get('/api/provider/pickup-map', PROV, ({ user }) => {
    const org = q.get('SELECT name, lat, lng FROM organizations WHERE id = ?', user.org_id);
    const points = q.all(`SELECT pr.id, pr.status, o.name AS partner, o.lat, o.lng, l.title, l.quantity, l.unit, l.pickup_end
      FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id JOIN organizations o ON o.id = pr.partner_org_id
      WHERE l.org_id = ? AND pr.status IN ('requested','accepted','picked_up') ORDER BY pr.id DESC LIMIT 50`, user.org_id);
    return { origin: org && org.lat != null ? org : null, points };
  });

  /* ======================= Admin: overview charts ======================= */
  r.get('/api/admin/overview-charts', requireAdmin(), () => {
    const months = [];
    const d0 = new Date(); d0.setUTCDate(1);
    for (let i = 5; i >= 0; i--) { const d = new Date(Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth() - i, 1)); months.push(d.toISOString().slice(0, 7)); }
    const joined = Object.fromEntries(q.all("SELECT substr(created_at,1,7) AS m, role, COUNT(*) AS n FROM users WHERE role != 'admin' AND created_at >= ? GROUP BY m, role", months[0] + '-01')
      .map((x) => [`${x.m}|${x.role}`, x.n]));
    const before = q.get("SELECT COUNT(*) AS n FROM users WHERE role != 'admin' AND created_at < ?", months[0] + '-01').n;
    let run = before;
    const growth = months.map((m) => { const p = joined[`${m}|provider`] || 0, n = joined[`${m}|ngo`] || 0; run += p + n; return { month: m, providers: p, ngos: n, total: run }; });
    const weeks = q.all(`SELECT strftime('%Y-%W', requested_at) AS wk, MIN(date(requested_at)) AS start, SUM(status = 'delivered') AS delivered, SUM(status IN ('cancelled','rejected')) AS failed, COUNT(*) AS total
      FROM pickup_requests WHERE requested_at >= date('now','-56 day') GROUP BY wk ORDER BY wk`);
    const recent = q.all(`SELECT pr.id, pr.meals_delivered, pr.delivered_at, l.title, p.name AS provider, n.name AS ngo FROM pickup_requests pr
      JOIN surplus_listings l ON l.id = pr.listing_id JOIN organizations p ON p.id = l.org_id JOIN organizations n ON n.id = pr.partner_org_id
      WHERE pr.status = 'delivered' ORDER BY pr.delivered_at DESC LIMIT 8`);
    return { growth, delivery: weeks.map((w) => ({ ...w, rate: w.total ? Math.round((w.delivered / w.total) * 1000) / 10 : null })), recent };
  });

  /* ======================= Admin: announcements ======================= */
  const AN = requireAdmin('announcements');
  r.patch('/api/admin/announcements/:id', AN, ({ user, params, body, ip }) => {
    const a = q.get('SELECT * FROM announcements WHERE id = ?', params.id); if (!a) throw notFound('Announcement not found');
    if (a.status !== 'scheduled') throw bad('Only a scheduled announcement can be changed');
    if (body.action === 'cancel') q.run("UPDATE announcements SET status = 'cancelled' WHERE id = ?", a.id);
    else if (body.action === 'send_now') { const n = sendAnnouncement(a); audit(user.id, 'announcement_send_now', 'announcement', a.id, { recipients: n }, ip); return { recipients: n }; }
    else throw bad('Unknown action');
    audit(user.id, 'announcement_cancel', 'announcement', a.id, null, ip);
    return { ok: true };
  });

  /* ======================= Admin: language progress and review ======================= */
  const AT = requireAdmin('translations');
  r.get('/api/admin/languages/progress', AT, () => {
    const total = JSON.parse(fs.readFileSync(path.join(config.root, 'i18n', 'phrases.json'), 'utf8')).length;
    return { total, languages: languageList().filter((l) => l.code !== 'en').map((l) => {
      const missing = missingPhrases(l.code).length;
      const o = q.get('SELECT COUNT(*) AS n, SUM(reviewed = 1) AS reviewed FROM translations WHERE lang = ?', l.code);
      return { code: l.code, name: l.label, dir: l.dir, translated: total - missing, missing, overrides: o.n, reviewed: o.reviewed || 0, pending_review: o.n - (o.reviewed || 0),
        percent: total ? Math.round(((total - missing) / total) * 1000) / 10 : 0 };
    }) };
  });
  r.get('/api/admin/translations/review', AT, ({ query }) => ({
    items: q.all(`SELECT t.lang, t.phrase, t.value, t.updated_at, t.reviewed, t.reviewed_at, u.name AS reviewer FROM translations t LEFT JOIN users u ON u.id = t.reviewed_by
      WHERE (? = '' OR t.lang = ?) ${query.all ? '' : 'AND t.reviewed = 0'} ORDER BY t.updated_at DESC LIMIT 300`, query.lang || '', query.lang || ''),
  }));
  r.post('/api/admin/translations/review', AT, ({ user, body, ip }) => {
    const d = v(body, { lang: ['string', { min: 2, max: 10 }], phrase: ['string', { min: 1, max: 500 }], reviewed: ['bool'] });
    const ch = q.run(`UPDATE translations SET reviewed = ?, reviewed_by = ?, reviewed_at = ${d.reviewed ? "datetime('now')" : 'NULL'} WHERE lang = ? AND phrase = ?`, d.reviewed ? 1 : 0, d.reviewed ? user.id : null, d.lang, d.phrase);
    if (!ch.changes) throw notFound('Translation not found');
    audit(user.id, 'translation_review', 'translations', null, { lang: d.lang, reviewed: d.reviewed }, ip);
    return { ok: true };
  });

  /* ======================= Admin: monitoring ======================= */
  r.get('/api/admin/monitoring/host', requireAdmin('settings'), () => {
    if (!hostSamples().length) sampleHost();
    return {
    samples: hostSamples(), jobs: jobList(),
    host: { cpus: os.cpus().length, platform: os.platform(), node: process.version, uptime_s: Math.round(process.uptime()), load: os.loadavg().map((x) => Math.round(x * 100) / 100) },
    note: 'Samples are taken every minute while the server runs and are kept in memory only (last 2 hours).',
    };
  });

  /* ======================= Admin: integration delivery logs ======================= */
  r.get('/api/admin/integration-logs', requireAdmin('settings'), ({ query }) => {
    const ch = CHANNELS.includes(query.channel) || query.channel === 'ivr' ? query.channel : '';
    const rows = q.all(`SELECT id, direction, channel, address, subject, status, error, created_at FROM messages_log WHERE (? = '' OR channel = ?) ORDER BY id DESC LIMIT 200`, ch, ch);
    return {
      messages: rows.map((m) => ({ ...m, address: maskAddr(m.address) })),
      by_status: q.all("SELECT channel, status, COUNT(*) AS n FROM messages_log WHERE created_at >= datetime('now','-7 day') GROUP BY channel, status"),
      webhooks: q.all('SELECT w.id, w.url, w.events, w.active, w.last_status, w.last_at, o.name AS org FROM webhooks w LEFT JOIN organizations o ON o.id = w.org_id ORDER BY w.last_at DESC NULLS LAST, w.id DESC LIMIT 100'),
    };
  });

  /* ======================= Food-safety inspections ======================= */
  const AI = requireAdmin('inspect');
  r.get('/api/admin/inspections', AI, ({ user }) => {
    const sc = user.scope_city_id ? 'WHERE o.city_id = ?' : '';
    return {
      inspections: q.all(`SELECT i.*, o.name AS org_name, o.city, u.name AS inspector FROM inspections i JOIN organizations o ON o.id = i.org_id LEFT JOIN users u ON u.id = i.inspector_id ${sc}
        ORDER BY CASE i.status WHEN 'scheduled' THEN 0 ELSE 1 END, i.scheduled_at DESC LIMIT 300`, ...(user.scope_city_id ? [user.scope_city_id] : [])),
      inspectors: q.all("SELECT id, name FROM users WHERE role = 'admin' AND status = 'active' AND admin_role IN ('inspector','super','city_admin','country_admin') ORDER BY name"),
      orgs: q.all(`SELECT id, name FROM organizations o WHERE kind = 'provider' ${user.scope_city_id ? 'AND o.city_id = ?' : ''} ORDER BY name`, ...(user.scope_city_id ? [user.scope_city_id] : [])),
    };
  });
  r.post('/api/admin/inspections', AI, ({ user, body, ip }) => {
    const d = v(body, { org_id: ['number', { int: true }], scheduled_at: ['string', { min: 10, max: 16 }], inspector_id: ['number', { optional: true, int: true }], notes: ['string', { optional: true, max: 1000 }] });
    const o = q.get("SELECT * FROM organizations WHERE id = ? AND kind = 'provider'", d.org_id); if (!o) throw notFound('Food business not found');
    if (user.scope_city_id && o.city_id !== user.scope_city_id) throw forbidden('Outside your city');
    if (d.inspector_id && !q.get("SELECT 1 FROM users WHERE id = ? AND role = 'admin'", d.inspector_id)) throw bad('Inspector must be an admin');
    const when = d.scheduled_at.replace('T', ' ');
    if (!/^\d{4}-\d{2}-\d{2}( \d{2}:\d{2})?$/.test(when)) throw bad('Pick a date and time');
    const { id } = q.run('INSERT INTO inspections (org_id, scheduled_at, inspector_id, notes, created_by) VALUES (?,?,?,?,?)', o.id, when, d.inspector_id ?? null, d.notes ?? null, user.id);
    notify({ orgId: o.id, kind: 'inspection', message: `A food-safety inspection is planned on ${when}.` });
    audit(user.id, 'inspection_schedule', 'inspection', id, { org: o.id }, ip);
    return { id };
  });
  r.patch('/api/admin/inspections/:id', AI, ({ user, params, body, ip }) => {
    const i = q.get('SELECT i.*, o.city_id FROM inspections i JOIN organizations o ON o.id = i.org_id WHERE i.id = ?', params.id); if (!i) throw notFound('Inspection not found');
    if (user.scope_city_id && i.city_id !== user.scope_city_id) throw forbidden('Outside your city');
    const d = v(body, { status: ['string', { optional: true, oneOf: ['scheduled', 'passed', 'conditional', 'failed', 'cancelled'] }], score: ['number', { optional: true, int: true, min: 0, max: 100 }],
      inspector_id: ['number', { optional: true, int: true }], notes: ['string', { optional: true, max: 1000 }], scheduled_at: ['string', { optional: true, min: 10, max: 16 }] });
    if (d.inspector_id) { if (!q.get("SELECT 1 FROM users WHERE id = ? AND role = 'admin'", d.inspector_id)) throw bad('Inspector must be an admin'); q.run('UPDATE inspections SET inspector_id = ? WHERE id = ?', d.inspector_id, i.id); }
    if (d.scheduled_at) q.run('UPDATE inspections SET scheduled_at = ? WHERE id = ?', d.scheduled_at.replace('T', ' '), i.id);
    if (d.notes !== undefined) q.run('UPDATE inspections SET notes = ? WHERE id = ?', d.notes || null, i.id);
    if (d.status && ['passed', 'conditional', 'failed'].includes(d.status) && d.score == null && i.score == null) throw bad('Add a score with the result');
    if (d.score != null) q.run('UPDATE inspections SET score = ? WHERE id = ?', d.score, i.id);
    if (d.status) {
      q.run(`UPDATE inspections SET status = ?, done_at = ${d.status === 'scheduled' ? 'NULL' : "datetime('now')"} WHERE id = ?`, d.status, i.id);
      if (['passed', 'conditional', 'failed'].includes(d.status)) notify({ orgId: i.org_id, kind: 'inspection', message: `Food-safety inspection result: ${d.status} (score ${d.score ?? i.score}).` });
    }
    audit(user.id, 'inspection_update', 'inspection', i.id, { status: d.status || null, score: d.score ?? null }, ip);
    return { ok: true };
  });
  r.get('/api/inspections/mine', PROV, ({ user }) => ({
    inspections: q.all('SELECT id, scheduled_at, status, score, notes, done_at FROM inspections WHERE org_id = ? AND status != \'cancelled\' ORDER BY scheduled_at DESC LIMIT 50', user.org_id),
  }));

  /* ======================= Emergency teams and resource requests ======================= */
  const AE = requireAdmin('emergency');
  const emOf = (user, id) => {
    const e = q.get('SELECT * FROM emergencies WHERE id = ?', id); if (!e) throw notFound('Emergency not found');
    if (user.scope_city_id && e.city_id !== user.scope_city_id) throw forbidden('Outside your city');
    return e;
  };
  r.get('/api/admin/emergencies/:id/detail', AE, ({ user, params }) => {
    const e = emOf(user, params.id);
    return { emergency: e,
      teams: q.all('SELECT * FROM emergency_teams WHERE emergency_id = ? ORDER BY status, id', e.id),
      requests: q.all('SELECT r.*, o.name AS fulfilled_by_name FROM emergency_requests r LEFT JOIN organizations o ON o.id = r.fulfilled_by WHERE r.emergency_id = ? ORDER BY r.status, r.id DESC', e.id),
      orgs: q.all(`SELECT id, name FROM organizations WHERE verified = 1 ${e.city_id ? 'AND city_id = ?' : ''} ORDER BY name`, ...(e.city_id ? [e.city_id] : [])) };
  });
  r.post('/api/admin/emergencies/:id/teams', AE, ({ user, params, body, ip }) => {
    const e = emOf(user, params.id);
    const d = v(body, { name: ['string', { min: 2, max: 80 }], lead_name: ['string', { optional: true, max: 80 }], phone: ['string', { optional: true, max: 20 }], members: ['number', { optional: true, int: true, min: 1, max: 10000 }] });
    const { id } = q.run('INSERT INTO emergency_teams (emergency_id, name, lead_name, phone, members) VALUES (?,?,?,?,?)', e.id, d.name, d.lead_name ?? null, d.phone ?? null, d.members ?? 1);
    audit(user.id, 'emergency_team_add', 'emergency', e.id, { team: id }, ip);
    return { id };
  });
  r.patch('/api/admin/emergency-teams/:id', AE, ({ user, params, body, ip }) => {
    const t = q.get('SELECT * FROM emergency_teams WHERE id = ?', params.id); if (!t) throw notFound('Team not found');
    emOf(user, t.emergency_id);
    const d = v(body, { status: ['string', { optional: true, oneOf: ['active', 'standby', 'released'] }], members: ['number', { optional: true, int: true, min: 1, max: 10000 }] });
    if (d.status) q.run('UPDATE emergency_teams SET status = ? WHERE id = ?', d.status, t.id);
    if (d.members) q.run('UPDATE emergency_teams SET members = ? WHERE id = ?', d.members, t.id);
    audit(user.id, 'emergency_team_update', 'emergency', t.emergency_id, { team: t.id, ...d }, ip);
    return { ok: true };
  });
  r.post('/api/admin/emergencies/:id/requests', AE, ({ user, params, body, ip }) => {
    const e = emOf(user, params.id);
    const d = v(body, { item: ['string', { min: 2, max: 80 }], quantity: ['number', { min: 0.01, max: 1e7 }], unit: ['string', { optional: true, max: 20 }] });
    const { id } = q.run('INSERT INTO emergency_requests (emergency_id, item, quantity, unit) VALUES (?,?,?,?)', e.id, d.item, d.quantity, d.unit || 'meals');
    audit(user.id, 'emergency_request_add', 'emergency', e.id, { request: id }, ip);
    return { id };
  });
  r.patch('/api/admin/emergency-requests/:id', AE, ({ user, params, body, ip }) => {
    const x = q.get('SELECT * FROM emergency_requests WHERE id = ?', params.id); if (!x) throw notFound('Request not found');
    emOf(user, x.emergency_id);
    const d = v(body, { status: ['string', { oneOf: ['open', 'fulfilled', 'cancelled'] }], fulfilled_by: ['number', { optional: true, int: true }] });
    if (d.fulfilled_by && !q.get('SELECT 1 FROM organizations WHERE id = ?', d.fulfilled_by)) throw bad('Organisation not found');
    q.run(`UPDATE emergency_requests SET status = ?, fulfilled_by = ?, fulfilled_at = ${d.status === 'fulfilled' ? "datetime('now')" : 'NULL'} WHERE id = ?`, d.status, d.status === 'fulfilled' ? (d.fulfilled_by ?? null) : null, x.id);
    audit(user.id, 'emergency_request_update', 'emergency', x.emergency_id, { request: x.id, status: d.status }, ip);
    return { ok: true };
  });
}
