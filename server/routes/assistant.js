// Chatbot API — used by the assistant button on every panel and on the website.
// v1.22: conversations (new / rename / delete), retry, feedback, files (CSV, Excel, PDF, text), usage records,
// role switches and chat retention set by the admin. Each person only ever sees their own conversations.
import crypto from 'node:crypto';
import { q, audit } from '../db.js';
import { v } from '../lib/validate.js';
import { bad, notFound, rateLimit, HttpError } from '../lib/http.js';
import { parseCookies, setCookie, requireAdmin } from '../lib/auth.js';
import { answer, runAction, toolCatalog } from '../ai/assistant.js';
import { readFile, describe } from '../ai/files.js';
import { getSetting } from '../settings.js';
import { featureOn } from '../flags.js';
import { llmReady, aiConfig } from '../ai/llm.js';
import { translate } from '../i18n.js';
import { callAI } from '../ml/ai-client.js';
import { RAW } from './admin.js';

function visitorId(ctx) {
  let id = parseCookies(ctx.req)['wl_vid'];
  if (!/^[a-f0-9]{24}$/.test(id || '')) { id = crypto.randomBytes(12).toString('hex'); setCookie(ctx.res, 'wl_vid', id, 365 * 86400); }
  return id;
}
const whoOf = (ctx) => (ctx.user ? { col: 'user_id', val: ctx.user.id, user_id: ctx.user.id, visitor: null } : { col: 'visitor', val: visitorId(ctx), user_id: null, visitor: visitorId(ctx) });
const say = (lang, s, p = {}) => translate(lang, s).replace(/\{(\w+)\}/g, (_, k) => (p[k] ?? `{${k}}`));

function guard(ctx) {
  const s = getSetting('assistant');
  if (!s.enabled || !featureOn(ctx.user, 'assistant')) throw new HttpError(403, 'The assistant is turned off');
  if (ctx.user && s[`role_${ctx.user.role}`] === false) throw new HttpError(403, 'The assistant is turned off for your account type');
  if (!ctx.user && !s.visitor_enabled) throw new HttpError(403, 'Please log in');
  return s;
}
function limit(ctx, s, who) {
  if (ctx.user) rateLimit('chat:' + ctx.user.id, 20, 60e3); else rateLimit('chatv:' + ctx.ip, 10, 60e3);
  const used = q.get(`SELECT COUNT(*) AS n FROM chat_messages WHERE ${who.col} = ? AND role = 'user' AND created_at >= datetime('now','-1 day')`, who.val).n;
  if (used >= (ctx.user ? s.chat_per_day_user : s.chat_per_day_visitor)) throw new HttpError(429, 'You have reached today\'s assistant limit. Please try again tomorrow.');
}
function ownConv(who, id) {
  const c = q.get(`SELECT * FROM ai_conversations WHERE id = ? AND ${who.col} = ?`, id, who.val);
  if (!c) throw notFound('Conversation not found');
  return c;
}
function convFor(who, ctx, id, firstText) {
  if (id) return ownConv(who, id);
  const title = String(firstText || 'New conversation').replace(/\s+/g, ' ').slice(0, 60);
  const { id: nid } = q.run('INSERT INTO ai_conversations (user_id, visitor, org_id, title) VALUES (?,?,?,?)', who.user_id, who.visitor, ctx.user?.org_id ?? null, title);
  return q.get('SELECT * FROM ai_conversations WHERE id = ?', nid);
}
function usage(ctx, r, ms, page, text, ok = true, error = null) {
  try {
    const c = aiConfig();
    q.run('INSERT INTO ai_usage (user_id, org_id, engine, provider, model, tools, chars_in, chars_out, ms, ok, error, page) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
      ctx.user?.id ?? null, ctx.user?.org_id ?? null, r?.engine || 'error', r?.engine === 'ai' ? c.provider : null, r?.engine === 'ai' ? c.model : null,
      r?.tools ? JSON.stringify(r.tools).slice(0, 400) : null, String(text || '').length, String(r?.text || '').length, ms, ok ? 1 : 0, error ? String(error).slice(0, 300) : (r?.note ? String(r.note).slice(0, 300) : null), page || null);
  } catch { /* usage records never block an answer */ }
}
const msgs = (who, convId) => q.all(`SELECT id, role, content, meta, page, created_at FROM chat_messages WHERE ${who.col} = ? AND ${convId ? 'conversation_id = ?' : 'conversation_id IS NULL'} ORDER BY id DESC LIMIT 60`, who.val, ...(convId ? [convId] : []))
  .reverse().map((m) => ({ ...m, meta: m.meta ? JSON.parse(m.meta) : null }));

