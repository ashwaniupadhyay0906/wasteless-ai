// Food Provider panel API (restaurants, canteens, hotels, vendors)
import { q, tx, audit, notify } from '../db.js';
import { requireRole, requireManager } from '../lib/auth.js';
import { v, today, addDays, toSqlTime, sqlTimeMs } from '../lib/validate.js';
import { bad, notFound } from '../lib/http.js';
import { notifyRound } from '../services/jobs.js';
import { publish } from '../live.js';
import { forecastForOrg, alertsForOrg } from '../ml/service.js';
import { randomDigits, sha256 } from '../lib/secrets.js';
import { fireWebhooks } from '../services/webhooks.js';
import { getSetting } from '../settings.js';

// v1.18: environmental estimate from delivered meals, using the factors the admin sets (Platform settings → impact)
function impactEstimate(meals) {
  const s = getSetting('impact');
  const kg = (meals || 0) * s.meal_kg;
  return { food_kg: Math.round(kg), co2_kg: Math.round(kg * s.co2_per_kg), water_l: Math.round(kg * s.water_l_per_kg), factors: { meal_kg: s.meal_kg, co2_per_kg: s.co2_per_kg, water_l_per_kg: s.water_l_per_kg } };
}

const guard = requireRole('provider');
const SLOTS = ['breakfast', 'lunch', 'dinner', 'snacks', 'all_day'];
const ownItem = (orgId, id) => { const it = q.get('SELECT * FROM food_items WHERE id = ? AND org_id = ?', id, orgId); if (!it) throw notFound('Item not found'); return it; };
const ownListing = (orgId, id) => { const l = q.get('SELECT * FROM surplus_listings WHERE id = ? AND org_id = ?', id, orgId); if (!l) throw notFound('Listing not found'); return l; };

export const TAGS = ['nuts', 'gluten', 'dairy', 'egg', 'soy', 'seafood', 'jain', 'halal', 'satvik', 'vegan'];

// v1.19: one story handler for kitchens and NGOs (consent and photos)
export function submitStory(user, body) {
    const d = v(body, { title: ['string', { min: 5, max: 120 }], body: ['string', { min: 20, max: 2000 }],
      category: ['string', { optional: true, oneOf: ['donation', 'community', 'volunteer', 'kitchen', 'impact', 'other'], default: 'other' }] });
    // v1.19: the person confirms consent before a story can be published
    const c = body.consent || {};
    if (!c.true_story || !c.permission) throw bad('Please confirm the consent statements', { consent: 'required' });
    if (Array.isArray(body.media) && body.media.length && !c.photo_people) throw bad('Please confirm you have permission for the people in the photos', { consent: 'photos' });
    const media = Array.isArray(body.media) ? body.media.map(Number).filter((x) => Number.isInteger(x) && q.get('SELECT id FROM media WHERE id = ? AND uploaded_by = ?', x, user.id)).slice(0, 4) : [];
    const consent = JSON.stringify({ true_story: true, permission: true, photo_people: !!c.photo_people, no_private_data: !!c.no_private_data, version: '2026-12', at: new Date().toISOString() });
    const { id } = q.run('INSERT INTO stories (title, body, org_id, author_id, category, consent, media) VALUES (?,?,?,?,?,?,?)', d.title, d.body, user.org_id, user.id, d.category, consent, JSON.stringify(media));
    return { id, message: 'Story submitted for admin review.' };
}

// v1.19: append-only stock ledger
export function stockMove(user, batchId, name, kind, qty, unit, balance, reason) {
  q.run('INSERT INTO stock_moves (org_id, batch_id, item_name, kind, qty, unit, balance, reason, user_id) VALUES (?,?,?,?,?,?,?,?,?)',
    user.org_id, batchId, name, kind, Math.round(qty * 1000) / 1000, unit, balance === null ? null : Math.round(balance * 1000) / 1000, reason || null, user.id);
}

