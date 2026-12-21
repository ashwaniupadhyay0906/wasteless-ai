// v1.02 social-impact features: transparency, leaderboard & badges, donors (homes / weddings / langars),
// hostel "kal khaunga" RSVP, community fridges, hunger hotspots, emergency mode, zero-waste chain,
// receipts (80G), sponsors, recalls, volunteers (logins, hours, certificates), route planning,
// live tracking with ETA, delivery proof, food safety score, containers, inspector views, nutrition.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { q, tx, audit, notify } from '../db.js';
import { requireRole, requireManager, requireAdmin, adminCan, scopeSql, inScope, hashPassword, passwordProblem } from '../lib/auth.js';
import { v, today, addDays, haversineKm, toSqlTime, sqlTimeMs } from '../lib/validate.js';
import { bad, notFound, forbidden, rateLimit, HttpError } from '../lib/http.js';
import { randomCode, randomDigits, sha256 } from '../lib/secrets.js';
import { config } from '../config.js';
import { getSetting } from '../settings.js';
import { maxRadius } from '../lib/matching.js';
import { appendLedger, verifyChain, verifyHash } from '../services/ledger.js';
import { fireWebhooks } from '../services/webhooks.js';
import { sendSms } from '../services/channels.js';
import { callAI } from '../ml/ai-client.js';
import { specToPdf } from '../lib/pdf.js';
import { qrMatrix } from '../../web/src/lib/qr.js';
import { L } from '../ai/studio.js';
import { RAW } from './admin.js';
import { featureOn } from '../flags.js';

const base = () => (config.publicUrl || '').replace(/\/$/, '');
const imp = () => getSetting('impact');
const NGO = requireRole('ngo'), PROV = requireRole('provider'), MEMBER = requireRole('provider', 'ngo');
const feature = (k) => (ctx) => { if (ctx.user && !featureOn(ctx.user, k)) throw forbidden('This feature is turned off'); };
const privDir = (sub) => { const d = path.join(config.documentDir, sub); fs.mkdirSync(d, { recursive: true }); return d; };

// ---------- helpers shared with other routes
export function saveProofPhoto(dataUrl, requestId) {
  const m = /^data:image\/(jpeg|jpg|png|webp);base64,(.+)$/.exec(String(dataUrl));
  if (!m) throw bad('The photo must be a JPEG, PNG or WebP image', { photo: 'invalid' });
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 4e6) throw bad('Photo is too large (max 4 MB)', { photo: 'too large' });
  const name = `${requestId}-${crypto.randomBytes(6).toString('hex')}.${m[1] === 'jpg' ? 'jpeg' : m[1]}`;
  fs.writeFileSync(path.join(privDir('proof'), name), buf);
  return name;
}

