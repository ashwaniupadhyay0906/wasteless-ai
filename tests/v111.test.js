// v1.11: password recovery (security questions, email code, administrator email link), support tickets,
// verify-without-document check, appearance settings, city names and the logo favicon fallback.
// Email is checked against a small local SMTP server (no outside network). SMS is checked only for "not connected".
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wl111-'));
process.env.DB_FILE = path.join(tmp, 'test.db');
process.env.UPLOAD_DIR = path.join(tmp, 'uploads');
process.env.DOCUMENT_DIR = path.join(tmp, 'documents');
process.env.AI_SERVICE_URL = 'off';
process.env.WEATHER = 'off';
process.env.QUIET = 'true';

const { q } = await import('../server/db.js');
const { hashPassword } = await import('../server/lib/auth.js');
const { setCfg } = await import('../server/config-store.js');
const { ensureCity } = await import('../server/geo.js');
const { server } = await import('../server/index.js');
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;
const closers = [() => server.close()];
test.after(() => { closers.forEach((c) => c()); fs.rmSync(tmp, { recursive: true, force: true }); });

const PW = 'Strong-pass-123';
const K = q.run("INSERT INTO organizations (name, kind, org_type, verified) VALUES ('Kitchen', 'provider', 'restaurant', 0)").id;
const uid = q.run("INSERT INTO users (email, name, password_hash, role, status, org_id, org_role, phone) VALUES ('k@t.in', 'K', ?, 'provider', 'active', ?, 'manager', '9876543210')", hashPassword(PW), K).id;
q.run("INSERT INTO users (email, name, password_hash, role, status, admin_role) VALUES ('a@t.in', 'Admin', ?, 'admin', 'active', 'super')", hashPassword(PW));
const post = async (p, body, tok) => { const r = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: JSON.stringify(body || {}) }); return { status: r.status, data: await r.json() }; };
const call = async (method, p, tok, body) => { const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, data: await r.json() }; };
const login = async (email, password, portal = 'public') => (await post('/api/auth/login', { email, password, portal, api: true })).data.token;
const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => { closers.push(() => srv.close()); r(srv.address().port); }));