export default function (r) {
  r.get('/api/provider/summary', guard, ({ user }) => {
    const o = user.org_id;
    const since = addDays(today(), -30);
    const totals = q.get(`SELECT COALESCE(SUM(prepared),0) AS prepared, COALESCE(SUM(sold),0) AS sold, COALESCE(SUM(wasted),0) AS wasted
                          FROM daily_logs WHERE org_id = ? AND log_date >= ?`, o, since);
    const listings = q.all('SELECT status, COUNT(*) AS n FROM surplus_listings WHERE org_id = ? GROUP BY status', o);
    const donated = q.get(`SELECT COALESCE(SUM(pr.meals_delivered),0) AS meals, COUNT(*) AS rescues FROM pickup_requests pr
                           JOIN surplus_listings l ON l.id = pr.listing_id WHERE l.org_id = ? AND pr.status = 'delivered'`, o);
    const trend = q.all(`SELECT log_date AS date, SUM(prepared) AS prepared, SUM(sold) AS sold, SUM(wasted) AS wasted
                         FROM daily_logs WHERE org_id = ? AND log_date >= ? GROUP BY log_date ORDER BY log_date`, o, since);
    const items = q.get('SELECT COUNT(*) AS n FROM food_items WHERE org_id = ? AND active = 1', o).n;
    const pending = q.get(`SELECT COUNT(*) AS n FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id
                           WHERE l.org_id = ? AND pr.status = 'requested'`, o).n;
    // v1.18: pickup requests by status and the impact estimate for the overview donuts
    const pickups = q.all(`SELECT pr.status, COUNT(*) AS n FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id WHERE l.org_id = ? GROUP BY pr.status`, o);
    return { totals, waste_rate: totals.prepared ? totals.wasted / totals.prepared : null, listings, donated, trend, items, pending_requests: pending, pickups, estimate: impactEstimate(donated.meals) };
  });

  // ---- Menu items
  r.get('/api/provider/items', guard, ({ user }) => ({
    items: q.all(`SELECT i.*, (SELECT COUNT(*) FROM daily_logs d WHERE d.item_id = i.id) AS history_days,
                  (SELECT MAX(log_date) FROM daily_logs d WHERE d.item_id = i.id) AS last_log
                  FROM food_items i WHERE i.org_id = ? ORDER BY i.active DESC, i.name`, user.org_id),
  }));
  r.post('/api/provider/items', guard, requireManager, ({ user, body, ip }) => {
    const d = v(body, {
      name: ['string', { min: 2, max: 80 }],
      category: ['string', { optional: true, max: 40 }],
      unit: ['string', { optional: true, max: 20, default: 'meals' }],
      shelf_life_hours: ['number', { optional: true, min: 1, max: 240, int: true, default: 6 }],
      is_veg: ['bool', { optional: true, default: 1 }],
      meal_slot: ['string', { optional: true, oneOf: SLOTS, default: 'all_day' }],
      kcal: ['number', { optional: true, min: 0, max: 5000 }], protein_g: ['number', { optional: true, min: 0, max: 500 }],
      food_type: ['string', { optional: true, oneOf: ['cooked_veg', 'cooked_nonveg', 'rice', 'dairy', 'bakery', 'raw_veg', 'fruit', 'packaged', 'dry'], default: 'cooked_veg' }],
    });
    if (q.get('SELECT id FROM food_items WHERE org_id = ? AND name = ?', user.org_id, d.name)) throw bad('You already have an item with this name', { name: 'duplicate' });
    const tags = Array.isArray(body.tags) ? JSON.stringify(body.tags.filter((x) => TAGS.includes(x))) : null;
    const { id } = q.run('INSERT INTO food_items (org_id, name, category, unit, shelf_life_hours, is_veg, meal_slot, kcal, protein_g, food_type, tags) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      user.org_id, d.name, d.category ?? null, d.unit, d.shelf_life_hours, d.is_veg, d.meal_slot, d.kcal ?? null, d.protein_g ?? null, d.food_type, tags);
    const ex = v(body, { price: ['number', { optional: true, min: 0, max: 1e6 }], serving_size: ['string', { optional: true, max: 40 }], description: ['string', { optional: true, max: 300 }] });
    q.run('UPDATE food_items SET price = ?, serving_size = ?, description = ? WHERE id = ?', ex.price ?? null, ex.serving_size ?? null, ex.description ?? null, id);
    audit(user.id, 'item_create', 'food_item', id, { name: d.name }, ip);
    return { id };
  });
  r.patch('/api/provider/items/:id', guard, requireManager, ({ user, params, body }) => {
    const it = ownItem(user.org_id, params.id);
    const d = v(body, {
      name: ['string', { optional: true, min: 2, max: 80 }], category: ['string', { optional: true, max: 40 }],
      unit: ['string', { optional: true, max: 20 }], shelf_life_hours: ['number', { optional: true, min: 1, max: 240, int: true }],
      is_veg: ['bool', { optional: true }], active: ['bool', { optional: true }], meal_slot: ['string', { optional: true, oneOf: SLOTS }],
      kcal: ['number', { optional: true, min: 0, max: 5000 }], protein_g: ['number', { optional: true, min: 0, max: 500 }],
      food_type: ['string', { optional: true, oneOf: ['cooked_veg', 'cooked_nonveg', 'rice', 'dairy', 'bakery', 'raw_veg', 'fruit', 'packaged', 'dry'] }],
      price: ['number', { optional: true, min: 0, max: 1e6 }], serving_size: ['string', { optional: true, max: 40 }], description: ['string', { optional: true, max: 300 }],
    });
    // v1.19: selling price, serving size and a short description
    for (const k of ['price', 'serving_size', 'description']) if (k in body) q.run(`UPDATE food_items SET ${k} = ? WHERE id = ?`, body[k] === '' || body[k] === null ? null : d[k] ?? null, it.id);
    const m = { ...it, ...d };
    if (Array.isArray(body.tags)) m.tags = JSON.stringify(body.tags.filter((x) => TAGS.includes(x)));
    q.run('UPDATE food_items SET name=?, category=?, unit=?, shelf_life_hours=?, is_veg=?, active=?, meal_slot=?, kcal=?, protein_g=?, food_type=?, tags=? WHERE id=?',
      m.name, m.category, m.unit, m.shelf_life_hours, m.is_veg, m.active, m.meal_slot, m.kcal ?? null, m.protein_g ?? null, m.food_type || 'cooked_veg', m.tags ?? null, it.id);
    return { ok: true };
  });

  // ---- Daily logs (training data)
  r.get('/api/provider/logs', guard, ({ user, query }) => {
    const from = query.from || addDays(today(), -14);
    return { logs: q.all(`SELECT d.*, i.name AS item, i.unit FROM daily_logs d JOIN food_items i ON i.id = d.item_id
                          WHERE d.org_id = ? AND d.log_date >= ? ORDER BY d.log_date DESC, i.name`, user.org_id, from) };
  });
  // Upsert one or many entries: { entries: [{item_id, log_date, prepared, sold, wasted, special_event}] }
  r.post('/api/provider/logs', guard, ({ user, body, ip }) => {
    const list = Array.isArray(body.entries) ? body.entries : [body];
    if (!list.length || list.length > 200) throw bad('Send between 1 and 200 entries');
    const rows = list.map((e) => {
      const d = v(e, {
        item_id: ['number', { int: true }], log_date: ['string', { date: true }],
        prepared: ['number', { min: 0, max: 1e6 }], sold: ['number', { min: 0, max: 1e6 }],
        wasted: ['number', { optional: true, min: 0, max: 1e6, default: 0 }],
        special_event: ['bool', { optional: true, default: 0 }], notes: ['string', { optional: true, max: 200 }],
        waste_reason: ['string', { optional: true, oneOf: ['over_prepared', 'spoiled', 'plate_waste', 'storage', 'other'] }],
        ran_out: ['bool', { optional: true, default: 0 }], unmet: ['number', { optional: true, min: 0, max: 1e6, default: 0 }],
      });
      if (d.log_date > today()) throw bad('Logs cannot be in the future', { log_date: 'future date' });
      if (d.sold > d.prepared) throw bad('Sold cannot be more than prepared', { sold: 'more than prepared' });
      if (d.wasted > d.prepared - d.sold + 1e-9) throw bad('Wasted cannot be more than what was left over', { wasted: 'too high' });
      ownItem(user.org_id, d.item_id);
      return d;
    });
    tx(() => {
      for (const d of rows) {
        q.run(`INSERT INTO daily_logs (org_id, item_id, log_date, prepared, sold, wasted, special_event, notes, waste_reason, ran_out, unmet) VALUES (?,?,?,?,?,?,?,?,?,?,?)
               ON CONFLICT(item_id, log_date) DO UPDATE SET prepared=excluded.prepared, sold=excluded.sold, wasted=excluded.wasted,
               special_event=excluded.special_event, notes=excluded.notes, waste_reason=excluded.waste_reason, ran_out=excluded.ran_out, unmet=excluded.unmet`,
          user.org_id, d.item_id, d.log_date, d.prepared, d.sold, d.wasted, d.special_event, d.notes ?? null, d.wasted > 0 ? d.waste_reason ?? null : null, d.ran_out, d.ran_out ? d.unmet : 0);
      }
    });
    audit(user.id, 'logs_upsert', 'daily_log', null, { count: rows.length }, ip);
    return { saved: rows.length };
  });

  // ---- Forecast & alerts
  r.get('/api/provider/forecast', guard, ({ user, query }) => forecastForOrg(user.org_id, Math.min(14, Math.max(1, Number(query.days) || 7))));
  r.get('/api/provider/alerts', guard, async ({ user }) => ({ alerts: await alertsForOrg(user.org_id) }));

  // ---- Surplus listings
  r.get('/api/provider/listings', guard, ({ user }) => ({
    listings: q.all(`SELECT l.*, (SELECT COUNT(*) FROM pickup_requests pr WHERE pr.listing_id = l.id AND pr.status = 'requested') AS pending_requests,
                     (SELECT o.name FROM pickup_requests pr JOIN organizations o ON o.id = pr.partner_org_id
                      WHERE pr.listing_id = l.id AND pr.status IN ('accepted','picked_up','delivered') LIMIT 1) AS partner_name
                     FROM surplus_listings l WHERE l.org_id = ? ORDER BY l.id DESC LIMIT 100`, user.org_id),
  }));
  r.post('/api/provider/listings', guard, requireManager, ({ user, body, ip }) => {
    const d = v(body, {
      title: ['string', { min: 3, max: 100 }], description: ['string', { optional: true, max: 500 }],
      item_id: ['number', { optional: true, int: true }],
      quantity: ['number', { min: 0.1, max: 1e5 }], unit: ['string', { optional: true, max: 20, default: 'meals' }],
      meals_estimate: ['number', { min: 1, max: 1e5, int: true }], is_veg: ['bool', { optional: true, default: 1 }],
      best_before: ['string', { datetime: true }],
      pickup_start: ['string', { optional: true, datetime: true }], pickup_end: ['string', { optional: true, datetime: true }],
      grade: ['string', { optional: true, oneOf: ['human', 'animal', 'compost'], default: 'human' }],
      category: ['string', { optional: true, oneOf: ['cooked', 'raw', 'packaged', 'bakery', 'fruit_veg'], default: 'cooked' }],
      emergency_id: ['number', { optional: true, int: true }], temp_c: ['number', { optional: true, min: -30, max: 120 }],
    });
    if (d.item_id) ownItem(user.org_id, d.item_id);
    const tags = Array.isArray(body.tags) ? body.tags.filter((x) => TAGS.includes(x)) : [];
    if (d.emergency_id && !q.get("SELECT id FROM emergencies WHERE id = ? AND status = 'active'", d.emergency_id)) throw bad('This emergency is closed');
    if (Date.parse(d.best_before) <= Date.now()) throw bad('Best-before time must be in the future', { best_before: 'in the past' });
    // v1.18: the pickup window must close before the food's safe-to-eat time
    if (d.pickup_end && Date.parse(d.pickup_end) > Date.parse(d.best_before)) throw bad('Pickup must end before the best-before time', { pickup_end: 'after best before' });
    if (d.pickup_start && d.pickup_end && Date.parse(d.pickup_start) >= Date.parse(d.pickup_end)) throw bad('Pickup start must be before pickup end', { pickup_start: 'after end' });
    const itemTags = d.item_id ? JSON.parse(q.get('SELECT tags FROM food_items WHERE id = ?', d.item_id)?.tags || '[]') : [];
    const { id } = q.run(`INSERT INTO surplus_listings (org_id, item_id, title, description, quantity, unit, meals_estimate, is_veg, best_before, pickup_start, pickup_end, grade, category, tags, emergency_id, temp_c)
                          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      user.org_id, d.item_id ?? null, d.title, d.description ?? null, d.quantity, d.unit, d.meals_estimate, d.is_veg,
      toSqlTime(d.best_before), d.pickup_start ? toSqlTime(d.pickup_start) : null, d.pickup_end ? toSqlTime(d.pickup_end) : null,
      d.grade, d.category, JSON.stringify([...new Set([...tags, ...itemTags])]), d.emergency_id ?? null, d.temp_c ?? null);
    audit(user.id, 'listing_create', 'listing', id, { title: d.title, meals: d.meals_estimate }, ip);

    // Notify the best-matching active partners (round 1); the cascade job reaches more partners later if needed
    const listing = { ...q.get('SELECT * FROM surplus_listings WHERE id = ?', id), lat: user.lat, lng: user.lng, city_id: user.city_id };
    const notified = notifyRound(listing, 1, user.org_name);
    return { id, notified };
  });
  r.patch('/api/provider/listings/:id', guard, requireManager, ({ user, params, body, ip }) => {
    const l = ownListing(user.org_id, params.id);
    if (body.status === 'cancelled') {
      if (!['open', 'reserved'].includes(l.status)) throw bad('Only open or reserved listings can be cancelled');
      tx(() => {
        q.run("UPDATE surplus_listings SET status = 'cancelled' WHERE id = ?", l.id);
        for (const pr of q.all("SELECT * FROM pickup_requests WHERE listing_id = ? AND status IN ('requested','accepted')", l.id)) {
          q.run("UPDATE pickup_requests SET status = 'cancelled' WHERE id = ?", pr.id);
          notify({ orgId: pr.partner_org_id, kind: 'listing_cancelled', message: `"${l.title}" was cancelled by ${user.org_name}.` });
        }
      });
      audit(user.id, 'listing_cancel', 'listing', l.id, null, ip);
      return { ok: true };
    }
    if (l.status !== 'open') throw bad('Only open listings can be edited');
    const d = v(body, { title: ['string', { optional: true, min: 3, max: 100 }], description: ['string', { optional: true, max: 500 }],
      quantity: ['number', { optional: true, min: 0.1 }], meals_estimate: ['number', { optional: true, min: 1, int: true }],
      best_before: ['string', { optional: true, datetime: true }] });
    const m = { ...l, ...d, best_before: d.best_before ? toSqlTime(d.best_before) : l.best_before };
    q.run('UPDATE surplus_listings SET title=?, description=?, quantity=?, meals_estimate=?, best_before=? WHERE id=?',
      m.title, m.description, m.quantity, m.meals_estimate, m.best_before, l.id);
    return { ok: true };
  });

  // ---- Pickup requests on my listings
  r.get('/api/provider/requests', guard, ({ user }) => {
    const rows = q.all(`SELECT pr.*, l.title, l.otp_plain, l.meals_estimate, l.quantity, l.unit, l.best_before, l.status AS listing_status, vo.name AS volunteer_name, vo.phone AS volunteer_phone,
                        o.lat AS partner_lat, o.lng AS partner_lng, o.name AS partner_name, o.org_type AS partner_type, o.phone AS partner_phone, o.verified AS partner_verified, o.capacity_meals
                        FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id
                        JOIN organizations o ON o.id = pr.partner_org_id LEFT JOIN volunteers vo ON vo.id = pr.volunteer_id
                        WHERE l.org_id = ? ORDER BY CASE pr.status WHEN 'requested' THEN 0 WHEN 'accepted' THEN 1 ELSE 2 END, pr.match_score DESC, pr.id DESC
                        LIMIT 200`, user.org_id);
    return { requests: rows };
  });
  r.patch('/api/provider/requests/:id', guard, requireManager, ({ user, params, body, ip }) => {
    const action = body.action;
    if (!['accept', 'reject', 'reschedule'].includes(action)) throw bad('action must be accept, reject or reschedule');
    const pr = q.get(`SELECT pr.*, l.org_id, l.title, l.status AS listing_status, l.best_before FROM pickup_requests pr
                      JOIN surplus_listings l ON l.id = pr.listing_id WHERE pr.id = ?`, params.id);
    if (!pr || pr.org_id !== user.org_id) throw notFound('Request not found');
    // v1.19: a new pickup time can be agreed after accepting (must stay before best-before)
    if (action === 'reschedule') {
      if (pr.status !== 'accepted') throw bad('Only an accepted pickup can be rescheduled');
      const d = v(body, { pickup_at: ['string', { datetime: true }], reason: ['string', { optional: true, max: 200 }] });
      const t = Date.parse(d.pickup_at);
      if (t <= Date.now()) throw bad('Choose a time in the future', { pickup_at: 'past' });
      if (t > sqlTimeMs(pr.best_before)) throw bad('Pickup must be before the best-before time', { pickup_at: 'after best-before' });
      q.run('UPDATE pickup_requests SET pickup_at = ? WHERE id = ?', toSqlTime(d.pickup_at), pr.id);
      notify({ orgId: pr.partner_org_id, kind: 'request_rescheduled', message: `New pickup time for "${pr.title}": ${toSqlTime(d.pickup_at).slice(0, 16)}${d.reason ? ' — ' + d.reason : ''}` });
      audit(user.id, 'request_reschedule', 'pickup_request', pr.id, { pickup_at: d.pickup_at }, ip);
      return { ok: true };
    }
    if (pr.status !== 'requested') throw bad('This request has already been handled');
    if (action === 'reject') {
      // v1.19: a reason is required so the NGO knows why
      const d = v(body, { reason: ['string', { optional: true, max: 200 }] });
      const reason = d.reason || null;
      if (!q.run("UPDATE pickup_requests SET status = 'rejected', reject_reason = ? WHERE id = ? AND status = 'requested'", reason, pr.id).changes) throw bad('This request has already been handled');
      notify({ orgId: pr.partner_org_id, kind: 'request_rejected', message: `Your request for "${pr.title}" was not accepted.${reason ? ' Reason: ' + reason : ''}` });
      audit(user.id, 'request_reject', 'pickup_request', pr.id, { reason }, ip);
      return { ok: true };
    }
    const part = v(body, { quantity: ['number', { optional: true, min: 0.01, max: 1e6 }] }).quantity;
    const full = q.get('SELECT * FROM surplus_listings WHERE id = ?', pr.listing_id);
    if (part !== undefined && part > full.quantity) throw bad('You cannot give more than the listed quantity', { quantity: 'too much' });
    if (pr.listing_status !== 'open') throw bad('This listing is no longer open');
    if (sqlTimeMs(pr.best_before) <= Date.now()) throw bad('This listing has expired');
    tx(() => {
      // v1.08: both changes are conditional, so two accepts at the same moment cannot give the food to two NGOs
      if (!q.run("UPDATE surplus_listings SET status = 'reserved' WHERE id = ? AND status = 'open'", pr.listing_id).changes) throw bad('This listing is no longer open');
      if (!q.run("UPDATE pickup_requests SET status = 'accepted', accepted_at = datetime('now') WHERE id = ? AND status = 'requested'", pr.id).changes) throw bad('This request has already been handled');
      // v1.19: partial approval — the rest of the food stays listed as a new open listing
      if (part !== undefined && part < full.quantity) {
        const cols = q.all('PRAGMA table_info(surplus_listings)').map((c) => c.name).filter((c) => !['id', 'status', 'quantity', 'otp_plain', 'otp_hash', 'created_at'].includes(c));
        const rest = q.run(`INSERT INTO surplus_listings (${cols.join(', ')}, status, quantity) SELECT ${cols.join(', ')}, 'open', ? FROM surplus_listings WHERE id = ?`, Math.round((full.quantity - part) * 1000) / 1000, full.id);
        // other NGOs that asked keep their request, now on the remaining food
        q.run("UPDATE pickup_requests SET listing_id = ? WHERE listing_id = ? AND id != ? AND status = 'requested'", rest.id, full.id, pr.id);
        q.run('UPDATE surplus_listings SET quantity = ? WHERE id = ?', part, full.id);
        q.run('UPDATE pickup_requests SET approved_qty = ? WHERE id = ?', part, pr.id);
      }
      // handover code: the kitchen tells it to the collector, who enters it when marking the pickup
      const otp = randomDigits(4);
      q.run("UPDATE surplus_listings SET status = 'reserved', otp_plain = ?, otp_hash = ? WHERE id = ?", otp, sha256(pr.listing_id + ':' + otp), pr.listing_id);
      for (const other of q.all("SELECT * FROM pickup_requests WHERE listing_id = ? AND id != ? AND status = 'requested'", pr.listing_id, pr.id)) {
        q.run("UPDATE pickup_requests SET status = 'rejected' WHERE id = ?", other.id);
        notify({ orgId: other.partner_org_id, kind: 'request_rejected', message: `"${pr.title}" was assigned to another partner.` });
      }
    });
    notify({ orgId: pr.partner_org_id, kind: 'request_accepted', message: `Pickup confirmed: "${pr.title}" from ${user.org_name}. Please collect before the best-before time.` });
    fireWebhooks('request.accepted', user.org_id, { request_id: pr.id, listing_id: pr.listing_id, partner_org_id: pr.partner_org_id });
    audit(user.id, 'request_accept', 'pickup_request', pr.id, null, ip);
    return { ok: true };
  });

  r.post('/api/provider/stories', guard, ({ user, body }) => submitStory(user, body));

  // ---- Special days (feed the forecast)
  r.get('/api/provider/events', guard, ({ user }) => ({
    events: q.all('SELECT * FROM org_events WHERE org_id = ? AND event_date >= ? ORDER BY event_date', user.org_id, addDays(today(), -30)),
  }));
  r.post('/api/provider/events', guard, requireManager, ({ user, body }) => {
    const d = v(body, { event_date: ['string', { date: true }], name: ['string', { min: 2, max: 80 }],
      end_date: ['string', { optional: true, date: true }], category: ['string', { optional: true, oneOf: ['festival', 'holiday', 'exam', 'sports', 'campus', 'wedding', 'custom'], default: 'custom' }],
      demand_pct: ['number', { optional: true, min: -100, max: 500 }], repeat_yearly: ['bool', { optional: true, default: 0 }], note: ['string', { optional: true, max: 200 }] });
    if (d.end_date && d.end_date < d.event_date) throw bad('End date must be on or after the start date', { end_date: 'before start' });
    if (d.end_date && (Date.parse(d.end_date) - Date.parse(d.event_date)) / 864e5 > 31) throw bad('An event can be at most 31 days long', { end_date: 'too long' });
    q.run(`INSERT INTO org_events (org_id, event_date, name, end_date, category, demand_pct, repeat_yearly, note) VALUES (?,?,?,?,?,?,?,?)
      ON CONFLICT(org_id, event_date) DO UPDATE SET name = excluded.name, end_date = excluded.end_date, category = excluded.category, demand_pct = excluded.demand_pct, repeat_yearly = excluded.repeat_yearly, note = excluded.note`,
      user.org_id, d.event_date, d.name, d.end_date ?? null, d.category, d.demand_pct ?? null, d.repeat_yearly, d.note ?? null);
    // past days are also marked in the daily log so the model learns from them
    if (d.event_date <= today()) q.run('UPDATE daily_logs SET special_event = 1 WHERE org_id = ? AND log_date = ?', user.org_id, d.event_date);
    return { ok: true };
  });
  // DELETE /api/provider/events/:id → moved to the trash (routes/trash.js)

  // ---- Inventory & expiry
  r.get('/api/provider/inventory', guard, ({ user, query }) => ({
    batches: q.all(`SELECT *, (julianday(expiry_at) - julianday('now')) * 24 AS hours_left FROM inventory_batches
                    WHERE org_id = ? ${query.all ? '' : "AND status = 'in_stock'"} ORDER BY status = 'in_stock' DESC, expiry_at LIMIT 300`, user.org_id),
  }));
  r.post('/api/provider/inventory', guard, ({ user, body, ip }) => {
    const d = v(body, { name: ['string', { min: 2, max: 80 }], kind: ['string', { optional: true, oneOf: ['raw', 'cooked'], default: 'raw' }],
      quantity: ['number', { min: 0.01, max: 1e6 }], unit: ['string', { optional: true, max: 20, default: 'kg' }], expiry_at: ['string', { datetime: true }],
      batch_no: ['string', { optional: true, max: 40 }], unit_price: ['number', { optional: true, min: 0, max: 1e7 }], supplier_id: ['number', { optional: true, int: true }],
      location: ['string', { optional: true, max: 60 }], min_level: ['number', { optional: true, min: 0, max: 1e6 }] });
    if (d.supplier_id && !q.get('SELECT id FROM suppliers WHERE id = ? AND org_id = ?', d.supplier_id, user.org_id)) throw bad('Supplier not found', { supplier_id: 'unknown' });
    const { id } = q.run('INSERT INTO inventory_batches (org_id, name, kind, quantity, unit, expiry_at, batch_no, unit_price, supplier_id, location, min_level) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      user.org_id, d.name, d.kind, d.quantity, d.unit, toSqlTime(d.expiry_at), d.batch_no ?? null, d.unit_price ?? null, d.supplier_id ?? null, d.location ?? null, d.min_level ?? null);
    stockMove(user, id, d.name, 'received', d.quantity, d.unit, d.quantity, body.reason ? String(body.reason).slice(0, 120) : 'Added by hand');
    audit(user.id, 'inventory_add', 'inventory', id, { name: d.name }, ip);
    return { id };
  });
  r.patch('/api/provider/inventory/:id', guard, ({ user, params, body }) => {
    const b = q.get('SELECT * FROM inventory_batches WHERE id = ? AND org_id = ?', params.id, user.org_id);
    if (!b) throw notFound('Batch not found');
    const d = v(body, { status: ['string', { optional: true, oneOf: ['in_stock', 'used', 'donated', 'discarded'] }], quantity: ['number', { optional: true, min: 0 }],
      location: ['string', { optional: true, max: 60 }], min_level: ['number', { optional: true, min: 0, max: 1e6 }], reason: ['string', { optional: true, max: 120 }] });
    // v1.18 rule kept on the server too: expired stock is never donated
    if (d.status === 'donated' && sqlTimeMs(b.expiry_at) <= Date.now()) throw bad('Expired stock cannot be donated');
    q.run('UPDATE inventory_batches SET status = ?, quantity = ? WHERE id = ?', d.status ?? b.status, d.quantity ?? b.quantity, b.id);
    if ('location' in body) q.run('UPDATE inventory_batches SET location = ? WHERE id = ?', d.location ?? null, b.id);
    if ('min_level' in body) q.run('UPDATE inventory_batches SET min_level = ? WHERE id = ?', d.min_level ?? null, b.id);
    // v1.19: every change is written to the stock ledger
    const nq = d.quantity ?? b.quantity;
    if (d.status && d.status !== b.status) stockMove(user, b.id, b.name, d.status === 'in_stock' ? 'restored' : d.status, d.status === 'in_stock' ? nq : -b.quantity, b.unit, d.status === 'in_stock' ? nq : 0, d.reason);
    else if (d.quantity !== undefined && d.quantity !== b.quantity) stockMove(user, b.id, b.name, d.quantity < b.quantity ? 'used' : 'adjusted', d.quantity - b.quantity, b.unit, d.quantity, d.reason);
    return { ok: true };
  });

  // ---- Reports
  r.get('/api/provider/reports', guard, ({ user, query }) => {
    const from = /^\d{4}-\d{2}-\d{2}$/.test(query.from || '') ? query.from : addDays(today(), -30);
    const to = /^\d{4}-\d{2}-\d{2}$/.test(query.to || '') ? query.to : today();
    const o = user.org_id;
    return {
      from, to,
      byItem: q.all(`SELECT i.name AS item, i.unit, SUM(d.prepared) AS prepared, SUM(d.sold) AS sold, SUM(d.wasted) AS wasted, COUNT(*) AS days
                     FROM daily_logs d JOIN food_items i ON i.id = d.item_id WHERE d.org_id = ? AND d.log_date BETWEEN ? AND ?
                     GROUP BY i.id ORDER BY SUM(d.wasted) DESC`, o, from, to),
      byReason: q.all(`SELECT COALESCE(waste_reason, 'not_given') AS reason, SUM(wasted) AS wasted FROM daily_logs
                       WHERE org_id = ? AND log_date BETWEEN ? AND ? AND wasted > 0 GROUP BY 1 ORDER BY 2 DESC`, o, from, to),
      byWeek: q.all(`SELECT strftime('%Y-W%W', log_date) AS week, SUM(prepared) AS prepared, SUM(sold) AS sold, SUM(wasted) AS wasted
                     FROM daily_logs WHERE org_id = ? AND log_date BETWEEN ? AND ? GROUP BY 1 ORDER BY 1`, o, from, to),
      donations: q.get(`SELECT COUNT(*) AS rescues, COALESCE(SUM(pr.meals_delivered),0) AS meals FROM pickup_requests pr
                        JOIN surplus_listings l ON l.id = pr.listing_id WHERE l.org_id = ? AND pr.status = 'delivered'
                        AND date(pr.delivered_at) BETWEEN ? AND ?`, o, from, to),
    };
  });

  // ---- Impact & certificate data (all-time)
  r.get('/api/provider/impact', guard, ({ user }) => {
    const o = user.org_id;
    const don = q.get(`SELECT COUNT(*) AS rescues, COALESCE(SUM(pr.meals_delivered),0) AS meals, COUNT(DISTINCT pr.partner_org_id) AS partners,
                       MIN(pr.delivered_at) AS first FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id
                       WHERE l.org_id = ? AND pr.status = 'delivered'`, o);
    const people = q.get(`SELECT COALESCE(SUM(ds.people_served),0) AS n FROM distributions ds JOIN pickup_requests pr ON pr.id = ds.request_id
                          JOIN surplus_listings l ON l.id = pr.listing_id WHERE l.org_id = ?`, o).n;
    const first30 = q.get(`SELECT SUM(prepared) AS p, SUM(wasted) AS w FROM daily_logs WHERE org_id = ? AND log_date <
                           date((SELECT MIN(log_date) FROM daily_logs WHERE org_id = ?), '+30 days')`, o, o);
    const last30 = q.get(`SELECT SUM(prepared) AS p, SUM(wasted) AS w FROM daily_logs WHERE org_id = ? AND log_date >= date('now','-30 days')`, o);
    const rating = q.get(`SELECT AVG(rt.rating) AS avg, COUNT(*) AS n FROM ratings rt JOIN pickup_requests pr ON pr.id = rt.request_id
                          JOIN surplus_listings l ON l.id = pr.listing_id WHERE l.org_id = ?`, o);
    return { org: { name: user.org_name, city: user.city }, ...don, people_served: people,
      waste_rate_first_month: first30?.p ? first30.w / first30.p : null, waste_rate_last_30: last30?.p ? last30.w / last30.p : null, rating, estimate: impactEstimate(don.meals),
      // v1.18: delivered donations by month and by partner (confirmed records only)
      by_month: q.all(`SELECT substr(pr.delivered_at,1,7) AS month, SUM(pr.meals_delivered) AS meals, COUNT(*) AS rescues FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id WHERE l.org_id = ? AND pr.status = 'delivered' AND pr.delivered_at IS NOT NULL GROUP BY 1 ORDER BY 1 DESC LIMIT 12`, o).reverse(),
      by_partner: q.all(`SELECT po.name AS partner, po.verified, SUM(pr.meals_delivered) AS meals, COUNT(*) AS rescues, MAX(pr.delivered_at) AS last FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id JOIN organizations po ON po.id = pr.partner_org_id WHERE l.org_id = ? AND pr.status = 'delivered' GROUP BY po.id ORDER BY meals DESC LIMIT 20`, o),
      recent: q.all(`SELECT pr.id, pr.delivered_at, pr.meals_delivered, l.title, po.name AS partner FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id JOIN organizations po ON po.id = pr.partner_org_id WHERE l.org_id = ? AND pr.status = 'delivered' ORDER BY pr.delivered_at DESC LIMIT 10`, o) };
  });
}
