// WasteLess Assistant — the chatbot on every panel and on the website.
// It only uses tools that read (or, after the user confirms, change) the user's own data, with the same
// permission checks as the dashboards. With an AI key it uses Claude / OpenAI / Gemini; without one it runs
// a built-in engine that understands common questions in English, Hindi and Hinglish.
import { q } from '../db.js';
import { translate } from '../i18n.js';
import { invoke } from '../internal.js';
import { chatWithTools, chatWithToolsStream, llmReady } from './llm.js';
import { rootCauses, explainForecast, morningBriefing, whatIf } from '../ml/advanced.js';
import { activeModel } from '../ml/service.js';
import { getSetting } from '../settings.js';
import { describe } from './files.js';

const LANG_NAME = { en: 'English', hi: 'Hindi (Devanagari script)', hinglish: 'Hinglish (Hindi written in Latin letters, mixed with English)' };
const tomorrow = () => new Date(Date.now() + 864e5).toISOString().slice(0, 10);
const num = (x, d = 0) => (x === null || x === undefined ? '—' : Number(x).toFixed(d));

/* ---------------------------------------------------------------- tools */
function toolsFor(user) {
  const role = user?.role || 'visitor';
  const T = [];
  const add = (name, description, parameters, run, roles) => { if (roles.includes(role)) T.push({ name, description, parameters: { type: 'object', properties: parameters, required: Object.keys(parameters).filter((k) => parameters[k].required).map((k) => k) }, run }); };
  const clean = (p) => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, { type: v.type, description: v.description, ...(v.enum ? { enum: v.enum } : {}) }]));

  add('help_search', 'Search the FAQ and help articles of WasteLess AI', { query: { type: 'string', description: 'what to look for', required: true } }, ({ query }) => helpSearch(query, user?.lang), ['visitor', 'provider', 'ngo', 'admin']);
  add('public_impact', 'Network impact numbers: meals delivered, rescues, partners, cities', {}, () => invoke(null, 'GET', '/api/public/impact'), ['visitor', 'provider', 'ngo', 'admin']);
  add('cities', 'Countries and cities where WasteLess AI works or is coming soon', {}, () => invoke(null, 'GET', '/api/public/geo'), ['visitor']);
  add('my_overview', 'Summary of the signed-in user\'s dashboard', {}, () => overview(user), ['provider', 'ngo', 'admin']);
  add('notifications', 'Latest notifications of the user', {}, () => ({ notifications: q.all('SELECT kind, message, created_at FROM notifications WHERE user_id = ? OR org_id = ? ORDER BY id DESC LIMIT 8', user.id, user.org_id ?? -1) }), ['provider', 'ngo', 'admin']);
  add('navigate', 'Open a page of the dashboard for the user', { page: { type: 'string', description: 'page key, e.g. forecast, log, listings, nearby, pickups, users, ml', required: true } }, ({ page }) => ({ navigate: String(page).replace(/[^a-z0-9_-]/gi, '') }), ['provider', 'ngo', 'admin']);
  // provider
  add('forecast', 'Demand forecast and recommended preparation per menu item for a date (default tomorrow)', { date: { type: 'string', description: 'YYYY-MM-DD' } }, async ({ date }) => {
    const fc = await invoke(user, 'GET', '/api/provider/forecast', {}, { days: '7' });
    const d = date || tomorrow();
    return { date: d, items: fc.items.map((i) => { const x = (i.days || []).find((y) => y.date === d); return { item: i.item, unit: i.unit, status: i.status, expected: x?.predicted, low: x?.low, high: x?.high, prepare: x?.recommended, waste_risk: x?.risk_level, usual_prep: i.habit_prep ? Math.round(i.habit_prep) : null }; }) };
  }, ['provider']);
  add('waste_report', 'Waste in the last N days with the main causes and tips', { days: { type: 'number', description: 'number of days, default 30' } }, ({ days }) => {
    const n = Math.min(365, Math.max(7, Number(days) || 30));
    const t = q.get(`SELECT SUM(prepared) AS p, SUM(sold) AS s, SUM(wasted) AS w FROM daily_logs WHERE org_id = ? AND log_date >= date('now', ?)`, user.org_id, `-${n} days`);
    const top = q.all(`SELECT f.name, SUM(d.wasted) AS wasted FROM daily_logs d JOIN food_items f ON f.id = d.item_id WHERE d.org_id = ? AND d.log_date >= date('now', ?) GROUP BY f.id ORDER BY wasted DESC LIMIT 3`, user.org_id, `-${n} days`);
    return { days: n, prepared: t?.p || 0, sold: t?.s || 0, wasted: t?.w || 0, waste_rate: t?.p ? t.w / t.p : null, top_items: top, causes: rootCauses(user.org_id, n).causes };
  }, ['provider']);
  add('expiring_stock', 'Stock that expires within the next 24 hours', {}, () => ({ batches: q.all("SELECT name, quantity, unit, expiry_at FROM inventory_batches WHERE org_id = ? AND status = 'in_stock' AND expiry_at <= datetime('now','+24 hours') ORDER BY expiry_at", user.org_id) }), ['provider']);
  add('my_listings', 'The kitchen\'s surplus listings and their status', {}, async () => ({ listings: (await invoke(user, 'GET', '/api/provider/listings')).listings.slice(0, 10).map((l) => ({ id: l.id, title: l.title, meals: l.meals_estimate, status: l.status, best_before: l.best_before, partner: l.partner_name })) }), ['provider']);
  add('explain_forecast', 'Explain why the forecast for an item is what it is', { item: { type: 'string', description: 'menu item name', required: true }, date: { type: 'string', description: 'YYYY-MM-DD' } }, ({ item, date }) => {
    const it = q.get('SELECT id FROM food_items WHERE org_id = ? AND lower(name) LIKE lower(?)', user.org_id, `%${item}%`);
    return it ? explainForecast(it.id, date || tomorrow()) : { error: 'item not found' };
  }, ['provider']);
  add('what_if', 'What happens to waste and stock-outs if the kitchen prepares a different quantity of an item tomorrow', { item: { type: 'string', required: true, description: 'menu item' }, quantity: { type: 'number', required: true, description: 'planned quantity' } }, ({ item, quantity }) => {
    const it = q.get('SELECT id, name FROM food_items WHERE org_id = ? AND lower(name) LIKE lower(?)', user.org_id, `%${item}%`);
    const m = activeModel(); const f = it && q.get('SELECT predicted_demand AS mean FROM forecasts WHERE item_id = ? AND target_date = ?', it.id, tomorrow());
    if (!it || !f || !m) return { error: 'no forecast for this item yet' };
    return { item: it.name, ...whatIf(f.mean, Math.max(1, f.mean * m.sigma), Number(quantity)) };
  }, ['provider']);
  add('create_listing', 'Prepare a surplus listing so nearby NGOs are notified. The user must confirm before it is published.', { title: { type: 'string', required: true, description: 'what food' }, meals: { type: 'number', required: true, description: 'approximate meals' }, hours: { type: 'number', description: 'hours until best-before, default 3' } },
    ({ title, meals, hours }) => ({ pending_action: { type: 'create_listing', params: { title: String(title).slice(0, 100), meals: Math.max(1, Math.round(Number(meals) || 0)), hours: Math.min(48, Math.max(1, Number(hours) || 3)) } } }), user?.org_role === 'staff' ? [] : ['provider']);
  // ngo
  add('nearby_surplus', 'Open surplus food near the NGO, best match first', {}, async () => ({ listings: (await invoke(user, 'GET', '/api/ngo/listings')).listings.slice(0, 8).map((l) => ({ id: l.id, title: l.title, meals: l.meals_estimate, provider: l.provider_name, km: l.distance_km, hours_left: l.hours_left, match: l.score, requested: l.my_request })) }), ['ngo']);
  add('my_pickups', 'The NGO\'s current and recent pickups', {}, async () => ({ pickups: (await invoke(user, 'GET', '/api/ngo/requests')).requests.slice(0, 10).map((r) => ({ id: r.id, title: r.title, provider: r.provider_name, status: r.status, meals: r.meals_estimate })) }), ['ngo']);
  add('request_pickup', 'Request a pickup for a listing id. The user must confirm.', { listing_id: { type: 'number', required: true, description: 'listing id' } }, ({ listing_id }) => {
    const l = q.get('SELECT id, title FROM surplus_listings WHERE id = ?', listing_id);
    return l ? { pending_action: { type: 'request_pickup', params: { listing_id: l.id, title: l.title } } } : { error: 'listing not found' };
  }, ['ngo']);
  // admin
  add('platform_stats', 'Platform numbers for the admin: pending approvals, complaints, listings, meals', {}, () => invoke(user, 'GET', '/api/admin/overview'), ['admin']);
  add('pending_users', 'Registrations waiting for approval', {}, () => ({ users: q.all("SELECT u.name, u.email, u.role, o.name AS org, o.city FROM users u LEFT JOIN organizations o ON o.id = u.org_id WHERE u.status = 'pending' ORDER BY u.id DESC LIMIT 20") }), ['admin']);
  add('model_status', 'The active forecasting model and its accuracy', {}, () => { const m = activeModel(); return m ? { version: m.version, mode: m.mode, mae: m.metrics?.mae, baseline: m.metrics?.baseline_ma7_mae, trained: m.created_at } : { model: null }; }, ['admin']);
  return T.map((t) => ({ ...t, parameters: { ...t.parameters, properties: clean(t.parameters.properties) } }));
}