function smtpServer() {
  const got = [];
  const srv = net.createServer((s) => {
    let mode = 'cmd', data = '', n = 0, buf = '';
    const msg = { rcpt: [] };
    s.write('220 test ESMTP\r\n');
    s.on('data', (d) => {
      buf += d.toString('utf8');
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (mode === 'data') { if (line === '.') { mode = 'cmd'; msg.data = data; got.push({ ...msg }); data = ''; msg.rcpt = []; s.write('250 queued\r\n'); } else data += line.replace(/^\.\./, '.') + '\r\n'; continue; }
        if (mode === 'auth') { n++; if (n < 2) s.write('334 UGFzc3dvcmQ6\r\n'); else { mode = 'cmd'; s.write('235 ok\r\n'); } continue; }
        const c = line.slice(0, 4).toUpperCase();
        if (c === 'EHLO') s.write('250-test\r\n250 AUTH LOGIN\r\n');
        else if (c === 'AUTH') { mode = 'auth'; n = 0; s.write('334 VXNlcm5hbWU6\r\n'); }
        else if (c === 'MAIL' || c === 'RCPT') { if (c === 'RCPT') msg.rcpt.push(line); s.write('250 ok\r\n'); }
        else if (c === 'DATA') { mode = 'data'; s.write('354 go\r\n'); }
        else if (c === 'QUIT') { s.write('221 bye\r\n'); s.end(); }
        else s.write('500 ?\r\n');
      }
    });
  });
  return { srv, got };
}
const find = (re) => { for (const m of [...mail.got].reverse()) { const x = re.exec(textOf(m.data)); if (x) return x[1]; } return null; };
const textOf = (raw) => { const part = raw.split(/--wl\w+/).find((p) => p.includes('Content-Type: text/plain')); return Buffer.from(part.split('\r\n\r\n')[1].replace(/\s+/g, ''), 'base64').toString('utf8'); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const mail = smtpServer();
const smtpPort = await listen(mail.srv);

test('recovery methods: email and SMS show as unavailable until connected; an SMS code is refused', async () => {
  const r = await fetch(base + '/api/public/recovery-methods').then((x) => x.json());
  assert.deepEqual(r, { question: true, email: false, sms: false, admin: true });
  const s = await post('/api/auth/recover/send', { email: 'k@t.in', channel: 'sms' });
  assert.equal(s.status, 400); assert.match(s.data.error, /SMS/);
});

test('email code: same answer for unknown emails, wrong codes fail, the right code resets, signs out, and the code is never logged', async () => {
  setCfg('email', { host: '127.0.0.1', port: smtpPort, user: 'm@t.in', pass: 'x', from: 'noreply@t.in' });
  const tok = await login('k@t.in', PW);
  const unknown = await post('/api/auth/recover/send', { email: 'nobody@t.in', channel: 'email' });
  const known = await post('/api/auth/recover/send', { email: 'k@t.in', channel: 'email' });
  assert.equal(unknown.status, 200); assert.equal(known.data.message, unknown.data.message);
  await wait(200);
  const m = mail.got.find((x) => x.rcpt[0].includes('k@t.in'));
  const code = /code is (\d{6})/.exec(textOf(m.data))[1];
  const wrong = String((+code + 1) % 1e6).padStart(6, '0');
  assert.equal((await post('/api/auth/recover/verify', { email: 'k@t.in', code: wrong, password: 'New-pass-456' })).status, 400);
  assert.equal((await post('/api/auth/recover/verify', { email: 'k@t.in', code, password: 'short' })).status, 400);
  const ok = await post('/api/auth/recover/verify', { email: 'k@t.in', code, password: 'New-pass-456' });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal((await post('/api/auth/recover/verify', { email: 'k@t.in', code, password: 'Other-pass-789' })).status, 400, 'a code works once');
  assert.ok(await login('k@t.in', 'New-pass-456'));
  assert.equal((await call('GET', '/api/auth/me', tok)).status, 401, 'old session signed out');
  assert.ok(!JSON.stringify(q.all('SELECT body, subject FROM messages_log')).includes(code), 'code not in message log');
  assert.equal(q.get('SELECT code_hash FROM reset_codes WHERE user_id = ?', uid).code_hash.length, 64);
});

test('email code: five wrong codes use the code up', async () => {
  mail.got.length = 0;
  await post('/api/auth/recover/send', { email: 'k@t.in', channel: 'email' });
  await wait(200);
  const code = find(/code is (\d{6})/);
  const wrong = String((+code + 7) % 1e6).padStart(6, '0');
  for (let i = 0; i < 5; i++) await post('/api/auth/recover/verify', { email: 'k@t.in', code: wrong, password: 'New-pass-456' });
  assert.equal((await post('/api/auth/recover/verify', { email: 'k@t.in', code, password: 'Fresh-pass-111' })).status, 400);
});

test('security questions: need the current password, wrong answers lock after five, right answers reset', async () => {
  const tok = await login('k@t.in', 'New-pass-456');
  const opts = (await call('GET', '/api/auth/security-questions', tok)).data;
  assert.equal(opts.set, false);
  const [q1, q2] = opts.options;
  assert.equal((await call('POST', '/api/auth/security-questions', tok, { password: 'bad', q1, q2, a1: 'Ghazipur', a2: 'St. Mary' })).status, 400);
  assert.equal((await call('POST', '/api/auth/security-questions', tok, { password: 'New-pass-456', q1, q2: q1, a1: 'x1', a2: 'x2' })).status, 400);
  assert.equal((await call('POST', '/api/auth/security-questions', tok, { password: 'New-pass-456', q1, q2, a1: 'Ghazipur', a2: 'St. Mary' })).status, 200);
  assert.ok(q.get('SELECT a1_hash FROM security_answers WHERE user_id = ?', uid).a1_hash.startsWith('scrypt$'));
  assert.deepEqual((await post('/api/auth/recover/questions', { email: 'k@t.in' })).data.questions, [q1, q2]);
  assert.equal((await post('/api/auth/recover/questions', { email: 'none@t.in' })).data.questions, null);
  for (let i = 0; i < 5; i++) await post('/api/auth/recover/answer', { email: 'k@t.in', a1: 'wrong', a2: 'wrong', password: 'Answer-pass-222' });
  const locked = await post('/api/auth/recover/answer', { email: 'k@t.in', a1: 'ghazipur', a2: 'st mary', password: 'Answer-pass-222' });
  assert.equal(locked.status, 400); assert.match(locked.data.error, /30 minutes/);
  q.run('UPDATE security_answers SET locked_until = NULL WHERE user_id = ?', uid);
  const ok = await post('/api/auth/recover/answer', { email: 'k@t.in', a1: '  GHAZIPUR ', a2: 'st mary', password: 'Answer-pass-222' });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.ok(await login('k@t.in', 'Answer-pass-222'));
});

test('administrator: emails the reset link to the registered address; the link is not logged and works once', async () => {
  mail.got.length = 0;
  await post('/api/auth/forgot', { email: 'k@t.in' });
  const admin = await login('a@t.in', PW, 'admin');
  const pr = (await call('GET', '/api/admin/password-resets', admin)).data.resets[0];
  const r = await call('POST', `/api/admin/password-resets/${pr.id}/send`, admin);
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.emailed, true);
  const token = find(/\?reset=([\w-]+)/);
  assert.ok(!JSON.stringify(q.all('SELECT body FROM messages_log')).includes(token));
  assert.equal((await post('/api/auth/reset', { token, password: 'Linked-pass-333' })).status, 200);
  assert.equal((await post('/api/auth/reset', { token, password: 'Linked-pass-444' })).status, 400);
});

