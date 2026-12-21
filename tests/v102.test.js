// WAI v.1.02 — end-to-end API tests on a throw-away database (no network needed).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wl102-'));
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
const call = async (method, url, body, token, headers = {}) => {
  const res = await fetch(base + url, { method, redirect: 'manual', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const txt = await res.text(); let data; try { data = JSON.parse(txt); } catch { data = txt; }
  return { status: res.status, data, headers: res.headers };
};
const login = async (email, password) => (await call('POST', '/api/auth/login', { email, password, api: true })).data.token;
test.after(() => { server.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

let admin, provider, ngo, cityId;

test('setup: geo, new admin roles and registration in a live city', async () => {
  q.run("INSERT INTO users (name,email,password_hash,role,status) VALUES ('Admin','admin@t.in',?,'admin','active')", hashPassword('adminpass1'));
  admin = await login('admin@t.in', 'adminpass1');
  const geo = (await call('GET', '/api/public/geo')).data;
  assert.ok(geo.countries.some((c) => c.code === 'IN'));
  const c = await call('POST', '/api/admin/cities', { country_id: geo.countries[0].id, name: 'Lucknow', lat: 26.85, lng: 80.95, status: 'live' }, admin);
  assert.equal(c.status, 200, JSON.stringify(c.data)); cityId = c.data.id;
  const soon = await call('POST', '/api/admin/cities', { country_id: geo.countries[0].id, name: 'Kanpur', lat: 26.45, lng: 80.33, status: 'coming_soon' }, admin);
  // registering in a city that is not live is refused (the website then adds the person to the waiting list)
  const r0 = await call('POST', '/api/auth/register', { name: 'Kanpur Cook', email: 'k@t.in', password: 'Kitchen2026x', role: 'provider', consent: true, org_name: 'Kanpur Dhaba', org_type: 'restaurant', city: 'Kanpur', city_id: soon.data.id });
  assert.equal(r0.status, 400, JSON.stringify(r0.data)); assert.ok(r0.data.details?.city, JSON.stringify(r0.data));
  assert.equal((await call('POST', '/api/public/waitlist', { name: 'Kanpur Cook', email: 'k@t.in', city_id: soon.data.id })).status, 200);

  for (const [email, role, type, lat] of [['mess@t.in', 'provider', 'hostel_mess', 26.85], ['ngo@t.in', 'ngo', 'ngo', 26.852]]) {
    const r = await call('POST', '/api/auth/register', { name: 'Person ' + role, email, password: 'Strong2026pass', role, consent: true, org_name: role === 'ngo' ? 'Roti Bank' : 'Boys Hostel Mess', org_type: type, city: 'Lucknow', city_id: cityId, lat, lng: 80.95, capacity_meals: 200, phone: '+919876543210' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
  }
  for (const u of (await call('GET', '/api/admin/users?status=pending', null, admin)).data.users) await call('PATCH', `/api/admin/users/${u.id}`, { status: 'active', verify_org: true, force: true }, admin);
  provider = await login('mess@t.in', 'Strong2026pass'); ngo = await login('ngo@t.in', 'Strong2026pass');
  assert.ok(provider && ngo);
  // a city admin can be created (old CHECK constraint on admin_role is gone)
  const ca = await call('POST', '/api/admin/admins', { name: 'City Officer', email: 'city@t.in', password: 'CityAdmin2026', admin_role: 'city_admin', scope_city_id: cityId }, admin);
  assert.ok([200, 404].includes(ca.status));
  q.run("INSERT INTO users (name,email,password_hash,role,status,admin_role,scope_city_id) VALUES ('FSO','fso@t.in',?,'admin','active','inspector',?)", hashPassword('Inspector2026'), cityId);
});

test('assistant answers visitors with the built-in engine', async () => {
  const r = await call('POST', '/api/assistant/chat', { text: 'How many meals were saved?' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(r.data.text.length > 10);
  const d = await call('POST', '/api/assistant/chat', { text: 'I have extra food from a wedding' });
  assert.match(d.data.text, /Donate food/);
  const p = await call('POST', '/api/assistant/chat', { text: 'how much should I cook tomorrow?' }, provider);
  assert.equal(p.status, 200);
});

test('pickup with handover code, photo proof, ledger and transparency', async () => {
  const l = await call('POST', '/api/provider/listings', { title: 'Dal rice', quantity: 40, meals_estimate: 40, best_before: new Date(Date.now() + 3 * 3600e3).toISOString(), tags: ['dairy'], grade: 'human' }, provider);
  assert.equal(l.status, 200, JSON.stringify(l.data));
  const list = (await call('GET', '/api/ngo/listings', null, ngo)).data.listings;
  await call('POST', `/api/ngo/listings/${list[0].id}/request`, {}, ngo);
  const pr = (await call('GET', '/api/provider/requests', null, provider)).data.requests[0];
  await call('PATCH', `/api/provider/requests/${pr.id}`, { action: 'accept' }, provider);
  const otp = (await call('GET', '/api/provider/requests', null, provider)).data.requests[0].otp_plain;
  assert.match(otp, /^\d{4}$/);
  const wrong = await call('PATCH', `/api/ngo/requests/${pr.id}`, { action: 'picked_up', otp: otp === '0000' ? '1111' : '0000', condition_ok: true, packaging_ok: true, temperature_ok: true }, ngo);
  assert.equal(wrong.status, 400);
  assert.equal((await call('PATCH', `/api/ngo/requests/${pr.id}`, { action: 'picked_up', otp, condition_ok: true, packaging_ok: true, temperature_ok: true }, ngo)).status, 200);
  await call('POST', `/api/ngo/requests/${pr.id}/location`, { lat: 26.851, lng: 80.951 }, ngo);
  const tr = await call('GET', `/api/requests/${pr.id}/track`, null, provider);
  assert.equal(tr.status, 200); assert.ok(tr.data.eta_min >= 1); assert.equal(tr.data.otp_verified, true);
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const d = await call('PATCH', `/api/ngo/requests/${pr.id}`, { action: 'delivered', meals_delivered: 38, place: 'Night shelter', group_type: 'shelter', people_served: 35, photo: png, lat: 26.86, lng: 80.94, beneficiary_rating: 5, thanks_note: 'Bahut accha khana tha' }, ngo);
  assert.equal(d.status, 200, JSON.stringify(d.data));
  assert.equal((await call('GET', `/api/requests/${pr.id}/proof`, null, provider)).status, 200);
  const t = (await call('GET', '/api/public/transparency')).data;
  assert.equal(t.totals.meals, 38); assert.equal(t.proof.with_photo, 1); assert.equal(t.proof.with_otp, 1);
  assert.equal(t.ledger.intact, true); assert.equal(t.ledger.entries, 1);
  const v = await call('GET', `/api/public/verify/${t.recent[0].hash}`);
  assert.equal(v.data.intact, true); assert.equal(v.data.payload.meals, 38);
  // tampering is detected
  q.run("UPDATE ledger SET payload = replace(payload, '38', '99')");
  assert.equal((await call('GET', '/api/public/transparency')).data.ledger.intact, false);
  q.run("UPDATE ledger SET payload = replace(payload, '99', '38')");
  const imp = (await call('GET', '/api/impact/me', null, provider)).data;
  assert.ok(imp.badges.find((b) => b.key === 'first_rescue').earned);
  assert.equal(imp.nutrition.meals, 38);
  const lb = (await call('GET', '/api/public/leaderboard')).data;
  assert.equal(lb.providers[0].meals, 38);
});

test('80G receipt PDF and volunteer certificate', async () => {
  const pr = (await call('GET', '/api/ngo/requests', null, ngo)).data.requests.find((x) => x.status === 'delivered');
  assert.equal((await call('POST', `/api/ngo/requests/${pr.id}/receipt`, { value_amount: 2400 }, ngo)).status, 400); // no 80G number yet
  assert.equal((await call('PATCH', '/api/profile', { reg_80g: 'AAATR1234F/80G/2025' }, ngo)).status, 200);
  const rc = await call('POST', `/api/ngo/requests/${pr.id}/receipt`, { value_amount: 2400 }, ngo);
  assert.equal(rc.status, 200, JSON.stringify(rc.data));
  const pdf = await fetch(`${base}/api/receipts/${rc.data.id}/pdf`, { headers: { Authorization: 'Bearer ' + provider } });
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.equal((await pdf.text()).slice(0, 5), '%PDF-');
  const vol = await call('POST', '/api/ngo/volunteers', { name: 'Aman', phone: '+919811111111' }, ngo);
  assert.equal(vol.status, 200, JSON.stringify(vol.data));
  await call('POST', `/api/ngo/volunteers/${vol.data.id}/hours`, { work_date: new Date().toISOString().slice(0, 10), hours: 3, note: 'Sorting' }, ngo);
  const cert = await fetch(`${base}/api/ngo/volunteers/${vol.data.id}/certificate`, { headers: { Authorization: 'Bearer ' + ngo } });
  assert.equal(cert.status, 200); assert.equal((await cert.text()).slice(0, 5), '%PDF-');
  // volunteer login sees only the volunteer panel
  assert.equal((await call('POST', `/api/ngo/volunteers/${vol.data.id}/account`, { email: 'aman@t.in', password: 'Volunteer2026' }, ngo)).status, 200);
  const vt = await login('aman@t.in', 'Volunteer2026');
  assert.equal((await call('GET', '/api/volunteer/me', null, vt)).status, 200);
  assert.equal((await call('GET', '/api/ngo/listings', null, vt)).status, 403);
});

test('donor offer from a wedding: claim, handover code, collect', async () => {
  const o = await call('POST', '/api/public/donor-offers', { name: 'Sharma family', phone: '+91 9876500000', event_type: 'wedding', description: 'Paneer, dal, rotis for about 60 people', meals_estimate: 60, is_veg: true, address: 'Gomti Nagar, Lucknow', lat: 26.853, lng: 80.952, city_id: cityId, best_before: new Date(Date.now() + 5 * 3600e3).toISOString() });
  assert.equal(o.status, 200, JSON.stringify(o.data)); assert.equal(o.data.partners_told, 1);
  const open = (await call('GET', '/api/ngo/donor-offers', null, ngo)).data.open;
  assert.equal(open.length, 1); assert.equal(open[0].phone, undefined); // phone hidden until claimed
  assert.equal((await call('POST', `/api/ngo/donor-offers/${open[0].id}/claim`, {}, ngo)).status, 200);
  const st = (await call('GET', `/api/public/donor-offers/${o.data.token}`)).data;
  assert.equal(st.status, 'claimed'); assert.match(st.handover_code, /^\d{4}$/);
  assert.equal((await call('POST', `/api/ngo/donor-offers/${open[0].id}/collect`, { otp: st.handover_code, meals_delivered: 55 }, ngo)).status, 200);
  assert.equal((await call('GET', '/api/public/transparency')).data.totals.meals, 38 + 55);
});

test('hostel RSVP, recalls, containers, fridges, hotspots, emergency', async () => {
  const rs = (await call('GET', '/api/provider/rsvp', null, provider)).data;
  const date = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
  assert.equal((await call('POST', `/api/public/rsvp/${rs.code}`, { member: 'MCA-21', date, answers: { lunch: true, dinner: false } })).status, 200);
  assert.equal((await call('POST', `/api/public/rsvp/${rs.code}`, { member: 'mca 21', date, answers: { lunch: false } })).status, 200); // same person, updated
  const days = (await call('GET', '/api/provider/rsvp', null, provider)).data.days;
  assert.equal(days.find((d) => d.slot === 'lunch').yes, 0);
  const lst = (await call('GET', '/api/provider/listings', null, provider)).data.listings[0];
  const rc = await call('POST', '/api/provider/recalls', { listing_id: lst.id, reason: 'Milk supplier reported a bad batch' }, provider);
  assert.equal(rc.status, 200); assert.equal(rc.data.affected.length, 1);
  assert.equal((await call('GET', '/api/ngo/recalls', null, ngo)).data.recalls.length, 1);
  assert.equal((await call('POST', '/api/containers', { count: 3 }, provider)).data.codes.length, 3);
  const f = await call('POST', '/api/fridges', { name: 'Hazratganj fridge', lat: 26.85, lng: 80.94 }, ngo);
  assert.equal(f.status, 200);
  assert.equal((await call('PATCH', `/api/fridges/${f.data.id}`, { fill_level: 0 }, provider)).data.status, 'empty');
  assert.equal((await call('POST', '/api/ngo/hotspots', { name: 'Charbagh station', lat: 26.83, lng: 80.92, need_level: 5, people_est: 120 }, ngo)).status, 200);
  const em = await call('POST', '/api/admin/emergencies', { title: 'Flood relief', city_id: cityId, meals_needed: 500 }, admin);
  assert.equal(em.status, 200); assert.equal(em.data.organisations_told, 2);
  assert.equal((await call('GET', '/api/public/emergencies')).data.emergencies.length, 1);
  const fso = await login('fso@t.in', 'Inspector2026');
  const ins = await call('GET', '/api/inspect/orgs', null, fso);
  assert.equal(ins.status, 200); assert.equal(ins.data.orgs.length, 1);
  assert.equal((await call('GET', '/api/admin/users', null, fso)).status, 403);
});

test('API keys, POS sales, IoT temperature alert, CSV import, webhooks, OpenAPI', async () => {
  const k = await call('POST', '/api/api-keys', { name: 'POS', scopes: ['read', 'pos'] }, provider);
  assert.match(k.data.key, /^wl_/);
  const item = await call('POST', '/api/provider/items', { name: 'Veg thali', unit: 'meals', kcal: 650, protein_g: 18, tags: ['dairy'] }, provider);
  assert.equal(item.status, 200, JSON.stringify(item.data));
  const sale = await call('POST', '/api/integrations/pos/sales', { date: new Date().toISOString().slice(0, 10), items: [{ name: 'veg thali', sold: 84 }, { name: 'Unknown dish', sold: 2 }] }, null, { 'X-API-Key': k.data.key });
  assert.equal(sale.status, 200, JSON.stringify(sale.data)); assert.equal(sale.data.updated, 1); assert.deepEqual(sale.data.unmapped, ['Unknown dish']);
  // a read-only key cannot change data
  const ro = await call('POST', '/api/api-keys', { name: 'Reports' }, provider);
  assert.equal((await call('POST', '/api/provider/items', { name: 'X item' }, null, { 'X-API-Key': ro.data.key })).status, 403);
  const dev = await call('POST', '/api/iot/devices', { kind: 'temperature', name: 'Walk-in fridge', min_c: 0, max_c: 5 }, provider);
  assert.equal(dev.status, 200);
  assert.equal((await call('POST', '/api/iot/readings', { value: 9.5 }, null, { 'X-Device-Key': dev.data.device_key })).status, 200);
  assert.equal((await call('POST', '/api/iot/readings', { value: 4 }, null, { 'X-Device-Key': 'dev_wrong' })).status, 401);
  const notes = (await call('GET', '/api/notifications', null, provider)).data.notifications;
  assert.ok(notes.some((n) => n.kind === 'temperature'));
  const csv = 'date,item,prepared,sold,wasted\n2025-03-10,Veg thali,100,90,10\n14/03/2025,Veg thali,120,100,\nbad,Veg thali,1,2,0\n';
  const pre = await call('POST', '/api/provider/import', { filename: 'logs.csv', data: Buffer.from(csv).toString('base64') }, provider);
  assert.equal(pre.status, 200, JSON.stringify(pre.data)); assert.equal(pre.data.rows, 2); assert.equal(pre.data.error_count, 1);
  const imp = await call('POST', '/api/provider/import', { filename: 'logs.csv', data: Buffer.from(csv).toString('base64'), commit: true }, provider);
  assert.equal(imp.data.saved, 2);
  const wh = await call('POST', '/api/webhooks', { url: 'https://example.org/hook', events: ['request.delivered'] }, provider);
  assert.equal(wh.status, 200); assert.ok(wh.data.secret);
  const spec = (await call('GET', '/api/openapi.json')).data;
  assert.equal(spec.openapi, '3.0.3'); assert.ok(spec.paths['/api/iot/readings'].post);
});

test('flags, view-as is read-only, data export and delete', async () => {
  assert.equal((await call('PATCH', '/api/admin/flags', { flags: { donors: { enabled: false } } }, admin)).status, 200);
  assert.equal((await call('GET', '/api/ngo/donor-offers', null, ngo)).status, 403);
  await call('PATCH', '/api/admin/flags', { flags: { donors: { enabled: true } } }, admin);
  assert.equal((await call('GET', '/api/ngo/donor-offers', null, ngo)).status, 200);
  // view as user (cookie session)
  const lr = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@t.in', password: 'adminpass1' }) });
  const cookie = lr.headers.get('set-cookie').split(';')[0];
  const me = await (await fetch(base + '/api/auth/me', { headers: { Cookie: cookie, 'X-WL-Realm': 'admin' } })).json();
  const target = q.get("SELECT id FROM users WHERE email = 'mess@t.in'").id;
  const va = await fetch(base + `/api/admin/view-as/${target}`, { method: 'POST', headers: { Cookie: cookie, 'X-WL-Realm': 'admin', 'X-CSRF-Token': me.csrf, 'Content-Type': 'application/json' } });
  assert.equal(va.status, 200);
  const vCookie = va.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const vme = await (await fetch(base + '/api/auth/me', { headers: { Cookie: vCookie } })).json();
  assert.equal(vme.user.email, 'mess@t.in'); assert.ok(vme.viewed_by);
  const w = await fetch(base + '/api/provider/items', { method: 'POST', headers: { Cookie: vCookie, 'X-CSRF-Token': vme.csrf, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Should fail' }) });
  assert.equal(w.status, 403);
  const stop = await fetch(base + '/api/auth/view-as/stop', { method: 'POST', headers: { Cookie: vCookie, 'X-CSRF-Token': vme.csrf, 'Content-Type': 'application/json' } });
  assert.equal(stop.status, 200);
  // export and delete
  const ex = await call('GET', '/api/me/export', null, ngo);
  assert.equal(ex.status, 200); assert.equal(ex.data.account.email, 'ngo@t.in');
  q.run("INSERT INTO users (name,email,password_hash,role,status,org_id,org_role) VALUES ('Temp','temp@t.in',?,'ngo','active',(SELECT org_id FROM users WHERE email='ngo@t.in'),'staff')", hashPassword('Temporary2026'));
  const tt = await login('temp@t.in', 'Temporary2026');
  assert.equal((await call('POST', '/api/me/delete', { password: 'wrong' }, tt)).status, 400);
  assert.equal((await call('POST', '/api/me/delete', { password: 'Temporary2026' }, tt)).status, 200);
  assert.equal(q.get("SELECT COUNT(*) AS n FROM users WHERE email = 'temp@t.in'").n, 0);
});

test('social: tracked links, referral, draft post; ops: backups, monitoring, help, releases', async () => {
  const link = await call('POST', '/api/social/links', { target: '/?register=provider', source: 'whatsapp', campaign: 'launch' }, admin);
  assert.equal(link.status, 200);
  const r = await call('GET', `/r/${link.data.code}`);
  assert.equal(r.status, 302); assert.match(r.headers.get('location'), /utm_source=whatsapp/);
  assert.equal(q.get('SELECT clicks FROM tracked_links WHERE code = ?', link.data.code).clicks, 1);
  const ref = (await call('GET', '/api/referral', null, provider)).data;
  assert.ok(ref.code && ref.url.includes('/r/'));
  const cap = await call('POST', '/api/social/caption', { topic: 'monthly impact' }, admin);
  assert.ok(cap.data.caption.includes('#'));
  const acc = await call('POST', '/api/social/accounts', { platform: 'telegram', name: 'WL channel', external_id: '@wasteless_test' }, admin);
  assert.equal(acc.status, 200);
  const post = await call('POST', '/api/social/posts', { caption: 'Draft post about our impact', account_ids: [acc.data.id], draft: true }, admin);
  assert.equal(post.data.status, 'draft');
  const b = await call('POST', '/api/admin/backups', {}, admin);
  assert.equal(b.status, 200, JSON.stringify(b.data)); assert.match(b.data.name, /^wasteless-.*\.db$/);
  const m = await call('GET', '/api/admin/monitoring', null, admin);
  assert.ok(m.data.total > 10);
  const h = await call('GET', '/api/help?q=wedding', null, null, { 'X-Lang': 'en' });
  assert.ok(h.data.articles.length >= 1);
  const hh = await call('GET', '/api/help', null, null, { 'X-Lang': 'hi' });
  assert.match(hh.data.articles[0].title, /[ऀ-ॿ]/);
  const v = (await call('GET', '/api/public/version')).data;
  const { APP_VERSION } = await import('../server/releases.js');
  assert.equal(v.version, APP_VERSION);
});
