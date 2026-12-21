// Text settings and secrets (API keys, tokens) for integrations. Secrets are stored encrypted
// (server/lib/secrets.js) and only a short hint is ever sent back to the browser.
import { q } from './db.js';
import { encrypt, decrypt, hint } from './lib/secrets.js';

// type: 'text' | 'secret' | 'select:a|b' | 'bool' | 'number'
export const CONFIG_SCHEMA = {
  ai: {
    provider: 'select:none|anthropic|openai|gemini', model: 'text', api_key: 'secret',
    image_provider: 'select:none|openai|stability|gemini', image_model: 'text', image_key: 'secret',
    video_provider: 'select:none|gemini|runway', video_model: 'text', video_key: 'secret',
  },
  email: { host: 'text', port: 'number', user: 'text', pass: 'secret', from: 'text' },
  sms: { provider: 'select:none|twilio|fast2sms|msg91|webhook', account_sid: 'text', auth_token: 'secret', from: 'text', api_key: 'secret', sender_id: 'text', template_id: 'text', webhook_url: 'text' },
  whatsapp: { phone_number_id: 'text', access_token: 'secret', template: 'text', template_lang: 'text' },
  telegram: { bot_token: 'secret', bot_username: 'text' },
  push: { subject: 'text' },
  voice: { twilio_number: 'text', missed_call: 'select:false|true' },
  holidays_api: { calendarific_key: 'secret' },
  storage: { endpoint: 'text', region: 'text', bucket: 'text', access_key: 'text', secret_key: 'secret' },
  billing: { razorpay_key_id: 'text', razorpay_key_secret: 'secret', razorpay_webhook_secret: 'secret', plans: 'text', gst_percent: 'text', seller_name: 'text', seller_gstin: 'text' },
  oauth_meta: { client_id: 'text', client_secret: 'secret', ad_account_id: 'text' },
  oauth_linkedin: { client_id: 'text', client_secret: 'secret', ad_account_id: 'text' },
  oauth_google: { client_id: 'text', client_secret: 'secret', ads_developer_token: 'secret', ads_customer_id: 'text' },
  oauth_x: { client_id: 'text', client_secret: 'secret' },
  oauth_pinterest: { client_id: 'text', client_secret: 'secret' },
};
const DEFAULTS = {
  ai: { provider: 'none', model: '', image_provider: 'none', video_provider: 'none' },
  email: { port: 587 },
  sms: { provider: 'none' },
  whatsapp: { template_lang: 'en' },
  push: { subject: '' },
  billing: { plans: JSON.stringify([{ id: 'free', name: 'Free', amount: 0 }, { id: 'pro', name: 'Pro', amount: 999 }, { id: 'enterprise', name: 'Enterprise', amount: 4999 }]) },
};

const rowKey = (g) => 'cfg:' + g;
function raw(group) {
  const row = q.get('SELECT value FROM settings WHERE key = ?', rowKey(group));
  return { ...(DEFAULTS[group] || {}), ...(row ? JSON.parse(row.value) : {}) };
}
// full values for server use (secrets decrypted)
export function cfg(group) {
  const r = raw(group), out = {};
  for (const [k, type] of Object.entries(CONFIG_SCHEMA[group] || {})) out[k] = type === 'secret' ? decrypt(r[k + '_enc']) : r[k];
  return out;
}
// safe view for the admin panel
export function cfgPublic(group) {
  const r = raw(group), out = {};
  for (const [k, type] of Object.entries(CONFIG_SCHEMA[group] || {})) out[k] = type === 'secret' ? (r[k + '_enc'] ? { set: true, hint: hint(r[k + '_enc']) } : { set: false }) : (r[k] ?? '');
  return out;
}
export function setCfg(group, values) {
  const schema = CONFIG_SCHEMA[group]; if (!schema) throw new Error('Unknown group');
  const r = raw(group);
  for (const [k, val] of Object.entries(values || {})) {
    const type = schema[k]; if (!type) continue;
    if (type === 'secret') { if (val === null || val === '__clear__') delete r[k + '_enc']; else if (val) r[k + '_enc'] = encrypt(val); }
    else if (type === 'number') r[k] = val === '' ? null : Number(val);
    else if (type === 'bool') r[k] = val === true || val === 'true';
    else if (type.startsWith('select:')) { if (!type.slice(7).split('|').includes(val)) throw new Error(`Invalid value for ${k}`); r[k] = val; }
    else r[k] = String(val ?? '').trim().slice(0, 2000);
  }
  q.run(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`, rowKey(group), JSON.stringify(r));
  return cfgPublic(group);
}
// small JSON blobs that are not admin-editable forms (VAPID keys, feature flags …)
export function getBlob(key, def = null) { const row = q.get('SELECT value FROM settings WHERE key = ?', key); return row ? JSON.parse(row.value) : def; }
export function setBlob(key, value) { q.run(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`, key, JSON.stringify(value)); return value; }
