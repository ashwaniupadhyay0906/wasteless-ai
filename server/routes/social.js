// Social media & advertising: connect accounts, write posts (with AI captions), schedule and publish
// to many platforms at once, track clicks and registrations, and run paid ads (Meta Marketing API).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { q, audit, notify } from '../db.js';
import { requireAdmin, requireRole, adminCan } from '../lib/auth.js';
import { v } from '../lib/validate.js';
import { bad, notFound, HttpError } from '../lib/http.js';
import { encrypt, decrypt, randomCode } from '../lib/secrets.js';
import { cfg, getBlob, setBlob } from '../config-store.js';
import { config } from '../config.js';
import { getSetting } from '../settings.js';
import { PLATFORMS, OAUTH, discoverMeta, discoverLinkedIn, refreshGoogle, createMetaCampaign, setMetaStatus, metaInsights } from '../social/platforms.js';
import { llmReady, llmJson } from '../ai/llm.js';
import { facts, L } from '../ai/studio.js';
import { RAW } from './admin.js';

const A = requireAdmin('social');
const base = () => (config.publicUrl || '').replace(/\/$/, '');
const accountOut = (a) => ({ id: a.id, platform: a.platform, name: a.name, external_id: a.external_id, city_id: a.city_id, status: a.status, created_at: a.created_at, has_token: !!a.token_enc });

export function makeLink(target, { source, medium = 'social', campaign = null, orgId = null } = {}) {
  const code = randomCode(7);
  q.run('INSERT INTO tracked_links (code, target, source, medium, campaign, org_id) VALUES (?,?,?,?,?,?)', code, target, source ?? null, medium, campaign, orgId);
  return { code, url: `${base()}/r/${code}` };
}

async function tokenFor(acc) {
  let token = decrypt(acc.token_enc);
  if (acc.platform === 'youtube') {
    const extra = acc.extra ? JSON.parse(acc.extra) : {};
    const rt = decrypt(extra.refresh_enc);
    if (rt) { try { token = await refreshGoogle(rt); } catch { /* use the stored token */ } }
  }
  return token;
}

