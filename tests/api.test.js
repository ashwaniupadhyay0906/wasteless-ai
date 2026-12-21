// End-to-end API test of the full workflow on a throw-away database.
// Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wl-'));
process.env.DB_FILE = path.join(tmp, 'test.db');
process.env.UPLOAD_DIR = path.join(tmp, 'uploads');
process.env.DOCUMENT_DIR = path.join(tmp, 'documents');
process.env.AI_SERVICE_URL = process.env.TEST_AI_URL || 'off';
process.env.WEATHER = 'off';
process.env.QUIET = 'true';

const { q } = await import('../server/db.js');
const { hashPassword } = await import('../server/lib/auth.js');
const { server } = await import('../server/index.js');

await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;
const call = async (method, url, body, token) => {
  const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: await res.json() };
};
const day = (n) => { const d = new Date(); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };

test.after(() => { server.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

let admin, provider, ngo;

test('public impact starts empty (no dummy numbers)', async () => {
  const r = await call('GET', '/api/public/impact');
  assert.equal(r.status, 200);
  assert.equal(r.data.meals, 0);
  assert.equal((await call('GET', '/api/public/forecast-preview')).data.preview, null);
});

test('registration needs admin approval', async () => {
  q.run("INSERT INTO users (name,email,password_hash,role,status) VALUES ('Admin','admin@test.in',?,'admin','active')", hashPassword('adminpass1'));
  admin = (await call('POST', '/api/auth/login', { email: 'admin@test.in', password: 'adminpass1', api: true })).data.token;
  assert.ok(admin);

  const reg = await call('POST', '/api/auth/register', { name: 'Canteen Head', email: 'canteen@test.in', password: 'Kitchen2026x', role: 'provider', consent: true,
    org_name: 'Test Canteen', org_type: 'canteen', city: 'Greater Noida', lat: 28.47, lng: 77.49 });
  assert.equal(reg.data.pending, true);
  const denied = await call('POST', '/api/auth/login', { email: 'canteen@test.in', password: 'Kitchen2026x', api: true });
  assert.equal(denied.status, 403);

  await call('POST', '/api/auth/register', { name: 'NGO Lead', email: 'ngo@test.in', password: 'ngopass12', role: 'ngo', consent: true,
    org_name: 'Test NGO', org_type: 'ngo', city: 'Greater Noida', lat: 28.475, lng: 77.495, capacity_meals: 100 });

  const bad = await call('POST', '/api/auth/register', { name: 'X', email: 'nope', password: '1', role: 'provider' });
  assert.equal(bad.status, 400);
  assert.ok(bad.data.details.email);

  const users = (await call('GET', '/api/admin/users?status=pending', null, admin)).data.users;
  assert.equal(users.length, 2);
  for (const u of users) assert.equal((await call('PATCH', `/api/admin/users/${u.id}`, { status: 'active', verify_org: true, force: true }, admin)).status, 200);
  provider = (await call('POST', '/api/auth/login', { email: 'canteen@test.in', password: 'Kitchen2026x', api: true })).data.token;
  ngo = (await call('POST', '/api/auth/login', { email: 'ngo@test.in', password: 'ngopass12', api: true })).data.token;
  assert.ok(provider && ngo);
});

test('roles cannot open other panels', async () => {
  assert.equal((await call('GET', '/api/admin/overview', null, provider)).status, 403);
  assert.equal((await call('GET', '/api/provider/summary', null, ngo)).status, 403);
  assert.equal((await call('GET', '/api/ngo/listings')).status, 401);
});

test('provider logs history, admin trains federated model, forecast works', async () => {
  const item = (await call('POST', '/api/provider/items', { name: 'Veg Thali', unit: 'meals' }, provider)).data.id;
  const entries = [];
  for (let k = 45; k >= 1; k--) {
    const wd = new Date(day(k) + 'T00:00:00Z').getUTCDay();
    const demand = (wd === 0 || wd === 6 ? 60 : 120) + (k % 5);
    entries.push({ item_id: item, log_date: day(k), prepared: 140, sold: Math.min(demand, 140), wasted: 140 - Math.min(demand, 140) });
  }
  assert.equal((await call('POST', '/api/provider/logs', { entries }, provider)).data.saved, 45);

  const invalid = await call('POST', '/api/provider/logs', { item_id: item, log_date: day(1), prepared: 10, sold: 20 }, provider);
  assert.equal(invalid.status, 400);

  const before = await call('GET', '/api/provider/forecast', null, provider);
  assert.equal(before.data.items[0].status, 'no_model');

  const trained = await call('POST', '/api/ml/train', { mode: 'federated', rounds: 15 }, admin);
  assert.equal(trained.status, 200, JSON.stringify(trained.data));
  assert.equal(trained.data.history.length, 15);

  const fc = await call('GET', '/api/provider/forecast?days=7', null, provider);
  const d = fc.data.items[0].days;
  assert.equal(d.length, 7);
  for (const x of d) {
    assert.ok(x.predicted > 30 && x.predicted < 200, `forecast ${x.predicted} in range`);
    assert.ok(['low', 'medium', 'high'].includes(x.risk_level));
  }
  const alerts = (await call('GET', '/api/provider/alerts', null, provider)).data.alerts;
  assert.ok(Array.isArray(alerts));
  assert.ok((await call('GET', '/api/public/forecast-preview')).data.preview.predicted > 0);

  const cmp = (await call('GET', '/api/ml/compare?rounds=10', null, admin)).data.comparison;
  assert.ok(cmp.centralized.mae >= 0 && cmp.federated.mae >= 0);
});

test('surplus → request → accept → pickup → delivery updates impact', async () => {
  const best = new Date(Date.now() + 3 * 3600e3).toISOString();
  const l = await call('POST', '/api/provider/listings', { title: 'Lunch surplus', quantity: 30, meals_estimate: 30, best_before: best }, provider);
  assert.equal(l.status, 200, JSON.stringify(l.data));
  assert.equal(l.data.notified, 1);

  const notes = (await call('GET', '/api/notifications', null, ngo)).data.notifications;
  assert.ok(notes.some((n) => n.kind === 'new_listing'));

  const list = (await call('GET', '/api/ngo/listings', null, ngo)).data.listings;
  assert.equal(list.length, 1);
  assert.ok(list[0].score > 50 && list[0].distance_km < 2);

  const req = await call('POST', `/api/ngo/listings/${list[0].id}/request`, {}, ngo);
  assert.equal(req.status, 200);
  assert.equal((await call('POST', `/api/ngo/listings/${list[0].id}/request`, {}, ngo)).status, 400);

  const prs = (await call('GET', '/api/provider/requests', null, provider)).data.requests;
  assert.equal((await call('PATCH', `/api/provider/requests/${prs[0].id}`, { action: 'accept' }, provider)).status, 200);
  assert.equal((await call('PATCH', `/api/ngo/requests/${prs[0].id}`, { action: 'delivered', meals_delivered: 28 }, ngo)).status, 400);
  // pickup needs a food safety check
  assert.equal((await call('PATCH', `/api/ngo/requests/${prs[0].id}`, { action: 'picked_up' }, ngo)).status, 400);
  assert.equal((await call('PATCH', `/api/ngo/requests/${prs[0].id}`, { action: 'picked_up', condition_ok: true, packaging_ok: true, temperature_ok: true }, ngo)).status, 200);
  assert.equal((await call('PATCH', `/api/ngo/requests/${prs[0].id}`, { action: 'delivered', meals_delivered: 28, place: 'Night shelter', group_type: 'shelter', people_served: 25 }, ngo)).status, 200);
  assert.equal((await call('POST', `/api/ngo/requests/${prs[0].id}/rating`, { rating: 5, comment: 'Well packed' }, ngo)).status, 200);

  const impact = (await call('GET', '/api/public/impact')).data;
  assert.equal(impact.meals, 28);
  assert.equal(impact.rescues, 1);
  const overview = (await call('GET', '/api/admin/overview', null, admin)).data;
  assert.equal(overview.impact.meals, 28);
});

test('contact form and story moderation', async () => {
  assert.equal((await call('POST', '/api/public/contact', { name: 'Visitor', email: 'v@x.in', message: 'We run a hotel and want to join.' })).status, 200);
  assert.equal((await call('GET', '/api/admin/messages', null, admin)).data.messages.length, 1);
  const s = await call('POST', '/api/ngo/stories', { title: 'First rescue', body: 'Twenty-eight meals reached the night shelter today.', consent: { true_story: true, permission: true } }, ngo);
  assert.equal((await call('GET', '/api/public/stories')).data.stories.length, 0);
  await call('PATCH', `/api/admin/stories/${s.data.id}`, { status: 'published' }, admin);
  assert.equal((await call('GET', '/api/public/stories')).data.stories.length, 1);
  assert.ok((await call('GET', '/api/admin/audit', null, admin)).data.logs.length > 5);
});

/* ------------------------- WAI v.1.00 features ------------------------- */
test('version and changelog are public', async () => {
  const v = (await call('GET', '/api/public/version')).data;
  assert.match(v.label, /^WAI v\.1\.\d\d$/);
  const cl = (await call('GET', '/api/public/changelog')).data;
  assert.ok(cl.releases[0].items.length > 0);
});

test('admin publishes a release; everyone is notified; version updates', async () => {
  assert.equal((await call('POST', '/api/admin/releases', { version: '1.00', title: 'Dup', items: [{ type: 'new', text: 'x x x' }] }, admin)).status, 400);
  const next = (Math.round((parseFloat((await call('GET', '/api/public/version')).data.version) + 0.01) * 100) / 100).toFixed(2);
  const draft = await call('POST', '/api/admin/releases', { version: next, title: 'Small fixes', status: 'draft', items: [{ type: 'fixed', area: 'NGO panel', text: 'Fixed pickup sorting' }] }, admin);
  assert.equal(draft.status, 200, JSON.stringify(draft.data));
  const before = (await call('GET', '/api/public/version')).data.version;
  assert.notEqual(before, next);
  assert.equal((await call('PATCH', `/api/admin/releases/${draft.data.id}`, { status: 'published' }, admin)).status, 200);
  assert.equal((await call('GET', '/api/public/version')).data.label, `WAI v.${next}`);
  const n = (await call('GET', '/api/notifications', null, provider)).data.notifications;
  assert.ok(n.some((x) => x.kind === 'software_update' && x.message.includes(`WAI v.${next}`)));
  assert.equal((await call('POST', '/api/admin/releases', { version: '1.00', title: 'Lower', items: [{ type: 'new', text: 'abc' }] }, admin)).status, 400);
});

test('CMS changes appear on the public site', async () => {
  const site = (await call('GET', '/api/public/site')).data;
  assert.equal(site.slides.length, 6); // v1.07: the chef photo is the first slide
  assert.ok(site.faqs.length >= 5);
  const hero = { ...site.content.hero, line1: 'Cook smart.' };
  assert.equal((await call('PATCH', '/api/admin/cms/hero', { value: hero }, admin)).status, 200);
  assert.equal((await call('GET', '/api/public/site')).data.content.hero.line1, 'Cook smart.');
  assert.equal((await call('PATCH', '/api/admin/cms/hero', { value: { ...hero, hacked: 1 } }, admin)).status, 400);
  assert.equal((await call('PATCH', '/api/admin/cms/impact', { value: { title: 'x', image: 'http://evil/x.png', points: [] } }, admin)).status, 400);
  // upload a tiny PNG and add it as a slide
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const up = await call('POST', '/api/media', { filename: 'a.png', data: png }, admin);
  assert.equal(up.status, 200, JSON.stringify(up.data));
  assert.equal((await call('POST', '/api/media', { filename: 'a.txt', data: Buffer.from('hello').toString('base64') }, admin)).status, 400);
  assert.equal((await call('POST', '/api/admin/slides', { image: up.data.path, caption: 'New' }, admin)).status, 200);
  assert.equal((await call('GET', '/api/public/site')).data.slides.length, 7);
  const img = await fetch(base + '/' + up.data.path);
  assert.equal(img.status, 200);
  assert.equal((await call('POST', '/api/admin/cms/hero/reset', {}, admin)).status, 200);
  assert.equal((await call('GET', '/api/public/site')).data.content.hero.line1, 'Predict. Rescue.');
});

test('admin roles limit sections', async () => {
  assert.equal((await call('POST', '/api/admin/users', { name: 'Mod', email: 'mod@test.in', password: 'modpass12', admin_role: 'moderator' }, admin)).status, 200);
  const mod = (await call('POST', '/api/auth/login', { email: 'mod@test.in', password: 'modpass12', api: true })).data.token;
  assert.equal((await call('GET', '/api/admin/complaints', null, mod)).status, 200);
  assert.equal((await call('GET', '/api/admin/cms', null, mod)).status, 403);
  assert.equal((await call('GET', '/api/ml/models', null, mod)).status, 403);
  assert.equal((await call('GET', '/api/admin/system', null, mod)).status, 403);
});

test('staff accounts cannot manage listings', async () => {
  assert.equal((await call('POST', '/api/org/staff', { name: 'Cook', email: 'cook@test.in', password: 'Stove2026x' }, provider)).status, 200);
  const staff = (await call('POST', '/api/auth/login', { email: 'cook@test.in', password: 'Stove2026x', api: true })).data.token;
  const items = (await call('GET', '/api/provider/items', null, staff)).data.items;
  assert.equal((await call('POST', '/api/provider/logs', { item_id: items[0].id, log_date: day(0), prepared: 100, sold: 90, wasted: 8, waste_reason: 'over_prepared' }, staff)).status, 200);
  assert.equal((await call('POST', '/api/provider/listings', { title: 'xx food', quantity: 5, meals_estimate: 5, best_before: new Date(Date.now() + 3600e3).toISOString() }, staff)).status, 403);
  assert.equal((await call('PATCH', '/api/profile', { phone: '1' }, staff)).status, 403);
});

test('special days, inventory and reports', async () => {
  const tomorrow = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
  assert.equal((await call('POST', '/api/provider/events', { event_date: tomorrow, name: 'College fest' }, provider)).status, 200);
  const fc = (await call('GET', '/api/provider/forecast?days=3', null, provider)).data;
  assert.equal(fc.items[0].days[0].event, true);
  assert.equal((await call('POST', '/api/provider/inventory', { name: 'Paneer', quantity: 4, unit: 'kg', expiry_at: new Date(Date.now() + 3 * 3600e3).toISOString() }, provider)).status, 200);
  const alerts = (await call('GET', '/api/provider/alerts', null, provider)).data.alerts;
  assert.ok(alerts.some((a) => a.kind === 'inventory'));
  const rep = (await call('GET', '/api/provider/reports', null, provider)).data;
  assert.ok(rep.byItem.length && rep.byReason.some((r) => r.reason === 'over_prepared'));
  const imp = (await call('GET', '/api/provider/impact', null, provider)).data;
  assert.equal(imp.meals, 28); assert.equal(imp.people_served, 25); assert.equal(imp.rating.avg, 5);
  const nrep = (await call('GET', '/api/ngo/reports', null, ngo)).data;
  assert.equal(nrep.totals.people, 25);
});

test('documents, complaints and password reset', async () => {
  const pdf = Buffer.from('%PDF-1.4\n%test\n').toString('base64');
  const m = await call('POST', '/api/media', { filename: 'fssai.pdf', data: pdf, purpose: 'document' }, provider);
  assert.equal(m.status, 200, JSON.stringify(m.data));
  assert.ok(m.data.path.startsWith('documents/'));
  assert.equal((await fetch(base + '/' + m.data.path)).status, 404); // never public
  const d = await call('POST', '/api/documents', { doc_type: 'FSSAI licence', media_id: m.data.id }, provider);
  const docs = (await call('GET', '/api/admin/documents', null, admin)).data.documents;
  assert.equal(docs.length, 1);
  assert.equal((await call('PATCH', `/api/admin/documents/${d.data.id}`, { status: 'approved' }, admin)).status, 200);
  const file = await fetch(base + `/api/files/${m.data.id}`, { headers: { Authorization: 'Bearer ' + admin } });
  assert.equal(file.status, 200);

  const c = await call('POST', '/api/complaints', { kind: 'late', description: 'The pickup was two hours late.' }, provider);
  assert.equal(c.status, 200);
  assert.equal((await call('PATCH', `/api/admin/complaints/${c.data.id}`, { status: 'resolved' }, admin)).status, 400);
  assert.equal((await call('PATCH', `/api/admin/complaints/${c.data.id}`, { status: 'resolved', resolution: 'Spoke to the NGO.' }, admin)).status, 200);

  assert.equal((await call('POST', '/api/auth/forgot', { email: 'ngo@test.in' })).status, 200);
  const rs = (await call('GET', '/api/admin/password-resets', null, admin)).data.resets;
  const link = (await call('POST', `/api/admin/password-resets/${rs[0].id}/issue`, {}, admin)).data.link;
  const token = new URL(link).searchParams.get('reset');
  assert.equal((await call('POST', '/api/auth/reset', { token, password: 'brandnew99' })).status, 200);
  assert.equal((await call('POST', '/api/auth/reset', { token, password: 'again12345' })).status, 400);
  assert.equal((await call('POST', '/api/auth/login', { email: 'ngo@test.in', password: 'brandnew99', api: true })).status, 200);
});

test('settings, announcements, ML analytics, system backup', async () => {
  assert.equal((await call('PATCH', '/api/admin/settings/matching', { radius_km: 10, w_verified: 30 }, admin)).status, 200);
  assert.equal((await call('PATCH', '/api/admin/settings/matching', { bogus: 1 }, admin)).status, 400);
  const an = await call('POST', '/api/admin/announcements', { audience: 'ngo', message: 'Diwali food drive this week' }, admin);
  assert.equal(an.data.recipients, 1);
  for (const path of ['/api/ml/quality', '/api/ml/forecast-vs-actual', '/api/ml/waste-impact', '/api/ml/redistribution', '/api/ml/explain', '/api/ml/settings']) {
    assert.equal((await call('GET', path, null, admin)).status, 200, path);
  }
  assert.equal((await call('PATCH', '/api/ml/settings', { dp_noise: 0.05, auto_retrain: true }, admin)).status, 200);
  const ex = await call('POST', '/api/ml/experiment', { mode: 'federated', rounds: 5, dp_noise: 0.05 }, admin);
  assert.equal(ex.status, 200); assert.equal(ex.data.history.length, 5);
  assert.equal((await call('POST', '/api/ml/train', { mode: 'federated' }, admin)).status, 200);
  assert.equal((await call('GET', '/api/admin/system', null, admin)).status, 200);
  const bk = await fetch(base + '/api/admin/system/backup', { headers: { Authorization: 'Bearer ' + admin } });
  assert.equal(bk.status, 200);
  const buf = Buffer.from(await bk.arrayBuffer());
  assert.equal(buf.slice(0, 15).toString(), 'SQLite format 3');
});

/* ------------------------- WAI v.1.01 features ------------------------- */
const { totpCode } = await import('../server/lib/auth.js');
async function rawCall(method, url, { body, cookie, csrf, lang, realm, ip } = {}) {
  const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...(realm ? { 'X-WL-Realm': realm } : {}), ...(ip ? { 'X-Forwarded-For': ip } : {}), ...(cookie ? { Cookie: cookie } : {}), ...(csrf ? { 'X-CSRF-Token': csrf } : {}), ...(lang ? { 'X-Lang': lang } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: await res.json().catch(() => ({})), headers: res.headers };
}

test('browser login uses an HttpOnly cookie and needs the CSRF token for changes', async () => {
  const r = await rawCall('POST', '/api/auth/login', { body: { email: 'admin@test.in', password: 'adminpass1' } });
  assert.equal(r.status, 200);
  assert.equal(r.data.token, undefined); // no token in the body for browsers
  const set = r.headers.get('set-cookie');
  assert.match(set, /wl_asid=.+HttpOnly/); // v1.18: admins get their own cookie
  const cookie = set.split(';')[0];
  const me = await rawCall('GET', '/api/auth/me', { cookie, realm: 'admin' });
  assert.equal(me.status, 200); assert.ok(me.data.csrf);
  assert.equal((await rawCall('PATCH', '/api/auth/preferences', { cookie, realm: 'admin', body: { theme: 'night' } })).status, 403);
  assert.equal((await rawCall('PATCH', '/api/auth/preferences', { cookie, realm: 'admin', csrf: me.data.csrf, body: { theme: 'night', lang: 'hi' } })).status, 200);
  const sess = await rawCall('GET', '/api/auth/sessions', { cookie, realm: 'admin' });
  assert.ok(sess.data.sessions.some((s) => s.current));
  assert.equal((await rawCall('POST', '/api/auth/logout', { cookie, realm: 'admin', csrf: me.data.csrf })).status, 200);
  assert.equal((await rawCall('GET', '/api/auth/me', { cookie, realm: 'admin' })).status, 401);
  const h = r.headers;
  assert.match(h.get('content-security-policy'), /default-src 'self'/);
  assert.equal(h.get('x-frame-options'), 'DENY');
});

test('errors come back in the chosen language', async () => {
  const r = await rawCall('POST', '/api/auth/login', { body: { email: 'nobody@test.in', password: 'wrongpass1' }, lang: 'hi' });
  assert.equal(r.status, 401);
  assert.notEqual(r.data.error, 'Incorrect email or password');
  const d = await rawCall('GET', '/api/public/i18n/hi');
  assert.ok(Object.keys(d.data.phrases).length > 200);
  const site = await rawCall('GET', '/api/public/site?lang=hi');
  assert.ok(/[ऀ-ॿ]/.test(site.data.content.hero.lead));
  assert.equal(site.data.content.hero.slide_seconds, 2); // v1.07: photos change every 2 seconds
});

test('weak passwords, lockout and two-step verification', async () => {
  const weak = await call('POST', '/api/auth/register', { name: 'X Y', email: 'weak@test.in', password: 'password123', role: 'ngo', consent: true, org_name: 'W', org_type: 'ngo', city: 'Noida' });
  assert.equal(weak.status, 400);
  for (let i = 0; i < 5; i++) await call('POST', '/api/auth/login', { email: 'mod@test.in', password: 'wrong-' + i });
  assert.equal((await call('POST', '/api/auth/login', { email: 'mod@test.in', password: 'modpass12', api: true })).status, 423, 'v1.22: a locked account answers 423 Locked');
  const mod = q.get("SELECT id FROM users WHERE email = 'mod@test.in'").id;
  assert.equal((await call('POST', `/api/admin/users/${mod}/unlock`, {}, admin)).status, 200);
  const modTok = (await call('POST', '/api/auth/login', { email: 'mod@test.in', password: 'modpass12', api: true })).data.token;
  const setup = await call('POST', '/api/auth/2fa/setup', {}, modTok);
  assert.match(setup.data.uri, /^otpauth:\/\/totp\//);
  assert.equal((await call('POST', '/api/auth/2fa/enable', { code: '000000' }, modTok)).status, 400);
  const en = await call('POST', '/api/auth/2fa/enable', { code: totpCode(setup.data.secret) }, modTok);
  assert.equal(en.data.recovery_codes.length, 8);
  const step1 = await call('POST', '/api/auth/login', { email: 'mod@test.in', password: 'modpass12', api: true });
  assert.equal(step1.data.twofa_required, true); assert.equal(step1.data.token, undefined);
  assert.equal((await call('POST', '/api/auth/2fa', { challenge: step1.data.challenge, code: '123456', api: true })).status, 400);
  const ok = await call('POST', '/api/auth/2fa', { challenge: step1.data.challenge, code: totpCode(setup.data.secret), api: true });
  assert.ok(ok.data.token);
  const rc = await call('POST', '/api/auth/2fa', { challenge: step1.data.challenge, code: en.data.recovery_codes[0], api: true });
  assert.ok(rc.data.token);
  assert.equal((await call('POST', '/api/auth/2fa', { challenge: step1.data.challenge, code: en.data.recovery_codes[0], api: true })).status, 400); // used once
});

test('branding: logo upload creates icons and favicon', async () => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const r = await call('POST', '/api/admin/branding/logo', { data: png }, admin);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(r.data.branding.logo.startsWith('uploads/branding/'));
  assert.equal((await fetch(base + '/' + r.data.branding.logo)).status, 200);
  assert.equal((await call('PATCH', '/api/admin/branding', { brand_color: 'red' }, admin)).status, 400);
  assert.equal((await call('PATCH', '/api/admin/branding', { brand_color: '#33cc99', site_name: 'WasteLess AI' }, admin)).status, 200);
  assert.equal((await call('GET', '/api/public/branding')).data.brand_color, '#33cc99');
  assert.equal((await fetch(base + '/api/public/manifest')).status, 200);
  assert.equal((await fetch(base + '/api/public/favicon')).status, 200);
});

test('holidays, recipes, ingredients, prep and same-day surplus estimate', async () => {
  assert.equal((await call('POST', '/api/admin/holidays', { csv: '2026-12-31, New Year Eve\nnot-a-date, x' }, admin)).data.imported, 1);
  assert.equal((await call('POST', '/api/admin/holidays', { defaults: true, year: 2027 }, admin)).status, 200);
  const items = (await call('GET', '/api/provider/items', null, provider)).data.items;
  assert.equal((await call('POST', '/api/provider/recipes', { item_id: items[0].id, ingredient: 'Rice', qty: 0.12, unit: 'kg' }, provider)).status, 200);
  const ing = (await call('GET', '/api/provider/ingredients', null, provider)).data;
  assert.ok(ing.ingredients.find((x) => x.ingredient === 'Rice').qty > 0);
  const est = (await call('POST', '/api/provider/today-estimate', { entries: [{ item_id: items[0].id, prepared: 400 }] }, provider)).data;
  assert.ok(est.items[0].expected_leftover > 100);
  // stock-out is learned as extra demand
  assert.equal((await call('POST', '/api/provider/logs', { item_id: items[0].id, log_date: day(2), prepared: 100, sold: 100, wasted: 0, ran_out: true, unmet: 25 }, provider)).status, 200);
  assert.equal(q.get('SELECT unmet FROM daily_logs WHERE item_id = ? AND log_date = ?', items[0].id, day(2)).unmet, 25);
});

test('volunteer location is shared only during a pickup', async () => {
  const best = new Date(Date.now() + 3 * 3600e3).toISOString();
  const l = await call('POST', '/api/provider/listings', { title: 'Evening packs', quantity: 10, meals_estimate: 10, best_before: best }, provider);
  const ngoTok = (await call('POST', '/api/auth/login', { email: 'ngo@test.in', password: 'brandnew99', api: true })).data.token;
  const req = await call('POST', `/api/ngo/listings/${l.data.id}/request`, {}, ngoTok);
  assert.equal((await call('POST', `/api/ngo/requests/${req.data.id}/location`, { lat: 28.47, lng: 77.49 }, ngoTok)).status, 400);
  await call('PATCH', `/api/provider/requests/${req.data.id}`, { action: 'accept' }, provider);
  assert.equal((await call('POST', `/api/ngo/requests/${req.data.id}/location`, { lat: 28.47, lng: 77.49 }, ngoTok)).status, 200);
  const prs = (await call('GET', '/api/provider/requests', null, provider)).data.requests;
  assert.equal(prs.find((p) => p.id === req.data.id).vol_lat, 28.47);
});

test('translations manager and ML status', async () => {
  const t = (await call('GET', '/api/admin/translations?lang=hi', null, admin)).data;
  assert.ok(t.total > 200);
  assert.equal((await call('PATCH', '/api/admin/translations', { lang: 'hi', phrase: 'Incorrect email or password', value: 'गलत ईमेल या पासवर्ड (टेस्ट)' }, admin)).status, 200);
  const r = await rawCall('POST', '/api/auth/login', { body: { email: 'x@test.in', password: 'nopass1' }, lang: 'hi' });
  assert.equal(r.data.error, 'गलत ईमेल या पासवर्ड (टेस्ट)');
  assert.equal((await call('GET', '/api/ml/adherence', null, admin)).status, 200);
  assert.equal((await call('GET', '/api/ml/ai-status', null, admin)).status, 200);
  const bt = await call('POST', '/api/ml/backtest', {}, admin);
  assert.ok([200, 503].includes(bt.status));
  if (process.env.TEST_AI_URL) assert.equal(bt.status, 200, JSON.stringify(bt.data));
});

test('v1.18: admin and partner sessions stay separate in one browser', async () => {
  const a = await rawCall('POST', '/api/auth/login', { body: { email: 'admin@test.in', password: 'adminpass1', portal: 'admin' }, ip: '10.18.0.1' }); // own IP: earlier tests used the login rate limit
  const p = await rawCall('POST', '/api/auth/login', { body: { email: 'canteen@test.in', password: 'Kitchen2026x', portal: 'public' }, ip: '10.18.0.1' });
  assert.equal(a.status, 200); assert.equal(p.status, 200);
  const ac = a.headers.get('set-cookie').split(';')[0], pc = p.headers.get('set-cookie').split(';')[0];
  assert.match(ac, /^wl_asid=/); assert.match(pc, /^wl_sid=/);
  const both = `${ac}; ${pc}`; // the browser sends both cookies to every tab
  const adm = await rawCall('GET', '/api/auth/me', { cookie: both, realm: 'admin' });
  const pan = await rawCall('GET', '/api/auth/me', { cookie: both, realm: 'panel' });
  assert.equal(adm.data.user.role, 'admin'); assert.equal(pan.data.user.role, 'provider');
  // the website chat (public realm) sees no one
  assert.equal((await rawCall('GET', '/api/auth/me', { cookie: both, realm: 'public' })).status, 401);
  // a partner session cannot be used in the admin app, nor an admin session in the panels
  assert.equal((await rawCall('GET', '/api/auth/me', { cookie: pc, realm: 'admin' })).status, 401);
  assert.equal((await rawCall('GET', '/api/auth/me', { cookie: ac.replace('wl_asid', 'wl_sid'), realm: 'panel' })).status, 401);
  // admin API without a header (plain link) uses the admin cookie; logging out of one keeps the other
  assert.equal((await rawCall('GET', '/api/admin/overview', { cookie: both })).status, 200);
  const me = await rawCall('GET', '/api/auth/me', { cookie: both, realm: 'panel' });
  assert.equal((await rawCall('POST', '/api/auth/logout', { cookie: both, realm: 'panel', csrf: me.data.csrf })).status, 200);
  assert.equal((await rawCall('GET', '/api/auth/me', { cookie: both, realm: 'panel' })).status, 401);
  assert.equal((await rawCall('GET', '/api/auth/me', { cookie: both, realm: 'admin' })).status, 200);
});
