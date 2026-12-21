// Delivers notifications outside the app: email, SMS, WhatsApp, Telegram and phone push (Web Push).
// Each user chooses channels in Security & preferences; admins configure the providers in Integrations.
import { NOTIFY_CATEGORIES } from '../routes/v119.js';
import { q, setNotifyHook } from '../db.js';
import { cfg, getBlob, setBlob } from '../config-store.js';
import { sendMail } from '../lib/mailer.js';
import { sendPush, generateVapidKeys } from '../lib/webpush.js';
import { translate } from '../i18n.js';
import { config } from '../config.js';

const log = (channel, address, body, status, error = null, userId = null, subject = null, direction = 'out') =>
  q.run('INSERT INTO messages_log (direction, channel, address, subject, body, status, error, user_id) VALUES (?,?,?,?,?,?,?,?)', direction, channel, address, subject, String(body || '').slice(0, 2000), status, error ? String(error).slice(0, 500) : null, userId);

export function vapidKeys() {
  let k = getBlob('vapid');
  if (!k) k = setBlob('vapid', generateVapidKeys());
  return k;
}
export const channelStatus = () => {
  const e = cfg('email'), s = cfg('sms'), w = cfg('whatsapp'), t = cfg('telegram');
  return { email: !!(e.host && e.from), sms: s.provider !== 'none' && !!s.provider, whatsapp: !!(w.phone_number_id && w.access_token), telegram: !!t.bot_token, push: true };
};

const normPhone = (p, cc = '+91') => { const d = String(p || '').replace(/[^\d+]/g, ''); if (!d) return null; return d.startsWith('+') ? d : d.length === 10 ? cc + d : '+' + d; };

// v1.11: `logText` replaces the body in the message log (one-time codes and reset links are never written to the log)
export async function sendEmail(to, subject, text, userId = null, logText = null) {
  const shown = logText ?? text;
  try { await sendMail(cfg('email'), { to, subject, text }); log('email', to, shown, 'sent', null, userId, subject); return true; }
  catch (e) { log('email', to, shown, 'failed', e.message, userId, subject); return false; }
}