async function reply(ctx, who, conv, text, page, fileCtx = null, onText = null) {
  const t0 = Date.now();
  let r;
  try { r = await answer({ user: ctx.user, visitor: who.visitor, text, lang: ctx.lang, page, conversationId: conv.id, fileCtx, onText }); }
  catch (e) { usage(ctx, null, Date.now() - t0, page, text, false, e.message); throw e; }
  usage(ctx, r, Date.now() - t0, page, text, true);
  const s = getSetting('assistant');
  const meta = { engine: r.engine, action: s.actions_enabled ? (r.action || null) : null, navigate: r.navigate || null, tools: r.tools || null, sources: r.sources || null, note: r.engine === 'builtin' && r.note ? 'ai_unavailable' : null };
  const { id } = q.run('INSERT INTO chat_messages (user_id, visitor, role, content, meta, conversation_id, page) VALUES (?,?,?,?,?,?,?)', who.user_id, who.visitor, 'assistant', r.text, JSON.stringify(meta), conv.id, page || null);
  q.run("UPDATE ai_conversations SET updated_at = datetime('now') WHERE id = ?", conv.id);
  return { id, conversation_id: conv.id, text: r.text, ...meta };
}

export default function (r) {
  r.get('/api/assistant/status', ({ user }) => {
    const s = getSetting('assistant');
    return { ai: llmReady(), provider: llmReady() ? aiConfig().provider : null, enabled: featureOn(user, 'assistant') && s.enabled && (!user || s[`role_${user.role}`] !== false),
      visitor: s.visitor_enabled, files: s.files_enabled && !!user, actions: s.actions_enabled, limit: user ? s.chat_per_day_user : s.chat_per_day_visitor };
  });

  /* ---- conversations ---- */
  r.get('/api/assistant/conversations', (ctx) => {
    const who = whoOf(ctx);
    return { conversations: q.all(`SELECT c.id, c.title, c.updated_at, (SELECT COUNT(*) FROM chat_messages m WHERE m.conversation_id = c.id) AS messages FROM ai_conversations c WHERE c.${who.col} = ? ORDER BY c.updated_at DESC, c.id DESC LIMIT 50`, who.val) };
  });
  r.post('/api/assistant/conversations', (ctx) => { guard(ctx); const who = whoOf(ctx); const c = convFor(who, ctx, null, ctx.body?.title || 'New conversation'); return { conversation: c }; });
  r.patch('/api/assistant/conversations/:id', (ctx) => {
    const who = whoOf(ctx); const c = ownConv(who, ctx.params.id);
    const d = v(ctx.body, { title: ['string', { min: 1, max: 60 }] });
    q.run('UPDATE ai_conversations SET title = ? WHERE id = ?', d.title.trim(), c.id); return { ok: true };
  });
  r.delete('/api/assistant/conversations/:id', (ctx) => {
    const who = whoOf(ctx); const c = ownConv(who, ctx.params.id);
    q.run('DELETE FROM chat_messages WHERE conversation_id = ?', c.id); q.run('DELETE FROM ai_conversations WHERE id = ?', c.id);
    return { ok: true };
  });
  // clear: one conversation (?conversation=) or everything of this person
  r.get('/api/assistant/history', (ctx) => {
    const who = whoOf(ctx);
    let conv = ctx.query.conversation ? ownConv(who, ctx.query.conversation) : null;
    if (!conv && !ctx.query.conversation) conv = q.get(`SELECT * FROM ai_conversations WHERE ${who.col} = ? ORDER BY updated_at DESC, id DESC LIMIT 1`, who.val) || null;
    return { conversation: conv, messages: msgs(who, conv?.id) };
  });
  r.delete('/api/assistant/history', (ctx) => {
    const who = whoOf(ctx);
    if (ctx.query.conversation) { const c = ownConv(who, ctx.query.conversation); q.run('DELETE FROM chat_messages WHERE conversation_id = ?', c.id); return { ok: true }; }
    q.run(`DELETE FROM chat_messages WHERE ${who.col} = ?`, who.val); q.run(`DELETE FROM ai_conversations WHERE ${who.col} = ?`, who.val);
    return { ok: true };
  });

  /* ---- chat ---- */
  r.post('/api/assistant/chat', async (ctx) => {
    const s = guard(ctx); const who = whoOf(ctx); limit(ctx, s, who);
    const d = v(ctx.body, { text: ['string', { min: 1, max: 2000 }], page: ['string', { optional: true, max: 40 }], conversation_id: ['number', { optional: true, int: true }] });
    const conv = convFor(who, ctx, d.conversation_id, d.text);
    // a file read earlier in this conversation is given to the assistant again as context
    const lastFile = q.all("SELECT meta FROM chat_messages WHERE conversation_id = ? AND role = 'user' AND meta LIKE '%\"file\"%' ORDER BY id DESC LIMIT 1", conv.id).map((m) => JSON.parse(m.meta).file)[0] || null;
    q.run('INSERT INTO chat_messages (user_id, visitor, role, content, conversation_id, page) VALUES (?,?,?,?,?,?)', who.user_id, who.visitor, 'user', d.text, conv.id, d.page || null);
    return reply(ctx, who, conv, d.text, d.page, lastFile);
  });
  // v1.24: the same chat, answered as Server-Sent Events so the reply appears while it is written.
  // Events: start {conversation_id} · delta {t} · done {the saved message, same shape as /chat} · error {error}
  r.post('/api/assistant/chat/stream', async (ctx) => {
    const s = guard(ctx); const who = whoOf(ctx); limit(ctx, s, who);
    const d = v(ctx.body, { text: ['string', { min: 1, max: 2000 }], page: ['string', { optional: true, max: 40 }], conversation_id: ['number', { optional: true, int: true }] });
    const conv = convFor(who, ctx, d.conversation_id, d.text);
    const lastFile = q.all("SELECT meta FROM chat_messages WHERE conversation_id = ? AND role = 'user' AND meta LIKE '%\"file\"%' ORDER BY id DESC LIMIT 1", conv.id).map((m) => JSON.parse(m.meta).file)[0] || null;
    q.run('INSERT INTO chat_messages (user_id, visitor, role, content, conversation_id, page) VALUES (?,?,?,?,?,?)', who.user_id, who.visitor, 'user', d.text, conv.id, d.page || null);
    const res = ctx.res;
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no', Connection: 'keep-alive' });
    let closed = false; res.on('close', () => { closed = true; });
    const ev = (name, data) => { if (!closed) res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`); };
    ev('start', { conversation_id: conv.id });
    try {
      const out = await reply(ctx, who, conv, d.text, d.page, lastFile, (t) => ev('delta', { t }));
      ev('done', out);
    } catch (e) {
      ev('error', { error: translate(ctx.lang, e.status && e.status < 500 ? e.message : 'The assistant could not answer right now') });
    }
    res.end();
    return RAW;
  });
  r.post('/api/assistant/messages/:id/retry', async (ctx) => {
    const s = guard(ctx); const who = whoOf(ctx); limit(ctx, s, who);
    const m = q.get(`SELECT * FROM chat_messages WHERE id = ? AND ${who.col} = ? AND role = 'assistant'`, ctx.params.id, who.val);
    if (!m || !m.conversation_id) throw notFound('Message not found');
    const prev = q.get("SELECT * FROM chat_messages WHERE conversation_id = ? AND role = 'user' AND id < ? ORDER BY id DESC LIMIT 1", m.conversation_id, m.id);
    if (!prev) throw bad('Nothing to answer again');
    q.run('DELETE FROM chat_messages WHERE id = ?', m.id);
    const conv = ownConv(who, m.conversation_id);
    const pm = prev.meta ? JSON.parse(prev.meta) : {};
    return reply(ctx, who, conv, prev.content, prev.page, pm.file || null);
  });
  r.post('/api/assistant/messages/:id/feedback', (ctx) => {
    const who = whoOf(ctx);
    const m = q.get(`SELECT id FROM chat_messages WHERE id = ? AND ${who.col} = ? AND role = 'assistant'`, ctx.params.id, who.val);
    if (!m) throw notFound('Message not found');
    const d = v(ctx.body, { rating: ['number', { int: true, min: -1, max: 1 }], note: ['string', { optional: true, max: 300 }] });
    if (d.rating === 0) throw bad('Choose helpful or not helpful');
    q.run(`DELETE FROM ai_feedback WHERE message_id = ? AND ${who.col === 'user_id' ? 'user_id' : 'visitor'} = ?`, m.id, who.val);
    q.run('INSERT INTO ai_feedback (message_id, user_id, visitor, rating, note) VALUES (?,?,?,?,?)', m.id, who.user_id, who.visitor, d.rating, d.note ?? null);
    return { ok: true };
  });

  /* ---- files ---- */
  r.post('/api/assistant/upload', async (ctx) => {
    if (!ctx.user) throw new HttpError(401, 'Please log in to share files with the assistant');
    const s = guard(ctx); if (!s.files_enabled) throw new HttpError(403, 'Files are turned off for the assistant');
    const who = whoOf(ctx); limit(ctx, s, who);
    rateLimit('chatf:' + ctx.user.id, 10, 3600e3);
    const d = v(ctx.body, { filename: ['string', { min: 1, max: 120 }], data: ['string', { min: 8 }], question: ['string', { optional: true, max: 1000 }], page: ['string', { optional: true, max: 40 }], conversation_id: ['number', { optional: true, int: true }] });
    let f;
    try { f = readFile(d.filename, d.data); } catch (e) { throw bad(e.message); }
    if (f.kind === 'image') {
      // photos: text is read by the AI service (OCR) only when it is running
      const ocr = await callAI('/v1/studio/ocr', { image: d.data.replace(/^data:[^,]+,/, ''), lang: 'eng+hin' }, 60000).catch(() => null);
      if (ocr?.text) Object.assign(f, { kind: 'text', text: String(ocr.text).slice(0, 20000), words: String(ocr.text).split(/\s+/).length });
      else f.note = 'Reading photos needs the AI service (OCR), which is not running. Try a CSV, Excel, PDF or text file.';
    }
    const conv = convFor(who, ctx, d.conversation_id, `📎 ${f.name}`);
    const stored = { name: f.name, kind: f.kind, rows: f.rows, columns: f.columns?.slice(0, 20), food_log: f.food_log, words: f.words, text: (f.text || '').slice(0, 8000), note: f.note || null };
    q.run('INSERT INTO chat_messages (user_id, visitor, role, content, meta, conversation_id, page) VALUES (?,?,?,?,?,?,?)', who.user_id, null, 'user', `📎 ${f.name}${d.question ? '\n' + d.question : ''}`, JSON.stringify({ file: stored }), conv.id, d.page || null);
    audit(ctx.user.id, 'assistant_file', 'chat', conv.id, { name: f.name, kind: f.kind, size: Math.round(d.data.length * 0.75) }, ctx.ip);
    if (f.kind === 'image' || (!f.text && f.kind !== 'table')) {
      const text = say(ctx.lang, f.note || 'No text found.');
      const { id } = q.run('INSERT INTO chat_messages (user_id, role, content, meta, conversation_id) VALUES (?,?,?,?,?)', who.user_id, 'assistant', text, JSON.stringify({ engine: 'file' }), conv.id);
      return { id, conversation_id: conv.id, text, engine: 'file', file: { name: f.name, kind: f.kind } };
    }
    const question = d.question || say(ctx.lang, 'Summarise this file and point out anything important.');
    const out = await reply(ctx, who, conv, question, d.page, stored);
    return { ...out, file: { name: f.name, kind: f.kind, rows: f.rows, columns: f.columns?.length }, summary: describe(f, (s2, p) => say(ctx.lang, s2, p)) };
  });

  /* ---- confirmed actions ---- */
  r.post('/api/assistant/actions/:id/confirm', async (ctx) => {
    if (!ctx.user) throw new HttpError(401, 'Please log in');
    if (!getSetting('assistant').actions_enabled) throw new HttpError(403, 'Assistant actions are turned off');
    const m = q.get("SELECT * FROM chat_messages WHERE id = ? AND user_id = ? AND role = 'assistant'", ctx.params.id, ctx.user.id);
    if (!m) throw notFound('Message not found');
    const meta = m.meta ? JSON.parse(m.meta) : {};
    if (!meta.action) throw bad('Nothing to confirm');
    if (meta.done) throw bad('This action was already done');
    let res;
    try { res = await runAction(ctx.user, meta.action); }
    catch (e) { audit(ctx.user.id, 'ai_action_failed', 'chat', m.id, { type: meta.action.type, error: String(e.message).slice(0, 200) }, ctx.ip); throw e; }
    q.run('UPDATE chat_messages SET meta = ? WHERE id = ?', JSON.stringify({ ...meta, done: true }), m.id);
    audit(ctx.user.id, 'ai_action', 'chat', m.id, { type: meta.action.type }, ctx.ip);
    const text = translate(ctx.lang, res.message).replace('{n}', res.n ?? '');
    q.run('INSERT INTO chat_messages (user_id, role, content, meta, conversation_id) VALUES (?,?,?,?,?)', ctx.user.id, 'assistant', text, JSON.stringify({ engine: 'action', navigate: res.navigate }), m.conversation_id);
    return { text, navigate: res.navigate };
  });

  /* ---- admin: AI control center ---- */
  r.get('/api/admin/ai-center', requireAdmin('settings'), () => {
    const c = aiConfig();
    const day = q.get("SELECT COUNT(*) AS n, SUM(ok = 0) AS errors, SUM(engine = 'ai') AS ai, SUM(engine = 'builtin') AS builtin, SUM(chars_in) AS cin, SUM(chars_out) AS cout, AVG(ms) AS ms FROM ai_usage WHERE created_at >= datetime('now','-1 day')");
    const month = q.get("SELECT COUNT(*) AS n, SUM(ok = 0) AS errors, SUM(engine = 'ai') AS ai, SUM(chars_in) AS cin, SUM(chars_out) AS cout FROM ai_usage WHERE created_at >= datetime('now','-30 day')");
    return {
      provider: { name: c.provider || 'none', model: c.model || null, ready: llmReady(), key_saved: !!c.api_key },
      settings: getSetting('assistant'),
      day, month,
      by_day: q.all("SELECT date(created_at) AS d, COUNT(*) AS n, SUM(engine = 'ai') AS ai, SUM(ok = 0) AS errors FROM ai_usage WHERE created_at >= date('now','-13 day') GROUP BY d ORDER BY d"),
      by_role: q.all("SELECT COALESCE(u.role, 'visitor') AS role, COUNT(*) AS n FROM ai_usage a LEFT JOIN users u ON u.id = a.user_id WHERE a.created_at >= datetime('now','-30 day') GROUP BY role"),
      by_page: q.all("SELECT COALESCE(page, 'unknown') AS page, COUNT(*) AS n FROM ai_usage WHERE created_at >= datetime('now','-30 day') GROUP BY page ORDER BY n DESC LIMIT 8"),
      feedback: q.get("SELECT SUM(rating = 1) AS up, SUM(rating = -1) AS down FROM ai_feedback WHERE created_at >= datetime('now','-30 day')"),
      errors: q.all('SELECT a.created_at, a.engine, a.error, a.page FROM ai_usage a WHERE a.error IS NOT NULL ORDER BY a.id DESC LIMIT 20'),
      actions: q.all("SELECT l.created_at, l.action, l.details, u.name FROM audit_logs l LEFT JOIN users u ON u.id = l.user_id WHERE l.action IN ('ai_action','ai_action_failed','assistant_file') ORDER BY l.id DESC LIMIT 30"),
      conversations: q.get('SELECT COUNT(*) AS n FROM ai_conversations').n, tools: toolCatalog(),
      note: 'Characters are counted instead of tokens: the exact token count and cost come from your AI provider’s own dashboard.',
    };
  });
}

// v1.22: chats older than the admin's retention setting are removed (runs with the daily jobs)
export function pruneChats() {
  const days = Number(getSetting('assistant').retention_days) || 0;
  if (days <= 0) return 0;
  const { changes } = q.run('DELETE FROM chat_messages WHERE created_at < datetime(\'now\', ?)', `-${days} days`);
  q.run("DELETE FROM ai_conversations WHERE id NOT IN (SELECT DISTINCT conversation_id FROM chat_messages WHERE conversation_id IS NOT NULL) AND updated_at < datetime('now', ?)", `-${days} days`);
  q.run("DELETE FROM ai_usage WHERE created_at < datetime('now','-400 day')");
  return changes;
}
