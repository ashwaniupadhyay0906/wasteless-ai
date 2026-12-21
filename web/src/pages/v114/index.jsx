// v1.14 panel additions, kept in one place and dropped into the existing pages with small hooks.
import { useState, useEffect, useRef } from 'react';
import { api, fileToB64, openFile, sendOrQueue } from '../../lib/api.js';
import { t, fmt, utc } from '../../lib/i18n.js';
import { qrSvg } from '../../lib/qr.js';
import { loadLeaflet, escHtml } from '../../lib/leaflet.js';
import { useLoad, Card, Badge, Btn, Grid, Field, Check, Empty, act, toast, ask } from '../../ui/kit.jsx';

const localISO = (d = new Date()) => { const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 10); };

/* ---------------- kitchen: start checklist (hidden once everything is done) ---------------- */
export function StartChecklist() {
  const st = useLoad(() => api('/api/provider/checklist'));
  const [hide, setHide] = useState(() => { try { return localStorage.getItem('wl_ck_hide') === '1'; } catch { return false; } });
  const d = st.data;
  if (!d || hide || d.done === d.steps.length) return null;
  return <Card className="checklist" title={<>🚀 {t('Getting started')} <Badge s="pending">{t('{a} of {b} done', { a: d.done, b: d.steps.length })}</Badge></>}
    right={<Btn size="sm" kind="ghost" onClick={() => { try { localStorage.setItem('wl_ck_hide', '1'); } catch { /* private mode */ } setHide(true); }}>{t('Hide')}</Btn>}>
    <div className="ck-bar"><i style={{ width: `${(d.done / d.steps.length) * 100}%` }} /></div>
    <ol className="ck-list">{d.steps.map((s) => <li key={s.key} className={s.done ? 'done' : ''}>
      <span className="ck-ic" aria-hidden="true">{s.done ? '✓' : ''}</span>
      {s.done ? <span>{t(s.label)}</span> : <a href={s.href}>{t(s.label)} →</a>}</li>)}</ol>
  </Card>;
}

/* ---------------- kitchen: quick food log for phones (one item at a time) ---------------- */
export function QuickLog() {
  const st = useLoad(() => api('/api/provider/items'));
  const [v, setV] = useState({ item_id: '', prepared: '', sold: '', wasted: '' });
  const [busy, setBusy] = useState(false);
  const items = (st.data?.items || []).filter((i) => i.active);
  if (!st.data) return null;
  if (!items.length) return null;
  const set = (k) => (e) => setV((x) => ({ ...x, [k]: e.target.value }));
  async function save(e) {
    e.preventDefault();
    const p = +v.prepared, s = +v.sold, w = v.wasted === '' ? Math.max(0, p - s) : +v.wasted;
    if (!v.item_id || v.prepared === '' || v.sold === '') return toast(t('Fill item, prepared and sold'), 'err');
    if (s > p) return toast(t('Sold cannot be more than prepared'), 'err');
    if (w > p - s) return toast(t('Wasted cannot be more than what was left over'), 'err');
    setBusy(true);
    try {
      const r = await sendOrQueue('/api/provider/logs', { entries: [{ item_id: +v.item_id, log_date: localISO(), prepared: p, sold: s, wasted: w }] });
      toast(r.queued ? t('You are offline — saved on this device and will be sent automatically.') : t('Saved'), r.queued ? 'warn' : undefined);
      setV({ item_id: '', prepared: '', sold: '', wasted: '' });
    } catch (err) { toast(err.message, 'err'); }
    setBusy(false);
  }
  return <Card className="quicklog" title={`⚡ ${t('Quick food log · today')}`} right={<a className="small" href="#log">{t('Full log')} →</a>}>
    <form className="ql-form" onSubmit={save}>
      <Field label={t('Item')}><select value={v.item_id} onChange={set('item_id')} required><option value="">{t('Choose…')}</option>{items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</select></Field>
      <Field label={t('Prepared')}><input type="number" inputMode="decimal" min="0" step="any" value={v.prepared} onChange={set('prepared')} required /></Field>
      <Field label={t('Sold')}><input type="number" inputMode="decimal" min="0" step="any" value={v.sold} onChange={set('sold')} required /></Field>
      <Field label={t('Wasted')} hint={t('empty = what was left')}><input type="number" inputMode="decimal" min="0" step="any" value={v.wasted} onChange={set('wasted')} /></Field>
      <Btn kind="primary" type="submit" busy={busy}>{t('Save')}</Btn>
    </form>
  </Card>;
}

/* ---------------- kitchen: listing photo ---------------- */
export function ListingPhotoBtn({ l, onDone }) {
  const inp = useRef(null);
  return <>
    {l.photo && <Btn size="sm" kind="ghost" title={t('See photo')} onClick={() => act(() => openFile(`/api/listings/${l.id}/photo`))}>🖼</Btn>}
    {['open', 'reserved'].includes(l.status) && <>
      <input ref={inp} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={async (e) => {
        const f = e.target.files[0]; e.target.value = ''; if (!f) return;
        if (f.size > 3e6) return toast(t('Photo is too large (max 3 MB)'), 'err');
        const data = await fileToB64(f);
        const photo = data.startsWith('data:') ? data : `data:${f.type};base64,${data}`;
        if (await act(() => api(`/api/provider/listings/${l.id}/photo`, { method: 'POST', body: { photo } }), t('Photo added'))) onDone?.();
      }} />
      <Btn size="sm" title={t(l.photo ? 'Change photo' : 'Add photo')} onClick={() => inp.current?.click()}>📷{l.photo ? '' : ` ${t('Photo')}`}</Btn></>}
  </>;
}
export const ListingPhotoView = ({ l }) => (l.has_photo ? <Btn size="sm" kind="ghost" onClick={() => act(() => openFile(`/api/listings/${l.id}/photo`))}>🖼 {t('See photo')}</Btn> : null);

/* ---------------- pickup timeline with times (kitchen requests and NGO pickups) ---------------- */
const STEPS = [['requested', 'requested_at', 'Requested'], ['accepted', 'accepted_at', 'Accepted'], ['picked_up', 'picked_up_at', 'Picked up'], ['delivered', 'delivered_at', 'Delivered']];
const hm = (s) => { if (!s) return ''; const d = utc(s); return isNaN(d) ? '' : d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); };
export function PickupTimeline({ r }) {
  const i = STEPS.findIndex(([k]) => k === r.status);
  if (i < 0) return <Badge s={r.status} />;
  return <ol className="ptl">{STEPS.map(([k, f, l], n) => <li key={k} className={n < i || r.status === 'delivered' ? 'done' : n === i ? 'now' : ''}>
    <span className="dot" aria-hidden="true" /><b>{t(l)}</b>{r[f] && n <= i ? <small>{hm(r[f])}</small> : null}</li>)}</ol>;
}

