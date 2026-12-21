// v1.09: integrations checked against real local servers (no outside network, no real keys).
// What this proves: our SMTP client, web-push encryption + VAPID, signed webhooks, the SMS webhook provider and
// Razorpay signature checks are correct by their specifications. It does NOT prove that Gmail, Twilio, WhatsApp,
// Telegram or Razorpay accept your account: that needs your keys and the "Test" buttons in Admin → Integrations.
// Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import crypto from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wl109-'));
process.env.DB_FILE = path.join(tmp, 'test.db');
process.env.UPLOAD_DIR = path.join(tmp, 'uploads');
process.env.DOCUMENT_DIR = path.join(tmp, 'documents');
process.env.AI_SERVICE_URL = 'off';
process.env.WEATHER = 'off';
process.env.QUIET = 'true';

const { q } = await import('../server/db.js');
const { hashPassword } = await import('../server/lib/auth.js');
const { setCfg } = await import('../server/config-store.js');
const { sendEmail, sendSms, pushToUser } = await import('../server/services/channels.js');
const { server } = await import('../server/index.js');
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;
const closers = [() => server.close()];
test.after(() => { closers.forEach((c) => c()); fs.rmSync(tmp, { recursive: true, force: true }); });

const pw = 'Strong-pass-123';
const K = q.run("INSERT INTO organizations (name, kind, org_type, verified) VALUES ('Kitchen', 'provider', 'restaurant', 1)").id;
const uid = q.run("INSERT INTO users (email, name, password_hash, role, status, org_id, org_role) VALUES ('k@t.in', 'K', ?, 'provider', 'active', ?, 'manager')", hashPassword(pw), K).id;
const tok = (await (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'k@t.in', password: pw, portal: 'public', api: true }) })).json()).token;
const call = async (method, p, body) => { const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, data: await r.json() }; };
const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => { closers.push(() => srv.close()); r(srv.address().port); }));

// ---------------------------------------------------------------- a small SMTP server (RFC 5321 subset + AUTH LOGIN)
function smtpServer({ rejectAuth = false } = {}) {
  const got = [];
  const srv = net.createServer((s) => {
    let mode = 'cmd', data = '', auth = [], buf = '';
    const msg = { rcpt: [] };
    s.write('220 test ESMTP\r\n');
    s.on('data', (d) => {
      buf += d.toString('utf8');
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (mode === 'data') { if (line === '.') { mode = 'cmd'; msg.data = data; got.push(msg); s.write('250 queued\r\n'); } else data += line.replace(/^\.\./, '.') + '\r\n'; continue; }
        if (mode === 'auth') { auth.push(Buffer.from(line, 'base64').toString()); if (auth.length < 2) s.write('334 UGFzc3dvcmQ6\r\n'); else { msg.auth = auth; mode = 'cmd'; s.write(rejectAuth ? '535 bad credentials\r\n' : '235 ok\r\n'); } continue; }
        const c = line.slice(0, 4).toUpperCase();
        if (c === 'EHLO') s.write('250-test\r\n250 AUTH LOGIN\r\n');
        else if (c === 'AUTH') { mode = 'auth'; s.write('334 VXNlcm5hbWU6\r\n'); }
        else if (c === 'MAIL') { msg.from = line; s.write('250 ok\r\n'); }
        else if (c === 'RCPT') { msg.rcpt.push(line); s.write('250 ok\r\n'); }
        else if (c === 'DATA') { mode = 'data'; s.write('354 go\r\n'); }
        else if (c === 'QUIT') { s.write('221 bye\r\n'); s.end(); }
        else s.write('500 ?\r\n');
      }
    });
  });
  return { srv, got };
}
const decodePart = (raw, type) => {
  const part = raw.split(/--wl\w+/).find((p) => p.includes(`Content-Type: ${type}`));
  return Buffer.from(part.split('\r\n\r\n')[1].replace(/\s+/g, ''), 'base64').toString('utf8');
};

test('email: the SMTP client logs in, sends UTF-8 text and HTML, and never logs the password', async () => {
  const { srv, got } = smtpServer();
  const port = await listen(srv);
  setCfg('email', { host: '127.0.0.1', port, user: 'mailer@t.in', pass: 'app-password-123', from: 'WasteLess AI <noreply@t.in>' });
  const text = 'नमस्ते! Pickup is ready.\n.\nA line that starts with a dot stays.';
  assert.equal(await sendEmail('ngo@t.in', 'पिकअप तैयार है', text, uid), true);
  assert.equal(got.length, 1);
  assert.deepEqual(got[0].auth, ['mailer@t.in', 'app-password-123']);
  assert.match(got[0].from, /<noreply@t\.in>/); assert.match(got[0].rcpt[0], /<ngo@t\.in>/);
  assert.match(got[0].data, /Subject: =\?UTF-8\?B\?/);
  assert.equal(decodePart(got[0].data, 'text/plain'), text);
  assert.match(decodePart(got[0].data, 'text/html'), /नमस्ते/);
  const row = q.get("SELECT * FROM messages_log WHERE channel = 'email' ORDER BY id DESC LIMIT 1");
  assert.equal(row.status, 'sent');
  assert.ok(!JSON.stringify(q.all('SELECT * FROM messages_log')).includes('app-password-123'));
});

