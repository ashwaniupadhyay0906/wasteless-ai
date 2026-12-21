import { bad } from './http.js';

// Small schema validator: v(body, { name: ['string', {min:2, max:80}], qty: ['number', {min:0}] })
export function v(body, schema) {
  const out = {}; const errors = {};
  for (const [key, [type, opt = {}]] of Object.entries(schema)) {
    let val = body?.[key];
    if (val === undefined || val === null || val === '') {
      if (opt.optional) { if ('default' in opt) out[key] = opt.default; continue; }
      errors[key] = 'is required'; continue;
    }
    if (type === 'string') {
      val = String(val).trim();
      if (opt.min && val.length < opt.min) errors[key] = `must be at least ${opt.min} characters`;
      if (opt.max && val.length > opt.max) errors[key] = `must be at most ${opt.max} characters`;
      if (opt.oneOf && !opt.oneOf.includes(val)) errors[key] = `must be one of: ${opt.oneOf.join(', ')}`;
      if (opt.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val)) errors[key] = 'must be a valid email';
      if (opt.date && !/^\d{4}-\d{2}-\d{2}$/.test(val)) errors[key] = 'must be a date (YYYY-MM-DD)';
      if (opt.datetime && Number.isNaN(Date.parse(val))) errors[key] = 'must be a valid date-time';
    } else if (type === 'number') {
      val = Number(val);
      if (!Number.isFinite(val)) errors[key] = 'must be a number';
      else {
        if (opt.min !== undefined && val < opt.min) errors[key] = `must be ≥ ${opt.min}`;
        if (opt.max !== undefined && val > opt.max) errors[key] = `must be ≤ ${opt.max}`;
        if (opt.int) val = Math.round(val);
      }
    } else if (type === 'bool') {
      val = val === true || val === 'true' || val === 1 || val === '1' ? 1 : 0;
    }
    out[key] = val;
  }
  if (Object.keys(errors).length) throw bad('Please check the highlighted fields', errors);
  return out;
}

export const today = () => new Date().toISOString().slice(0, 10);
export const addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

export function haversineKm(a, b) {
  if ([a?.lat, a?.lng, b?.lat, b?.lng].some((x) => x === null || x === undefined)) return null;
  const R = 6371, toR = (d) => (d * Math.PI) / 180;
  const dLat = toR(b.lat - a.lat), dLng = toR(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toR(a.lat)) * Math.cos(toR(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// All timestamps are stored as UTC 'YYYY-MM-DD HH:MM:SS' (SQLite datetime format)
export const toSqlTime = (x) => new Date(x).toISOString().replace('T', ' ').slice(0, 19);
export const sqlTimeMs = (s) => Date.parse(String(s).replace(' ', 'T') + (String(s).endsWith('Z') ? '' : 'Z'));