/* ---------------- kitchen: impact certificate verification QR ---------------- */
export function CertQr() {
  const [c, setC] = useState(null);
  useEffect(() => { api('/api/provider/certificate', { method: 'POST' }).then(setC).catch(() => setC(false)); }, []);
  if (!c) return null;
  const url = `${location.origin}/verify?h=${c.hash}`;
  return <div className="cert-qr">
    <span className="qr" dangerouslySetInnerHTML={{ __html: qrSvg(url, { margin: 2, size: 110 }) }} />
    <small>{t('Scan to check this certificate')}<br /><code>{c.hash.slice(0, 16)}…</code></small>
  </div>;
}

/* ---------------- kitchen: weekly email report switch ---------------- */
export function WeeklyReportCard({ ctx }) {
  const st = useLoad(() => api('/api/org/weekly-report'));
  const d = st.data;
  if (!d) return null;
  const mgr = ctx.user.org_role !== 'staff';
  return <Card title={`✉ ${t('Weekly email report')}`}>
    <p className="muted small">{t('Every Monday morning the managers get an email with last week’s prepared, sold and wasted totals, the waste rate, food donated and the most-wasted items. Weeks with no logs are skipped.')}</p>
    {!d.email && <div className="note warn small">⚠ {t('Email is not connected yet, so no report can be sent. The administrator connects it in Integrations → Email.')}</div>}
    <Check label={t('Send me the weekly report')} checked={d.on} disabled={!mgr} onChange={async (e) => { if (await act(() => api('/api/org/weekly-report', { method: 'POST', body: { on: e.target.checked } }), t('Saved'))) st.reload(); }} />
    {!mgr && <p className="muted small">{t('Only a manager can change this.')}</p>}
  </Card>;
}