export async function sendSms(phone, text, userId = null, logText = null) {
  const c = cfg('sms'), to = normPhone(phone), shown = logText ?? text;
  if (!to) return false;
  try {
    let res;
    if (c.provider === 'twilio') {
      res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${c.account_sid}/Messages.json`, { method: 'POST',
        headers: { Authorization: 'Basic ' + Buffer.from(`${c.account_sid}:${c.auth_token}`).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ To: to, From: c.from, Body: text }) });
    } else if (c.provider === 'fast2sms') {
      res = await fetch('https://www.fast2sms.com/dev/bulkV2', { method: 'POST', headers: { authorization: c.api_key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ route: 'q', message: text, numbers: to.replace(/^\+91/, ''), flash: 0 }) });
    } else if (c.provider === 'msg91') {
      res = await fetch('https://control.msg91.com/api/v5/flow/', { method: 'POST', headers: { authkey: c.api_key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ template_id: c.template_id, sender: c.sender_id, short_url: '0', mobiles: to.replace('+', ''), message: text }) });
    } else if (c.provider === 'webhook') {
      res = await fetch(c.webhook_url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ to, text }) });
    } else { log('sms', to, shown, 'skipped', 'SMS is not configured', userId); return false; }
    if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
    log('sms', to, shown, 'sent', null, userId); return true;
  } catch (e) { log('sms', to, shown, 'failed', e.message, userId); return false; }
}

export async function sendWhatsApp(phone, text, userId = null) {
  const c = cfg('whatsapp'), to = normPhone(phone);
  if (!to || !c.phone_number_id) return false;
  // Outside a 24-hour customer window WhatsApp only allows approved templates; the template gets the text as its one parameter.
  const body = c.template
    ? { messaging_product: 'whatsapp', to: to.replace('+', ''), type: 'template', template: { name: c.template, language: { code: c.template_lang || 'en' }, components: [{ type: 'body', parameters: [{ type: 'text', text: text.slice(0, 1000) }] }] } }
    : { messaging_product: 'whatsapp', to: to.replace('+', ''), type: 'text', text: { body: text } };
  try {
    const res = await fetch(`https://graph.facebook.com/v21.0/${c.phone_number_id}/messages`, { method: 'POST', headers: { Authorization: `Bearer ${c.access_token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
    log('whatsapp', to, text, 'sent', null, userId); return true;
  } catch (e) { log('whatsapp', to, text, 'failed', e.message, userId); return false; }
}

export async function telegramApi(method, body) {
  const t = cfg('telegram').bot_token;
  if (!t) throw new Error('Telegram is not configured');
  const res = await fetch(`https://api.telegram.org/bot${t}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const d = await res.json().catch(() => ({}));
  if (!d.ok) throw new Error(d.description || `Telegram HTTP ${res.status}`);
  return d.result;
}
export async function sendTelegram(chatId, text, userId = null) {
  try { await telegramApi('sendMessage', { chat_id: chatId, text }); log('telegram', String(chatId), text, 'sent', null, userId); return true; }
  catch (e) { log('telegram', String(chatId), text, 'failed', e.message, userId); return false; }
}

export async function pushToUser(userId, title, body, url = '/app') {
  if (url.startsWith('/app') && q.get('SELECT role FROM users WHERE id = ?', userId)?.role === 'admin') url = '/console' + url.slice(4); // v1.18: admin app
  const subs = q.all('SELECT * FROM push_subscriptions WHERE user_id = ?', userId);
  const keys = { ...vapidKeys(), subject: cfg('push').subject || `mailto:${q.get("SELECT email FROM users WHERE role = 'admin' ORDER BY id LIMIT 1")?.email || 'admin@example.com'}` };
  for (const s of subs) {
    try {
      const r = await sendPush({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, { title, body, url }, keys);
      if (r.gone) q.run('DELETE FROM push_subscriptions WHERE id = ?', s.id);
      log('push', new URL(s.endpoint).host, body, r.status < 300 ? 'sent' : 'failed', r.status < 300 ? null : `HTTP ${r.status}`, userId);
    } catch (e) { log('push', 'push', body, 'failed', e.message, userId); }
  }
}

export const prefsOf = (u) => ({ email: false, sms: false, whatsapp: false, telegram: false, push: true, kinds: 'important', ...(u.notif_prefs ? JSON.parse(u.notif_prefs) : {}) });
// Kinds worth an SMS / WhatsApp / email even when the user chose "important only"
const IMPORTANT = new Set(['new_listing', 'new_request', 'request_accepted', 'emergency', 'recall', 'food_refused', 'temperature', 'donor_offer', 'password_reset', 'approval']);

// v1.22: one row per channel tried, so the notification page and admins can see where it went
function dlog(id, userId, channel, status) { if (!id) return; try { q.run('INSERT INTO notification_delivery_logs (notification_id, user_id, channel, delivery_status) VALUES (?,?,?,?)', id, userId, channel, status); } catch { /* table may not exist on a very old database */ } }
async function deliver({ id, userId, orgId, kind, message, channels = null, category = null }) {
  const allow = (c) => !channels || channels.includes(c);
  const users = userId ? q.all("SELECT * FROM users WHERE id = ? AND status = 'active'", userId)
    : orgId ? q.all("SELECT * FROM users WHERE org_id = ? AND status = 'active'", orgId) : [];
  const st = channelStatus();
  for (const u of users) {
    const p = prefsOf(u), text = translate(u.lang || 'en', message), name = 'WasteLess AI';
    // v1.19: muted categories skip phone/email delivery; the bell list still keeps them. Safety alerts are never muted.
    dlog(id, u.id, 'in_app', 'stored');
    if (Array.isArray(p.muted) && p.muted.some((c) => c !== 'safety' && (NOTIFY_CATEGORIES[c] || []).includes(kind))) { dlog(id, u.id, 'outside', 'muted'); continue; }
    const np = q.get('SELECT categories FROM notification_preferences WHERE user_id = ?', u.id);
    if (np && category && category !== 'safety') { try { if ((JSON.parse(np.categories || '[]')).includes(category)) { dlog(id, u.id, 'outside', 'muted'); continue; } } catch { /* bad json */ } }
    const wants = p.kinds === 'all' || IMPORTANT.has(kind);
    if (p.push && allow('push')) { dlog(id, u.id, 'push', 'sent_to_browser'); pushToUser(u.id, name, text).catch(() => {}); }
    if (!wants) continue;
    if (p.email && allow('email')) dlog(id, u.id, 'email', st.email ? 'queued' : 'not_set_up');
    if (p.sms && allow('sms')) dlog(id, u.id, 'sms', st.sms && u.phone ? 'queued' : 'not_set_up');
    if (p.email && st.email && allow('email')) sendEmail(u.email, `${name}: ${translate(u.lang || 'en', kind.replace(/_/g, ' '))}`, `${text}\n\n${config.publicUrl || ''}/app`, u.id);
    if (p.sms && st.sms && u.phone && allow('sms')) sendSms(u.phone, `${name}: ${text}`, u.id);
    if (p.whatsapp && st.whatsapp && u.phone && allow('whatsapp')) sendWhatsApp(u.phone, text, u.id);
    if (p.telegram && st.telegram && p.telegram_chat_id && allow('telegram')) sendTelegram(p.telegram_chat_id, text, u.id);
  }
}
setNotifyHook((n) => { setImmediate(() => deliver(n).catch(() => {})); });
export { log as logMessage, normPhone };
