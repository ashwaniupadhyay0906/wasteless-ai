// Daily weather for each kitchen location from Open-Meteo (free, no API key).
// Stored per ~11 km cell so nearby kitchens share one request. Used as forecast features.
import { q } from '../db.js';
import { config } from '../config.js';
import { getSetting } from '../settings.js';

export const cellOf = (lat, lng) => (lat === null || lat === undefined || lng === null || lng === undefined ? null : `${(+lat).toFixed(1)},${(+lng).toFixed(1)}`);

export async function refreshWeather() {
  if (!config.weatherEnabled || !getSetting('forecast').use_weather) return { cells: 0 };
  const cells = [...new Set(q.all("SELECT lat, lng FROM organizations WHERE kind = 'provider' AND lat IS NOT NULL").map((o) => cellOf(o.lat, o.lng)))];
  let ok = 0;
  for (const cell of cells) {
    const fresh = q.get("SELECT 1 FROM weather_daily WHERE cell = ? AND fetched_at > datetime('now', '-6 hours') LIMIT 1", cell);
    if (fresh) continue;
    const [lat, lng] = cell.split(',');
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&daily=temperature_2m_max,precipitation_sum&past_days=92&forecast_days=8&timezone=auto`;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) continue;
      const j = await res.json();
      const d = j.daily || {};
      (d.time || []).forEach((day, i) => q.run(`INSERT INTO weather_daily (cell, day, temp_max, rain_mm) VALUES (?,?,?,?)
        ON CONFLICT(cell, day) DO UPDATE SET temp_max = excluded.temp_max, rain_mm = excluded.rain_mm, fetched_at = datetime('now')`,
        cell, day, d.temperature_2m_max?.[i] ?? null, d.precipitation_sum?.[i] ?? null));
      ok++;
    } catch { /* offline or blocked: forecasts continue without weather */ }
  }
  return { cells: cells.length, updated: ok };
}

// Map(date -> {temp, rain}) for an organisation
export function weatherFor(org) {
  const cell = cellOf(org?.lat, org?.lng);
  if (!cell || !getSetting('forecast').use_weather) return new Map();
  return new Map(q.all('SELECT day, temp_max, rain_mm FROM weather_daily WHERE cell = ?', cell).map((w) => [w.day, { temp: w.temp_max, rain: w.rain_mm }]));
}
export const weatherStatus = () => q.get('SELECT COUNT(DISTINCT cell) AS cells, COUNT(*) AS days, MAX(fetched_at) AS last FROM weather_daily');
