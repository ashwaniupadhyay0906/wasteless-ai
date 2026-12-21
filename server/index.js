// WasteLess AI — HTTP server (REST API + static frontend + WebSocket live updates)
import http from 'node:http';
import path from 'node:path';
import { config } from './config.js';
import { q } from './db.js';
import './bootstrap.js';
import { Router, HttpError, readJson, send, serveStatic, securityHeaders } from './lib/http.js';
import { resolveUser, checkCsrf, clientIp } from './lib/auth.js';
import { translate, langOf } from './i18n.js';
import { refreshAllForecasts, autoRetrainCheck } from './ml/service.js';
import { refreshWeather } from './services/weather.js';
import { cascadeNotifications, expireListings } from './services/jobs.js';
import { attachLive } from './live.js';
import { recordError } from './lib/errors.js';
import { setRouter } from './internal.js';
import { metricsEnd } from './services/monitor.js';
import './services/channels.js';
import authRoutes from './routes/auth.js';
import publicRoutes from './routes/public.js';
import commonRoutes from './routes/common.js';
import cmsRoutes from './routes/cms.js';
import releaseRoutes from './routes/releases.js';
import providerRoutes from './routes/provider.js';
import ngoRoutes from './routes/ngo.js';
import adminRoutes, { RAW } from './routes/admin.js';
import mlRoutes from './routes/ml.js';
import v101Routes from './routes/v101.js';
import geoRoutes from './routes/geo.js';
import assistantRoutes, { pruneChats } from './routes/assistant.js';
import studioRoutes from './routes/studio.js';
import socialRoutes, { publishDuePosts } from './routes/social.js';
import impactRoutes, { expireDonorOffers } from './routes/impact.js';
import integrationRoutes, { openApi, expireSubscriptions } from './routes/integrations.js';
import opsRoutes, { backupJob } from './routes/ops.js';
import trashRoutes from './routes/trash.js';
import v111Routes from './routes/v111.js';
import v114Routes, { weeklyReports, documentExpiryJob } from './routes/v114.js';
import v119Routes from './routes/v119.js';
import v121Routes, { sendDueAnnouncements } from './routes/v121.js';
import v122Routes from './routes/v122.js';
import { recordJob, sampleHost } from './lib/jobs.js';
import { purgeExpired } from './lib/trash.js';
import { weeklyCoach } from './ml/advanced.js';
import { getBlob, setBlob } from './config-store.js';

const router = new Router();
[trashRoutes, authRoutes, publicRoutes, commonRoutes, cmsRoutes, releaseRoutes, providerRoutes, ngoRoutes, adminRoutes, mlRoutes, v101Routes,
  geoRoutes, assistantRoutes, studioRoutes, socialRoutes, impactRoutes, integrationRoutes, opsRoutes, v111Routes, v114Routes, v119Routes, v121Routes, v122Routes].forEach((register) => register(router));
router.get('/api/openapi.json', () => openApi(router));
const publicDir = path.join(config.root, 'public');

// Volunteer logins see only their own panel (plus account basics)
const VOLUNTEER_OK = [/^\/api\/(volunteer|auth|notifications|assistant|me|push|help|public|geo)\b/, /^\/api\/ngo\/requests\/\d+\/location$/, /^\/api\/requests\/\d+\/track$/, /^\/api\/ngo\/volunteers\/\d+\/certificate$/, /^\/api\/ngo\/route-plan$/];

// Short public pages that are not part of the React app
const PAGES = { '/verify': 'verify.html', '/rsvp': 'rsvp.html', '/donate': 'donate.html', '/api-docs': 'api-docs.html', '/transparency': 'transparency.html', '/admin': 'admin.html' };
function specialPath(req, res, pathname) {
  const m = /^\/r\/([A-Z0-9]{5,10})$/i.exec(pathname);
  if (m) { // tracked short link → count the click, add UTM tags, redirect
    const l = q.get('SELECT * FROM tracked_links WHERE code = ?', m[1].toUpperCase());
    if (!l) { res.writeHead(302, { Location: '/' }); res.end(); return true; }
    q.run('UPDATE tracked_links SET clicks = clicks + 1 WHERE id = ?', l.id);
    const u = new URL(l.target, 'http://x');
    if (l.source) u.searchParams.set('utm_source', l.source); if (l.medium) u.searchParams.set('utm_medium', l.medium); if (l.campaign) u.searchParams.set('utm_campaign', l.campaign);
    u.searchParams.set('wl', l.code);
    res.writeHead(302, { Location: u.pathname + u.search + u.hash, 'Cache-Control': 'no-store' }); res.end(); return true;
  }
  if (pathname === '/.well-known/assetlinks.json') { // Android TWA (set ANDROID_PACKAGE and ANDROID_SHA256)
    const pkg = process.env.ANDROID_PACKAGE, fp = process.env.ANDROID_SHA256;
    res.writeHead(pkg && fp ? 200 : 404, { 'Content-Type': 'application/json' });
    res.end(pkg && fp ? JSON.stringify([{ relation: ['delegate_permission/common.handle_all_urls'], target: { namespace: 'android_app', package_name: pkg, sha256_cert_fingerprints: fp.split(',') } }]) : '[]'); return true;
  }
  if (PAGES[pathname]) { req.url = '/' + PAGES[pathname] + (req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : ''); return false; }
  return false;
}
setRouter(router);

