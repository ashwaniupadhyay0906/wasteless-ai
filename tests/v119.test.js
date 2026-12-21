// v1.19: suppliers, purchase orders and stock ledger, partial pickup approval, container life cycle, receipts cancel,
// recalls severity and evidence, story consent, promo codes and GST quote, org legal details, consents, support rating and notes,
// notification categories, RSVP cut-off, special-day details, menu prices.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wl119-'));
process.env.DB_FILE = path.join(tmp, 'test.db');
process.env.UPLOAD_DIR = path.join(tmp, 'uploads');
process.env.DOCUMENT_DIR = path.join(tmp, 'documents');
process.env.AI_SERVICE_URL = 'off';
process.env.WEATHER = 'off';
process.env.QUIET = 'true';

const { q } = await import('../server/db.js');
const { hashPassword } = await import('../server/lib/auth.js');
const { setCfg } = await import('../server/config-store.js');
const { server } = await import('../server/index.js');
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;
const closers = [() => server.close()];
test.after(() => { closers.forEach((c) => c()); fs.rmSync(tmp, { recursive: true, force: true }); });

const PW = 'Strong-pass-123';
const K = q.run("INSERT INTO organizations (name, kind, org_type, verified) VALUES ('Kitchen', 'provider', 'restaurant', 1)").id;
const N = q.run("INSERT INTO organizations (name, kind, org_type, verified) VALUES ('Helping Hands', 'partner', 'ngo', 1)").id;
const N2 = q.run("INSERT INTO organizations (name, kind, org_type, verified) VALUES ('Other NGO', 'partner', 'ngo', 1)").id;
const kid = q.run("INSERT INTO users (email, name, password_hash, role, status, org_id, org_role) VALUES ('k@t.in', 'K', ?, 'provider', 'active', ?, 'manager')", hashPassword(PW), K).id;
const sid = q.run("INSERT INTO users (email, name, password_hash, role, status, org_id, org_role) VALUES ('s@t.in', 'Staff', ?, 'provider', 'active', ?, 'staff')", hashPassword(PW), K).id;
q.run("INSERT INTO users (email, name, password_hash, role, status, org_id, org_role) VALUES ('n@t.in', 'N', ?, 'ngo', 'active', ?, 'manager')", hashPassword(PW), N);
q.run("INSERT INTO users (email, name, password_hash, role, status, org_id, org_role) VALUES ('n2@t.in', 'N2', ?, 'ngo', 'active', ?, 'manager')", hashPassword(PW), N2);
const aid = q.run("INSERT INTO users (email, name, password_hash, role, status, admin_role) VALUES ('a@t.in', 'Admin', ?, 'admin', 'active', 'super')", hashPassword(PW)).id;
const mid = q.run("INSERT INTO users (email, name, password_hash, role, status, admin_role) VALUES ('m@t.in', 'Mod', ?, 'admin', 'active', 'moderator')", hashPassword(PW)).id;

const call = async (method, p, tok, body) => { const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined }); const ct = r.headers.get('content-type') || ''; return { status: r.status, data: ct.includes('json') ? await r.json() : await r.arrayBuffer() }; };
const post = (p, b, t) => call('POST', p, t, b);
const login = async (email, portal = 'public') => (await post('/api/auth/login', { email, password: PW, portal, api: true })).data.token;
const tk = await login('k@t.in'), ts = await login('s@t.in'), tn = await login('n@t.in'), tn2 = await login('n2@t.in');
const ta = await login('a@t.in', 'admin'), tm = await login('m@t.in', 'admin');

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const L = q.run("INSERT INTO surplus_listings (org_id, title, quantity, meals_estimate, best_before, otp_hash, otp_plain) VALUES (?, 'Dal rice', 20, 20, datetime('now','+5 hours'), 'h', '123456')", K).id;


const patch = (p, b, t) => call('PATCH', p, t, b);
const future = (h) => new Date(Date.now() + h * 36e5).toISOString();