function overview(user) {
  if (user.role === 'provider') return { ...morningBriefing(user.org_id), donated: q.get(`SELECT COALESCE(SUM(pr.meals_delivered),0) AS m FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id WHERE l.org_id = ? AND pr.status='delivered'`, user.org_id).m };
  if (user.role === 'ngo') return { meals_received: q.get("SELECT COALESCE(SUM(meals_delivered),0) AS m FROM pickup_requests WHERE partner_org_id = ? AND status='delivered'", user.org_id).m,
    active_pickups: q.get("SELECT COUNT(*) AS n FROM pickup_requests WHERE partner_org_id = ? AND status IN ('accepted','picked_up')", user.org_id).n };
  return { pending: q.get("SELECT COUNT(*) AS n FROM users WHERE status='pending'").n, complaints: q.get("SELECT COUNT(*) AS n FROM complaints WHERE status='open'").n,
    open_listings: q.get("SELECT COUNT(*) AS n FROM surplus_listings WHERE status='open'").n, meals: q.get("SELECT COALESCE(SUM(meals_delivered),0) AS m FROM pickup_requests WHERE status='delivered'").m };
}

export function helpSearch(query, lang = 'en') {
  const words = String(query || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2);
  const pool = [...q.all('SELECT question AS q, answer AS a, i18n FROM faqs WHERE active = 1').map((f) => {
    const tr = lang !== 'en' && f.i18n ? JSON.parse(f.i18n)[lang] : null; return { q: tr?.question || f.q, a: tr?.answer || f.a, en: f.q + ' ' + f.a };
  }), ...helpArticles(lang)];
  const scored = pool.map((x) => ({ ...x, s: words.reduce((a, w) => a + ((x.q + ' ' + x.a + ' ' + (x.en || '')).toLowerCase().includes(w) ? 1 : 0), 0) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s);
  return { results: scored.slice(0, 3).map(({ q: qq, a }) => ({ q: qq, a })) };
}
function helpArticles(lang) {
  const row = q.get('SELECT value FROM site_content WHERE key = ?', lang === 'en' ? 'help' : `help:${lang}`) || q.get("SELECT value FROM site_content WHERE key = 'help'");
  try { return (row ? JSON.parse(row.value) : []).map((h) => ({ q: h.q, a: h.a, en: h.q })); } catch { return []; }
}

/* ---------------------------------------------------------------- built-in engine (no AI key) */
const INTENTS = [
  ['greet', /^(hi|hello|hey|namaste|namaskar|नमस्ते|नमस्कार|good (morning|evening|afternoon))\b/i],
  ['create_listing', /(list|donate|daan|दान|सूचीबद्ध|bach(a|e) (hua|khana)).*?(\d+)|(\d+).*?(meals?|plates?|thali|भोजन|khana).*(list|donate|daan|दान)/i],
  ['forecast', /(forecast|predict|tomorrow|kal\b|kitna|kitni|banau|banaun|बनाऊँ|बनाऊं|कितना|कितनी|कल|पूर्वानुमान|prepare|prep)/i],
  ['waste', /(waste|wasted|barbaad|बर्बाद|kachra|फेंका|bachat)/i],
  ['expiring', /(expir|stock|inventory|इन्वेंटरी|समाप्त|kharab)/i],
  ['nearby', /(nearby|near me|available|paas|पास|surplus|अतिरिक्त|khana mil)/i],
  ['pickups', /(pickup|pick up|पिकअप|delivery|डिलीवरी)/i],
  ['pending', /(pending|approv|स्वीकृति|lambit|लंबित|registration)/i],
  ['model', /(model|accuracy|mae|मॉडल)/i],
  ['impact', /(impact|meals delivered|kitne log|प्रभाव|rescue)/i],
  ['donate', /(wedding|shaadi|shadi|शादी|party|function|ghar ka|extra food|leftover|बचा हुआ|bacha hua khana|donate food|khana dena)/i],
  ['studio', /(poster|video|animation|ppt|slides?|pdf|docx|image|photo).*(make|create|edit|banao|bana|बनाओ)|(make|create|edit|banao|बनाओ).*(poster|video|animation|ppt|slides?|pdf|docx|image|photo)/i],
  ['register', /(register|join|sign ?up|kaise jud|पंजीकरण|जुड़|account bana)/i],
];
const say = (lang, text, p = {}) => translate(lang, text).replace(/\{(\w+)\}/g, (_, k) => (p[k] ?? `{${k}}`));

async function offlineAnswer(user, text, lang) {
  const role = user?.role || 'visitor';
  const intent = (INTENTS.find(([, re]) => re.test(text)) || ['help'])[0];
  const tools = Object.fromEntries(toolsFor(user).map((t) => [t.name, t]));
  const use = (n, a = {}) => (tools[n] ? tools[n].run(a) : null);
  if (intent === 'greet') return { text: say(lang, 'Namaste! I am the WasteLess assistant. Ask me about forecasts, waste, surplus, pickups or how the platform works.') };
  if (intent === 'create_listing' && tools.create_listing) {
    const n = Number((text.match(/(\d+)/) || [])[1] || 0);
    if (n > 0) { const r = await use('create_listing', { title: say(lang, 'Surplus food'), meals: n, hours: 3 }); return { text: say(lang, 'I can list {n} meals as surplus for 3 hours. Confirm to notify nearby NGOs.', { n }), action: r.pending_action }; }
  }
  if (intent === 'forecast' && tools.forecast) {
    const r = await use('forecast');
    const ok = r.items.filter((i) => i.prepare !== undefined && i.prepare !== null);
    if (!ok.length) return { text: say(lang, 'There is no forecast yet. Log at least 14 days of data per item and ask the admin to train the model.') };
    return { text: say(lang, 'Plan for tomorrow:') + '\n' + ok.map((i) => `• ${i.item}: ${say(lang, 'prepare {n} {unit} (expected {e})', { n: i.prepare, unit: translate(lang, i.unit), e: num(i.expected) })}`).join('\n'), navigate: 'forecast' };
  }
  if (intent === 'waste' && tools.waste_report) {
    const r = use('waste_report', { days: 30 });
    if (!r.prepared) return { text: say(lang, 'No food logs in the last 30 days yet.') };
    const lines = [say(lang, 'Last 30 days: {w} of {p} units wasted ({r}%).', { w: num(r.wasted), p: num(r.prepared), r: num((r.waste_rate || 0) * 100, 1) })];
    for (const c of r.causes.slice(0, 3)) lines.push('• ' + translate(lang, c.cause) + ' — ' + translate(lang, c.tip));
    return { text: lines.join('\n'), navigate: 'reports' };
  }
  if (intent === 'expiring' && tools.expiring_stock) {
    const r = use('expiring_stock');
    return { text: r.batches.length ? say(lang, 'Expiring within 24 hours:') + '\n' + r.batches.map((b) => `• ${b.name} — ${b.quantity} ${translate(lang, b.unit)}`).join('\n') : say(lang, 'Nothing expires in the next 24 hours.'), navigate: 'inventory' };
  }
  if (intent === 'nearby' && tools.nearby_surplus) {
    const r = await use('nearby_surplus');
    return { text: r.listings.length ? say(lang, 'Open surplus near you:') + '\n' + r.listings.slice(0, 5).map((l) => `• #${l.id} ${l.title} — ${l.meals} ${translate(lang, 'meals')}, ${l.provider}${l.km !== null ? ` (${num(l.km, 1)} km)` : ''}`).join('\n') : say(lang, 'Nothing open near you right now. You will be notified when food is listed.'), navigate: 'nearby' };
  }
  if (intent === 'pickups' && tools.my_pickups) {
    const r = await use('my_pickups'); const act = r.pickups.filter((p) => ['accepted', 'picked_up', 'requested'].includes(p.status));
    return { text: act.length ? say(lang, 'Your active pickups:') + '\n' + act.map((p) => `• #${p.id} ${p.title} — ${translate(lang, p.status.replace('_', ' '))}`).join('\n') : say(lang, 'You have no active pickups.'), navigate: 'pickups' };
  }
  if (intent === 'pending' && tools.pending_users) {
    const r = use('pending_users');
    return { text: r.users.length ? say(lang, '{n} registration(s) waiting for approval.', { n: r.users.length }) + '\n' + r.users.slice(0, 5).map((u) => `• ${u.org || u.name} (${u.city || ''})`).join('\n') : say(lang, 'No registrations are waiting.'), navigate: 'users' };
  }
  if (intent === 'model' && tools.model_status) {
    const r = use('model_status');
    return { text: r.version ? say(lang, 'Active model {v} ({mode}): average error {mae} units, against {b} for the 7-day average.', { v: r.version, mode: translate(lang, r.mode), mae: num(r.mae, 2), b: num(r.baseline, 2) }) : say(lang, 'No model has been trained yet.'), navigate: 'ml' };
  }
  if (intent === 'impact') {
    const r = await use('public_impact');
    return { text: say(lang, 'So far {m} meals have reached people through {r} completed rescues.', { m: num(r.meals), r: num(r.rescues) }) };
  }
  if (intent === 'donate' && role === 'visitor') return { text: say(lang, 'Open the Donate food page — no account is needed. Tell us the food, how many people it can feed, the address and until when it stays good. A nearby NGO will collect it.'), navigate: 'donate' };
  if (intent === 'studio') return { text: say(lang, role === 'visitor' ? 'AI Studio makes posters, videos, animations, documents and slides for registered kitchens, NGOs and admins.' : 'Open AI Studio, or ask me here: write for example “make a thank-you poster in Hindi”. I can also edit a photo or video you attach.'), navigate: role === 'visitor' ? undefined : 'studio' };
  if (intent === 'register' && role === 'visitor') return { text: say(lang, 'Click "Join the Network", choose Food provider or NGO / partner, fill in your organisation and city, and accept the privacy terms. An administrator verifies new organisations.') };
  const h = helpSearch(text, lang);
  if (h.results.length) return { text: h.results[0].a, sources: h.results.map((x) => x.q) };
  return { text: say(lang, role === 'visitor' ? 'I can explain how WasteLess AI works, how to register, and show the impact so far.' : 'I can help with forecasts, waste reports, expiring stock, surplus listings, pickups and approvals. Try: "How much should I cook tomorrow?"') };
}

/* ---------------------------------------------------------------- main entry */
export async function answer({ user, visitor, text, lang = 'en', page = '', conversationId = null, fileCtx = null, onText = null }) {
  // v1.22: only the messages of this conversation (the last one is the question itself, added by the caller)
  const history = q.all(`SELECT role, content FROM chat_messages WHERE ${user ? 'user_id = ?' : 'visitor = ?'} AND ${conversationId ? 'conversation_id = ?' : 'conversation_id IS NULL'} ORDER BY id DESC LIMIT 10`,
    user ? user.id : visitor, ...(conversationId ? [conversationId] : [])).reverse().filter((m, i, a) => !(i === a.length - 1 && m.role === 'user' && m.content === text));
  const fileNote = fileCtx ? `\n\nThe user shared a file "${fileCtx.name}" (${fileCtx.kind}). ${fileCtx.kind === 'table' ? `Counted from the file: ${fileCtx.rows} rows; columns: ${JSON.stringify(fileCtx.columns).slice(0, 2500)}.${fileCtx.food_log ? ` Waste rate in file: ${fileCtx.food_log.waste_rate_pct}%.` : ''}` : ''}\nFile text (may be cut):\n${String(fileCtx.text || '').slice(0, 6000)}` : '';
  if (llmReady()) {
    const tools = toolsFor(user);
    const org = user?.org_name ? `${user.org_name} (${user.org_type}, ${user.city || ''})` : '';
    const system = [
      'You are the WasteLess AI assistant inside a food-waste prediction and redistribution platform.',
      user ? `The user is ${user.name}, role: ${user.role}${user.admin_role ? ' / ' + user.admin_role : ''}${org ? ', organisation: ' + org : ''}. Current page: ${page || 'unknown'}.` : 'The user is a visitor on the public website.',
      `Always reply in ${LANG_NAME[lang] || 'English'}. Be short and practical. Use the tools for any number — never invent figures.`,
      'Say clearly which numbers are actual records and which are AI estimates (forecasts). If data is missing, say it is not available — do not guess meals, food saved, donations, partners, money or impact.',
      'Only use data the tools return; they already limit data to this user and their own organisation. Never claim an action is done unless the app confirms it.',
      'When it helps, end with one suggested next step (a page to open or a question to ask).',
      'Only help with WasteLess AI, food waste, food safety, forecasting and redistribution. Politely decline unrelated requests.',
      'For actions that change data (create_listing, request_pickup) call the tool; the app will ask the user to confirm.',
    ].join('\n');
    try {
      const r = await (onText ? chatWithToolsStream : chatWithTools)({ system, onText: onText || undefined, messages: [...history, { role: 'user', content: text + fileNote }], tools, runTool: async (name, args) => {
        const t = tools.find((x) => x.name === name); if (!t) return { error: 'unknown tool' };
        try { return await t.run(args || {}); } catch (e) { return { error: e.message }; }
      } });
      const action = r.toolCalls.map((c) => c.result?.pending_action).find(Boolean);
      const nav = r.toolCalls.map((c) => c.result?.navigate).find(Boolean);
      return { text: r.text || translate(lang, 'Done.'), action, navigate: nav, engine: 'ai', tools: r.toolCalls.map((c) => c.name) };
    } catch (e) {
      if (fileCtx) return { text: describeFile(fileCtx, lang), engine: 'builtin', note: e.message };
      const o = await offlineAnswer(user, text, lang);
      return { ...o, engine: 'builtin', note: e.message };
    }
  }
  if (fileCtx) return { text: describeFile(fileCtx, lang), engine: 'builtin', sources: [fileCtx.name] };
  return { ...(await offlineAnswer(user, text, lang)), engine: 'builtin' };
}
function describeFile(f, lang) {
  const out = describe(f, (s, p) => say(lang, s, p));
  return out + (f.kind === 'table' ? '' : '') + '\n\n' + say(lang, 'Deeper questions about a file need an AI provider; the administrator can connect one in Integrations.');
}

// Executes a confirmed action through the normal API (same permission checks)
export async function runAction(user, action) {
  if (action.type === 'create_listing') {
    const p = action.params;
    const r = await invoke(user, 'POST', '/api/provider/listings', { title: p.title, quantity: p.meals, meals_estimate: p.meals, best_before: new Date(Date.now() + p.hours * 36e5).toISOString() });
    return { message: 'Listing published — {n} nearby partner(s) notified', n: r.notified, navigate: 'listings' };
  }
  if (action.type === 'request_pickup') {
    await invoke(user, 'POST', `/api/ngo/listings/${action.params.listing_id}/request`, {});
    return { message: 'Request sent — the provider has been notified', navigate: 'pickups' };
  }
  throw new Error('Unknown action');
}
export const assistantLimits = () => getSetting('assistant');
// v1.22: what the assistant can do for each kind of account (for Admin → AI control center)
export const toolCatalog = () => Object.fromEntries(['visitor', 'provider', 'ngo', 'admin'].map((r) => [r, toolsFor(r === 'visitor' ? null : { role: r, id: 0, org_id: 0, lang: 'en' })
  .map((x) => ({ name: x.name, description: x.description, changes_data: /confirm/i.test(x.description) }))]));
