// AI Studio API: upload, generate (poster, image, document, deck, PDF, animation, video) and edit by prompt.
// Every edit makes a new version linked to the previous one, so nothing is lost.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { q, audit } from '../db.js';
import { requireRole } from '../lib/auth.js';
import { v } from '../lib/validate.js';
import { bad, notFound, forbidden, HttpError, rateLimit } from '../lib/http.js';
import { config } from '../config.js';
import { callAI } from '../ml/ai-client.js';
import { featureOn } from '../flags.js';
import { getSetting } from '../settings.js';
import { generateImage, generateVideo, llmReady } from '../ai/llm.js';
import { posterSpec, docSpec, animationSpec, pickTemplate, langFromPrompt, parseImageOps, parseVideoOps, editDocSpecOffline, aiImageOps, aiVideoOps, aiDocSpec, aiEditDocSpec, aiPosterSpec } from '../ai/studio.js';
import { editVideo, videoThumb } from '../services/media.js';
import { branding } from './v101.js';

const EXT = { image: 'png', video: 'mp4', animation: 'mp4', docx: 'docx', pptx: 'pptx', pdf: 'pdf', audio: 'mp3' };
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', pdf: 'application/pdf' };
const dir = () => { const d = path.join(config.uploadDir, 'studio'); fs.mkdirSync(d, { recursive: true }); return d; };
const absPath = (rel) => path.join(config.uploadDir, rel.replace(/^uploads\//, ''));

function saveAsset(user, { kind, title, buf, ext, parent = null, prompt = null, engine = 'local', meta = null }) {
  const name = `${crypto.randomBytes(12).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(dir(), name), buf);
  const rel = `uploads/studio/${name}`;
  const { id } = q.run('INSERT INTO studio_assets (user_id, org_id, kind, title, path, mime, size, parent_id, prompt, engine, meta) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    user.id, user.org_id ?? null, kind, String(title).slice(0, 140), rel, MIME[ext] || 'application/octet-stream', buf.length, parent, prompt, engine, meta ? JSON.stringify(meta) : null);
  return getAsset(id);
}
const getAsset = (id) => { const a = q.get('SELECT * FROM studio_assets WHERE id = ?', id); if (a) a.meta = a.meta ? JSON.parse(a.meta) : null; return a; };
function ownAsset(user, id) {
  const a = getAsset(id);
  if (!a) throw notFound('File not found');
  const mine = a.user_id === user.id || (user.org_id && a.org_id === user.org_id) || (user.role === 'admin' && !a.org_id);
  if (!mine) throw notFound('File not found');
  return a;
}
function guard(ctx) {
  requireRole()(ctx);
  if (!featureOn(ctx.user, 'studio')) throw forbidden('AI Studio is turned off');
  if (ctx.user.role === 'admin' && !['super', 'content', 'marketing', 'country_admin'].includes(ctx.user.admin_role || 'super')) throw forbidden('Your admin role does not include this section');
}
function brandLogoB64() {
  const b = branding();
  const p = b.logo ? path.join(config.uploadDir, b.logo.replace(/^uploads\//, '')) : null;
  return p && fs.existsSync(p) ? fs.readFileSync(p).toString('base64') : null;
}
const need = (r, what) => { if (!r) throw new HttpError(503, `The Python AI service is needed for ${what}. Start it with: npm run ai`); return r; };
function dailyLimit(user, kinds, limit) {
  const n = q.get(`SELECT COUNT(*) AS n FROM studio_assets WHERE user_id = ? AND engine NOT IN ('local','upload') AND kind IN (${kinds.map(() => '?').join(',')}) AND created_at >= datetime('now','-1 day')`, user.id, ...kinds).n;
  if (n >= limit) throw new HttpError(429, 'You have reached today\'s limit for AI-generated media. Please try again tomorrow.');
}

export default function (r) {
  r.get('/api/studio/status', guard, () => ({ ai: llmReady(), python: true }));
  r.get('/api/studio/assets', guard, ({ user, query }) => ({
    assets: q.all(`SELECT id, kind, title, path, mime, size, parent_id, prompt, engine, created_at FROM studio_assets
      WHERE ${user.org_id ? 'org_id = ?' : '(user_id = ? AND org_id IS NULL)'} ${query.kind ? 'AND kind = ?' : ''} ORDER BY id DESC LIMIT 200`, user.org_id || user.id, ...(query.kind ? [query.kind] : [])),
  }));
  r.get('/api/studio/assets/:id', guard, ({ user, params }) => {
    const a = ownAsset(user, params.id);
    const versions = []; let cur = a;
    while (cur?.parent_id && versions.length < 30) { cur = getAsset(cur.parent_id); if (cur) versions.push({ id: cur.id, title: cur.title, prompt: cur.prompt, created_at: cur.created_at, path: cur.path }); }
    return { asset: a, versions };
  });
  // DELETE /api/studio/assets/:id → moved to the trash (routes/trash.js)

  // upload a photo, video or music file to work on
  r.post('/api/studio/upload', guard, ({ user, body }) => {
    const d = v(body, { filename: ['string', { min: 3, max: 120 }], data: ['string', { min: 10 }] });
    const ext = d.filename.split('.').pop().toLowerCase();
    const kind = ['png', 'jpg', 'jpeg', 'webp'].includes(ext) ? 'image' : ['mp4', 'mov', 'webm'].includes(ext) ? 'video' : ['mp3', 'm4a', 'wav'].includes(ext) ? 'audio' : null;
    if (!kind) throw bad('Upload a photo (PNG, JPG, WEBP), a video (MP4, MOV, WEBM) or music (MP3, M4A, WAV)');
    const buf = Buffer.from(d.data, 'base64');
    if (buf.length > (kind === 'image' ? 10 : 40) * 1048576) throw bad(kind === 'image' ? 'Images can be up to 10 MB' : 'Videos and music can be up to 40 MB');
    return { asset: saveAsset(user, { kind, title: d.filename, buf, ext: ext === 'jpeg' ? 'jpg' : ext, engine: 'upload' }) };
  });

  // generate something new from a prompt
  r.post('/api/studio/generate', guard, async ({ user, body, lang }) => {
    rateLimit('studio:' + user.id, 12, 60e3);
    const d = v(body, { kind: ['string', { oneOf: ['poster', 'image', 'docx', 'pdf', 'pptx', 'animation', 'video'] }], prompt: ['string', { optional: true, max: 1500, default: '' }],
      template: ['string', { optional: true, max: 30 }], size: ['string', { optional: true, oneOf: ['square', 'portrait', 'story', 'landscape', 'link'] }], background_id: ['number', { optional: true, int: true }] });
    const L = langFromPrompt(d.prompt, lang);
    const tpl = d.template || pickTemplate(d.prompt);
    const logo = brandLogoB64(), brand = branding().brand_color;
    const lim = getSetting('assistant');
    if (d.kind === 'poster') {
      let spec = posterSpec(user, tpl, L, d.prompt), engine = 'local', caption = null;
      if (llmReady() && d.prompt) { try { const ai = await aiPosterSpec(user, d.prompt, L); spec = { ...spec, ...ai, stats: ai.stats?.length ? ai.stats : spec.stats }; caption = ai.caption || null; engine = 'ai'; } catch { /* keep the template */ } }
      const bg = d.background_id ? ownAsset(user, d.background_id) : null;
      const out = need(await callAI('/v1/studio/poster', { ...spec, size: d.size || spec.size || 'square', brand, logo, background: bg?.kind === 'image' ? fs.readFileSync(absPath(bg.path)).toString('base64') : null }, 60000), 'posters');
      return { asset: saveAsset(user, { kind: 'image', title: spec.title, buf: Buffer.from(out.image, 'base64'), ext: 'png', prompt: d.prompt, engine, meta: { poster: spec, size: d.size || 'square', template: tpl, lang: L, caption } }) };
    }
    if (d.kind === 'image') {
      if (!d.prompt) throw bad('Describe the picture you want');
      dailyLimit(user, ['image'], lim.image_per_day);
      const buf = await generateImage(`${d.prompt}. Context: food rescue, community kitchens, India. No text in the image.`);
      return { asset: saveAsset(user, { kind: 'image', title: d.prompt.slice(0, 80), buf, ext: 'png', prompt: d.prompt, engine: 'ai-image' }) };
    }
    if (d.kind === 'video') {
      if (!d.prompt) throw bad('Describe the video you want');
      dailyLimit(user, ['video'], lim.video_per_day);
      const start = d.background_id ? ownAsset(user, d.background_id) : null;
      const buf = await generateVideo(d.prompt, { aspect: d.size === 'story' ? '9:16' : '16:9', imageB64: start?.kind === 'image' ? fs.readFileSync(absPath(start.path)).toString('base64') : null });
      return { asset: saveAsset(user, { kind: 'video', title: d.prompt.slice(0, 80), buf, ext: 'mp4', prompt: d.prompt, engine: 'ai-video' }) };
    }
    if (d.kind === 'animation') {
      const spec = animationSpec(user, L, d.prompt);
      const out = need(await callAI('/v1/studio/animation', { ...spec, size: d.size || 'story', brand, logo, seconds: 8, fps: 30 }, 300000), 'animations');
      return { asset: saveAsset(user, { kind: 'animation', title: spec.title, buf: Buffer.from(out.data, 'base64'), ext: 'mp4', prompt: d.prompt, meta: { animation: spec, size: d.size || 'story', lang: L } }) };
    }
    // documents
    let spec = docSpec(user, tpl, L), engine = 'local';
    if (llmReady() && d.prompt && d.prompt.length > 12) { try { spec = { ...(await aiDocSpec(user, d.prompt, L, d.kind)), meta: { template: tpl, lang: L } }; engine = 'ai'; } catch { /* template */ } }
    spec.brand = brand; spec.logo = logo; spec.meta = { ...(spec.meta || {}), format: d.kind };
    const out = need(await callAI('/v1/studio/document', { format: d.kind, spec }, 120000), 'documents');
    const { logo: _l, ...stored } = spec;
    return { asset: saveAsset(user, { kind: d.kind, title: spec.title || 'Document', buf: Buffer.from(out.data, 'base64'), ext: EXT[d.kind], prompt: d.prompt, engine, meta: { spec: stored } }) };
  });

  // edit an existing file by prompt → new version
  r.post('/api/studio/assets/:id/edit', guard, async ({ user, params, body, lang }) => {
    rateLimit('studio:' + user.id, 12, 60e3);
    const a = ownAsset(user, params.id);
    const d = v(body, { prompt: ['string', { min: 2, max: 1500 }], audio_id: ['number', { optional: true, int: true }] });
    const L = langFromPrompt(d.prompt, lang);
    if (a.kind === 'image') {
      // a poster can be re-rendered with new text; any image can get pixel edits
      let ops = parseImageOps(d.prompt), engine = 'local';
      if (llmReady()) { try { ops = await aiImageOps(d.prompt, L); engine = 'ai'; } catch { /* offline parser */ } }
      if (!ops.length) throw bad('I could not understand the change. Try: "make it brighter", "make it a 9:16 story", "add our logo top right", "write \\"Thank you\\" at the bottom"');
      const out = need(await callAI('/v1/studio/image/edit', { image: fs.readFileSync(absPath(a.path)).toString('base64'), ops, logo: brandLogoB64() }, 60000), 'image editing');
      return { asset: saveAsset(user, { kind: 'image', title: a.title, buf: Buffer.from(out.image, 'base64'), ext: 'png', parent: a.id, prompt: d.prompt, engine, meta: { ...(a.meta || {}), ops } }), ops };
    }
    if (a.kind === 'video' || a.kind === 'animation') {
      let ops = parseVideoOps(d.prompt), engine = 'local';
      if (llmReady()) { try { ops = await aiVideoOps(d.prompt); engine = 'ai'; } catch { /* offline parser */ } }
      if (!ops.length) throw bad('I could not understand the change. Try: "first 15 seconds", "make it a reel", "mute", "add our logo", "write \\"Thank you\\" at the bottom"');
      const audio = d.audio_id ? ownAsset(user, d.audio_id) : null;
      if (ops.some((o) => o.op === 'music') && audio?.kind !== 'audio') throw bad('Choose a music file first (upload an MP3)');
      const logoFile = (() => { const b = branding(); const p = b.logo ? path.join(config.uploadDir, b.logo.replace(/^uploads\//, '')) : null; return p && fs.existsSync(p) ? p : null; })();
      const tmpOut = path.join(dir(), `${crypto.randomBytes(12).toString('hex')}.mp4`);
      const info = await editVideo(absPath(a.path), ops, tmpOut, { logo: logoFile, audioFile: audio ? absPath(audio.path) : null });
      const buf = fs.readFileSync(tmpOut); fs.unlinkSync(tmpOut);
      return { asset: saveAsset(user, { kind: a.kind, title: a.title, buf, ext: 'mp4', parent: a.id, prompt: d.prompt, engine, meta: { ...(a.meta || {}), ops, duration: info.duration } }), ops };
    }
    if (['docx', 'pptx', 'pdf'].includes(a.kind)) {
      const spec0 = a.meta?.spec; if (!spec0) throw bad('This file was uploaded, not made in the Studio, so it cannot be edited by prompt');
      let spec = editDocSpecOffline(spec0, d.prompt, user, L), engine = 'local';
      if (llmReady()) { try { spec = { ...(await aiEditDocSpec(spec0, d.prompt)), meta: spec0.meta }; engine = 'ai'; } catch { /* offline */ } }
      const fmt = /\b(pdf)\b/i.test(d.prompt) ? 'pdf' : /\b(word|docx)\b/i.test(d.prompt) ? 'docx' : /\b(ppt|pptx|slides?)\b/i.test(d.prompt) && a.kind !== 'pptx' ? 'pptx' : a.kind;
      const out = need(await callAI('/v1/studio/document', { format: fmt, spec: { ...spec, logo: brandLogoB64(), brand: spec.brand || branding().brand_color, meta: { ...(spec.meta || {}), format: fmt } } }, 120000), 'documents');
      return { asset: saveAsset(user, { kind: fmt, title: spec.title || a.title, buf: Buffer.from(out.data, 'base64'), ext: EXT[fmt], parent: a.id, prompt: d.prompt, engine, meta: { spec: { ...spec, meta: { ...(spec.meta || {}), format: fmt } } } }) };
    }
    throw bad('This type of file cannot be edited by prompt');
  });

  // read the text on a label / bill (expiry date etc.)
  r.post('/api/studio/ocr', requireRole(), async ({ user, body }) => {
    let data = body.data ? String(body.data).replace(/^data:[^,]+,/, '') : null;
    if (!data && body.asset_id) { const a = ownAsset(user, body.asset_id); if (a.kind !== 'image') throw bad('Choose an image'); data = fs.readFileSync(absPath(a.path)).toString('base64'); }
    if (!data) throw bad('Send a photo');
    return need(await callAI('/v1/studio/ocr', { image: data, lang: 'eng+hin' }, 60000), 'reading text from photos');
  });
  r.post('/api/studio/assets/:id/thumbnail', guard, async ({ user, params }) => {
    const a = ownAsset(user, params.id);
    if (!['video', 'animation'].includes(a.kind)) throw bad('Only videos have thumbnails');
    const name = `${crypto.randomBytes(12).toString('hex')}.jpg`;
    await videoThumb(absPath(a.path), path.join(dir(), name));
    return { path: `uploads/studio/${name}` };
  });
  void audit;
}