test('suppliers, purchase order, receiving and an append-only stock ledger', async () => {
  const s = await post('/api/provider/suppliers', { name: 'Veg supplier', lead_days: 2 }, tk);
  assert.equal(s.status, 200);
  assert.equal((await post('/api/provider/suppliers', { name: 'Veg supplier' }, tk)).status, 400, 'duplicate name');
  assert.equal((await post('/api/provider/suppliers', { name: 'X supplier' }, ts)).status, 403, 'staff cannot add suppliers');
  assert.equal((await post('/api/provider/purchase-orders', { items: [] }, tk)).status, 400);
  const po = await post('/api/provider/purchase-orders', { supplier_id: s.data.id, status: 'ordered', items: [{ name: 'Onion', quantity: 10, unit: 'kg', unit_price: 30 }] }, tk);
  assert.equal(po.status, 200);
  const it = q.get('SELECT id FROM po_items WHERE po_id = ?', po.data.id).id;
  assert.equal((await post(`/api/provider/purchase-orders/${po.data.id}/receive`, { lines: [{ item_id: it, quantity: 50, expiry_at: future(100) }] }, tk)).status, 400, 'more than ordered');
  assert.equal((await post(`/api/provider/purchase-orders/${po.data.id}/receive`, { lines: [{ item_id: it, quantity: 4, expiry_at: future(-1) }] }, tk)).status, 400, 'expired on arrival');
  assert.equal((await post(`/api/provider/purchase-orders/${po.data.id}/receive`, { lines: [{ item_id: it, quantity: 4, expiry_at: future(100), batch_no: 'B1' }] }, tk)).status, 200);
  assert.equal(q.get('SELECT status FROM purchase_orders WHERE id = ?', po.data.id).status, 'partly_received');
  const b = q.get("SELECT * FROM inventory_batches WHERE org_id = ? AND batch_no = 'B1'", K);
  assert.equal(b.unit_price, 30); assert.equal(b.supplier_id, s.data.id);
  const sum = (await call('GET', '/api/provider/stock-summary', tk)).data;
  assert.equal(sum.value, 120);
  // use part, then all: both are written to the ledger
  assert.equal((await patch(`/api/provider/inventory/${b.id}`, { quantity: 1.5, reason: 'lunch' }, tk)).status, 200);
  assert.equal((await patch(`/api/provider/inventory/${b.id}`, { status: 'used' }, tk)).status, 200);
  const moves = (await call('GET', '/api/provider/stock-moves', tk)).data.moves.map((m) => m.kind);
  assert.deepEqual(moves.slice(0, 3), ['used', 'used', 'received']);
  assert.equal((await call('GET', '/api/provider/stock-moves', tn)).status, 403);
  // expired stock cannot be donated, also on the server
  const old = q.run("INSERT INTO inventory_batches (org_id, name, quantity, unit, expiry_at) VALUES (?, 'Milk', 2, 'litres', datetime('now','-1 hour'))", K).id;
  assert.equal((await patch(`/api/provider/inventory/${old}`, { status: 'donated' }, tk)).status, 400);
});

test('partial approval splits the listing; decline carries a reason; reschedule stays before best-before', async () => {
  const L = q.run("INSERT INTO surplus_listings (org_id, title, quantity, unit, meals_estimate, best_before) VALUES (?, 'Rice', 30, 'meals', 30, datetime('now','+6 hours'))", K).id;
  const r1 = q.run("INSERT INTO pickup_requests (listing_id, partner_org_id) VALUES (?, ?)", L, N).id;
  const r2 = q.run("INSERT INTO pickup_requests (listing_id, partner_org_id) VALUES (?, ?)", L, N2).id;
  assert.equal((await patch(`/api/provider/requests/${r1}`, { action: 'accept', quantity: 40 }, tk)).status, 400, 'more than listed');
  assert.equal((await patch(`/api/provider/requests/${r1}`, { action: 'accept', quantity: 12 }, tk)).status, 200);
  assert.equal(q.get('SELECT quantity FROM surplus_listings WHERE id = ?', L).quantity, 12);
  const rest = q.get("SELECT * FROM surplus_listings WHERE org_id = ? AND title = 'Rice' AND id != ?", K, L);
  assert.equal(rest.quantity, 18); assert.equal(rest.status, 'open');
  const other = q.get('SELECT * FROM pickup_requests WHERE id = ?', r2);
  assert.equal(other.status, 'requested'); assert.equal(other.listing_id, rest.id, 'the other NGO keeps its request on the remaining food');
  assert.equal((await patch(`/api/provider/requests/${r2}`, { action: 'reject', reason: 'Too far for safe transport' }, tk)).status, 200);
  assert.equal(q.get('SELECT reject_reason FROM pickup_requests WHERE id = ?', r2).reject_reason, 'Too far for safe transport');
  assert.equal((await patch(`/api/provider/requests/${r1}`, { action: 'reschedule', pickup_at: future(9) }, tk)).status, 400, 'after best-before');
  assert.equal((await patch(`/api/provider/requests/${r1}`, { action: 'reschedule', pickup_at: future(2) }, tk)).status, 200);
});

