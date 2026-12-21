// v1.04: Trash — delete moves to the trash, restore brings everything back with the same ids,
// only a super admin deletes forever, kitchens / NGOs see only their own trash.
// Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wl104-'));
process.env.DB_FILE = path.join(tmp, 'test.db');
process.env.UPLOAD_DIR = path.join(tmp, 'uploads');
process.env.DOCUMENT_DIR = path.join(tmp, 'documents');
process.env.AI_SERVICE_URL = 'off';
process.env.WEATHER = 'off';
process.env.QUIET = 'true';

const { q } = await import('../server/db.js');
const { hashPassword } = await import('../server/lib/auth.js');
const { purgeExpired } = await import('../server/lib/trash.js');
const { server } = await import('../server/index.js');
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;
test.after(() => { server.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const pw = 'Strong-pass-123';
const boss = q.run("INSERT INTO users (email, name, password_hash, role, status, admin_role) VALUES ('boss@example.com','Boss',?,'admin','active','super')", hashPassword(pw)).id;
q.run("INSERT INTO users (email, name, password_hash, role, status, admin_role) VALUES ('mod@example.com','Mod',?,'admin','active','moderator')", hashPassword(pw));
const kitchen = q.run("INSERT INTO organizations (name, kind, org_type, verified) VALUES ('Kitchen A','provider','restaurant',1)").id;
const other = q.run("INSERT INTO organizations (name, kind, org_type, verified) VALUES ('Kitchen B','provider','restaurant',1)").id;
const cook = q.run("INSERT INTO users (email, name, password_hash, role, status, org_id, org_role) VALUES ('cook@example.com','Cook',?,'provider','active',?,'manager')", hashPassword(pw), kitchen).id;
q.run("INSERT INTO users (email, name, password_hash, role, status, org_id, org_role) VALUES ('staff@example.com','Staff',?,'provider','active',?,'staff')", hashPassword(pw), kitchen);
q.run("INSERT INTO users (email, name, password_hash, role, status, org_id, org_role) VALUES ('other@example.com','Other',?,'provider','active',?,'manager')", hashPassword(pw), other);

async function as(email) {
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: pw, portal: email.startsWith('boss') || email.startsWith('mod') ? 'admin' : 'public', api: true }) });
  const { token } = await r.json();
  return async (method, p, body) => {
    const res = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };
}

test('story: delete → trash → restore with the same id → delete forever', async () => {
  const api = await as('boss@example.com');
  const id = q.run("INSERT INTO stories (title, body, status) VALUES ('Rescue', 'A long enough story body', 'published')").id;
  assert.equal((await api('DELETE', `/api/admin/stories/${id}`)).status, 200); // old address still works
  assert.equal(q.get('SELECT id FROM stories WHERE id = ?', id), null);
  const { body } = await api('GET', '/api/trash');
  const item = body.items.find((t) => t.kind === 'story' && t.row_id === String(id));
  assert.ok(item, 'story is in the trash');
  assert.equal(body.days, 30);
  assert.equal((await api('POST', `/api/trash/${item.id}/restore`)).status, 200);
  assert.equal(q.get('SELECT title FROM stories WHERE id = ?', id).title, 'Rescue');
  await api('DELETE', `/api/trash/item/story/${id}`);
  const t2 = (await api('GET', '/api/trash')).body.items.find((t) => t.kind === 'story');
  assert.equal((await api('DELETE', `/api/trash/${t2.id}`)).status, 200);
  assert.equal(q.get('SELECT COUNT(*) n FROM trash WHERE id = ?', t2.id).n, 0);
});

test('only a super admin deletes forever; a moderator can trash and restore stories', async () => {
  const mod = await as('mod@example.com');
  const id = q.run("INSERT INTO stories (title, body) VALUES ('Mod story', 'Some story body text')").id;
  assert.equal((await mod('DELETE', `/api/trash/item/story/${id}`)).status, 200);
  const item = (await mod('GET', '/api/trash')).body.items.find((t) => t.row_id === String(id));
  assert.equal((await mod('DELETE', `/api/trash/${item.id}`)).status, 403);
  assert.equal((await mod('POST', '/api/trash/empty')).status, 403);
  assert.equal((await mod('DELETE', `/api/trash/item/user/${cook}`)).status, 403); // not in a moderator's role
  assert.equal((await mod('POST', `/api/trash/${item.id}/restore`)).status, 200);
});

