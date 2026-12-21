import { submitStory } from './provider.js';
// NGO / Redistribution Partner panel API
import { q, tx, audit, notify } from '../db.js';
import { requireRole, requireManager } from '../lib/auth.js';
import { v, today, addDays, sqlTimeMs } from '../lib/validate.js';
import { bad, notFound, rateLimit, HttpError } from '../lib/http.js';
import crypto from 'node:crypto';
import { matchScore, maxRadius, dietOk } from '../lib/matching.js';
import { sha256 } from '../lib/secrets.js';
import { getSetting } from '../settings.js';
import { appendLedger } from '../services/ledger.js';
import { fireWebhooks } from '../services/webhooks.js';
import { saveProofPhoto } from './impact.js';

const guard = requireRole('ngo');

export default function (r) {
  r.get('/api/ngo/summary', guard, ({ user }) => {
    const s = q.get(`SELECT COUNT(*) FILTER (WHERE status='delivered') AS delivered,
                     COALESCE(SUM(meals_delivered) FILTER (WHERE status='delivered'),0) AS meals,
                     COUNT(*) FILTER (WHERE status IN ('accepted','picked_up')) AS active,
                     COUNT(*) FILTER (WHERE status='requested') AS waiting
                     FROM pickup_requests WHERE partner_org_id = ?`, user.org_id);
    const trend = q.all(`SELECT date(delivered_at) AS date, SUM(meals_delivered) AS meals FROM pickup_requests
                         WHERE partner_org_id = ? AND status='delivered' AND delivered_at >= datetime('now','-30 days')
                         GROUP BY date(delivered_at) ORDER BY date`, user.org_id);
    return { ...s, trend };
  });

  // Open listings ranked by match score for this partner
  r.get('/api/ngo/listings', guard, ({ user, query }) => {
    const me = q.get('SELECT * FROM organizations WHERE id = ?', user.org_id);
    const radius = Math.min(100, Number(query.radius) || maxRadius());
    const rows = q.all(`SELECT l.*, o.name AS provider_name, o.org_type AS provider_type, o.address, o.city, o.lat, o.lng, o.phone AS provider_phone,
                        (SELECT status FROM pickup_requests pr WHERE pr.listing_id = l.id AND pr.partner_org_id = ?) AS my_request,
                        (SELECT ROUND(AVG(rt.rating),1) FROM ratings rt JOIN pickup_requests p2 ON p2.id = rt.request_id
                         JOIN surplus_listings l2 ON l2.id = p2.listing_id WHERE l2.org_id = l.org_id) AS provider_rating
                        FROM surplus_listings l JOIN organizations o ON o.id = l.org_id
                        WHERE l.status = 'open' AND l.best_before > datetime('now')`, user.org_id);
    // v1.14: handover-code fields never leave the kitchen side
    const listings = rows.map(({ otp_hash, otp_plain, ...l }) => ({ ...l, has_photo: !!l.photo, photo: undefined, ...matchScore(l, me) })) // eslint-disable-line no-unused-vars
      .filter((l) => dietOk(l, me) && (l.distance_km === null || l.distance_km <= radius))
      .sort((a, b) => b.score - a.score);
    return { listings, radius_km: radius, has_location: me.lat !== null, me: me.lat !== null ? { lat: me.lat, lng: me.lng, name: me.name } : null };
  });

  r.post('/api/ngo/listings/:id/request', guard, ({ user, params, body, ip }) => {
    const l = q.get(`SELECT l.*, o.lat, o.lng, o.name AS provider_name FROM surplus_listings l JOIN organizations o ON o.id = l.org_id
                     WHERE l.id = ?`, params.id);
    if (!l) throw notFound('Listing not found');
    if (l.status !== 'open') throw bad('This listing is no longer available');
    // v1.08: food past its best-before time cannot be requested
    if (l.best_before && sqlTimeMs(l.best_before) <= Date.now()) throw bad('This food is past its best-before time and can no longer be requested');
    const me = q.get('SELECT * FROM organizations WHERE id = ?', user.org_id);
    const m = matchScore(l, me);
    const note = body?.note ? String(body.note).slice(0, 300) : null;
    // the check and the insert happen together, so the same NGO cannot request twice and a closed listing cannot be requested
    const id = tx(() => {
      if (q.get("SELECT status FROM surplus_listings WHERE id = ?", l.id).status !== 'open') throw bad('This listing is no longer available');
      if (q.get('SELECT id FROM pickup_requests WHERE listing_id = ? AND partner_org_id = ?', l.id, user.org_id)) throw bad('You have already requested this listing');
      return q.run(`INSERT INTO pickup_requests (listing_id, partner_org_id, requested_by, match_score, distance_km, note)
                    VALUES (?,?,?,?,?,?)`, l.id, user.org_id, user.id, m.score, m.distance_km, note).id;
    });
    notify({ orgId: l.org_id, kind: 'new_request', message: `${me.name} requested "${l.title}" (match ${m.score}/100).` });
    audit(user.id, 'request_create', 'pickup_request', id, { listing: l.id }, ip);
    return { id, match: m };
  });

  r.get('/api/ngo/requests', guard, ({ user }) => ({
    requests: q.all(`SELECT pr.*, vo.name AS volunteer_name, rt.rating, sc.condition_ok, l.title, l.meals_estimate, l.quantity, l.unit, l.best_before, l.pickup_start, l.pickup_end, l.is_veg,
                     o.name AS provider_name, o.address, o.city, o.phone AS provider_phone, o.lat, o.lng
                     FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id JOIN organizations o ON o.id = l.org_id
                     LEFT JOIN volunteers vo ON vo.id = pr.volunteer_id LEFT JOIN ratings rt ON rt.request_id = pr.id LEFT JOIN safety_checks sc ON sc.request_id = pr.id
                     WHERE pr.partner_org_id = ? ORDER BY CASE pr.status WHEN 'accepted' THEN 0 WHEN 'picked_up' THEN 1 WHEN 'requested' THEN 2 ELSE 3 END, pr.id DESC
                     LIMIT 200`, user.org_id),
  }));

  // Status updates: picked_up → delivered (with meals), or cancel
  r.patch('/api/ngo/requests/:id', guard, ({ user, params, body, ip }) => {
    const pr = q.get(`SELECT pr.*, l.title, l.org_id AS provider_org, l.meals_estimate FROM pickup_requests pr
                      JOIN surplus_listings l ON l.id = pr.listing_id WHERE pr.id = ? AND pr.partner_org_id = ?`, params.id, user.org_id);
    if (!pr) throw notFound('Request not found');
    const action = body.action;
    if (action === 'picked_up') {
      // a food safety check is required at pickup; failing food can be refused
      if (pr.status !== 'accepted') throw bad('Only accepted pickups can be marked as picked up');
      const bb = q.get('SELECT best_before FROM surplus_listings WHERE id = ?', pr.listing_id)?.best_before;
      if (bb && sqlTimeMs(bb) <= Date.now() && !body.refuse) throw bad('This food is past its best-before time. Do not collect it; refuse the pickup instead.');
      const c = v(body, { condition_ok: ['bool', {}], packaging_ok: ['bool', {}], temperature_ok: ['bool', {}], notes: ['string', { optional: true, max: 500 }] });
      const passed = c.condition_ok && c.packaging_ok && c.temperature_ok;
      const lst = q.get('SELECT otp_hash FROM surplus_listings WHERE id = ?', pr.listing_id);
      const otpGiven = String(body.otp || '').trim();
      if (otpGiven && lst.otp_hash) {
        // v1.08: at most 5 wrong codes per pickup in 15 minutes (a 4-digit code must not be guessable)
        const okCode = crypto.timingSafeEqual(Buffer.from(sha256(pr.listing_id + ':' + otpGiven)), Buffer.from(lst.otp_hash));
        if (!okCode) { try { rateLimit('otp:' + pr.id, 5, 15 * 60e3); } catch { throw new HttpError(429, 'Too many wrong codes. Wait 15 minutes or ask the kitchen to check the code.'); } throw bad('Wrong handover code — ask the kitchen for the 4-digit code', { otp: 'wrong code' }); }
      }
      if (!otpGiven && getSetting('pickup').require_otp && lst.otp_hash) throw bad('Enter the 4-digit handover code from the kitchen', { otp: 'required' });
      if (!passed && !c.notes) throw bad('Describe the problem with the food', { notes: 'required when a check fails' });
      tx(() => {
        q.run(`INSERT INTO safety_checks (request_id, condition_ok, packaging_ok, temperature_ok, notes, checked_by) VALUES (?,?,?,?,?,?)
               ON CONFLICT(request_id) DO UPDATE SET condition_ok=excluded.condition_ok, packaging_ok=excluded.packaging_ok,
               temperature_ok=excluded.temperature_ok, notes=excluded.notes`, pr.id, c.condition_ok, c.packaging_ok, c.temperature_ok, c.notes ?? null, user.id);
        if (passed || !body.refuse) {
          const ch = q.run("UPDATE pickup_requests SET status='picked_up', picked_up_at=datetime('now'), otp_verified_at=CASE WHEN ? THEN datetime('now') ELSE otp_verified_at END WHERE id=? AND status='accepted'", otpGiven ? 1 : 0, pr.id).changes;
          if (!ch) throw bad('This pickup was already updated. Refresh the page.');
          q.run("UPDATE surplus_listings SET status='picked_up' WHERE id=?", pr.listing_id);
        } else {
          q.run("UPDATE pickup_requests SET status='cancelled' WHERE id=?", pr.id);
          q.run("UPDATE surplus_listings SET status='cancelled' WHERE id=?", pr.listing_id);
          q.run(`INSERT INTO complaints (from_org_id, against_org_id, request_id, kind, description, created_by) VALUES (?,?,?,'food_safety',?,?)`,
            user.org_id, pr.provider_org, pr.id, `Food refused at pickup: ${c.notes}`, user.id);
        }
      });
      if (!passed && body.refuse) {
        notify({ orgId: pr.provider_org, kind: 'food_refused', message: `${user.org_name} refused "${pr.title}" at pickup: ${c.notes}` });
        for (const a of q.all("SELECT id FROM users WHERE role='admin' AND status='active'")) notify({ userId: a.id, kind: 'complaint', message: `Food safety: ${user.org_name} refused food from a provider.` });
      } else { notify({ orgId: pr.provider_org, kind: 'picked_up', message: `"${pr.title}" has been picked up by ${user.org_name}.` }); fireWebhooks('request.picked_up', pr.provider_org, { request_id: pr.id }); }
    } else if (action === 'delivered') {
      if (pr.status !== 'picked_up') throw bad('Mark the pickup first, then the delivery');
      const d = v(body, { meals_delivered: ['number', { min: 0, max: 1e5, int: true }], place: ['string', { min: 2, max: 120 }],
        group_type: ['string', { oneOf: ['shelter', 'slum', 'old_age_home', 'orphanage', 'street', 'hospital', 'other'] }],
        people_served: ['number', { min: 0, max: 1e5, int: true }] });
      if (d.meals_delivered > pr.meals_estimate * 1.5) throw bad('Meals delivered looks much higher than the listing', { meals_delivered: 'too high' });
      const pk = getSetting('pickup');
      if (pk.require_photo && !body.photo) throw bad('Add a photo of the food being handed over', { photo: 'required' });
      const photo = body.photo ? saveProofPhoto(body.photo, pr.id) : null;
      const plat = Number.isFinite(+body.lat) && body.lat !== null && body.lat !== '' ? +body.lat : null, plng = Number.isFinite(+body.lng) && body.lng !== null && body.lng !== '' ? +body.lng : null;
      const brating = body.beneficiary_rating ? Math.max(1, Math.min(5, Math.round(+body.beneficiary_rating))) : null;
      const thanks = body.thanks_note ? String(body.thanks_note).trim().slice(0, 300) : null;
      tx(() => {
        // only once: a second "delivered" for the same pickup cannot count the meals twice
        const ch = q.run("UPDATE pickup_requests SET status='delivered', delivered_at=datetime('now'), meals_delivered=?, vol_lat=NULL, vol_lng=NULL WHERE id=? AND status='picked_up'", d.meals_delivered, pr.id).changes;
        if (!ch) throw bad('This pickup was already updated. Refresh the page.');
        q.run("UPDATE surplus_listings SET status='delivered' WHERE id=?", pr.listing_id);
        q.run('INSERT INTO distributions (request_id, place, group_type, people_served) VALUES (?,?,?,?)', pr.id, d.place, d.group_type, d.people_served);
        q.run('UPDATE pickup_requests SET proof_photo = COALESCE(?, proof_photo), proof_lat = ?, proof_lng = ?, beneficiary_rating = ?, thanks_note = ? WHERE id = ?', photo, plat, plng, brating, thanks, pr.id);
        // volunteer hours are logged automatically from pickup to delivery (at least 0.5 h, at most 8 h)
        if (pr.volunteer_id && pr.accepted_at) {
          const hrs = Math.min(8, Math.max(0.5, Math.round(((Date.now() - Date.parse(pr.accepted_at.replace(' ', 'T') + 'Z')) / 3600e3) * 2) / 2));
          q.run('INSERT INTO volunteer_hours (volunteer_id, request_id, work_date, hours, note) VALUES (?,?,?,?,?)', pr.volunteer_id, pr.id, today(), hrs, `Pickup: ${pr.title}`);
        }
      });
      const hash = appendLedger('delivery', pr.id, { provider_org_id: pr.provider_org, partner_org_id: user.org_id, meals: d.meals_delivered, people: d.people_served, place: d.place, photo: !!photo, gps: plat !== null, otp: !!pr.otp_verified_at });
      fireWebhooks('request.delivered', pr.provider_org, { request_id: pr.id, meals: d.meals_delivered, ledger_hash: hash });
      if (thanks) notify({ orgId: pr.provider_org, kind: 'thanks', message: `Message from the people you fed via ${user.org_name}: “${thanks}”` });
      notify({ orgId: pr.provider_org, kind: 'delivered', message: `"${pr.title}" was delivered: ${d.meals_delivered} meals reached people. Thank you!` });
    } else if (action === 'cancel') {
      if (!['requested', 'accepted'].includes(pr.status)) throw bad('This request can no longer be cancelled');
      tx(() => {
        if (!q.run("UPDATE pickup_requests SET status='cancelled' WHERE id=? AND status IN ('requested','accepted')", pr.id).changes) throw bad('This request can no longer be cancelled');
        if (pr.status === 'accepted') q.run("UPDATE surplus_listings SET status='open' WHERE id=? AND status='reserved'", pr.listing_id);
      });
      notify({ orgId: pr.provider_org, kind: 'request_cancelled', message: `${user.org_name} cancelled their request for "${pr.title}".` });
    } else if (action === 'assign') {
      if (!['accepted', 'picked_up'].includes(pr.status)) throw bad('Assign a volunteer to an accepted pickup');
      const vol = body.volunteer_id ? q.get('SELECT * FROM volunteers WHERE id = ? AND org_id = ? AND active = 1', body.volunteer_id, user.org_id) : null;
      if (body.volunteer_id && !vol) throw bad('Volunteer not found');
      q.run('UPDATE pickup_requests SET volunteer_id = ? WHERE id = ?', vol?.id ?? null, pr.id);
      if (vol) notify({ orgId: pr.provider_org, kind: 'volunteer', message: `${vol.name}${vol.phone ? ' (' + vol.phone + ')' : ''} will collect "${pr.title}".` });
    } else throw bad('action must be picked_up, delivered, cancel or assign');
    audit(user.id, 'request_' + action, 'pickup_request', pr.id, null, ip);
    return { ok: true };
  });

  r.post('/api/ngo/stories', guard, ({ user, body }) => submitStory(user, body));

  // ---- rating of the provider after delivery
  r.post('/api/ngo/requests/:id/rating', guard, ({ user, params, body }) => {
    const pr = q.get("SELECT * FROM pickup_requests WHERE id = ? AND partner_org_id = ? AND status = 'delivered'", params.id, user.org_id);
    if (!pr) throw bad('You can rate only delivered pickups');
    const d = v(body, { rating: ['number', { min: 1, max: 5, int: true }], comment: ['string', { optional: true, max: 500 }] });
    q.run(`INSERT INTO ratings (request_id, rating, comment) VALUES (?,?,?) ON CONFLICT(request_id) DO UPDATE SET rating = excluded.rating, comment = excluded.comment`,
      pr.id, d.rating, d.comment ?? null);
    return { ok: true };
  });

  // ---- volunteers
  r.get('/api/ngo/volunteers', guard, ({ user }) => ({
    volunteers: q.all(`SELECT v.*, (SELECT COUNT(*) FROM pickup_requests pr WHERE pr.volunteer_id = v.id AND pr.status = 'delivered') AS deliveries
                       FROM volunteers v WHERE v.org_id = ? ORDER BY v.active DESC, v.name`, user.org_id),
  }));
  r.post('/api/ngo/volunteers', guard, requireManager, ({ user, body }) => {
    const d = v(body, { name: ['string', { min: 2, max: 80 }], phone: ['string', { optional: true, max: 20 }], vehicle: ['string', { optional: true, max: 40 }], email: ['string', { optional: true, email: true }] });
    if (d.phone && !/^[+\d][\d\s-]{6,18}$/.test(d.phone)) throw bad('Phone number looks wrong', { phone: 'invalid' });
    return { id: q.run('INSERT INTO volunteers (org_id, name, phone, vehicle, email) VALUES (?,?,?,?,?)', user.org_id, d.name, d.phone ?? null, d.vehicle ?? null, d.email ? d.email.toLowerCase() : null).id };
  });
  r.patch('/api/ngo/volunteers/:id', guard, requireManager, ({ user, params, body }) => {
    const vo = q.get('SELECT * FROM volunteers WHERE id = ? AND org_id = ?', params.id, user.org_id);
    if (!vo) throw notFound('Volunteer not found');
    // v1.14: name, vehicle and email can be edited too
    const d = v(body, { active: ['bool', { optional: true }], phone: ['string', { optional: true, max: 20 }], name: ['string', { optional: true, min: 2, max: 80 }], vehicle: ['string', { optional: true, max: 40 }], email: ['string', { optional: true, max: 120 }] });
    if (d.phone && !/^[+\d][\d\s-]{6,18}$/.test(d.phone)) throw bad('Phone number looks wrong', { phone: 'invalid' });
    if (d.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email)) throw bad('Email looks wrong', { email: 'invalid' });
    q.run('UPDATE volunteers SET active = ?, phone = ?, name = ?, vehicle = ?, email = ? WHERE id = ?', d.active ?? vo.active, d.phone ?? vo.phone, d.name ?? vo.name, d.vehicle ?? vo.vehicle,
      d.email === undefined ? vo.email : (d.email ? d.email.toLowerCase() : null), vo.id);
    return { ok: true };
  });

  // ---- upcoming pickups (schedule)
  // v1.14: ?all=1 (calendar) also returns waiting and delivered pickups of the last 120 days
  r.get('/api/ngo/schedule', guard, ({ user, query }) => {
    const all = query?.all === '1';
    return { pickups: q.all(`SELECT pr.id, pr.status, l.title, l.meals_estimate, l.best_before, COALESCE(l.pickup_start, l.created_at) AS start_at, l.pickup_end,
                    pr.meals_delivered, pr.delivered_at, o.name AS provider_name, o.address, o.city, o.phone AS provider_phone, vo.name AS volunteer_name
                    FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id JOIN organizations o ON o.id = l.org_id
                    LEFT JOIN volunteers vo ON vo.id = pr.volunteer_id
                    WHERE pr.partner_org_id = ? AND ${all ? "pr.status IN ('requested','accepted','picked_up','delivered') AND COALESCE(l.pickup_start, l.created_at) >= datetime('now','-120 days')" : "pr.status IN ('accepted','picked_up')"}
                    ORDER BY start_at LIMIT 1000`, user.org_id) };
  });

  // ---- reports
  r.get('/api/ngo/reports', guard, ({ user, query }) => {
    const from = /^\d{4}-\d{2}-\d{2}$/.test(query.from || '') ? query.from : addDays(today(), -90);
    const to = /^\d{4}-\d{2}-\d{2}$/.test(query.to || '') ? query.to : today();
    const o = user.org_id, w = "pr.partner_org_id = ? AND pr.status = 'delivered' AND date(pr.delivered_at) BETWEEN ? AND ?";
    return {
      from, to,
      totals: q.get(`SELECT COUNT(*) AS rescues, COALESCE(SUM(pr.meals_delivered),0) AS meals, COALESCE(SUM(ds.people_served),0) AS people
                     FROM pickup_requests pr LEFT JOIN distributions ds ON ds.request_id = pr.id WHERE ${w}`, o, from, to),
      byMonth: q.all(`SELECT strftime('%Y-%m', pr.delivered_at) AS month, SUM(pr.meals_delivered) AS meals FROM pickup_requests pr WHERE ${w} GROUP BY 1 ORDER BY 1`, o, from, to),
      byProvider: q.all(`SELECT po.name AS provider, COUNT(*) AS rescues, SUM(pr.meals_delivered) AS meals FROM pickup_requests pr
                         JOIN surplus_listings l ON l.id = pr.listing_id JOIN organizations po ON po.id = l.org_id WHERE ${w} GROUP BY po.id ORDER BY meals DESC`, o, from, to),
      byGroup: q.all(`SELECT ds.group_type, COUNT(*) AS deliveries, SUM(ds.people_served) AS people FROM distributions ds
                      JOIN pickup_requests pr ON pr.id = ds.request_id WHERE ${w} GROUP BY 1 ORDER BY people DESC`, o, from, to),
      distributions: q.all(`SELECT ds.*, l.title, pr.meals_delivered, pr.delivered_at FROM distributions ds JOIN pickup_requests pr ON pr.id = ds.request_id
                            JOIN surplus_listings l ON l.id = pr.listing_id WHERE ${w} ORDER BY pr.delivered_at DESC LIMIT 200`, o, from, to),
    };
  });
}
