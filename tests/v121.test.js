// v1.21: today's kitchen (tasks, quality checklist, prep status, notes, item photo), scheduled announcements with channels,
// language review, monitoring, integration logs (masked), food-safety inspections, emergency teams and resource requests.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wl121-'));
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
const del = (p, t) => call('DELETE', p, t);
const I = q.run("INSERT INTO food_items (org_id, name, category, unit) VALUES (?, 'Veg biryani', 'rice', 'kg')", K).id;
const I2 = q.run("INSERT INTO food_items (org_id, name, category, unit) VALUES (?, 'Other item', 'rice', 'kg')", N).id;

test('kitchen tasks: staff, time, priority, done, team-only, delete', async () => {
  assert.equal((await post('/api/kitchen/tasks', { title: 'Clean fryer', due_time: '25:00' }, tk)).status, 400);
  assert.equal((await post('/api/kitchen/tasks', { title: 'Clean fryer', assigned_to: 999 }, tk)).status, 400, 'someone outside the team cannot be assigned');
  const t = await post('/api/kitchen/tasks', { title: 'Clean fryer', assigned_to: sid, due_time: '14:30', priority: 'high' }, tk);
  assert.equal(t.status, 200);
  assert.ok(q.get("SELECT 1 FROM notifications WHERE user_id = ? AND kind = 'kitchen_task'", sid), 'assigned staff is told');
  assert.equal((await patch(`/api/kitchen/tasks/${t.data.id}`, { status: 'done' }, ts)).status, 200);
  const day = await call('GET', '/api/kitchen/day', tk);
  assert.equal(day.status, 200);
  assert.equal(day.data.summary.tasks_done, 1);
  assert.equal(day.data.tasks[0].staff_name, 'Staff');
  assert.equal(day.data.tasks[0].done_by_name, 'Staff');
  assert.equal((await patch(`/api/kitchen/tasks/${t.data.id}`, { status: 'done' }, tn)).status, 403, 'an NGO cannot touch kitchen tasks');
  assert.equal((await del(`/api/kitchen/tasks/${t.data.id}`, tk)).status, 200);
  assert.equal((await call('GET', '/api/kitchen/day', tk)).data.tasks.length, 0);
});
test('quality checklist copies from the last day, unticked', async () => {
  const y = new Date(Date.now() - 864e5).toISOString().slice(0, 10), d = new Date().toISOString().slice(0, 10);
  assert.equal((await post('/api/kitchen/quality/copy', { date: d }, tk)).status, 400, 'nothing to copy yet');
  const a = await post('/api/kitchen/tasks', { title: 'Fridge below 5°C', kind: 'quality', date: y }, tk);
  await patch(`/api/kitchen/tasks/${a.data.id}`, { status: 'done' }, tk);
  const c = await post('/api/kitchen/quality/copy', { date: d }, tk);
  assert.equal(c.data.copied, 1);
  const day = await call('GET', `/api/kitchen/day?date=${d}`, tk);
  assert.equal(day.data.quality.length, 1);
  assert.equal(day.data.quality[0].status, 'pending');
  assert.equal((await post('/api/kitchen/quality/copy', { date: d }, tk)).status, 400, 'no double copy');
});
test('prep status per item and notes', async () => {
  assert.equal((await post('/api/kitchen/prep', { item_id: I2, status: 'preparing' }, tk)).status, 404, 'other org item');
  assert.equal((await post('/api/kitchen/prep', { item_id: I, status: 'preparing', planned_qty: 12 }, tk)).data.status, 'preparing');
  assert.equal((await post('/api/kitchen/prep', { item_id: I, status: 'prepared' }, tk)).status, 200);
  const day = await call('GET', '/api/kitchen/day', tk);
  const p = day.data.prep.find((x) => x.item_id === I);
  assert.equal(p.status, 'prepared'); assert.equal(p.planned_qty, 12, 'quantity kept when only status changes');
  assert.equal(day.data.summary.prepared, 1);
  const n = await post('/api/kitchen/notes', { body: 'Gas delivery at 4' }, ts);
  assert.equal((await call('GET', '/api/kitchen/day', tk)).data.notes[0].author, 'Staff');
  assert.equal((await del(`/api/kitchen/notes/${n.data.id}`, tk)).status, 200, 'manager can remove');
});
test('menu item photo is private to the organisation', async () => {
  assert.equal((await post(`/api/items/${I}/photo`, { filename: 'a.png', data: PNG }, tk)).status, 200);
  const g = await call('GET', `/api/items/${I}/photo`, tk);
  assert.equal(g.status, 200);
  assert.equal((await call('GET', `/api/items/${I}/photo`, tn)).status, 404, 'another org cannot see it');
  assert.equal((await post(`/api/items/${I}/photo`, { remove: true }, tk)).status, 200);
  assert.equal((await call('GET', `/api/items/${I}/photo`, tk)).status, 404);
});
test('scheduled announcement waits, then the job sends it on its channels', async () => {
  const later = new Date(Date.now() + 3600e3).toISOString().slice(0, 16);
  const r = await post('/api/admin/announcements', { audience: 'ngo', title: 'Holiday', message: 'Office closed on Friday', channels: ['push', 'bogus'], scheduled_at: later }, ta);
  assert.equal(r.status, 200); assert.equal(r.data.recipients, 0); assert.ok(r.data.scheduled_at);
  const a = q.get('SELECT * FROM announcements WHERE id = ?', r.data.id);
  assert.equal(a.status, 'scheduled'); assert.equal(a.channels, 'push', 'unknown channels are dropped');
  const { sendDueAnnouncements } = await import('../server/lib/announce.js');
  assert.equal(sendDueAnnouncements(), 0, 'not due yet');
  q.run("UPDATE announcements SET scheduled_at = datetime('now','-1 minute') WHERE id = ?", r.data.id);
  assert.equal(sendDueAnnouncements(), 1);
  const b = q.get('SELECT * FROM announcements WHERE id = ?', r.data.id);
  assert.equal(b.status, 'sent'); assert.equal(b.recipients, 2);
  assert.ok(q.get("SELECT 1 FROM notifications WHERE kind = 'announcement' AND message = 'Holiday: Office closed on Friday'"));
  const now = await post('/api/admin/announcements', { audience: 'all', message: 'Hello everyone' }, ta);
  assert.ok(now.data.recipients >= 4, 'no time = sent now');
  const s2 = await post('/api/admin/announcements', { audience: 'all', message: 'Later message', scheduled_at: later }, ta);
  assert.equal((await patch(`/api/admin/announcements/${s2.data.id}`, { action: 'cancel' }, ta)).status, 200);
  assert.equal((await patch(`/api/admin/announcements/${s2.data.id}`, { action: 'cancel' }, ta)).status, 400);
});
test('language progress and review; editing a value clears the review', async () => {
  const p = await call('GET', '/api/admin/languages/progress', ta);
  assert.equal(p.status, 200); assert.ok(p.data.total > 100);
  assert.ok(p.data.languages.find((l) => l.code === 'hi').percent > 90);
  await patch('/api/admin/translations', { lang: 'hi', phrase: 'Save', value: 'सहेजें' }, ta);
  assert.equal((await call('GET', '/api/admin/translations/review?lang=hi', ta)).data.items.length, 1);
  assert.equal((await post('/api/admin/translations/review', { lang: 'hi', phrase: 'Save', reviewed: true }, ta)).status, 200);
  assert.equal((await call('GET', '/api/admin/translations/review?lang=hi', ta)).data.items.length, 0);
  await patch('/api/admin/translations', { lang: 'hi', phrase: 'Save', value: 'सेव करें' }, ta);
  assert.equal(q.get("SELECT reviewed FROM translations WHERE lang='hi' AND phrase='Save'").reviewed, 0);
});
test('monitoring gives real host samples; delivery logs mask addresses', async () => {
  const m = await call('GET', '/api/admin/monitoring/host', ta);
  assert.equal(m.status, 200); assert.ok(m.data.samples.length >= 1); assert.ok(m.data.host.cpus >= 1);
  q.run("INSERT INTO messages_log (channel, address, body, status) VALUES ('sms', '+919876543210', 'secret body', 'failed')");
  q.run("INSERT INTO messages_log (channel, address, body, status) VALUES ('email', 'person@example.com', 'x', 'sent')");
  const l = await call('GET', '/api/admin/integration-logs', ta);
  assert.equal(l.status, 200);
  const txt = JSON.stringify(l.data);
  assert.ok(!txt.includes('9876543210') && !txt.includes('person@') && !txt.includes('secret body'), 'no full numbers, e-mails or bodies');
  assert.ok(txt.includes('3210'));
  assert.equal((await call('GET', '/api/admin/monitoring/host', tk)).status, 403);
});
test('inspections: schedule, result needs a score, kitchen sees its own', async () => {
  const s = await post('/api/admin/inspections', { org_id: K, scheduled_at: '2027-01-10T11:00', inspector_id: aid }, ta);
  assert.equal(s.status, 200);
  assert.equal((await post('/api/admin/inspections', { org_id: N, scheduled_at: '2027-01-10T11:00' }, ta)).status, 404, 'only food businesses');
  assert.equal((await patch(`/api/admin/inspections/${s.data.id}`, { status: 'passed' }, ta)).status, 400);
  assert.equal((await patch(`/api/admin/inspections/${s.data.id}`, { status: 'passed', score: 92 }, ta)).status, 200);
  const mine = await call('GET', '/api/inspections/mine', tk);
  assert.equal(mine.data.inspections[0].score, 92);
  assert.ok(q.get("SELECT 1 FROM notifications WHERE org_id = ? AND kind = 'inspection'", K));
});
test('emergency teams and resource requests', async () => {
  const e = q.run("INSERT INTO emergencies (title, created_by) VALUES ('Flood relief', ?)", aid).id;
  const t = await post(`/api/admin/emergencies/${e}/teams`, { name: 'Team A', lead_name: 'Ravi', members: 6 }, ta);
  assert.equal(t.status, 200);
  const r = await post(`/api/admin/emergencies/${e}/requests`, { item: 'Drinking water', quantity: 500, unit: 'litres' }, ta);
  assert.equal((await patch(`/api/admin/emergency-requests/${r.data.id}`, { status: 'fulfilled', fulfilled_by: N }, ta)).status, 200);
  assert.equal((await patch(`/api/admin/emergency-teams/${t.data.id}`, { status: 'released' }, ta)).status, 200);
  const d = await call('GET', `/api/admin/emergencies/${e}/detail`, ta);
  assert.equal(d.data.teams[0].status, 'released');
  assert.equal(d.data.requests[0].fulfilled_by_name, 'Helping Hands');
  assert.equal((await call('GET', `/api/admin/emergencies/${e}/detail`, tk)).status, 403);
});
test('admin charts, city sources/alerts and provider pickup map use real records', async () => {
  const c = await call('GET', '/api/admin/overview-charts', ta);
  assert.equal(c.status, 200); assert.equal(c.data.growth.length, 6);
  assert.ok(c.data.growth[5].total >= 4);
  const m = await call('GET', '/api/admin/municipal', ta);
  assert.ok(Array.isArray(m.data.sources) && Array.isArray(m.data.alerts));
  const pm = await call('GET', '/api/provider/pickup-map', tk);
  assert.equal(pm.status, 200); assert.ok(Array.isArray(pm.data.points));
});