test('container life cycle: issue, return, cleaning, damaged, lost, history', async () => {
  await post('/api/containers', { count: 1, prefix: 'T' }, tk);
  const c = q.get("SELECT * FROM containers WHERE org_id = ? AND code = 'T001'", K);
  assert.equal((await call('GET', '/api/containers/lookup?code=WLC:T001', tk)).data.container.id, c.id);
  assert.equal((await call('GET', '/api/containers/lookup?code=T001', tn)).status, 404, 'an NGO that does not hold it cannot look it up');
  assert.equal((await post(`/api/containers/${c.id}/action`, { action: 'issue', partner_org_id: N, expected_back: '2000-01-01' }, tk)).status, 400);
  assert.equal((await post(`/api/containers/${c.id}/action`, { action: 'issue', partner_org_id: N }, tk)).status, 200);
  assert.equal((await post(`/api/containers/${c.id}/action`, { action: 'lost' }, tn)).status, 403, 'holder can only return');
  assert.equal((await post(`/api/containers/${c.id}/action`, { action: 'return', condition: 'needs_cleaning' }, tn)).status, 200);
  assert.equal(q.get('SELECT status FROM containers WHERE id = ?', c.id).status, 'cleaning');
  assert.equal((await post(`/api/containers/${c.id}/action`, { action: 'cleaned' }, tk)).status, 200);
  assert.equal((await post(`/api/containers/${c.id}/action`, { action: 'lost' }, ts)).status, 403, 'staff cannot mark lost');
  assert.equal((await post(`/api/containers/${c.id}/action`, { action: 'damaged', note: 'cracked lid' }, tk)).status, 200);
  const h = (await call('GET', '/api/containers/moves', tk)).data.moves.filter((m) => m.code === 'T001').map((m) => m.action);
  assert.deepEqual(h, ['damaged', 'cleaned', 'returned', 'issued']);
});

test('receipts are cancelled with a reason, never deleted; verification shows it', async () => {
  q.run("UPDATE organizations SET reg_80g = 'AAATH1234F' WHERE id = ?", N);
  const L = q.run("INSERT INTO surplus_listings (org_id, title, quantity, meals_estimate, best_before, status) VALUES (?, 'Roti', 10, 10, datetime('now','+2 hours'), 'delivered')", K).id;
  const r = q.run("INSERT INTO pickup_requests (listing_id, partner_org_id, status, meals_delivered, delivered_at) VALUES (?, ?, 'delivered', 10, datetime('now'))", L, N).id;
  const rc = await post(`/api/ngo/requests/${r}/receipt`, { value_amount: 500 }, tn);
  assert.equal(rc.status, 200);
  assert.equal((await post(`/api/receipts/${rc.data.id}/cancel`, { reason: 'x' }, tn)).status, 400);
  assert.equal((await post(`/api/receipts/${rc.data.id}/cancel`, { reason: 'Value was entered wrong' }, tk)).status, 403, 'only the NGO that issued it');
  assert.equal((await post(`/api/receipts/${rc.data.id}/cancel`, { reason: 'Value was entered wrong' }, tn)).status, 200);
  const row = q.get('SELECT * FROM receipts WHERE id = ?', rc.data.id);
  assert.equal(row.status, 'cancelled');
  const v = await call('GET', `/api/public/verify/${row.ledger_hash}`);
  assert.equal(v.data.receipt.status, 'cancelled');
  assert.equal((await patch('/api/receipts/template', { receipt_signatory: 'A. Sharma, Secretary' }, tn)).status, 200);
});

