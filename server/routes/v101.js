// Routes added in WAI v.1.01: branding, languages, holidays, security, recipes/ingredients,
// same-day surplus estimate, volunteer location, backtesting and AI status.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { q, tx, audit } from '../db.js';
import { requireRole, requireAdmin, requireManager } from '../lib/auth.js';
import { v, today, addDays } from '../lib/validate.js';
import { bad, notFound } from '../lib/http.js';
import { config } from '../config.js';
import { getSetting, setSetting } from '../settings.js';
import { dictionary, invalidate, missingPhrases, translate, LANGS } from '../i18n.js';
import { callAI, pingAI } from '../ml/ai-client.js';
import { aiLiveStatus } from '../ai-launcher.js';
import { forecastForOrg, backtest } from '../ml/service.js';
import { wasteRisk, phi } from '../ml/model.js';
import { weatherStatus, refreshWeather } from '../services/weather.js';
import { publish, liveCount } from '../live.js';
import { RAW } from './admin.js';
import { appearance } from './v111.js';

const DEFAULT_BRANDING = { site_name: 'WasteLess AI', logo: null, logo_dark: null, icons: null, favicon: null, brand_color: '#a3f060', default_theme: 'dark', logo_luminance: null, design: null, updated_at: null,
  // v1.17: "Website developed by …" line in the website footer (Admin → Logo & branding)
  credit: { show: true, label: 'Website developed by', name: 'Ashwani Upadhyay', role: null, email: null, phone: null, link: null } };
