// v1.14: kitchen checklist, listing photo, certificate in the ledger, weekly email, recall acknowledgement,
// container reminder, volunteer edit, staff roles and removal, single notification read, plan prices,
// backup restore scheduling, complaint assignment, document expiry, admin overview range, no handover codes for NGOs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wl114-'));
process.env.DB_FILE = path.join(tmp, 'test.db');
process.env.UPLOAD_DIR = path.join(tmp, 'uploads');
process.env.DOCUMENT_DIR = path.join(tmp, 'documents');
process.env.AI_SERVICE_URL = 'off';
process.env.WEATHER = 'off';
process.env.QUIET = 'true';

const { q } = await import('../server/db.js');
const { hashPassword } = await import('../server/lib/auth.js');
const { setCfg } = await import('../server/config-store.js');
const { weeklyReports, documentExpiryJob } = await import('../server/routes/v114.js');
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

test('kitchen checklist reflects real records', async () => {
  const r = await call('GET', '/api/provider/checklist', tk);
  assert.equal(r.status, 200);
  assert.equal(r.data.steps.length, 5);
  assert.equal(r.data.steps.find((s) => s.key === 'listing').done, true);
  assert.equal(r.data.steps.find((s) => s.key === 'log').done, false);
  assert.equal((await call('GET', '/api/provider/checklist', tn)).status, 403);
});

test('listing photo: only images, served to the kitchen and NGOs, NGO list hides handover codes', async () => {
  assert.equal((await post(`/api/provider/listings/${L}/photo`, { photo: 'data:text/html;base64,PGI+' }, tk)).status, 400);
  assert.equal((await post(`/api/provider/listings/${L}/photo`, { photo: PNG }, tn)).status, 403);
  assert.equal((await post(`/api/provider/listings/${L}/photo`, { photo: PNG }, tk)).status, 200);
  const g = await call('GET', `/api/listings/${L}/photo`, tn);
  assert.equal(g.status, 200); assert.ok(g.data.byteLength > 50);
  const list = await call('GET', '/api/ngo/listings', tn);
  const it = list.data.listings.find((x) => x.id === L);
  assert.ok(it, 'listing visible'); assert.equal(it.has_photo, true);
  assert.equal(it.otp_plain, undefined); assert.equal(it.otp_hash, undefined); assert.equal(it.photo, undefined);
});

test('impact certificate needs a delivery, then is written to the ledger once and verifies', async () => {
  assert.equal((await post('/api/provider/certificate', {}, tk)).status, 400);
  q.run("INSERT INTO pickup_requests (listing_id, partner_org_id, status, meals_delivered, delivered_at) VALUES (?, ?, 'delivered', 18, datetime('now'))", L, N);
  const a = await post('/api/provider/certificate', {}, tk), b = await post('/api/provider/certificate', {}, tk);
  assert.equal(a.status, 200); assert.match(a.data.hash, /^[a-f0-9]{64}$/); assert.equal(a.data.hash, b.data.hash);
  const v = await call('GET', '/api/public/verify/' + a.data.hash);
  assert.equal(v.data.payload.meals, 18); assert.equal(v.data.intact, true);
});

test('weekly email goes only to kitchens that switched it on, and only with email connected', async () => {
  q.run("INSERT INTO food_items (org_id, name) VALUES (?, 'Rice')", K);
  const item = q.get('SELECT id FROM food_items WHERE org_id = ?', K).id;
  q.run("INSERT INTO daily_logs (org_id, item_id, log_date, prepared, sold, wasted) VALUES (?, ?, date('now','-2 days'), 100, 80, 20)", K, item);
  assert.equal(await weeklyReports(true), 0, 'not switched on');
  assert.equal((await post('/api/org/weekly-report', { on: true }, ts)).status, 403, 'staff cannot change it');
  assert.equal((await post('/api/org/weekly-report', { on: true }, tk)).data.on, true);
  assert.equal(await weeklyReports(true), 0, 'email not connected: nothing sent, nothing claimed');
  const got = [];
  const srv = net.createServer((s) => {
    let data = false, buf = '';
    s.write('220 t\r\n');
    s.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\r\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 2);
      if (data) { if (line === '.') { data = false; got.push(1); s.write('250 ok\r\n'); } continue; }
      const c = line.slice(0, 4).toUpperCase();
      if (c === 'EHLO') s.write('250-t\r\n250 AUTH LOGIN\r\n'); else if (c === 'AUTH') s.write('334 x\r\n'); else if (c === 'DATA') { data = true; s.write('354 go\r\n'); }
      else if (c === 'QUIT') { s.write('221 bye\r\n'); s.end(); } else if (/^[A-Za-z0-9+/=]+$/.test(line) && line.length < 40 && !['MAIL', 'RCPT'].includes(c)) s.write(got.auth ? '235 ok\r\n' : (got.auth = 1, '334 y\r\n')); else s.write('250 ok\r\n'); } });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); closers.push(() => srv.close());
  setCfg('email', { host: '127.0.0.1', port: srv.address().port, user: 'm@t.in', pass: 'x', from: 'noreply@t.in' });
  const n = await weeklyReports(true);
  assert.equal(n, 1, 'one manager emailed (staff are not)');
});