test('recalls: severity, closing needs a note, evidence visible only to those involved', async () => {
  const L = q.run("INSERT INTO surplus_listings (org_id, title, quantity, meals_estimate, best_before, status) VALUES (?, 'Paneer', 5, 5, datetime('now','+2 hours'), 'delivered')", K).id;
  q.run("INSERT INTO pickup_requests (listing_id, partner_org_id, status) VALUES (?, ?, 'delivered')", L, N);
  const rc = await post('/api/provider/recalls', { listing_id: L, reason: 'Supplier batch spoiled', severity: 'critical' }, tk);
  assert.equal(rc.status, 200);
  assert.equal(q.get('SELECT severity FROM recalls WHERE id = ?', rc.data.id).severity, 'critical');
  assert.equal((await patch(`/api/provider/recalls/${rc.data.id}`, { status: 'closed' }, tk)).status, 400);
  const f = await post(`/api/provider/recalls/${rc.data.id}/files`, { filename: 'lab.png', data: PNG }, tk);
  assert.equal(f.status, 200);
  assert.equal((await call('GET', `/api/recalls/${rc.data.id}/files`, tn)).data.files.length, 1);
  assert.equal((await call('GET', `/api/recalls/${rc.data.id}/files`, tn2)).status, 403);
  assert.equal((await patch(`/api/provider/recalls/${rc.data.id}`, { status: 'closed', note: 'Batch destroyed, supplier changed' }, tk)).status, 200);
  assert.equal((await patch(`/api/provider/recalls/${rc.data.id}`, { severity: 'low' }, tk)).status, 400, 'closed recalls stay closed');
});

test('stories need consent; photos stay private until published; rejection needs a note', async () => {
  const base = { title: 'Food for 40 kids', body: 'Our lunch surplus reached the shelter before 3 pm today.' };
  assert.equal((await post('/api/provider/stories', base, tk)).status, 400);
  const ph = await post('/api/org/story-photo', { filename: 'a.png', data: PNG }, tk);
  assert.equal((await post('/api/provider/stories', { ...base, media: [ph.data.id], consent: { true_story: true, permission: true } }, tk)).status, 400, 'photo consent needed');
  const s = await post('/api/ngo/stories', { ...base, consent: { true_story: true, permission: true } }, tn);
  assert.equal(s.status, 200);
  const s2 = await post('/api/provider/stories', { ...base, media: [ph.data.id], consent: { true_story: true, permission: true, photo_people: true } }, tk);
  assert.equal((await call('GET', `/api/public/stories/${s2.data.id}/photo/${ph.data.id}`)).status, 404, 'private before publishing');
  assert.equal((await patch(`/api/admin/stories/${s2.data.id}`, { status: 'rejected' }, ta)).status, 400);
  assert.equal((await patch(`/api/admin/stories/${s2.data.id}`, { status: 'published' }, ta)).status, 200);
  assert.equal((await call('GET', `/api/public/stories/${s2.data.id}/photo/${ph.data.id}`)).status, 200);
});

test('promo codes and GST quote', async () => {
  assert.equal((await post('/api/admin/promo-codes', { code: 'HALF', kind: 'percent', value: 150 }, ta)).status, 400);
  assert.equal((await post('/api/admin/promo-codes', { code: 'HALF', kind: 'percent', value: 50 }, tm)).status, 403);
  assert.equal((await post('/api/admin/promo-codes', { code: 'HALF', kind: 'percent', value: 50, max_uses: 1 }, ta)).status, 200);
  const qt = await post('/api/billing/quote', { plan: 'pro', code: 'half' }, tk);
  assert.equal(qt.status, 200);
  assert.equal(qt.data.base, qt.data.list_price / 2);
  assert.equal(qt.data.total, Math.round((qt.data.base * 1.18) * 100) / 100);
  q.run("UPDATE promo_codes SET used = 1 WHERE code = 'HALF'");
  assert.equal((await post('/api/billing/quote', { plan: 'pro', code: 'HALF' }, tk)).status, 400, 'used up');
  assert.equal((await post('/api/billing/order', { plan: 'pro' }, tk)).status, 400, 'no gateway keys: honest error, no fake order');
  const u = (await call('GET', '/api/billing/usage', tk)).data;
  assert.equal(u.limits.staff, null);
});

