// Multi-country / multi-city helpers: city-level settings, country lookups, automatic city creation.
import { q } from './db.js';
import { getSetting } from './settings.js';

export const countryOfOrg = (orgId) => q.get(`SELECT co.* FROM organizations o JOIN cities ci ON ci.id = o.city_id JOIN countries co ON co.id = ci.country_id WHERE o.id = ?`, orgId);
export const defaultCountry = () => q.get("SELECT * FROM countries WHERE active = 1 ORDER BY id LIMIT 1");

// Matching settings for a city = platform settings + the city's own overrides
export function cityMatching(cityId) {
  const base = getSetting('matching');
  if (!cityId) return base;
  const c = q.get('SELECT settings FROM cities WHERE id = ?', cityId);
  let o = {}; try { o = c?.settings ? JSON.parse(c.settings) : {}; } catch { /* ignore */ }
  const out = { ...base };
  for (const k of Object.keys(base)) if (o[k] !== undefined && o[k] !== null && o[k] !== '') out[k] = Number(o[k]);
  return out;
}

// Find a city by name in a country, creating it when the admin allows automatic cities
export const cityName = (name) => String(name || '').trim().replace(/\s+/g, ' ').split(' ').map((w) => (w === w.toLowerCase() ? w.charAt(0).toUpperCase() + w.slice(1) : w)).join(' ');

export function ensureCity(countryId, name, lat = null, lng = null, state = null) {
  // v1.11: "ghazipur" → "Ghazipur" (only words typed fully in lower case are changed, so "McLeod Ganj" stays as typed)
  const clean = cityName(name);
  if (!countryId || clean.length < 2) return null;
  const found = q.get('SELECT * FROM cities WHERE country_id = ? AND lower(name) = lower(?)', countryId, clean);
  if (found) return found;
  if (!getSetting('geo').auto_create_cities) return null;
  const { id } = q.run("INSERT INTO cities (country_id, name, state, lat, lng, status) VALUES (?,?,?,?,?, 'live')", countryId, clean, state ? String(state).slice(0, 80) : null, lat, lng);
  return q.get('SELECT * FROM cities WHERE id = ?', id);
}

// Holidays that apply to an organisation: platform calendar + its country's calendar
export function holidaysFor(orgId) {
  const co = orgId ? countryOfOrg(orgId) : null;
  const rows = q.all('SELECT holiday_date AS d, name FROM holidays');
  if (co) rows.push(...q.all('SELECT holiday_date AS d, name FROM country_holidays WHERE country_code = ?', co.code));
  return rows;
}

// First start: India is the home country of the project (configuration, not sample data); cities come from existing organisations
export function bootstrapGeo() {
  if (!q.get('SELECT id FROM countries LIMIT 1')) {
    q.run("INSERT INTO countries (code, name, currency, timezone, phone_code, units, privacy_law, languages, meal_value) VALUES ('IN','India','INR','Asia/Kolkata','+91','metric','DPDP Act 2023','en,hi,hinglish',50)");
  }
  const india = q.get("SELECT id FROM countries WHERE code = 'IN'") || defaultCountry();
  for (const o of q.all("SELECT id, city, lat, lng FROM organizations WHERE city_id IS NULL AND city IS NOT NULL AND trim(city) <> ''")) {
    const c = ensureCity(india.id, o.city, o.lat, o.lng) || q.get('SELECT * FROM cities WHERE country_id = ? AND lower(name) = lower(?)', india.id, o.city.trim());
    if (c) q.run('UPDATE organizations SET city_id = ? WHERE id = ?', c.id, o.id);
  }
}
