// Personal settings added in v1.02: alerts on phone / email / SMS / WhatsApp / Telegram, text size,
// download or delete my data, and a QR code for two-step verification.
import { useState, useEffect } from 'react';
import { api, download } from '../../lib/api.js';
import { t } from '../../lib/i18n.js';
import { qrSvg } from '../../lib/qr.js';
import { Card, Grid, Field, PwInput, Check, Btn, act, ask, toast } from '../../ui/kit.jsx';

const b64ToU8 = (s) => { const p = '='.repeat((4 - (s.length % 4)) % 4); const r = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from([...r].map((c) => c.charCodeAt(0))); };
export async function enablePush() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) throw new Error(t('This browser does not support push notifications'));
  const perm = await Notification.requestPermission(); if (perm !== 'granted') throw new Error(t('Notifications are blocked for this site in the browser settings'));
  const reg = await navigator.serviceWorker.register('/sw.js'); await navigator.serviceWorker.ready;
  const { key } = await api('/api/push/key');
  const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(key) });
  await api('/api/push/subscribe', { method: 'POST', body: { subscription: sub.toJSON() } });
}

// v1.08: turning notifications off also removes this device's subscription on the server and in the browser
export async function disablePush() {
  try {
    const reg = await navigator.serviceWorker?.getRegistration('/sw.js'); const sub = await reg?.pushManager.getSubscription();
    if (sub) { await api('/api/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } }); await sub.unsubscribe(); }
  } catch { /* the browser has no subscription */ }
}

export function TotpQr({ uri }) { return <span className="qr" style={{ width: 180, height: 180 }} dangerouslySetInnerHTML={{ __html: qrSvg(uri, { margin: 2 }) }} />; }

export function MoreSettings({ ctx }) {
  const u = ctx.user;
  const prefs = (() => { try { return { email: false, sms: false, whatsapp: false, telegram: false, push: true, kinds: 'important', ...JSON.parse(u.notif_prefs || '{}') }; } catch { return { push: true, kinds: 'important' }; } })();
  const [p, setP] = useState(prefs);
  const [phone, setPhone] = useState(u.user_phone || '');
  // v1.11: channels the administrator has not connected are shown, but cannot be ticked
  const [ch, setCh] = useState(null);
  useEffect(() => { api('/api/me/channels').then(setCh).catch(() => setCh({})); }, []);
  const off = (k) => ch && ch[k] === false;
  const lab = (k, name) => (off(k) ? `${name} · ${t('not connected yet')}` : name);
  const save = async (next) => { setP(next); await act(() => api('/api/auth/preferences', { method: 'PATCH', body: { notif_prefs: next } }), t('Saved')); ctx.reloadMe(); };
  const size = async (s) => { document.documentElement.dataset.text = s; await act(() => api('/api/auth/preferences', { method: 'PATCH', body: { text_size: s } })); ctx.reloadMe(); };
  async function del() {
    const d = await ask({ title: t('Delete my account'), submit: t('Delete for ever'), danger: true, initial: { password: '' }, text: t('Your name, email, phone, chats and notifications are removed. Food-safety records stay without your name. This cannot be undone.'),
      render: (v, set) => <Field label={t('Password')}><PwInput autoComplete="current-password" value={v.password} onChange={(e) => set('password', e.target.value)} /></Field> });
    if (d && await act(() => api('/api/me/delete', { method: 'POST', body: d }))) location.href = '/';
  }
  return <Grid cols={2}>
    <Card title={t('How should we alert you?')}>
      <div className="check-grid">
        <Check label={t('Phone / browser notification')} checked={!!p.push} onChange={async (e) => { if (e.target.checked) { try { await enablePush(); toast(t('Notifications turned on for this device')); } catch (err) { return toast(err.message, 'err'); } } else await disablePush(); save({ ...p, push: e.target.checked }); }} />
        <Check label={lab('email', t('Email'))} disabled={off('email') && !p.email} checked={!!p.email} onChange={(e) => save({ ...p, email: e.target.checked })} />
        <Check label={lab('sms', 'SMS')} disabled={off('sms') && !p.sms} checked={!!p.sms} onChange={(e) => save({ ...p, sms: e.target.checked })} />
        <Check label={lab('whatsapp', 'WhatsApp')} disabled={off('whatsapp') && !p.whatsapp} checked={!!p.whatsapp} onChange={(e) => save({ ...p, whatsapp: e.target.checked })} />
        <Check label={lab('telegram', 'Telegram')} disabled={off('telegram') && !p.telegram} checked={!!p.telegram} onChange={async (e) => { if (e.target.checked && !p.telegram_chat_id) { const r = await act(() => api('/api/me/telegram-link', { method: 'POST' })); if (r) window.open(r.url, '_blank', 'noopener'); return; } save({ ...p, telegram: e.target.checked }); }} />
      </div>
      <Field label={t('Which alerts')}><select value={p.kinds} onChange={(e) => save({ ...p, kinds: e.target.value })}><option value="important">{t('Only important (new food, pickups, emergencies, recalls)')}</option><option value="all">{t('Everything')}</option></select></Field>
      <Field label={t('Mobile number for SMS / WhatsApp')}><div className="row"><input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+91 98xxxxxxx" /><Btn onClick={() => act(() => api('/api/auth/preferences', { method: 'PATCH', body: { phone } }), t('Saved')).then(ctx.reloadMe)}>{t('Save')}</Btn></div></Field>
      <p className="muted small">{t('SMS, WhatsApp and Telegram work once the administrator connects them. Your number is also used for SMS commands like “SURPLUS 20 dal chawal”.')}</p>
    </Card>
    <Card title={t('Reading and your data')}>
      <Field label={t('Text size')}><div className="seg">{[['normal', 'A'], ['large', 'A+'], ['xlarge', 'A++']].map(([k, l]) => <button key={k} className={(u.text_size || 'normal') === k ? 'on' : ''} onClick={() => size(k)}>{l}</button>)}</div></Field>
      <div className="actions"><Btn onClick={() => act(() => download('/api/me/export', 'my-data.json'))}>{t('Download my data')}</Btn><Btn kind="danger" onClick={del}>{t('Delete my account')}</Btn>
        <Btn onClick={() => api('/api/auth/preferences', { method: 'PATCH', body: { onboarded: false } }).then(() => location.reload())}>{t('Show the welcome tour again')}</Btn></div>
      <p className="muted small">{t('Under the DPDP Act 2023 you can see, correct and delete your personal data at any time.')}</p>
    </Card>
  </Grid>;
}
