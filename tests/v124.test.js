// v1.24: assistant answers streamed while they are written (all three providers, through a local mock),
// login place (city / country) from trusted proxy headers, translated notification titles.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wl124-'));
process.env.DB_FILE = path.join(tmp, 'test.db');
process.env.UPLOAD_DIR = path.join(tmp, 'uploads');
process.env.DOCUMENT_DIR = path.join(tmp, 'documents');
process.env.AI_SERVICE_URL = 'off';
process.env.WEATHER = 'off';
process.env.QUIET = 'true';
process.env.GEOIP_DB = path.join(path.dirname(new URL(import.meta.url).pathname), 'fixtures', 'geo-test.mmdb'); // made-up ranges

// ---- a local stand-in for the three AI providers, answering in their streaming formats ----
const seen = [];
const sseOut = (res, events) => { res.writeHead(200, { 'Content-Type': 'text/event-stream' }); for (const e of events) res.write(`data: ${typeof e === 'string' ? e : JSON.stringify(e)}\n\n`); res.end(); };
const mock = http.createServer((req, res) => {
  let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => {
    const body = JSON.parse(b || '{}'); seen.push({ url: req.url, body });
    if (req.url.startsWith('/v1/messages')) {
      const last = body.messages.at(-1);
      if (typeof last.content === 'string') { // first step: ask for a tool
        return sseOut(res, [{ type: 'message_start' }, { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'tu1', name: body.tools[0].name } },
          { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{}' } }, { type: 'content_block_stop', index: 0 }, { type: 'message_stop' }]);
      }
      return sseOut(res, [{ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        ...['Based on ', 'your records, ', 'waste is low.'].map((t) => ({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: t } })), { type: 'message_stop' }]);
    }
    if (req.url.startsWith('/v1/chat/completions')) return sseOut(res, [...['Open ', 'pickups ', 'are ready.'].map((t) => ({ choices: [{ delta: { content: t } }] })), '[DONE]']);
    if (req.url.includes(':streamGenerateContent')) return sseOut(res, ['Gemini ', 'says ', 'hello.'].map((t) => ({ candidates: [{ content: { parts: [{ text: t }] } }] })));
    res.writeHead(404); res.end();
  });
});
await new Promise((r) => mock.listen(0, r));
process.env.AI_PROVIDER_BASE = `http://127.0.0.1:${mock.address().port}`;

const { q, notify } = await import('../server/db.js');
const { hashPassword } = await import('../server/lib/auth.js');
const { setCfg } = await import('../server/config-store.js');
const { server } = await import('../server/index.js');
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;
test.after(() => { server.close(); mock.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const PW = 'Strong-pass-123';
const K = q.run("INSERT INTO organizations (name, kind, org_type, verified) VALUES ('Kitchen', 'provider', 'restaurant', 1)").id;
q.run("INSERT INTO users (email, name, password_hash, role, status, org_id, org_role) VALUES ('k@t.in', 'K', ?, 'provider', 'active', ?, 'manager')", hashPassword(PW), K);
const call = async (method, p, tok, body, headers = {}) => { const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, data: await r.json().catch(() => ({})) }; };
const tk = (await call('POST', '/api/auth/login', null, { email: 'k@t.in', password: PW, api: true })).data.token;

// reads a Server-Sent Events reply into [{event, data}]
async function stream(p, body, tok, lang) {
  const r = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok, ...(lang ? { 'X-Lang': lang } : {}) }, body: JSON.stringify(body) });
  assert.match(r.headers.get('content-type'), /text\/event-stream/);
  const txt = await r.text();
  return txt.split('\n\n').filter(Boolean).map((b) => ({ event: (b.match(/^event: (.*)$/m) || [])[1], data: JSON.parse((b.match(/^data: (.*)$/m) || [])[1] || 'null') }));
}

test('stream without an AI provider: start and done, the saved answer is the built-in one', async () => {
  const ev = await stream('/api/assistant/chat/stream', { text: 'How do pickups work?', page: 'overview' }, tk);
  assert.equal(ev[0].event, 'start'); assert.ok(ev[0].data.conversation_id);
  const done = ev.find((e) => e.event === 'done').data;
  assert.equal(done.engine, 'builtin'); assert.ok(done.text.length > 5);
  assert.equal(ev.filter((e) => e.event === 'delta').length, 0, 'nothing pretends to be streamed');
  assert.equal(q.get('SELECT content FROM chat_messages WHERE id = ?', done.id).content, done.text);
});

