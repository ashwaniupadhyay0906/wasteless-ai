// v1.08: pickup safety and integrity — one NGO per listing, no double counting, expired food, handover-code guessing, payments
// Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wl108-'));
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
test.after(() => { server.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const pw = 'Strong-pass-123';
const org = (name, kind, lat, lng) => q.run('INSERT INTO organizations (name, kind, org_type, verified, lat, lng, capacity_meals) VALUES (?,?,?,1,?,?,200)', name, kind, kind === 'provider' ? 'restaurant' : 'ngo', lat, lng).id;
const user = (email, role, orgId) => q.run("INSERT INTO users (email, name, password_hash, role, status, org_id, org_role) VALUES (?,?,?,?,'active',?,'manager')", email, email.split('@')[0], hashPassword(pw), role, orgId);
const K = org('Kitchen', 'provider', 28.47, 77.49), N1 = org('NGO One', 'partner', 28.471, 77.491), N2 = org('NGO Two', 'partner', 28.472, 77.492);
user('k@t.in', 'provider', K); user('n1@t.in', 'ngo', N1); user('n2@t.in', 'ngo', N2);
const token = async (email) => (await (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: pw, portal: 'public', api: true }) })).json()).token;
const [k, n1, n2] = [await token('k@t.in'), await token('n1@t.in'), await token('n2@t.in')];
const call = async (tok, method, p, body) => { const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, data: await r.json() }; };
const listing = async (hours = 4) => (await call(k, 'POST', '/api/provider/listings', { title: 'Lunch surplus', quantity: 20, meals_estimate: 20, best_before: new Date(Date.now() + hours * 3600e3).toISOString() })).data.id;
const reqOf = (listingId, orgId) => q.get('SELECT * FROM pickup_requests WHERE listing_id = ? AND partner_org_id = ?', listingId, orgId);

test('two NGOs request; accepting both at the same moment gives the food to only one', async () => {
  const L = await listing();
  assert.equal((await call(n1, 'POST', `/api/ngo/listings/${L}/request`, {})).status, 200);
  assert.equal((await call(n2, 'POST', `/api/ngo/listings/${L}/request`, {})).status, 200);
  const [a, b] = [reqOf(L, N1).id, reqOf(L, N2).id];
  const res = await Promise.all([call(k, 'PATCH', `/api/provider/requests/${a}`, { action: 'accept' }), call(k, 'PATCH', `/api/provider/requests/${b}`, { action: 'accept' })]);
  assert.deepEqual(res.map((r) => r.status).sort(), [200, 400]);
  assert.equal(q.get("SELECT COUNT(*) AS n FROM pickup_requests WHERE listing_id = ? AND status = 'accepted'", L).n, 1);
  assert.equal(q.get('SELECT status FROM surplus_listings WHERE id = ?', L).status, 'reserved');
});

test('the same NGO cannot request one listing twice, even at the same moment', async () => {
  const L = await listing();
  const res = await Promise.all([1, 2, 3].map(() => call(n1, 'POST', `/api/ngo/listings/${L}/request`, {})));
  assert.equal(res.filter((r) => r.status === 200).length, 1);
  assert.equal(q.get('SELECT COUNT(*) AS n FROM pickup_requests WHERE listing_id = ?', L).n, 1);
  assert.ok(q.get("SELECT name FROM sqlite_master WHERE name = 'uq_request_listing_partner'"));
});

test('food past its best-before time cannot be requested or collected', async () => {
  const L = await listing();
  await call(n1, 'POST', `/api/ngo/listings/${L}/request`, {});
  await call(k, 'PATCH', `/api/provider/requests/${reqOf(L, N1).id}`, { action: 'accept' });
  q.run("UPDATE surplus_listings SET best_before = datetime('now', '-1 hour') WHERE id = ?", L);
  const pick = await call(n1, 'PATCH', `/api/ngo/requests/${reqOf(L, N1).id}`, { action: 'picked_up', condition_ok: true, packaging_ok: true, temperature_ok: true });
  assert.equal(pick.status, 400);
  assert.match(pick.data.error, /best-before/);
  const L2 = await listing(); q.run("UPDATE surplus_listings SET best_before = datetime('now', '-5 minutes') WHERE id = ?", L2);
  assert.equal((await call(n2, 'POST', `/api/ngo/listings/${L2}/request`, {})).status, 400);
});