export async function publishPost(post) {
  const ids = JSON.parse(post.account_ids || '[]');
  const asset = post.asset_id ? q.get('SELECT * FROM studio_assets WHERE id = ?', post.asset_id) : null;
  const link = post.link_code ? `${base()}/r/${post.link_code}` : null;
  const kind = asset ? (asset.kind === 'image' ? 'image' : ['video', 'animation'].includes(asset.kind) ? 'video' : null) : null;
  const results = post.results ? JSON.parse(post.results) : {};
  q.run("UPDATE social_posts SET status = 'publishing' WHERE id = ?", post.id);
  for (const id of ids) {
    if (results[id]?.ok) continue;
    const acc = q.get('SELECT * FROM social_accounts WHERE id = ?', id);
    if (!acc) { results[id] = { ok: false, error: 'account removed' }; continue; }
    const P = PLATFORMS[acc.platform];
    try {
      if (kind && !P.media.includes(kind)) throw new Error(`${P.label} does not accept this type of media`);
      if (!kind && !P.media.includes(null)) throw new Error(`${P.label} needs a picture or a video`);
      if (kind && !base().startsWith('https://') && ['instagram', 'threads', 'pinterest', 'facebook'].includes(acc.platform)) throw new Error('Set PUBLIC_URL to your https:// address so the platform can download the media');
      const r = await P.publish({ ...acc, token: await tokenFor(acc) }, { caption: post.caption, title: post.title, link, kind, mediaUrl: asset ? `${base()}/${asset.path}` : null, mediaPath: asset ? path.join(config.uploadDir, asset.path.replace(/^uploads\//, '')) : null });
      results[id] = { ok: true, platform: acc.platform, name: acc.name, id: r.id, url: r.url, at: new Date().toISOString() };
    } catch (e) { results[id] = { ok: false, platform: acc.platform, name: acc.name, error: e.message }; }
  }
  const okN = Object.values(results).filter((x) => x.ok).length;
  const status = okN === ids.length ? 'published' : okN ? 'partly_published' : 'failed';
  q.run('UPDATE social_posts SET status = ?, results = ? WHERE id = ?', status, JSON.stringify(results), post.id);
  if (status !== 'published' && post.created_by) notify({ userId: post.created_by, kind: 'social', message: `Social post "${(post.title || post.caption).slice(0, 40)}" could not be published everywhere — open Social media to see why.` });
  return { status, results };
}
export async function publishDuePosts() {
  for (const p of q.all("SELECT * FROM social_posts WHERE status = 'scheduled' AND scheduled_at <= datetime('now') LIMIT 10")) await publishPost(p);
}

export default function (r) {
  r.get('/api/social/platforms', A, () => ({
    platforms: Object.entries(PLATFORMS).map(([k, p]) => ({ key: k, label: p.label, needs: p.needs, media: p.media })),
    oauth: Object.fromEntries(Object.entries(OAUTH).map(([k, o]) => [k, !!(cfg(o.cfg).client_id && cfg(o.cfg).client_secret)])),
    public_url: base(), https: base().startsWith('https://'),
  }));
  r.get('/api/social/accounts', A, () => ({ accounts: q.all('SELECT * FROM social_accounts ORDER BY platform, name').map(accountOut) }));
  r.post('/api/social/accounts', A, ({ user, body, ip }) => {
    const d = v(body, { platform: ['string', { oneOf: Object.keys(PLATFORMS) }], name: ['string', { min: 2, max: 80 }], external_id: ['string', { optional: true, max: 120 }],
      token: ['string', { optional: true, max: 4000 }], city_id: ['number', { optional: true, int: true }] });
    if (d.platform !== 'telegram' && !d.token) throw bad('Paste the access token, or use “Connect with login”', { token: 'required' });
    if (['facebook', 'instagram', 'threads', 'linkedin', 'telegram', 'pinterest'].includes(d.platform) && !d.external_id) throw bad('This platform needs the page / account / channel ID', { external_id: 'required' });
    const { id } = q.run('INSERT INTO social_accounts (platform, name, external_id, token_enc, city_id, connected_by) VALUES (?,?,?,?,?,?)', d.platform, d.name, d.external_id ?? null, encrypt(d.token), d.city_id ?? null, user.id);
    audit(user.id, 'social_connect', 'social_account', id, { platform: d.platform }, ip);
    return { id };
  });
  r.delete('/api/social/accounts/:id', A, ({ user, params, ip }) => { q.run('DELETE FROM social_accounts WHERE id = ?', params.id); audit(user.id, 'social_disconnect', 'social_account', +params.id, null, ip); return { ok: true }; });
  r.post('/api/social/accounts/:id/test', A, async ({ params }) => {
    const acc = q.get('SELECT * FROM social_accounts WHERE id = ?', params.id); if (!acc) throw notFound('Account not found');
    const token = await tokenFor(acc);
    const checks = {
      facebook: () => fetch(`https://graph.facebook.com/v21.0/${acc.external_id}?fields=name&access_token=${encodeURIComponent(token)}`),
      instagram: () => fetch(`https://graph.facebook.com/v21.0/${acc.external_id}?fields=username&access_token=${encodeURIComponent(token)}`),
      threads: () => fetch(`https://graph.threads.net/v1.0/me?access_token=${encodeURIComponent(token)}`),
      linkedin: () => fetch('https://api.linkedin.com/v2/userinfo', { headers: { Authorization: `Bearer ${token}` } }),
      youtube: () => fetch('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true', { headers: { Authorization: `Bearer ${token}` } }),
      x: () => fetch('https://api.x.com/2/users/me', { headers: { Authorization: `Bearer ${token}` } }),
      telegram: () => fetch(`https://api.telegram.org/bot${token || cfg('telegram').bot_token}/getChat?chat_id=${encodeURIComponent(acc.external_id)}`),
      pinterest: () => fetch('https://api.pinterest.com/v5/user_account', { headers: { Authorization: `Bearer ${token}` } }),
    };
    try { const res = await checks[acc.platform](); const ok = res.ok; q.run('UPDATE social_accounts SET status = ? WHERE id = ?', ok ? 'connected' : 'error', acc.id); return { ok, status: res.status }; }
    catch (e) { q.run("UPDATE social_accounts SET status = 'error' WHERE id = ?", acc.id); return { ok: false, error: e.message }; }
  });

  // ---- OAuth "connect with login"
  r.get('/api/social/oauth/:provider/start', A, ({ user, params }) => {
    const o = OAUTH[params.provider]; if (!o) throw notFound('Unknown platform');
    const c = cfg(o.cfg); if (!c.client_id) throw bad('Add the app ID and secret for this platform in Integrations first');
    if (!base()) throw bad('Set PUBLIC_URL first — the platform sends you back to it after login');
    const state = crypto.randomBytes(16).toString('hex'), verifier = crypto.randomBytes(32).toString('base64url');
    const pending = getBlob('oauth_pending', {});
    for (const [k, x] of Object.entries(pending)) if (Date.now() - x.at > 15 * 60e3) delete pending[k];
    pending[state] = { user: user.id, provider: params.provider, verifier, at: Date.now() }; setBlob('oauth_pending', pending);
    const u = new URL(o.auth);
    u.search = new URLSearchParams({ client_id: c.client_id, redirect_uri: `${base()}/api/social/oauth/${params.provider}/callback`, response_type: 'code', scope: o.scope, state, ...(o.extra || {}),
      ...(o.pkce ? { code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' } : {}) }).toString();
    return { url: u.toString() };
  });
  r.get('/api/social/oauth/:provider/callback', async ({ params, query, res }) => {
    const pending = getBlob('oauth_pending', {}); const st = pending[query.state];
    const home = st && q.get('SELECT role FROM users WHERE id = ?', st.user)?.role === 'admin' ? '/console' : '/app'; // v1.18
    const done = (msg) => { res.writeHead(302, { Location: `${home}#social?oauth=${encodeURIComponent(msg)}` }); res.end(); return RAW; };
    if (!st || st.provider !== params.provider) return done('expired');
    delete pending[query.state]; setBlob('oauth_pending', pending);
    if (query.error || !query.code) return done('cancelled');
    const o = OAUTH[params.provider], c = cfg(o.cfg), redirect = `${base()}/api/social/oauth/${params.provider}/callback`;
    try {
      const body = new URLSearchParams({ grant_type: 'authorization_code', code: query.code, redirect_uri: redirect, ...(o.basic ? {} : { client_id: c.client_id, client_secret: c.client_secret }), ...(o.pkce ? { code_verifier: st.verifier } : {}) });
      const tr = await fetch(o.token, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(o.basic || o.pkce ? { Authorization: 'Basic ' + Buffer.from(`${c.client_id}:${c.client_secret}`).toString('base64') } : {}) }, body });
      const tok = await tr.json(); if (!tok.access_token) throw new Error(tok.error_description || tok.error?.message || 'no token');
      let found = [];
      if (params.provider === 'meta') {
        // exchange for a long-lived user token; page tokens derived from it do not expire
        const ll = await (await fetch(`https://graph.facebook.com/v21.0/oauth/access_token?grant_type=fb_exchange_token&client_id=${c.client_id}&client_secret=${c.client_secret}&fb_exchange_token=${tok.access_token}`)).json();
        found = await discoverMeta(ll.access_token || tok.access_token);
        setBlob('meta_user_token', { enc: encrypt(ll.access_token || tok.access_token) });
      } else if (params.provider === 'linkedin') found = await discoverLinkedIn(tok.access_token);
      else if (params.provider === 'google') found = [{ platform: 'youtube', name: 'YouTube', external_id: null, token: tok.access_token, refresh: tok.refresh_token }];
      else if (params.provider === 'x') found = [{ platform: 'x', name: 'X', external_id: null, token: tok.access_token }];
      else if (params.provider === 'pinterest') found = [{ platform: 'pinterest', name: 'Pinterest', external_id: '', token: tok.access_token }];
      for (const a of found) {
        q.run('INSERT INTO social_accounts (platform, name, external_id, token_enc, extra, connected_by) VALUES (?,?,?,?,?,?)', a.platform, a.name, a.external_id, encrypt(a.token), a.refresh ? JSON.stringify({ refresh_enc: encrypt(a.refresh) }) : null, st.user);
      }
      audit(st.user, 'social_oauth', 'social_account', null, { provider: params.provider, accounts: found.length });
      return done(`connected:${found.length}`);
    } catch (e) { return done('error:' + e.message.slice(0, 80)); }
  });

  // ---- captions
  r.post('/api/social/caption', A, async ({ user, body, lang }) => {
    const d = v(body, { topic: ['string', { optional: true, max: 500, default: '' }], platform: ['string', { optional: true, max: 20 }], asset_id: ['number', { optional: true, int: true }] });
    const a = d.asset_id ? q.get('SELECT meta FROM studio_assets WHERE id = ?', d.asset_id) : null;
    const pre = a?.meta ? JSON.parse(a.meta).caption : null;
    if (pre && !d.topic) return { caption: pre };
    const f = facts(user);
    if (llmReady()) {
      try {
        const r2 = await llmJson(`You write social media posts for WasteLess AI (food waste prediction and redistribution). Use only these real figures: ${JSON.stringify({ meals: f.meals, meals_30: f.meals_30, rescues: f.rescues, people: f.people, cities: f.cities })}. Write in ${lang === 'hi' ? 'Hindi' : lang === 'hinglish' ? 'Hinglish' : 'English'}. ${d.platform === 'x' ? 'Max 240 characters.' : d.platform === 'linkedin' ? 'Professional tone, 2 short paragraphs.' : 'Warm tone, short.'} Add 3-5 hashtags. Return {"caption":""}`, d.topic || 'This month\'s impact');
        return { caption: r2.caption };
      } catch { /* template below */ }
    }
    return { caption: `${L(lang, '{n} meals reached people this month', { n: f.meals_30.toLocaleString('en-IN') })} 🙏\n${L(lang, 'Kitchens that share surplus food and NGOs that deliver it make this possible.')}\n#ZeroHunger #SaveFood #FoodWaste #WasteLessAI` };
  });

  // ---- posts
  r.get('/api/social/posts', A, () => ({
    posts: q.all(`SELECT p.*, u.name AS author, a.path AS asset_path, a.kind AS asset_kind, l.clicks, l.registrations FROM social_posts p
      LEFT JOIN users u ON u.id = p.created_by LEFT JOIN studio_assets a ON a.id = p.asset_id LEFT JOIN tracked_links l ON l.code = p.link_code ORDER BY p.id DESC LIMIT 200`)
      .map((p) => ({ ...p, account_ids: JSON.parse(p.account_ids), results: p.results ? JSON.parse(p.results) : null })),
  }));
  r.post('/api/social/posts', A, async ({ user, body, ip }) => {
    const d = v(body, { caption: ['string', { min: 3, max: 3000 }], title: ['string', { optional: true, max: 100 }], asset_id: ['number', { optional: true, int: true }],
      scheduled_at: ['string', { optional: true, datetime: true }], link_target: ['string', { optional: true, max: 300 }], publish_now: ['bool', { optional: true, default: 0 }], draft: ['bool', { optional: true, default: 0 }] });
    const ids = Array.isArray(body.account_ids) ? body.account_ids.map(Number).filter((x) => q.get('SELECT id FROM social_accounts WHERE id = ?', x)) : [];
    if (!ids.length && !d.draft) throw bad('Choose at least one account', { account_ids: 'required' });
    const today = q.get("SELECT COUNT(*) AS n FROM social_posts WHERE created_at >= datetime('now','-1 day')").n;
    if (today >= getSetting('social').max_posts_per_day) throw new HttpError(429, 'Daily post limit reached (Platform settings → Social). This protects your accounts from being marked as spam.');
    const link = d.link_target !== '' ? makeLink(d.link_target || '/', { source: 'social', campaign: (d.title || 'post').slice(0, 40) }) : null;
    const approver = adminCan(user, 'settings') || user.admin_role === 'marketing';
    const status = d.draft ? 'draft' : getSetting('social').require_approval && !approver ? 'pending_approval' : 'scheduled';
    const when = d.publish_now || !d.scheduled_at ? new Date().toISOString() : d.scheduled_at;
    const { id } = q.run('INSERT INTO social_posts (created_by, title, caption, asset_id, account_ids, link_code, scheduled_at, status, approved_by) VALUES (?,?,?,?,?,?,?,?,?)',
      user.id, d.title ?? null, d.caption, d.asset_id ?? null, JSON.stringify(ids), link?.code ?? null, new Date(when).toISOString().replace('T', ' ').slice(0, 19), status, status === 'scheduled' ? user.id : null);
    audit(user.id, 'social_post', 'social_post', id, { status, accounts: ids.length }, ip);
    if (status === 'pending_approval') for (const a of q.all("SELECT id FROM users WHERE role = 'admin' AND status = 'active' AND (admin_role IN ('super','marketing') OR admin_role IS NULL)")) notify({ userId: a.id, kind: 'social', message: 'A social media post is waiting for approval.' });
    let result = null;
    if (status === 'scheduled' && (d.publish_now || !d.scheduled_at)) result = await publishPost(q.get('SELECT * FROM social_posts WHERE id = ?', id));
    return { id, status: result?.status || status, results: result?.results || null, link: link?.url || null };
  });
  r.patch('/api/social/posts/:id', A, async ({ user, params, body, ip }) => {
    const p = q.get('SELECT * FROM social_posts WHERE id = ?', params.id); if (!p) throw notFound('Post not found');
    if (body.action === 'approve') {
      if (!(adminCan(user, 'settings') || user.admin_role === 'marketing')) throw new HttpError(403, 'Only a super admin or marketing admin can approve posts');
      q.run("UPDATE social_posts SET status = 'scheduled', approved_by = ? WHERE id = ?", user.id, p.id);
      audit(user.id, 'social_approve', 'social_post', p.id, null, ip);
      if (p.scheduled_at <= new Date().toISOString().replace('T', ' ').slice(0, 19)) return publishPost(q.get('SELECT * FROM social_posts WHERE id = ?', p.id));
      return { status: 'scheduled' };
    }
    if (body.action === 'retry') return publishPost(p);
    if (body.action === 'reject') { q.run("UPDATE social_posts SET status = 'draft' WHERE id = ?", p.id); return { status: 'draft' }; }
    throw bad('Unknown action');
  });
  // DELETE /api/social/posts/:id → moved to the trash (routes/trash.js)
  r.post('/api/social/posts/:id/metrics', A, async ({ params }) => {
    const p = q.get('SELECT * FROM social_posts WHERE id = ?', params.id); if (!p) throw notFound('Post not found');
    const results = p.results ? JSON.parse(p.results) : {};
    for (const [accId, res] of Object.entries(results)) {
      if (!res.ok || !res.id) continue;
      const acc = q.get('SELECT * FROM social_accounts WHERE id = ?', accId); const P = acc && PLATFORMS[acc.platform];
      if (!P?.metrics) continue;
      try { res.metrics = await P.metrics({ ...acc, token: await tokenFor(acc) }, res.id); res.metrics_at = new Date().toISOString(); } catch (e) { res.metrics_error = e.message; }
    }
    q.run('UPDATE social_posts SET results = ? WHERE id = ?', JSON.stringify(results), p.id);
    return { results, link: p.link_code ? q.get('SELECT clicks, registrations FROM tracked_links WHERE code = ?', p.link_code) : null };
  });

  // ---- tracked links
  r.get('/api/social/links', A, () => ({ links: q.all("SELECT l.*, o.name AS org_name FROM tracked_links l LEFT JOIN organizations o ON o.id = l.org_id ORDER BY l.id DESC LIMIT 300"), base: base() }));
  r.post('/api/social/links', A, ({ body }) => {
    const d = v(body, { target: ['string', { min: 1, max: 300 }], source: ['string', { max: 40 }], campaign: ['string', { optional: true, max: 60 }] });
    return makeLink(d.target, { source: d.source, medium: 'manual', campaign: d.campaign });
  });

  // ---- referral link for every organisation
  r.get('/api/referral', requireRole('provider', 'ngo'), ({ user }) => {
    let code = user.referral_code;
    if (!code) { code = randomCode(6); q.run('UPDATE organizations SET referral_code = ? WHERE id = ?', code, user.org_id); }
    let l = q.get("SELECT * FROM tracked_links WHERE org_id = ? AND source = 'referral'", user.org_id);
    if (!l) { makeLink(`/?ref=${code}`, { source: 'referral', medium: 'invite', orgId: user.org_id }); l = q.get("SELECT * FROM tracked_links WHERE org_id = ? AND source = 'referral'", user.org_id); }
    return { code, url: `${base()}/r/${l.code}`, clicks: l.clicks, joined: q.get('SELECT COUNT(*) AS n FROM organizations WHERE referred_by = ?', user.org_id).n };
  });

  // ---- paid ads
  r.get('/api/social/ads', A, () => ({ ads: q.all('SELECT a.*, l.clicks AS link_clicks, l.registrations FROM ad_campaigns a LEFT JOIN tracked_links l ON l.code = a.link_code ORDER BY a.id DESC').map((a) => ({ ...a, targeting: a.targeting ? JSON.parse(a.targeting) : {}, metrics: a.metrics ? JSON.parse(a.metrics) : null, external_ids: a.external_ids ? JSON.parse(a.external_ids) : null })),
    meta_ready: !!(cfg('oauth_meta').ad_account_id && getBlob('meta_user_token')), google_ready: !!cfg('oauth_google').ads_developer_token, linkedin_ready: !!cfg('oauth_linkedin').ad_account_id }));
  r.post('/api/social/ads', A, ({ user, body, ip }) => {
    const d = v(body, { platform: ['string', { oneOf: ['meta', 'google', 'linkedin'] }], name: ['string', { min: 3, max: 80 }], daily_budget: ['number', { min: 1, max: 1e7 }],
      currency: ['string', { optional: true, min: 3, max: 3, default: 'INR' }], start_date: ['string', { optional: true, date: true }], end_date: ['string', { optional: true, date: true }],
      post_id: ['number', { optional: true, int: true }], link_target: ['string', { optional: true, max: 300, default: '/' }] });
    const t = body.targeting || {};
    const targeting = { countries: (t.countries || []).slice(0, 10), cities: (t.cities || []).slice(0, 20), radius_km: Math.min(80, +t.radius_km || 15), age_min: Math.max(18, +t.age_min || 18), age_max: Math.min(65, +t.age_max || 65), interests: (t.interests || []).slice(0, 10), text: String(t.text || '').slice(0, 300) };
    const link = makeLink(d.link_target, { source: d.platform + '_ads', medium: 'paid', campaign: d.name });
    const { id } = q.run('INSERT INTO ad_campaigns (platform, name, daily_budget, currency, start_date, end_date, targeting, post_id, link_code, created_by) VALUES (?,?,?,?,?,?,?,?,?,?)',
      d.platform, d.name, d.daily_budget, d.currency.toUpperCase(), d.start_date ?? null, d.end_date ?? null, JSON.stringify(targeting), d.post_id ?? null, link.code, user.id);
    audit(user.id, 'ad_create', 'ad_campaign', id, { platform: d.platform, budget: d.daily_budget }, ip);
    return { id };
  });
  r.post('/api/social/ads/:id/:action', A, async ({ user, params, ip }) => {
    const a = q.get('SELECT * FROM ad_campaigns WHERE id = ?', params.id); if (!a) throw notFound('Campaign not found');
    const ids = a.external_ids ? JSON.parse(a.external_ids) : null;
    if (a.platform !== 'meta') {
      if (params.action === 'launch') throw bad('Google and LinkedIn campaigns are prepared here; open the platform\'s ads manager to launch them (their APIs need extra approval). Use the brief and tracking link shown.');
      throw bad('Unknown action');
    }
    const c = cfg('oauth_meta'), ut = decrypt(getBlob('meta_user_token')?.enc);
    if (!c.ad_account_id || !ut) throw bad('Connect Facebook with login and add your ad account ID in Integrations first');
    if (params.action === 'launch') {
      const post = a.post_id ? q.get('SELECT p.*, s.path FROM social_posts p LEFT JOIN studio_assets s ON s.id = p.asset_id WHERE p.id = ?', a.post_id) : null;
      const page = q.get("SELECT * FROM social_accounts WHERE platform = 'facebook' ORDER BY id LIMIT 1");
      if (!page) throw bad('Connect a Facebook Page first');
      try {
        const out = ids || await createMetaCampaign({ adAccountId: c.ad_account_id, token: ut, pageId: page.external_id, name: a.name, dailyBudget: a.daily_budget, currency: a.currency, startDate: a.start_date, endDate: a.end_date,
          targeting: JSON.parse(a.targeting || '{}'), message: post?.caption || a.name, link: `${base()}/r/${a.link_code}`, imageUrl: post?.path ? `${base()}/${post.path}` : null });
        await setMetaStatus(ut, out, 'ACTIVE');
        q.run("UPDATE ad_campaigns SET status = 'active', external_ids = ?, error = NULL WHERE id = ?", JSON.stringify(out), a.id);
        audit(user.id, 'ad_launch', 'ad_campaign', a.id, out, ip);
        return { status: 'active' };
      } catch (e) { q.run("UPDATE ad_campaigns SET status = 'failed', error = ? WHERE id = ?", e.message, a.id); throw bad('Meta rejected the campaign: ' + e.message); }
    }
    if (params.action === 'pause') { if (ids) await setMetaStatus(ut, ids, 'PAUSED'); q.run("UPDATE ad_campaigns SET status = 'paused' WHERE id = ?", a.id); return { status: 'paused' }; }
    if (params.action === 'metrics') { if (!ids) throw bad('This campaign has not been launched'); const m = await metaInsights(ut, ids.campaign_id); q.run('UPDATE ad_campaigns SET metrics = ? WHERE id = ?', JSON.stringify({ ...m, at: new Date().toISOString() }), a.id); return { metrics: m }; }
    throw bad('Unknown action');
  });
}