test('email: a wrong SMTP password is reported as failed, not as sent', async () => {
  const { srv } = smtpServer({ rejectAuth: true });
  const port = await listen(srv);
  setCfg('email', { host: '127.0.0.1', port, user: 'mailer@t.in', pass: 'wrong', from: 'noreply@t.in' });
  assert.equal(await sendEmail('ngo@t.in', 'Hi', 'Hello', uid), false);
  const row = q.get("SELECT * FROM messages_log WHERE channel = 'email' ORDER BY id DESC LIMIT 1");
  assert.equal(row.status, 'failed'); assert.match(row.error, /535/);
  assert.ok(!row.error.includes('wrong'));
});

// ---------------------------------------------------------------- web push: decrypt with an independent RFC 8291 implementation
test('push: the payload decrypts with the browser keys, the VAPID token is valid, and unsubscribe stops delivery', async () => {
  const ua = crypto.createECDH('prime256v1'); ua.generateKeys();
  const authSecret = crypto.randomBytes(16);
  const got = [];
  const port = await listen(http.createServer((req, res) => { const ch = []; req.on('data', (c) => ch.push(c)); req.on('end', () => { got.push({ h: req.headers, body: Buffer.concat(ch) }); res.writeHead(201); res.end(); }); }));
  const endpoint = `http://127.0.0.1:${port}/push/abc`;
  // the subscribe route only accepts https endpoints, so the local test endpoint is stored directly
  q.run('INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES (?,?,?,?)', uid, endpoint, ua.getPublicKey().toString('base64url'), authSecret.toString('base64url'));
  await pushToUser(uid, 'WasteLess AI', 'खाना तैयार है');
  assert.equal(got.length, 1);
  const { h, body } = got[0];
  assert.equal(h['content-encoding'], 'aes128gcm');
  // RFC 8188 header: salt(16) | rs(4) | idlen(1) | keyid(idlen) | ciphertext
  const salt = body.subarray(0, 16), idlen = body[20], asPub = body.subarray(21, 21 + idlen), ct = body.subarray(21 + idlen);
  const shared = ua.computeSecret(asPub);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), ua.getPublicKey(), asPub]);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', shared, authSecret, keyInfo, 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(ct.subarray(ct.length - 16));
  const plain = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  assert.equal(plain[plain.length - 1], 2); // last-record padding delimiter
  assert.deepEqual(JSON.parse(plain.subarray(0, -1).toString('utf8')), { title: 'WasteLess AI', body: 'खाना तैयार है', url: '/app' });
  // VAPID (RFC 8292): ES256 JWT signed by the server key, audience = push service origin
  const [, t, k] = h.authorization.match(/^vapid t=([^,]+), k=(.+)$/);
  const [hd, pl, sig] = t.split('.');
  const pub = Buffer.from(k, 'base64url');
  const key = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33, 65).toString('base64url') }, format: 'jwk' });
  assert.ok(crypto.verify('sha256', Buffer.from(`${hd}.${pl}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')));
  const claims = JSON.parse(Buffer.from(pl, 'base64url').toString());
  assert.equal(claims.aud, `http://127.0.0.1:${port}`); assert.ok(claims.exp > Date.now() / 1000);
  // turning push off removes the subscription on the server, so nothing more is sent
  assert.equal((await call('POST', '/api/push/unsubscribe', { endpoint })).status, 200);
  await pushToUser(uid, 'WasteLess AI', 'again');
  assert.equal(got.length, 1);
});

// ---------------------------------------------------------------- signed webhooks and the SMS webhook provider
test('webhooks: the test call is signed with HMAC-SHA256 of the exact body', async () => {
  const got = [];
  const port = await listen(http.createServer((req, res) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { got.push({ h: req.headers, b }); res.writeHead(200); res.end('ok'); }); }));
  const made = await call('POST', '/api/webhooks', { url: `http://127.0.0.1:${port}/hook`, events: ['*'] });
  assert.equal(made.status, 200);
  const t = await call('POST', `/api/webhooks/${made.data.id}/test`);
  assert.deepEqual(t.data, { ok: true, status: 200 });
  const want = 'sha256=' + crypto.createHmac('sha256', made.data.secret).update(got[0].b).digest('hex');
  assert.equal(got[0].h['x-wasteless-signature'], want);
  assert.equal(JSON.parse(got[0].b).event, 'test');
});