test('support: a ticket reaches the admin, a matching help article is added, the admin answer is emailed and shows in the panel', async () => {
  mail.got.length = 0;
  q.run("INSERT INTO faqs (question, answer) VALUES ('How do I reset my forgotten password?', 'Use Forgot password on the login window.')");
  const tok = await login('k@t.in', 'Linked-pass-333');
  const bad = await call('POST', '/api/support/tickets', tok, { category: 'nonsense', subject: 'x', body: 'y' });
  assert.equal(bad.status, 400);
  const t1 = await call('POST', '/api/support/tickets', tok, { category: 'login', subject: 'Forgotten password', body: 'How do I reset my forgotten password for staff?' });
  assert.equal(t1.status, 200); assert.equal(t1.data.auto_reply, true);
  const t2 = await call('POST', '/api/support/tickets', tok, { category: 'billing', subject: 'Reset password billing', body: 'How do I reset my forgotten password and billing?' });
  assert.equal(t2.data.auto_reply, false, 'billing is never answered automatically');
  const t3 = await call('POST', '/api/support/tickets', tok, { category: 'food_safety', subject: 'Smell', body: 'The dal smelled sour at pickup today.' });
  const admin = await login('a@t.in', PW, 'admin');
  const inbox = (await call('GET', '/api/admin/support', admin)).data;
  assert.equal(inbox.tickets[0].id, t3.data.id, 'urgent food-safety ticket first');
  assert.equal(inbox.tickets[0].priority, 'high');
  assert.ok(q.get("SELECT id FROM notifications WHERE kind = 'support'"));
  const rep = await call('POST', `/api/admin/support/${t1.data.id}/reply`, admin, { body: 'Use the Forgot password link. Done.', status: 'solved' });
  assert.equal(rep.status, 200); assert.equal(rep.data.emailed, true);
  await wait(200);
  assert.ok(mail.got.some((m) => m.data.includes('Subject:') && textOf(m.data).includes('Use the Forgot password link')));
  const mine = (await call('GET', '/api/support/tickets', tok)).data.tickets.find((x) => x.id === t1.data.id);
  assert.equal(mine.status, 'solved'); assert.ok(mine.messages.some((m) => m.from_admin && !m.automatic));
  await call('POST', `/api/support/tickets/${t1.data.id}/reply`, tok, { body: 'Still not working' });
  assert.equal(q.get('SELECT status FROM support_tickets WHERE id = ?', t1.data.id).status, 'open', 'a reply re-opens it');
  // another organisation cannot read or reply
  const N = q.run("INSERT INTO organizations (name, kind, org_type) VALUES ('NGO', 'partner', 'ngo')").id;
  q.run("INSERT INTO users (email, name, password_hash, role, status, org_id) VALUES ('n@t.in', 'N', ?, 'ngo', 'active', ?)", hashPassword(PW), N);
  const ntok = await login('n@t.in', PW);
  assert.equal((await call('GET', '/api/support/tickets', ntok)).data.tickets.length, 0);
  assert.equal((await call('POST', `/api/support/tickets/${t1.data.id}/reply`, ntok, { body: 'hello' })).status, 404);
});

