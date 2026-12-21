// Background jobs: listing expiry and cascading partner notifications
import { q, notify } from '../db.js';
import { getSetting } from '../settings.js';
import { matchScore, dietOk, maxRadius } from '../lib/matching.js';
import { publish } from '../live.js';
import { cityMatching } from '../geo.js';
import { fireWebhooks } from './webhooks.js';

export function expireListings() {
  const expired = q.all("SELECT id, org_id, title, grade FROM surplus_listings WHERE status = 'open' AND best_before <= datetime('now')");
  if (!expired.length) return;
  // zero-waste chain: food that expired unclaimed can still go to animals or compost
  for (const l of expired) if ((l.grade || 'human') === 'human') notify({ orgId: l.org_id, kind: 'zero_waste', message: `"${l.title}" expired without a pickup. If it is still fit for animals, list it for an animal shelter — otherwise send it to compost.` });
  q.run("UPDATE surplus_listings SET status = 'expired' WHERE status = 'open' AND best_before <= datetime('now')");
  q.run("UPDATE pickup_requests SET status = 'cancelled' WHERE status = 'requested' AND listing_id IN (SELECT id FROM surplus_listings WHERE status = 'expired')");
  for (const l of expired) publish({ orgIds: [l.org_id], roles: ['ngo', 'admin'] }, { type: 'listing', id: l.id, status: 'expired' });
}

// Rank active partners for a listing; returns those not notified yet
export function rankPartners(listing) {
  const partners = q.all(`SELECT o.* FROM organizations o WHERE o.kind = 'partner'
                          AND EXISTS (SELECT 1 FROM users u WHERE u.org_id = o.id AND u.status = 'active')
                          AND NOT EXISTS (SELECT 1 FROM listing_notifications n WHERE n.listing_id = ? AND n.partner_org_id = o.id)`, listing.id);
  return partners.map((p) => ({ p, m: matchScore(listing, p) }))
    .filter((x) => dietOk(listing, x.p) && (x.m.distance_km === null || x.m.distance_km <= maxRadius(listing.city_id)))
    .sort((a, b) => b.m.score - a.m.score);
}

export function notifyRound(listing, round, providerName) {
  if (listing.city_id === undefined) listing.city_id = q.get('SELECT city_id FROM organizations WHERE id = ?', listing.org_id)?.city_id ?? null;
  const n = cityMatching(listing.city_id).notify_top;
  const ranked = rankPartners(listing).slice(0, n);
  for (const { p, m } of ranked) {
    q.run('INSERT OR IGNORE INTO listing_notifications (listing_id, partner_org_id, round_no) VALUES (?,?,?)', listing.id, p.id, round);
    notify({ orgId: p.id, kind: 'new_listing', message: `New surplus near you: ${listing.title} (${listing.meals_estimate} meals) from ${providerName}` });
  }
  publish({ orgIds: ranked.map((x) => x.p.id), roles: ['admin'] }, { type: 'listing', id: listing.id, status: 'open' });
  if (round === 1) fireWebhooks('listing.created', listing.org_id, { id: listing.id, title: listing.title, meals: listing.meals_estimate, best_before: listing.best_before, grade: listing.grade || 'human' });
  return ranked.length;
}

// If nobody requested a listing within N minutes, tell the next best partners (up to R rounds)
export function cascadeNotifications() {
  const s = getSetting('matching');
  const due = q.all(`SELECT l.*, o.lat, o.lng, o.city_id, o.name AS provider_name, MAX(n.round_no) AS round, MAX(n.notified_at) AS last
                     FROM surplus_listings l JOIN organizations o ON o.id = l.org_id
                     LEFT JOIN listing_notifications n ON n.listing_id = l.id
                     WHERE l.status = 'open' AND l.best_before > datetime('now')
                     AND NOT EXISTS (SELECT 1 FROM pickup_requests pr WHERE pr.listing_id = l.id AND pr.status IN ('requested','accepted'))
                     GROUP BY l.id HAVING round IS NOT NULL AND round < ? AND last <= datetime('now', ?)`, s.cascade_rounds, `-${s.cascade_minutes} minutes`);
  let sent = 0;
  for (const l of due) {
    const k = notifyRound(l, l.round + 1, l.provider_name);
    sent += k;
    if (!k && l.round + 1 >= s.cascade_rounds) notify({ orgId: l.org_id, kind: 'no_partner', message: `No partner has taken "${l.title}" yet. Consider calling a partner directly.` });
  }
  return sent;
}