test('sms: the webhook provider receives the number in +91 form and the text', async () => {
  const got = [];
  const port = await listen(http.createServer((req, res) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { got.push(JSON.parse(b)); res.writeHead(200); res.end('{}'); }); }));
  setCfg('sms', { provider: 'webhook', webhook_url: `http://127.0.0.1:${port}/sms` });
  assert.equal(await sendSms('98765 43210', 'Pickup at 2 pm', uid), true);
  assert.deepEqual(got[0], { to: '+919876543210', text: 'Pickup at 2 pm' });
  setCfg('sms', { provider: 'webhook', webhook_url: `http://127.0.0.1:${port + 1}/closed` });
  assert.equal(await sendSms('9876543210', 'x', uid), false);
});

// ---------------------------------------------------------------- Razorpay signatures
test('billing: a correct Razorpay signature activates the plan; a wrong one is refused', async () => {
  setCfg('billing', { razorpay_key_id: 'rzp_test_x', razorpay_key_secret: 'test-secret-abc', razorpay_webhook_secret: 'hook-secret', plans: JSON.stringify([{ id: 'pro', name: 'Pro', amount: 999 }]) });
  q.run("INSERT INTO subscriptions (org_id, plan, amount, gateway_order_id) VALUES (?, 'pro', 999, 'order_1')", K);
  const sign = (s) => crypto.createHmac('sha256', 'test-secret-abc').update(s).digest('hex');
  const bad = await call('POST', '/api/billing/verify', { razorpay_order_id: 'order_1', razorpay_payment_id: 'pay_1', razorpay_signature: sign('order_1|pay_2') });
  assert.equal(bad.status, 400);
  assert.equal(q.get('SELECT plan FROM organizations WHERE id = ?', K).plan, 'free');
  const ok = await call('POST', '/api/billing/verify', { razorpay_order_id: 'order_1', razorpay_payment_id: 'pay_1', razorpay_signature: sign('order_1|pay_1') });
  assert.equal(ok.status, 200);
  assert.equal(q.get('SELECT plan FROM organizations WHERE id = ?', K).plan, 'pro');
  // webhook: signed with the webhook secret over the raw body
  const raw = JSON.stringify({ event: 'payment.failed', payload: { payment: { entity: { id: 'pay_9', order_id: 'order_x' } } } });
  const post = (sig) => fetch(base + '/api/integrations/razorpay/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': sig }, body: raw });
  assert.equal((await post('0'.repeat(64))).status, 403);
  assert.equal((await post(crypto.createHmac('sha256', 'hook-secret').update(raw).digest('hex'))).status, 200);
});

// ---------------------------------------------------------------- remove text from a slide (routes; the image work itself runs in the Python service)
test('slides: remove-text checks the areas, explains when the AI service is off, and restore needs an edited slide', async () => {
  const aid = q.run("INSERT INTO users (email, name, password_hash, role, status, admin_role) VALUES ('a@t.in', 'A', ?, 'admin', 'active', 'super')", hashPassword(pw)).id;
  const at = (await (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'a@t.in', password: pw, portal: 'admin', api: true }) })).json()).token;
  const adm = async (p, body) => { const r = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + at }, body: JSON.stringify(body || {}) }); return { status: r.status, data: await r.json() }; };
  const sid = q.get('SELECT id FROM slides ORDER BY id LIMIT 1').id;
  assert.equal((await adm(`/api/admin/slides/${sid}/remove-text`, { boxes: [] })).status, 400);
  assert.equal((await adm(`/api/admin/slides/${sid}/remove-text`, { boxes: [{ x: 0.5, y: 0.5, w: 2, h: 0.1 }] })).status, 400);
  const off = await adm(`/api/admin/slides/${sid}/remove-text`, { boxes: [{ x: 0.1, y: 0.1, w: 0.2, h: 0.05 }] });
  assert.equal(off.status, 400); assert.match(off.data.error, /AI service/);
  assert.equal((await adm(`/api/admin/slides/${sid}/restore-image`)).status, 400);
  // restore puts the original back
  const before = q.get('SELECT image FROM slides WHERE id = ?', sid).image;
  q.run("UPDATE slides SET image = 'uploads/aaaaaaaaaaaaaaaaaaaaaaaa.webp', original_image = ? WHERE id = ?", before, sid);
  assert.equal((await adm(`/api/admin/slides/${sid}/restore-image`)).status, 200);
  assert.deepEqual(q.get('SELECT image, original_image FROM slides WHERE id = ?', sid), { image: before, original_image: null });
  // kitchens cannot use it
  assert.equal((await call('POST', `/api/admin/slides/${sid}/restore-image`)).status, 403);
  void aid;
});
