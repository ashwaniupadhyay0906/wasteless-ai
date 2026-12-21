// v1.20: admin overview blocks, design presets and the default screen density.
// (was v1.19: suppliers, purchase orders and stock ledger, partial pickup approval, container life cycle, receipts cancel,
// recalls severity and evidence, story consent, promo codes and GST quote, org legal details, consents, support rating and notes,
// notification categories, RSVP cut-off, special-day details, menu prices.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wl120-'));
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
test('admin overview gives the reference blocks from real records', async () => {
  const r = await call('GET', '/api/admin/overview?days=30', ta);
  assert.equal(r.status, 200);
  for (const k of ['top_orgs', 'cities', 'recent', 'health', 'users_total', 'range_impact']) assert.ok(k in r.data, k);
  assert.equal(r.data.health.db, true);
  assert.ok(!JSON.stringify(r.data.recent).includes('password'), 'no secrets in the activity list');
  assert.equal((await call('GET', '/api/admin/overview', tk)).status, 403, 'a kitchen cannot open the admin overview');
});
test('design presets are validated; unknown values are dropped', async () => {
  const ok = await patch('/api/admin/branding', { design: { radius: 'large', shadow: 'strong', spacing: 'compact', motion: 'on' } }, ta);
  assert.equal(ok.status, 200);
  let d = (await call('GET', '/api/public/branding')).data.design;
  assert.equal(d.radius, 'large'); assert.equal(d.shadow, 'strong'); assert.equal(d.spacing, 'compact');
  await patch('/api/admin/branding', { design: { radius: 'huge;}body{display:none', shadow: 'x' } }, ta);
  d = (await call('GET', '/api/public/branding')).data.design;
  assert.equal(d.radius, undefined); assert.equal(d.shadow, undefined);
});
test('screen density defaults to comfortable (100%)', async () => {
  const b = (await call('GET', '/api/public/branding')).data;
  assert.equal(b.appearance.density, 'comfortable');
});
