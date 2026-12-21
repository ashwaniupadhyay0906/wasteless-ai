// v1.22: one notification engine for every panel — bell with All / Unread / Important, live toasts with a sound,
// sidebar badges per section and the person's own preferences. Counts always come from the server.
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { t, tr, when } from '../lib/i18n.js';
import { onLive } from '../lib/live.js';
import { Ic } from './icons.jsx';

export const CAT_ICON = { account: '✅', donation: '🍱', pickup: '🚚', safety: '⚠', billing: '💳', messages: '💬', system: '⚙' };
export const CAT_LABEL = { account: 'Account & Verification', donation: 'Food Donation', pickup: 'Pickup & Delivery', safety: 'Food Safety & Recalls', billing: 'Payments & Billing', messages: 'Messages & Support', system: 'System Updates' };

/* ---------- sound: made with the Web Audio API (no file, no outside address) ---------- */
let ctxA = null;
function audio() {
  try { if (!ctxA) ctxA = new (window.AudioContext || window.webkitAudioContext)(); if (ctxA.state === 'suspended') ctxA.resume(); return ctxA; } catch { return null; }
}
// browsers allow sound only after the person has clicked or typed once on the page
if (typeof window !== 'undefined') {
  const unlock = () => { audio(); removeEventListener('pointerdown', unlock); removeEventListener('keydown', unlock); };
  addEventListener('pointerdown', unlock); addEventListener('keydown', unlock);
}
export function chime(critical = false) {
  const a = audio(); if (!a || a.state !== 'running') return;
  const notes = critical ? [[880, 0], [660, 0.16], [880, 0.32], [660, 0.48]] : [[784, 0], [1046, 0.13]];
  for (const [f, at] of notes) {
    const o = a.createOscillator(), g = a.createGain();
    o.type = critical ? 'square' : 'sine'; o.frequency.value = f;
    const s = a.currentTime + at;
    g.gain.setValueAtTime(0.0001, s); g.gain.exponentialRampToValueAtTime(critical ? 0.12 : 0.18, s + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, s + 0.28);
    o.connect(g).connect(a.destination); o.start(s); o.stop(s + 0.3);
  }
}

export function useNotifyEngine(user, route) {
  const [latest, setLatest] = useState([]);
  const [counts, setCounts] = useState({ all: 0, unread: 0, important: 0, critical: 0 });
  const [sections, setSections] = useState({});
  const [prefs, setPrefsState] = useState(null);
  const [toasts, setToasts] = useState([]);
  const played = useRef(new Set());
  const prefsRef = useRef(null);
  const reload = useCallback(async () => {
    try {
      const [l, s] = await Promise.all([api('/api/notifications?per=20'), api('/api/notifications/sidebar-counts')]);
      setLatest(l.items); setCounts(l.counts); setSections(s.sections);
    } catch { /* offline: keep what is shown */ }
  }, []);
  useEffect(() => { reload(); api('/api/notifications/preferences').then((p) => { prefsRef.current = p; setPrefsState(p); }).catch(() => {}); }, [reload]);
  // opening a page reads its own notifications (its badge goes down, the others stay)
  useEffect(() => {
    if (!route || !sections[route]) return;
    api('/api/notifications/read-section', { method: 'PATCH', body: { section: route } }).then(reload).catch(() => {});
  }, [route, sections[route]]); // eslint-disable-line
  useEffect(() => onLive(async (e) => {
    if (e.type !== 'notification') return;
    await reload();
    if (!e.id || played.current.has(e.id)) return; // the same event never sounds or pops twice
    played.current.add(e.id);
    const p = prefsRef.current || { in_app: true, sound: true, sound_critical: true };
    if (!p.in_app) return;
    let n = null;
    try { n = (await api(`/api/notifications/${e.id}`)).notification; } catch { return; }
    if (n.is_read) return;
    if (p.sound && (n.priority !== 'critical' || p.sound_critical)) chime(n.priority === 'critical');
    else if (n.priority === 'critical' && p.sound_critical) chime(true);
    setToasts((x) => [...x.slice(-3), n]);
    setTimeout(() => setToasts((x) => x.filter((y) => y.id !== n.id)), n.priority === 'critical' ? 15000 : 7000);
    if (p.desktop && 'Notification' in window && Notification.permission === 'granted' && document.hidden) {
      try { new Notification(t(n.title || 'Notification'), { body: tr(n.message), tag: 'wl-' + n.id }); } catch { /* not allowed here */ }
    }
  }), [reload]);
  const setPrefs = useCallback(async (patch) => {
    const next = { ...(prefsRef.current || {}), ...patch };
    prefsRef.current = next; setPrefsState(next);
    await api('/api/notifications/preferences', { method: 'PATCH', body: patch }).catch(() => {});
  }, []);
  const act = useCallback(async (path, method = 'PATCH', body) => { await api(path, { method, body }).catch(() => {}); reload(); }, [reload]);
  return { latest, counts, sections, prefs, setPrefs, toasts, closeToast: (id) => setToasts((x) => x.filter((y) => y.id !== id)), reload, act };
}

