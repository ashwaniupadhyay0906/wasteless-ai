// v1.03: admins sign in only at /admin, partners only from the website.
// Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wl103-'));
process.env.DB_FILE = path.join(tmp, 'test.db');
process.env.UPLOAD_DIR = path.join(tmp, 'uploads');
process.env.DOCUMENT_DIR = path.join(tmp, 'documents');
process.env.AI_SERVICE_URL = 'off';
process.env.WEATHER = 'off';
process.env.QUIET = 'true';

const { q } = await import('../server/db.js');
const { hashPassword } = await import('../server/lib/auth.js');
const { server } = await import('../server/index.js');

await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;
const login = (body) => fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
test.after(() => { server.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const pw = 'Strong-pass-123';
q.run("INSERT INTO users (email, name, password_hash, role, status, admin_role) VALUES (?,?,?,?,?,?)", 'boss@example.com', 'Boss', hashPassword(pw), 'admin', 'active', 'super');
q.run("INSERT INTO users (email, name, password_hash, role, status) VALUES (?,?,?,?,?)", 'kitchen@example.com', 'Kitchen', hashPassword(pw), 'provider', 'active');

test('admin cannot sign in through the public login', async () => {
  const r = await login({ email: 'boss@example.com', password: pw, portal: 'public' });
  assert.equal(r.status, 401);
  const body = await r.json();
  assert.equal(body.message ?? body.error, 'Incorrect email or password');
});

test('admin signs in on the admin portal', async () => {
  const r = await login({ email: 'boss@example.com', password: pw, portal: 'admin' });
  assert.equal(r.status, 200);
});

test('partner cannot sign in on the admin portal', async () => {
  const r = await login({ email: 'kitchen@example.com', password: pw, portal: 'admin' });
  assert.equal(r.status, 401);
});

test('partner signs in on the public portal', async () => {
  const r = await login({ email: 'kitchen@example.com', password: pw, portal: 'public' });
  assert.equal(r.status, 200);
});

test('/admin page is served and marked not indexable', async () => {
  const r = await fetch(base + '/admin');
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(html, /Admin sign in/);
  assert.match(html, /noindex/);
});

test('landing page no longer shows the version, project name or college line', async () => {
  const html = await (await fetch(base + '/')).text();
  const footer = html.slice(html.indexOf('<footer class="foot">'), html.indexOf('</footer>', html.indexOf('<footer class="foot">')));
  assert.ok(footer.length > 0);
  assert.doesNotMatch(footer, /WAI v|SDG|Galgotias|MCA Project|footLogo|verChip/);
  assert.match(footer, /Transparency report/);
});

test('design palette: saved, returned publicly, and bad colours are refused', async () => {
  const login = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'boss@example.com', password: pw, portal: 'admin', api: true }) });
  const { token } = await login.json();
  assert.ok(token);
  const auth = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token };
  const bad = await fetch(base + '/api/admin/branding', { method: 'PATCH', headers: auth, body: JSON.stringify({ design: { light: { bg: 'red' } } }) });
  assert.equal(bad.status, 400);
  const ok = await fetch(base + '/api/admin/branding', { method: 'PATCH', headers: auth, body: JSON.stringify({ design: { light: { bg: '#EEF5F2', foot_bg: '#dce9e4' }, dark: { ink: '#eaf6f2' }, motion: 'reduced' } }) });
  assert.equal(ok.status, 200);
  const pub = await (await fetch(base + '/api/public/branding')).json();
  assert.equal(pub.design.light.bg, '#eef5f2');
  assert.equal(pub.design.motion, 'reduced');
  assert.equal(pub.design.dark.ink, '#eaf6f2');
});

test('sponsor logo: bad type refused, PNG saved and returned publicly', async () => {
  const login = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'boss@example.com', password: pw, portal: 'admin', api: true }) });
  const { token } = await login.json();
  const auth = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token };
  const notImg = Buffer.from('hello world, not an image at all').toString('base64');
  const bad = await fetch(base + '/api/admin/sponsors', { method: 'POST', headers: auth, body: JSON.stringify({ name: 'Acme Foods', logo_data: 'data:text/plain;base64,' + notImg }) });
  assert.equal(bad.status, 400);
  const png = Buffer.concat([Buffer.from([0x89]), Buffer.from('PNG'), Buffer.alloc(40, 1)]).toString('base64');
  const ok = await fetch(base + '/api/admin/sponsors', { method: 'POST', headers: auth, body: JSON.stringify({ name: 'Acme Foods', logo_data: 'data:image/png;base64,' + png }) });
  assert.equal(ok.status, 200);
  const pub = await (await fetch(base + '/api/public/sponsors')).json();
  assert.match(pub.sponsors[0].logo, /^uploads\/sponsors\/sponsor-.+\.png$/);
});

test('admin management: cancel listing and donor offer, delete story and message, edit sponsor', async () => {
  const lg = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'boss@example.com', password: pw, portal: 'admin', api: true }) });
  const { token } = await lg.json();
  const H = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token };
  const call = (m, p, b) => fetch(base + p, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined });
  const org = q.run("INSERT INTO organizations (name, kind, org_type, lat, lng, verified) VALUES ('Test Kitchen', 'provider', 'restaurant', 26.8, 80.9, 1)").id;
  const lst = q.run("INSERT INTO surplus_listings (org_id, title, quantity, unit, best_before, status) VALUES (?, 'Rice', 5, 'kg', datetime('now','+1 day'), 'open')", org).id;
  assert.equal((await call('PATCH', `/api/admin/listings/${lst}`, { status: 'cancelled', reason: 'x' })).status, 400); // reason too short
  assert.equal((await call('PATCH', `/api/admin/listings/${lst}`, { status: 'cancelled', reason: 'unsafe food' })).status, 200);
  assert.equal(q.get('SELECT status FROM surplus_listings WHERE id = ?', lst).status, 'cancelled');
  assert.equal((await call('PATCH', `/api/admin/listings/${lst}`, { status: 'cancelled', reason: 'unsafe food' })).status, 400); // already cancelled
  const off = q.run("INSERT INTO donor_offers (name, phone, description, meals_estimate, address, best_before) VALUES ('D', '9999999999', 'Food from a party', 20, 'Lucknow', datetime('now','+3 hours'))").id;
  assert.equal((await call('PATCH', `/api/admin/donor-offers/${off}`, { status: 'cancelled', reason: 'fake offer' })).status, 200);
  assert.equal(q.get('SELECT status FROM donor_offers WHERE id = ?', off).status, 'cancelled');
  const st = q.run("INSERT INTO stories (title, body, status) VALUES ('S', 'story body', 'pending')").id;
  assert.equal((await call('DELETE', `/api/admin/stories/${st}`)).status, 200);
  assert.equal((await call('DELETE', `/api/admin/stories/${st}`)).status, 404);
  const msg = q.run("INSERT INTO contact_messages (name, email, subject, message) VALUES ('N', 'n@example.com', 'Hi', 'Hello there')").id;
  assert.equal((await call('DELETE', `/api/admin/messages/${msg}`)).status, 200);
  const sp = q.run("INSERT INTO sponsors (name, active) VALUES ('Old name', 1)").id;
  assert.equal((await call('PATCH', `/api/admin/sponsors/${sp}`, { url: 'javascript:alert(1)' })).status, 400);
  assert.equal((await call('PATCH', `/api/admin/sponsors/${sp}`, { name: 'New name', url: 'https://example.org' })).status, 200);
  const row = q.get('SELECT name, url, active FROM sponsors WHERE id = ?', sp);
  assert.deepEqual({ ...row }, { name: 'New name', url: 'https://example.org', active: 1 });
});