test('recall acknowledgement only by an NGO the recall reached', async () => {
  const rc = q.run('INSERT INTO recalls (org_id, listing_id, reason, affected) VALUES (?,?,?,?)', K, L, 'Smelled sour', JSON.stringify([{ partner_org_id: N, partner_name: 'Helping Hands' }])).id;
  assert.equal((await post(`/api/ngo/recalls/${rc}/ack`, {}, tn2)).status, 404);
  assert.equal((await post(`/api/ngo/recalls/${rc}/ack`, { note: 'Thrown away' }, tn)).status, 200);
  assert.equal((await post(`/api/ngo/recalls/${rc}/ack`, {}, tn)).status, 200, 'second press is harmless');
  const acks = await call('GET', '/api/recall-acks', tk);
  assert.equal(acks.data.acks.length, 1); assert.equal(acks.data.acks[0].org_name, 'Helping Hands');
});

test('container reminder goes to the NGO holding it, at most once a day', async () => {
  const c = q.run("INSERT INTO containers (org_id, code, holder_org_id, status) VALUES (?, 'BX001', ?, 'out')", K, N).id;
  assert.equal((await post(`/api/containers/${c}/remind`, {}, tk)).status, 200);
  assert.equal((await post(`/api/containers/${c}/remind`, {}, tk)).status, 400);
  assert.ok(q.get("SELECT id FROM notifications WHERE org_id = ? AND message LIKE '%BX001%'", N));
});

test('volunteer email and edit', async () => {
  assert.equal((await post('/api/ngo/volunteers', { name: 'Ravi', email: 'bad' }, tn)).status, 400);
  const id = (await post('/api/ngo/volunteers', { name: 'Ravi', phone: '9876543210', email: 'Ravi@x.in' }, tn)).data.id;
  assert.equal((await call('PATCH', `/api/ngo/volunteers/${id}`, tn, { name: 'Ravi Kumar', vehicle: 'Bike' })).status, 200);
  const v = q.get('SELECT * FROM volunteers WHERE id = ?', id);
  assert.equal(v.name, 'Ravi Kumar'); assert.equal(v.vehicle, 'Bike'); assert.equal(v.email, 'ravi@x.in');
});

test('staff: role change keeps one manager; removal goes to the trash and signs them out', async () => {
  assert.equal((await post(`/api/org/staff/${kid}/role`, { org_role: 'staff' }, tk)).status, 400, 'not yourself');
  assert.equal((await post(`/api/org/staff/${sid}/role`, { org_role: 'manager' }, ts)).status, 403);
  assert.equal((await post(`/api/org/staff/${sid}/role`, { org_role: 'manager' }, tk)).status, 200);
  assert.equal(q.get('SELECT org_role FROM users WHERE id = ?', sid).org_role, 'manager');
  assert.equal((await call('DELETE', `/api/trash/item/staff/${sid}`, tk)).status, 400, 'a manager cannot be removed directly');
  await post(`/api/org/staff/${sid}/role`, { org_role: 'staff' }, tk);
  const del = await call('DELETE', `/api/trash/item/staff/${sid}`, tk);
  assert.equal(del.status, 200, JSON.stringify(del.data));
  assert.ok(!q.get('SELECT id FROM users WHERE id = ?', sid));
  assert.equal((await call('GET', '/api/auth/me', ts)).status, 401);
});

