// v1.06: setup checklist for the admin, and the AI service launcher
// Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wl106-'));
process.env.DB_FILE = path.join(tmp, 'test.db');
process.env.UPLOAD_DIR = path.join(tmp, 'uploads');
process.env.DOCUMENT_DIR = path.join(tmp, 'documents');
process.env.AI_SERVICE_URL = 'off';
process.env.WEATHER = 'off';
process.env.QUIET = 'true';

const { q } = await import('../server/db.js');
const { hashPassword } = await import('../server/lib/auth.js');
const { server } = await import('../server/index.js');
const { APP_VERSION } = await import('../server/releases.js');
const { startAI, launcher } = await import('../server/ai-launcher.js');
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;
test.after(() => { server.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const pw = 'Strong-pass-123';
q.run("INSERT INTO users (email, name, password_hash, role, status, admin_role) VALUES ('boss@example.com','Boss',?,'admin','active','super')", hashPassword(pw));
q.run("INSERT INTO users (email, name, password_hash, role, status) VALUES ('cook@example.com','Cook',?,'provider','active')", hashPassword(pw));
const token = async (email, portal) => (await (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: pw, portal, api: true }) })).json()).token;

test('version is 1.06 or newer', () => assert.ok(+APP_VERSION >= 1.06));

test('setup checklist lists every service with its status, for admins only', async () => {
  const r = await fetch(base + '/api/admin/setup-check', { headers: { Authorization: 'Bearer ' + await token('boss@example.com', 'admin') } });
  const d = await r.json();
  assert.equal(r.status, 200);
  assert.deepEqual(d.checks.map((c) => c.key), ['ai_service', 'email', 'assistant_ai', 'sms', 'whatsapp', 'login_places', 'photo_text', 'domain']); // photo_text added in v1.10, login_places in v1.24
  assert.equal(d.checks.find((c) => c.key === 'login_places').need, false, 'optional');
  const pt = d.checks.find((c) => c.key === 'photo_text');
  assert.equal(pt.ok, false); assert.equal(pt.need, false); assert.match(pt.fix, /AI service/);
  assert.equal(d.checks.find((c) => c.key === 'ai_service').ok, false);
  assert.equal(d.checks.find((c) => c.key === 'email').ok, false);
  assert.ok(d.missing_required >= 2);
  const cook = await fetch(base + '/api/admin/setup-check', { headers: { Authorization: 'Bearer ' + await token('cook@example.com', 'public') } });
  assert.equal(cook.status, 403);
});

test('launcher does nothing when the AI service is turned off', async () => {
  const l = await startAI({ log: () => {} });
  assert.equal(l.state, 'disabled');
  assert.equal(launcher.pid, null);
});