// A PDF from a {title, subtitle, sections} spec: the Python service draws Hindi correctly; without it an English PDF is made here.
export async function makePdf(specFor, lang) {
  const out = await callAI('/v1/studio/document', { format: 'pdf', spec: specFor(lang) }, 60000);
  if (out?.data) return Buffer.from(out.data, 'base64');
  return specToPdf(specFor('en'));
}
const sendPdf = (res, buf, name) => { res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${name}"`, 'Content-Length': buf.length, 'Cache-Control': 'private, no-store' }); res.end(buf); return RAW; };

function totals(where = '1=1', params = []) {
  const d = q.get(`SELECT COUNT(*) AS rescues, COALESCE(SUM(pr.meals_delivered),0) AS meals FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id JOIN organizations o ON o.id = l.org_id WHERE pr.status = 'delivered' AND ${where}`, ...params);
  const donors = q.get(`SELECT COUNT(*) AS n, COALESCE(SUM(meals_delivered),0) AS meals FROM donor_offers WHERE status = 'collected'`);
  const people = q.get(`SELECT COALESCE(SUM(di.people_served),0) AS n FROM distributions di JOIN pickup_requests pr ON pr.id = di.request_id JOIN surplus_listings l ON l.id = pr.listing_id JOIN organizations o ON o.id = l.org_id WHERE ${where}`, ...params).n;
  const s = imp(), meals = d.meals + (where === '1=1' ? donors.meals : 0), kg = meals * s.meal_kg;
  return { rescues: d.rescues + (where === '1=1' ? donors.n : 0), meals, people, food_kg: Math.round(kg), co2_kg: Math.round(kg * s.co2_per_kg), water_l: Math.round(kg * s.water_l_per_kg) };
}

// Badges are earned from real records only
export function badgesFor(orgId) {
  const o = q.get('SELECT id, kind FROM organizations WHERE id = ?', orgId); if (!o) return [];
  const col = o.kind === 'provider' ? 'l.org_id' : 'pr.partner_org_id';
  const t = q.get(`SELECT COUNT(*) AS n, COALESCE(SUM(pr.meals_delivered),0) AS meals, COUNT(DISTINCT date(pr.delivered_at)) AS days FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id WHERE pr.status = 'delivered' AND ${col} = ?`, orgId);
  const recentDays = q.all(`SELECT DISTINCT date(pr.delivered_at) AS d FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id WHERE pr.status = 'delivered' AND ${col} = ? AND pr.delivered_at >= date('now','-60 day') ORDER BY d`, orgId).map((r) => r.d);
  let streak = 0, best = 0, prev = null;
  for (const d of recentDays) { streak = prev && addDays(prev, 1) === d ? streak + 1 : 1; best = Math.max(best, streak); prev = d; }
  const out = [];
  const add = (key, label, earned, progress = null) => out.push({ key, label, earned: !!earned, progress });
  add('first_rescue', 'First rescue', t.n >= 1, Math.min(1, t.n));
  add('meals_100', '100 meals', t.meals >= 100, Math.min(1, t.meals / 100));
  add('meals_1000', '1,000 meals', t.meals >= 1000, Math.min(1, t.meals / 1000));
  add('meals_10000', '10,000 meals', t.meals >= 10000, Math.min(1, t.meals / 10000));
  add('streak_7', '7-day streak', best >= 7, Math.min(1, best / 7));
  if (o.kind === 'provider') {
    const s = safetyScore(orgId);
    add('safety_star', 'Food safety star', s.score !== null && s.score >= 90 && s.checks >= 10, s.score === null ? 0 : Math.min(1, s.score / 90));
    const w = q.get("SELECT SUM(prepared) AS p, SUM(wasted) AS w FROM daily_logs WHERE org_id = ? AND log_date >= date('now','-30 day')", orgId);
    const wp = q.get("SELECT SUM(prepared) AS p, SUM(wasted) AS w FROM daily_logs WHERE org_id = ? AND log_date >= date('now','-60 day') AND log_date < date('now','-30 day')", orgId);
    add('waste_cutter', 'Waste cut by 20%', w.p && wp.p && w.w / w.p <= 0.8 * (wp.w / wp.p), null);
  } else {
    const fast = q.get("SELECT AVG((julianday(delivered_at) - julianday(accepted_at)) * 24) AS h, COUNT(*) AS n FROM pickup_requests WHERE partner_org_id = ? AND status = 'delivered' AND accepted_at IS NOT NULL", orgId);
    add('quick_responder', 'Delivers within 2 hours', fast.n >= 5 && fast.h <= 2, null);
    add('proof_pro', 'Photo proof on 10 deliveries', q.get("SELECT COUNT(*) AS n FROM pickup_requests WHERE partner_org_id = ? AND proof_photo IS NOT NULL", orgId).n >= 10, null);
  }
  return out;
}

// Food safety score 0–100 from parts that have data; parts without data are left out (not guessed)
export function safetyScore(orgId) {
  const parts = [];
  const c = q.get(`SELECT COUNT(*) AS n, SUM(sc.condition_ok AND sc.packaging_ok AND sc.temperature_ok) AS ok FROM safety_checks sc JOIN pickup_requests pr ON pr.id = sc.request_id JOIN surplus_listings l ON l.id = pr.listing_id WHERE l.org_id = ?`, orgId);
  if (c.n) parts.push({ key: 'checks', label: 'Pickup checks passed', weight: 40, value: c.ok / c.n });
  const comp = q.get("SELECT COUNT(*) AS n FROM complaints WHERE against_org_id = ? AND kind = 'food_safety' AND created_at >= date('now','-180 day')", orgId).n;
  if (c.n) parts.push({ key: 'complaints', label: 'No food-safety complaints (6 months)', weight: 20, value: Math.max(0, 1 - comp * 0.25) });
  const r = q.get('SELECT AVG(rt.rating) AS a, COUNT(*) AS n FROM ratings rt JOIN pickup_requests pr ON pr.id = rt.request_id JOIN surplus_listings l ON l.id = pr.listing_id WHERE l.org_id = ?', orgId);
  if (r.n) parts.push({ key: 'ratings', label: 'Partner ratings', weight: 20, value: r.a / 5 });
  const t = q.get(`SELECT COUNT(*) AS n, SUM(CASE WHEN (d.min_c IS NULL OR r.value >= d.min_c) AND (d.max_c IS NULL OR r.value <= d.max_c) THEN 1 ELSE 0 END) AS ok FROM iot_readings r JOIN iot_devices d ON d.id = r.device_id WHERE d.org_id = ? AND d.kind = 'temperature' AND r.created_at >= date('now','-30 day')`, orgId);
  if (t.n) parts.push({ key: 'temperature', label: 'Storage temperature in range', weight: 10, value: t.ok / t.n });
  const docs = q.get("SELECT COUNT(*) AS n, SUM(status = 'approved') AS ok FROM org_documents WHERE org_id = ?", orgId);
  parts.push({ key: 'documents', label: 'Licence verified', weight: 10, value: docs.ok ? 1 : 0 });
  const w = parts.reduce((s, p) => s + p.weight, 0);
  const score = parts.length > 1 ? Math.round((parts.reduce((s, p) => s + p.weight * p.value, 0) / w) * 100) : null;
  return { score, checks: c.n, complaints: comp, parts: parts.map((p) => ({ ...p, value: +p.value.toFixed(3) })) };
}

function nutrition(where, params) {
  const s = imp();
  const r = q.get(`SELECT COALESCE(SUM(pr.meals_delivered),0) AS meals, COALESCE(SUM(pr.meals_delivered * COALESCE(fi.kcal, ?)),0) AS kcal, COALESCE(SUM(pr.meals_delivered * COALESCE(fi.protein_g, ?)),0) AS protein_g,
    COALESCE(SUM(CASE WHEN fi.kcal IS NOT NULL THEN pr.meals_delivered END),0) AS measured
    FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id LEFT JOIN food_items fi ON fi.id = l.item_id WHERE pr.status = 'delivered' AND ${where}`, s.default_kcal, s.default_protein_g, ...params);
  return { meals: r.meals, kcal: Math.round(r.kcal), protein_kg: +(r.protein_g / 1000).toFixed(1), measured_share: r.meals ? +(r.measured / r.meals).toFixed(2) : null, per_meal_default: { kcal: s.default_kcal, protein_g: s.default_protein_g } };
}

// nearest neighbour + 2-opt on straight-line distance
function planRoute(start, stops, end = start) {
  const d = (a, b) => haversineKm(a, b) ?? 0;
  const rest = [...stops], order = []; let cur = start;
  while (rest.length) { rest.sort((a, b) => d(cur, a) - d(cur, b)); cur = rest.shift(); order.push(cur); }
  const len = (o) => o.reduce((s, p, i) => s + d(i ? o[i - 1] : start, p), 0) + (end && o.length ? d(o[o.length - 1], end) : 0);
  let improved = true, best = order;
  while (improved) {
    improved = false;
    for (let i = 0; i < best.length - 1; i++) for (let k = i + 1; k < best.length; k++) {
      const cand = [...best.slice(0, i), ...best.slice(i, k + 1).reverse(), ...best.slice(k + 1)];
      if (len(cand) + 1e-9 < len(best)) { best = cand; improved = true; }
    }
  }
  return { order: best, km: +len(best).toFixed(2) };
}
const mapsLink = (start, stops, end) => `https://www.google.com/maps/dir/?api=1&origin=${start.lat},${start.lng}&destination=${(end || stops[stops.length - 1]).lat},${(end || stops[stops.length - 1]).lng}&travelmode=driving${stops.length ? '&waypoints=' + stops.slice(0, end ? 9 : 8).map((s) => `${s.lat},${s.lng}`).join('|') : ''}`;

export function expireDonorOffers() {
  q.run("UPDATE donor_offers SET status = 'expired' WHERE status IN ('open','claimed') AND best_before <= datetime('now')");
}

export default function (r) {
  // =========================================================== public
  r.get('/api/public/transparency', () => {
    const s = imp();
    const monthly = q.all(`SELECT strftime('%Y-%m', delivered_at) AS month, COUNT(*) AS rescues, SUM(meals_delivered) AS meals FROM pickup_requests WHERE status = 'delivered' AND delivered_at >= date('now','-12 month') GROUP BY month ORDER BY month`);
    const cities = q.all(`SELECT ci.id, ci.name, co.code AS country, ci.lat, ci.lng, ci.status, COUNT(DISTINCT CASE WHEN o.verified = 1 THEN o.id END) AS orgs,
      (SELECT COALESCE(SUM(pr.meals_delivered),0) FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id JOIN organizations o2 ON o2.id = l.org_id WHERE pr.status = 'delivered' AND o2.city_id = ci.id) AS meals
      FROM cities ci JOIN countries co ON co.id = ci.country_id LEFT JOIN organizations o ON o.city_id = ci.id WHERE ci.status != 'paused' GROUP BY ci.id ORDER BY meals DESC`);
    const safety = q.get('SELECT COUNT(*) AS n, SUM(condition_ok AND packaging_ok AND temperature_ok) AS ok FROM safety_checks');
    const speed = q.get("SELECT AVG((julianday(delivered_at) - julianday(accepted_at)) * 24 * 60) AS m FROM pickup_requests WHERE status = 'delivered' AND accepted_at IS NOT NULL AND delivered_at >= date('now','-90 day')").m;
    const proof = q.get("SELECT COUNT(*) AS n, SUM(proof_photo IS NOT NULL) AS photo, SUM(otp_verified_at IS NOT NULL) AS otp FROM pickup_requests WHERE status = 'delivered'");
    const chain = verifyChain();
    const recent = q.all(`SELECT lg.created_at, lg.hash, lg.payload FROM ledger lg WHERE lg.kind IN ('delivery','donor_offer') ORDER BY lg.id DESC LIMIT 10`).map((x) => { const p = JSON.parse(x.payload); return { at: x.created_at, meals: p.meals, hash: x.hash }; });
    return { totals: totals(), monthly, cities, safety: { checks: safety.n, passed: safety.ok || 0 }, avg_delivery_minutes: speed ? Math.round(speed) : null,
      proof: { deliveries: proof.n, with_photo: proof.photo || 0, with_otp: proof.otp || 0 }, ledger: { entries: chain.checked, intact: chain.ok }, recent,
      factors: { meal_kg: s.meal_kg, co2_per_kg: s.co2_per_kg, water_l_per_kg: s.water_l_per_kg } };
  });
  r.get('/api/public/ticker', () => {
    const t = totals();
    const last = q.get("SELECT delivered_at FROM pickup_requests WHERE status = 'delivered' ORDER BY delivered_at DESC LIMIT 1")?.delivered_at || null;
    const today_ = q.get("SELECT COALESCE(SUM(meals_delivered),0) AS m FROM pickup_requests WHERE status = 'delivered' AND delivered_at >= date('now')").m;
    const open = q.get("SELECT COUNT(*) AS n, COALESCE(SUM(meals_estimate),0) AS m FROM surplus_listings WHERE status = 'open' AND best_before > datetime('now')");
    return { ...t, meals_today: today_, open_listings: open.n, open_meals: open.m, last_delivery_at: last };
  });
  r.get('/api/public/leaderboard', ({ query }) => {
    const days = Math.min(365, Math.max(7, +query.days || 30));
    const top = (kind) => q.all(`SELECT o.id, o.name, o.city, o.org_type, COUNT(*) AS rescues, SUM(pr.meals_delivered) AS meals FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id
      JOIN organizations o ON o.id = ${kind === 'provider' ? 'l.org_id' : 'pr.partner_org_id'} WHERE pr.status = 'delivered' AND o.verified = 1 AND pr.delivered_at >= date('now', ?) GROUP BY o.id ORDER BY meals DESC LIMIT 10`, `-${days} day`)
      .map((o) => ({ ...o, badges: badgesFor(o.id).filter((b) => b.earned).map((b) => b.key) }));
    const cities = q.all(`SELECT ci.name, COUNT(*) AS rescues, SUM(pr.meals_delivered) AS meals FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id JOIN organizations o ON o.id = l.org_id JOIN cities ci ON ci.id = o.city_id WHERE pr.status = 'delivered' AND pr.delivered_at >= date('now', ?) GROUP BY ci.id ORDER BY meals DESC LIMIT 10`, `-${days} day`);
    return { days, providers: top('provider'), partners: top('partner'), cities };
  });
  r.get('/api/public/verify/:hash', ({ params }) => {
    if (!/^[a-f0-9]{64}$/.test(params.hash)) throw bad('Not a valid code');
    const out = verifyHash(params.hash); if (!out) throw notFound('This code is not in the ledger');
    // v1.19: a cancelled receipt still verifies (the ledger is never rewritten) but shows as cancelled
    const rc = out.kind === 'receipt' ? q.get('SELECT number, status, cancelled_at, cancel_reason FROM receipts WHERE ledger_hash = ?', params.hash) : null;
    return rc ? { ...out, receipt: { number: rc.number, status: rc.status || 'issued', cancelled_at: rc.cancelled_at, reason: rc.cancel_reason } } : out;
  });
  r.get('/api/public/sponsors', () => ({ sponsors: q.all('SELECT id, name, logo, url, note FROM sponsors WHERE active = 1 ORDER BY id') }));
  r.get('/api/public/emergencies', () => ({ emergencies: q.all(`SELECT e.id, e.title, e.description, e.meals_needed, e.created_at, ci.name AS city,
      (SELECT COALESCE(SUM(pr.meals_delivered),0) FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id WHERE l.emergency_id = e.id AND pr.status = 'delivered') AS meals_delivered
      FROM emergencies e LEFT JOIN cities ci ON ci.id = e.city_id WHERE e.status = 'active' ORDER BY e.id DESC`) }));
  r.get('/api/public/fridges', ({ query }) => ({ fridges: q.all(`SELECT f.id, f.name, f.address, f.lat, f.lng, f.fill_level, f.status, f.updated_at, ci.name AS city FROM fridges f LEFT JOIN cities ci ON ci.id = f.city_id ${query.city_id ? 'WHERE f.city_id = ?' : ''} ORDER BY f.name`, ...(query.city_id ? [query.city_id] : [])) }));

  // "Try the AI" on the landing page: how much of a batch is usually left over, learned from real kitchen logs
  r.post('/api/public/estimate', ({ body, ip }) => {
    rateLimit('estimate:' + ip, 30, 3600e3);
    const d = v(body, { prepared: ['number', { min: 1, max: 100000 }], weekday: ['number', { optional: true, min: 0, max: 6, int: true }], meal_slot: ['string', { optional: true, oneOf: ['breakfast', 'lunch', 'dinner', 'snacks', 'all_day'] }] });
    const wd = d.weekday ?? new Date().getDay();
    const rows = q.all(`SELECT dl.wasted / dl.prepared AS w FROM daily_logs dl JOIN food_items fi ON fi.id = dl.item_id WHERE dl.prepared > 0 AND dl.log_date >= date('now','-120 day') AND CAST(strftime('%w', dl.log_date) AS INTEGER) = ? ${d.meal_slot ? 'AND fi.meal_slot = ?' : ''}`, wd, ...(d.meal_slot ? [d.meal_slot] : [])).map((x) => x.w).sort((a, b) => a - b);
    if (rows.length < 20) return { enough_data: false, logs: rows.length };
    const p = (x) => rows[Math.min(rows.length - 1, Math.floor(x * rows.length))];
    const mid = p(0.5), lo = p(0.25), hi = p(0.75);
    return { enough_data: true, logs: rows.length, waste_share: +mid.toFixed(3), expected_leftover: Math.round(d.prepared * mid), range: [Math.round(d.prepared * lo), Math.round(d.prepared * hi)], suggested_prepare: Math.round(d.prepared * (1 - mid) * 1.05), meals_could_feed: Math.round(d.prepared * mid) };
  });

  // ---- donors (homes, weddings, parties, langars) — no account needed
  r.post('/api/public/donor-offers', ({ body, ip }) => {
    rateLimit('donor:' + ip, 4, 3600e3);
    const d = v(body, { name: ['string', { min: 2, max: 80 }], phone: ['string', { min: 8, max: 20 }], email: ['string', { optional: true, email: true, max: 120 }],
      event_type: ['string', { oneOf: ['home', 'wedding', 'party', 'religious', 'corporate', 'other'] }], description: ['string', { min: 5, max: 500 }],
      meals_estimate: ['number', { min: 1, max: 5000, int: true }], is_veg: ['bool', {}], address: ['string', { min: 5, max: 200 }],
      lat: ['number', { optional: true, min: -90, max: 90 }], lng: ['number', { optional: true, min: -180, max: 180 }], city_id: ['number', { optional: true, int: true }], best_before: ['string', { datetime: true }] });
    const bb = Date.parse(d.best_before);
    if (bb <= Date.now() + 30 * 60e3) throw bad('Food must stay good for at least 30 more minutes', { best_before: 'too soon' });
    if (bb > Date.now() + 24 * 3600e3) throw bad('Best-before can be at most 24 hours from now', { best_before: 'too late' });
    if (!/^\+?[0-9 ]{8,20}$/.test(d.phone)) throw bad('Enter a valid phone number', { phone: 'invalid' });
    const token = crypto.randomBytes(12).toString('hex');
    const { id } = q.run(`INSERT INTO donor_offers (name, phone, email, event_type, description, meals_estimate, is_veg, address, lat, lng, city_id, best_before, status_token) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      d.name, d.phone, d.email ?? null, d.event_type, d.description, d.meals_estimate, d.is_veg, d.address, d.lat ?? null, d.lng ?? null, d.city_id ?? null, toSqlTime(bb), token);
    // tell partners nearby (or in the same city when there is no location)
    const near = q.all("SELECT o.id, o.lat, o.lng, o.city_id, o.veg_only FROM organizations o WHERE o.kind = 'partner' AND o.verified = 1 AND o.org_type IN ('ngo','shelter','volunteer_group','community_kitchen','food_bank')")
      .filter((o) => (!o.veg_only || d.is_veg) && (d.lat !== undefined && o.lat !== null ? haversineKm(o, d) <= maxRadius(o.city_id) : d.city_id && o.city_id === d.city_id));
    for (const o of near.slice(0, 30)) notify({ orgId: o.id, kind: 'donor_offer', message: `Food from a ${d.event_type} donor: about ${d.meals_estimate} meals — open Donor offers to claim it.` });
    fireWebhooks('donor_offer.created', null, { id, meals: d.meals_estimate, city_id: d.city_id ?? null });
    return { id, token, status_url: `/donate?status=${token}`, partners_told: near.length, message: 'Thank you! Nearby NGOs have been told. Keep this page to see who is coming.' };
  });
  r.get('/api/public/donor-offers/:token', ({ params }) => {
    const o = q.get(`SELECT d.*, org.name AS ngo_name, org.phone AS ngo_phone FROM donor_offers d LEFT JOIN organizations org ON org.id = d.claimed_by WHERE d.status_token = ?`, params.token);
    if (!o) throw notFound('Offer not found');
    return { status: o.status, meals_estimate: o.meals_estimate, best_before: o.best_before, ngo: o.claimed_by ? { name: o.ngo_name, phone: o.ngo_phone } : null, handover_code: o.status === 'claimed' ? o.otp_plain : null, meals_delivered: o.meals_delivered, created_at: o.created_at };
  });
  r.post('/api/public/donor-offers/:token/cancel', ({ params }) => {
    const o = q.get('SELECT * FROM donor_offers WHERE status_token = ?', params.token); if (!o) throw notFound('Offer not found');
    if (!['open', 'claimed'].includes(o.status)) throw bad('This offer can no longer be cancelled');
    q.run("UPDATE donor_offers SET status = 'cancelled' WHERE id = ?", o.id);
    if (o.claimed_by) notify({ orgId: o.claimed_by, kind: 'donor_offer', message: `The donor cancelled the offer "${o.description.slice(0, 40)}".` });
    return { ok: true };
  });
  r.get('/api/ngo/donor-offers', NGO, feature('donors'), ({ user }) => {
    expireDonorOffers();
    const me = q.get('SELECT lat, lng, city_id, veg_only FROM organizations WHERE id = ?', user.org_id);
    const open = q.all("SELECT * FROM donor_offers WHERE status = 'open' AND best_before > datetime('now') ORDER BY best_before").map((o) => ({ ...o, distance_km: haversineKm(me, o) }))
      .filter((o) => (!me.veg_only || o.is_veg) && (o.distance_km !== null ? o.distance_km <= maxRadius(me.city_id) : o.city_id === me.city_id));
    const strip = ({ phone, email, otp_hash, otp_plain, status_token, ...o }) => o;
    return { open: open.map(strip), mine: q.all("SELECT * FROM donor_offers WHERE claimed_by = ? ORDER BY id DESC LIMIT 50", user.org_id).map(({ otp_hash, otp_plain, status_token, ...o }) => o) };
  });
  r.post('/api/ngo/donor-offers/:id/claim', NGO, feature('donors'), async ({ user, params, ip }) => {
    const otp = randomDigits(4);
    const ch = q.run("UPDATE donor_offers SET status = 'claimed', claimed_by = ?, claimed_at = datetime('now'), otp_hash = ?, otp_plain = ? WHERE id = ? AND status = 'open' AND best_before > datetime('now')", user.org_id, sha256(params.id + ':' + otp), otp, params.id);
    if (!ch.changes) throw bad('Someone else claimed this offer, or it has expired');
    const o = q.get('SELECT * FROM donor_offers WHERE id = ?', params.id);
    audit(user.id, 'donor_claim', 'donor_offer', o.id, null, ip);
    sendSms(o.phone, `WasteLess AI: ${user.org_name} is coming to collect your food. Give them this code at handover: ${otp}. Status: ${base()}/donate?status=${o.status_token}`).catch(() => {});
    return { ok: true, phone: o.phone, address: o.address, lat: o.lat, lng: o.lng };
  });
  r.post('/api/ngo/donor-offers/:id/collect', NGO, ({ user, params, body, ip }) => {
    const o = q.get("SELECT * FROM donor_offers WHERE id = ? AND claimed_by = ? AND status = 'claimed'", params.id, user.org_id); if (!o) throw notFound('Offer not found');
    const d = v(body, { otp: ['string', { min: 4, max: 4 }], meals_delivered: ['number', { min: 0, max: 5000, int: true }] });
    if (sha256(o.id + ':' + d.otp) !== o.otp_hash) throw bad('Wrong handover code — ask the donor for the 4-digit code', { otp: 'wrong code' });
    q.run("UPDATE donor_offers SET status = 'collected', collected_at = datetime('now'), meals_delivered = ? WHERE id = ?", d.meals_delivered, o.id);
    appendLedger('donor_offer', o.id, { partner_org_id: user.org_id, meals: d.meals_delivered, event_type: o.event_type });
    audit(user.id, 'donor_collect', 'donor_offer', o.id, { meals: d.meals_delivered }, ip);
    sendSms(o.phone, `Thank you! ${user.org_name} collected your food — about ${d.meals_delivered} meals will reach people.`).catch(() => {});
    return { ok: true };
  });
  r.post('/api/ngo/donor-offers/:id/release', NGO, ({ user, params }) => {
    const ch = q.run("UPDATE donor_offers SET status = 'open', claimed_by = NULL, otp_hash = NULL, otp_plain = NULL WHERE id = ? AND claimed_by = ? AND status = 'claimed'", params.id, user.org_id);
    if (!ch.changes) throw notFound('Offer not found'); return { ok: true };
  });

  // ---- hostel / mess "kal khaunga" RSVP (no names stored — roll numbers are hashed)
  r.get('/api/public/rsvp/:code', ({ params }) => {
    const o = q.get("SELECT id, name FROM organizations WHERE rsvp_code = ?", params.code); if (!o) throw notFound('This RSVP link is not valid');
    const slots = q.all("SELECT DISTINCT meal_slot FROM food_items WHERE org_id = ? AND active = 1 AND meal_slot != 'all_day'", o.id).map((x) => x.meal_slot);
    return { org: o.name, date: addDays(today(), 1), slots: slots.length ? slots : ['breakfast', 'lunch', 'dinner'] };
  });
  r.post('/api/public/rsvp/:code', ({ params, body, ip }) => {
    rateLimit('rsvp:' + ip, 60, 3600e3);
    const o = q.get('SELECT id FROM organizations WHERE rsvp_code = ?', params.code); if (!o) throw notFound('This RSVP link is not valid');
    const d = v(body, { member: ['string', { min: 2, max: 40 }], date: ['string', { date: true }] });
    if (d.date < today() || d.date > addDays(today(), 7)) throw bad('You can answer for today and the next 7 days');
    // v1.19: answers for tomorrow close at the kitchen's cut-off hour (server time)
    const cut = q.get('SELECT rsvp_cutoff_hour FROM organizations WHERE id = ?', o.id).rsvp_cutoff_hour;
    if (cut !== null && cut !== undefined && (d.date === today() || (d.date === addDays(today(), 1) && new Date().getHours() >= cut))) throw bad(`Answers for this day are closed (cut-off ${String(cut).padStart(2, '0')}:00 the day before)`);
    const answers = body.answers && typeof body.answers === 'object' ? body.answers : {};
    const mh = sha256(o.id + ':' + d.member.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, ''));
    for (const [slot, eating] of Object.entries(answers)) {
      if (!['breakfast', 'lunch', 'dinner', 'snacks'].includes(slot)) continue;
      q.run('INSERT INTO mess_rsvps (org_id, rsvp_date, meal_slot, member_hash, eating) VALUES (?,?,?,?,?) ON CONFLICT(org_id, rsvp_date, meal_slot, member_hash) DO UPDATE SET eating = excluded.eating', o.id, d.date, slot, mh, eating ? 1 : 0);
    }
    return { ok: true, message: 'Thanks! The kitchen will cook the right amount.' };
  });
  r.get('/api/provider/rsvp', PROV, feature('hostel'), ({ user }) => {
    let code = user.rsvp_code;
    if (!code) { code = randomCode(8); q.run('UPDATE organizations SET rsvp_code = ? WHERE id = ?', code, user.org_id); }
    const days = q.all(`SELECT rsvp_date AS date, meal_slot AS slot, SUM(eating) AS yes, SUM(1 - eating) AS no FROM mess_rsvps WHERE org_id = ? AND rsvp_date >= ? GROUP BY rsvp_date, meal_slot ORDER BY rsvp_date, meal_slot`, user.org_id, today());
    const st = q.get('SELECT rsvp_cutoff_hour, rsvp_buffer_pct FROM organizations WHERE id = ?', user.org_id);
    const buf = st.rsvp_buffer_pct ?? 5;
    return { code, url: `${base()}/rsvp?c=${code}`, days: days.map((x) => ({ ...x, cook: Math.ceil(x.yes * (1 + buf / 100)) })), buffer_pct: buf, cutoff_hour: st.rsvp_cutoff_hour ?? null };
  });
  r.post('/api/provider/rsvp/reset', PROV, requireManager, ({ user }) => { const code = randomCode(8); q.run('UPDATE organizations SET rsvp_code = ? WHERE id = ?', code, user.org_id); return { code, url: `${base()}/rsvp?c=${code}` }; });

  // ---- community fridges
  r.get('/api/fridges', requireRole(), () => ({ fridges: q.all('SELECT f.*, o.name AS host_name, ci.name AS city FROM fridges f LEFT JOIN organizations o ON o.id = f.host_org_id LEFT JOIN cities ci ON ci.id = f.city_id ORDER BY f.name') }));
  r.post('/api/fridges', requireRole(), feature('fridges'), ({ user, body, ip }) => {
    if (!(user.role === 'admin' ? adminCan(user, 'impact') : user.role === 'ngo' && user.org_role === 'manager')) throw forbidden('Only NGO managers and admins can add a fridge');
    const d = v(body, { name: ['string', { min: 2, max: 80 }], address: ['string', { optional: true, max: 200 }], lat: ['number', { min: -90, max: 90 }], lng: ['number', { min: -180, max: 180 }], city_id: ['number', { optional: true, int: true }] });
    const { id } = q.run('INSERT INTO fridges (name, address, lat, lng, city_id, host_org_id) VALUES (?,?,?,?,?,?)', d.name, d.address ?? null, d.lat, d.lng, d.city_id ?? user.city_id ?? null, user.role === 'admin' ? null : user.org_id);
    audit(user.id, 'fridge_add', 'fridge', id, null, ip); return { id };
  });
  r.patch('/api/fridges/:id', requireRole(), ({ user, params, body }) => {
    const f = q.get('SELECT * FROM fridges WHERE id = ?', params.id); if (!f) throw notFound('Fridge not found');
    const d = v(body, { fill_level: ['number', { optional: true, min: 0, max: 100, int: true }], status: ['string', { optional: true, oneOf: ['working', 'full', 'empty', 'out_of_order'] }] });
    const fill = d.fill_level ?? f.fill_level;
    const status = d.status || (fill >= 95 ? 'full' : fill <= 5 ? 'empty' : f.status === 'out_of_order' ? 'out_of_order' : 'working');
    q.run("UPDATE fridges SET fill_level = ?, status = ?, updated_at = datetime('now') WHERE id = ?", fill, status, f.id);
    if (status === 'empty' && f.host_org_id && f.status !== 'empty') notify({ orgId: f.host_org_id, kind: 'fridge', message: `Community fridge "${f.name}" is empty — time to restock.` });
    return { ok: true, status };
  });
  // DELETE /api/fridges/:id → moved to the trash (routes/trash.js)

  // ---- hunger hotspots (where people need food; used to boost matching)
  r.get('/api/ngo/hotspots', NGO, ({ user }) => ({ hotspots: q.all('SELECT * FROM hotspots WHERE org_id = ? ORDER BY active DESC, need_level DESC', user.org_id) }));
  r.post('/api/ngo/hotspots', NGO, requireManager, feature('hotspots'), ({ user, body }) => {
    const d = v(body, { name: ['string', { min: 2, max: 80 }], lat: ['number', { min: -90, max: 90 }], lng: ['number', { min: -180, max: 180 }], need_level: ['number', { min: 1, max: 5, int: true }], people_est: ['number', { optional: true, min: 0, max: 1e6, int: true }] });
    return { id: q.run('INSERT INTO hotspots (org_id, name, lat, lng, need_level, people_est, city_id) VALUES (?,?,?,?,?,?,?)', user.org_id, d.name, d.lat, d.lng, d.need_level, d.people_est ?? null, user.city_id ?? null).id };
  });
  r.patch('/api/ngo/hotspots/:id', NGO, requireManager, ({ user, params, body }) => {
    const h = q.get('SELECT * FROM hotspots WHERE id = ? AND org_id = ?', params.id, user.org_id); if (!h) throw notFound('Hotspot not found');
    const d = v(body, { need_level: ['number', { optional: true, min: 1, max: 5, int: true }], people_est: ['number', { optional: true, min: 0, max: 1e6, int: true }], active: ['bool', { optional: true }] });
    q.run('UPDATE hotspots SET need_level = ?, people_est = ?, active = ? WHERE id = ?', d.need_level ?? h.need_level, d.people_est ?? h.people_est, d.active ?? h.active, h.id); return { ok: true };
  });
  // DELETE /api/ngo/hotspots/:id → moved to the trash (routes/trash.js)

  // ---- emergency / disaster mode
  r.get('/api/admin/emergencies', requireAdmin('emergency'), ({ user }) => {
    const sc = user.scope_city_id ? ' WHERE e.city_id = ?' : user.scope_country_id ? ' WHERE ci.country_id = ?' : '';
    return { emergencies: q.all(`SELECT e.*, ci.name AS city, (SELECT COALESCE(SUM(pr.meals_delivered),0) FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id WHERE l.emergency_id = e.id AND pr.status = 'delivered') AS meals_delivered
      FROM emergencies e LEFT JOIN cities ci ON ci.id = e.city_id${sc} ORDER BY e.status, e.id DESC`, ...(user.scope_city_id ? [user.scope_city_id] : user.scope_country_id ? [user.scope_country_id] : [])) };
  });
  r.post('/api/admin/emergencies', requireAdmin('emergency'), ({ user, body, ip }) => {
    const d = v(body, { title: ['string', { min: 4, max: 100 }], description: ['string', { optional: true, max: 1000 }], city_id: ['number', { optional: true, int: true }], lat: ['number', { optional: true }], lng: ['number', { optional: true }], meals_needed: ['number', { optional: true, min: 1, max: 1e7, int: true }] });
    const city = d.city_id ?? user.scope_city_id ?? null;
    if (user.scope_city_id && city !== user.scope_city_id) throw forbidden('You can start an emergency only in your city');
    const { id } = q.run('INSERT INTO emergencies (title, description, city_id, lat, lng, meals_needed, created_by) VALUES (?,?,?,?,?,?,?)', d.title, d.description ?? null, city, d.lat ?? null, d.lng ?? null, d.meals_needed ?? null, user.id);
    const orgs = q.all(`SELECT id FROM organizations WHERE verified = 1 ${city ? 'AND city_id = ?' : ''}`, ...(city ? [city] : []));
    for (const o of orgs) notify({ orgId: o.id, kind: 'emergency', message: d.meals_needed ? `Emergency: ${d.title}. About ${d.meals_needed} meals are needed. Mark extra food as “Emergency relief” when you list it.` : `Emergency: ${d.title}. Mark extra food as “Emergency relief” when you list it.` });
    fireWebhooks('emergency.created', null, { id, title: d.title, city_id: city, meals_needed: d.meals_needed ?? null });
    audit(user.id, 'emergency_start', 'emergency', id, { orgs: orgs.length }, ip);
    return { id, organisations_told: orgs.length };
  });
  r.patch('/api/admin/emergencies/:id', requireAdmin('emergency'), ({ user, params, body, ip }) => {
    const e = q.get('SELECT * FROM emergencies WHERE id = ?', params.id); if (!e) throw notFound('Emergency not found');
    if (user.scope_city_id && e.city_id !== user.scope_city_id) throw forbidden('Outside your city');
    if (body.status === 'closed') q.run("UPDATE emergencies SET status = 'closed', closed_at = datetime('now') WHERE id = ?", e.id);
    else if (body.status === 'active') q.run("UPDATE emergencies SET status = 'active', closed_at = NULL WHERE id = ?", e.id);
    if (body.meals_needed !== undefined) q.run('UPDATE emergencies SET meals_needed = ? WHERE id = ?', Math.max(0, +body.meals_needed || 0) || null, e.id);
    audit(user.id, 'emergency_update', 'emergency', e.id, body, ip); return { ok: true };
  });

  // ---- sponsors (CSR partners shown on the website)
  r.get('/api/admin/sponsors', requireAdmin('cms'), () => ({ sponsors: q.all('SELECT * FROM sponsors ORDER BY id') }));
  r.post('/api/admin/sponsors', requireAdmin('cms'), ({ body }) => {
    const d = v(body, { name: ['string', { min: 2, max: 80 }], logo: ['string', { optional: true, max: 300 }], logo_data: ['string', { optional: true, min: 20 }],
      url: ['string', { optional: true, max: 300 }], note: ['string', { optional: true, max: 300 }] });
    if (d.url && !/^https?:\/\//.test(d.url)) throw bad('Website must start with http:// or https://', { url: 'invalid' });
    let logo = d.logo ?? null;
    if (d.logo_data) {
      const buf = Buffer.from(d.logo_data.split(',').pop(), 'base64');
      if (buf.length > 1024 * 1024) throw bad('Sponsor logo must be 1 MB or smaller', { logo_data: 'too large' });
      const isImg = (buf[0] === 0x89 && buf.slice(1, 4).toString() === 'PNG') || (buf[0] === 0xff && buf[1] === 0xd8) || (buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP');
      if (!isImg) throw bad('Only PNG, JPG or WEBP images are allowed', { logo_data: 'invalid type' });
      const ext = buf[0] === 0x89 ? 'png' : buf[0] === 0xff ? 'jpg' : 'webp';
      const dir = path.join(config.uploadDir, 'sponsors'); fs.mkdirSync(dir, { recursive: true });
      const name = `sponsor-${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}.${ext}`;
      fs.writeFileSync(path.join(dir, name), buf);
      logo = `uploads/sponsors/${name}`;
    }
    return { id: q.run('INSERT INTO sponsors (name, logo, url, note) VALUES (?,?,?,?)', d.name, logo, d.url ?? null, d.note ?? null).id };
  });
  r.patch('/api/admin/sponsors/:id', requireAdmin('cms'), ({ params, body }) => {
    const d = v(body, { active: ['bool', { optional: true }], name: ['string', { optional: true, min: 2, max: 80 }], url: ['string', { optional: true, max: 200 }], note: ['string', { optional: true, max: 200 }] });
    if (d.url && !/^https?:\/\//.test(d.url)) throw bad('Website must start with http:// or https://', { url: 'invalid' });
    const s = q.get('SELECT * FROM sponsors WHERE id = ?', params.id);
    if (!s) throw notFound('Sponsor not found');
    q.run('UPDATE sponsors SET active = ?, name = ?, url = ?, note = ? WHERE id = ?', d.active === undefined ? s.active : (d.active ? 1 : 0), d.name ?? s.name, d.url === undefined ? s.url : (d.url || null), d.note === undefined ? s.note : (d.note || null), s.id);
    return { ok: true };
  });
  // DELETE /api/admin/sponsors/:id → moved to the trash (routes/trash.js)

  // ---- ledger
  r.get('/api/admin/ledger', requireAdmin('reports'), () => ({ chain: verifyChain(), entries: q.all('SELECT id, kind, entity_id, hash, prev_hash, created_at, payload FROM ledger ORDER BY id DESC LIMIT 200').map((e) => ({ ...e, payload: JSON.parse(e.payload) })) }));

  // ---- donor offers (admin view)
  r.get('/api/admin/donor-offers', requireAdmin('listings'), () => ({ offers: q.all('SELECT d.id, d.name, d.phone, d.email, d.event_type, d.description, d.meals_estimate, d.is_veg, d.address, d.lat, d.lng, d.status, d.best_before, d.meals_delivered, d.created_at, o.name AS ngo_name FROM donor_offers d LEFT JOIN organizations o ON o.id = d.claimed_by ORDER BY d.id DESC LIMIT 300') }));

  // admin removes a fake / unsafe donor offer; the NGO that claimed it is told
  r.patch('/api/admin/donor-offers/:id', requireAdmin('listings'), ({ user, params, body, ip }) => {
    const d = v(body, { status: ['string', { oneOf: ['cancelled'] }], reason: ['string', { min: 3, max: 300 }] });
    const o = q.get('SELECT * FROM donor_offers WHERE id = ?', params.id);
    if (!o) throw notFound('Offer not found');
    if (!['open', 'claimed'].includes(o.status)) throw bad('Only open or claimed offers can be cancelled');
    q.run("UPDATE donor_offers SET status = 'cancelled' WHERE id = ?", o.id);
    if (o.claimed_by) notify({ orgId: o.claimed_by, kind: 'donor_offer', message: `An administrator cancelled the donor offer "${o.description.slice(0, 40)}": ${d.reason}` });
    audit(user.id, 'donor_offer_cancel', 'donor_offer', o.id, { reason: d.reason }, ip);
    return { ok: true };
  });

  // ---- municipal / city dashboard
  function municipalAlerts(cityWhere, p, cityId, orgs, waste) {
    const out = [];
    const c = cityId ? [cityId] : [];
    const expired = q.get(`SELECT COUNT(*) AS n FROM surplus_listings l JOIN organizations o ON o.id = l.org_id WHERE l.status = 'expired' AND l.created_at >= date('now','-7 day') AND ${cityWhere}`, ...p).n;
    if (expired) out.push({ level: 'warn', kind: 'expired', n: expired, text: 'Listings expired without pickup in the last 7 days' });
    if (orgs.unverified) out.push({ level: 'info', kind: 'unverified', n: orgs.unverified, text: 'Organisations waiting for verification' });
    const em = q.get(`SELECT COUNT(*) AS n FROM emergencies WHERE status = 'active' ${cityId ? 'AND city_id = ?' : ''}`, ...c).n;
    if (em) out.push({ level: 'danger', kind: 'emergency', n: em, text: 'Active emergencies' });
    const fr = q.get(`SELECT SUM(status = 'empty') AS empty, SUM(status = 'out_of_order') AS broken FROM fridges ${cityId ? 'WHERE city_id = ?' : ''}`, ...c);
    if (fr.broken) out.push({ level: 'warn', kind: 'fridge_broken', n: fr.broken, text: 'Community fridges out of order' });
    if (fr.empty) out.push({ level: 'info', kind: 'fridge_empty', n: fr.empty, text: 'Community fridges empty' });
    if (waste.p && waste.w / waste.p > 0.15) out.push({ level: 'warn', kind: 'waste', n: Math.round((waste.w / waste.p) * 100), text: 'Waste rate above 15% in the last 30 days (percent)' });
    return out;
  }
  r.get('/api/admin/municipal', requireAdmin('impact'), ({ user, query }) => {
    let cityId = user.scope_city_id || (query.city_id ? +query.city_id : null);
    const cityWhere = cityId ? 'o.city_id = ?' : user.scope_country_id ? 'o.city_id IN (SELECT id FROM cities WHERE country_id = ?)' : '1=1';
    const p = cityId ? [cityId] : user.scope_country_id ? [user.scope_country_id] : [];
    const t = totals(cityWhere, p);
    const orgs = q.get(`SELECT SUM(kind = 'provider') AS providers, SUM(kind = 'partner') AS partners, SUM(verified = 0) AS unverified FROM organizations o WHERE ${cityWhere}`, ...p);
    const waste = q.get(`SELECT SUM(dl.prepared) AS p, SUM(dl.wasted) AS w FROM daily_logs dl JOIN organizations o ON o.id = dl.org_id WHERE dl.log_date >= date('now','-30 day') AND ${cityWhere}`, ...p);
    const zero = q.all(`SELECT l.grade, COUNT(*) AS listings, SUM(l.status = 'delivered') AS delivered, SUM(l.status = 'expired') AS expired FROM surplus_listings l JOIN organizations o ON o.id = l.org_id WHERE l.created_at >= date('now','-30 day') AND ${cityWhere} GROUP BY l.grade`, ...p);
    const hot = q.all(`SELECT h.name, h.lat, h.lng, h.need_level, h.people_est FROM hotspots h JOIN organizations o ON o.id = h.org_id WHERE h.active = 1 AND ${cityWhere}`, ...p);
    return { city_id: cityId, totals: t, orgs, waste_rate_30d: waste.p ? +(waste.w / waste.p).toFixed(3) : null, zero_waste: zero, hotspots: hot,
      fridges: q.get(`SELECT COUNT(*) AS n, SUM(status = 'empty') AS empty, SUM(status = 'out_of_order') AS broken FROM fridges ${cityId ? 'WHERE city_id = ?' : ''}`, ...(cityId ? [cityId] : [])),
      emergencies: q.get(`SELECT COUNT(*) AS n FROM emergencies WHERE status = 'active' ${cityId ? 'AND city_id = ?' : ''}`, ...(cityId ? [cityId] : [])).n,
      donors: q.get(`SELECT COUNT(*) AS n, COALESCE(SUM(meals_delivered),0) AS meals FROM donor_offers WHERE status = 'collected' ${cityId ? 'AND city_id = ?' : ''}`, ...(cityId ? [cityId] : [])),
      // v1.21: where surplus came from (last 30 days, by kind of food business) and what needs attention
      sources: q.all(`SELECT COALESCE(o.org_type, 'other') AS source, COUNT(*) AS listings, COALESCE(SUM(l.meals_estimate),0) AS meals FROM surplus_listings l JOIN organizations o ON o.id = l.org_id
        WHERE l.created_at >= date('now','-30 day') AND ${cityWhere} GROUP BY source ORDER BY listings DESC`, ...p),
      alerts: municipalAlerts(cityWhere, p, cityId, orgs, waste) };
  });

  // =========================================================== organisation features
  r.get('/api/impact/me', MEMBER, ({ user }) => {
    const col = user.role === 'provider' ? 'l.org_id' : 'pr.partner_org_id';
    return { totals: totals(`${col} = ?`, [user.org_id]), nutrition: nutrition(`${col} = ?`, [user.org_id]), badges: badgesFor(user.org_id), safety: user.role === 'provider' ? safetyScore(user.org_id) : null };
  });
  r.get('/api/impact/zero-waste', MEMBER, ({ user }) => {
    const col = user.role === 'provider' ? 'l.org_id' : 'pr.partner_org_id';
    return { by_grade: q.all(`SELECT l.grade, COUNT(DISTINCT l.id) AS listings, COALESCE(SUM(pr.meals_delivered),0) AS meals, SUM(l.quantity) AS quantity FROM surplus_listings l LEFT JOIN pickup_requests pr ON pr.listing_id = l.id AND pr.status = 'delivered' WHERE ${col} = ? GROUP BY l.grade`, user.org_id),
      expired: user.role === 'provider' ? q.get("SELECT COUNT(*) AS n, COALESCE(SUM(quantity),0) AS qty FROM surplus_listings WHERE org_id = ? AND status = 'expired'", user.org_id) : null };
  });
  r.get('/api/provider/safety-score', PROV, ({ user }) => safetyScore(user.org_id));

  // ---- recalls / batch tracing
  r.get('/api/provider/recalls', PROV, ({ user }) => ({ recalls: q.all('SELECT r.*, fi.name AS item_name FROM recalls r LEFT JOIN food_items fi ON fi.id = r.item_id WHERE r.org_id = ? ORDER BY r.id DESC', user.org_id).map((x) => ({ ...x, affected: JSON.parse(x.affected || '[]') })) }));
  r.post('/api/provider/recalls', PROV, requireManager, ({ user, body, ip }) => {
    const d = v(body, { item_id: ['number', { optional: true, int: true }], listing_id: ['number', { optional: true, int: true }], from_date: ['string', { optional: true, date: true }], to_date: ['string', { optional: true, date: true }], reason: ['string', { min: 5, max: 500 }], severity: ['string', { optional: true, oneOf: ['low', 'medium', 'high', 'critical'], default: 'high' }] });
    if (!d.item_id && !d.listing_id) throw bad('Choose a menu item or a listing to recall');
    const cond = d.listing_id ? 'l.id = ?' : 'l.item_id = ? AND date(l.created_at) BETWEEN ? AND ?';
    const p = d.listing_id ? [d.listing_id] : [d.item_id, d.from_date || addDays(today(), -3), d.to_date || today()];
    const hits = q.all(`SELECT pr.id AS request_id, pr.partner_org_id, o.name AS partner_name, l.title, pr.status, pr.delivered_at FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id JOIN organizations o ON o.id = pr.partner_org_id
      WHERE l.org_id = ? AND pr.status IN ('accepted','picked_up','delivered') AND ${cond}`, user.org_id, ...p);
    const { id } = q.run('INSERT INTO recalls (org_id, item_id, listing_id, from_date, to_date, reason, affected, created_by) VALUES (?,?,?,?,?,?,?,?)', user.org_id, d.item_id ?? null, d.listing_id ?? null, d.from_date ?? null, d.to_date ?? null, d.reason, JSON.stringify(hits), user.id);
    q.run('UPDATE recalls SET severity = ? WHERE id = ?', d.severity, id);
    for (const o of [...new Set(hits.map((h) => h.partner_org_id))]) notify({ orgId: o, kind: 'recall', message: `FOOD RECALL from ${user.org_name}: ${d.reason}. Stop serving it and check the pickups listed in Recalls.` });
    for (const a of q.all("SELECT id FROM users WHERE role = 'admin' AND status = 'active' AND admin_role IN ('super','inspector','city_admin','country_admin')")) notify({ userId: a.id, kind: 'recall', message: `${user.org_name} issued a food recall affecting ${hits.length} pickup(s).` });
    fireWebhooks('recall.created', user.org_id, { id, reason: d.reason, affected: hits.length });
    audit(user.id, 'recall', 'recall', id, { affected: hits.length }, ip);
    return { id, affected: hits };
  });
  // v1.08: only recalls that really reached this NGO (the text search alone also matched org 5 inside org 50)
  r.get('/api/ngo/recalls', NGO, ({ user }) => ({ recalls: q.all("SELECT r.id, r.reason, r.created_at, r.affected, r.severity, r.status, r.closed_note, r.closed_at, o.name AS provider_name FROM recalls r JOIN organizations o ON o.id = r.org_id WHERE r.affected LIKE ? ORDER BY r.id DESC", `%"partner_org_id":${user.org_id}%`)
    .map((x) => ({ ...x, affected: JSON.parse(x.affected).filter((a) => a.partner_org_id === user.org_id) })).filter((x) => x.affected.length) }));

  // v1.08: stories this organisation has sent, with their review status
  r.get('/api/org/stories', MEMBER, ({ user }) => ({ stories: q.all('SELECT id, title, body, status, category, review_note, consent, media, created_at FROM stories WHERE org_id = ? ORDER BY id DESC LIMIT 50', user.org_id) }));

  // ---- reusable containers
  r.get('/api/containers', MEMBER, feature('containers'), ({ user }) => ({
    own: user.role === 'provider' ? q.all('SELECT c.*, o.name AS holder_name FROM containers c LEFT JOIN organizations o ON o.id = c.holder_org_id WHERE c.org_id = ? ORDER BY c.status, c.code', user.org_id) : [],
    held: q.all("SELECT c.*, o.name AS owner_name FROM containers c JOIN organizations o ON o.id = c.org_id WHERE c.holder_org_id = ? AND c.status = 'out'", user.org_id),
  }));
  r.post('/api/containers', PROV, requireManager, ({ user, body }) => {
    const d = v(body, { kind: ['string', { optional: true, max: 30, default: 'box' }], count: ['number', { optional: true, min: 1, max: 500, int: true, default: 1 }], prefix: ['string', { optional: true, max: 6, default: 'C' }] });
    const start = (q.get('SELECT COUNT(*) AS n FROM containers WHERE org_id = ?', user.org_id).n) + 1, codes = [];
    for (let i = 0; i < d.count; i++) { const code = `${d.prefix.toUpperCase()}${String(start + i).padStart(3, '0')}`; q.run('INSERT OR IGNORE INTO containers (org_id, code, kind) VALUES (?,?,?)', user.org_id, code, d.kind); codes.push(code); }
    return { codes };
  });
  r.patch('/api/containers/:id', MEMBER, ({ user, params, body }) => {
    const c = q.get('SELECT * FROM containers WHERE id = ? AND (org_id = ? OR holder_org_id = ?)', params.id, user.org_id, user.org_id); if (!c) throw notFound('Container not found');
    const d = v(body, { status: ['string', { oneOf: ['home', 'out', 'lost', 'retired'] }], holder_org_id: ['number', { optional: true, int: true }] });
    if (c.org_id !== user.org_id && d.status !== 'home') throw forbidden('You can only mark a borrowed container as returned');
    q.run("UPDATE containers SET status = ?, holder_org_id = ?, updated_at = datetime('now') WHERE id = ?", d.status, d.status === 'out' ? d.holder_org_id ?? null : null, c.id);
    return { ok: true };
  });

  // ---- live tracking with ETA (Swiggy-style)
  r.get('/api/requests/:id/track', requireRole(), ({ user, params }) => {
    const pr = q.get(`SELECT pr.*, l.org_id AS provider_org, po.lat AS p_lat, po.lng AS p_lng, po.name AS provider_name, no.lat AS n_lat, no.lng AS n_lng, no.name AS partner_name, vo.name AS volunteer_name, vo.phone AS volunteer_phone
      FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id JOIN organizations po ON po.id = l.org_id JOIN organizations no ON no.id = pr.partner_org_id LEFT JOIN volunteers vo ON vo.id = pr.volunteer_id WHERE pr.id = ?`, params.id);
    if (!pr) throw notFound('Pickup not found');
    if (!(user.role === 'admin' || user.org_id === pr.provider_org || user.org_id === pr.partner_org_id)) throw forbidden('Not your pickup');
    const here = pr.vol_lat !== null ? { lat: pr.vol_lat, lng: pr.vol_lng } : null;
    const target = pr.status === 'accepted' ? { lat: pr.p_lat, lng: pr.p_lng } : { lat: pr.n_lat, lng: pr.n_lng };
    const km = here ? haversineKm(here, target) : null;
    const speed = getSetting('pickup').avg_speed_kmh;
    return { status: pr.status, volunteer: pr.volunteer_name ? { name: pr.volunteer_name, phone: user.org_id === pr.provider_org || user.role === 'admin' ? pr.volunteer_phone : null } : null,
      position: here, position_at: pr.vol_loc_at, heading_to: pr.status === 'accepted' ? 'kitchen' : 'partner', target, distance_km: km === null ? null : +km.toFixed(2),
      eta_min: km === null ? null : Math.max(1, Math.round((km * 1.3 / speed) * 60)), provider: { name: pr.provider_name, lat: pr.p_lat, lng: pr.p_lng }, partner: { name: pr.partner_name, lat: pr.n_lat, lng: pr.n_lng },
      otp_verified: !!pr.otp_verified_at, has_photo: !!pr.proof_photo };
  });
  r.get('/api/requests/:id/proof', requireRole(), ({ user, params, res }) => {
    const pr = q.get('SELECT pr.proof_photo, pr.partner_org_id, l.org_id AS provider_org FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id WHERE pr.id = ?', params.id);
    if (!pr?.proof_photo) throw notFound('No photo for this pickup');
    if (!(adminCan(user, 'listings') || adminCan(user, 'inspect') || user.org_id === pr.provider_org || user.org_id === pr.partner_org_id)) throw forbidden('Not your pickup');
    const file = path.join(privDir('proof'), path.basename(pr.proof_photo)); if (!fs.existsSync(file)) throw notFound('Photo file missing');
    res.writeHead(200, { 'Content-Type': 'image/' + path.extname(file).slice(1), 'Cache-Control': 'private, max-age=3600' }); res.end(fs.readFileSync(file)); return RAW;
  });

  // ---- route planning for several pickups
  r.post('/api/ngo/route-plan', NGO, ({ user, body }) => {
    const me = q.get('SELECT lat, lng, name FROM organizations WHERE id = ?', user.org_id);
    const start = body.start?.lat !== undefined ? { lat: +body.start.lat, lng: +body.start.lng } : me;
    if (start.lat === null || start.lat === undefined) throw bad('Add your location in Profile first (or allow location)');
    const ids = Array.isArray(body.request_ids) && body.request_ids.length ? body.request_ids.map(Number) : null;
    const rows = q.all(`SELECT pr.id, l.title, l.best_before, o.id AS org_id, o.name, o.address, o.lat, o.lng FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id JOIN organizations o ON o.id = l.org_id
      WHERE pr.partner_org_id = ? AND pr.status = 'accepted' AND o.lat IS NOT NULL`, user.org_id).filter((x) => !ids || ids.includes(x.id));
    if (!rows.length) return { stops: [], km: 0, eta_min: 0, maps_url: null, message: 'No accepted pickups with a location' };
    const byOrg = new Map(); for (const x of rows) { const s = byOrg.get(x.org_id) || { org_id: x.org_id, name: x.name, address: x.address, lat: x.lat, lng: x.lng, requests: [], best_before: x.best_before }; s.requests.push({ id: x.id, title: x.title }); if (x.best_before < s.best_before) s.best_before = x.best_before; byOrg.set(x.org_id, s); }
    const { order, km } = planRoute(start, [...byOrg.values()], me.lat !== null ? me : null);
    const speed = getSetting('pickup').avg_speed_kmh;
    let t = Date.now(), prev = start;
    const stops = order.map((s) => { const leg = haversineKm(prev, s) * 1.3; t += (leg / speed) * 3600e3 + 5 * 60e3; prev = s; return { ...s, leg_km: +leg.toFixed(2), arrive_at: new Date(t).toISOString(), late: Date.parse(s.best_before.replace(' ', 'T') + 'Z') < t }; });
    return { start, stops, km: +(km * 1.3).toFixed(1), eta_min: Math.round((km * 1.3 / speed) * 60 + stops.length * 5), maps_url: mapsLink(start, order, me.lat !== null ? me : null), note: 'Road distance is estimated as 1.3 × straight-line distance.' };
  });

  // ---- volunteers: logins, availability, hours and certificates
  r.patch('/api/ngo/volunteers/:id/details', NGO, requireManager, ({ user, params, body }) => {
    const vo = q.get('SELECT * FROM volunteers WHERE id = ? AND org_id = ?', params.id, user.org_id); if (!vo) throw notFound('Volunteer not found');
    const d = v(body, { availability: ['string', { optional: true, max: 300 }], affiliation: ['string', { optional: true, oneOf: ['', 'nss', 'ncc', 'corporate', 'college', 'individual'] }], email: ['string', { optional: true, email: true, max: 120 }], vehicle: ['string', { optional: true, max: 40 }] });
    q.run('UPDATE volunteers SET availability = ?, affiliation = ?, email = ?, vehicle = ? WHERE id = ?', d.availability ?? vo.availability, d.affiliation ?? vo.affiliation, d.email ?? vo.email, d.vehicle ?? vo.vehicle, vo.id);
    return { ok: true };
  });
  r.post('/api/ngo/volunteers/:id/account', NGO, requireManager, feature('volunteers_login'), ({ user, params, body, ip }) => {
    const vo = q.get('SELECT * FROM volunteers WHERE id = ? AND org_id = ?', params.id, user.org_id); if (!vo) throw notFound('Volunteer not found');
    if (vo.user_id) throw bad('This volunteer already has a login');
    const d = v(body, { email: ['string', { email: true, max: 120 }], password: ['string', { min: 8, max: 200 }] });
    const prob = passwordProblem(d.password, d.email); if (prob) throw bad(prob, { password: prob });
    if (q.get('SELECT id FROM users WHERE email = ?', d.email.toLowerCase())) throw bad('This email already has an account', { email: 'taken' });
    const { id } = q.run("INSERT INTO users (name, email, password_hash, role, status, org_id, org_role, lang) VALUES (?,?,?,'ngo','active',?,'volunteer',?)", vo.name, d.email.toLowerCase(), hashPassword(d.password), user.org_id, user.lang || 'en');
    q.run('UPDATE volunteers SET user_id = ?, email = ? WHERE id = ?', id, d.email.toLowerCase(), vo.id);
    audit(user.id, 'volunteer_login', 'user', id, { volunteer: vo.id }, ip);
    return { user_id: id, message: 'Login created. Share the email and password with the volunteer — they should change it after the first login.' };
  });
  r.get('/api/ngo/volunteers/:id/hours', NGO, ({ user, params }) => {
    const vo = q.get('SELECT * FROM volunteers WHERE id = ? AND org_id = ?', params.id, user.org_id); if (!vo) throw notFound('Volunteer not found');
    return { volunteer: vo, total: q.get('SELECT COALESCE(SUM(hours),0) AS h FROM volunteer_hours WHERE volunteer_id = ?', vo.id).h, hours: q.all('SELECT * FROM volunteer_hours WHERE volunteer_id = ? ORDER BY work_date DESC LIMIT 300', vo.id) };
  });
  r.post('/api/ngo/volunteers/:id/hours', NGO, requireManager, ({ user, params, body }) => {
    const vo = q.get('SELECT * FROM volunteers WHERE id = ? AND org_id = ?', params.id, user.org_id); if (!vo) throw notFound('Volunteer not found');
    const d = v(body, { work_date: ['string', { date: true }], hours: ['number', { min: 0.25, max: 24 }], note: ['string', { optional: true, max: 200 }] });
    if (d.work_date > today()) throw bad('Hours cannot be in the future');
    return { id: q.run('INSERT INTO volunteer_hours (volunteer_id, work_date, hours, note) VALUES (?,?,?,?)', vo.id, d.work_date, d.hours, d.note ?? null).id };
  });
  // DELETE /api/ngo/volunteer-hours/:id → moved to the trash (routes/trash.js)
  r.get('/api/ngo/volunteers/:id/certificate', requireRole('ngo'), async ({ user, params, res, lang }) => {
    const vo = q.get('SELECT * FROM volunteers WHERE id = ? AND org_id = ?', params.id, user.org_id); if (!vo) throw notFound('Volunteer not found');
    if (user.org_role === 'volunteer' && vo.user_id !== user.id) throw forbidden('Not your certificate');
    const h = q.get('SELECT COALESCE(SUM(hours),0) AS h, COUNT(*) AS n, MIN(work_date) AS first, MAX(work_date) AS last FROM volunteer_hours WHERE volunteer_id = ?', vo.id);
    const meals = q.get("SELECT COALESCE(SUM(meals_delivered),0) AS m, COUNT(*) AS n FROM pickup_requests WHERE volunteer_id = ? AND status = 'delivered'", vo.id);
    if (!h.h) throw bad('No volunteer hours recorded yet');
    const hash = appendLedger('certificate', vo.id, { volunteer: vo.name, org_id: user.org_id, hours: h.h, pickups: meals.n, meals: meals.m, from: h.first, to: h.last });
    q.run('UPDATE volunteers SET certificate_hash = ? WHERE id = ?', hash, vo.id);
    const url = `${base()}/verify?h=${hash}`;
    const spec = (lg) => ({ title: L(lg, 'Certificate of volunteering'), subtitle: user.org_name, footer: `WasteLess AI · ${L(lg, 'Verify')}: ${url}`, sections: [
      { paragraphs: [L(lg, 'This certifies that {name} volunteered with {org} to rescue surplus food and deliver it to people in need.', { name: vo.name, org: user.org_name })] },
      { heading: L(lg, 'Record'), bullets: [L(lg, '{h} hours between {a} and {b}', { h: h.h, a: h.first, b: h.last }), L(lg, '{n} pickups delivered, {m} meals', { n: meals.n, m: meals.m }), ...(vo.affiliation ? [L(lg, 'Programme: {p}', { p: vo.affiliation.toUpperCase() })] : [])] },
      { heading: L(lg, 'Verification'), paragraphs: [L(lg, 'Scan the code or open the link to check this certificate in the tamper-proof ledger.'), hash], qr: qrMatrix(url) }] });
    return sendPdf(res, await makePdf(spec, lang), `certificate-${vo.id}.pdf`);
  });
  // the volunteer's own panel
  r.get('/api/volunteer/me', requireRole('ngo'), ({ user }) => {
    const vo = q.get('SELECT * FROM volunteers WHERE user_id = ?', user.id); if (!vo) throw notFound('Your account is not linked to a volunteer profile');
    return { volunteer: vo, org: user.org_name, hours: q.get('SELECT COALESCE(SUM(hours),0) AS h FROM volunteer_hours WHERE volunteer_id = ?', vo.id).h,
      tasks: q.all(`SELECT pr.id, pr.status, l.title, l.meals_estimate, l.best_before, o.name AS provider_name, o.address, o.phone AS provider_phone, o.lat, o.lng FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id JOIN organizations o ON o.id = l.org_id WHERE pr.volunteer_id = ? AND pr.status IN ('accepted','picked_up') ORDER BY l.best_before`, vo.id),
      done: q.all(`SELECT pr.id, pr.delivered_at, pr.meals_delivered, l.title FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id WHERE pr.volunteer_id = ? AND pr.status = 'delivered' ORDER BY pr.delivered_at DESC LIMIT 30`, vo.id) };
  });
  r.patch('/api/volunteer/me', requireRole('ngo'), ({ user, body }) => {
    const d = v(body, { availability: ['string', { optional: true, max: 300 }], phone: ['string', { optional: true, max: 20 }] });
    q.run('UPDATE volunteers SET availability = COALESCE(?, availability), phone = COALESCE(?, phone) WHERE user_id = ?', d.availability ?? null, d.phone ?? null, user.id); return { ok: true };
  });
  r.patch('/api/volunteer/requests/:id', requireRole('ngo'), async ({ user, params, body }) => {
    const vo = q.get('SELECT id FROM volunteers WHERE user_id = ?', user.id);
    const pr = vo && q.get('SELECT id FROM pickup_requests WHERE id = ? AND volunteer_id = ?', params.id, vo.id);
    if (!pr) throw notFound('This pickup is not assigned to you');
    if (!['picked_up', 'delivered'].includes(body.action)) throw bad('action must be picked_up or delivered');
    const { invoke } = await import('../internal.js');
    return invoke({ ...user, org_role: 'manager' }, 'PATCH', `/api/ngo/requests/${pr.id}`, body);
  });

  // ---- 80G receipts (NGO → kitchen, for donated food value)
  r.get('/api/receipts', MEMBER, feature('receipts'), ({ user }) => ({ receipts: q.all(`SELECT r.*, n.name AS ngo_name, p.name AS provider_name FROM receipts r JOIN organizations n ON n.id = r.ngo_org_id JOIN organizations p ON p.id = r.provider_org_id WHERE r.ngo_org_id = ? OR r.provider_org_id = ? ORDER BY r.id DESC`, user.org_id, user.org_id) }));
  r.post('/api/ngo/requests/:id/receipt', NGO, requireManager, feature('receipts'), async ({ user, params, body, ip }) => {
    const pr = q.get("SELECT pr.*, l.org_id AS provider_org, l.title FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id WHERE pr.id = ? AND pr.partner_org_id = ? AND pr.status = 'delivered'", params.id, user.org_id);
    if (!pr) throw bad('Receipts can be made only for delivered pickups');
    if (q.get('SELECT id FROM receipts WHERE request_id = ?', pr.id)) throw bad('A receipt already exists for this pickup');
    if (!user.reg_80g) throw bad('Add your 80G registration number in Profile first');
    const d = v(body, { value_amount: ['number', { min: 1, max: 1e8 }] });
    const year = new Date().getFullYear();
    const n = q.get("SELECT COUNT(*) AS n FROM receipts WHERE ngo_org_id = ? AND strftime('%Y', created_at) = ?", user.org_id, String(year)).n + 1;
    const number = `${user.org_id}/${year}/${String(n).padStart(4, '0')}`;
    const cur = user.currency || 'INR';
    const hash = appendLedger('receipt', pr.id, { number, ngo_org_id: user.org_id, provider_org_id: pr.provider_org, amount: d.value_amount, currency: cur, meals: pr.meals_delivered });
    const { id } = q.run('INSERT INTO receipts (number, request_id, ngo_org_id, provider_org_id, value_amount, currency, reg_no, ledger_hash) VALUES (?,?,?,?,?,?,?,?)', number, pr.id, user.org_id, pr.provider_org, d.value_amount, cur, user.reg_80g, hash);
    notify({ orgId: pr.provider_org, kind: 'receipt', message: `${user.org_name} issued donation receipt ${number} for "${pr.title}".` });
    audit(user.id, 'receipt', 'receipt', id, { number }, ip);
    return { id, number };
  });
  r.get('/api/receipts/:id/pdf', MEMBER, async ({ user, params, res, lang }) => {
    const rc = q.get(`SELECT r.*, n.name AS ngo_name, n.receipt_footer, n.receipt_signatory, n.address AS ngo_address, p.name AS provider_name, p.address AS provider_address, pr.meals_delivered, pr.delivered_at, l.title FROM receipts r JOIN organizations n ON n.id = r.ngo_org_id JOIN organizations p ON p.id = r.provider_org_id
      LEFT JOIN pickup_requests pr ON pr.id = r.request_id LEFT JOIN surplus_listings l ON l.id = pr.listing_id WHERE r.id = ? AND (r.ngo_org_id = ? OR r.provider_org_id = ?)`, params.id, user.org_id, user.org_id);
    if (!rc) throw notFound('Receipt not found');
    const url = `${base()}/verify?h=${rc.ledger_hash}`;
    const spec = (lg) => ({ title: L(lg, 'Donation receipt'), subtitle: `${L(lg, 'Receipt no.')} ${rc.number} · ${rc.created_at.slice(0, 10)}`, footer: `WasteLess AI · ${L(lg, 'Verify')}: ${url}`, sections: [
      { heading: L(lg, 'Received by'), paragraphs: [rc.ngo_name, rc.ngo_address || '', `${L(lg, '80G registration')}: ${rc.reg_no}`] },
      { heading: L(lg, 'Donor'), paragraphs: [rc.provider_name, rc.provider_address || ''] },
      { heading: L(lg, 'Donation in kind'), table: { columns: [L(lg, 'Item'), L(lg, 'Meals'), L(lg, 'Delivered on'), L(lg, 'Value')], rows: [[rc.title || '—', String(rc.meals_delivered ?? '—'), (rc.delivered_at || '').slice(0, 10), `${rc.currency} ${Number(rc.value_amount).toLocaleString('en-IN')}`]] } },
      ...(rc.status === 'cancelled' ? [{ heading: L(lg, 'CANCELLED'), paragraphs: [`${L(lg, 'This receipt was cancelled on')} ${(rc.cancelled_at || '').slice(0, 10)}. ${L(lg, 'Reason')}: ${rc.cancel_reason || '—'}`] }] : []),
      { paragraphs: [L(lg, 'The value of food donated in kind is stated by the receiving organisation. Check with your tax adviser whether it qualifies for a deduction.')] },
      ...(rc.receipt_footer ? [{ paragraphs: [rc.receipt_footer] }] : []),
      // no image signature is added: the receipt names who is responsible, as typed by the NGO
      ...(rc.receipt_signatory ? [{ heading: L(lg, 'Authorised by'), paragraphs: [rc.receipt_signatory] }] : []),
      { heading: L(lg, 'Verification'), paragraphs: [rc.ledger_hash || ''], qr: rc.ledger_hash ? qrMatrix(url) : null }] });
    return sendPdf(res, await makePdf(spec, lang), `receipt-${rc.number.replace(/\//g, '-')}.pdf`);
  });

  // =========================================================== Food Safety Officer (read-only)
  const INSPECT = requireAdmin('inspect');
  r.get('/api/inspect/orgs', INSPECT, ({ user, query }) => {
    const sc = scopeSql(user);
    const rows = q.all(`SELECT o.id, o.name, o.org_type, o.city, o.address, o.verified, (SELECT COUNT(*) FROM surplus_listings l WHERE l.org_id = o.id) AS listings,
      (SELECT COUNT(*) FROM complaints c WHERE c.against_org_id = o.id AND c.kind = 'food_safety') AS food_complaints FROM organizations o WHERE o.kind = 'provider'${sc.sql} ${query.q ? 'AND o.name LIKE ?' : ''} ORDER BY o.name LIMIT 500`, ...sc.params, ...(query.q ? [`%${query.q}%`] : []));
    return { orgs: rows.map((o) => ({ ...o, safety: safetyScore(o.id).score })) };
  });
  r.get('/api/inspect/orgs/:id', INSPECT, ({ user, params }) => {
    if (!inScope(user, +params.id)) throw forbidden('Outside your area');
    const o = q.get('SELECT id, name, org_type, address, city, phone, verified, lat, lng FROM organizations WHERE id = ? AND kind = ?', params.id, 'provider'); if (!o) throw notFound('Organisation not found');
    return { org: o, safety: safetyScore(o.id), documents: q.all('SELECT doc_type, status, created_at FROM org_documents WHERE org_id = ?', o.id),
      checks: q.all('SELECT sc.*, l.title, pr.picked_up_at FROM safety_checks sc JOIN pickup_requests pr ON pr.id = sc.request_id JOIN surplus_listings l ON l.id = pr.listing_id WHERE l.org_id = ? ORDER BY sc.id DESC LIMIT 100', o.id),
      complaints: q.all('SELECT id, kind, description, status, created_at FROM complaints WHERE against_org_id = ? ORDER BY id DESC LIMIT 50', o.id),
      recalls: q.all('SELECT id, reason, created_at, affected FROM recalls WHERE org_id = ? ORDER BY id DESC', o.id).map((x) => ({ ...x, affected: JSON.parse(x.affected || '[]').length })),
      temperature: q.all("SELECT d.name, d.min_c, d.max_c, r.value, r.created_at FROM iot_readings r JOIN iot_devices d ON d.id = r.device_id WHERE d.org_id = ? AND d.kind = 'temperature' AND r.created_at >= date('now','-7 day') ORDER BY r.id DESC LIMIT 500", o.id),
      listings: q.all('SELECT id, title, quantity, unit, is_veg, tags, temp_c, best_before, status, created_at FROM surplus_listings WHERE org_id = ? ORDER BY id DESC LIMIT 50', o.id) };
  });
}