export const goTo = (n) => { location.hash = n.section || 'notifications'; };

export function BellMenu({ eng, onClose, canSeeAll = true }) {
  const [tab, setTab] = useState('all');
  const box = useRef(null);
  useEffect(() => {
    const h = (e) => { if (box.current && !box.current.contains(e.target) && !e.target.closest('.bell-btn')) onClose(); };
    const k = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', h); document.addEventListener('keydown', k);
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k); };
  }, [onClose]);
  const list = eng.latest.filter((n) => (tab === 'unread' ? !n.is_read : tab === 'important' ? n.is_important : true)).slice(0, 8);
  const sound = eng.prefs ? eng.prefs.sound : true;
  const open = (n) => { if (!n.is_read) eng.act(`/api/notifications/${n.id}/read`); goTo(n); onClose(); };
  return <div className="bell-pop" ref={box} role="dialog" aria-label={t('Notifications')}>
    <div className="bp-head"><b>{t('Notifications')}</b>{eng.counts.unread > 0 && <span className="bp-count">{eng.counts.unread}</span>}
      <button type="button" className={`bp-sound ${sound ? 'on' : ''}`} aria-pressed={sound} onClick={() => eng.setPrefs({ sound: !sound })}><Ic i={sound ? '🔊' : '🔇'} size={15} /> {t(sound ? 'Sound: ON' : 'Sound: OFF')}</button>
      {canSeeAll && <a className="bp-gear" href="#notifications?prefs=1" onClick={onClose} aria-label={t('Notification settings')}><Ic i="⚙" size={16} /></a>}</div>
    <div className="bp-tabs" role="tablist">{[['all', t('All'), eng.counts.all], ['unread', t('Unread'), eng.counts.unread], ['important', t('Important'), eng.counts.important]].map(([k, l, n]) =>
      <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l} ({n})</button>)}</div>
    <div className="bp-list">{list.length ? list.map((n) => <button type="button" key={n.id} className={`bp-item ${n.is_read ? '' : 'unread'} pr-${n.priority}`} onClick={() => open(n)}>
      <span className={`bp-ic c-${n.category}`}><Ic i={CAT_ICON[n.category] || '🔔'} size={17} /></span>
      <span className="bp-txt"><b>{t(n.title || 'Notification')}</b><small>{tr(n.message)}</small></span>
      <span className="bp-meta"><small>{when(n.created_at)}</small>{!n.is_read && <i className="bp-dot" aria-label={t('Unread')} />}</span></button>)
      : <p className="muted small bp-empty">{t(tab === 'all' ? 'No notifications yet.' : 'Nothing here.')}</p>}</div>
    <div className="bp-foot"><button type="button" className="btn btn-ghost btn-sm" disabled={!eng.counts.unread} onClick={() => eng.act('/api/notifications/read-all')}>✓ {t('Mark all as read')}</button>
      {canSeeAll && <a className="btn btn-primary btn-sm" href="#notifications" onClick={onClose}>{t('View all notifications')} →</a>}</div>
  </div>;
}

export function NotifyToasts({ eng }) {
  if (!eng.toasts.length) return null;
  return <div className="nt-stack" aria-live="polite">{eng.toasts.map((n) => <div key={n.id} className={`nt-toast pr-${n.priority}`} role="status">
    <button type="button" className="nt-body" onClick={() => { eng.act(`/api/notifications/${n.id}/read`); goTo(n); eng.closeToast(n.id); }}>
      <span className={`bp-ic c-${n.category}`}><Ic i={n.priority === 'critical' ? '⚠' : '🔔'} size={22} /></span>
      <span><b>{t('New Notification')}</b><small className="nt-title">{t(n.title || 'Notification')}</small><small>{tr(n.message)}</small><em>{when(n.created_at)}</em></span></button>
    <button type="button" className="nt-x" aria-label={t('Close')} onClick={() => eng.closeToast(n.id)}>✕</button></div>)}</div>;
}

// v1.23: the small "Notification Sound ON / OFF" switch from the design (bottom right, next to the assistant)
export function SoundPill({ eng }) {
  if (!eng.prefs) return null;
  const on = !!eng.prefs.sound;
  return <div className={`snd-pill ${on ? "" : "off"}`} tabIndex={0} title={`${t("Notification Sound")}: ${t(on ? "ON" : "OFF")}`}><Ic i={on ? '🔊' : '🔇'} size={20} /><span><b>{t('Notification Sound')}</b><em>{t(on ? 'ON' : 'OFF')}</em></span>
    <label className="switch"><input type="checkbox" checked={on} onChange={(e) => eng.setPrefs({ sound: e.target.checked })} aria-label={t('Notification Sound')} /><i /></label></div>;
}
