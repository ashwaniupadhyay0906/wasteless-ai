// Platform settings stored in the `settings` table (JSON), merged over these defaults.
import { q } from './db.js';

export const DEFAULT_SETTINGS = {
  matching: { radius_km: 25, notify_top: 5, w_distance: 45, w_capacity: 25, w_urgency: 15, w_verified: 15, cascade_minutes: 10, cascade_rounds: 3 },
  security: { require_admin_2fa: false },
  forecast: { use_weather: true, use_holidays: true, use_ai_service: true, buffer_sd: 0.25 },
  ml: { rounds: 30, local_epochs: 5, lr: 0.1, dp_noise: 0, clip_norm: 5, auto_retrain: false, retrain_days: 7, drift_alert_pct: 25 },
  inventory: { expiry_alert_hours: 24 },
  // v1.02
  pickup: { require_otp: false, require_photo: false, avg_speed_kmh: 20 },
  impact: { meal_kg: 0.4, co2_per_kg: 2.5, water_l_per_kg: 1000, default_kcal: 500, default_protein_g: 15 },
  geo: { auto_create_cities: true },
  backups: { enabled: true, hour: 2, keep: 14, upload: false },
  assistant: { enabled: true, visitor_enabled: true, chat_per_day_user: 60, chat_per_day_visitor: 15, image_per_day: 10, video_per_day: 3, retention_days: 90, files_enabled: true, actions_enabled: true, role_provider: true, role_ngo: true, role_admin: true },
  social: { require_approval: true, max_posts_per_day: 10 },
  monitoring: { error_rate_alert_pct: 5 },
};

export function getSetting(key) {
  const row = q.get('SELECT value FROM settings WHERE key = ?', key);
  return { ...(DEFAULT_SETTINGS[key] || {}), ...(row ? JSON.parse(row.value) : {}) };
}

export function setSetting(key, value) {
  const merged = { ...getSetting(key), ...value };
  q.run(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`,
    key, JSON.stringify(merged));
  return merged;
}

export const allSettings = () => Object.fromEntries(Object.keys(DEFAULT_SETTINGS).map((k) => [k, getSetting(k)]));