test('organisation: preview counts linked data; trash takes its people and data; restore brings all back', async () => {
  const api = await as('boss@example.com');
  const item = q.run("INSERT INTO food_items (org_id, name) VALUES (?, 'Dal')", kitchen).id;
  q.run("INSERT INTO daily_logs (org_id, item_id, log_date, prepared, sold) VALUES (?, ?, '2026-11-01', 10, 8)", kitchen, item);
  q.run("INSERT INTO daily_logs (org_id, item_id, log_date, prepared, sold) VALUES (?, ?, '2026-11-02', 12, 9)", kitchen, item);
  const pv = (await api('GET', `/api/trash/preview/organization/${kitchen}`)).body;
  assert.equal(pv.blocked, null);
  assert.equal(pv.linked.daily_logs, 2);
  assert.equal(pv.linked.users, 2);
  assert.equal((await api('DELETE', `/api/trash/item/organization/${kitchen}`)).status, 200);
  assert.equal(q.get('SELECT COUNT(*) n FROM users WHERE org_id = ?', kitchen).n, 0);
  assert.equal(q.get('SELECT id FROM users WHERE id = ?', cook), null, 'its people cannot sign in to a deleted organisation');
  const t = (await api('GET', '/api/trash')).body.items.find((x) => x.kind === 'organization');
  assert.equal((await api('POST', `/api/trash/${t.id}/restore`)).status, 200);
  assert.equal(q.get('SELECT name FROM organizations WHERE id = ?', kitchen).name, 'Kitchen A');
  assert.equal(q.get('SELECT org_id FROM users WHERE id = ?', cook).org_id, kitchen);
  assert.equal(q.get('SELECT COUNT(*) n FROM daily_logs WHERE org_id = ?', kitchen).n, 2);
});

test('users: you cannot delete yourself or the last super admin', async () => {
  const api = await as('boss@example.com');
  assert.equal((await api('DELETE', `/api/trash/item/user/${boss}`)).status, 400);
  const pv = (await api('GET', `/api/trash/preview/user/${boss}`)).body;
  assert.ok(pv.blocked);
});

test('kitchen manager: trashes and restores own menu item; staff and other kitchens cannot', async () => {
  const item = q.run("INSERT INTO food_items (org_id, name) VALUES (?, 'Rice')", kitchen).id;
  const staff = await as('staff@example.com');
  assert.equal((await staff('DELETE', `/api/trash/item/food_item/${item}`)).status, 403);
  const stranger = await as('other@example.com');
  assert.equal((await stranger('DELETE', `/api/trash/item/food_item/${item}`)).status, 403);
  const cookApi = await as('cook@example.com');
  assert.equal((await cookApi('DELETE', `/api/trash/item/food_item/${item}`)).status, 200);
  const mine = (await cookApi('GET', '/api/trash')).body.items;
  assert.ok(mine.find((x) => x.kind === 'food_item'));
  assert.equal((await stranger('GET', '/api/trash')).body.items.length, 0, 'other kitchens do not see it');
  const t = mine.find((x) => x.kind === 'food_item');
  assert.equal((await cookApi('DELETE', `/api/trash/${t.id}`)).status, 403, 'only a super admin deletes forever');
  assert.equal((await cookApi('POST', `/api/trash/${t.id}/restore`)).status, 200);
  assert.equal(q.get('SELECT name FROM food_items WHERE id = ?', item).name, 'Rice');
});

test('rules still apply: last active slide stays; a used image stays; active emergency must be closed', async () => {
  const api = await as('boss@example.com');
  q.run('UPDATE slides SET active = 0');
  const s = q.run("INSERT INTO slides (image, caption, active) VALUES ('uploads/x.jpg', 'Only slide', 1)").id;
  assert.equal((await api('DELETE', `/api/admin/slides/${s}`)).status, 400);
  const e = q.run("INSERT INTO emergencies (title, status) VALUES ('Flood', 'active')").id;
  assert.equal((await api('DELETE', `/api/trash/item/emergency/${e}`)).status, 400);
  q.run("UPDATE emergencies SET status = 'closed' WHERE id = ?", e);
  assert.equal((await api('DELETE', `/api/trash/item/emergency/${e}`)).status, 200);
});

test('bulk trash and bulk restore', async () => {
  const api = await as('boss@example.com');
  const ids = [1, 2, 3].map((n) => q.run('INSERT INTO contact_messages (name, email, subject, message) VALUES (?,?,?,?)', `N${n}`, `n${n}@example.com`, 'Hi', 'Hello there').id);
  const r = await api('POST', '/api/trash/bulk', { items: ids.map((id) => ({ kind: 'message', id })) });
  assert.equal(r.body.done, 3);
  const tids = (await api('GET', '/api/trash')).body.items.filter((t) => t.kind === 'message').map((t) => t.id);
  assert.equal((await api('POST', '/api/trash/restore-many', { ids: tids })).body.done, 3);
  assert.equal(q.get(`SELECT COUNT(*) n FROM contact_messages WHERE id IN (${ids.join(',')})`).n, 3);
});

test('trash older than 30 days is removed for good by the clean-up', async () => {
  const api = await as('boss@example.com');
  const id = q.run("INSERT INTO holidays (holiday_date, name) VALUES ('2026-12-25', 'Christmas')").id;
  await api('DELETE', `/api/admin/holidays/${id}`);
  q.run("UPDATE trash SET purge_after = datetime('now', '-1 minute') WHERE kind = 'holiday'");
  assert.ok(purgeExpired() >= 1);
  assert.equal(q.get("SELECT COUNT(*) n FROM trash WHERE kind = 'holiday'").n, 0);
});