test('delivery is counted once, and the handover code cannot be guessed', async () => {
  const L = await listing();
  await call(n2, 'POST', `/api/ngo/listings/${L}/request`, {});
  const id = reqOf(L, N2).id;
  await call(k, 'PATCH', `/api/provider/requests/${id}`, { action: 'accept' });
  const otp = q.get('SELECT otp_plain FROM surplus_listings WHERE id = ?', L).otp_plain;
  const wrong = String((+otp + 1) % 10000).padStart(4, '0');
  const tries = [];
  for (let i = 0; i < 6; i++) tries.push((await call(n2, 'PATCH', `/api/ngo/requests/${id}`, { action: 'picked_up', otp: wrong, condition_ok: true, packaging_ok: true, temperature_ok: true })).status);
  assert.deepEqual(tries.slice(0, 5), [400, 400, 400, 400, 400]);
  assert.equal(tries[5], 429);
  q.run("UPDATE pickup_requests SET status = 'picked_up' WHERE id = ?", id); // the kitchen confirmed by phone
  const body = { action: 'delivered', meals_delivered: 18, place: 'Shelter', group_type: 'shelter', people_served: 18 };
  const both = await Promise.all([call(n2, 'PATCH', `/api/ngo/requests/${id}`, body), call(n2, 'PATCH', `/api/ngo/requests/${id}`, body)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 400]);
  assert.equal(q.get('SELECT COUNT(*) AS n FROM distributions WHERE request_id = ?', id).n, 1);
  assert.equal(q.get("SELECT COUNT(*) AS n FROM ledger WHERE entity_id = ? AND kind = 'delivery'", id).n, 1);
});

test('a payment cannot be verified when no payment secret is set', async () => {
  const r = await call(k, 'POST', '/api/billing/verify', { razorpay_order_id: 'order_1', razorpay_payment_id: 'pay_1', razorpay_signature: 'a'.repeat(64) });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /not set up/);
});

test('stories: kitchens and NGOs can send one and see its review status', async () => {
  assert.equal((await call(k, 'POST', '/api/provider/stories', { title: 'Lunch for 18', body: 'Our lunch surplus reached 18 people at the shelter today.', consent: { true_story: true, permission: true } })).status, 200);
  assert.equal((await call(n1, 'POST', '/api/ngo/stories', { title: 'Thank you', body: 'The kitchen packed the food well and it was still warm.', consent: { true_story: true, permission: true } })).status, 200);
  const mine = (await call(k, 'GET', '/api/org/stories')).data.stories;
  assert.equal(mine.length, 1);
  assert.equal(mine[0].status, 'pending');
  assert.equal((await call(n1, 'GET', '/api/org/stories')).data.stories.length, 1);
});

test('a recall reaches only the NGOs that received the food', async () => {
  const L = await listing();
  await call(n1, 'POST', `/api/ngo/listings/${L}/request`, {});
  await call(k, 'PATCH', `/api/provider/requests/${reqOf(L, N1).id}`, { action: 'accept' });
  const r = await call(k, 'POST', '/api/provider/recalls', { listing_id: L, reason: 'Supplier reported spoiled paneer' });
  assert.equal(r.status, 200);
  assert.equal((await call(n1, 'GET', '/api/ngo/recalls')).data.recalls.length, 1);
  assert.equal((await call(n2, 'GET', '/api/ngo/recalls')).data.recalls.length, 0);
});

test('privacy wording: old built-in sentences are replaced once, text an admin wrote is kept', async () => {
  const { PRIVACY_FIX, seedDefaults } = await import('../server/bootstrap.js');
  const [[oldEn, newEn], , , [oldFaq, newFaq]] = PRIVACY_FIX;
  const [oldHi, newHi] = PRIVACY_FIX[5];
  const mine = 'Our own privacy note, written by the admin.';
  q.run("INSERT OR REPLACE INTO site_content (key, value) VALUES ('t108:en', ?)", JSON.stringify({ note: oldEn, other: mine }));
  q.run("INSERT OR REPLACE INTO site_content (key, value) VALUES ('t108:hi', ?)", JSON.stringify({ cards: [{ text: oldHi }] }));
  const fid = q.run('INSERT INTO faqs (question, answer, sort_order) VALUES (?,?,99)', 'Is it private?', oldFaq).id;
  const fid2 = q.run('INSERT INTO faqs (question, answer, sort_order) VALUES (?,?,100)', 'Own FAQ', mine).id;
  q.run("DELETE FROM settings WHERE key = 'migr_v108_privacy'");
  seedDefaults();
  const en = JSON.parse(q.get("SELECT value FROM site_content WHERE key = 't108:en'").value);
  assert.equal(en.note, newEn); assert.equal(en.other, mine);
  assert.equal(JSON.parse(q.get("SELECT value FROM site_content WHERE key = 't108:hi'").value).cards[0].text, newHi);
  assert.equal(q.get('SELECT answer FROM faqs WHERE id = ?', fid).answer, newFaq);
  assert.equal(q.get('SELECT answer FROM faqs WHERE id = ?', fid2).answer, mine);
  // runs only once: an admin who later types the old sentence again keeps it
  q.run('UPDATE faqs SET answer = ? WHERE id = ?', oldFaq, fid);
  seedDefaults();
  assert.equal(q.get('SELECT answer FROM faqs WHERE id = ?', fid).answer, oldFaq);
  // no built-in default still carries the old wording
  const { DEFAULT_CONTENT, DEFAULT_CONTENT_I18N } = await import('../server/bootstrap.js');
  const all = JSON.stringify([DEFAULT_CONTENT, DEFAULT_CONTENT_I18N]);
  for (const [a] of PRIVACY_FIX) assert.ok(!all.includes(a), 'old text still in defaults: ' + a.slice(0, 30));
});
