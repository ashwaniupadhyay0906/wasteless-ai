// Multi-country / multi-city: countries, cities (with their own settings and launch status), waiting list,
// country holiday calendars (manual or imported from the internet) and the city dashboard for regional admins.
import { q, audit, notify } from '../db.js';
import { requireAdmin, scopeSql } from '../lib/auth.js';
import { v, haversineKm } from '../lib/validate.js';
import { bad, notFound, forbidden, rateLimit } from '../lib/http.js';
import { cfg } from '../config-store.js';
import { languageList, reloadLanguages, LANGS } from '../i18n.js';
import { setBlob } from '../config-store.js';
import { DEFAULT_SETTINGS } from '../settings.js';

const CITY_KEYS = Object.keys(DEFAULT_SETTINGS.matching);
const canGeo = (user) => user.admin_role === 'super' || !user.admin_role || user.admin_role === 'country_admin';

export default function (r) {
  // ---------- public
  r.get('/api/public/geo', () => ({
    countries: q.all('SELECT id, code, name, currency, phone_code, units, privacy_law, languages FROM countries WHERE active = 1 ORDER BY name'),
    cities: q.all("SELECT c.id, c.country_id, c.name, c.state, c.lat, c.lng, c.status FROM cities c JOIN countries co ON co.id = c.country_id WHERE co.active = 1 AND c.status <> 'paused' ORDER BY c.name"),
  }));
  r.get('/api/public/languages', () => ({ languages: languageList() }));
  r.post('/api/public/waitlist', ({ body, ip }) => {
    rateLimit('wait:' + ip, 10, 3600e3);
    const d = v(body, { name: ['string', { min: 2, max: 80 }], email: ['string', { email: true, max: 120 }], city_id: ['number', { optional: true, int: true }],
      city_name: ['string', { optional: true, max: 60 }], kind: ['string', { optional: true, oneOf: ['provider', 'ngo', 'volunteer', 'other'], default: 'provider' }] });
    if (!d.city_id && !d.city_name) throw bad('Tell us your city', { city_name: 'required' });
    q.run('INSERT INTO city_waitlist (city_id, city_name, name, email, kind) VALUES (?,?,?,?,?)', d.city_id ?? null, d.city_name ?? null, d.name, d.email.toLowerCase(), d.kind);
    return { message: 'Thank you! We will email you when WasteLess AI opens in your city.' };
  });

  // ---------- countries
  r.get('/api/admin/geo', requireAdmin(), ({ user }) => {
    const sc = user.scope_country_id ? ' WHERE co.id = ' + Number(user.scope_country_id) : user.scope_city_id ? ` WHERE co.id = (SELECT country_id FROM cities WHERE id = ${Number(user.scope_city_id)})` : '';
    return {
      countries: q.all(`SELECT co.*, (SELECT COUNT(*) FROM cities c WHERE c.country_id = co.id) AS cities,
        (SELECT COUNT(*) FROM organizations o JOIN cities c ON c.id = o.city_id WHERE c.country_id = co.id) AS organizations FROM countries co${sc} ORDER BY co.name`),
      cities: q.all(`SELECT c.*, co.code AS country_code, co.name AS country_name,
        (SELECT COUNT(*) FROM organizations o WHERE o.city_id = c.id AND o.kind = 'provider') AS providers,
        (SELECT COUNT(*) FROM organizations o WHERE o.city_id = c.id AND o.kind = 'partner') AS partners,
        (SELECT COUNT(*) FROM city_waitlist w WHERE w.city_id = c.id) AS waitlist
        FROM cities c JOIN countries co ON co.id = c.country_id${sc.replace('co.id', 'c.country_id')} ORDER BY co.name, c.name`),
      waitlist: q.all('SELECT w.*, c.name AS city FROM city_waitlist w LEFT JOIN cities c ON c.id = w.city_id ORDER BY w.id DESC LIMIT 300'),
      city_setting_keys: CITY_KEYS,
    };
  });
  r.post('/api/admin/countries', requireAdmin('geo'), ({ user, body, ip }) => {
    if (user.scope_country_id || user.scope_city_id) throw forbidden('Only a super admin can add countries');
    const d = v(body, { code: ['string', { min: 2, max: 2 }], name: ['string', { min: 2, max: 60 }], currency: ['string', { min: 3, max: 3 }], timezone: ['string', { min: 3, max: 60 }],
      phone_code: ['string', { min: 2, max: 6 }], units: ['string', { oneOf: ['metric', 'imperial'] }], privacy_law: ['string', { optional: true, max: 80 }],
      languages: ['string', { optional: true, max: 120, default: 'en' }], meal_value: ['number', { optional: true, min: 0, max: 100000, default: 50 }] });
    try { new Intl.DateTimeFormat('en', { timeZone: d.timezone }); } catch { throw bad('Unknown time zone (use e.g. Asia/Dubai)', { timezone: 'invalid' }); }
    const { id } = q.run('INSERT INTO countries (code, name, currency, timezone, phone_code, units, privacy_law, languages, meal_value) VALUES (?,?,?,?,?,?,?,?,?)',
      d.code.toUpperCase(), d.name, d.currency.toUpperCase(), d.timezone, d.phone_code, d.units, d.privacy_law ?? null, d.languages, d.meal_value);
    audit(user.id, 'country_add', 'country', id, d, ip);
    return { id };
  });
  r.patch('/api/admin/countries/:id', requireAdmin('geo'), ({ user, params, body, ip }) => {
    const c = q.get('SELECT * FROM countries WHERE id = ?', params.id); if (!c) throw notFound('Country not found');
    if (user.scope_city_id || (user.scope_country_id && user.scope_country_id !== c.id)) throw forbidden('This country is outside your area');
    const d = v(body, { name: ['string', { optional: true, min: 2, max: 60 }], currency: ['string', { optional: true, min: 3, max: 3 }], timezone: ['string', { optional: true, max: 60 }],
      phone_code: ['string', { optional: true, max: 6 }], units: ['string', { optional: true, oneOf: ['metric', 'imperial'] }], privacy_law: ['string', { optional: true, max: 80 }],
      languages: ['string', { optional: true, max: 120 }], meal_value: ['number', { optional: true, min: 0, max: 100000 }], active: ['bool', { optional: true }] });
    if (d.timezone) { try { new Intl.DateTimeFormat('en', { timeZone: d.timezone }); } catch { throw bad('Unknown time zone (use e.g. Asia/Dubai)', { timezone: 'invalid' }); } }
    for (const [k, val] of Object.entries(d)) q.run(`UPDATE countries SET ${k} = ? WHERE id = ?`, k === 'currency' ? String(val).toUpperCase() : val, c.id);
    audit(user.id, 'country_update', 'country', c.id, d, ip);
    return { ok: true };
  });

  // ---------- cities
  r.post('/api/admin/cities', requireAdmin('geo'), ({ user, body, ip }) => {
    const d = v(body, { country_id: ['number', { int: true }], name: ['string', { min: 2, max: 60 }], state: ['string', { optional: true, max: 60 }],
      lat: ['number', { optional: true, min: -90, max: 90 }], lng: ['number', { optional: true, min: -180, max: 180 }], status: ['string', { optional: true, oneOf: ['live', 'coming_soon', 'paused'], default: 'coming_soon' }] });
    if (user.scope_country_id && user.scope_country_id !== d.country_id) throw forbidden('This country is outside your area');
    if (user.scope_city_id) throw forbidden('Only a super admin or country admin can add cities');
    const { id } = q.run('INSERT INTO cities (country_id, name, state, lat, lng, status) VALUES (?,?,?,?,?,?)', d.country_id, d.name, d.state ?? null, d.lat ?? null, d.lng ?? null, d.status);
    audit(user.id, 'city_add', 'city', id, d, ip);
    return { id };
  });
  r.patch('/api/admin/cities/:id', requireAdmin(), ({ user, params, body, ip }) => {
    const c = q.get('SELECT * FROM cities WHERE id = ?', params.id); if (!c) throw notFound('City not found');
    if ((user.scope_city_id && user.scope_city_id !== c.id) || (user.scope_country_id && user.scope_country_id !== c.country_id)) throw forbidden('This city is outside your area');
    if (!canGeo(user) && user.admin_role !== 'city_admin') throw forbidden('Your admin role does not include this section');
    const d = v(body, { name: ['string', { optional: true, min: 2, max: 60 }], state: ['string', { optional: true, max: 60 }], lat: ['number', { optional: true, min: -90, max: 90 }],
      lng: ['number', { optional: true, min: -180, max: 180 }], status: ['string', { optional: true, oneOf: ['live', 'coming_soon', 'paused'] }] });
    for (const [k, val] of Object.entries(d)) q.run(`UPDATE cities SET ${k} = ? WHERE id = ?`, val, c.id);
    if (body.settings && typeof body.settings === 'object') {
      const s = {};
      for (const [k, val] of Object.entries(body.settings)) {
        if (!CITY_KEYS.includes(k)) throw bad(`Unknown setting "${k}"`);
        if (val === '' || val === null) continue;
        const n = Number(val); if (!Number.isFinite(n) || n < 0 || n > 10000) throw bad(`"${k}" must be a number between 0 and 10000`, { [k]: 'invalid' });
        s[k] = n;
      }
      q.run('UPDATE cities SET settings = ? WHERE id = ?', JSON.stringify(s), c.id);
    }
    // launching a city tells everybody on its waiting list
    if (d.status === 'live' && c.status !== 'live') {
      const n = q.get('SELECT COUNT(*) AS n FROM city_waitlist WHERE city_id = ? OR lower(city_name) = lower(?)', c.id, c.name).n;
      for (const a of q.all("SELECT id FROM users WHERE role = 'admin' AND status = 'active'")) notify({ userId: a.id, kind: 'city_launch', message: `${c.name} is now live — ${n} people on the waiting list can be invited.` });
    }
    audit(user.id, 'city_update', 'city', c.id, { ...d, settings: body.settings }, ip);
    return { ok: true };
  });

  // ---------- country holidays (manual, or imported from Nager.Date / Calendarific)
  r.get('/api/admin/country-holidays', requireAdmin('holidays'), ({ query }) => ({
    holidays: q.all('SELECT * FROM country_holidays WHERE (? IS NULL OR country_code = ?) ORDER BY holiday_date', query.country || null, query.country || null),
  }));
  r.post('/api/admin/country-holidays', requireAdmin('holidays'), async ({ user, body, ip }) => {
    if (body.import) {
      const d = v(body, { country_code: ['string', { min: 2, max: 2 }], year: ['number', { int: true, min: 2020, max: 2100 }] });
      const code = d.country_code.toUpperCase(); let rows = [];
      const key = cfg('holidays_api').calendarific_key;
      try {
        if (key) {
          const res = await fetch(`https://calendarific.com/api/v2/holidays?api_key=${encodeURIComponent(key)}&country=${code}&year=${d.year}`, { signal: AbortSignal.timeout(15000) });
          const j = await res.json();
          rows = (j.response?.holidays || []).filter((h) => (h.type || []).some((t) => /National|Observance|Religious|Hindu|Muslim|Christian|Sikh/i.test(t))).map((h) => ({ date: h.date.iso.slice(0, 10), name: h.name }));
        } else {
          const res = await fetch(`https://date.nager.at/api/v3/PublicHolidays/${d.year}/${code}`, { signal: AbortSignal.timeout(15000) });
          if (res.status === 404 || res.status === 204) throw new Error('not supported');
          rows = (await res.json()).map((h) => ({ date: h.date, name: h.localName || h.name }));
        }
      } catch (e) {
        throw bad(key ? `Could not reach the holiday service: ${e.message}` : 'Could not import holidays. The free service may not cover this country — add a Calendarific key in Integrations, or add the dates by hand.');
      }
      let n = 0;
      for (const h of rows) n += q.run('INSERT OR IGNORE INTO country_holidays (country_code, holiday_date, name, source) VALUES (?,?,?,?)', code, h.date, h.name.slice(0, 80), 'api').changes;
      audit(user.id, 'holidays_import', 'country', null, { code, year: d.year, n }, ip);
      return { imported: n };
    }
    const d = v(body, { country_code: ['string', { min: 2, max: 2 }], holiday_date: ['string', { date: true }], name: ['string', { min: 2, max: 80 }] });
    q.run('INSERT INTO country_holidays (country_code, holiday_date, name) VALUES (?,?,?) ON CONFLICT(country_code, holiday_date) DO UPDATE SET name = excluded.name', d.country_code.toUpperCase(), d.holiday_date, d.name);
    return { ok: true };
  });
  // DELETE /api/admin/country-holidays/:id → moved to the trash (routes/trash.js)

  // ---------- languages (add a new language; its text is translated in Admin → Languages)
  r.post('/api/admin/languages', requireAdmin('translations'), ({ user, body, ip }) => {
    const d = v(body, { code: ['string', { min: 2, max: 12 }], label: ['string', { min: 2, max: 30 }], dir: ['string', { optional: true, oneOf: ['ltr', 'rtl'], default: 'ltr' }] });
    const code = d.code.toLowerCase().replace(/[^a-z-]/g, '');
    if (LANGS.includes(code)) throw bad('This language already exists', { code: 'duplicate' });
    const extra = languageList().filter((l) => !['en', 'hi', 'hinglish'].includes(l.code));
    setBlob('languages', [...extra, { code, label: d.label, dir: d.dir }]);
    reloadLanguages();
    audit(user.id, 'language_add', 'language', null, { code }, ip);
    return { languages: languageList() };
  });
  r.delete('/api/admin/languages/:code', requireAdmin('translations'), ({ params }) => {
    if (['en', 'hi', 'hinglish'].includes(params.code)) throw bad('Built-in languages cannot be removed');
    setBlob('languages', languageList().filter((l) => !['en', 'hi', 'hinglish', params.code].includes(l.code)));
    reloadLanguages();
    return { languages: languageList() };
  });

  // ---------- city / country dashboard (cross-city comparison)
  r.get('/api/admin/geo/compare', requireAdmin('reports'), ({ user }) => {
    const sc = scopeSql(user, 'o');
    return {
      cities: q.all(`SELECT c.id, c.name, co.code AS country, co.currency,
          COUNT(DISTINCT CASE WHEN o.kind = 'provider' THEN o.id END) AS providers, COUNT(DISTINCT CASE WHEN o.kind = 'partner' THEN o.id END) AS partners,
          (SELECT COALESCE(SUM(d.wasted),0) FROM daily_logs d JOIN organizations x ON x.id = d.org_id WHERE x.city_id = c.id AND d.log_date >= date('now','-30 days')) AS wasted,
          (SELECT COALESCE(SUM(d.prepared),0) FROM daily_logs d JOIN organizations x ON x.id = d.org_id WHERE x.city_id = c.id AND d.log_date >= date('now','-30 days')) AS prepared,
          (SELECT COALESCE(SUM(pr.meals_delivered),0) FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id JOIN organizations x ON x.id = l.org_id
             WHERE x.city_id = c.id AND pr.status = 'delivered' AND pr.delivered_at >= datetime('now','-30 days')) AS meals,
          (SELECT AVG((julianday(pr.accepted_at) - julianday(pr.requested_at)) * 1440) FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id JOIN organizations x ON x.id = l.org_id
             WHERE x.city_id = c.id AND pr.accepted_at IS NOT NULL) AS min_to_accept
        FROM cities c JOIN countries co ON co.id = c.country_id LEFT JOIN organizations o ON o.city_id = c.id
        WHERE 1=1${sc.sql.replace(/o\.city_id/g, 'c.id')} GROUP BY c.id ORDER BY meals DESC`, ...sc.params),
    };
  });
}
export { haversineKm };