test('notifications: one can be marked read, not someone else\'s', async () => {
  q.run("INSERT INTO notifications (org_id, kind, message) VALUES (?, 'x', 'one')", K);
  const nid = q.get("SELECT id FROM notifications WHERE org_id = ? AND message = 'one'", K).id;
  // v1.22: read state is kept per person (notification_state); another organisation gets 404 and changes nothing
  assert.equal((await post(`/api/notifications/${nid}/read`, {}, tn)).status, 404);
  assert.equal(q.get('SELECT COUNT(*) AS n FROM notification_state WHERE notification_id = ?', nid).n, 0);
  await post(`/api/notifications/${nid}/read`, {}, tk);
  assert.equal(q.get('SELECT is_read FROM notification_state WHERE notification_id = ?', nid).is_read, 1);
});

test('admin: plan prices are validated and saved', async () => {
  assert.equal((await post('/api/admin/plans', { plans: [{ id: 'pro', name: 'Pro', amount: 999 }] }, ta)).status, 400, 'needs a free plan');
  const ok = await post('/api/admin/plans', { plans: [{ id: 'free', name: 'Free', amount: 0 }, { id: 'pro', name: 'Pro', amount: 999, features: 'Forecasts\nReports' }] }, ta);
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  const g = await call('GET', '/api/admin/plans', ta);
  assert.equal(g.data.plans.find((p) => p.id === 'pro').amount, 999);
  assert.equal((await post('/api/admin/plans', { plans: [{ id: 'free', name: 'Free', amount: 0 }] }, tm)).status, 403);
});

test('admin: restore needs super admin + typed confirmation, takes a safety backup, can be cancelled', async () => {
  const b = await post('/api/admin/backups', {}, ta);
  assert.equal(b.status, 200);
  assert.equal((await post(`/api/admin/backups/${b.data.name}/restore`, { confirm: 'RESTORE' }, tm)).status, 403);
  assert.equal((await post(`/api/admin/backups/${b.data.name}/restore`, { confirm: 'yes' }, ta)).status, 400);
  await new Promise((r) => setTimeout(r, 1100)); // backup names have one-second precision
  const r = await post(`/api/admin/backups/${b.data.name}/restore`, { confirm: 'RESTORE' }, ta);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.notEqual(r.data.safety, b.data.name);
  assert.equal((await call('GET', '/api/admin/backups-restore', ta)).data.pending.name, b.data.name);
  await call('DELETE', '/api/admin/backups-restore', ta);
  assert.equal((await call('GET', '/api/admin/backups-restore', ta)).data.pending, null);
});

test('admin: complaint assignment, overview range and expiring counts; document expiry', async () => {
  const c = q.run("INSERT INTO complaints (from_org_id, against_org_id, kind, description, created_at) VALUES (?, ?, 'food_safety', 'Bad smell', datetime('now','-30 hours'))", N, K).id;
  assert.equal((await post(`/api/admin/complaints/${c}/assign`, { admin_id: kid }, ta)).status, 400, 'only admins');
  assert.equal((await post(`/api/admin/complaints/${c}/assign`, { admin_id: mid }, ta)).status, 200);
  const row = q.get('SELECT * FROM complaints WHERE id = ?', c);
  assert.equal(row.assigned_to, mid); assert.equal(row.status, 'investigating');
  const ov = await call('GET', '/api/admin/overview?days=7', ta);
  assert.equal(ov.data.days, 7); assert.equal(ov.data.expiring.overdue_complaints, 1);
  const media = q.run("INSERT INTO media (filename, path, mime, size, purpose) VALUES ('x.pdf', 'documents/x.pdf', 'application/pdf', 10, 'document')").id;
  const d = q.run("INSERT INTO org_documents (org_id, doc_type, media_id, status) VALUES (?, 'fssai', ?, 'approved')", K, media).id;
  assert.equal((await post(`/api/documents/${d}/expiry`, { expires_on: '31-03-2027' }, tk)).status, 400);
  const soon = new Date(Date.now() + 10 * 864e5).toISOString().slice(0, 10);
  assert.equal((await post(`/api/documents/${d}/expiry`, { expires_on: soon }, tk)).status, 200);
  assert.equal((await post(`/api/documents/${d}/expiry`, { expires_on: soon }, tn)).status, 404, 'not their document');
  assert.equal((await call('GET', '/api/admin/overview', ta)).data.expiring.documents, 1);
  assert.equal(documentExpiryJob(), 1);
  assert.ok(q.get("SELECT id FROM notifications WHERE org_id = ? AND kind = 'document'", K));
});