// v1.17: checks the developer-credit form; empty fields are stored as null and not shown
function cleanCredit(c) {
  if (!c || typeof c !== 'object') throw bad('Credit details are missing');
  const str = (x, max) => { const v = String(x ?? '').trim(); if (v.length > max) throw bad(`Keep this under ${max} characters`); return v || null; };
  const out = { show: c.show === true || c.show === 'true', label: str(c.label, 60) || 'Website developed by', name: str(c.name, 80), role: str(c.role, 60), email: str(c.email, 120), phone: str(c.phone, 20), link: str(c.link, 200) };
  if (out.show && !out.name) throw bad('Add the developer name, or turn the credit off', { name: 'required' });
  if (out.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email)) throw bad('Email looks wrong', { email: 'invalid' });
  if (out.phone && !/^[+\d][\d\s-]{6,18}$/.test(out.phone)) throw bad('Phone number looks wrong', { phone: 'invalid' });
  if (out.link && !/^https?:\/\/[^\s<>"]+$/i.test(out.link)) throw bad('The link must start with https://', { link: 'invalid' });
  return out;
}
const publicCredit = (c) => (c?.show && c.name ? { label: c.label, name: c.name, role: c.role, email: c.email, phone: c.phone, link: c.link } : null);

// v1.03: palette for the light and dark modes, footer colours and motion. Only hex colours are stored.
const DESIGN_MODES = ['light', 'dark'];
const DESIGN_KEYS = ['bg', 'card', 'ink', 'muted', 'foot_bg', 'foot_ink', 'foot_head'];
export function cleanDesign(input) {
  if (!input || typeof input !== 'object') return null;
  const out = {};
  for (const m of DESIGN_MODES) {
    const src = input[m];
    if (!src || typeof src !== 'object') continue;
    out[m] = {};
    for (const k of DESIGN_KEYS) {
      const val = src[k];
      if (val === undefined || val === null || val === '') continue;
      if (typeof val !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(val)) throw bad(`Colour for ${m} ${k} must look like #1a2b3c`, { [`${m}.${k}`]: 'format' });
      out[m][k] = val.toLowerCase();
    }
  }
  out.motion = input.motion === 'reduced' ? 'reduced' : 'on';
  // v1.20: shape and spacing presets (reference design page)
  if (['none', 'small', 'medium', 'large', 'full'].includes(input.radius)) out.radius = input.radius;
  if (['none', 'soft', 'medium', 'strong'].includes(input.shadow)) out.shadow = input.shadow;
  if (['compact', 'default', 'relaxed'].includes(input.spacing)) out.spacing = input.spacing;
  return out;
}
export const branding = () => ({ ...DEFAULT_BRANDING, ...(q.get("SELECT value FROM settings WHERE key = 'branding'")?.value ? JSON.parse(q.get("SELECT value FROM settings WHERE key = 'branding'").value) : {}) });
const saveBranding = (b) => q.run(`INSERT INTO settings (key, value) VALUES ('branding', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`, JSON.stringify(b));

function writeUpload(dir, name, b64) {
  const full = path.join(config.uploadDir, dir);
  fs.mkdirSync(full, { recursive: true });
  fs.writeFileSync(path.join(full, name), Buffer.from(b64, 'base64'));
  return `uploads/${dir}/${name}`;
}

// India's fixed-date national holidays (festival dates change every year — add those yourself)
const FIXED_HOLIDAYS = [['01-26', 'Republic Day'], ['08-15', 'Independence Day'], ['10-02', 'Gandhi Jayanti'], ['12-25', 'Christmas']];

// v1.05: checks a logo processed in the admin's browser before it is stored
const isPng = (s) => { try { const b = Buffer.from(String(s), 'base64'); return b.length > 40 && b.length < 3 * 1024 * 1024 && b[0] === 0x89 && b.slice(1, 4).toString() === 'PNG' ? b : null; } catch { return null; } };
function checkLocalLogo(l, variant) {
  if (!isPng(l.logo)) return null;
  const out = { logo: l.logo, background_removed: !!l.background_removed, background_reason: String(l.background_reason || '').slice(0, 40), had_transparency: !!l.had_transparency,
    width: +l.width || null, height: +l.height || null, luminance: Math.max(0, Math.min(1, +l.luminance || 0.5)) };
  if (variant === 'dark') return out;
  const icons = {};
  for (const s of ['16', '32', '48', '180', '192', '512']) { if (!isPng(l.icons?.[s])) return null; icons[s] = l.icons[s]; }
  const ico = Buffer.from(String(l.favicon_ico || ''), 'base64');
  if (ico.length < 30 || ico.length > 1024 * 1024 || ico.readUInt16LE(0) !== 0 || ico.readUInt16LE(2) !== 1) return null;
  return { ...out, icons, favicon_ico: l.favicon_ico };
}

export default function (r) {
  /* ======================= public ======================= */
  r.get('/api/public/i18n/:lang', ({ params }) => ({ lang: params.lang, phrases: params.lang !== 'en' && LANGS.includes(params.lang) ? dictionary(params.lang) : {} }));
  r.get('/api/public/branding', () => { const b = branding(); return { site_name: b.site_name, logo: b.logo, logo_dark: b.logo_dark, icons: b.icons, favicon: b.favicon, brand_color: b.brand_color, default_theme: b.default_theme, logo_luminance: b.logo_luminance, design: b.design || null, updated_at: b.updated_at, appearance: appearance(), credit: publicCredit({ ...DEFAULT_BRANDING.credit, ...b.credit }) }; });
  r.get('/api/public/manifest', ({ res }) => {
    const b = branding();
    const icons = b.icons ? [{ src: '/' + b.icons['192'], sizes: '192x192', type: 'image/png' }, { src: '/' + b.icons['512'], sizes: '512x512', type: 'image/png', purpose: 'any maskable' }]
      : [{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }, { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' }];
    res.writeHead(200, { 'Content-Type': 'application/manifest+json', 'Cache-Control': 'no-cache' });
    res.end(JSON.stringify({ name: b.site_name, short_name: b.site_name.slice(0, 12), start_url: '/app', scope: '/', display: 'standalone', background_color: '#041f1b', theme_color: '#062b26', icons }));
    return RAW;
  });
  r.get('/api/public/favicon', ({ res }) => {
    const b = branding();
    // v1.11: no generated favicon (AI service was offline when the logo was saved) → use the uploaded logo itself
    const up = (f) => (f ? path.join(config.uploadDir, f.replace(/^uploads\//, '')) : null);
    let file = [up(b.favicon), up(b.icons?.['48']), up(b.logo)].find((f) => f && fs.existsSync(f)) || path.join(config.root, 'public', 'favicon.ico');
    if (!fs.existsSync(file)) throw notFound('No favicon');
    const type = /\.png$/i.test(file) ? 'image/png' : /\.jpe?g$/i.test(file) ? 'image/jpeg' : /\.webp$/i.test(file) ? 'image/webp' : 'image/x-icon';
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
    return RAW;
  });
  // v1.05: app / home-screen icon in any size, from the uploaded logo (or the default leaf)
  r.get('/api/public/icon/:size', ({ res, params }) => {
    const b = branding();
    const size = ['16', '32', '48', '180', '192', '512'].includes(params.size) ? params.size : '192';
    let file = b.icons?.[size] ? path.join(config.uploadDir, b.icons[size].replace(/^uploads\//, '')) : null;
    if ((!file || !fs.existsSync(file)) && b.logo) file = path.join(config.uploadDir, b.logo.replace(/^uploads\//, '')); // v1.11: logo without generated icons
    if (!file || !fs.existsSync(file)) file = path.join(config.root, 'public', 'icons', `icon-${+size >= 512 ? 512 : +size >= 192 ? 192 : 180}.png`);
    res.writeHead(200, { 'Content-Type': /\.jpe?g$/i.test(file) ? 'image/jpeg' : /\.webp$/i.test(file) ? 'image/webp' : 'image/png', 'Cache-Control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
    return RAW;
  });

  /* ======================= branding (admin) ======================= */
  r.get('/api/admin/branding', requireAdmin('branding'), () => ({ branding: branding(), ai: getSetting('forecast').use_ai_service }));
  r.post('/api/admin/branding/logo', requireAdmin('branding'), async ({ user, body, ip }) => {
    const d = v(body, { data: ['string', { min: 20 }], remove_bg: ['bool', { optional: true, default: 1 }], variant: ['string', { optional: true, oneOf: ['main', 'dark'], default: 'main' }],
      tolerance: ['number', { optional: true, min: 5, max: 120, int: true, default: 38 }] });
    const b64 = d.data.split(',').pop();
    const buf = Buffer.from(b64, 'base64');
    if (buf.length > 3 * 1024 * 1024) throw bad('File is larger than 3 MB');
    const isImg = (buf[0] === 0x89 && buf.slice(1, 4).toString() === 'PNG') || (buf[0] === 0xff && buf[1] === 0xd8) || (buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP');
    if (!isImg) throw bad('Only PNG, JPG or WEBP images are allowed');
    const stamp = Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
    const b = branding();
    let res = await callAI('/v1/image/logo', { data: b64, remove_bg: !!d.remove_bg, tolerance: d.tolerance }, 30e3);
    // v1.05: AI service offline → use the copy the browser already processed (background removed, icons, favicon)
    if (!res && body.local && typeof body.local === 'object') res = checkLocalLogo(body.local, d.variant);
    let processed;
    if (res) {
      const logo = writeUpload('branding', `logo-${stamp}.png`, res.logo);
      if (d.variant === 'dark') { b.logo_dark = logo; processed = { logo, background_removed: res.background_removed }; }
      else {
        const icons = {};
        for (const [size, data] of Object.entries(res.icons)) icons[size] = writeUpload('branding', `icon-${stamp}-${size}.png`, data);
        b.logo = logo; b.icons = icons; b.favicon = writeUpload('branding', `favicon-${stamp}.ico`, res.favicon_ico); b.logo_luminance = res.luminance;
        processed = { logo, icons, favicon: b.favicon, background_removed: res.background_removed, background_reason: res.background_reason, had_transparency: res.had_transparency, width: res.width, height: res.height };
        if (body.local && res.favicon_ico === body.local.favicon_ico) processed.processed_in = 'browser';
      }
    } else {
      // AI service not running: keep the image as uploaded (browsers scale it); no background removal
      const ext = buf[0] === 0x89 ? 'png' : buf[0] === 0xff ? 'jpg' : 'webp';
      const logo = writeUpload('branding', `logo-${stamp}.${ext}`, b64);
      if (d.variant === 'dark') b.logo_dark = logo; else { b.logo = logo; b.icons = null; b.favicon = null; }
      processed = { logo, background_removed: false, background_reason: 'ai_offline', note: 'AI service offline: background not removed' };
    }
    b.updated_at = new Date().toISOString();
    saveBranding(b);
    q.run("INSERT INTO media (filename, path, mime, size, purpose, uploaded_by) VALUES (?,?,?,?, 'branding', ?)", `logo (${d.variant})`, processed.logo, 'image/png', buf.length, user.id);
    audit(user.id, 'branding_logo', 'settings', null, { variant: d.variant, removed: processed.background_removed }, ip);
    publish({ all: true }, { type: 'branding' });
    return { branding: b, processed };
  });
  r.patch('/api/admin/branding', requireAdmin('branding'), ({ user, body, ip }) => {
    const d = v(body, { site_name: ['string', { optional: true, min: 2, max: 40 }], brand_color: ['string', { optional: true }],
      default_theme: ['string', { optional: true, oneOf: ['system', 'light', 'dark', 'night', 'contrast'] }], remove_dark_logo: ['bool', { optional: true }] });
    if (d.brand_color && !/^#[0-9a-fA-F]{6}$/.test(d.brand_color)) throw bad('Colour must look like #a3f060', { brand_color: 'format' });
    const b = { ...branding(), ...Object.fromEntries(Object.entries(d).filter(([k, val]) => val !== undefined && k !== 'remove_dark_logo')) };
    if (body.design !== undefined) b.design = cleanDesign(body.design);
    if (body.credit !== undefined) b.credit = cleanCredit(body.credit);
    if (d.remove_dark_logo) b.logo_dark = null;
    b.updated_at = new Date().toISOString();
    saveBranding(b);
    audit(user.id, 'branding_update', 'settings', null, { ...d, credit: body.credit !== undefined ? { show: b.credit.show } : undefined }, ip);
    publish({ all: true }, { type: 'branding' });
    return { branding: b };
  });
  r.post('/api/admin/branding/reset', requireAdmin('branding'), ({ user, ip }) => {
    saveBranding({ ...DEFAULT_BRANDING, credit: branding().credit, updated_at: new Date().toISOString() }); // the developer credit is kept
    audit(user.id, 'branding_reset', 'settings', null, null, ip);
    publish({ all: true }, { type: 'branding' });
    return { branding: branding() };
  });

  /* ======================= holidays ======================= */
  r.get('/api/admin/holidays', requireAdmin('holidays'), () => ({ holidays: q.all('SELECT * FROM holidays ORDER BY holiday_date') }));
  r.post('/api/admin/holidays', requireAdmin('holidays'), ({ user, body, ip }) => {
    if (typeof body.csv === 'string') {
      const rows = body.csv.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => l.split(',').map((x) => x.trim().replace(/^"|"$/g, '')));
      let n = 0;
      tx(() => { for (const [date, ...name] of rows) { if (/^\d{4}-\d{2}-\d{2}$/.test(date) && name.join(',').trim()) { q.run('INSERT INTO holidays (holiday_date, name) VALUES (?,?) ON CONFLICT(holiday_date) DO UPDATE SET name = excluded.name', date, name.join(',').trim().slice(0, 80)); n++; } } });
      if (!n) throw bad('No valid lines found. Use one holiday per line: 2026-11-08, Diwali');
      audit(user.id, 'holidays_import', 'holidays', null, { count: n }, ip);
      return { imported: n };
    }
    if (body.defaults) {
      const year = Number(body.year) || new Date().getFullYear();
      for (const [md, name] of FIXED_HOLIDAYS) q.run('INSERT OR IGNORE INTO holidays (holiday_date, name) VALUES (?,?)', `${year}-${md}`, name);
      return { added: FIXED_HOLIDAYS.length };
    }
    const d = v(body, { holiday_date: ['string', { date: true }], name: ['string', { min: 2, max: 80 }] });
    q.run('INSERT INTO holidays (holiday_date, name) VALUES (?,?) ON CONFLICT(holiday_date) DO UPDATE SET name = excluded.name', d.holiday_date, d.name);
    return { ok: true };
  });
  // DELETE /api/admin/holidays/:id → moved to the trash (routes/trash.js)

  /* ======================= translations ======================= */
  r.get('/api/admin/translations', requireAdmin('translations'), ({ query }) => {
    const lang = query.lang && query.lang !== 'en' && LANGS.includes(query.lang) ? query.lang : 'hi';
    const all = JSON.parse(fs.readFileSync(path.join(config.root, 'i18n', 'phrases.json'), 'utf8'));
    const dict = dictionary(lang);
    const overrides = new Set(q.all('SELECT phrase FROM translations WHERE lang = ?', lang).map((x) => x.phrase));
    const cms = q.all("SELECT key FROM site_content WHERE key NOT LIKE '%:%'").map((x) => x.key)
      .filter((k) => !q.get('SELECT 1 FROM site_content WHERE key = ?', `${k}:${lang}`));
    return { lang, total: all.length, missing: missingPhrases(lang).length, cms_missing: cms,
      phrases: all.map((p) => ({ phrase: p, value: dict[p] ?? '', override: overrides.has(p) })) };
  });
  r.patch('/api/admin/translations', requireAdmin('translations'), ({ user, body, ip }) => {
    const d = v(body, { lang: ['string', { oneOf: LANGS.filter((l) => l !== 'en') }], phrase: ['string', { min: 1, max: 500 }], value: ['string', { optional: true, max: 800 }] });
    if (!d.value) q.run('DELETE FROM translations WHERE lang = ? AND phrase = ?', d.lang, d.phrase);
    else q.run(`INSERT INTO translations (lang, phrase, value) VALUES (?,?,?) ON CONFLICT(lang, phrase) DO UPDATE SET value = excluded.value, updated_at = datetime('now'), reviewed = 0, reviewed_by = NULL, reviewed_at = NULL`, d.lang, d.phrase, d.value);
    invalidate();
    audit(user.id, 'translation_update', 'translations', null, { lang: d.lang }, ip);
    return { ok: true };
  });

  /* ======================= security (admin) ======================= */
  r.get('/api/admin/security', requireAdmin('security'), () => ({
    settings: getSetting('security'),
    admins: q.all("SELECT id, name, email, admin_role, totp_enabled, last_login_at FROM users WHERE role = 'admin' ORDER BY name"),
    locked: q.all("SELECT id, name, email, locked_until FROM users WHERE locked_until > datetime('now')"),
    sessions: q.get("SELECT COUNT(*) AS n, COUNT(DISTINCT user_id) AS users FROM sessions WHERE expires_at > datetime('now')"),
    with2fa: q.get('SELECT SUM(totp_enabled) AS on2fa, COUNT(*) AS total FROM users'),
    recent: q.all("SELECT a.action, a.ip, a.created_at, u.email FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id WHERE a.action IN ('account_locked','login','2fa_enabled','2fa_disabled','recovery_code_used','sessions_revoked','password_reset') ORDER BY a.id DESC LIMIT 40"),
    live_connections: liveCount(),
  }));
  r.post('/api/admin/users/:id/unlock', requireAdmin('users'), ({ user, params, ip }) => {
    q.run('UPDATE users SET locked_until = NULL, failed_logins = 0 WHERE id = ?', params.id);
    audit(user.id, 'account_unlocked', 'user', Number(params.id), null, ip);
    return { ok: true };
  });
  r.post('/api/admin/users/:id/revoke-sessions', requireAdmin('users'), ({ user, params, ip }) => {
    const { changes } = q.run('DELETE FROM sessions WHERE user_id = ?', params.id);
    audit(user.id, 'sessions_revoked', 'user', Number(params.id), { count: changes }, ip);
    return { revoked: changes };
  });

  /* ======================= provider: recipes, ingredients, prep list, same-day estimate ======================= */
  const P = requireRole('provider');
  const ownItem = (orgId, id) => { const it = q.get('SELECT * FROM food_items WHERE id = ? AND org_id = ?', id, orgId); if (!it) throw notFound('Item not found'); return it; };
  r.get('/api/provider/recipes', P, ({ user }) => ({
    recipes: q.all('SELECT r.*, i.name AS item, i.unit AS item_unit FROM recipe_items r JOIN food_items i ON i.id = r.item_id WHERE i.org_id = ? ORDER BY i.name, r.ingredient', user.org_id),
  }));
  r.post('/api/provider/recipes', P, requireManager, ({ user, body }) => {
    const d = v(body, { item_id: ['number', { int: true }], ingredient: ['string', { min: 2, max: 60 }], qty: ['number', { min: 0.0001, max: 100 }], unit: ['string', { optional: true, max: 12, default: 'kg' }] });
    ownItem(user.org_id, d.item_id);
    q.run('INSERT INTO recipe_items (item_id, ingredient, qty, unit) VALUES (?,?,?,?) ON CONFLICT(item_id, ingredient) DO UPDATE SET qty = excluded.qty, unit = excluded.unit', d.item_id, d.ingredient, d.qty, d.unit);
    return { ok: true };
  });
  // DELETE /api/provider/recipes/:id → moved to the trash (routes/trash.js)
  r.get('/api/provider/ingredients', P, async ({ user, query }) => {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(query.date || '') ? query.date : addDays(today(), 1);
    const fc = await forecastForOrg(user.org_id, 1, date);
    const plan = fc.items.filter((i) => i.days[0]).map((i) => ({ item_id: i.item_id, item: i.item, unit: i.unit, meal_slot: i.meal_slot, prepare: i.days[0].recommended, expected: i.days[0].predicted }));
    const totals = {};
    for (const p of plan) for (const rcp of q.all('SELECT * FROM recipe_items WHERE item_id = ?', p.item_id)) {
      const k = `${rcp.ingredient}|${rcp.unit}`;
      totals[k] = (totals[k] || 0) + rcp.qty * p.prepare;
    }
    return { date, plan, ingredients: Object.entries(totals).map(([k, qty]) => ({ ingredient: k.split('|')[0], unit: k.split('|')[1], qty: +qty.toFixed(2) })).sort((a, b) => a.ingredient.localeCompare(b.ingredient)),
      items_without_recipe: plan.filter((p) => !q.get('SELECT 1 FROM recipe_items WHERE item_id = ?', p.item_id)).map((p) => p.item) };
  });
  // How much is likely to be left over today, given what was actually prepared
  r.post('/api/provider/today-estimate', P, async ({ user, body }) => {
    const list = Array.isArray(body.entries) ? body.entries : [];
    const fc = await forecastForOrg(user.org_id, 1, today());
    const out = [];
    for (const e of list) {
      const d = v(e, { item_id: ['number', { int: true }], prepared: ['number', { min: 0, max: 1e6 }] });
      const f = fc.items.find((i) => i.item_id === d.item_id)?.days[0];
      if (!f) { out.push({ item_id: d.item_id, status: 'no_forecast' }); continue; }
      const left = Math.max(0, d.prepared - f.predicted);
      const sd = f.sd || Math.max(1, (f.high - f.low) / 2.563);
      const pSurplus = 1 - phi((0.1 * d.prepared - (d.prepared - f.predicted)) / sd); // P(leftover > 10% of prepared)
      out.push({ item_id: d.item_id, item: fc.items.find((i) => i.item_id === d.item_id).item, prepared: d.prepared, expected_demand: f.predicted,
        expected_leftover: Math.round(left), leftover_high: Math.round(Math.max(0, d.prepared - f.low)), chance_of_surplus: +pSurplus.toFixed(2), waste_risk: wasteRisk(d.prepared, f.predicted, sd) });
    }
    return { date: today(), items: out, total_expected_leftover: out.reduce((a, x) => a + (x.expected_leftover || 0), 0) };
  });

  /* ======================= NGO: volunteer live location ======================= */
  r.post('/api/ngo/requests/:id/location', requireRole('ngo'), ({ user, params, body }) => {
    const d = v(body, { lat: ['number', { min: -90, max: 90 }], lng: ['number', { min: -180, max: 180 }] });
    const pr = q.get(`SELECT pr.*, l.org_id AS provider_org FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id
                      WHERE pr.id = ? AND pr.partner_org_id = ? AND pr.status IN ('accepted','picked_up')`, params.id, user.org_id);
    if (!pr) throw bad('Location can be shared only during an active pickup');
    q.run("UPDATE pickup_requests SET vol_lat = ?, vol_lng = ?, vol_loc_at = datetime('now') WHERE id = ?", d.lat, d.lng, pr.id);
    publish({ orgIds: [pr.provider_org] }, { type: 'location', request_id: pr.id, lat: d.lat, lng: d.lng });
    return { ok: true };
  });

  /* ======================= ML: backtesting, adherence, AI status ======================= */
  r.post('/api/ml/backtest', requireAdmin('ml'), async () => backtest());
  r.get('/api/ml/adherence', requireAdmin('ml'), () => {
    // Did kitchens follow the recommended quantity? Compare waste on days they did vs did not.
    const rows = q.all(`SELECT d.org_id, o.name, d.prepared, d.wasted, f.recommended_prep FROM forecasts f
                        JOIN daily_logs d ON d.item_id = f.item_id AND d.log_date = f.target_date
                        JOIN organizations o ON o.id = d.org_id WHERE f.recommended_prep > 0`);
    const agg = { followed: { prepared: 0, wasted: 0, days: 0 }, not_followed: { prepared: 0, wasted: 0, days: 0 } };
    const byOrg = {};
    for (const x of rows) {
      const k = Math.abs(x.prepared - x.recommended_prep) / x.recommended_prep <= 0.1 ? 'followed' : 'not_followed';
      agg[k].prepared += x.prepared; agg[k].wasted += x.wasted; agg[k].days++;
      byOrg[x.org_id] ||= { name: x.name, followed: 0, total: 0 };
      byOrg[x.org_id].total++; if (k === 'followed') byOrg[x.org_id].followed++;
    }
    const rate = (g) => (g.prepared ? g.wasted / g.prepared : null);
    return { followed: { ...agg.followed, waste_rate: rate(agg.followed) }, not_followed: { ...agg.not_followed, waste_rate: rate(agg.not_followed) },
      kitchens: Object.values(byOrg).map((o) => ({ ...o, share: o.total ? o.followed / o.total : null })).sort((a, b) => b.total - a.total) };
  });
  r.get('/api/ml/ai-status', requireAdmin('ml'), async () => ({ ai: await aiLiveStatus(), weather: weatherStatus(), holidays: q.get('SELECT COUNT(*) AS n FROM holidays').n }));
  r.post('/api/ml/weather/refresh', requireAdmin('ml'), async () => ({ result: await refreshWeather(), weather: weatherStatus() }));
}
export { translate };
