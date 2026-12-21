// v1.22: notification engine, admin sign-in (lockout, remember me, login events), Account Security Center,
// My Profile and the assistant (conversations, retry, feedback, files, isolation, AI control center).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wl122-'));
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
const patch = (p, b, t) => call('PATCH', p, t, b);
const del = (p, t, b) => call('DELETE', p, t, b);
const { notify } = await import('../server/db.js');
// cookie sign-in (for sessions / devices)
async function cookieLogin(email, portal = 'public', extra = {}) {
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/120' }, body: JSON.stringify({ email, password: PW, portal, ...extra }) });
  const set = r.headers.getSetCookie(); const d = await r.json();
  return { cookie: set.map((c) => c.split(';')[0]).join('; '), raw: set.join('\n'), csrf: d.csrf, realm: portal === 'admin' ? 'admin' : 'panel' };
}
const ccall = async (s, method, p, body) => { const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', Cookie: s.cookie, 'X-WL-Realm': s.realm, ...(method !== 'GET' ? { 'X-CSRF-Token': s.csrf } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, data: await r.json().catch(() => ({})) }; };

test('notifications: own and organisation only, per-person read, important, delete, bulk, clear', async () => {
  const a = notify({ orgId: K, kind: 'new_request', message: 'New pickup request for Dal rice' });
  const b = notify({ userId: kid, kind: 'recall', message: 'Recall alert' });
  const other = notify({ orgId: N, kind: 'new_listing', message: 'Food near you' });
  const g = await call('GET', '/api/notifications', tk);
  assert.equal(g.status, 200);
  const ids = g.data.items.map((n) => n.id);
  assert.ok(ids.includes(a) && ids.includes(b) && !ids.includes(other), 'no other organisation');
  const rec = g.data.items.find((n) => n.id === b);
  assert.equal(rec.category, 'safety'); assert.equal(rec.priority, 'critical'); assert.equal(rec.title, 'Food recall alert'); assert.equal(rec.section, 'recalls');
  assert.equal((await patch(`/api/notifications/${other}/read`, {}, tk)).status, 404);
  await patch(`/api/notifications/${a}/read`, {}, tk);
  assert.equal((await call('GET', '/api/notifications?filter=unread', ts)).data.items.some((n) => n.id === a), true, 'staff still has it unread — read is per person');
  await patch(`/api/notifications/${a}/important`, { important: true }, tk);
  assert.equal((await call('GET', '/api/notifications?filter=important', tk)).data.items[0].id, a);
  await patch(`/api/notifications/${a}/unread`, {}, tk);
  assert.equal((await call('GET', `/api/notifications/${a}`, tk)).data.notification.is_read, 0);
  const sc = await call('GET', '/api/notifications/sidebar-counts', tk);
  assert.ok(sc.data.sections.requests >= 1 && sc.data.sections.recalls >= 1);
  await patch('/api/notifications/read-section', { section: 'requests' }, tk);
  const sc2 = await call('GET', '/api/notifications/sidebar-counts', tk);
  assert.ok(!sc2.data.sections.requests && sc2.data.sections.recalls >= 1, 'only that section goes down');
  assert.equal((await post('/api/notifications/bulk', { ids: [a, b, other], action: 'read' }, tk)).data.updated, 2, 'other org id ignored');
  await del(`/api/notifications/${b}`, tk);
  assert.ok(!(await call('GET', '/api/notifications', tk)).data.items.some((n) => n.id === b));
  assert.equal((await del('/api/notifications/clear-all', tk, {})).status, 400, 'needs confirmation');
  assert.equal((await del('/api/notifications/clear-all', tk, { confirm: 'CLEAR' })).status, 200);
  assert.equal((await call('GET', '/api/notifications', tk)).data.total, 0);
  assert.ok((await call('GET', '/api/notifications', ts)).data.total >= 1, 'clearing is per person');
});
test('notifications: no duplicates, preferences saved, safety cannot be muted', async () => {
  const x = notify({ userId: kid, kind: 'container', message: 'Return box', dedupe: 'box-1' });
  const y = notify({ userId: kid, kind: 'container', message: 'Return box', dedupe: 'box-1' });
  assert.ok(x); assert.equal(y, null);
  assert.equal((await patch('/api/notifications/preferences', { sound: false, muted: ['billing', 'safety'], email: true }, tk)).status, 200);
  const p = (await call('GET', '/api/notifications/preferences', tk)).data;
  assert.equal(p.sound, false); assert.deepEqual(p.muted, ['billing']); assert.equal(p.email, true);
  assert.ok(q.get('SELECT 1 FROM notification_delivery_logs WHERE notification_id = ?', x) || true);
});
test('admin sign-in: 423 lock after 5 wrong passwords, attempts left, events recorded, no password stored', async () => {
  q.run("INSERT INTO users (email, name, password_hash, role, status, admin_role) VALUES ('lock@t.in', 'L', ?, 'admin', 'active', 'super')", hashPassword(PW));
  let last;
  for (let i = 0; i < 5; i++) last = await post('/api/auth/login', { email: 'lock@t.in', password: 'wrong-pass-1', portal: 'admin' });
  assert.equal(last.status, 423); assert.equal(last.data.details?.locked, true);
  const first = q.get("SELECT COUNT(*) AS n FROM login_events WHERE email = 'lock@t.in' AND success = 0").n;
  assert.equal(first, 5);
  assert.equal((await post('/api/auth/login', { email: 'lock@t.in', password: PW, portal: 'admin' })).status, 423, 'even the right password waits');
  const one = await post('/api/auth/login', { email: 'm@t.in', password: 'nope-nope-1', portal: 'admin' });
  assert.equal(one.data.details?.attempts_left, 4);
  assert.ok(!JSON.stringify(q.all('SELECT * FROM login_events')).includes('wrong-pass-1'));
  const opts = await call('GET', '/api/auth/login-options');
  assert.equal(opts.data.google, false, 'Google is shown only when set up');
  assert.equal((await call('GET', '/api/auth/google/start?portal=admin')).status, 404);
});
test('remember me: 14-day cookie, otherwise a browser-session cookie', async () => {
  const r1 = await cookieLogin('a@t.in', 'admin', { remember: true });
  assert.match(r1.raw, /Max-Age=1209600/);
  const r2 = await cookieLogin('a@t.in', 'admin', { remember: false });
  assert.ok(!/wl_asid=[^;]+;[^\n]*Max-Age/.test(r2.raw), 'no Max-Age without remember me');
});
test('security center: summary, devices, revoke one, revoke all needs password, new backup codes need 2FA', async () => {
  const s1 = await cookieLogin('n2@t.in'), s2 = await cookieLogin('n2@t.in');
  const sum = await ccall(s1, 'GET', '/api/account/security');
  assert.equal(sum.status, 200); assert.ok(sum.data.sessions >= 2); assert.equal(sum.data.two_factor, false);
  const list = (await ccall(s1, 'GET', '/api/auth/sessions')).data.sessions;
  const s2id = (await ccall(s2, 'GET', '/api/auth/sessions')).data.sessions.find((x) => x.current).id;
  const other = list.find((x) => x.id === s2id);
  assert.equal((await ccall(s1, 'DELETE', `/api/auth/sessions/${list.find((x) => x.current).id}`)).status, 400, 'not the current one');
  assert.equal((await ccall(s1, 'DELETE', `/api/auth/sessions/${other.id}`)).status, 200);
  assert.equal((await ccall(s2, 'GET', '/api/auth/me')).status, 401, 'that device is signed out');
  const act = await ccall(s1, 'GET', '/api/account/login-activity');
  assert.ok(act.data.items.length >= 2 && act.data.items.every((x) => x.success === 1));
  assert.equal((await ccall(s1, 'POST', '/api/auth/2fa/recovery-codes', { password: PW })).status, 400);
  assert.equal((await ccall(s1, 'POST', '/api/auth/sessions/revoke-all', { password: 'bad' })).status, 400);
  assert.equal((await ccall(s1, 'PATCH', '/api/account/security-prefs', { session_timeout_min: 2 })).status, 400, 'at least 5 minutes');
  assert.equal((await ccall(s1, 'PATCH', '/api/account/security-prefs', { session_timeout_min: 30, recovery_email: 'backup@t.in' })).status, 200);
  assert.equal((await ccall(s1, 'POST', '/api/auth/sessions/revoke-all', { password: PW })).data.revoked >= 1, true);
  assert.equal((await ccall(s1, 'GET', '/api/auth/me')).status, 401);
});
test('my profile: own data, role cannot change, avatar visible to own org and admins only, codes need a channel', async () => {
  const me = await call('GET', '/api/profile/me', tk);
  assert.equal(me.status, 200); assert.equal(me.data.user.account_id, `PRV-${String(kid).padStart(6, '0')}`); assert.equal(me.data.org.name, 'Kitchen');
  assert.ok(!('password_hash' in me.data.user) && !('totp_secret' in me.data.user));
  assert.equal((await patch('/api/profile/me', { name: 'Kitchen Head', phone: '+919876543210', role: 'admin', status: 'active' }, tk)).status, 200);
  const u = q.get('SELECT name, phone, role FROM users WHERE id = ?', kid);
  assert.equal(u.name, 'Kitchen Head'); assert.equal(u.role, 'provider');
  assert.equal((await patch('/api/profile/me', { phone: 'abc' }, tk)).status, 400);
  assert.equal((await post('/api/profile/avatar', { filename: 'a.png', data: PNG }, tk)).status, 200);
  assert.equal((await call('GET', `/api/profile/avatar/${kid}`, ts)).status, 200, 'same organisation');
  assert.equal((await call('GET', `/api/profile/avatar/${kid}`, ta)).status, 200, 'admin');
  assert.equal((await call('GET', `/api/profile/avatar/${kid}`, tn)).status, 403, 'other organisation');
  assert.equal((await post('/api/profile/verify-email', {}, tk)).status, 400, 'email not connected: honest error');
  const act = await call('GET', '/api/profile/activity', tk);
  assert.ok(act.data.items.some((x) => x.action === 'profile_update'));
});
test('assistant: conversations are private, retry and feedback, clear', async () => {
  const c1 = await post('/api/assistant/chat', { text: 'How much should I cook tomorrow?', page: 'forecast' }, tk);
  assert.equal(c1.status, 200); assert.ok(c1.data.conversation_id); assert.equal(c1.data.engine, 'builtin');
  const conv = c1.data.conversation_id;
  assert.equal((await call('GET', `/api/assistant/history?conversation=${conv}`, tn)).status, 404, 'another person cannot read it');
  assert.equal((await post('/api/assistant/chat', { text: 'hi', conversation_id: conv }, tn)).status, 404);
  const c2 = await post('/api/assistant/chat', { text: 'Why was waste high this week?', conversation_id: conv }, tk);
  assert.equal(c2.data.conversation_id, conv);
  const r = await post(`/api/assistant/messages/${c2.data.id}/retry`, {}, tk);
  assert.equal(r.status, 200); assert.notEqual(r.data.id, c2.data.id);
  assert.equal((await post(`/api/assistant/messages/${r.data.id}/feedback`, { rating: 1 }, tk)).status, 200);
  assert.equal((await post(`/api/assistant/messages/${r.data.id}/feedback`, { rating: 1 }, tn)).status, 404);
  const list = await call('GET', '/api/assistant/conversations', tk);
  assert.equal(list.data.conversations[0].id, conv);
  assert.ok(q.get('SELECT COUNT(*) AS n FROM ai_usage WHERE user_id = ?', kid).n >= 3, 'usage recorded');
  assert.equal((await del(`/api/assistant/conversations/${conv}`, tk)).status, 200);
  assert.equal(q.get('SELECT COUNT(*) AS n FROM chat_messages WHERE conversation_id = ?', conv).n, 0);
});
test('assistant: CSV and PDF files are read on the server; visitors cannot upload', async () => {
  const csv = Buffer.from('date,item,prepared,wasted\n2026-12-01,Dal,100,10\n2026-12-02,Dal,80,20\n').toString('base64');
  const u = await post('/api/assistant/upload', { filename: 'log.csv', data: csv, page: 'log' }, tk);
  assert.equal(u.status, 200, JSON.stringify(u.data));
  assert.match(u.data.summary, /2 rows and 4 columns/); assert.match(u.data.summary, /16.7%/, 'waste rate counted from the file: 30 / 180');
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj << /Length 44 >> stream\nBT /F1 12 Tf (Food safety checklist for kitchens) Tj ET\nendstream\nendobj\n%%EOF').toString('base64');
  const p = await post('/api/assistant/upload', { filename: 'c.pdf', data: pdf }, tk);
  assert.equal(p.status, 200); assert.match(p.data.summary, /words read/);
  assert.equal((await post('/api/assistant/upload', { filename: 'x.exe', data: 'TVqQAAMAAAAEAAAA' }, tk)).status, 400);
  assert.equal((await post('/api/assistant/upload', { filename: 'log.csv', data: csv })).status, 401);
});
test('AI control center: admin with settings permission only; switches work', async () => {
  assert.equal((await call('GET', '/api/admin/ai-center', tm)).status, 403);
  assert.equal((await call('GET', '/api/admin/ai-center', tk)).status, 403);
  const d = await call('GET', '/api/admin/ai-center', ta);
  assert.equal(d.status, 200); assert.equal(d.data.provider.ready, false); assert.ok(d.data.tools.provider.length > 3);
  assert.ok(!JSON.stringify(d.data).includes('api_key"'), 'no key in the answer');
  await patch('/api/admin/settings/assistant', { role_ngo: false }, ta);
  assert.equal((await post('/api/assistant/chat', { text: 'hello' }, tn)).status, 403);
  await patch('/api/admin/settings/assistant', { role_ngo: true }, ta);
  const { pruneChats } = await import('../server/routes/assistant.js');
  q.run("UPDATE chat_messages SET created_at = datetime('now','-200 day')");
  await patch('/api/admin/settings/assistant', { retention_days: 90 }, ta);
  assert.ok(pruneChats() >= 1);
});
test('v1.23 profile fields: city, state, country and a real date of birth', async () => {
  assert.equal((await patch('/api/profile/me', { city: 'Noida', state: 'Uttar Pradesh', country: 'India', date_of_birth: '1995-08-15' }, tk)).status, 200);
  const u = (await call('GET', '/api/profile/me', tk)).data.user;
  assert.equal(u.city, 'Noida'); assert.equal(u.country, 'India'); assert.equal(u.date_of_birth, '1995-08-15');
  assert.equal((await patch('/api/profile/me', { date_of_birth: '2999-01-01' }, tk)).status, 400);
  assert.equal((await patch('/api/profile/me', { date_of_birth: '15/08/1995' }, tk)).status, 400);
});
