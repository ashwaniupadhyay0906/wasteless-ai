// v1.22: Notification Center (same page in every panel). Counts, filters, search, date range, bulk actions,
// per-notification menu, preferences and category cards — all from the server; nothing is filled in here.
import { useEffect, useState } from 'react';
import { api } from '../../lib/api.js';
import { t, tr, fmt, when } from '../../lib/i18n.js';
import { onLive } from '../../lib/live.js';
import { Card, Btn, Empty, act, confirmAsk, toast } from '../../ui/kit.jsx';
import { Ic } from '../../ui/icons.jsx';
import { CAT_ICON, CAT_LABEL, goTo } from '../../ui/notify.jsx';

const RANGES = [['all', 'Any time'], ['1', 'Today'], ['7', 'Last 7 days'], ['30', 'Last 30 days']];
const day = (n) => new Date(Date.now() - (n - 1) * 864e5).toISOString().slice(0, 10);
const PRI = { critical: 'Critical', high: 'High', normal: 'Normal', low: 'Low' };

function Toggle({ label, sub, checked, onChange, icon, disabled }) {
  return <div className="np-row"><Ic i={icon} size={17} /><span><b>{t(label)}</b>{sub && <small className="muted">{t(sub)}</small>}</span>
    <label className="switch"><input type="checkbox" checked={!!checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} aria-label={t(label)} /><i /></label></div>;
}

export function NotificationPrefs({ open: open0 = false }) {
  const [p, setP] = useState(null);
  const [cats, setCats] = useState(open0);
  useEffect(() => { api('/api/notifications/preferences').then(setP).catch(() => setP(false)); }, []);
  if (p === null) return <Card icon="⚙" title={t('Notification preferences')}><div className="sk sk-lines" aria-busy="true" /></Card>;
  if (p === false) return <Card icon="⚙" title={t('Notification preferences')}><p className="form-msg err">{t('Could not load your preferences.')}</p></Card>;
  const save = async (patch) => {
    if (patch.desktop && 'Notification' in window && Notification.permission !== 'granted') {
      const r = await Notification.requestPermission().catch(() => 'denied');
      if (r !== 'granted') { toast(t('The browser did not allow desktop notifications.'), 'warn'); return; }
    }
    setP({ ...p, ...patch });
    await act(() => api('/api/notifications/preferences', { method: 'PATCH', body: patch }), t('Saved'));
  };
  const ready = p.channels_ready || {};
  return <Card icon="⚙" title={t('Notification preferences')} sub={t('Choose how and what you want to receive.')}>
    <Toggle icon="🔔" label="In-app notifications" sub="Pop-ups inside WasteLess AI." checked={p.in_app} onChange={(v) => save({ in_app: v })} />
    <Toggle icon="✉" label="Email notifications" sub={ready.email ? 'Important updates by email.' : 'Email is not set up by the administrator yet.'} checked={p.email} onChange={(v) => save({ email: v })} />
    <Toggle icon="📱" label="SMS notifications" sub={ready.sms ? 'Critical alerts on your phone.' : 'SMS is not set up by the administrator yet.'} checked={p.sms} onChange={(v) => save({ sms: v })} />
    <Toggle icon="📲" label="Push notifications" sub="Browser or phone push, where allowed." checked={p.push} onChange={(v) => save({ push: v })} />
    <Toggle icon="🖥" label="Desktop notifications" sub="When this tab is in the background." checked={p.desktop} onChange={(v) => save({ desktop: v })} />
    <Toggle icon="🔊" label="Sound alerts" sub="Play a sound for new notifications." checked={p.sound} onChange={(v) => save({ sound: v })} />
    <Toggle icon="⚠" label="Sound for critical alerts" sub="Food recalls, emergencies and security — a stronger sound." checked={p.sound_critical} onChange={(v) => save({ sound_critical: v })} />
    <button type="button" className="btn btn-ghost btn-sm np-cats-btn" aria-expanded={cats} onClick={() => setCats(!cats)}><Ic i="⚙" size={15} /> {t('Manage category preferences')} →</button>
    {cats && <div className="np-cats">{p.categories.map((c) => <label key={c} className="chk"><input type="checkbox" checked={!p.muted.includes(c)} disabled={c === 'safety'}
      onChange={(e) => save({ muted: e.target.checked ? p.muted.filter((x) => x !== c) : [...p.muted, c] })} /> <Ic i={CAT_ICON[c]} size={15} /> {t(CAT_LABEL[c])}{c === 'safety' && <small className="muted"> · {t('always on')}</small>}</label>)}
      <small className="muted">{t('Unticked categories still appear here, but are not sent by email, SMS or push.')}</small></div>}
  </Card>;
}