test('organisation legal details are validated, PAN is masked, consents are versioned', async () => {
  assert.equal((await patch('/api/org/details', { gstin: '123' }, tk)).status, 400);
  assert.equal((await patch('/api/org/details', { website: 'http://x.in' }, tk)).status, 400);
  assert.equal((await patch('/api/org/details', { pan: 'ABCDE1234F', fssai_no: '12345678901234' }, ts)).status, 403);
  assert.equal((await patch('/api/org/details', { pan: 'abcde1234f', fssai_no: '12345678901234' }, tk)).status, 200);
  const d = (await call('GET', '/api/org/details', tk)).data;
  assert.equal(d.pan_masked, 'AB•••••34F'); assert.equal(d.pan, undefined);
  assert.ok(!JSON.stringify(q.all("SELECT details FROM audit_logs WHERE action = 'org_details'")).includes('ABCDE1234F'), 'PAN is not written to the audit log');
  assert.equal((await post('/api/org/consents', { key: 'terms', value: true }, tk)).status, 200);
  assert.equal((await post('/api/org/consents', { key: 'terms', value: false }, tk)).status, 400);
  assert.equal((await post('/api/org/consents', { key: 'marketing', value: false }, tk)).status, 200);
  assert.equal((await call('GET', '/api/org/details', tk)).data.consents.length, 2);
});

test('support: rating after solving, internal notes and assignment for admins only', async () => {
  const t1 = await post('/api/support/tickets', { category: 'other', subject: 'Help with report', body: 'The weekly report did not arrive.' }, tk);
  assert.equal(t1.status, 200);
  assert.equal((await post(`/api/support/tickets/${t1.data.id}/rate`, { rating: 5 }, tk)).status, 400);
  assert.equal((await post(`/api/admin/support/${t1.data.id}/notes`, { body: 'Checked mail log' }, ta)).status, 200);
  assert.equal((await post(`/api/admin/support/${t1.data.id}/notes`, { body: 'x y' }, tk)).status, 403);
  assert.equal((await patch(`/api/admin/support/${t1.data.id}/assign`, { admin_id: aid }, ta)).status, 200);
  await post(`/api/admin/support/${t1.data.id}/reply`, { status: 'solved' }, ta);
  assert.equal((await post(`/api/support/tickets/${t1.data.id}/rate`, { rating: 4 }, tk)).status, 200);
  assert.equal((await call('GET', '/api/admin/support-stats', ta)).data.rating.avg, 4);
  assert.ok(!JSON.stringify((await call('GET', '/api/support/tickets', tk)).data).includes('Checked mail log'), 'internal notes never reach the customer');
});

test('notification categories: food safety cannot be muted', async () => {
  const r = await patch('/api/notify/categories', { muted: ['billing', 'safety'] }, tk);
  assert.deepEqual(r.data.muted, ['billing']);
});

test('RSVP cut-off, special-day details and menu price', async () => {
  assert.equal((await patch('/api/provider/rsvp/settings', { rsvp_cutoff_hour: 0, rsvp_buffer_pct: 10 }, tk)).status, 200);
  const code = 'RSVPCODE'; q.run('UPDATE organizations SET rsvp_code = ? WHERE id = ?', code, K);
  const tomorrow = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
  assert.equal((await post(`/api/public/rsvp/${code}`, { member: 'R12', date: tomorrow, answers: { lunch: true } })).status, 400, 'closed after the cut-off');
  assert.equal((await post('/api/provider/events', { event_date: '2027-03-10', end_date: '2027-03-01', name: 'Exams' }, tk)).status, 400);
  assert.equal((await post('/api/provider/events', { event_date: '2027-03-01', end_date: '2027-03-05', name: 'Exams', category: 'exam', demand_pct: -20, repeat_yearly: true }, tk)).status, 200);
  assert.equal(q.get("SELECT demand_pct FROM org_events WHERE org_id = ? AND event_date = '2027-03-01'", K).demand_pct, -20);
  const it = await post('/api/provider/items', { name: 'Veg thali', price: 80, serving_size: '1 plate' }, tk);
  assert.equal(q.get('SELECT price FROM food_items WHERE id = ?', it.data.id).price, 80);
  assert.equal((await patch(`/api/provider/items/${it.data.id}`, { price: 90 }, tk)).status, 200);
  assert.equal(q.get('SELECT price FROM food_items WHERE id = ?', it.data.id).price, 90);
});