/* ---------------- sample CSV for import ---------------- */
export function sampleCsv() {
  const blob = new Blob(['date,item,prepared,sold,wasted\n'], { type: 'text/csv' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'food-log-template.csv'; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/* ---------------- NGO: map of open surplus ---------------- */
export function SurplusMap({ listings, me, onRequest }) {
  const el = useRef(null); const [err, setErr] = useState(null);
  const pts = listings.filter((l) => l.lat !== null && l.lat !== undefined);
  useEffect(() => {
    if (!el.current || (!pts.length && !me)) return undefined;
    let map;
    loadLeaflet().then((L) => {
      if (!el.current) return;
      map = L.map(el.current);
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© OpenStreetMap contributors' }).addTo(map);
      const all = [];
      if (me) { all.push([me.lat, me.lng]); L.circleMarker([me.lat, me.lng], { radius: 9, color: '#7cc4ff', fillOpacity: 0.9, weight: 3 }).bindPopup(`<b>${escHtml(t('You'))}</b>`).addTo(map); }
      for (const l of pts) {
        all.push([l.lat, l.lng]);
        const m = L.circleMarker([l.lat, l.lng], { radius: 11, color: l.hours_left < 2 ? '#ff7a6b' : '#6fe08a', fillOpacity: 0.75, weight: 2 });
        const div = document.createElement('div');
        div.innerHTML = `<b>${escHtml(l.title)}</b><br>${escHtml(l.provider_name)} · ~${l.meals_estimate} ${escHtml(t('meals'))}${l.distance_km !== null ? ` · ${fmt(l.distance_km, 1)} km` : ''}<br>`;
        if (!l.my_request) { const b = document.createElement('button'); b.className = 'btn btn-primary btn-sm'; b.textContent = t('Request pickup'); b.onclick = () => onRequest(l); div.appendChild(b); }
        else { const s = document.createElement('i'); s.textContent = t(l.my_request); div.appendChild(s); }
        m.bindPopup(div).addTo(map);
      }
      map.fitBounds(all, { padding: [40, 40], maxZoom: 14 });
    }).catch((e) => setErr(e.message));
    return () => map?.remove();
  }, [listings, me]);
  if (!pts.length && !me) return <Empty icon="🗺" title={t('Nothing to show on the map')} text={t('Add your location in Profile to see the map.')} />;
  return <>{err ? <p className="form-msg err">{err}</p> : null}<div ref={el} className="map ngo-map" role="region" aria-label={t('Map of open surplus')} />
    <p className="muted small"><span style={{ color: '#3fbf63' }}>●</span> {t('open')} · <span style={{ color: '#ff7a6b' }}>●</span> {t('less than 2 hours left')} · <span style={{ color: '#7cc4ff' }}>●</span> {t('you')}</p></>;
}

/* ---------------- NGO: pickups filter tabs ---------------- */
export const PICKUP_TABS = [['active', 'Active'], ['waiting', 'Waiting'], ['done', 'Done'], ['all', 'All']];
export const pickupFilter = (tab) => (r) => (tab === 'active' ? ['accepted', 'picked_up'].includes(r.status) : tab === 'waiting' ? r.status === 'requested' : tab === 'done' ? !['accepted', 'picked_up', 'requested'].includes(r.status) : true);

/* ---------------- NGO: volunteer edit dialog ---------------- */
export async function editVolunteer(v) {
  const d = await ask({ title: t('Edit volunteer'), submit: t('Save'), initial: { name: v.name || '', phone: v.phone || '', email: v.email || '', vehicle: v.vehicle || '' },
    render: (x, set) => <Grid cols={2}>
      <Field label={t('Name')}><input required minLength={2} value={x.name} onChange={(e) => set('name', e.target.value)} /></Field>
      <Field label={t('Phone')}><input inputMode="tel" value={x.phone} onChange={(e) => set('phone', e.target.value)} /></Field>
      <Field label={t('Email')}><input type="email" value={x.email} onChange={(e) => set('email', e.target.value)} /></Field>
      <Field label={t('Vehicle')}><input value={x.vehicle} onChange={(e) => set('vehicle', e.target.value)} /></Field></Grid> });
  if (!d) return false;
  return act(() => api(`/api/ngo/volunteers/${v.id}`, { method: 'PATCH', body: Object.fromEntries(Object.entries(d).filter(([, x]) => x !== '')) }), t('Volunteer updated'));
}

/* ---------------- NGO: report date presets ---------------- */
export function reportPresets() {
  const d = new Date(), y = d.getFullYear(), m = d.getMonth();
  const iso = (x) => localISO(x);
  return [
    ['This month', iso(new Date(y, m, 1)), iso(d)],
    ['Last month', iso(new Date(y, m - 1, 1)), iso(new Date(y, m, 0))],
    ['Last 3 months', iso(new Date(y, m - 2, 1)), iso(d)],
    ['This year', iso(new Date(y, 0, 1)), iso(d)],
  ];
}

/* ---------------- containers: days out ---------------- */
export const daysOut = (c) => Math.max(0, Math.floor((Date.now() - utc(c.updated_at)) / 864e5));
