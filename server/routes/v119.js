// WAI v1.19: the remaining features from the panel briefs (K1–K31).
// Inventory: suppliers, purchase orders, receiving, stock ledger. Containers: scan, issue, return, cleaning, damage.
// Receipts: cancel with reason. Recalls: severity, close, evidence. Billing: promo codes, GST invoice, usage.
// Org profile: legal and tax details, consents. Support: rating, internal notes, assignment. Notification categories.
import fs from 'node:fs';
import path from 'node:path';
import { q, tx, audit, notify } from '../db.js';
import { requireRole, requireAdmin, requireManager } from '../lib/auth.js';
import { v, today, addDays, toSqlTime } from '../lib/validate.js';
import { bad, notFound, forbidden } from '../lib/http.js';
import { config } from '../config.js';
import { RAW } from './admin.js';
import { stockMove } from './provider.js';
import { saveUpload } from './cms.js';
import { cfg } from '../config-store.js';
import { specToPdf } from '../lib/pdf.js';

const PROV = requireRole('provider');
const MEMBER = requireRole('provider', 'ngo');
const r3 = (x) => Math.round(Number(x) * 1000) / 1000;
const r2 = (x) => Math.round(Number(x) * 100) / 100;
const json = (s, d) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };
const stream = (res, m) => {
  const file = path.join(m.purpose === 'document' ? config.documentDir : config.uploadDir, path.basename(m.path));
  if (!fs.existsSync(file)) throw notFound('File missing on disk');
  res.writeHead(200, { 'Content-Type': m.mime, 'Content-Disposition': `inline; filename="${m.filename.replace(/[^\w.-]/g, '_')}"`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=300' });
  fs.createReadStream(file).pipe(res);
  return RAW;
};
// GST on plan invoices (India): 18% unless the admin sets another rate in Integrations → Billing
const gstRate = () => { const n = Number(cfg('billing').gst_percent); return Number.isFinite(n) && n >= 0 && n <= 40 ? n : 18; };
export const CONSENT_VERSION = '2026-12';
export const NOTIFY_CATEGORIES = {
  pickups: ['new_request', 'request_accepted', 'request_rejected', 'request_rescheduled', 'picked_up', 'delivered', 'new_listing'],
  safety: ['recall', 'temperature', 'food_refused', 'emergency'],
  inventory: ['expiry', 'low_stock', 'container'],
  billing: ['billing', 'receipt'],
  support: ['support', 'story'],
  system: ['approval', 'system', 'document'],
};

export default function (r) {
  /* ================= Inventory: suppliers ================= */
  r.get('/api/provider/suppliers', PROV, ({ user }) => ({
    suppliers: q.all(`SELECT s.*, (SELECT COUNT(*) FROM purchase_orders p WHERE p.supplier_id = s.id) AS orders,
      (SELECT COUNT(*) FROM inventory_batches b WHERE b.supplier_id = s.id) AS batches FROM suppliers s WHERE s.org_id = ? ORDER BY s.active DESC, s.name`, user.org_id),
  }));
  const supplierSchema = { name: ['string', { min: 2, max: 80 }], contact: ['string', { optional: true, max: 80 }], phone: ['string', { optional: true, max: 20 }],
    email: ['string', { optional: true, email: true }], categories: ['string', { optional: true, max: 120 }], lead_days: ['number', { optional: true, min: 0, max: 60, int: true, default: 1 }] };
  r.post('/api/provider/suppliers', PROV, requireManager, ({ user, body, ip }) => {
    const d = v(body, supplierSchema);
    if (q.get('SELECT id FROM suppliers WHERE org_id = ? AND name = ?', user.org_id, d.name)) throw bad('You already have a supplier with this name', { name: 'duplicate' });
    const { id } = q.run('INSERT INTO suppliers (org_id, name, contact, phone, email, categories, lead_days) VALUES (?,?,?,?,?,?,?)', user.org_id, d.name, d.contact ?? null, d.phone ?? null, d.email ?? null, d.categories ?? null, d.lead_days);
    audit(user.id, 'supplier_create', 'supplier', id, { name: d.name }, ip);
    return { id };
  });
  r.patch('/api/provider/suppliers/:id', PROV, requireManager, ({ user, params, body, ip }) => {
    const s = q.get('SELECT * FROM suppliers WHERE id = ? AND org_id = ?', params.id, user.org_id); if (!s) throw notFound('Supplier not found');
    const d = v({ ...s, ...body }, { ...supplierSchema, active: ['bool', { optional: true }] });
    q.run('UPDATE suppliers SET name = ?, contact = ?, phone = ?, email = ?, categories = ?, lead_days = ?, active = ? WHERE id = ?', d.name, d.contact ?? null, d.phone ?? null, d.email ?? null, d.categories ?? null, d.lead_days, d.active ?? s.active, s.id);
    audit(user.id, 'supplier_update', 'supplier', s.id, null, ip);
    return { ok: true };
  });

  /* ================= Inventory: purchase orders ================= */
  const poOut = (p) => ({ ...p, items: q.all('SELECT * FROM po_items WHERE po_id = ? ORDER BY id', p.id) });
  r.get('/api/provider/purchase-orders', PROV, ({ user }) => ({
    orders: q.all(`SELECT p.*, s.name AS supplier_name, u.name AS created_by_name,
      (SELECT COALESCE(SUM(quantity * COALESCE(unit_price,0)),0) FROM po_items i WHERE i.po_id = p.id) AS total
      FROM purchase_orders p LEFT JOIN suppliers s ON s.id = p.supplier_id LEFT JOIN users u ON u.id = p.created_by WHERE p.org_id = ? ORDER BY p.id DESC LIMIT 200`, user.org_id).map(poOut),
  }));
  r.post('/api/provider/purchase-orders', PROV, requireManager, ({ user, body, ip }) => {
    const d = v(body, { supplier_id: ['number', { optional: true, int: true }], expected_on: ['string', { optional: true, date: true }], note: ['string', { optional: true, max: 300 }],
      status: ['string', { optional: true, oneOf: ['draft', 'ordered'], default: 'draft' }] });
    if (d.supplier_id && !q.get('SELECT id FROM suppliers WHERE id = ? AND org_id = ?', d.supplier_id, user.org_id)) throw bad('Supplier not found', { supplier_id: 'unknown' });
    const items = Array.isArray(body.items) ? body.items.slice(0, 50).map((it) => v(it, { name: ['string', { min: 2, max: 80 }], kind: ['string', { optional: true, oneOf: ['raw', 'cooked'], default: 'raw' }],
      quantity: ['number', { min: 0.01, max: 1e6 }], unit: ['string', { optional: true, max: 20, default: 'kg' }], unit_price: ['number', { optional: true, min: 0, max: 1e7 }] })) : [];
    if (!items.length) throw bad('Add at least one item to the order', { items: 'required' });
    const id = tx(() => {
      const { id } = q.run('INSERT INTO purchase_orders (org_id, supplier_id, status, expected_on, note, created_by) VALUES (?,?,?,?,?,?)', user.org_id, d.supplier_id ?? null, d.status, d.expected_on ?? null, d.note ?? null, user.id);
      for (const it of items) q.run('INSERT INTO po_items (po_id, name, kind, quantity, unit, unit_price) VALUES (?,?,?,?,?,?)', id, it.name, it.kind, it.quantity, it.unit, it.unit_price ?? null);
      return id;
    });
    audit(user.id, 'po_create', 'purchase_order', id, { items: items.length }, ip);
    return { id };
  });
  r.patch('/api/provider/purchase-orders/:id', PROV, requireManager, ({ user, params, body, ip }) => {
    const p = q.get('SELECT * FROM purchase_orders WHERE id = ? AND org_id = ?', params.id, user.org_id); if (!p) throw notFound('Order not found');
    const d = v(body, { status: ['string', { oneOf: ['ordered', 'cancelled'] }] });
    const allowed = { draft: ['ordered', 'cancelled'], ordered: ['cancelled'] };
    if (!(allowed[p.status] || []).includes(d.status)) throw bad(`An order that is ${p.status.replace('_', ' ')} cannot be changed to ${d.status}`);
    q.run("UPDATE purchase_orders SET status = ?, updated_at = datetime('now') WHERE id = ?", d.status, p.id);
    audit(user.id, 'po_' + d.status, 'purchase_order', p.id, null, ip);
    return { ok: true };
  });
  // receive goods: each received line becomes a stock batch with its own expiry and batch number
  r.post('/api/provider/purchase-orders/:id/receive', PROV, requireManager, ({ user, params, body, ip }) => {
    const p = q.get('SELECT * FROM purchase_orders WHERE id = ? AND org_id = ?', params.id, user.org_id); if (!p) throw notFound('Order not found');
    if (!['ordered', 'partly_received'].includes(p.status)) throw bad('Only an ordered purchase can be received');
    const lines = Array.isArray(body.lines) ? body.lines : [];
    let made = 0;
    tx(() => {
      for (const ln of lines) {
        const d = v(ln, { item_id: ['number', { int: true }], quantity: ['number', { min: 0.01, max: 1e6 }], expiry_at: ['string', { datetime: true }],
          batch_no: ['string', { optional: true, max: 40 }], location: ['string', { optional: true, max: 60 }] });
        const it = q.get('SELECT * FROM po_items WHERE id = ? AND po_id = ?', d.item_id, p.id); if (!it) throw bad('Order line not found');
        if (it.received_qty + d.quantity > it.quantity * 1.1 + 1e-9) throw bad(`More than ordered for ${it.name} (ordered ${it.quantity} ${it.unit})`);
        if (Date.parse(d.expiry_at) <= Date.now()) throw bad(`Expiry for ${it.name} is already past`);
        const { id } = q.run('INSERT INTO inventory_batches (org_id, name, kind, quantity, unit, expiry_at, batch_no, unit_price, supplier_id, location) VALUES (?,?,?,?,?,?,?,?,?,?)',
          user.org_id, it.name, it.kind, d.quantity, it.unit, toSqlTime(d.expiry_at), d.batch_no ?? null, it.unit_price, p.supplier_id, d.location ?? null);
        q.run('UPDATE po_items SET received_qty = received_qty + ? WHERE id = ?', d.quantity, it.id);
        stockMove(user, id, it.name, 'received', d.quantity, it.unit, d.quantity, `Purchase order #${p.id}`);
        made++;
      }
      if (!made) throw bad('Enter at least one received quantity');
      const open = q.get('SELECT COUNT(*) AS n FROM po_items WHERE po_id = ? AND received_qty < quantity', p.id).n;
      q.run("UPDATE purchase_orders SET status = ?, updated_at = datetime('now') WHERE id = ?", open ? 'partly_received' : 'received', p.id);
    });
    audit(user.id, 'po_receive', 'purchase_order', p.id, { lines: made }, ip);
    return { ok: true, batches: made };
  });

  /* ================= Inventory: ledger, value, low stock ================= */
  r.get('/api/provider/stock-moves', PROV, ({ user, query }) => ({
    moves: q.all(`SELECT m.*, u.name AS user_name FROM stock_moves m LEFT JOIN users u ON u.id = m.user_id WHERE m.org_id = ? ${query.batch ? 'AND m.batch_id = ?' : ''} ORDER BY m.id DESC LIMIT 300`,
      user.org_id, ...(query.batch ? [Number(query.batch)] : [])),
  }));
  r.get('/api/provider/stock-summary', PROV, ({ user }) => {
    const live = q.all("SELECT name, unit, SUM(quantity) AS qty, SUM(quantity * unit_price) AS value, SUM(unit_price IS NULL) AS unpriced, MAX(min_level) AS min_level FROM inventory_batches WHERE org_id = ? AND status = 'in_stock' AND expiry_at > datetime('now') GROUP BY name, unit ORDER BY name", user.org_id);
    const low = live.filter((x) => x.min_level !== null && x.qty < x.min_level);
    return {
      value: r2(live.reduce((s, x) => s + (x.value || 0), 0)), priced_items: live.filter((x) => !x.unpriced).length, unpriced_items: live.filter((x) => x.unpriced).length,
      items: live.map((x) => ({ ...x, qty: r3(x.qty), value: x.value === null ? null : r2(x.value) })), low_stock: low,
      moves_30d: Object.fromEntries(q.all("SELECT kind, COUNT(*) AS n FROM stock_moves WHERE org_id = ? AND created_at >= datetime('now','-30 days') GROUP BY kind", user.org_id).map((x) => [x.kind, x.n])),
      open_orders: q.get("SELECT COUNT(*) AS n FROM purchase_orders WHERE org_id = ? AND status IN ('draft','ordered','partly_received')", user.org_id).n,
    };
  });

  /* ================= Containers: scan, issue, return, clean, damage ================= */
  const ownBox = (user, id) => { const c = q.get('SELECT * FROM containers WHERE id = ? AND org_id = ?', id, user.org_id); if (!c) throw notFound('Container not found'); return c; };
  const boxMove = (c, user, action, extra = {}) => q.run('INSERT INTO container_moves (container_id, org_id, action, partner_org_id, condition, note, user_id) VALUES (?,?,?,?,?,?,?)',
    c.id, c.org_id, action, extra.partner ?? null, extra.condition ?? null, extra.note ?? null, user.id);
  // scanning a QR (or typing the code) finds the container for the owner or the NGO that holds it
  r.get('/api/containers/lookup', MEMBER, ({ user, query }) => {
    const code = String(query.code || '').trim().toUpperCase().replace(/^WLC:/, '');
    if (!/^[A-Z0-9-]{2,20}$/.test(code)) throw bad('Not a container code');
    const c = q.get(`SELECT c.*, o.name AS owner_name, h.name AS holder_name FROM containers c JOIN organizations o ON o.id = c.org_id LEFT JOIN organizations h ON h.id = c.holder_org_id
      WHERE c.code = ? AND (c.org_id = ? OR c.holder_org_id = ?)`, code, user.org_id, user.org_id);
    if (!c) throw notFound('No container with this code in your organisation');
    return { container: c, own: c.org_id === user.org_id, moves: q.all('SELECT m.*, o.name AS partner_name FROM container_moves m LEFT JOIN organizations o ON o.id = m.partner_org_id WHERE m.container_id = ? ORDER BY m.id DESC LIMIT 20', c.id) };
  });
  r.get('/api/containers/moves', PROV, ({ user }) => ({
    moves: q.all('SELECT m.*, c.code, c.kind, o.name AS partner_name, u.name AS user_name FROM container_moves m JOIN containers c ON c.id = m.container_id LEFT JOIN organizations o ON o.id = m.partner_org_id LEFT JOIN users u ON u.id = m.user_id WHERE m.org_id = ? ORDER BY m.id DESC LIMIT 300', user.org_id),
    partners: q.all("SELECT DISTINCT o.id, o.name FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id JOIN organizations o ON o.id = pr.partner_org_id WHERE l.org_id = ? ORDER BY o.name", user.org_id),
  }));
  r.post('/api/containers/:id/action', MEMBER, ({ user, params, body, ip }) => {
    const c = q.get('SELECT * FROM containers WHERE id = ? AND (org_id = ? OR holder_org_id = ?)', params.id, user.org_id, user.org_id); if (!c) throw notFound('Container not found');
    const d = v(body, { action: ['string', { oneOf: ['issue', 'return', 'cleaned', 'damaged', 'lost', 'found', 'retire'] }], partner_org_id: ['number', { optional: true, int: true }],
      expected_back: ['string', { optional: true, date: true }], condition: ['string', { optional: true, oneOf: ['good', 'needs_cleaning', 'damaged'] }], note: ['string', { optional: true, max: 200 }] });
    const own = c.org_id === user.org_id;
    if (!own && d.action !== 'return') throw forbidden('You can only return a borrowed container');
    if (own && user.org_role === 'staff' && ['retire', 'lost'].includes(d.action)) throw forbidden('Only a manager can mark containers lost or retired');
    const set = (status, holder, extra = '') => q.run(`UPDATE containers SET status = ?, holder_org_id = ?, updated_at = datetime('now')${extra} WHERE id = ?`, status, holder, c.id);
    switch (d.action) {
      case 'issue': {
        if (c.status !== 'home') throw bad('Only a clean container at the kitchen can be issued');
        if (!d.partner_org_id || !q.get("SELECT id FROM organizations WHERE id = ? AND kind = 'partner'", d.partner_org_id)) throw bad('Choose the partner that takes it', { partner_org_id: 'required' });
        const back = d.expected_back || addDays(today(), 3);
        if (back < today()) throw bad('Return date cannot be in the past', { expected_back: 'past' });
        set('out', d.partner_org_id); q.run('UPDATE containers SET expected_back = ?, cycles = cycles + 1 WHERE id = ?', back, c.id);
        notify({ orgId: d.partner_org_id, kind: 'container', message: `Container ${c.code} was issued to you. Please return it by ${back}.` });
        break;
      }
      case 'return': {
        if (c.status !== 'out') throw bad('This container is not out');
        // a returned box goes to cleaning first; damaged ones are set aside
        const cond = d.condition || 'needs_cleaning';
        set(cond === 'damaged' ? 'damaged' : cond === 'good' && own ? 'home' : 'cleaning', null, ', expected_back = NULL');
        q.run('UPDATE containers SET condition = ? WHERE id = ?', cond, c.id);
        if (!own) notify({ orgId: c.org_id, kind: 'container', message: `${user.org_name} returned container ${c.code} (${cond.replace('_', ' ')}).` });
        break;
      }
      case 'cleaned': if (!['cleaning', 'home'].includes(c.status)) throw bad('Only a container in cleaning can be marked clean'); set('home', null); q.run("UPDATE containers SET condition = 'good' WHERE id = ?", c.id); break;
      case 'damaged': if (c.status === 'retired') throw bad('This container is retired'); set('damaged', null); q.run("UPDATE containers SET condition = 'damaged' WHERE id = ?", c.id); break;
      case 'lost': if (!['out', 'home', 'cleaning'].includes(c.status)) throw bad('This container cannot be marked lost'); set('lost', null); break;
      case 'found': if (c.status !== 'lost') throw bad('Only a lost container can be found'); set('cleaning', null); break;
      case 'retire': set('retired', null); break;
    }
    boxMove(c, user, d.action === 'retire' ? 'retired' : d.action === 'issue' ? 'issued' : d.action === 'return' ? 'returned' : d.action, { partner: d.action === 'issue' ? d.partner_org_id : c.holder_org_id, condition: d.condition, note: d.note });
    audit(user.id, 'container_' + d.action, 'container', c.id, { code: c.code }, ip);
    return { ok: true };
  });
  r.get('/api/containers/overdue', PROV, ({ user }) => ({
    overdue: q.all("SELECT c.*, o.name AS holder_name FROM containers c LEFT JOIN organizations o ON o.id = c.holder_org_id WHERE c.org_id = ? AND c.status = 'out' AND c.expected_back < ? ORDER BY c.expected_back", user.org_id, today()),
  }));

  /* ================= Receipts: cancel (never delete), template ================= */
  r.post('/api/receipts/:id/cancel', requireRole('ngo'), requireManager, ({ user, params, body, ip }) => {
    const rc = q.get('SELECT * FROM receipts WHERE id = ? AND ngo_org_id = ?', params.id, user.org_id); if (!rc) throw notFound('Receipt not found');
    if (rc.status === 'cancelled') throw bad('This receipt is already cancelled');
    const d = v(body, { reason: ['string', { min: 5, max: 300 }] });
    q.run("UPDATE receipts SET status = 'cancelled', cancel_reason = ?, cancelled_at = datetime('now'), cancelled_by = ? WHERE id = ?", d.reason, user.id, rc.id);
    notify({ orgId: rc.provider_org_id, kind: 'receipt', message: `${user.org_name} cancelled donation receipt ${rc.number}. Reason: ${d.reason}` });
    audit(user.id, 'receipt_cancel', 'receipt', rc.id, { number: rc.number }, ip);
    return { ok: true };
  });
  r.patch('/api/receipts/template', requireRole('ngo'), requireManager, ({ user, body, ip }) => {
    const d = v(body, { receipt_footer: ['string', { optional: true, max: 400 }], receipt_signatory: ['string', { optional: true, max: 120 }] });
    q.run('UPDATE organizations SET receipt_footer = ?, receipt_signatory = ? WHERE id = ?', d.receipt_footer ?? null, d.receipt_signatory ?? null, user.org_id);
    audit(user.id, 'receipt_template', 'organization', user.org_id, null, ip);
    return { ok: true };
  });
  r.get('/api/receipts/template', requireRole('ngo'), ({ user }) => q.get('SELECT receipt_footer, receipt_signatory, reg_80g FROM organizations WHERE id = ?', user.org_id));

  /* ================= Recalls: severity, close, evidence ================= */
  const ownRecall = (user, id) => { const rc = q.get('SELECT * FROM recalls WHERE id = ? AND org_id = ?', id, user.org_id); if (!rc) throw notFound('Recall not found'); return rc; };
  r.patch('/api/provider/recalls/:id', PROV, requireManager, ({ user, params, body, ip }) => {
    const rc = ownRecall(user, params.id);
    const d = v(body, { severity: ['string', { optional: true, oneOf: ['low', 'medium', 'high', 'critical'] }], status: ['string', { optional: true, oneOf: ['active', 'investigating', 'closed'] }],
      note: ['string', { optional: true, max: 500 }] });
    if (rc.status === 'closed') throw bad('A closed recall cannot be changed');
    if (d.status === 'closed' && (!d.note || d.note.length < 5)) throw bad('Write a closing note: what was found and what was done', { note: 'required' });
    q.run(`UPDATE recalls SET severity = COALESCE(?, severity), status = COALESCE(?, status), closed_at = CASE WHEN ? = 'closed' THEN datetime('now') ELSE closed_at END,
      closed_note = CASE WHEN ? = 'closed' THEN ? ELSE closed_note END WHERE id = ?`, d.severity ?? null, d.status ?? null, d.status ?? '', d.status ?? '', d.note ?? null, rc.id);
    if (d.status === 'closed') for (const o of [...new Set(json(rc.affected, []).map((h) => h.partner_org_id))]) notify({ orgId: o, kind: 'recall', message: `Recall closed by ${user.org_name}: ${d.note}` });
    audit(user.id, 'recall_update', 'recall', rc.id, d, ip);
    return { ok: true };
  });
  r.get('/api/recalls/:id/files', requireRole(), ({ user, params }) => {
    const rc = q.get('SELECT * FROM recalls WHERE id = ?', params.id); if (!rc) throw notFound('Recall not found');
    const hit = rc.org_id === user.org_id || json(rc.affected, []).some((h) => h.partner_org_id === user.org_id) || user.role === 'admin';
    if (!hit) throw forbidden('Not your recall');
    return { files: q.all('SELECT f.id, f.label, f.created_at, m.filename, m.mime, m.size FROM recall_files f JOIN media m ON m.id = f.media_id WHERE f.recall_id = ? ORDER BY f.id', rc.id) };
  });
  r.post('/api/provider/recalls/:id/files', PROV, requireManager, ({ user, params, body, ip }) => {
    const rc = ownRecall(user, params.id);
    if (q.get('SELECT COUNT(*) AS n FROM recall_files WHERE recall_id = ?', rc.id).n >= 10) throw bad('At most 10 files per recall');
    const label = v(body, { label: ['string', { optional: true, max: 80 }] }).label;
    const m = saveUpload({ filename: body.filename, data: body.data, purpose: 'document', userId: user.id });
    const { id } = q.run('INSERT INTO recall_files (recall_id, media_id, label, user_id) VALUES (?,?,?,?)', rc.id, m.id, label ?? null, user.id);
    audit(user.id, 'recall_file', 'recall', rc.id, { size: m.size }, ip);
    return { id };
  });
  r.get('/api/recalls/:id/files/:fid', requireRole(), ({ user, params, res }) => {
    const rc = q.get('SELECT * FROM recalls WHERE id = ?', params.id); if (!rc) throw notFound('Recall not found');
    const hit = rc.org_id === user.org_id || json(rc.affected, []).some((h) => h.partner_org_id === user.org_id) || user.role === 'admin';
    if (!hit) throw forbidden('Not your recall');
    const m = q.get('SELECT m.* FROM recall_files f JOIN media m ON m.id = f.media_id WHERE f.id = ? AND f.recall_id = ?', params.fid, rc.id); if (!m) throw notFound('File not found');
    return stream(res, m);
  });

  /* ================= Stories: photos ================= */
  r.post('/api/org/story-photo', MEMBER, ({ user, body, ip }) => {
    const m = saveUpload({ filename: body.filename, data: body.data, purpose: 'document', userId: user.id });
    if (m.mime === 'application/pdf') throw bad('Only photos can be added to a story');
    audit(user.id, 'story_photo', 'media', m.id, { size: m.size }, ip);
    return { id: m.id, filename: m.filename };
  });
  // photos of a story: the author's organisation and story reviewers always; everyone once it is published
  r.get('/api/public/stories/:id/photo/:mid', ({ params, res, user }) => {
    const s = q.get('SELECT * FROM stories WHERE id = ?', params.id); if (!s) throw notFound('Story not found');
    const ok = s.status === 'published' || (user && (user.org_id === s.org_id || user.role === 'admin'));
    if (!ok) throw notFound('Story not found');
    if (!json(s.media, []).includes(Number(params.mid))) throw notFound('Photo not found');
    const m = q.get('SELECT * FROM media WHERE id = ?', params.mid); if (!m) throw notFound('Photo not found');
    return stream(res, m);
  });

  /* ================= Billing: promo codes, usage, GST invoice ================= */
  const AS = requireAdmin('settings');
  r.get('/api/admin/promo-codes', AS, () => ({ codes: q.all('SELECT * FROM promo_codes ORDER BY active DESC, id DESC') }));
  r.post('/api/admin/promo-codes', AS, ({ user, body, ip }) => {
    const d = v(body, { code: ['string', { min: 3, max: 24 }], kind: ['string', { oneOf: ['percent', 'fixed'] }], value: ['number', { min: 0.01, max: 1e6 }],
      expires_on: ['string', { optional: true, date: true }], max_uses: ['number', { optional: true, min: 1, max: 1e6, int: true }] });
    const code = d.code.toUpperCase();
    if (!/^[A-Z0-9_-]+$/.test(code)) throw bad('Use letters, numbers, - and _ only', { code: 'invalid' });
    if (d.kind === 'percent' && d.value > 100) throw bad('A percentage cannot be more than 100', { value: 'too high' });
    if (q.get('SELECT id FROM promo_codes WHERE code = ?', code)) throw bad('This code already exists', { code: 'duplicate' });
    const { id } = q.run('INSERT INTO promo_codes (code, kind, value, expires_on, max_uses) VALUES (?,?,?,?,?)', code, d.kind, d.value, d.expires_on ?? null, d.max_uses ?? null);
    audit(user.id, 'promo_create', 'promo_code', id, { code }, ip);
    return { id };
  });
  r.patch('/api/admin/promo-codes/:id', AS, ({ user, params, body, ip }) => {
    const p = q.get('SELECT * FROM promo_codes WHERE id = ?', params.id); if (!p) throw notFound('Code not found');
    const d = v(body, { active: ['bool'] });
    q.run('UPDATE promo_codes SET active = ? WHERE id = ?', d.active, p.id);
    audit(user.id, d.active ? 'promo_on' : 'promo_off', 'promo_code', p.id, null, ip);
    return { ok: true };
  });
  const plans = () => json(cfg('billing').plans, []);
  // price of a plan with an optional promo code, GST added on top
  r.post('/api/billing/quote', MEMBER, ({ body }) => quote(body.plan, body.code));
  r.get('/api/billing/usage', MEMBER, ({ user }) => {
    const plan = plans().find((p) => p.id === (user.plan || 'free')) || { id: user.plan || 'free', name: user.plan || 'Free' };
    const lim = plan.limits || {};
    const used = {
      staff: q.get("SELECT COUNT(*) AS n FROM users WHERE org_id = ? AND status = 'active'", user.org_id).n,
      listings_month: q.get("SELECT COUNT(*) AS n FROM surplus_listings WHERE org_id = ? AND created_at >= date('now','start of month')", user.org_id).n,
      studio_month: q.get("SELECT COUNT(*) AS n FROM studio_assets WHERE org_id = ? AND created_at >= date('now','start of month')", user.org_id).n,
    };
    return { plan: { id: plan.id, name: plan.name }, used, limits: { staff: lim.staff ?? null, listings_month: lim.listings_month ?? null, studio_month: lim.studio_month ?? null },
      period_end: q.get("SELECT period_end FROM subscriptions WHERE org_id = ? AND status = 'active' ORDER BY id DESC LIMIT 1", user.org_id)?.period_end ?? null, gst_percent: gstRate() };
  });
  r.get('/api/billing/invoices/:id/pdf', MEMBER, ({ user, params, res }) => {
    const s = q.get("SELECT * FROM subscriptions WHERE id = ? AND org_id = ? AND status = 'active'", params.id, user.org_id); if (!s) throw notFound('Only paid subscriptions have an invoice');
    const o = q.get('SELECT * FROM organizations WHERE id = ?', user.org_id);
    let no = s.invoice_no;
    if (!no) {
      const y = s.created_at.slice(0, 4);
      no = `WAI/${y}/${String(q.get("SELECT COUNT(*) AS n FROM subscriptions WHERE invoice_no LIKE ?", `WAI/${y}/%`).n + 1).padStart(5, '0')}`;
      q.run('UPDATE subscriptions SET invoice_no = ? WHERE id = ?', no, s.id);
    }
    const base = s.base_amount ?? r2(s.amount / (1 + gstRate() / 100)), gst = s.gst_amount || r2(s.amount - base);
    const seller = cfg('billing');
    const buf = specToPdf({ title: 'Tax invoice', subtitle: `Invoice no. ${no} · ${s.created_at.slice(0, 10)}`, footer: 'This invoice is generated from the payment record. Payment gateway reference: ' + (s.gateway_payment_id || '—'),
      sections: [
        { heading: 'Billed to', paragraphs: [o.legal_name || o.name, o.billing_address || o.address || '', o.gstin ? `GSTIN: ${o.gstin}` : 'GSTIN: not provided'] },
        { heading: 'Seller', paragraphs: [seller.seller_name || 'WasteLess AI', seller.seller_gstin ? `GSTIN: ${seller.seller_gstin}` : 'Seller GSTIN: not set by the administrator'] },
        { heading: 'Details', table: { columns: ['Item', 'Period', 'Amount'], rows: [
          [`${s.plan} plan`, `${s.created_at.slice(0, 10)} – ${s.period_end || '—'}`, `${s.currency} ${base.toFixed(2)}`],
          ...(s.discount ? [[`Promo ${s.promo_code || ''}`, '', `- ${s.currency} ${Number(s.discount).toFixed(2)}`]] : []),
          [`GST ${gstRate()}%`, '', `${s.currency} ${gst.toFixed(2)}`], ['Total paid', '', `${s.currency} ${Number(s.amount).toFixed(2)}`]] } }] });
    res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="invoice-${no.replace(/\//g, '-')}.pdf"`, 'Cache-Control': 'private, no-store' });
    res.end(buf); return RAW;
  });

  /* ================= Organisation profile: legal details, consents ================= */
  r.get('/api/org/details', MEMBER, ({ user }) => {
    const o = q.get('SELECT legal_name, gstin, fssai_no, website, description, service_radius_km, billing_address, pan FROM organizations WHERE id = ?', user.org_id) || {};
    const pan = o.pan ? o.pan.slice(0, 2) + '•••••' + o.pan.slice(-3) : null; // PAN is shown masked
    delete o.pan;
    return { ...o, pan_masked: pan, consents: q.all(`SELECT c.key, c.value, c.version, c.created_at, u.name AS by_name FROM consents c LEFT JOIN users u ON u.id = c.user_id
      WHERE c.id IN (SELECT MAX(id) FROM consents WHERE org_id = ? GROUP BY key) ORDER BY c.key`, user.org_id), consent_version: CONSENT_VERSION };
  });
  r.patch('/api/org/details', MEMBER, requireManager, ({ user, body, ip }) => {
    const d = v(body, { legal_name: ['string', { optional: true, max: 120 }], gstin: ['string', { optional: true, max: 15 }], fssai_no: ['string', { optional: true, max: 14 }],
      pan: ['string', { optional: true, max: 10 }], website: ['string', { optional: true, max: 200 }], description: ['string', { optional: true, max: 600 }],
      service_radius_km: ['number', { optional: true, min: 0.5, max: 200 }], billing_address: ['string', { optional: true, max: 300 }] });
    const errs = {};
    if (d.gstin && !/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/.test(d.gstin.toUpperCase())) errs.gstin = 'must be a 15-character GSTIN';
    if (d.fssai_no && !/^\d{14}$/.test(d.fssai_no)) errs.fssai_no = 'must be the 14-digit FSSAI licence number';
    if (d.pan && !/^[A-Z]{5}\d{4}[A-Z]$/.test(d.pan.toUpperCase())) errs.pan = 'must be a 10-character PAN';
    if (d.website && !/^https:\/\/[^\s/$.?#].[^\s]*$/i.test(d.website)) errs.website = 'must start with https://';
    if (Object.keys(errs).length) throw bad('Please check the highlighted fields', errs);
    const keys = ['legal_name', 'gstin', 'fssai_no', 'website', 'description', 'service_radius_km', 'billing_address'].filter((k) => k in body);
    for (const k of keys) q.run(`UPDATE organizations SET ${k} = ? WHERE id = ?`, d[k] === undefined ? null : (k === 'gstin' ? d[k].toUpperCase() : d[k]), user.org_id);
    if ('pan' in body && d.pan) q.run('UPDATE organizations SET pan = ? WHERE id = ?', d.pan.toUpperCase(), user.org_id); // an empty field keeps the saved PAN
    audit(user.id, 'org_details', 'organization', user.org_id, { fields: keys.concat('pan' in body && d.pan ? ['pan'] : []) }, ip); // values are not logged
    return { ok: true };
  });
  const CONSENT_KEYS = ['terms', 'privacy', 'food_safety', 'public_listing', 'marketing'];
  r.post('/api/org/consents', MEMBER, requireManager, ({ user, body, ip }) => {
    const d = v(body, { key: ['string', { oneOf: CONSENT_KEYS }], value: ['bool'] });
    if (['terms', 'privacy', 'food_safety'].includes(d.key) && !d.value) throw bad('This agreement is needed to use the platform. To withdraw it, close the account from Settings.');
    q.run('INSERT INTO consents (org_id, user_id, key, value, version) VALUES (?,?,?,?,?)', user.org_id, user.id, d.key, d.value, CONSENT_VERSION);
    audit(user.id, 'consent', 'organization', user.org_id, d, ip);
    return { ok: true };
  });

  /* ================= Support: rating, internal notes, assignment ================= */
  r.post('/api/support/tickets/:id/rate', MEMBER, ({ user, params, body, ip }) => {
    const t = q.get('SELECT * FROM support_tickets WHERE id = ? AND org_id = ?', params.id, user.org_id); if (!t) throw notFound('Ticket not found');
    if (!['solved', 'closed'].includes(t.status)) throw bad('You can rate a ticket after it is solved');
    const d = v(body, { rating: ['number', { min: 1, max: 5, int: true }], note: ['string', { optional: true, max: 400 }] });
    q.run('UPDATE support_tickets SET rating = ?, rating_note = ? WHERE id = ?', d.rating, d.note ?? null, t.id);
    audit(user.id, 'ticket_rate', 'support_ticket', t.id, { rating: d.rating }, ip);
    return { ok: true };
  });
  const SA = requireAdmin('support');
  r.get('/api/admin/support/:id/notes', SA, ({ params }) => ({
    notes: q.all('SELECT n.*, u.name AS author FROM support_notes n LEFT JOIN users u ON u.id = n.author_id WHERE n.ticket_id = ? ORDER BY n.id', params.id),
    admins: q.all("SELECT id, name FROM users WHERE role = 'admin' AND status = 'active' AND (admin_role IN ('super','support') OR admin_role IS NULL) ORDER BY name"),
  }));
  r.post('/api/admin/support/:id/notes', SA, ({ user, params, body, ip }) => {
    if (!q.get('SELECT id FROM support_tickets WHERE id = ?', params.id)) throw notFound('Ticket not found');
    const d = v(body, { body: ['string', { min: 2, max: 2000 }] });
    const { id } = q.run('INSERT INTO support_notes (ticket_id, author_id, body) VALUES (?,?,?)', params.id, user.id, d.body);
    audit(user.id, 'ticket_note', 'support_ticket', Number(params.id), null, ip);
    return { id };
  });
  r.patch('/api/admin/support/:id/assign', SA, ({ user, params, body, ip }) => {
    const t = q.get('SELECT * FROM support_tickets WHERE id = ?', params.id); if (!t) throw notFound('Ticket not found');
    const to = body.admin_id === null || body.admin_id === '' ? null : Number(body.admin_id);
    if (to !== null && !q.get("SELECT id FROM users WHERE id = ? AND role = 'admin' AND status = 'active'", to)) throw bad('Choose an active administrator');
    q.run("UPDATE support_tickets SET assigned_to = ?, updated_at = datetime('now') WHERE id = ?", to, t.id);
    if (to && to !== user.id) notify({ userId: to, kind: 'support', message: `Ticket #${t.id} was assigned to you: ${t.subject}` });
    audit(user.id, 'ticket_assign', 'support_ticket', t.id, { to }, ip);
    return { ok: true };
  });
  r.get('/api/admin/support-stats', SA, () => ({
    rating: q.get('SELECT ROUND(AVG(rating),2) AS avg, COUNT(rating) AS n FROM support_tickets WHERE rating IS NOT NULL'),
    by_admin: q.all("SELECT u.name, COUNT(*) AS n, SUM(t.status IN ('open','in_progress')) AS open FROM support_tickets t JOIN users u ON u.id = t.assigned_to GROUP BY u.id ORDER BY n DESC"),
    unassigned: q.get("SELECT COUNT(*) AS n FROM support_tickets WHERE assigned_to IS NULL AND status IN ('open','in_progress')").n,
  }));

  /* ================= Notification categories ================= */
  r.get('/api/notify/categories', requireRole(), ({ user }) => {
    const p = json(user.notif_prefs, {});
    return { categories: Object.keys(NOTIFY_CATEGORIES), muted: Array.isArray(p.muted) ? p.muted : [] };
  });
  r.patch('/api/notify/categories', requireRole(), ({ user, body }) => {
    const muted = Array.isArray(body.muted) ? body.muted.filter((k) => k in NOTIFY_CATEGORIES && k !== 'safety') : []; // food-safety alerts cannot be muted
    const p = { ...json(q.get('SELECT notif_prefs FROM users WHERE id = ?', user.id).notif_prefs, {}), muted };
    q.run('UPDATE users SET notif_prefs = ? WHERE id = ?', JSON.stringify(p), user.id);
    return { ok: true, muted };
  });

  /* ================= Mess RSVP: cut-off, buffer, history ================= */
  r.patch('/api/provider/rsvp/settings', PROV, requireManager, ({ user, body }) => {
    const d = v(body, { rsvp_cutoff_hour: ['number', { min: 0, max: 23, int: true }], rsvp_buffer_pct: ['number', { min: 0, max: 50 }] });
    q.run('UPDATE organizations SET rsvp_cutoff_hour = ?, rsvp_buffer_pct = ? WHERE id = ?', d.rsvp_cutoff_hour, d.rsvp_buffer_pct, user.org_id);
    return { ok: true };
  });
  r.get('/api/provider/rsvp/history', PROV, ({ user }) => {
    const o = q.get('SELECT rsvp_cutoff_hour, rsvp_buffer_pct FROM organizations WHERE id = ?', user.org_id);
    return { settings: { rsvp_cutoff_hour: o.rsvp_cutoff_hour ?? 21, rsvp_buffer_pct: o.rsvp_buffer_pct ?? 5 },
      history: q.all('SELECT rsvp_date AS date, meal_slot AS slot, SUM(eating) AS yes, SUM(1 - eating) AS no FROM mess_rsvps WHERE org_id = ? AND rsvp_date BETWEEN ? AND ? GROUP BY rsvp_date, meal_slot ORDER BY rsvp_date DESC, meal_slot', user.org_id, addDays(today(), -14), addDays(today(), -1)) };
  });

  /* ================= Special days: repeat yearly ================= */
  r.post('/api/provider/events/repeat', PROV, requireManager, ({ user }) => {
    // copies events marked "every year" to next year's date if not added yet
    let n = 0;
    for (const e of q.all('SELECT * FROM org_events WHERE org_id = ? AND repeat_yearly = 1 AND event_date >= ?', user.org_id, addDays(today(), -366))) {
      const nd = String(Number(e.event_date.slice(0, 4)) + 1) + e.event_date.slice(4);
      if (nd < today() || q.get('SELECT id FROM org_events WHERE org_id = ? AND event_date = ?', user.org_id, nd)) continue;
      const ne = e.end_date ? String(Number(e.end_date.slice(0, 4)) + 1) + e.end_date.slice(4) : null;
      q.run('INSERT INTO org_events (org_id, event_date, name, end_date, category, demand_pct, repeat_yearly, note) VALUES (?,?,?,?,?,?,1,?)', user.org_id, nd, e.name, ne, e.category, e.demand_pct, e.note);
      n++;
    }
    return { added: n, message: n ? `${n} event(s) added for next year. Check the dates — festivals can move.` : 'Nothing new to add' };
  });
}

// ---- promo price quote, shared with the order route
export function quote(planId, code) {
  const plan = json(cfg('billing').plans, []).find((p) => p.id === planId);
  if (!plan || !plan.amount) throw bad('Choose a paid plan');
  const gst = gstRate();
  let discount = 0, promo = null;
  if (code) {
    promo = q.get('SELECT * FROM promo_codes WHERE code = ? AND active = 1', String(code).trim().toUpperCase());
    if (!promo) throw bad('This promo code is not valid', { code: 'invalid' });
    if (promo.expires_on && promo.expires_on < today()) throw bad('This promo code has expired', { code: 'expired' });
    if (promo.max_uses && promo.used >= promo.max_uses) throw bad('This promo code has been used up', { code: 'used' });
    discount = promo.kind === 'percent' ? r2(plan.amount * promo.value / 100) : Math.min(plan.amount, promo.value);
  }
  const base = r2(plan.amount - discount), tax = r2(base * gst / 100);
  return { plan: plan.id, name: plan.name, list_price: plan.amount, discount, base, gst_percent: gst, gst: tax, total: r2(base + tax), currency: plan.currency || 'INR', code: promo?.code || null };
}
