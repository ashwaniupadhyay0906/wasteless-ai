// Website content management (CMS) + file uploads
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { q, tx, audit } from '../db.js';
import { requireAdmin, requireRole, adminCan } from '../lib/auth.js';
import { v } from '../lib/validate.js';
import { bad, notFound, forbidden } from '../lib/http.js';
import { config } from '../config.js';
import { DEFAULT_CONTENT, DEFAULT_CONTENT_I18N } from '../bootstrap.js';
import { CONTENT_I18N } from '../content-i18n.js';
import { currentRelease } from './releases.js';

const KEYS = Object.keys(DEFAULT_CONTENT);
const guard = requireAdmin('cms');

// lang 'en' → base content; 'hi' / 'hinglish' → that version where it exists, else English
// Translations only replace text: images, switches, numbers and links always come from the English version
const NON_TEXT = new Set(['image', 'link_panel', 'enabled', 'slide_seconds', 'show_forecast_card', 'show_stats', 'email', 'phone', 'link', 'cta_primary_link', 'cta_secondary_link', 'icon']);
function overlay(base, tr) {
  if (tr === undefined || tr === null) return base;
  if (Array.isArray(base)) {
    if (!Array.isArray(tr) || !tr.length) return base;
    if (base.every((x) => typeof x === 'string')) return tr.filter((x) => typeof x === 'string' && x.trim()).length ? tr : base;
    return base.map((b, i) => overlay(b, tr[i]));
  }
  if (base && typeof base === 'object') {
    const out = { ...base };
    for (const k of Object.keys(base)) if (!NON_TEXT.has(k) && tr[k] !== undefined) out[k] = overlay(base[k], tr[k]);
    return out;
  }
  return typeof base === 'string' && typeof tr === 'string' && tr.trim() ? tr : base;
}
// v1.07: landing sections that can be switched off, reordered and styled from the admin panel
export const SECTIONS = ['hero', 'how', 'features', 'insights', 'impact', 'live', 'tryai', 'orgs', 'stories', 'about', 'faq', 'contact', 'cta'];
const BACKGROUNDS = ['auto', 'plain', 'alt', 'glow'];
const ALIGNS = ['left', 'center'];
export function normalizeLayout(v) {
  const def = DEFAULT_CONTENT.layout;
  const order = (Array.isArray(v?.order) ? v.order : []).filter((k, i, a) => SECTIONS.includes(k) && a.indexOf(k) === i && k !== 'hero');
  for (const k of def.order) if (k !== 'hero' && !order.includes(k)) order.push(k);
  const sections = {};
  for (const k of SECTIONS) {
    const d = def.sections[k], x = v?.sections?.[k] || {};
    sections[k] = { enabled: k === 'hero' ? true : x.enabled !== undefined ? !!x.enabled : d.enabled,
      background: BACKGROUNDS.includes(x.background) ? x.background : d.background, align: ALIGNS.includes(x.align) ? x.align : d.align };
  }
  return { order: ['hero', ...order], sections };
}
// stored values are completed with fields added in later versions, so older databases keep working
const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
function withDefaults(k, val) {
  if (k === 'layout') return normalizeLayout(val);
  const def = DEFAULT_CONTENT[k];
  return isObj(def) && isObj(val) ? { ...def, ...val } : val ?? def;
}
function trWithDefaults(k, lang, val) {
  const def = CONTENT_I18N[lang]?.[k];
  return isObj(def) && isObj(val) ? { ...def, ...val } : val ?? def;
}
const rowsOf = (table) => Object.fromEntries(q.all(`SELECT key, value FROM ${table}`).map((r) => [r.key, JSON.parse(r.value)]));
// preview = true: drafts are shown instead of the published text (only for content managers)
export function content(lang = 'en', { preview = false } = {}) {
  const rows = rowsOf('site_content');
  if (preview) Object.assign(rows, rowsOf('site_drafts'));
  const out = {};
  for (const k of KEYS) {
    const base = withDefaults(k, rows[k]);
    const tr = lang !== 'en' ? trWithDefaults(k, lang, rows[`${k}:${lang}`]) : undefined;
    out[k] = tr ? overlay(base, tr) : base;
  }
  return out;
}