// Translate user-facing text in a response (message, error, field details)
function localise(lang, data) {
  if (lang === 'en' || !data || typeof data !== 'object') return data;
  const out = { ...data };
  for (const k of ['message', 'error']) if (typeof out[k] === 'string') out[k] = translate(lang, out[k]);
  if (out.details && typeof out.details === 'object') out.details = Object.fromEntries(Object.entries(out.details).map(([k, val]) => [k, typeof val === 'string' ? translate(lang, val) : val]));
  return out;
}

export const server = http.createServer(async (req, res) => {
  securityHeaders(res, config.isProd);
  const url = new URL(req.url, 'http://localhost');
  if (!url.pathname.startsWith('/api/')) { if (specialPath(req, res, url.pathname)) return; return serveStatic(req, res, publicDir, config.isProd, config.uploadDir); }

  const started = Date.now();
  const t0 = process.hrtime.bigint();
  let lang = 'en';
  try {
    const m = router.match(req.method, url.pathname);
    if (!m) throw new HttpError(404, 'API route not found');
    const auth = resolveUser(req);
    lang = langOf(req, auth.user);
    const ctx = {
      req, res, params: m.params, query: Object.fromEntries(url.searchParams), lang,
      body: await readJson(req, /^\/api\/(studio\/(upload|ocr)|provider\/import)/.test(url.pathname) ? 60e6 : 8e6), user: auth.user, via: auth.via, session: auth.session, apiKey: auth.apiKey, ip: clientIp(req),
    };
    if (ctx.user) checkCsrf(ctx);
    if (ctx.user?.org_role === 'volunteer' && !VOLUNTEER_OK.some((re) => re.test(url.pathname))) throw new HttpError(403, 'Volunteer accounts can use only the volunteer panel');
    let out;
    for (const h of m.route.handlers) out = await h(ctx);
    if (out === RAW) return;
    send(res, 200, localise(lang, out ?? { ok: true }));
  } catch (e) {
    const status = e.status || (e.code === 'ERR_SQLITE_ERROR' && /UNIQUE/.test(e.message) ? 409 : 500);
    if (status >= 500) { console.error(e); recordError(req.method, url.pathname, e); }
    send(res, status, localise(lang, { error: status >= 500 ? 'Something went wrong on the server' : e.message, details: e.details }));
  } finally {
    metricsEnd(req.method, url.pathname, res.statusCode, t0);
    if (!config.isProd && !config.quiet) console.log(`${req.method} ${url.pathname} ${res.statusCode} ${Date.now() - started}ms`);
  }
});

const safe = (name, fn) => async () => { const t0 = Date.now(); try { await fn(); recordJob(name, true, Date.now() - t0); } catch (e) { console.error(name, e.message); recordError('JOB', name, e); recordJob(name, false, Date.now() - t0, e.message); } };

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  attachLive(server);
  expireListings();
  safe('forecast-refresh', refreshAllForecasts)();
  safe('weather', refreshWeather)();
  setInterval(() => { expireListings(); safe('cascade', cascadeNotifications)(); }, 60e3).unref();
  setInterval(safe('forecast-refresh', async () => { await refreshWeather(); await refreshAllForecasts(); await autoRetrainCheck(); }), 6 * 3600e3).unref();
  setInterval(() => q.run("DELETE FROM sessions WHERE expires_at <= datetime('now')"), 3600e3).unref();
  setInterval(safe('trash-cleanup', purgeExpired), 3600e3).unref(); // trash older than 30 days is deleted for good
  // v1.02 jobs: scheduled social posts, donor offers, backups, subscriptions, Monday coach
  setInterval(safe('social-publish', publishDuePosts), 60e3).unref();
  setInterval(() => { expireDonorOffers(); }, 5 * 60e3).unref();
  // v1.21: host samples for Monitoring, scheduled announcements
  sampleHost(); setInterval(() => { try { sampleHost(); } catch { /* sampling is best-effort */ } }, 60e3).unref();
  setInterval(safe('announcements', sendDueAnnouncements), 60e3).unref();
  setInterval(safe('chat-retention', pruneChats), 6 * 3600e3).unref(); // v1.22: admin's chat retention setting
  setInterval(safe('hourly', async () => {
    await backupJob(); expireSubscriptions();
    const now = new Date(), wk = now.toISOString().slice(0, 10);
    if (now.getDay() === 1 && now.getHours() >= 8 && getBlob('coach_last') !== wk) { setBlob('coach_last', wk); weeklyCoach(); }
    await weeklyReports(); // v1.14: weekly email for kitchens that switched it on (Monday after 8:00)
    if (getBlob('docexp_last') !== wk + now.getDate()) { setBlob('docexp_last', wk + now.getDate()); documentExpiryJob(); }
  }), 15 * 60e3).unref();
  server.listen(config.port, () => {
    const admins = q.get("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").n;
    console.log(`\n  WasteLess AI running at http://localhost:${config.port}`);
    if (!admins) console.log('  No admin account yet — run:  npm run create-admin\n');
    // v1.06: the Python AI service starts together with the website
    import('./ai-launcher.js').then((m) => m.startAI()).catch((e) => console.error('AI service:', e.message));
  });
}