test('v1.17: developer credit in the footer — default, edit, validate, hide, kept on branding reset', async () => {
  let pub = (await call('GET', '/api/public/branding')).data;
  assert.equal(pub.credit.name, 'Ashwani Upadhyay');
  assert.equal(pub.credit.email, null);
  assert.equal((await call('PATCH', '/api/admin/branding', ta, { credit: { show: true, name: 'A', email: 'bad' } })).status, 400);
  assert.equal((await call('PATCH', '/api/admin/branding', ta, { credit: { show: true, name: 'A', link: 'javascript:alert(1)' } })).status, 400);
  assert.equal((await call('PATCH', '/api/admin/branding', ta, { credit: { show: true, name: '' } })).status, 400);
  assert.equal((await call('PATCH', '/api/admin/branding', tm, { credit: { show: false } })).status, 403);
  const ok = await call('PATCH', '/api/admin/branding', ta, { credit: { show: true, label: 'Website developed by', name: 'Ashwani Upadhyay', email: 'ashwani@example.com', phone: '+91 98765 43210', link: 'https://example.com', role: '' } });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  pub = (await call('GET', '/api/public/branding')).data;
  assert.equal(pub.credit.email, 'ashwani@example.com'); assert.equal(pub.credit.role, null);
  await call('PATCH', '/api/admin/branding', ta, { credit: { show: false, name: 'Ashwani Upadhyay', email: 'ashwani@example.com' } });
  assert.equal((await call('GET', '/api/public/branding')).data.credit, null, 'hidden: nothing public, not even the email');
  await post('/api/admin/branding/reset', {}, ta);
  assert.equal((await call('GET', '/api/admin/branding', ta)).data.branding.credit.email, 'ashwani@example.com');
});

test('v1.18: manager adds staff with a chosen role; password rules apply; staff cannot add people', async () => {
  const weak = await call('POST', '/api/org/staff', tk, { name: 'Weak', email: 'weak@t.in', password: 'password123' });
  assert.equal(weak.status, 400);
  const bad = await call('POST', '/api/org/staff', tk, { name: 'Bad', email: 'bad@t.in', password: 'Good-pass-2026', org_role: 'owner' });
  assert.equal(bad.status, 400);
  const m = await call('POST', '/api/org/staff', tk, { name: 'Second Manager', email: 'm2@t.in', password: 'Good-pass-2026', org_role: 'manager' });
  assert.equal(m.status, 200);
  assert.equal(q.get('SELECT org_role, org_id FROM users WHERE id = ?', m.data.id).org_role, 'manager');
  const s = await call('POST', '/api/org/staff', tk, { name: 'Cook', email: 'cook@t.in', password: 'Good-pass-2026' });
  assert.equal(q.get('SELECT org_role FROM users WHERE id = ?', s.data.id).org_role, 'staff'); // default stays staff
  const tc = (await post('/api/auth/login', { email: 'cook@t.in', password: 'Good-pass-2026', portal: 'public', api: true })).data.token; // the old staff user was moved to the trash earlier
  assert.equal((await call('POST', '/api/org/staff', tc, { name: 'X', email: 'x9@t.in', password: 'Good-pass-2026', org_role: 'manager' })).status, 403);
});

test('v1.18: a listing pickup window must close before best-before; summary has pickups and estimate', async () => {
  const bb = new Date(Date.now() + 3 * 36e5).toISOString(), late = new Date(Date.now() + 5 * 36e5).toISOString(), early = new Date(Date.now() + 36e5).toISOString();
  const bad = await call('POST', '/api/provider/listings', tk, { title: 'Late window test', quantity: 5, meals_estimate: 5, best_before: bb, pickup_end: late });
  assert.equal(bad.status, 400);
  const rev = await call('POST', '/api/provider/listings', tk, { title: 'Reversed window', quantity: 5, meals_estimate: 5, best_before: bb, pickup_start: early, pickup_end: early });
  assert.equal(rev.status, 400);
  const s = await call('GET', '/api/provider/summary', tk);
  assert.equal(s.status, 200); assert.ok(Array.isArray(s.data.pickups)); assert.ok(s.data.estimate && typeof s.data.estimate.co2_kg === 'number');
  const im = await call('GET', '/api/provider/impact', tk);
  assert.ok(Array.isArray(im.data.by_month) && Array.isArray(im.data.by_partner) && im.data.estimate.factors.meal_kg > 0);
});