// v1.07: links in buttons — a section on the page, a page of this site, an https address, or a sign-in / sign-up action
const LINK_WORDS = ['signup', 'login', 'donate'];
export const validLink = (s) => s === '' || LINK_WORDS.includes(s) || /^#[a-z][a-z0-9-]{0,30}$/.test(s) || /^\/[\w\-./?=&#%]{0,200}$/.test(s) || /^https:\/\/[^\s"'<>]{3,300}$/.test(s);
const LINK_FIELDS = ['link', 'cta_primary_link', 'cta_secondary_link'];
function checkContent(key, value) {
  if (value === null || typeof value !== 'object') throw bad('Content must be an object');
  const json = JSON.stringify(value);
  if (json.length > 30000) throw bad('This section is too long');
  const def = DEFAULT_CONTENT[key];
  if (!Array.isArray(def)) for (const k of Object.keys(value)) if (!(k in def)) throw bad(`Unknown field "${k}"`);
  for (const img of json.match(/"image":"[^"]*"/g) || []) {
    if (!validImage(img.slice(9, -1))) throw bad('Images must be bundled assets or uploaded files');
  }
  for (const f of LINK_FIELDS) if (value[f] !== undefined && (typeof value[f] !== 'string' || !validLink(value[f].trim()))) throw bad('A button link must be a section (#how), a page (/donate), an https:// address, or signup / login', { [f]: 'invalid' });
  if (key === 'hero' && value.slide_seconds !== undefined && !(Number(value.slide_seconds) >= 2 && Number(value.slide_seconds) <= 30)) throw bad('Seconds per slide must be between 2 and 30');
  for (const icon of json.match(/"icon":"[^"]*"/g) || []) if (icon.length - 9 > 12) throw bad('An icon is one symbol or emoji');
  if (key === 'layout') {
    if (!Array.isArray(value.order) || !isObj(value.sections)) throw bad('Layout needs an order and sections');
    for (const k of value.order) if (!SECTIONS.includes(k)) throw bad(`Unknown section "${k}"`);
    return JSON.stringify(normalizeLayout(value));
  }
  return json;
}

// publishing keeps a history so an earlier version can be brought back
function publish(storeKey, json, userId) {
  if (!q.get('SELECT id FROM site_revisions WHERE key = ? LIMIT 1', storeKey)) {
    const before = q.get('SELECT value FROM site_content WHERE key = ?', storeKey);
    q.run('INSERT INTO site_revisions (key, value, published_by, published_at) VALUES (?,?,NULL,?)', storeKey, before?.value ?? null, '1970-01-01 00:00:00');
  }
  q.run(`INSERT INTO site_content (key, value, updated_by) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value,
         updated_by = excluded.updated_by, updated_at = datetime('now')`, storeKey, json, userId);
  q.run('INSERT INTO site_revisions (key, value, published_by) VALUES (?,?,?)', storeKey, json, userId);
  // keep the last 30 versions of each section
  q.run('DELETE FROM site_revisions WHERE key = ? AND id NOT IN (SELECT id FROM site_revisions WHERE key = ? ORDER BY id DESC LIMIT 30)', storeKey, storeKey);
  q.run('DELETE FROM site_drafts WHERE key = ?', storeKey);
}
const keyOf = (key, lang) => (lang === 'en' ? key : `${key}:${lang}`);
const langOfBody = (b) => (LANGS.includes(b?.lang) ? b.lang : 'en');
const LANGS = ['en', 'hi', 'hinglish'];
const pick = (row, lang, field) => { if (lang === 'en' || !row.i18n) return row[field]; try { const t = JSON.parse(row.i18n)[lang]; return (typeof t === 'object' ? t?.[field] : t) || row[field]; } catch { return row[field]; } };

// image: either a bundled asset or an uploaded file
const validImage = (s) => typeof s === 'string' && (/^assets\/[\w.-]+\.(webp|png|jpe?g)$/.test(s) || /^uploads\/[a-f0-9]{24}\.(webp|png|jpe?g)$/.test(s));

const SIGNATURES = [
  { mime: 'image/png', ext: 'png', test: (b) => b[0] === 0x89 && b.slice(1, 4).toString() === 'PNG' },
  { mime: 'image/jpeg', ext: 'jpg', test: (b) => b[0] === 0xff && b[1] === 0xd8 },
  { mime: 'image/webp', ext: 'webp', test: (b) => b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP' },
  { mime: 'application/pdf', ext: 'pdf', test: (b) => b.slice(0, 5).toString() === '%PDF-' },
];

export function saveUpload({ filename, data, purpose, userId }) {
  const m = String(data || '').match(/^(?:data:[\w/+.-]+;base64,)?([A-Za-z0-9+/=\s]+)$/);
  if (!m) throw bad('File data is missing or invalid');
  const buf = Buffer.from(m[1], 'base64');
  if (!buf.length) throw bad('File is empty');
  if (buf.length > 3 * 1024 * 1024) throw bad('File is larger than 3 MB');
  const sig = SIGNATURES.find((s) => s.test(buf));
  if (!sig) throw bad('Only PNG, JPG, WEBP images (or PDF documents) are allowed');
  if (sig.ext === 'pdf' && purpose !== 'document') throw bad('PDF files are only allowed for documents');
  const dir = purpose === 'document' ? config.documentDir : config.uploadDir;
  fs.mkdirSync(dir, { recursive: true });
  const name = crypto.randomBytes(12).toString('hex') + '.' + sig.ext;
  fs.writeFileSync(path.join(dir, name), buf);
  const rel = (purpose === 'document' ? 'documents/' : 'uploads/') + name;
  const { id } = q.run('INSERT INTO media (filename, path, mime, size, purpose, uploaded_by) VALUES (?,?,?,?,?,?)',
    String(filename || name).slice(0, 120), rel, sig.mime, buf.length, purpose, userId);
  return { id, path: rel, mime: sig.mime, size: buf.length };
}

export default function (r) {
  // ---- public: everything the landing page needs in one call
  r.get('/api/public/site', ({ query, lang, user, res }) => {
    const l = LANGS.includes(query.lang) ? query.lang : lang;
    // ?preview=1 shows unpublished drafts, only to a signed-in content manager
    const preview = query.preview === '1' && adminCan(user, 'cms');
    if (preview) res.setHeader('Cache-Control', 'no-store');
    return {
      lang: l, content: content(l, { preview }), preview,
      slides: q.all('SELECT id, image, caption, alt, focus, i18n FROM slides WHERE active = 1 ORDER BY sort_order, id').map((s) => ({ id: s.id, image: s.image, caption: pick(s, l, 'caption'), alt: s.alt || '', focus: s.focus || 'center' })),
      faqs: q.all('SELECT id, question, answer, i18n FROM faqs WHERE active = 1 ORDER BY sort_order, id').map((f) => ({ id: f.id, question: pick(f, l, 'question'), answer: pick(f, l, 'answer') })),
      version: currentRelease(),
    };
  });

  // ---- uploads (admin: site images; provider/NGO managers: verification documents)
  r.post('/api/media', requireRole(), ({ user, body, ip }) => {
    const purpose = body.purpose === 'document' ? 'document' : 'site';
    if (purpose === 'site' && !adminCan(user, 'cms')) throw forbidden('Only content managers can upload website images');
    if (purpose === 'document' && user.role === 'admin') throw bad('Documents are uploaded by organisations');
    const m = saveUpload({ filename: body.filename, data: body.data, purpose, userId: user.id });
    audit(user.id, 'upload', 'media', m.id, { purpose, size: m.size }, ip);
    return m;
  });

  // ---- admin CMS
  r.get('/api/admin/cms', guard, ({ query }) => ({
    lang: LANGS.includes(query.lang) ? query.lang : 'en',
    content: Object.fromEntries(KEYS.map((k) => {
      const l = LANGS.includes(query.lang) ? query.lang : 'en';
      const row = q.get('SELECT value FROM site_content WHERE key = ?', keyOf(k, l));
      return [k, row ? (l === 'en' ? withDefaults(k, JSON.parse(row.value)) : trWithDefaults(k, l, JSON.parse(row.value))) : l === 'en' ? withDefaults(k) : null];
    })),
    // v1.07: unpublished drafts of this language, and which sections (in any language) have one
    drafts: Object.fromEntries(KEYS.map((k) => {
      const l = LANGS.includes(query.lang) ? query.lang : 'en';
      const row = q.get('SELECT value, updated_at FROM site_drafts WHERE key = ?', keyOf(k, l));
      return row ? [k, { value: JSON.parse(row.value), updated_at: row.updated_at }] : null;
    }).filter(Boolean)),
    draft_keys: q.all('SELECT key FROM site_drafts').map((x) => x.key),
    sections: SECTIONS,
    english: content('en'), defaults: DEFAULT_CONTENT,
    slides: q.all('SELECT * FROM slides ORDER BY sort_order, id'),
    faqs: q.all('SELECT * FROM faqs ORDER BY sort_order, id'),
    media: q.all("SELECT * FROM media WHERE purpose = 'site' ORDER BY id DESC LIMIT 100"),
  }));

  // save: { value, lang, draft: true } keeps it as a draft; without draft it is published at once (as before v1.07)
  r.patch('/api/admin/cms/:key', guard, ({ user, params, body, ip }) => {
    if (!KEYS.includes(params.key)) throw notFound('Unknown content section');
    const storeKey = keyOf(params.key, langOfBody(body));
    const json = checkContent(params.key, body.value);
    if (body.draft) {
      q.run(`INSERT INTO site_drafts (key, value, updated_by) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value,
             updated_by = excluded.updated_by, updated_at = datetime('now')`, storeKey, json, user.id);
      audit(user.id, 'cms_draft', 'site_content', null, { key: storeKey }, ip);
      return { ok: true, status: 'draft' };
    }
    tx(() => publish(storeKey, json, user.id));
    audit(user.id, 'cms_update', 'site_content', null, { key: storeKey }, ip);
    return { ok: true, status: 'published' };
  });
  // publish the saved draft of one section
  r.post('/api/admin/cms/:key/publish', guard, ({ user, params, body, ip }) => {
    if (!KEYS.includes(params.key)) throw notFound('Unknown content section');
    const storeKey = keyOf(params.key, langOfBody(body));
    const d = q.get('SELECT value FROM site_drafts WHERE key = ?', storeKey);
    if (!d) throw bad('There is no draft to publish');
    tx(() => publish(storeKey, checkContent(params.key, JSON.parse(d.value)), user.id));
    audit(user.id, 'cms_publish', 'site_content', null, { key: storeKey }, ip);
    return { ok: true };
  });
  // publish every draft at once (all sections, all languages)
  r.post('/api/admin/cms-publish-all', guard, ({ user, ip }) => {
    const drafts = q.all('SELECT key, value FROM site_drafts');
    if (!drafts.length) throw bad('There are no drafts to publish');
    tx(() => { for (const d of drafts) { const base = d.key.split(':')[0]; if (KEYS.includes(base)) publish(d.key, checkContent(base, JSON.parse(d.value)), user.id); } });
    audit(user.id, 'cms_publish', 'site_content', null, { keys: drafts.map((d) => d.key) }, ip);
    return { ok: true, published: drafts.length };
  });
  r.post('/api/admin/cms/:key/discard', guard, ({ user, params, body, ip }) => {
    const storeKey = keyOf(params.key, langOfBody(body));
    const n = q.run('DELETE FROM site_drafts WHERE key = ?', storeKey).changes;
    if (!n) throw bad('There is no draft to discard');
    audit(user.id, 'cms_discard', 'site_content', null, { key: storeKey }, ip);
    return { ok: true };
  });
  // history of published versions; restoring puts that version back as a draft to check and publish
  r.get('/api/admin/cms/:key/revisions', guard, ({ params, query }) => {
    if (!KEYS.includes(params.key)) throw notFound('Unknown content section');
    return { revisions: q.all(`SELECT r.id, r.published_at, r.value IS NULL AS is_default, u.name AS published_by FROM site_revisions r
      LEFT JOIN users u ON u.id = r.published_by WHERE r.key = ? ORDER BY r.id DESC LIMIT 30`, keyOf(params.key, langOfBody(query))) };
  });
  r.post('/api/admin/cms/:key/restore', guard, ({ user, params, body, ip }) => {
    if (!KEYS.includes(params.key)) throw notFound('Unknown content section');
    const l = langOfBody(body), storeKey = keyOf(params.key, l);
    const rev = q.get('SELECT * FROM site_revisions WHERE id = ? AND key = ?', Number(body.revision_id), storeKey);
    if (!rev) throw notFound('Version not found');
    const value = rev.value ?? JSON.stringify(l === 'en' ? DEFAULT_CONTENT[params.key] : DEFAULT_CONTENT_I18N[l]?.[params.key] ?? {});
    q.run(`INSERT INTO site_drafts (key, value, updated_by) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value,
           updated_by = excluded.updated_by, updated_at = datetime('now')`, storeKey, value, user.id);
    audit(user.id, 'cms_restore', 'site_content', null, { key: storeKey, revision: rev.id }, ip);
    return { ok: true, status: 'draft' };
  });

  r.post('/api/admin/cms/:key/reset', guard, ({ user, params, body, ip }) => {
    if (!KEYS.includes(params.key)) throw notFound('Unknown content section');
    const l = LANGS.includes(body?.lang) ? body.lang : 'en';
    const key = l === 'en' ? params.key : `${params.key}:${l}`;
    const def = l === 'en' ? DEFAULT_CONTENT[params.key] : DEFAULT_CONTENT_I18N[l]?.[params.key];
    tx(() => {
      if (def) publish(key, JSON.stringify(def), user.id);
      else { q.run('DELETE FROM site_content WHERE key = ?', key); q.run('DELETE FROM site_drafts WHERE key = ?', key); }
    });
    audit(user.id, 'cms_reset', 'site_content', null, { key: params.key }, ip);
    return { ok: true };
  });

  // slides
  r.post('/api/admin/slides', guard, ({ user, body, ip }) => {
    const d = v(body, { image: ['string', { max: 200 }], caption: ['string', { optional: true, max: 160, default: '' }], alt: ['string', { optional: true, max: 200, default: '' }] });
    if (!validImage(d.image)) throw bad('Choose an uploaded or bundled image', { image: 'invalid' });
    const max = q.get('SELECT COALESCE(MAX(sort_order), -1) AS m FROM slides').m;
    const { id } = q.run('INSERT INTO slides (image, caption, alt, sort_order) VALUES (?,?,?,?)', d.image, d.caption, d.alt, max + 1);
    audit(user.id, 'slide_create', 'slide', id, null, ip);
    return { id };
  });
  r.patch('/api/admin/slides/:id', guard, ({ params, body }) => {
    const s = q.get('SELECT * FROM slides WHERE id = ?', params.id);
    if (!s) throw notFound('Slide not found');
    const d = v(body, { caption: ['string', { optional: true, max: 160 }], active: ['bool', { optional: true }], image: ['string', { optional: true, max: 200 }],
      caption_hi: ['string', { optional: true, max: 160 }], caption_hinglish: ['string', { optional: true, max: 160 }],
      alt: ['string', { optional: true, max: 200 }], focus: ['string', { optional: true, oneOf: ['center', 'left', 'right', 'top', 'bottom'] }] });
    if (d.image && !validImage(d.image)) throw bad('Invalid image');
    if (d.alt !== undefined || d.focus !== undefined) q.run('UPDATE slides SET alt = ?, focus = ? WHERE id = ?', d.alt ?? s.alt ?? '', d.focus ?? s.focus ?? 'center', s.id);
    const tr = JSON.parse(s.i18n || '{}');
    if (d.caption_hi !== undefined) tr.hi = d.caption_hi;
    if (d.caption_hinglish !== undefined) tr.hinglish = d.caption_hinglish;
    q.run('UPDATE slides SET caption = ?, active = ?, image = ?, i18n = ? WHERE id = ?', d.caption ?? s.caption, d.active ?? s.active, d.image ?? s.image, JSON.stringify(tr), s.id);
    return { ok: true };
  });
  // DELETE /api/admin/slides/:id → moved to the trash (routes/trash.js)

  // v1.09: remove text from a slide photo. The AI service suggests boxes (OCR) and fills the boxes the admin
  // confirms (OpenCV inpainting). The first edit keeps the original path, so "Restore original" always works.
  const slideFile = (p) => (p.startsWith('assets/') ? path.join(config.root, 'public', 'assets', path.basename(p)) : path.join(config.uploadDir, path.basename(p)));
  const slideB64 = (s) => {
    if (!validImage(s.image)) throw bad('This slide image cannot be edited');
    try { return fs.readFileSync(slideFile(s.image)).toString('base64'); } catch { throw notFound('The image file is missing'); }
  };
  const aiImage = async (route, body) => {
    if (!config.aiServiceUrl || config.aiServiceUrl === 'off') throw bad('The AI service is off. Start it with  npm start  (see Admin → Overview → Setup checklist).');
    let res;
    try { res = await fetch(config.aiServiceUrl + route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(120e3) }); }
    catch { throw bad('The AI service is not running. Start it with  npm start  (see Admin → Overview → Setup checklist).'); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw bad(data.error || 'The AI service could not process this image');
    return data;
  };
  const slideOf = (id) => { const s = q.get('SELECT * FROM slides WHERE id = ?', id); if (!s) throw notFound('Slide not found'); return s; };
  const boxList = (b) => {
    if (!Array.isArray(b) || !b.length || b.length > 60) throw bad('Mark between 1 and 60 areas');
    return b.map((x) => {
      const o = Object.fromEntries(['x', 'y', 'w', 'h'].map((k) => [k, Number(x?.[k])]));
      if (Object.values(o).some((n) => !Number.isFinite(n) || n < 0 || n > 1) || o.w <= 0 || o.h <= 0) throw bad('Invalid area');
      return o;
    });
  };
  r.post('/api/admin/slides/:id/text-boxes', guard, async ({ params }) => {
    const s = slideOf(params.id);
    const d = await aiImage('/v1/image/text-boxes', { image: slideB64(s) });
    return { boxes: d.boxes };
  });
  r.post('/api/admin/slides/:id/remove-text', guard, async ({ user, params, body, ip }) => {
    const s = slideOf(params.id);
    const boxes = boxList(body.boxes);
    const d = await aiImage('/v1/image/remove-text', { image: slideB64(s), boxes });
    if (!body.save) return { preview: 'data:image/webp;base64,' + d.image, covered: d.covered };
    const up = saveUpload({ filename: `slide-${s.id}-clean.webp`, data: d.image, purpose: 'site', userId: user.id });
    q.run('UPDATE slides SET image = ?, original_image = COALESCE(original_image, ?) WHERE id = ?', up.path, s.image, s.id);
    audit(user.id, 'slide_remove_text', 'slide', s.id, { areas: boxes.length }, ip);
    return { ok: true, image: up.path };
  });
  r.post('/api/admin/slides/:id/restore-image', guard, ({ user, params, ip }) => {
    const s = slideOf(params.id);
    if (!s.original_image) throw bad('This slide has not been edited');
    q.run('UPDATE slides SET image = original_image, original_image = NULL WHERE id = ?', s.id);
    audit(user.id, 'slide_restore_image', 'slide', s.id, null, ip);
    return { ok: true };
  });
  r.post('/api/admin/slides/reorder', guard, ({ body }) => {
    if (!Array.isArray(body.ids)) throw bad('ids required');
    tx(() => body.ids.forEach((id, i) => q.run('UPDATE slides SET sort_order = ? WHERE id = ?', i, Number(id))));
    return { ok: true };
  });

  // FAQs
  r.post('/api/admin/faqs', guard, ({ body }) => {
    const d = v(body, { question: ['string', { min: 5, max: 200 }], answer: ['string', { min: 5, max: 1500 }] });
    const max = q.get('SELECT COALESCE(MAX(sort_order), -1) AS m FROM faqs').m;
    return { id: q.run('INSERT INTO faqs (question, answer, sort_order) VALUES (?,?,?)', d.question, d.answer, max + 1).id };
  });
  r.patch('/api/admin/faqs/:id', guard, ({ params, body }) => {
    const f = q.get('SELECT * FROM faqs WHERE id = ?', params.id);
    if (!f) throw notFound('FAQ not found');
    const d = v(body, { question: ['string', { optional: true, min: 5, max: 200 }], answer: ['string', { optional: true, min: 5, max: 1500 }], active: ['bool', { optional: true }],
      lang: ['string', { optional: true, oneOf: ['en', 'hi', 'hinglish'], default: 'en' }] });
    if (d.lang !== 'en') {
      const tr = JSON.parse(f.i18n || '{}');
      tr[d.lang] = { question: d.question ?? tr[d.lang]?.question ?? '', answer: d.answer ?? tr[d.lang]?.answer ?? '' };
      q.run('UPDATE faqs SET i18n = ?, active = COALESCE(?, active) WHERE id = ?', JSON.stringify(tr), d.active ?? null, f.id);
      return { ok: true };
    }
    q.run('UPDATE faqs SET question = ?, answer = ?, active = ? WHERE id = ?', d.question ?? f.question, d.answer ?? f.answer, d.active ?? f.active, f.id);
    return { ok: true };
  });
  // DELETE /api/admin/faqs/:id → moved to the trash (routes/trash.js)
  r.post('/api/admin/faqs/reorder', guard, ({ body }) => {
    if (!Array.isArray(body.ids)) throw bad('ids required');
    tx(() => body.ids.forEach((id, i) => q.run('UPDATE faqs SET sort_order = ? WHERE id = ?', i, Number(id))));
    return { ok: true };
  });

  // DELETE /api/admin/media/:id → moved to the trash (routes/trash.js)
}