test('website contact form also opens a ticket', async () => {
  const r = await post('/api/public/contact', { name: 'Visitor', email: 'v@t.in', subject: 'Partnering', message: 'We run a canteen and want to join.' });
  assert.equal(r.status, 200);
  await wait(100);
  assert.ok(q.get("SELECT id FROM support_tickets WHERE source = 'website' AND email = 'v@t.in'"));
});

test('verifying an organisation without a document needs "verify anyway"', async () => {
  const admin = await login('a@t.in', PW, 'admin');
  const r = await call('PATCH', `/api/admin/organizations/${K}`, admin, { verified: true });
  assert.equal(r.status, 409); assert.equal(r.data.details.no_documents, 'none');
  assert.equal(q.get('SELECT verified FROM organizations WHERE id = ?', K).verified, 0);
  assert.equal((await call('PATCH', `/api/admin/organizations/${K}`, admin, { verified: true, force: true })).status, 200);
  assert.equal(q.get('SELECT verified FROM organizations WHERE id = ?', K).verified, 1);
});

test('appearance: only admins change it, values are checked, and the website reads it', async () => {
  const admin = await login('a@t.in', PW, 'admin');
  const tok = await login('k@t.in', 'Linked-pass-333');
  assert.equal((await call('PATCH', '/api/admin/appearance', tok, { style: 'glass' })).status, 403);
  assert.equal((await call('PATCH', '/api/admin/appearance', admin, { style: 'disco' })).status, 400);
  assert.equal((await call('PATCH', '/api/admin/appearance', admin, { style: 'glass', preloader: 'orbit', preloader_mode: 'always', density: 'compact' })).status, 200);
  const pub = await fetch(base + '/api/public/branding').then((x) => x.json());
  assert.equal(pub.appearance.style, 'glass'); assert.equal(pub.appearance.preloader, 'orbit'); assert.equal(pub.appearance.density, 'compact');
});

test('city names typed in lower case get a capital letter; mixed case stays', () => {
  const co = q.get('SELECT id FROM countries LIMIT 1');
  assert.equal(ensureCity(co.id, '  ghazipur ', null, null, 'Uttar Pradesh').name, 'Ghazipur');
  assert.equal(ensureCity(co.id, 'GHAZIPUR').name, 'Ghazipur', 'same city, any case');
  assert.equal(ensureCity(co.id, 'McLeod ganj').name, 'McLeod Ganj');
});

test('favicon falls back to the uploaded logo when no icon set was generated', async () => {
  fs.mkdirSync(path.join(tmp, 'uploads', 'branding'), { recursive: true });
  const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
  fs.writeFileSync(path.join(tmp, 'uploads', 'branding', 'logo-x.png'), png);
  q.run("INSERT INTO settings (key, value) VALUES ('branding', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", JSON.stringify({ logo: 'uploads/branding/logo-x.png', icons: null, favicon: null }));
  const r = await fetch(base + '/api/public/favicon');
  assert.equal(r.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), png);
});

test('v1.12 appearance: 12 styles, preloader speed and site name; unknown values refused', async () => {
  const admin = await login('a@t.in', PW, 'admin');
  for (const style of ['royal', 'neon', 'earth', 'bento', 'compact', 'ocean']) assert.equal((await call('PATCH', '/api/admin/appearance', admin, { style })).status, 200, style);
  assert.equal((await call('PATCH', '/api/admin/appearance', admin, { preloader_speed: 'turbo' })).status, 400);
  const r = await call('PATCH', '/api/admin/appearance', admin, { style: 'bento', preloader: 'cloche', preloader_speed: 'fast', preloader_brand: false });
  assert.equal(r.status, 200);
  const pub = await fetch(base + '/api/public/appearance').then((x) => x.json());
  assert.equal(pub.style, 'bento'); assert.equal(pub.preloader, 'cloche'); assert.equal(pub.preloader_speed, 'fast'); assert.equal(pub.preloader_brand, false);
  assert.equal(pub.brand_short, 'WAI'); assert.ok(pub.brand_name);
  assert.ok(!('brand_name' in JSON.parse(q.get("SELECT value FROM settings WHERE key = 'appearance'").value)), 'site name is not copied into the saved settings');
});
