// Smart redistribution matching: rank partners for a listing (and listings for a partner).
// Weights and radius come from Admin → Platform settings.
import { haversineKm, sqlTimeMs } from './validate.js';
import { getSetting } from '../settings.js';
import { cityMatching } from '../geo.js';
import { q } from '../db.js';

export const maxRadius = (cityId = null) => cityMatching(cityId).radius_km;
// partners within 5 km of an active hunger hotspot get a priority boost (need level 1–5 → up to +10)
function hotspotBoost(partner) {
  if (partner.lat === null || partner.lat === undefined) return 0;
  const hs = q.all('SELECT lat, lng, need_level FROM hotspots WHERE active = 1');
  let best = 0;
  for (const h of hs) { const km = haversineKm(partner, h); if (km !== null && km <= 5) best = Math.max(best, h.need_level * 2); }
  return best;
}
// zero-waste chain: which partners can take which grade of food
export const GRADE_PARTNERS = { human: ['ngo', 'shelter', 'volunteer_group', 'community_kitchen', 'food_bank'], animal: ['animal_shelter', 'gaushala'], compost: ['compost', 'biogas'] };
export const gradeOk = (listing, partner) => (GRADE_PARTNERS[listing.grade || 'human'] || GRADE_PARTNERS.human).includes(partner.org_type);

// score 0..100 = distance + capacity fit + urgency + verified partner (weights are configurable)
export function matchScore(listing, partner, now = Date.now()) {
  const s = cityMatching(listing.city_id || partner.city_id);
  const total = s.w_distance + s.w_capacity + s.w_urgency + s.w_verified || 1;
  const km = haversineKm(listing, partner);
  const dist = km === null ? 0.45 : Math.max(0, 1 - km / s.radius_km);
  const need = listing.meals_estimate || listing.quantity || 1;
  const cap = partner.capacity_meals ? Math.min(1, partner.capacity_meals / need) : 0.4;
  const hoursLeft = (sqlTimeMs(listing.best_before) - now) / 36e5;
  const urgency = hoursLeft <= 0 ? 0 : Math.max(0, Math.min(1, 1 - hoursLeft / 12));
  const raw = s.w_distance * dist + s.w_capacity * cap + s.w_urgency * urgency + s.w_verified * (partner.verified ? 1 : 0);
  const boost = hotspotBoost(partner);
  return { score: Math.min(100, Math.round((raw / total) * 100) + boost), distance_km: km === null ? null : +km.toFixed(2), hours_left: +hoursLeft.toFixed(1), hotspot_boost: boost };
}

// veg-only partners never see non-veg food
export const dietOk = (listing, partner) => !(partner.veg_only && !listing.is_veg) && gradeOk(listing, partner);
