// v1.05: website login is only for kitchens / NGOs, logo processed in the browser is stored with icons and favicon,
// icons are served in every size, and the home page has sections instead of side panels for the menu.
// Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wl105-'));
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
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;
test.after(() => { server.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const pw = 'Strong-pass-123';
q.run("INSERT INTO users (email, name, password_hash, role, status, admin_role) VALUES ('boss@example.com','Boss',?,'admin','active','super')", hashPassword(pw));
const login = (email, portal) => fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: pw, portal, api: true }) });

// a tiny valid PNG of the given size
function png(w, h) {
  const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
function ico(pngs) {
  const head = Buffer.alloc(6 + 16 * pngs.length); head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(pngs.length, 4);
  let off = head.length; pngs.forEach((p, i) => { head.writeUInt32LE(p.length, 6 + i * 16 + 8); head.writeUInt32LE(off, 6 + i * 16 + 12); off += p.length; });
  return Buffer.concat([head, ...pngs]);
}

test('version is 1.05 or newer', () => { assert.ok(+APP_VERSION >= 1.05); });

test('an administrator cannot sign in through the website login', async () => {
  assert.equal((await login('boss@example.com', 'public')).status, 401);
  assert.equal((await login('boss@example.com', 'admin')).status, 200);
});

test('logo processed in the browser is stored with icons and favicon when the AI service is off', async () => {
  const { token } = await (await login('boss@example.com', 'admin')).json();
  const b64 = (b) => b.toString('base64');
  const icons = Object.fromEntries(['16', '32', '48', '180', '192', '512'].map((s) => [s, b64(png(+s, +s))]));
  const local = { logo: b64(png(300, 120)), icons, favicon_ico: b64(ico([png(16, 16), png(32, 32)])), background_removed: true, background_reason: 'removed', width: 300, height: 120, luminance: 0.5 };
  const r = await fetch(base + '/api/admin/branding/logo', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify({ data: 'data:image/png;base64,' + b64(png(300, 120)), variant: 'main', local }) });
  const d = await r.json();
  assert.equal(r.status, 200, JSON.stringify(d));
  assert.equal(d.processed.background_removed, true);
  assert.ok(d.branding.favicon && d.branding.icons['180']);
  const fav = await fetch(base + '/api/public/favicon');
  assert.equal(fav.status, 200);
  const buf = Buffer.from(await fav.arrayBuffer());
  assert.equal(buf.readUInt16LE(2), 1); // ICO
  const icon = await fetch(base + '/api/public/icon/180');
  assert.equal(icon.headers.get('content-type'), 'image/png');
  assert.equal(Buffer.from(await icon.arrayBuffer()).readUInt32BE(16), 180);
});

test('a broken browser-processed logo is refused and the upload is kept as is', async () => {
  const { token } = await (await login('boss@example.com', 'admin')).json();
  const r = await fetch(base + '/api/admin/branding/logo', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify({ data: 'data:image/png;base64,' + png(50, 50).toString('base64'), local: { logo: 'bm90IGEgcG5n', icons: {} } }) });
  const d = await r.json();
  assert.equal(r.status, 200);
  assert.equal(d.processed.background_reason, 'ai_offline');
});

test('home page: menu items have sections, no admin link, website login uses the public portal', () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  for (const k of ['how', 'impact', 'live', 'tryai', 'orgs', 'stories', 'about', 'faq', 'contact']) assert.match(html, new RegExp(`id="s-${k}"`));
  assert.doesNotMatch(html, /href="\/admin|Admin login|Dashboard/);
  const js = fs.readFileSync(new URL('../public/js/landing.js', import.meta.url), 'utf8');
  assert.match(js, /portal: 'public'/);
  assert.match(js, /role !== 'admin'/);
});
