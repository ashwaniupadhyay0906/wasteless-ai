// v1.07: website sections managed from the admin panel — drafts, preview, publish, history, order and visibility
// Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wl107-'));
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
q.run("INSERT INTO users (email, name, password_hash, role, status, admin_role) VALUES ('boss@example.com','Boss',?,'admin','active','super')", hashPassword(pw));
q.run("INSERT INTO users (email, name, password_hash, role, status, admin_role) VALUES ('mod@example.com','Mod',?,'admin','active','moderator')", hashPassword(pw));
q.run("INSERT INTO users (email, name, password_hash, role, status) VALUES ('cook@example.com','Cook',?,'provider','active')", hashPassword(pw));
const token = async (email, portal = 'admin') => (await (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: pw, portal, api: true }) })).json()).token;
const boss = await token('boss@example.com');
const call = async (method, p, body, tok = boss) => { const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, data: await r.json() }; };
const site = async (qs = '', tok = null) => (await call('GET', '/api/public/site' + qs, null, tok)).data;
const cms = async () => (await call('GET', '/api/admin/cms')).data;

test('new sections and defaults: hero slides every 2 seconds, chef photo first, layout lists every section', async () => {
  const s = await site();
  assert.equal(s.content.hero.slide_seconds, 2);
  assert.equal(s.slides[0].image, 'assets/slide-chef.webp');
  assert.ok(s.slides[0].alt.length > 5);
  assert.deepEqual(s.content.layout.order, ['hero', 'how', 'features', 'insights', 'impact', 'live', 'tryai', 'orgs', 'stories', 'about', 'faq', 'contact', 'cta']);
  assert.ok(s.content.features.cards.length >= 3);
  assert.equal((await site('?lang=hi')).content.cta.button, 'नेटवर्क से जुड़ें');
});

test('a draft is not live; preview shows it only to content managers; publish makes it live', async () => {
  const c = await cms();
  assert.equal((await call('PATCH', '/api/admin/cms/hero', { value: { ...c.content.hero, line1: 'Draft line' }, draft: true })).data.status, 'draft');
  assert.equal((await site()).content.hero.line1, 'Predict. Rescue.');
  assert.equal((await site('?preview=1')).content.hero.line1, 'Predict. Rescue.'); // visitor asking for preview gets the live site
  assert.equal((await site('?preview=1', await token('cook@example.com', 'public'))).preview, false);
  const pv = await site('?preview=1', boss);
  assert.equal(pv.preview, true);
  assert.equal(pv.content.hero.line1, 'Draft line');
  assert.deepEqual((await cms()).draft_keys, ['hero']);
  assert.equal((await call('POST', '/api/admin/cms/hero/publish', {})).status, 200);
  assert.equal((await site()).content.hero.line1, 'Draft line');
  assert.deepEqual((await cms()).draft_keys, []);
  assert.equal((await call('POST', '/api/admin/cms/hero/publish', {})).status, 400); // nothing left to publish
});

test('history: an earlier version comes back as a draft and can be published again', async () => {
  const { revisions } = (await call('GET', '/api/admin/cms/hero/revisions')).data;
  assert.ok(revisions.length >= 2);
  const first = revisions.at(-1);
  assert.equal((await call('POST', '/api/admin/cms/hero/restore', { revision_id: first.id })).data.status, 'draft');
  assert.equal((await site()).content.hero.line1, 'Draft line'); // still live until published
  await call('POST', '/api/admin/cms/hero/publish', {});
  assert.equal((await site()).content.hero.line1, 'Predict. Rescue.');
});

test('discard throws a draft away without touching the live site', async () => {
  const c = await cms();
  await call('PATCH', '/api/admin/cms/cta', { value: { ...c.content.cta, title: 'Temporary' }, draft: true });
  assert.equal((await call('POST', '/api/admin/cms/cta/discard', {})).status, 200);
  assert.notEqual((await site('?preview=1', boss)).content.cta.title, 'Temporary');
});

test('order and visibility persist; the hero always stays first; unknown sections are refused', async () => {
  const lay = (await cms()).content.layout;
  lay.order = ['faq', 'hero', ...lay.order.filter((k) => !['faq', 'hero'].includes(k))];
  lay.sections.faq.enabled = false; lay.sections.hero.enabled = false; lay.sections.about.background = 'glow'; lay.sections.about.align = 'center';
  assert.equal((await call('PATCH', '/api/admin/cms/layout', { value: lay })).status, 200);
  const live = (await site()).content.layout;
  assert.equal(live.order[0], 'hero');
  assert.equal(live.order[1], 'faq');
  assert.equal(live.order.length, 13);
  assert.equal(live.sections.faq.enabled, false);
  assert.equal(live.sections.hero.enabled, true);
  assert.equal(live.sections.about.background, 'glow');
  assert.equal((await call('PATCH', '/api/admin/cms/layout', { value: { ...lay, order: ['hero', 'pricing'] } })).status, 400);
});

test('validation: unsafe links, too-fast slides and unknown fields are refused', async () => {
  const h = (await cms()).content.hero;
  for (const bad of ['javascript:alert(1)', 'http://plain.example', 'data:text/html,x']) {
    assert.equal((await call('PATCH', '/api/admin/cms/hero', { value: { ...h, cta_primary_link: bad }, draft: true })).status, 400, bad);
  }
  for (const ok of ['signup', '#faq', '/donate', 'https://example.org/join']) {
    assert.equal((await call('PATCH', '/api/admin/cms/hero', { value: { ...h, cta_primary_link: ok }, draft: true })).status, 200, ok);
  }
  assert.equal((await call('PATCH', '/api/admin/cms/hero', { value: { ...h, slide_seconds: 1 }, draft: true })).status, 400);
  assert.equal((await call('PATCH', '/api/admin/cms/hero', { value: { ...h, secret: 1 }, draft: true })).status, 400);
  await call('POST', '/api/admin/cms/hero/discard', {});
});

test('slides keep alt text and the phone focus point', async () => {
  const s = (await cms()).slides[0];
  assert.equal((await call('PATCH', `/api/admin/slides/${s.id}`, { alt: 'Volunteers sharing meals', focus: 'left' })).status, 200);
  const pub = (await site()).slides.find((x) => x.id === s.id);
  assert.equal(pub.alt, 'Volunteers sharing meals');
  assert.equal(pub.focus, 'left');
  assert.equal((await call('PATCH', `/api/admin/slides/${s.id}`, { focus: 'diagonal' })).status, 400);
});

test('only content managers can edit the website', async () => {
  const mod = await token('mod@example.com');
  assert.equal((await call('PATCH', '/api/admin/cms/hero', { value: {}, draft: true }, mod)).status, 403);
  assert.equal((await call('POST', '/api/admin/cms-publish-all', {}, mod)).status, 403);
  assert.equal((await call('GET', '/api/admin/cms/hero/revisions', null, await token('cook@example.com', 'public'))).status, 403);
});

test('publish all publishes every draft at once and is recorded in the audit log', async () => {
  const c = await cms();
  await call('PATCH', '/api/admin/cms/features', { value: { ...c.content.features, title: 'All features' }, draft: true });
  await call('PATCH', '/api/admin/cms/cta', { value: { title: 'हिंदी शीर्षक' }, draft: true, lang: 'hi' });
  const r = await call('POST', '/api/admin/cms-publish-all', {});
  assert.equal(r.data.published, 2);
  assert.equal((await site()).content.features.title, 'All features');
  assert.equal((await site('?lang=hi')).content.cta.title, 'हिंदी शीर्षक');
  assert.ok(q.get("SELECT id FROM audit_logs WHERE action = 'cms_publish'"));
});