export function NotificationCenter() {
  const [f, setF] = useState({ filter: 'all', category: '', range: '7', q: '', page: 1 });
  const [d, setD] = useState(null);
  const [err, setErr] = useState(null);
  const [sel, setSel] = useState([]);
  const [menu, setMenu] = useState(null);
  const [picking, setPicking] = useState(false);
  const showPrefs = /prefs=1/.test(location.hash);
  const load = async () => {
    const qs = new URLSearchParams({ filter: f.filter, page: f.page, per: 10, ...(f.category ? { category: f.category } : {}), ...(f.range !== 'all' ? { from: day(+f.range) } : {}), ...(f.q ? { q: f.q } : {}) });
    try { setD(await api('/api/notifications?' + qs)); setErr(null); } catch (e) { setErr(e.message); }
  };
  useEffect(() => { load(); }, [f.filter, f.category, f.range, f.page, f.q]); // eslint-disable-line
  useEffect(() => onLive((e) => { if (e.type === 'notification') load(); }), [f]); // eslint-disable-line
  useEffect(() => { setSel([]); setMenu(null); }, [d]);
  useEffect(() => { const h = (e) => { if (!e.target.closest('.nc-menu, .nc-more')) setMenu(null); }; document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h); }, []);
  const set = (patch) => setF((x) => ({ ...x, page: 1, ...patch }));
  const one = async (path, method = 'PATCH', body) => { await act(() => api(path, { method, body })); load(); };
  const bulk = async (action) => {
    if (action === 'delete' && !await confirmAsk(t('Delete {n} notification(s)?', { n: sel.length }), t('They are removed from your list only.'), t('Delete'))) return;
    const r = await act(() => api('/api/notifications/bulk', { method: 'POST', body: { ids: sel, action } }));
    if (r) toast(t('{n} updated', { n: r.updated })); load();
  };
  const clearAll = async () => {
    if (!await confirmAsk(t('Clear all notifications?'), t('Every notification is removed from your list. This cannot be undone.'), t('Clear all'))) return;
    await act(() => api('/api/notifications/clear-all', { method: 'DELETE', body: { confirm: 'CLEAR' } }), t('Cleared')); load();
  };
  const c = d?.counts || { all: 0, unread: 0, read: 0, important: 0, categories: {} };
  const kpi = [['all', '🔔', 'All Notifications', c.all], ['unread', '✉', 'Unread', c.unread], ['read', '✅', 'Read', c.read], ['important', '⭐', 'Important', c.important]];
  return <>
    <div className="nc-kpis">{kpi.map(([k, ic, l, n]) => <button type="button" key={k} className={`nc-kpi k-${k} ${f.filter === k ? 'on' : ''}`} onClick={() => set({ filter: k })}>
      <span className="nc-kpi-ic"><Ic i={ic} size={22} /></span><span><b>{fmt(n)}</b><small>{t(l)}</small></span></button>)}</div>
    <div className="nc-grid">
      <Card className="nc-main">
        <div className="nc-filters">
          {[['all', t('All')], ['unread', `${t('Unread')} (${fmt(c.unread)})`], ['important', t('Important')]].map(([k, l]) => <button type="button" key={k} className={`pill ${f.filter === k ? 'on' : ''}`} onClick={() => set({ filter: k })}>{l}</button>)}
          <select value={f.category} onChange={(e) => set({ category: e.target.value })} aria-label={t('Categories')}><option value="">{t('All categories')}</option>{Object.keys(CAT_LABEL).map((k) => <option key={k} value={k}>{t(CAT_LABEL[k])}</option>)}</select>
          <span className="nc-sp" />
          <button type="button" className={`pill ${picking ? 'on' : ''}`} onClick={() => { setPicking(!picking); setSel([]); }}>{t(picking ? 'Done' : 'Select')}</button>
          <label className="nc-date"><Ic i="📅" size={15} /><select value={f.range} onChange={(e) => set({ range: e.target.value })} aria-label={t('Date range')}>{RANGES.map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></label>
          <input type="search" className="nc-search" placeholder={t('Search notifications…')} defaultValue={f.q} onKeyDown={(e) => { if (e.key === 'Enter') set({ q: e.target.value.trim() }); }} onBlur={(e) => e.target.value.trim() !== f.q && set({ q: e.target.value.trim() })} aria-label={t('Search notifications')} />
          <button type="button" className="pill nc-markall" disabled={!c.unread} onClick={() => one('/api/notifications/read-all')}><Ic i="✓" size={15} /> {t('Mark all as read')}</button>
        </div>
        {sel.length > 0 && <div className="nc-bulk"><b>{t('{n} selected', { n: sel.length })}</b><Btn size="sm" onClick={() => bulk('read')}>✓ {t('Mark as read')}</Btn><Btn size="sm" onClick={() => bulk('unread')}>{t('Mark as unread')}</Btn>
          <Btn size="sm" onClick={() => bulk('important')}>⭐ {t('Mark important')}</Btn><Btn size="sm" kind="danger" onClick={() => bulk('delete')}>{t('Delete selected')}</Btn><Btn size="sm" kind="ghost" onClick={() => setSel([])}>{t('Cancel')}</Btn></div>}
        {err ? <p className="form-msg err">{err} <Btn size="sm" onClick={load}>{t('Try again')}</Btn></p>
          : !d ? <div className="nc-list">{[0, 1, 2, 3].map((i) => <div key={i} className="nc-item sk" style={{ height: 64 }} aria-busy="true" />)}</div>
          : d.items.length ? <div className="nc-list">
            {picking && <label className="chk nc-all"><input type="checkbox" checked={sel.length === d.items.length} onChange={(e) => setSel(e.target.checked ? d.items.map((n) => n.id) : [])} /> {t('Select all on this page')}</label>}
            {d.items.map((n) => <div key={n.id} className={`nc-item ${n.is_read ? '' : 'unread'} pr-${n.priority} ${picking ? 'picking' : ''}`}>
              {picking && <input type="checkbox" checked={sel.includes(n.id)} onChange={(e) => setSel(e.target.checked ? [...sel, n.id] : sel.filter((x) => x !== n.id))} aria-label={t('Select')} />}
              <span className={`bp-ic c-${n.category}`}><Ic i={n.priority === 'critical' ? '⚠' : CAT_ICON[n.category]} size={19} /></span>
              <button type="button" className="nc-txt" onClick={() => { if (!n.is_read) api(`/api/notifications/${n.id}/read`, { method: 'PATCH' }).catch(() => {}); goTo(n); }}>
                <b>{t(n.title || 'Notification')}{n.is_important ? <Ic i="⭐" size={13} /> : null}</b><small>{tr(n.message)}</small></button>
              <span className={`nc-cat c-${n.category}`}>{t(CAT_LABEL[n.category])}</span>
              {n.priority === 'critical' ? <span className={`nc-pri p-${n.priority}`}>{t(PRI[n.priority])}</span> : null}
              {!n.is_read && <span className="nc-new">{t('New')}</span>}
              <small className="nc-when">{when(n.created_at)}</small>
              <span className="nc-more-wrap"><button type="button" className="icon-btn nc-more" aria-label={t('More actions')} aria-expanded={menu === n.id} onClick={() => setMenu(menu === n.id ? null : n.id)}>⋮</button>
                {menu === n.id && <div className="nc-menu" role="menu">
                  <button role="menuitem" onClick={() => one(`/api/notifications/${n.id}/${n.is_read ? 'unread' : 'read'}`)}>{t(n.is_read ? 'Mark as unread' : 'Mark as read')}</button>
                  <button role="menuitem" onClick={() => one(`/api/notifications/${n.id}/important`, 'PATCH', { important: !n.is_important })}>{t(n.is_important ? 'Remove from important' : 'Mark as important')}</button>
                  <button role="menuitem" onClick={() => goTo(n)}>{t('Open related page')}</button>
                  <button role="menuitem" className="danger" onClick={() => one(`/api/notifications/${n.id}`, 'DELETE')}>{t('Delete')}</button></div>}</span>
            </div>)}
          </div> : <Empty icon="🔔" title={t('No notifications here')} text={t('New updates about your account, food and pickups appear here.')} />}
        {d && <div className="nc-foot"><span className="muted small">{d.total ? t('Showing {a}–{b} of {n} notifications', { a: (d.page - 1) * d.per + 1, b: Math.min(d.total, d.page * d.per), n: d.total }) : ''}</span>
          <span className="nc-pages">{d.pages > 1 && <><button type="button" className="pg-btn" disabled={d.page <= 1} onClick={() => setF({ ...f, page: d.page - 1 })} aria-label={t('Previous page')}>‹</button>
            {Array.from({ length: Math.min(5, d.pages) }, (_, i) => Math.max(1, Math.min(d.pages - 4, d.page - 2)) + i).filter((p) => p <= d.pages).map((p) => <button type="button" key={p} className={`pg-btn ${p === d.page ? 'on' : ''}`} onClick={() => setF({ ...f, page: p })}>{p}</button>)}
            <button type="button" className="pg-btn" disabled={d.page >= d.pages} onClick={() => setF({ ...f, page: d.page + 1 })} aria-label={t('Next page')}>›</button></>}</span>
          <Btn size="sm" kind="ghost" disabled={!c.all} onClick={clearAll}>{t('Clear all')}</Btn></div>}
      </Card>
      <div className="stack"><NotificationPrefs open={showPrefs} /></div>
    </div>
    <Card className="nc-cats-card"><div className="nc-cats-head"><b>{t('Notification Categories')}</b><small className="muted">{t('Manage category-wise alerts')}</small></div>
      <div className="nc-cats">{Object.keys(CAT_LABEL).map((k) => <button type="button" key={k} className={`nc-cat-card c-${k} ${f.category === k ? 'on' : ''}`} onClick={() => set({ category: f.category === k ? '' : k })}>
        <Ic i={CAT_ICON[k]} size={22} /><b>{t(CAT_LABEL[k])}</b><small>({fmt(c.categories?.[k] || 0)})</small></button>)}</div></Card>
  </>;
}