test('Anthropic: tool step, then the answer arrives in pieces; pieces add up to the saved answer', async () => {
  setCfg('ai', { provider: 'anthropic', api_key: 'test-key', model: 'm' });
  const ev = await stream('/api/assistant/chat/stream', { text: 'How is my waste?' }, tk);
  const parts = ev.filter((e) => e.event === 'delta').map((e) => e.data.t);
  assert.deepEqual(parts, ['Based on ', 'your records, ', 'waste is low.']);
  const done = ev.at(-1); assert.equal(done.event, 'done'); assert.equal(done.data.engine, 'ai');
  assert.equal(done.data.text, parts.join(''));
  assert.equal(done.data.tools.length, 1, 'the tool really ran');
  const second = seen.filter((s) => s.url.startsWith('/v1/messages')).at(-1).body;
  assert.equal(second.stream, true); assert.equal(second.messages.at(-1).content[0].type, 'tool_result');
});

test('OpenAI and Gemini stream too', async () => {
  setCfg('ai', { provider: 'openai', model: 'm' });
  let ev = await stream('/api/assistant/chat/stream', { text: 'pickups?' }, tk);
  assert.equal(ev.filter((e) => e.event === 'delta').length, 3); assert.equal(ev.at(-1).data.text, 'Open pickups are ready.');
  setCfg('ai', { provider: 'gemini', model: 'g-1' });
  ev = await stream('/api/assistant/chat/stream', { text: 'hello' }, tk);
  assert.equal(ev.at(-1).data.text, 'Gemini says hello.');
  assert.ok(seen.some((s) => s.url.includes('alt=sse')));
});

test('a provider failure falls back to the built-in answer, honestly marked', async () => {
  setCfg('ai', { provider: 'openai', model: 'm' });
  const old = process.env.AI_PROVIDER_BASE; process.env.AI_PROVIDER_BASE = 'http://127.0.0.1:9';
  const ev = await stream('/api/assistant/chat/stream', { text: 'pickups?' }, tk);
  process.env.AI_PROVIDER_BASE = old;
  const done = ev.at(-1).data; assert.equal(done.engine, 'builtin'); assert.equal(done.note, 'ai_unavailable');
  setCfg('ai', { provider: 'none' });
});

test('sign-in place: from the local IP-to-city file; private addresses; fake CDN headers ignored unless GEO_HEADERS=on', async () => {
  const L = (ip, extra = {}) => fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip, ...extra }, body: JSON.stringify({ email: 'k@t.in', password: PW, api: true }) }).then((r) => r.json());
  const t1 = (await L('203.0.113.7', { 'CF-IPCountry': 'US', 'CF-IPCity': 'Fake' })).token;
  const last = q.get("SELECT location FROM login_events WHERE email = 'k@t.in' ORDER BY id DESC LIMIT 1").location;
  assert.equal(last, 'Noida, Uttar Pradesh, India', 'headers are not trusted by default');
  await L('198.51.100.4'); await L('8.8.4.4');
  const act = (await call('GET', '/api/account/login-activity', t1)).data.items;
  assert.equal(act[0].location, null, 'an address the file does not know stays unknown');
  assert.equal(act[1].location, 'Germany');
  assert.equal((await call('GET', '/api/account/login-activity?q=Noida', t1)).data.items.length, 1, 'search finds places');
  process.env.GEO_HEADERS = 'on';
  await L('8.8.4.4', { 'CF-IPCountry': 'IN', 'CF-IPCity': 'New%20Delhi' });
  delete process.env.GEO_HEADERS;
  assert.equal(q.get("SELECT location FROM login_events ORDER BY id DESC LIMIT 1").location, 'New Delhi, India');
  // rows saved before v1.24 (no place yet) get it from the saved address
  q.run("INSERT INTO login_events (user_id, email, success, method, ip) VALUES ((SELECT id FROM users WHERE email='k@t.in'), 'k@t.in', 1, 'password', '203.0.113.99')");
  assert.equal((await call('GET', '/api/account/login-activity', t1)).data.items[0].location, 'Noida, Uttar Pradesh, India');
  const { locate } = await import('../server/lib/geoip.js');
  assert.equal(locate('192.168.1.10').city, 'Local network');
  assert.equal(locate('2001:db8::1').city, 'Pune');
});

export { call, tk, K, notify, q, base, PW };
