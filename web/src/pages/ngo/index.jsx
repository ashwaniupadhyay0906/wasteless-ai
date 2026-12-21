import { useState, useEffect, useRef } from 'react';
import { Ic } from '../../ui/icons.jsx';
import { api, downloadCSV } from '../../lib/api.js';
import { t, tr, fmt, when, timeLeft, shortDate, utc, longDate } from '../../lib/i18n.js';
import { Donut, QuickBar, PALETTE } from '../../ui/blocks.jsx';
import { useLoad, Loader, Card, Kpi, Badge, Table, Empty, Btn, Grid, Toolbar, Field, Check, FormMsg, useForm, act, ask, confirmAsk, toast, BarChart, Stars, ScoreBar, orgType, KV } from '../../ui/kit.jsx';
import { TrashBtn } from '../../ui/trash.jsx';
import { Profile } from '../provider/index.jsx';
import { deliveryDialog } from '../v102/org.jsx';
import { openFile } from '../../lib/api.js';
import { Tabs } from '../../ui/kit.jsx';
import { ScheduleCalendar } from '../v114/calendar.jsx';
import { SurplusMap, ListingPhotoView, PickupTimeline, PICKUP_TABS, pickupFilter, editVolunteer, reportPresets } from '../v114/index.jsx';

const GROUPS = { shelter: 'Shelter', slum: 'Slum / basti', old_age_home: 'Old age home', orphanage: 'Orphanage', street: 'Street / homeless', hospital: 'Hospital attendants', other: 'Other' };
const mapLink = (r) => (r.lat !== null && r.lat !== undefined ? `https://www.google.com/maps/dir/?api=1&destination=${r.lat},${r.lng}` : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent((r.address || '') + ' ' + (r.city || ''))}`);
const isManager = (ctx) => ctx.user.org_role !== 'staff';

function Overview() {
  const st = useLoad(async () => { const [s, l, r, n] = await Promise.all([api('/api/ngo/summary'), api('/api/ngo/listings'), api('/api/ngo/requests').catch(() => ({ requests: [] })), api('/api/notifications').catch(() => ({ notifications: [] }))]); return { s, l, reqs: r.requests || [], notes: n.notifications || [] }; }, [], { live: ['notification', 'listing'] });
  return <Loader state={st}>{({ s, l, reqs, notes }) => <>
    <Grid cols={4}>
      <Kpi icon="🍽" label={t('Meals received')} value={fmt(s.meals)} sub={t('{n} completed rescues', { n: s.delivered })} />
      <Kpi icon="🚚" tone={s.active ? 'warn' : ''} label={t('Active pickups')} value={s.active} sub={t('accepted or on the way')} />
      <Kpi icon="⏳" label={t('Waiting for provider')} value={s.waiting} sub={t('requests sent')} />
      <Kpi icon="📍" label={t('Open surplus nearby')} value={l.listings.length} sub={t('within {n} km', { n: l.radius_km })} />
    </Grid>
    {!l.has_location && <div className="alert medium"><span className="ai">⌖</span><div>{t('Add your location in Profile so we can rank surplus by distance.')} <a href="#profile">{t('Open profile')}</a></div></div>}
    <div className="ov-row3" style={{ gridTemplateColumns: '1.3fr 1fr 1fr' }}>
      <Card icon="📈" title={t('Meals received')} right={<span className="muted small">{t('last 30 days')}</span>}>
        {s.trend.length ? <BarChart labels={s.trend.map((x) => shortDate(x.date))} values={s.trend.map((x) => x.meals)} name={t('meals')} /> : <Empty title={t('No deliveries yet')} />}</Card>
      <Card icon="🍱" title={t('Best matches right now')}>
        {l.listings.length ? l.listings.slice(0, 3).map((x) => <div key={x.id} className="alert"><span className="ai">🍱</span><div><b>{x.title}</b><br /><span className="muted small">{x.provider_name} · {x.distance_km !== null ? `${fmt(x.distance_km, 1)} km · ` : ''}{timeLeft(x.best_before)} · {t('match {n}/100', { n: x.score })}</span></div></div>)
          : <Empty title={t('Nothing open right now')} text={t('You will be notified when new surplus is listed nearby.')} />}
        <Toolbar><a className="btn btn-primary btn-sm" href="#nearby">{t('See all nearby surplus')}</a></Toolbar>
      </Card>
      <Card icon="🚚" title={t('Pickup status')} right={<a className="small" href="#pickups">{t('View all')} →</a>}>
        {(() => { const c = (k) => reqs.filter((r) => r.status === k).length; return <Donut segments={[[t('Delivered'), c('delivered'), 'var(--brand)'], [t('Picked up'), c('picked_up'), 'var(--c-violet)'], [t('Accepted'), c('accepted'), 'var(--c-blue)'], [t('Waiting for provider'), c('requested'), 'var(--c-amber)']]} sub={t('requests')} empty={t('No pickup requests yet')} />; })()}
      </Card>
    </div>
    <Card icon="🕘" title={t('Recent activity')} right={<a className="small" href="#notifications">{t('View all')} →</a>}>
      <div className="act-list">{notes.length ? notes.slice(0, 6).map((n) => <div key={n.id}><Ic i="✅" size={16} /><span>{tr(n.message)}</span><small>{when(n.created_at)}</small></div>) : <p className="muted small">{t('No activity yet')}</p>}</div></Card>
    <QuickBar items={[{ icon: '📍', label: t('Nearby surplus'), href: '#nearby' }, { icon: '🚚', label: t('My pickups'), href: '#pickups' }, { icon: '📅', label: t('Pickup schedule'), href: '#schedule' }, { icon: '🙋', label: t('Volunteers'), href: '#volunteers' }, { icon: '📊', label: t('Reports & impact'), href: '#reports' }]} />
  </>}</Loader>;
}

function Nearby() {
  const [radius, setRadius] = useState(() => Number(sessionStorage.getItem('wl_radius') || 25));
  const [view, setView] = useState(() => sessionStorage.getItem('wl_nview') || 'list');
  const st = useLoad(() => api('/api/ngo/listings?radius=' + radius), [radius], { live: ['listing', 'notification'] });
  async function request(l) {
    const d = await ask({ title: t('Request this pickup'), submit: t('Send request'), initial: { note: '' },
      render: (v, set) => <Field label={t('Note for the provider (optional)')}><textarea rows={3} maxLength={300} placeholder={t('Who will come, vehicle, ETA…')} value={v.note} onChange={(e) => set('note', e.target.value)} /></Field> });
    if (d && await act(() => api(`/api/ngo/listings/${l.id}/request`, { method: 'POST', body: d.note ? d : {} }), t('Request sent — the provider has been notified'))) st.reload();
  }
  return <Loader state={st}>{({ listings, has_location, me }) => <>
    <Grid cols={4}>
      <Kpi icon="🍱" label={t('Open listings')} value={fmt(listings.length)} sub={t('within {n} km', { n: radius })} />
      <Kpi icon="🍽" label={t('Meals available')} value={fmt(listings.reduce((a, l) => a + (l.meals_estimate || 0), 0))} sub={t('provider estimate')} />
      <Kpi icon="⏱" tone={listings.some((l) => l.hours_left < 2) ? 'warn' : ''} label={t('Urgent (under 2 h)')} value={fmt(listings.filter((l) => l.hours_left < 2).length)} sub={t('pick up first')} />
      <Kpi icon="📨" label={t('Requested by you')} value={fmt(listings.filter((l) => l.my_request).length)} sub={t('waiting or accepted')} />
    </Grid>
    <Toolbar><Tabs tabs={[['list', `☰ ${t('List')}`], ['map', `🗺 ${t('Map')}`]]} value={view} onChange={(v) => { sessionStorage.setItem('wl_nview', v); setView(v); }} /><span className="grow muted">{t('{n} open listing(s), best match first.', { n: listings.length })}</span>
      <Field label={t('Radius')}><select value={radius} onChange={(e) => { sessionStorage.setItem('wl_radius', e.target.value); setRadius(+e.target.value); }}>{[5, 10, 25, 50, 100].map((r) => <option key={r} value={r}>{r} km</option>)}</select></Field>
      <Btn size="sm" onClick={st.reload}>↻ {t('Refresh')}</Btn></Toolbar>
    {!has_location && <div className="alert medium"><span className="ai">⌖</span><div>{t('Distances are unavailable until you add your location in Profile.')}</div></div>}
    {view === 'map' ? <Card><SurplusMap listings={listings} me={me} onRequest={request} /></Card> : listings.length ? <div className="lcards">{listings.map((l) => <article key={l.id} className="lcard">
      <div className="toolbar"><span className="grow">{l.is_veg ? `🟢 ${t('Veg')}` : `🔴 ${t('Non-veg')}`}</span><Badge s={l.hours_left < 2 ? 'high' : 'medium'}>{timeLeft(l.best_before)}</Badge></div>
      <h3>{l.title}</h3>
      <div className="meta"><span>🍽 ~{l.meals_estimate} {t('meals')}</span><span>📦 {fmt(l.quantity, 1)} {t(l.unit)}</span>{l.distance_km !== null && <span>📍 {fmt(l.distance_km, 1)} km</span>}</div>
      <div className="meta"><span><b>{l.provider_name}</b> · {orgType(l.provider_type)}{l.provider_rating ? <> · ★ {l.provider_rating}</> : null}</span><span>{l.address || ''} {l.city || ''}</span></div>
      {l.description && <p className="small muted">{l.description}</p>}
      {l.pickup_start && <div className="meta"><span>{t('Pickup {from} – {to}', { from: when(l.pickup_start), to: when(l.pickup_end) })}</span></div>}
      <ScoreBar value={l.score} />
      <div className="toolbar">{l.my_request ? <Badge s={l.my_request} /> : <Btn size="sm" kind="primary" onClick={() => request(l)}>{t('Request pickup')}</Btn>}
        <ListingPhotoView l={l} /><a className="btn btn-ghost btn-sm" href={mapLink(l)} target="_blank" rel="noopener noreferrer">{t('Directions')} ↗</a></div>
    </article>)}</div> : <Empty title={t('No open surplus in this radius')} text={t('You will get a notification as soon as something is listed nearby.')} />}
  </>}</Loader>;
}

/* live location sharing during an active pickup */
function useShareLocation() {
  const [sharing, setSharing] = useState(null); // request id
  const watch = useRef(null); const last = useRef(0);
  const stop = () => { if (watch.current !== null) navigator.geolocation.clearWatch(watch.current); watch.current = null; setSharing(null); };
  const start = (id) => {
    if (!navigator.geolocation) { toast(t('Location is not available on this device'), 'err'); return; }
    stop(); setSharing(id);
    watch.current = navigator.geolocation.watchPosition((p) => {
      if (Date.now() - last.current < 15000) return; last.current = Date.now();
      api(`/api/ngo/requests/${id}/location`, { method: 'POST', body: { lat: +p.coords.latitude.toFixed(5), lng: +p.coords.longitude.toFixed(5) } }).catch((e) => { toast(e.message, 'err'); stop(); });
    }, () => { toast(t('Location permission was denied'), 'err'); stop(); }, { enableHighAccuracy: true, maximumAge: 10000 });
    toast(t('Sharing live location with the provider'));
  };
  useEffect(() => stop, []);
  return { sharing, start, stop };
}

function Pickups({ ctx }) {
  const st = useLoad(async () => { const [{ requests }, v] = await Promise.all([api('/api/ngo/requests'), api('/api/ngo/volunteers').catch(() => ({ volunteers: [] }))]); return { requests, vols: v.volunteers.filter((x) => x.active) }; }, [], { live: ['notification'] });
  const loc = useShareLocation();
  const [tab, setTab] = useState(() => sessionStorage.getItem('wl_ptab') || 'active');
  async function step(r, a) {
    let body = { action: a };
    if (a === 'picked_up') {
      const d = await ask({ title: t('Food safety check'), submit: t('Confirm'), initial: { otp: '', condition_ok: true, packaging_ok: true, temperature_ok: true, notes: '', refuse: false },
        validate: (v) => ((!v.condition_ok || !v.packaging_ok || !v.temperature_ok || v.refuse) && !v.notes ? t('Please add a note about what is wrong') : null),
        render: (v, set) => <><Field label={t('Handover code from the kitchen')} hint={t('the kitchen sees it on their pickup request')}><input inputMode="numeric" maxLength={4} value={v.otp} onChange={(e) => set('otp', e.target.value)} /></Field>
          <p className="muted small">{t('Check the food before you take it. Tick each point that is fine.')}</p>
          <div className="check-grid"><Check label={t('Looks, smells fine')} checked={v.condition_ok} onChange={(e) => set('condition_ok', e.target.checked)} />
            <Check label={t('Packed & covered')} checked={v.packaging_ok} onChange={(e) => set('packaging_ok', e.target.checked)} />
            <Check label={t('Hot / cold as needed')} checked={v.temperature_ok} onChange={(e) => set('temperature_ok', e.target.checked)} /></div>
          <Field label={t('Notes (required if something is wrong)')}><textarea rows={2} maxLength={500} value={v.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
          <Check label={t('Refuse this food (it will not be picked up and the admin is informed)')} checked={v.refuse} onChange={(e) => set('refuse', e.target.checked)} /></> });
      if (!d) return; body = { ...body, ...d, notes: d.notes || undefined, otp: d.otp || undefined };
    }
    if (a === 'delivered') {
      const d = await deliveryDialog(r.meals_estimate, GROUPS);
      if (!d) return; body = { ...body, ...d };
      if (loc.sharing === r.id) loc.stop();
    }
    if (a === 'cancel' && !(await confirmAsk(t('Cancel this pickup?'), t('The provider will be notified and the food can go to another partner.'), t('Cancel pickup')))) return;
    const ok = await act(() => api(`/api/ngo/requests/${r.id}`, { method: 'PATCH', body }),
      { picked_up: body.refuse ? t('Food refused — provider and admin informed') : t('Marked as picked up'), delivered: t('Delivery recorded — thank you!'), cancel: t('Pickup cancelled') }[a]);
    if (ok) st.reload();
  }
  async function rate(r) {
    const d = await ask({ title: t('Rate this provider'), submit: t('Save rating'), initial: { rating: 5, comment: '' },
      render: (v, set) => <><div className="rating-pick" role="radiogroup" aria-label={t('Rating')}>{[1, 2, 3, 4, 5].map((n) => <button type="button" key={n} className={n <= v.rating ? 'on' : ''} onClick={() => set('rating', n)} aria-label={`${n}`}>★</button>)}</div>
        <Field label={t('Comment (optional)')}><textarea rows={3} maxLength={500} placeholder={t('Food quality, packing, ready on time…')} value={v.comment} onChange={(e) => set('comment', e.target.value)} /></Field></> });
    if (d && await act(() => api(`/api/ngo/requests/${r.id}/rating`, { method: 'POST', body: { rating: d.rating, comment: d.comment || undefined } }), t('Thank you for the rating'))) st.reload();
  }
  return <Loader state={st}>{({ requests, vols }) => <><Grid cols={5}>
    <Kpi icon="📨" label={t('Waiting for provider')} value={fmt(requests.filter((r) => r.status === 'requested').length)} sub={t('requests sent')} />
    <Kpi icon="📅" label={t('Accepted')} value={fmt(requests.filter((r) => r.status === 'accepted').length)} sub={t('go and pick up')} />
    <Kpi icon="🚚" label={t('Picked up')} value={fmt(requests.filter((r) => r.status === 'picked_up').length)} sub={t('on the way')} />
    <Kpi icon="✅" label={t('Delivered')} value={fmt(requests.filter((r) => r.status === 'delivered').length)} sub={t('{n} meals', { n: fmt(requests.filter((r) => r.status === 'delivered').reduce((a, r) => a + (r.meals_delivered || 0), 0)) })} />
    <Kpi icon="✖" label={t('Declined / cancelled')} value={fmt(requests.filter((r) => ['rejected', 'cancelled'].includes(r.status)).length)} sub={t('all time')} />
  </Grid><Card icon="🚚" title={t('My pickups')}>
    <Tabs tabs={PICKUP_TABS.map(([k, l]) => [k, `${t(l)} (${requests.filter(pickupFilter(k)).length})`])} value={tab} onChange={(v) => { sessionStorage.setItem('wl_ptab', v); setTab(v); }} />
    {loc.sharing && <div className="alert"><span className="live-dot" /><div>{t('Sharing live location for pickup #{id}. Keep this page open.', { id: loc.sharing })} <Btn size="sm" onClick={loc.stop}>{t('Stop sharing')}</Btn></div></div>}
    <Table perPage={10} detailTitle={(r) => r ? r.title : t('Pickup details')} detail={(r) => <><KV rows={[[t('Provider'), r.provider_name], [t('Status'), <Badge s={r.status} />], [t('Best before'), when(r.best_before)], [t('Pickup at'), r.pickup_at ? when(r.pickup_at) : '—'], [t('Quantity'), r.approved_qty ? `${fmt(r.approved_qty, 2)} (${t('part')})` : r.meals_estimate ? `~${r.meals_estimate} ${t('meals')}` : '—'], r.reject_reason && [t('Reason'), r.reject_reason], [t('Volunteer'), r.volunteer_name || t('not assigned')]]} /><PickupTimeline r={r} /></>} cols={[
      { label: t('Listing'), render: (r) => <><b>{r.title}</b><br /><small className="muted">~{r.meals_estimate} {t('meals')} · {t('best before {when}', { when: when(r.best_before) })}</small></> },
      { label: t('Provider'), render: (r) => <>{r.provider_name}<br /><small className="muted">{r.address || ''} {r.city || ''}{r.provider_phone && ['accepted', 'picked_up'].includes(r.status) ? ` · ☎ ${r.provider_phone}` : ''}</small></> },
      { label: t('Progress'), render: (r) => <><Badge s={r.status} /><br />{r.meals_delivered !== null && r.meals_delivered !== undefined ? <small className="muted">{t('{n} meals delivered', { n: r.meals_delivered })}</small> : null}
        {r.condition_ok !== null && r.condition_ok !== undefined ? <><br /><small className="muted">{t('Safety check done')}</small></> : null}</> },
      { label: t('Volunteer'), render: (r) => (['accepted', 'picked_up'].includes(r.status) && vols.length && isManager(ctx)
        ? <select value={r.volunteer_id || ''} aria-label={t('Assign volunteer')} onChange={(e) => act(async () => { await api(`/api/ngo/requests/${r.id}`, { method: 'PATCH', body: { action: 'assign', volunteer_id: e.target.value ? +e.target.value : null } }); st.reload(); }, t('Volunteer assigned — provider notified'))}>
          <option value="">—</option>{vols.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select> : r.volunteer_name || '—') },
      { label: '', render: (r) => <div className="actions">
        {r.status === 'accepted' && <Btn size="sm" kind="primary" onClick={() => step(r, 'picked_up')}>{t('Safety check & pick up')}</Btn>}
        {r.status === 'picked_up' && <Btn size="sm" kind="primary" onClick={() => step(r, 'delivered')}>{t('Mark delivered')}</Btn>}
        {['accepted', 'picked_up'].includes(r.status) && (loc.sharing === r.id ? <Btn size="sm" onClick={loc.stop}>⏹ {t('Stop location')}</Btn> : <Btn size="sm" onClick={() => loc.start(r.id)}>📡 {t('Share live location')}</Btn>)}
        {r.status === 'delivered' && (r.rating ? <Stars n={r.rating} /> : <Btn size="sm" onClick={() => rate(r)}>{t('Rate provider')}</Btn>)}
        {r.status === 'delivered' && isManager(ctx) && ctx.user.reg_80g && <Btn size="sm" onClick={async () => { const d = await ask({ title: t('Donation receipt (80G)'), submit: t('Make receipt'), initial: { value_amount: '' }, render: (v, set) => <Field label={t('Value of the food ({c})', { c: ctx.user.currency || 'INR' })}><input type="number" min="1" value={v.value_amount} onChange={(e) => set('value_amount', e.target.value)} /></Field> });
          if (d) { const x = await act(() => api(`/api/ngo/requests/${r.id}/receipt`, { method: 'POST', body: { value_amount: +d.value_amount } }), t('Receipt made')); if (x) openFile(`/api/receipts/${x.id}/pdf`); } }}>🧾 {t('Receipt')}</Btn>}
        {['requested', 'accepted'].includes(r.status) && <Btn size="sm" kind="danger" onClick={() => step(r, 'cancel')}>{t('Cancel')}</Btn>}
        {['accepted', 'picked_up'].includes(r.status) && <a className="btn btn-ghost btn-sm" target="_blank" rel="noopener noreferrer" href={mapLink(r)}>{t('Directions')} ↗</a>}</div> }]}
      rows={requests.filter(pickupFilter(tab))} empty={requests.length ? t('Nothing in this tab') : t('No pickups yet — request surplus from Nearby surplus')} />
  </Card>
    <QuickBar items={[{ icon: '📍', label: t('Nearby surplus'), href: '#nearby' }, { icon: '📅', label: t('Pickup schedule'), href: '#schedule' }, { icon: '🧭', label: t('Route plan'), href: '#route' }, { icon: '🧾', label: t('Receipts'), href: '#receipts' }]} />
  </>}</Loader>;
}

function Schedule() {
  const st = useLoad(() => api('/api/ngo/schedule'), [], { live: ['notification'] });
  const [view, setView] = useState(() => sessionStorage.getItem('wl_sview') || 'list');
  const sw = <Tabs tabs={[['list', `☰ ${t('List')}`], ['cal', `📅 ${t('Calendar')}`]]} value={view} onChange={(v) => { sessionStorage.setItem('wl_sview', v); setView(v); }} />;
  if (view === 'cal') return <>{sw}<ScheduleCalendar /></>;
  return <Loader state={st}>{({ pickups }) => {
    const groups = {};
    for (const p of pickups) { const k = longDate(utc(p.start_at)); (groups[k] ||= []).push(p); }
    const today = new Date().toISOString().slice(0, 10);
    const kp = <Grid cols={4}><Kpi icon="📅" label={t('Upcoming pickups')} value={fmt(pickups.length)} sub={t('accepted, in time order')} />
      <Kpi icon="⏰" label={t('Today')} value={fmt(pickups.filter((p) => String(p.start_at).slice(0, 10) === today).length)} sub={t('pickups planned today')} />
      <Kpi icon="🚚" label={t('On the way')} value={fmt(pickups.filter((p) => p.status === 'picked_up').length)} sub={t('picked up')} />
      <Kpi icon="🙋" tone={pickups.some((p) => !p.volunteer_name) ? 'warn' : ''} label={t('Without a volunteer')} value={fmt(pickups.filter((p) => !p.volunteer_name).length)} sub={t('assign someone')} /></Grid>;
    return Object.keys(groups).length ? <>{kp}{sw}{Object.entries(groups).map(([d, list]) => <Card key={d} title={`📅 ${d}`}>
      {list.map((p) => <div key={p.id} className={`alert ${p.status === 'picked_up' ? '' : 'medium'}`}><span className="ai">{p.status === 'picked_up' ? '🚚' : '⏰'}</span><div>
        <b>{p.title}</b> · ~{p.meals_estimate} {t('meals')} <Badge s={p.status} /><br />
        <span className="muted small">{p.provider_name} · {p.address || ''} {p.city || ''}{p.provider_phone ? ` · ☎ ${p.provider_phone}` : ''}</span><br />
        <span className="small">{t('Pickup')} {when(p.start_at)}{p.pickup_end ? ` – ${when(p.pickup_end)}` : ''} · {t('best before {when}', { when: when(p.best_before) })} ({timeLeft(p.best_before)}) · {t('Volunteer')}: {p.volunteer_name || t('not assigned')}</span></div></div>)}
    </Card>)}</> : <>{kp}<Card><Empty title={t('No upcoming pickups')} text={t('Accepted pickups appear here in time order.')} /></Card></>;
  }}</Loader>;
}

function Volunteers({ ctx }) {
  const st = useLoad(() => api('/api/ngo/volunteers'));
  const f = useForm({ name: '', phone: '', email: '', vehicle: '' });
  return <Loader state={st}>{({ volunteers }) => <><Grid cols={3}>
    <Kpi icon="🙋" label={t('Volunteers')} value={fmt(volunteers.length)} sub={t('{n} active', { n: volunteers.filter((v) => v.active).length })} />
    <Kpi icon="🚚" label={t('Deliveries')} value={fmt(volunteers.reduce((a, v) => a + (v.deliveries || 0), 0))} sub={t('by all volunteers')} />
    <Kpi icon="🛵" label={t('With a vehicle')} value={fmt(volunteers.filter((v) => v.vehicle).length)} sub={t('can carry larger pickups')} />
  </Grid><Grid cols={2}>
    {isManager(ctx) && <Card icon="➕" title={t('Add a volunteer')}>
      <form className="form" onSubmit={(e) => f.submit(e, async (v) => { const body = Object.fromEntries(Object.entries(v).filter(([, x]) => x)); await api('/api/ngo/volunteers', { method: 'POST', body }); f.setV({ name: '', phone: '', email: '', vehicle: '' }); st.reload(); return t('Volunteer added'); })}>
        <Field label={t('Name')}><input required minLength={2} {...f.bind('name')} /></Field>
        <Field label={t('Phone')}><input inputMode="tel" {...f.bind('phone')} /></Field>
        <Field label={t('Email (optional)')}><input type="email" {...f.bind('email')} /></Field>
        <Field label={t('Vehicle')}><input placeholder={t('Bike, van, e-rickshaw…')} {...f.bind('vehicle')} /></Field>
        <FormMsg msg={f.msg} /><Btn kind="primary" type="submit" busy={f.busy}>{t('Add volunteer')}</Btn></form></Card>}
    <Card icon="🙋" title={t('Volunteers')}>
      <Table cols={[{ label: t('Name'), render: (v) => <><b>{v.name}</b><br /><small className="muted">{[v.phone, v.email, v.vehicle].filter(Boolean).join(' · ')}</small></> }, { label: t('Deliveries'), key: 'deliveries', num: true },
        { label: t('Status'), render: (v) => <Badge s={v.active ? 'active' : 'inactive'} /> },
        { label: '', render: (v) => (isManager(ctx) ? <div className="actions"><Btn size="sm" kind="ghost" title={t('Edit')} onClick={async () => { if (await editVolunteer(v)) st.reload(); }}>✏ {t('Edit')}</Btn><Btn size="sm" onClick={() => act(async () => { await api(`/api/ngo/volunteers/${v.id}`, { method: 'PATCH', body: { active: !v.active } }); st.reload(); })}>{t(v.active ? 'Deactivate' : 'Activate')}</Btn>{!v.active && <TrashBtn kind="volunteer" id={v.id} onDone={st.reload} />}</div> : null) }]} rows={volunteers} empty={t('No volunteers yet')} />
    </Card>
  </Grid></>}</Loader>;
}

function Reports() {
  const [range, setRange] = useState({ from: '', to: '' });
  const [draft, setDraft] = useState({});
  const st = useLoad(() => api(`/api/ngo/reports?from=${range.from}&to=${range.to}`), [range]);
  return <Loader state={st}>{(r) => <>
    <Card><Toolbar>
      <Field label={t('From')}><input type="date" value={draft.from || r.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} /></Field>
      <Field label={t('To')}><input type="date" value={draft.to || r.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} /></Field>
      <Btn onClick={() => setRange({ from: draft.from || r.from, to: draft.to || r.to })}>{t('Apply')}</Btn>
      <div className="actions presets">{reportPresets().map(([l, a, b]) => <Btn key={l} size="sm" kind={r.from === a && r.to === b ? 'primary' : 'ghost'} onClick={() => { setDraft({ from: a, to: b }); setRange({ from: a, to: b }); }}>{t(l)}</Btn>)}</div><span className="grow" />
      <Btn size="sm" onClick={() => { if (!downloadCSV(`distributions_${r.from}_${r.to}`, r.distributions.map((d) => ({ date: d.delivered_at, listing: d.title, meals: d.meals_delivered, place: d.place, group: GROUPS[d.group_type] || d.group_type, people_served: d.people_served })))) toast(t('Nothing to export'), 'warn'); }}>⬇ {t('Distribution CSV')}</Btn>
      <Btn size="sm" onClick={() => window.print()}>🖨 {t('Print / save as PDF')}</Btn></Toolbar></Card>
    <Grid cols={4}><Kpi icon="🍽" label={t('Meals received & delivered')} value={fmt(r.totals.meals)} /><Kpi icon="👥" label={t('People served')} value={fmt(r.totals.people)} sub={t('reported at delivery')} /><Kpi icon="✅" label={t('Completed rescues')} value={fmt(r.totals.rescues)} /><Kpi icon="🏪" label={t('Providers')} value={fmt(r.byProvider.length)} sub={t('gave you food')} /></Grid>
    <Grid cols={3}>
      <Card icon="📈" className="span2" title={t('Meals by month')}>{r.byMonth.length ? <BarChart labels={r.byMonth.map((m) => m.month)} values={r.byMonth.map((m) => m.meals)} name={t('meals')} /> : <Empty title={t('No deliveries in this period')} />}</Card>
      <Card icon="👥" title={t('Who was served')}><Donut segments={r.byGroup.map((g, i) => [t(GROUPS[g.group_type] || g.group_type), g.people || 0, PALETTE[i % PALETTE.length]])} sub={t('people')} empty={t('No distributions recorded')} /><Table cols={[{ label: t('Group'), render: (g) => t(GROUPS[g.group_type] || g.group_type) }, { label: t('Deliveries'), key: 'deliveries', num: true }, { label: t('People'), key: 'people', num: true }]} rows={r.byGroup} rowKey={(g) => g.group_type} empty={t('No distributions recorded')} /></Card>
    </Grid>
    <Card icon="🏪" title={t('Food received from')}><Table cols={[{ label: t('Provider'), key: 'provider' }, { label: t('Rescues'), key: 'rescues', num: true }, { label: t('Meals'), key: 'meals', num: true }]} rows={r.byProvider} rowKey={(p) => p.provider} empty={t('No deliveries in this period')} /></Card>
  </>}</Loader>;
}

export const ngoPages = {
  group: 'NGO / partner',
  pages: [
    { key: 'overview', title: 'Overview', icon: '◧', Comp: Overview },
    { key: 'nearby', title: 'Nearby surplus', icon: '📍', Comp: Nearby },
    { key: 'pickups', title: 'My pickups', icon: '🚚', Comp: Pickups },
    { key: 'schedule', title: 'Pickup schedule', icon: '📅', Comp: Schedule },
    { key: 'volunteers', title: 'Volunteers', icon: '🙋', Comp: Volunteers },
    { key: 'reports', title: 'Reports & impact', icon: '📊', Comp: Reports },
    { key: 'profile', title: 'Organisation profile', icon: '🏢', Comp: Profile },
  ],
};
