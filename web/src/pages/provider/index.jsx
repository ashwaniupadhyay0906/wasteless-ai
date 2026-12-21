import { useState, useEffect } from 'react';
import { Ic } from '../../ui/icons.jsx';
import { api, sendOrQueue, downloadCSV, openFile } from '../../lib/api.js';
import { t, tr, fmt, pct, day, when, timeLeft, shortDate } from '../../lib/i18n.js';
import { useLoad, Loader, Card, Kpi, Badge, Table, Empty, Btn, Grid, Toolbar, Field, Check, FormMsg, useForm, act, ask, confirmAsk, toast, LineChart, BarChart, Stars, Tabs, orgType, KV, autoDetail } from '../../ui/kit.jsx';
import { TrashBtn, trashSelect } from '../../ui/trash.jsx';
import { Donut, QuickBar, RankBars, StatList, Est, BarChartMulti, PALETTE, MiniMonth, TabBar, AlertList, HealthBox, ImpactTiles } from '../../ui/blocks.jsx';
import { HeroSide } from '../../ui/hero.jsx';
import { OrgDetails, Suppliers, PurchaseOrders, StockLedger, StockValueCard, useStockSummary } from '../v119/index.jsx';
import { PickupMapCard } from '../v121/pickupmap.jsx';
import { KitchenTasks, QualityChecklist, PrepSelect, PrepTimeline, KitchenNotes, DaySummary, ItemThumb, ItemPhotoBtn } from '../v121/kitchen.jsx';
import { StartChecklist, QuickLog, ListingPhotoBtn, PickupTimeline, CertQr, WeeklyReportCard } from '../v114/index.jsx';

const REASONS = { over_prepared: 'Over-prepared', spoiled: 'Spoiled', plate_waste: 'Plate waste', storage: 'Storage problem', other: 'Other' };
const ALL_TAGS = ['nuts', 'gluten', 'dairy', 'egg', 'soy', 'seafood', 'jain', 'halal', 'satvik', 'vegan'];
const TAG_LABEL = { nuts: 'Contains nuts', gluten: 'Contains gluten', dairy: 'Contains dairy', egg: 'Contains egg', soy: 'Contains soy', seafood: 'Contains seafood', jain: 'Jain', halal: 'Halal', satvik: 'Satvik', vegan: 'Vegan' };
const FOOD_TYPES = { cooked_veg: 'Cooked veg', cooked_nonveg: 'Cooked non-veg', rice: 'Rice', dairy: 'Dairy / sweets', bakery: 'Bakery', raw_veg: 'Raw vegetables', fruit: 'Fruit', packaged: 'Packaged', dry: 'Dry ration' };
const SLOTS = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snacks: 'Snacks', all_day: 'All day' };
const todayISO = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const localDT = (h) => { const d = new Date(Date.now() + h * 36e5); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
const isManager = (ctx) => ctx.user.org_role !== 'staff';
const wxIcon = (d) => (d.rain >= 5 ? '🌧' : d.temp >= 36 ? '🔥' : d.temp !== null && d.temp !== undefined && d.temp <= 15 ? '🧥' : d.temp !== null && d.temp !== undefined ? '☀' : '');

/* ---------------------------------------------------------------- overview (v1.18 layout) */
function Overview({ ctx }) {
  const [rng, setRng] = useState(7);
  const st = useLoad(async () => { const [s, a, n, r] = await Promise.all([api('/api/provider/summary'), api('/api/provider/alerts'), api('/api/notifications').catch(() => ({ notifications: [] })), api('/api/provider/requests').catch(() => ({ requests: [] }))]); return { s, alerts: a.alerts, notes: n.notifications || [], reqs: r.requests || [] }; }, [], { live: ['notification'] });
  return <Loader state={st}>{({ s, alerts, notes, reqs }) => {
    const L = Object.fromEntries(s.listings.map((x) => [x.status, x.n])), P = Object.fromEntries((s.pickups || []).map((x) => [x.status, x.n]));
    const tr7 = s.trend.slice(-rng);
    const pk = ['requested', 'accepted', 'picked_up', 'delivered'].reduce((a, k) => a + (P[k] || 0), 0);
    const upcoming = reqs.filter((r) => ['accepted', 'picked_up'].includes(r.status) && Date.parse(String(r.best_before).replace(' ', 'T') + 'Z') > Date.now()).slice(0, 4);
    return <>
      <StartChecklist />
      <Grid cols={5}>
        <Kpi icon="🍲" label={t('Food prepared · 30 days')} value={fmt(s.totals.prepared)} sub={t('{n} active menu items', { n: s.items })} trend={s.trend.map((x) => x.prepared)} />
        <Kpi icon="🗑" tone={s.waste_rate > 0.1 ? 'warn' : ''} label={t('Food waste · 30 days')} value={fmt(s.totals.wasted)} sub={t('{p} of prepared', { p: pct(s.waste_rate) })} trend={s.trend.map((x) => x.wasted)} />
        <Kpi icon="🍽" label={t('Meals donated')} value={fmt(s.donated.meals)} sub={t('{n} completed rescues', { n: s.donated.rescues })} />
        <Kpi icon="🚚" tone={s.pending_requests ? 'warn' : ''} label={t('Pickup requests waiting')} value={s.pending_requests} sub={t('{n} open listings', { n: L.open || 0 })} />
        <Kpi icon="🌍" label={t('CO₂e avoided')} value={`${fmt(s.estimate?.co2_kg)} kg`} sub={<>{t('from delivered meals')} <Est /></>} />
      </Grid>
      <div className="ov-row3" style={{ gridTemplateColumns: '1.5fr 1fr 1fr' }}>
        <Card icon="📊" title={t('Prepared vs sold vs wasted')} right={<select value={rng} onChange={(e) => setRng(+e.target.value)} aria-label={t('Range')}><option value={7}>{t('Last 7 days')}</option><option value={14}>{t('Last 14 days')}</option><option value={30}>{t('Last 30 days')}</option></select>}>
          {tr7.length ? <BarChartMulti labels={tr7.map((x) => shortDate(x.date))} series={[[t('Prepared'), tr7.map((x) => x.prepared), 'var(--c-green, #16a34a)'], [t('Sold'), tr7.map((x) => x.sold), 'var(--brand)'], [t('Wasted'), tr7.map((x) => x.wasted), 'var(--c-red)']]} /> : <Empty icon="📊" title={t('Log daily food to see this.')} />}
        </Card>
        <Card icon="🏅" title={t('Your impact')} sub={t('all time')}>
          <div className="impact-split"><Donut segments={[[t('Meals donated'), s.donated.meals, 'var(--brand)']]} center={fmt(s.donated.meals)} sub={t('meals')} empty={t('No verified deliveries yet')} />
            <StatList rows={[[t('Food saved'), `${fmt(s.estimate?.food_kg ?? 0)} kg`], [t('Meals donated'), fmt(s.donated.meals)], [t('CO₂e avoided'), `${fmt(s.estimate?.co2_kg ?? 0)} kg`]]} /></div>
          <p className="muted small"><Est /> {t('kg and CO₂e are estimates from delivered meals.')}</p>
        </Card>
        <Card icon="✦" title={t('AI insights')} right={<span className="pill-ok">{t('Beta')}</span>}>
          {alerts.length ? <div className="rec-list">{alerts.slice(0, 3).map((a, i) => <div key={i} className="rec"><span className="ri"><Ic i={a.kind === 'expiring' ? '⏱' : a.kind === 'inventory' ? '📦' : '📈'} size={18} /></span><div>{tr(a.message)}</div></div>)}</div>
            : <Empty icon="✅" title={t('No alerts')} text={s.items ? t('Your preparation is in line with the forecast.') : t('Add menu items and daily logs to get alerts.')} />}
          <a className="btn btn-primary btn-wide" href="#insights">{t('View AI recommendations')} →</a>
        </Card>
      </div>
      <div className="ov-row3">
        <Card icon="🚚" title={t('Surplus & pickup status')} right={<a className="small" href="#requests">{t('View all')} →</a>}>
          <Donut segments={[[t('Delivered'), P.delivered || 0, 'var(--brand)'], [t('Picked up'), P.picked_up || 0, 'var(--c-violet)'], [t('Accepted'), P.accepted || 0, 'var(--c-blue)'], [t('Waiting for you'), P.requested || 0, 'var(--c-amber)']]} center={pk ? pct((P.delivered || 0) / pk) : '—'} sub={t('delivered')} empty={t('No pickup requests yet')} />
        </Card>
        <Card icon="🍱" title={t('Your listings')} right={<a className="small" href="#listings">{t('View all')} →</a>}>
          <StatList rows={[[t('Open for pickup'), fmt(L.open || 0)], [t('Reserved'), fmt(L.reserved || 0)], [t('Picked up / delivered'), fmt((L.picked_up || 0) + (L.delivered || 0))], [t('Expired'), fmt(L.expired || 0)], [t('Cancelled'), fmt(L.cancelled || 0)]]} />
        </Card>
        <Card icon="🕘" title={t('Recent activity')} right={<a className="small" href="#notifications">{t('View all')} →</a>}>
          <div className="act-list">{notes.length ? notes.slice(0, 5).map((n) => <div key={n.id}><Ic i="✅" size={16} /><span>{tr(n.message)}</span><small>{when(n.created_at)}</small></div>) : <p className="muted small">{t('No activity yet')}</p>}</div>
        </Card>
      </div>
      <div className="ov-row2">
        <Card icon="📅" title={t('Today at a glance')}>
          <div className="glance">{[['🍽', fmt(s.items), t('Items on menu')], ['🍱', fmt(L.open || 0), t('Open listings')], ['⏳', fmt(s.pending_requests), t('Requests waiting')], ['🚚', fmt(upcoming.length), t('Scheduled pickups')]].map(([i, v, l]) => <div key={l}><Ic i={i} size={22} /><b>{v}</b><small>{l}</small></div>)}</div>
        </Card>
        <Card icon="📌" title={t('Upcoming & actions')}>
          <div className="up-split"><div className="act-list">{upcoming.length ? upcoming.map((r) => <div key={r.id}><Ic i="🚚" size={16} /><span>{t('Pickup')}: {r.partner_name} · {r.title}</span><small>{r.pickup_at ? when(r.pickup_at) : timeLeft(r.best_before)}</small></div>) : <p className="muted small">{t('No pickups planned.')}</p>}</div>
            <div className="stack">{isManager(ctx) && <a className="btn btn-primary" href="#listings">➕ {t('Create surplus listing')}</a>}{isManager(ctx) && <a className="btn btn-ghost" href="#requests">📅 {t('Pickup requests')}</a>}</div></div>
        </Card>
      </div>
      <PickupMapCard />
      <QuickLog />
      <QuickBar items={[{ icon: '✎', label: t('Log today\'s food'), href: '#log' }, { icon: '📈', label: t('AI forecast'), href: '#forecast' },
        isManager(ctx) && { icon: '🍱', label: t('List surplus'), href: '#listings' }, isManager(ctx) && { icon: '🤝', label: t('Pickup requests'), href: '#requests' },
        { icon: '📦', label: t('Inventory'), href: '#inventory' }, { icon: '📊', label: t('Reports'), href: '#reports' }]} />
    </>;
  }}</Loader>;
}

/* ---------------------------------------------------------------- today (v1.18 layout) */
function Today({ ctx }) {
  const st = useLoad(async () => {
    const [{ items }, logs, fc, inv, al] = await Promise.all([api('/api/provider/items'), api(`/api/provider/logs?from=${todayISO()}`), api('/api/provider/forecast?days=1').catch(() => ({ items: [] })), api('/api/provider/inventory').catch(() => ({ batches: [] })), api('/api/provider/alerts').catch(() => ({ alerts: [] }))]);
    return { items: items.filter((i) => i.active), logs: logs.logs.filter((l) => l.log_date === todayISO()), fc, batches: inv.batches, alerts: al.alerts || [] };
  });
  const kd = useLoad(() => api(`/api/kitchen/day?date=${todayISO()}`));
  const [prep, setPrep] = useState({});
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (st.data) setPrep(Object.fromEntries(st.data.logs.map((l) => [l.item_id, l.prepared]))); }, [st.data]);
  async function estimate() {
    setBusy(true);
    const entries = Object.entries(prep).filter(([, v]) => v !== '' && v !== undefined).map(([id, v]) => ({ item_id: +id, prepared: +v }));
    const r = await act(() => api('/api/provider/today-estimate', { method: 'POST', body: { entries } }));
    if (r) setRes(r); setBusy(false);
  }
  async function listIt(it) {
    const d = await ask({ title: t('List expected surplus'), submit: t('Publish listing'), initial: { title: `${it.item} – ${t('expected surplus')}`, meals_estimate: it.expected_leftover, best_before: localDT(4) },
      render: (v, set) => <>
        <Field label={t('Title')}><input value={v.title} onChange={(e) => set('title', e.target.value)} /></Field>
        <Field label={t('Approx. meals')}><input type="number" min="1" value={v.meals_estimate} onChange={(e) => set('meals_estimate', e.target.value)} /></Field>
        <Field label={t('Best before')}><input type="datetime-local" value={v.best_before} onChange={(e) => set('best_before', e.target.value)} /></Field>
        <p className="muted small">{t('Check the food is safe and still within its time before you publish.')}</p></> });
    if (!d) return;
    await act(() => api('/api/provider/listings', { method: 'POST', body: { title: d.title, quantity: +d.meals_estimate, meals_estimate: +d.meals_estimate, best_before: new Date(d.best_before).toISOString(), description: t('Listed early from the same-day surplus estimate') } }), t('Listing published — nearby partners notified'));
  }
  return <Loader state={st}>{({ items, logs, fc, batches, alerts }) => {
    if (!items.length) return <Card><Empty icon="🍳" title={t('Your kitchen is ready to start')} text={t('Add your first menu item. No sample menu is added for you.')} action={<a className="btn btn-primary btn-sm" href="#items">{t('Add first menu item')}</a>} /></Card>;
    const sum = (k) => logs.reduce((a, l) => a + (+l[k] || 0), 0);
    const fcd = (fc.items || []).filter((i) => i.status === 'ok' && i.days?.length && i.days[0].date === todayISO());
    const fcOf = (id) => fcd.find((x) => x.item_id === id)?.days[0];
    const logOf = (id) => logs.find((l) => l.item_id === id);
    const expected = fcd.reduce((a, i) => a + i.days[0].predicted, 0), recommended = fcd.reduce((a, i) => a + i.days[0].recommended, 0);
    const soon = batches.filter((b) => b.status === 'in_stock' && b.hours_left <= 48).sort((a, b) => a.hours_left - b.hours_left);
    const tasks = [[t('Log prepared quantities'), logs.length > 0], [t('Check stock that expires soon'), soon.length === 0], [t('Estimate the leftover'), !!res], [t('Record sold and wasted'), sum('sold') + sum('wasted') > 0], [t('List surplus for NGOs if any is left'), !!res && res.total_expected_leftover <= 0]];
    const statusOf = (i) => { const l = logOf(i.id); if (!l) return <Badge s="pending">{t('Not started')}</Badge>; if ((+l.sold || 0) + (+l.wasted || 0) >= +l.prepared && +l.prepared > 0) return <Badge s="active">{t('Done')}</Badge>; return <Badge s="accepted">{t('In progress')}</Badge>; };
    return <>
      <Grid cols={5}>
        <Kpi icon="🍽" label={t('Meals planned')} value={fcd.length ? fmt(recommended) : '—'} sub={fcd.length ? <>{t('expected demand {n}', { n: fmt(expected) })} <Est /></> : t('no forecast for today yet')} />
        <Kpi icon="🍲" label={t('Food prepared')} value={fmt(sum('prepared'))} sub={fcd.length && recommended ? t('{p} of plan', { p: pct(sum('prepared') / recommended) }) : t('from today\'s food log')} />
        <Kpi icon="🛒" label={t('Sold / served')} value={fmt(sum('sold'))} sub={sum('prepared') ? t('{p} of prepared', { p: pct(sum('sold') / sum('prepared')) }) : t('from today\'s food log')} />
        <Kpi icon="🍱" label={t('Current surplus (est.)')} value={res ? fmt(res.total_expected_leftover) : '—'} sub={res ? <>{t('portions')} <Est /></> : t('press “Estimate leftover”')} />
        <Kpi icon="🗑" tone={sum('wasted') ? 'warn' : ''} label={t('Food waste (so far)')} value={fmt(sum('wasted'))} sub={sum('prepared') ? t('{p} of prepared', { p: pct(sum('wasted') / sum('prepared')) }) : t('nothing logged yet')} />
      </Grid>
      <div className="ov-row3" style={{ gridTemplateColumns: '2fr 1fr 1fr' }}>
        <Card icon="🍽" title={t('Today\'s menu & production plan')} sub={t('{n} items', { n: items.length })} right={isManager(ctx) && <a className="btn btn-ghost btn-sm" href="#items">✎ {t('Edit menu')}</a>}>
          <Table cols={[
            { label: t('Menu item'), render: (i) => <div className="it-cell"><ItemThumb item={i} /><span><b>{i.name}</b><br /><small className="muted">{t(SLOTS[i.meal_slot] || 'All day')} · {t(i.unit)}</small></span></div> },
            { label: t('Planned qty'), num: true, render: (i) => (fcOf(i.id) ? fmt(fcOf(i.id).recommended) : '—') },
            { label: t('Prepared'), render: (i) => <input type="number" min="0" className="cell-input" value={prep[i.id] ?? ''} onChange={(e) => setPrep((p) => ({ ...p, [i.id]: e.target.value }))} aria-label={t('Prepared today')} /> },
            { label: t('Sold'), num: true, render: (i) => (logOf(i.id) ? fmt(logOf(i.id).sold) : '—') },
            { label: t('Expected leftover'), num: true, render: (i) => { const r = res?.items.find((x) => x.item_id === i.id); if (!r) return '—'; if (r.status === 'no_forecast') return <small className="muted">{t('no forecast yet')}</small>;
              return <><b>{fmt(r.expected_leftover)}</b>{r.expected_leftover > 0 && isManager(ctx) ? <> <button className="as-link small" onClick={() => listIt(r)}>{t('List now')}</button></> : null}</>; } },
            { label: t('Status'), render: (i) => { const p = kd.data?.prep.find((x) => x.item_id === i.id); return p ? <PrepSelect row={p} date={kd.data.date} reload={kd.reload} /> : statusOf(i); } }]} rows={items} />
          <Toolbar><Btn kind="primary" busy={busy} onClick={estimate}>{t('Estimate leftover')}</Btn>{res && <span className="muted">{t('Total expected leftover: {n} portions', { n: fmt(res.total_expected_leftover) })} <Est /></span>}</Toolbar>
        </Card>
        {kd.data ? <KitchenTasks day={kd.data} reload={kd.reload} auto={tasks} /> : <Card icon="☑" title={t('Kitchen tasks')}><ul className="task-list">{tasks.map(([l, ok]) => <li key={l} className={ok ? 'done' : ''}><Ic i={ok ? '✅' : '⏳'} size={18} /><span>{l}</span></li>)}</ul></Card>}
        <Card icon="✦" title={t('AI kitchen insights')} right={<span className="pill-ok">{t('Beta')}</span>}>
          {alerts.length ? <div className="rec-list">{alerts.slice(0, 4).map((a, i) => <div key={i} className="rec"><span className="ri"><Ic i={a.kind === 'expiring' ? '⏱' : a.kind === 'inventory' ? '📦' : '📈'} size={18} /></span><div>{tr(a.message)}</div></div>)}</div>
            : <p className="muted small">{fcd.length ? t('Your preparation is in line with the forecast.') : t('The forecast for today appears once the model is trained and items have enough logs.')}</p>}
          <a className="btn btn-primary btn-wide" href="#forecast">{t('View detailed AI forecast')} →</a>
        </Card>
      </div>
      <div className="ov-row3" style={{ gridTemplateColumns: '1.4fr 1fr 1fr' }}>
        <Card icon="📊" title={t('Production vs demand')} sub={t('today')}>
          {fcd.length ? <BarChartMulti labels={fcd.map((i) => i.item)} series={[[t('Planned'), fcd.map((i) => i.days[0].recommended), 'var(--c-green, #16a34a)'], [t('Prepared'), fcd.map((i) => +prep[i.item_id] || 0), 'var(--brand)'], [t('Demand (forecast)'), fcd.map((i) => i.days[0].predicted), 'var(--c-amber)']]} />
            : <p className="muted small">{t('The forecast for today appears once the model is trained and items have enough logs.')}</p>}
        </Card>
        <Card icon="📦" title={t('Inventory & expiry alerts')} right={<a className="small" href="#inventory">{t('View all')} →</a>}>
          <AlertList rows={soon.slice(0, 5).map((b) => ({ key: b.id, icon: b.kind === 'cooked' ? '🍲' : '🥗', title: b.name, sub: b.hours_left <= 0 ? t('expired — do not use or donate') : t('Expires in {n}', { n: t('{n} h', { n: Math.round(b.hours_left) }) }), tag: t(b.hours_left <= 12 ? 'Urgent' : 'Soon'), tone: b.hours_left <= 12 ? 'urgent' : 'soon' }))} empty={t('Nothing expires in the next 2 days')} />
        </Card>
        <Card icon="⚡" title={t('Quick actions')}>
          <div className="qa-grid">{[['✎', t('Log preparation'), '#log'], isManager(ctx) && ['🍱', t('Create surplus listing'), '#listings'], isManager(ctx) && ['🚚', t('Pickup requests'), '#requests'], ['☰', t('Update menu'), '#items'], ['📦', t('Check inventory'), '#inventory'], ['✦', t('AI forecast'), '#forecast']].filter(Boolean).map(([i, l, h]) => <a key={l} href={h}><Ic i={i} size={22} /><span>{l}</span></a>)}</div>
        </Card>
      </div>
      {kd.data && <div className="ov-row3" style={{ gridTemplateColumns: '1.3fr 1fr 1fr' }}>
        <PrepTimeline day={kd.data} />
        <QualityChecklist day={kd.data} reload={kd.reload} />
        <div className="stack"><DaySummary day={kd.data} /><KitchenNotes day={kd.data} reload={kd.reload} /></div>
      </div>}
    </>;
  }}</Loader>;
}

/* ---------------------------------------------------------------- daily log (v1.18 layout) */
const RANGE_DAYS = [[7, '7 days'], [14, '14 days'], [30, '30 days']];
// v1.20: one item at a time, as in the reference ("Log food for today")
function QuickEntry({ items, date, onSaved }) {
  const blank = { item_id: '', prepared: '', sold: '', wasted: '', waste_reason: '', special_event: false };
  const f = useForm(blank);
  return <Card icon="➕" title={t('Log food for today')} sub={day(date)}>
    <form className="form" onSubmit={(e) => f.submit(e, async (v) => {
      if (!v.item_id) throw new Error(t('Choose a menu item'));
      if ((+v.sold || 0) + (+v.wasted || 0) > (+v.prepared || 0)) throw new Error(t('Sold and wasted together cannot be more than prepared ({item}).', { item: items.find((i) => i.id === +v.item_id)?.name || '' }));
      const r = await sendOrQueue('/api/provider/logs', { entries: [{ item_id: +v.item_id, log_date: date, prepared: +v.prepared || 0, sold: +v.sold || 0, wasted: +v.wasted || 0, waste_reason: v.waste_reason || undefined, special_event: v.special_event }] });
      f.setV(blank); if (!r.queued) onSaved(); return r.queued ? t('You are offline — saved on this device and will be sent automatically.') : t('Saved {n} entries', { n: r.saved }); })}>
      <Field label={t('Menu item') + ' *'}><select required {...f.bind('item_id')}><option value="">{t('Select menu item')}</option>{items.map((i) => <option key={i.id} value={i.id}>{i.name} ({t(i.unit)})</option>)}</select></Field>
      <Grid cols={3}><Field label={t('Prepared') + ' *'}><input type="number" min="0" step="any" required {...f.bind('prepared')} /></Field><Field label={t('Sold / served')}><input type="number" min="0" step="any" {...f.bind('sold')} /></Field><Field label={t('Wasted')}><input type="number" min="0" step="any" {...f.bind('wasted')} /></Field></Grid>
      <Field label={t('Waste reason')}><select {...f.bind('waste_reason')}><option value="">—</option>{Object.entries(REASONS).map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></Field>
      <Check label={t('Special day?')} {...f.bind('special_event', 'check')} />
      <FormMsg msg={f.msg} /><div className="actions"><Btn onClick={() => f.setV(blank)}>{t('Reset')}</Btn><Btn kind="primary" type="submit" busy={f.busy}>💾 {t('Save entry')}</Btn></div>
    </form></Card>;
}

function DailyLog({ ctx }) {
  const [span, setSpan] = useState(14);
  const since = (n) => { const d = new Date(Date.now() - n * 864e5); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
  const st = useLoad(async () => { const [{ items }, { logs }] = await Promise.all([api('/api/provider/items'), api(`/api/provider/logs?from=${since(Math.max(span, 30))}`)]); return { items: items.filter((i) => i.active), logs }; }, [span]);
  const [date, setDate] = useState(todayISO());
  const [rows, setRows] = useState({});
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState('');
  const [more, setMore] = useState(false);
  useEffect(() => {
    if (!st.data) return;
    setRows(Object.fromEntries(st.data.items.map((i) => { const l = st.data.logs.find((x) => x.item_id === i.id && x.log_date === date);
      return [i.id, { prepared: l?.prepared ?? '', sold: l?.sold ?? '', wasted: l?.wasted ?? '', waste_reason: l?.waste_reason || '', ran_out: !!l?.ran_out, unmet: l?.unmet || '', special_event: !!l?.special_event }]; })));
  }, [st.data, date]);
  const set = (id, k, v) => setRows((r) => ({ ...r, [id]: { ...r[id], [k]: v } }));
  const shift = (n) => { const d = new Date(date + 'T12:00:00'); d.setDate(d.getDate() + n); const s = d.toISOString().slice(0, 10); if (s <= todayISO()) setDate(s); };
  async function save(e) {
    e.preventDefault(); setMsg(null);
    const bad = Object.entries(rows).find(([, r]) => r.prepared !== '' && (+r.sold || 0) + (+r.wasted || 0) > +r.prepared);
    if (bad) { setMsg({ ok: false, text: t('Sold and wasted together cannot be more than prepared ({item}).', { item: st.data.items.find((i) => i.id === +bad[0])?.name || '' }) }); return; }
    const entries = Object.entries(rows).filter(([, r]) => r.prepared !== '' || r.sold !== '').map(([id, r]) => ({ item_id: +id, log_date: date, prepared: +r.prepared || 0, sold: +r.sold || 0, wasted: +r.wasted || 0,
      waste_reason: r.waste_reason || undefined, ran_out: r.ran_out, unmet: r.ran_out ? +r.unmet || 0 : 0, special_event: r.special_event }));
    if (!entries.length) { setMsg({ ok: false, text: t('Fill at least one row.') }); return; }
    setBusy(true);
    try { const r = await sendOrQueue('/api/provider/logs', { entries }); if (r.queued) { toast(t('You are offline — saved on this device and will be sent automatically.'), 'warn'); } else { toast(t('Saved {n} entries', { n: r.saved })); st.reload(); } }
    catch (err) { setMsg({ ok: false, text: err.message }); }
    setBusy(false);
  }
  return <Loader state={st}>{({ items, logs }) => {
    const inSpan = logs.filter((l) => l.log_date >= since(span - 1));
    const tot = inSpan.reduce((a, l) => ({ p: a.p + l.prepared, s: a.s + l.sold, w: a.w + l.wasted }), { p: 0, s: 0, w: 0 });
    const dayRows = logs.filter((l) => l.log_date === date), dTot = dayRows.reduce((a, l) => ({ p: a.p + l.prepared, s: a.s + l.sold, w: a.w + l.wasted }), { p: 0, s: 0, w: 0 });
    const byDate = {}; for (const l of inSpan) { const x = (byDate[l.log_date] ||= { p: 0, s: 0, w: 0 }); x.p += l.prepared; x.s += l.sold; x.w += l.wasted; }
    const dates = Object.keys(byDate).sort();
    const byReason = {}; for (const l of inSpan) if (l.wasted > 0) byReason[l.waste_reason || ''] = (byReason[l.waste_reason || ''] || 0) + l.wasted;
    const byItem = {}; for (const l of inSpan) byItem[l.item] = (byItem[l.item] || 0) + l.wasted;
    const left = Math.max(0, tot.p - tot.s - tot.w);
    const shown = logs.filter((l) => l.log_date >= since(span - 1) && (!q || l.item.toLowerCase().includes(q.toLowerCase())));
    return <>
      <Grid cols={5}>
        <Kpi icon="🍲" label={t('Prepared')} value={fmt(dTot.p)} sub={day(date)} />
        <Kpi icon="🛒" label={t('Sold / served')} value={fmt(dTot.s)} sub={dTot.p ? t('{p} of prepared', { p: pct(dTot.s / dTot.p) }) : t('nothing logged yet')} />
        <Kpi icon="🗑" tone={dTot.w ? 'warn' : ''} label={t('Wasted')} value={fmt(dTot.w)} sub={dTot.p ? t('{p} of prepared', { p: pct(dTot.w / dTot.p) }) : '—'} />
        <Kpi icon="📦" label={t('Not sold or wasted')} value={fmt(Math.max(0, dTot.p - dTot.s - dTot.w))} sub={t('prepared − sold − wasted')} />
        <Kpi icon="☰" label={t('Items logged')} value={`${dayRows.length} / ${items.length}`} sub={t('for this date')} />
      </Grid>
      <div className="with-rail">
      <Card icon="📋" title={t('Daily food log entries')} sub={t('Prepared, sold and wasted for each item — this is what the AI learns from')}>
          {!items.length ? <Empty icon="📝" title={t('No food records yet')} text={t('Start recording your daily food preparation, sales and waste to understand and reduce food waste.')} action={<a className="btn btn-primary btn-sm" href="#items">{t('Add menu items')}</a>} /> :
            <form onSubmit={save}>
              <Toolbar><Btn size="sm" onClick={() => shift(-1)} aria-label={t('Previous day')}>‹</Btn>
                <Field label={t('Date')}><input type="date" value={date} max={todayISO()} onChange={(e) => setDate(e.target.value)} /></Field>
                <Btn size="sm" onClick={() => shift(1)} aria-label={t('Next day')} disabled={date >= todayISO()}>›</Btn><Btn size="sm" onClick={() => setDate(todayISO())}>{t('Today')}</Btn></Toolbar>
              <div className="tbl-wrap"><table className="log-table"><thead><tr><th>{t('Item')}</th><th>{t('Prepared')}</th><th>{t('Sold / served')}</th><th>{t('Wasted')}</th><th>{t('Waste reason')}</th><th>{t('Ran out?')}</th><th>{t('Special day?')}</th></tr></thead>
                <tbody>{items.map((i) => { const r = rows[i.id] || {}; const over = r.prepared !== '' && (+r.sold || 0) + (+r.wasted || 0) > +r.prepared; return <tr key={i.id} className={over ? 'row-warn' : ''}>
                  <td data-label={t('Item')}><b>{i.name}</b><br /><small className="muted">{t(i.unit)}</small></td>
                  <td data-label={t('Prepared')}><input className="cell-input" type="number" min="0" step="any" value={r.prepared} onChange={(e) => set(i.id, 'prepared', e.target.value)} /></td>
                  <td data-label={t('Sold / served')}><input className="cell-input" type="number" min="0" step="any" value={r.sold} onChange={(e) => set(i.id, 'sold', e.target.value)} /></td>
                  <td data-label={t('Wasted')}><input className="cell-input" type="number" min="0" step="any" value={r.wasted} onChange={(e) => set(i.id, 'wasted', e.target.value)} /></td>
                  <td data-label={t('Waste reason')}><select value={r.waste_reason} onChange={(e) => set(i.id, 'waste_reason', e.target.value)}><option value="">—</option>{Object.entries(REASONS).map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></td>
                  <td data-label={t('Ran out?')}><Check label={t('Yes')} checked={r.ran_out} onChange={(e) => set(i.id, 'ran_out', e.target.checked)} />
                    {r.ran_out && <input className="cell-input" type="number" min="0" placeholder={t('asked after')} title={t('About how many more portions were asked for after it ran out?')} value={r.unmet} onChange={(e) => set(i.id, 'unmet', e.target.value)} />}</td>
                  <td data-label={t('Special day?')}><Check label="" checked={r.special_event} onChange={(e) => set(i.id, 'special_event', e.target.checked)} aria-label={t('Special day?')} /></td>
                </tr>; })}</tbody></table></div>
              <p className="muted small">{t('Leave a row empty to skip it. Re-saving the same date updates the entry. "Ran out" helps the AI learn the real demand.')}</p>
              <FormMsg msg={msg} /><Btn kind="primary" type="submit" busy={busy}>{t('Save log')}</Btn>
            </form>}
        </Card>
        <aside className="rail">
          <QuickEntry items={items} date={date} onSaved={st.reload} />
        </aside>
      </div>
      <TabBar tabs={RANGE_DAYS.map(([n, l]) => [n, t('Last {l}', { l: t(l) })])} value={span} onChange={setSpan} />
      <div className="chart-row3" style={{ gridTemplateColumns: '1.5fr 1fr 1fr' }}>
        <Card icon="📊" title={t('Prepared, sold and wasted')} right={<span className="muted small">{t('last {n} days', { n: span })}</span>}>
          {dates.length ? <BarChartMulti labels={dates.map((d) => shortDate(d))} series={[[t('Prepared'), dates.map((d) => byDate[d].p), 'var(--c-green, #16a34a)'], [t('Sold'), dates.map((d) => byDate[d].s), 'var(--brand)'], [t('Wasted'), dates.map((d) => byDate[d].w), 'var(--c-red)']]} /> : <Empty title={t('No logs in this period')} />}
        </Card>
        <Card icon="🍽" title={t('Food flow')} right={<span className="muted small">{t('last {n} days', { n: span })}</span>}>
          <Donut segments={[[t('Sold / served'), tot.s, 'var(--brand)'], [t('Wasted'), tot.w, 'var(--c-red)'], [t('Not recorded as sold or wasted'), left, 'var(--faint)']]} sub={t('prepared')} empty={t('No logs in this period')} />
          <p className="muted small">{t('Donations are counted only when a pickup is delivered — see Impact & certificate.')}</p>
        </Card>
        <Card icon="✦" title={t('AI insights')} right={<span className="pill-ok">{t('Beta')}</span>}>
          <div className="rec-list">
            {tot.p > 0 && <div className="rec"><span className="ri"><Ic i="📉" size={18} /></span><div>{t('Waste was {p} of prepared food in the last {n} days.', { p: pct(tot.w / tot.p), n: span })}</div></div>}
            {Object.keys(byItem).length > 0 && (() => { const top = Object.entries(byItem).sort((x, y) => y[1] - x[1])[0]; return top[1] > 0 ? <div className="rec"><span className="ri"><Ic i="🎯" size={18} /></span><div>{t('{item} had the most waste ({n}). Check its forecast before cooking.', { item: top[0], n: fmt(top[1]) })}</div></div> : null; })()}
            {Object.keys(byReason).length > 0 && (() => { const top = Object.entries(byReason).sort((x, y) => y[1] - x[1])[0]; return <div className="rec"><span className="ri"><Ic i="💡" size={18} /></span><div>{t('Most waste reason: {r}.', { r: t(REASONS[top[0]] || 'Not given') })}</div></div>; })()}
            {!tot.p && <p className="muted small">{t('Insights appear after a few days of logs.')}</p>}
          </div>
          <a className="btn btn-primary btn-wide" href="#forecast">{t('View detailed AI analysis')} →</a>
        </Card>
      </div>
      <Grid cols={2}>
        <Card icon="🗑" title={t('Why food was wasted')}><Donut segments={Object.entries(byReason).map(([k, v], i) => [t(REASONS[k] || 'Not given'), v, PALETTE[(i + 3) % PALETTE.length]])} sub={t('wasted')} empty={t('No waste recorded')} /></Card>
        <Card icon="📋" title={t('Highest waste items')}><RankBars rows={Object.entries(byItem).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 6)} color="var(--c-red)" empty={t('No waste recorded')} /></Card>
      </Grid>
      <Card icon="🕘" title={t('Recent entries')} right={<input type="search" className="mgmt-search" placeholder={t('Search food…')} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t('Search')} />}>
        <Table cols={[{ label: t('Date'), render: (r) => day(r.log_date) }, { label: t('Item'), key: 'item' }, { label: t('Prepared'), key: 'prepared', num: true }, { label: t('Sold'), key: 'sold', num: true },
          { label: t('Wasted'), key: 'wasted', num: true }, { label: t('Waste %'), num: true, render: (r) => (r.prepared ? pct(r.wasted / r.prepared) : '—') },
          { label: t('Reason'), render: (r) => (r.wasted > 0 ? t(REASONS[r.waste_reason] || 'not given') : '') },
          { label: '', render: (r) => <>{r.ran_out ? <Badge s="high">{t('ran out +{n}', { n: r.unmet })}</Badge> : null} {r.special_event ? <Badge s="special" /> : null} <Btn size="sm" onClick={() => { setDate(r.log_date); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>{t('Edit')}</Btn></> }]} rows={more ? shown : shown.slice(0, 15)} empty={t('No entries in this period')} />
        {shown.length > 15 && <Btn size="sm" onClick={() => setMore(!more)}>{more ? t('Show fewer') : t('Show all {n}', { n: shown.length })}</Btn>}
      </Card>
      <QuickBar items={[{ icon: '📅', label: t('Today'), onClick: () => setDate(todayISO()) }, { icon: '⬇', label: t('Download CSV'), onClick: () => downloadCSV(`food-log_${since(span - 1)}_${todayISO()}`, shown.map(({ log_date, item, unit, prepared, sold, wasted, waste_reason }) => ({ log_date, item, unit, prepared, sold, wasted, waste_reason: waste_reason || '' }))) || toast(t('Nothing to download'), 'warn') },
        { icon: '⇪', label: t('Import past records'), href: '#integrations' }, { icon: '🍳', label: t("Today's kitchen"), href: '#today' }, { icon: '📦', label: t('Inventory'), href: '#inventory' }, isManager(ctx) && { icon: '🍱', label: t('Create surplus listing'), href: '#listings' }]} />
    </>;
  }}</Loader>;
}

/* ---------------------------------------------------------------- forecast (v1.18 layout) */
function Forecast({ ctx }) {
  const [days, setDays] = useState(7);
  const st = useLoad(() => api(`/api/provider/forecast?days=${days}`), [days]);
  const [sel, setSel] = useState(null);
  const [whatIf, setWhatIf] = useState(0);
  return <Loader state={st}>{(fc) => {
    const ok = fc.items.filter((i) => i.status === 'ok' && i.days?.length); // v1.11: an item with no forecast days crashed the page
    const it = ok.find((i) => i.item_id === sel) || ok[0];
    if (!fc.items.length || !fc.model || !ok.length) {
      const need = fc.items.filter((i) => i.status === 'need_history'), recent = fc.items.some((i) => i.status === 'need_recent');
      return <>
        <Card icon="✦" title={t('Your AI forecast is getting ready')}>
          <p className="muted">{t('Add menu items and daily food logs so WasteLess AI can learn your kitchen\'s demand. No forecast is shown until there is enough real data.')}</p>
          <div className="rec-list">
            <div className="rec"><span className="ri"><Ic i={fc.items.length ? '✅' : '1'} size={18} /></span><div><b>{t('Add menu items')}</b><small>{fc.items.length ? t('{n} items added', { n: fc.items.length }) : t('No items yet')}</small></div></div>
            <div className="rec"><span className="ri"><Ic i={need.length || recent ? '2' : '✅'} size={18} /></span><div><b>{t('Record daily food logs')}</b><small>{recent ? t('The forecast needs at least 4 of the last 7 days.') : need.length ? t('{n} item(s) need more days of logs', { n: need.length }) : t('Enough history')}</small></div></div>
            <div className="rec"><span className="ri"><Ic i={fc.model ? '✅' : '3'} size={18} /></span><div><b>{t('Model trained by the administrator')}</b><small>{fc.model ? `${t('Model')} ${fc.model.version}` : t('The administrator trains the shared model once kitchens have enough history.')}</small></div></div>
          </div>
          <Toolbar><a className="btn btn-primary btn-sm" href="#log">{t('Record daily food log')}</a><a className="btn btn-sm" href="#items">{t('Add menu items')}</a><a className="btn btn-sm" href="#prep">{t('Configure recipes')}</a></Toolbar>
        </Card>
        {need.length > 0 && <Card icon="📈" title={t('Not enough history yet')}>{need.map((i) => <div key={i.item_id} className="alert"><span className="ai">📈</span><div>{t('{item} — log {n} more day(s) to get a forecast.', { item: i.item, n: i.need_days })}</div></div>)}</Card>}
      </>;
    }
    const total = (k) => ok.reduce((a, i) => a + i.days.reduce((b, d) => b + (d[k] || 0), 0), 0);
    const exp = total('predicted'), rec = total('recommended'), lo = total('low'), hi = total('high');
    const risky = ok.filter((i) => i.days.some((d) => d.risk_level === 'high'));
    const habitGap = ok.filter((i) => i.habit_prep && i.days[0] && i.habit_prep > i.days[0].recommended * 1.1);
    const scen = (v) => Math.round(v * (1 + whatIf / 100));
    return <>
      <Grid cols={5}>
        <Kpi icon="📈" label={t('Expected demand')} value={fmt(exp)} sub={<>{t('next {n} days · range {a}–{b}', { n: days, a: fmt(lo), b: fmt(hi) })}</>} />
        <Kpi icon="🍳" label={t('Recommended preparation')} value={fmt(rec)} sub={<>{t('all items')} <Est /></>} />
        <Kpi icon="🍱" label={t('Planned buffer')} value={fmt(Math.max(0, rec - exp))} sub={<>{t('recommended − expected')} <Est /></>} />
        <Kpi icon="⚠" tone={risky.length ? 'warn' : ''} label={t('High waste-risk items')} value={fmt(risky.length)} sub={t('of {n} items with a forecast', { n: ok.length })} />
        <Kpi icon="🧠" label={t('Forecast model')} value={t(fc.model.mode)} sub={`${t('Model')} ${fc.model.version}`} />
      </Grid>
      <TabBar tabs={[[7, `📅 ${t('Next 7 days')}`], [14, `📅 ${t('Next 14 days')}`]]} value={days} onChange={setDays}
        actions={<><Btn size="sm" onClick={() => downloadCSV(`forecast_${todayISO()}`, ok.flatMap((i) => i.days.map((d) => ({ item: i.item, date: d.date, expected: d.predicted, low: d.low, high: d.high, recommended: d.recommended, waste_risk: d.risk_level }))))}>⬇ {t('Export')}</Btn><Btn size="sm" kind="primary" onClick={st.reload}>🔁 {t('Refresh forecast')}</Btn></>} />
      <div className="chart-row3" style={{ gridTemplateColumns: '1.5fr 1fr 1fr' }}>
        <Card icon="📈" title={t('Demand forecast trend')} right={<Field label={t('Item')}><select value={it.item_id} onChange={(e) => setSel(+e.target.value)}>{ok.map((i) => <option key={i.item_id} value={i.item_id}>{i.item}</option>)}</select></Field>}>
          <LineChart labels={it.days.map((d) => day(d.date))} series={[
            { name: t('Expected demand (80% range shaded)'), values: it.days.map((d) => d.predicted), band: it.days.map((d) => [d.low, d.high]) },
            { name: t('Recommended preparation'), values: it.days.map((d) => d.recommended), color: 'var(--c-blue)', dash: true },
            ...(it.habit_prep ? [{ name: t('Your usual preparation'), values: it.days.map(() => it.habit_prep), color: 'var(--c-red)', dash: true }] : [])]} />
          <p className="muted small">{t('Forecasts are estimates. The shaded band is the range the real demand is expected to fall in 8 times out of 10.')}</p>
        </Card>
        <Card icon="🍩" title={t('Forecast breakdown')} sub={t('next {n} days', { n: days })}>
          <Donut segments={ok.map((x, k) => [x.item, x.days.reduce((a, d) => a + d.recommended, 0), PALETTE[k % PALETTE.length]])} center={fmt(rec)} sub={t('recommended')} empty={t('No forecast yet')} />
          <p className="muted small"><Est /> {t('Planned buffer: {n} above the expected demand.', { n: fmt(Math.max(0, rec - exp)) })}</p>
        </Card>
        <Card icon="✦" title={t('AI recommendations')} right={<span className="pill-ok">{t('Beta')}</span>}>
          <div className="rec-list">
            {habitGap.map((i) => <div key={i.item_id} className="rec"><span className="ri"><Ic i="↓" size={18} /></span><div><b>{t('{item}: prepare about {n} tomorrow', { item: i.item, n: fmt(i.days[0].recommended) })}</b><small>{t('You usually prepare {u}; expected demand is {d}.', { u: fmt(i.habit_prep), d: fmt(i.days[0].predicted) })}</small></div></div>)}
            {risky.slice(0, 3).map((i) => <div key={'r' + i.item_id} className="rec"><span className="ri"><Ic i="⚠" size={18} /></span><div><b>{t('{item}: high waste risk on some days', { item: i.item })}</b><small>{t('Follow the recommended quantity on those days.')}</small></div></div>)}
            {ok.flatMap((i) => i.days.filter((d) => d.event).map((d) => <div key={i.item_id + d.date} className="rec"><span className="ri"><Ic i="📅" size={18} /></span><div><b>{t('{item}: special day on {d}', { item: i.item, d: day(d.date) })}</b><small>{t('The forecast already includes this special day.')}</small></div></div>)).slice(0, 3)}
            {!habitGap.length && !risky.length && <Empty icon="✅" title={t('No changes needed')} text={t('Your usual preparation is in line with the forecast.')} />}
          </div>
          <p className="muted small">{t('Nothing changes in your kitchen until you decide.')}</p>
          <a className="btn btn-primary btn-wide" href="#prep">{t('Open prep list')} →</a>
        </Card>
      </div>
      <Card icon="☰" title={t('Forecast by menu item')} right={<span className="muted small">{t('next {n} days', { n: days })}</span>}>
        <Table cols={[{ label: t('Item'), render: (i) => <b>{i.item}</b> },
          { label: t('Avg daily demand'), num: true, render: (i) => fmt(i.days.reduce((a, d) => a + d.predicted, 0) / i.days.length) },
          { label: t('Expected (total)'), num: true, render: (i) => fmt(i.days.reduce((a, d) => a + d.predicted, 0)) },
          { label: t('Recommended (total)'), num: true, render: (i) => <b>{fmt(i.days.reduce((a, d) => a + d.recommended, 0))} {t(i.unit)}</b> },
          { label: t('Your usual prep'), num: true, render: (i) => fmt(i.habit_prep) },
          { label: t('Waste risk'), render: (i) => { const lv = i.days.some((d) => d.risk_level === 'high') ? 'high' : i.days.some((d) => d.risk_level === 'medium') ? 'medium' : 'low'; return <Badge s={lv} />; } },
          { label: '', render: (i) => <Btn size="sm" onClick={() => setSel(i.item_id)}>{t('Show chart')}</Btn> }]} rows={ok} rowKey={(i) => i.item_id} />
      </Card>
      <Grid cols={2}>
        <Card icon="🧪" title={t('What-if: demand changes')}>
          <p className="muted small">{t('Try a change in demand and see the recommended preparation. This is a simple estimate, not a new forecast.')}</p>
          <Tabs tabs={[[-20, '−20%'], [-10, '−10%'], [0, '0%'], [10, '+10%'], [20, '+20%'], [30, '+30%']]} value={whatIf} onChange={setWhatIf} />
          <StatList rows={[[t('Expected demand'), <>{fmt(exp)} → <b>{fmt(scen(exp))}</b></>], [t('Recommended preparation'), <>{fmt(rec)} → <b>{fmt(scen(rec))}</b></>], [t('If you keep today\'s plan'), scen(exp) > rec ? t('about {n} short', { n: fmt(scen(exp) - rec) }) : t('about {n} extra', { n: fmt(rec - scen(exp)) })]]} />
          <p className="muted small"><Est /> {t('Simulation output, not an actual outcome.')}</p>
        </Card>
        <Card icon="🌤" title={t('Day by day')} right={<span className="muted small">{it.item}</span>}>
          <Table cols={[{ label: t('Day'), render: (d) => <>{day(d.date)} {d.event ? <Badge s="special">{t('special day')}</Badge> : null}</> },
            { label: t('Weather'), render: (d) => (d.temp !== null && d.temp !== undefined ? <span title={t('Max temperature and rain')}>{wxIcon(d)} {fmt(d.temp)}°C{d.rain ? ` · ${fmt(d.rain, 1)} mm` : ''}</span> : <span className="muted">—</span>) },
            { label: t('Expected'), num: true, render: (d) => <>{fmt(d.predicted)} <small className="muted">({fmt(d.low)}–{fmt(d.high)})</small></> },
            { label: t('Prepare'), num: true, render: (d) => <b>{fmt(d.recommended)}</b> }, { label: t('Waste risk'), render: (d) => <Badge s={d.risk_level} /> }]} rows={it.days} rowKey={(d) => d.date} />
        </Card>
      </Grid>
      <QuickBar items={[{ icon: '🧺', label: t('Prep list & ingredients'), href: '#prep' }, { icon: '✎', label: t('Update food log'), href: '#log' }, { icon: '📅', label: t('Special days'), href: '#events' },
        { icon: '📦', label: t('Check inventory'), href: '#inventory' }, { icon: '💡', label: t('What-if scenarios'), href: '#insights' },
        { icon: '⬇', label: t('Download forecast'), onClick: () => downloadCSV(`forecast_${todayISO()}`, ok.flatMap((i) => i.days.map((d) => ({ item: i.item, date: d.date, expected: d.predicted, low: d.low, high: d.high, recommended: d.recommended, waste_risk: d.risk_level })))) }]} />
      {fc.items.some((i) => i.status === 'need_history') && <Card icon="📈" title={t('Not enough history yet')}>
        {fc.items.filter((i) => i.status === 'need_history').map((i) => <div key={i.item_id} className="alert"><span className="ai">📈</span><div>{t('{item} — log {n} more day(s) to get a forecast.', { item: i.item, n: i.need_days })}</div></div>)}</Card>}
    </>;
  }}</Loader>;
}

/* ---------------------------------------------------------------- prep list, ingredients, recipes (v1.18 layout) */
const normName = (s) => String(s || '').trim().toLowerCase();
const toBase = (qty, unit) => (unit === 'g' ? [qty / 1000, 'kg'] : unit === 'ml' ? [qty / 1000, 'litres'] : [qty, unit]);
function Prep({ ctx }) {
  const tomorrow = (() => { const d = new Date(Date.now() + 864e5); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); })();
  const [date, setDate] = useState(tomorrow);
  const [tab, setTab] = useState('plan');
  const st = useLoad(async () => { const [ing, rec, items, inv] = await Promise.all([api(`/api/provider/ingredients?date=${date}`), api('/api/provider/recipes'), api('/api/provider/items'), api('/api/provider/inventory').catch(() => ({ batches: [] }))]); return { ing, rec: rec.recipes, items: items.items.filter((i) => i.active), batches: inv.batches }; }, [date]);
  const f = useForm({ item_id: '', ingredient: '', qty: '', unit: 'kg' });
  return <Loader state={st}>{({ ing, rec, items, batches }) => {
    const bySlot = {};
    for (const p of ing.plan) (bySlot[p.meal_slot || 'all_day'] ||= []).push(p);
    // inventory match: only stock that is in stock and not expired counts as available
    const stock = {}; for (const b of batches) if (b.status === 'in_stock' && b.hours_left > 0) { const [q, u] = toBase(+b.quantity, b.unit); const k = normName(b.name) + '|' + u; stock[k] = (stock[k] || 0) + q; }
    const match = ing.ingredients.map((x) => { const [need, u] = toBase(+x.qty, x.unit); const have = stock[normName(x.ingredient) + '|' + u] || 0; return { ...x, need, base: u, have, short: Math.max(0, need - have), status: have <= 0 ? 'missing' : have < need ? 'short' : 'ok' }; });
    const shorts = match.filter((m) => m.status !== 'ok');
    const totalPrep = ing.plan.reduce((a, p) => a + p.prepare, 0);
    const shopCSV = () => downloadCSV(`shopping-list_${date}`, shorts.map((m) => ({ ingredient: m.ingredient, required: +m.need.toFixed(3), in_stock: +m.have.toFixed(3), to_buy: +m.short.toFixed(3), unit: m.base }))) || toast(t('Nothing to buy — everything is in stock'), 'ok');
    return <>
      <HeroSide><h4>{t('Prep plan for')}</h4><div className="hs-row"><Btn size="sm" onClick={() => { const d = new Date(date + 'T12:00:00'); d.setDate(d.getDate() - 1); setDate(d.toISOString().slice(0, 10)); }} aria-label={t('Previous day')}>‹</Btn>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label={t('Prep plan for')} />
        <Btn size="sm" onClick={() => { const d = new Date(date + 'T12:00:00'); d.setDate(d.getDate() + 1); setDate(d.toISOString().slice(0, 10)); }} aria-label={t('Next day')}>›</Btn></div></HeroSide>
      <Grid cols={5}>
        <Kpi icon="🍳" label={t('Planned preparation')} value={fmt(totalPrep)} sub={<>{t('{n} items, from the forecast', { n: ing.plan.length })} <Est /></>} />
        <Kpi icon="🧺" label={t('Ingredients required')} value={fmt(ing.ingredients.length)} sub={t('from your recipes')} />
        <Kpi icon="📝" tone={ing.items_without_recipe.length ? 'warn' : ''} label={t('Items without a recipe')} value={fmt(ing.items_without_recipe.length)} sub={t('not counted in ingredients')} />
        <Kpi icon="⚠" tone={shorts.length ? 'warn' : ''} label={t('Low or missing stock')} value={fmt(shorts.length)} sub={t('compared with Inventory')} />
        <Kpi icon="📦" label={t('Ingredients in stock')} value={fmt(match.length - shorts.length)} sub={t('enough for this plan')} />
      </Grid>
      <TabBar tabs={[['plan', `🍳 ${t('Prep plan (menu-wise)')}`], ['ing', `🧺 ${t('Ingredients required')}`], ['rec', `📝 ${t('Recipes')}`], ['match', `📦 ${t('Inventory match')}`]]} value={tab} onChange={setTab}
        actions={<><Btn size="sm" onClick={shopCSV}>⬇ {t('Export')}</Btn><Btn size="sm" kind="primary" onClick={() => window.print()}>🖨 {t('Print prep list')}</Btn></>} />
      {tab === 'plan' && <div className="chart-row3" style={{ gridTemplateColumns: '1.6fr 1fr 1fr' }}>
        <Card icon="🍳" title={t('Today\'s prep plan')} sub={t('Quantities from the AI forecast, past logs and special days')} right={<span className="muted small">{day(ing.date)}</span>}>
          {!ing.plan.length ? <Empty icon="📈" title={t('No forecast available')} text={t('Add menu items and record daily food data to generate your kitchen preparation plan.')} action={<><a className="btn btn-primary btn-sm" href="#forecast">{t('Open AI forecast')}</a> <a className="btn btn-sm" href="#log">{t('Record food log')}</a></>} /> :
            <Table cols={[{ label: t('Meal'), render: (p) => t(SLOTS[p.meal_slot] || 'All day') }, { label: t('Item'), render: (p) => <b>{p.item}</b> },
              { label: t('Expected demand'), num: true, render: (p) => fmt(p.expected) }, { label: t('AI recommended'), num: true, render: (p) => <b>{fmt(p.prepare)} {t(p.unit)}</b> },
              { label: t('Recipe'), render: (p) => (ing.items_without_recipe.includes(p.item) ? <Badge s="pending">{t('missing')}</Badge> : <Badge s="ready">{t('ready')}</Badge>) }]} rows={Object.values(bySlot).flat()} rowKey={(p) => p.item_id} />}
        </Card>
        <Card icon="🍩" title={t('Ingredient requirements')} sub={t('total')} right={<button className="as-link small" onClick={() => setTab('match')}>{t('View details')} →</button>}>
          <Donut segments={[[t('In stock'), match.filter((m) => m.status === 'ok').length, 'var(--brand)'], [t('Low stock'), match.filter((m) => m.status === 'short').length, 'var(--c-amber)'], [t('Need restock'), match.filter((m) => m.status === 'missing').length, 'var(--c-red)']]} sub={t('ingredients')} empty={t('Add recipes to see the ingredients this plan needs.')} />
        </Card>
        <Card icon="✦" title={t('AI recommendations')} right={<span className="pill-ok">{t('Beta')}</span>}>
          <div className="rec-list">
            {shorts.slice(0, 4).map((m) => <div key={m.ingredient + m.unit} className="rec"><span className="ri"><Ic i="🛒" size={18} /></span><div><b>{t('Buy {n} {u} {i}', { n: fmt(m.short, 2), u: t(m.base), i: m.ingredient })}</b><small>{t('Needed {a}, in stock {b}', { a: fmt(m.need, 2), b: fmt(m.have, 2) })}</small></div></div>)}
            {ing.items_without_recipe.length > 0 && <div className="rec"><span className="ri"><Ic i="📝" size={18} /></span><div><b>{t('Add recipes for {n} item(s)', { n: ing.items_without_recipe.length })}</b><small>{ing.items_without_recipe.join(', ')}</small></div></div>}
            {!shorts.length && !ing.items_without_recipe.length && <Empty icon="✅" title={t('Ready to cook')} text={t('All ingredients for this plan are in stock.')} />}
          </div>
          <a className="btn btn-primary btn-wide" href="#forecast">{t('View detailed AI analysis')} →</a>
        </Card>
      </div>}
      {tab === 'plan' && match.length > 0 && <Card icon="🧺" title={t('Ingredient requirements (key items)')} right={<a className="btn btn-ghost btn-sm" href="#inventory">{t('Manage inventory')} →</a>}>
        <Table cols={[{ label: t('Ingredient'), render: (m) => <b>{m.ingredient}</b> }, { label: t('Required qty'), num: true, render: (m) => `${fmt(m.need, 2)} ${t(m.base)}` }, { label: t('In stock'), num: true, render: (m) => `${fmt(m.have, 2)} ${t(m.base)}` },
          { label: t('Gap / surplus'), num: true, render: (m) => <span className={m.have - m.need < 0 ? 'warn-txt' : ''}>{m.have - m.need >= 0 ? '+' : ''}{fmt(m.have - m.need, 2)} {t(m.base)}</span> },
          { label: t('Status'), render: (m) => <Badge s={m.status === 'ok' ? 'active' : m.status === 'short' ? 'medium' : 'high'}>{t(m.status === 'ok' ? 'Sufficient' : m.status === 'short' ? 'Low stock' : 'Reorder')}</Badge> }]} rows={match.slice(0, 8)} rowKey={(m) => m.ingredient + m.base} />
      </Card>}
      {tab === 'ing' && <Grid cols={3}>
        <Card icon="🧺" className="span2" title={t('Ingredients to arrange')} right={<Btn size="sm" onClick={shopCSV}>🛒 {t('Shopping list (CSV)')}</Btn>}>
          {ing.ingredients.length ? <Table cols={[{ label: t('Ingredient'), key: 'ingredient' }, { label: t('Quantity'), num: true, render: (x) => <b>{fmt(x.qty, 2)} {t(x.unit)}</b> }]} rows={ing.ingredients} rowKey={(x) => x.ingredient + x.unit} />
            : <Empty icon="🧺" title={t('No recipes configured')} text={t('Add ingredient quantities per portion to calculate your shopping and preparation needs.')} action={<Btn size="sm" kind="primary" onClick={() => setTab('rec')}>{t('Add first recipe')}</Btn>} />}
          {ing.items_without_recipe.length > 0 && <p className="muted small">{t('No recipe for: {list}', { list: ing.items_without_recipe.join(', ') })}</p>}
        </Card>
        <Card icon="📊" title={t('Stock status')}>
          <Donut segments={[[t('In stock'), match.filter((m) => m.status === 'ok').length, 'var(--brand)'], [t('Low stock'), match.filter((m) => m.status === 'short').length, 'var(--c-amber)'], [t('Not in stock'), match.filter((m) => m.status === 'missing').length, 'var(--c-red)']]} sub={t('ingredients')} empty={t('No recipes configured')} />
        </Card>
      </Grid>}
      {tab === 'match' && <Card icon="📦" title={t('Inventory match')} right={<><Btn size="sm" onClick={shopCSV}>🛒 {t('Create purchase list')}</Btn> <a className="btn btn-sm" href="#inventory">{t('Open inventory')}</a></>}>
        <p className="muted small">{t('Only stock that is in stock and not expired is counted. Names must match the ingredient name; grams and ml are converted to kg and litres. Stock is not reduced by planning.')}</p>
        <Table cols={[{ label: t('Ingredient'), render: (m) => <b>{m.ingredient}</b> }, { label: t('Required'), num: true, render: (m) => `${fmt(m.need, 2)} ${t(m.base)}` },
          { label: t('Available'), num: true, render: (m) => `${fmt(m.have, 2)} ${t(m.base)}` }, { label: t('Shortage'), num: true, render: (m) => (m.short ? <b>{fmt(m.short, 2)} {t(m.base)}</b> : '—') },
          { label: t('Status'), render: (m) => <Badge s={m.status === 'ok' ? 'in_stock' : m.status === 'short' ? 'medium' : 'high'}>{t(m.status === 'ok' ? 'Sufficient' : m.status === 'short' ? 'Low stock' : 'Need restock')}</Badge> }]} rows={match} rowKey={(m) => m.ingredient + m.unit} empty={t('No recipes configured')} />
      </Card>}
      {tab === 'rec' && <Card icon="📝" title={t('Recipes (ingredients per portion)')}>
        {isManager(ctx) && <form className="form cols" onSubmit={(e) => f.submit(e, async (v) => { await api('/api/provider/recipes', { method: 'POST', body: { ...v, item_id: +v.item_id, qty: +v.qty } }); f.setV({ ...v, ingredient: '', qty: '' }); st.reload(); return t('Saved'); })}>
          <Field label={t('Item')}><select {...f.bind('item_id')} required><option value="">—</option>{items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</select></Field>
          <Field label={t('Ingredient')}><input {...f.bind('ingredient')} required minLength={2} placeholder={t('Rice, dal, paneer…')} /></Field>
          <Field label={t('Per portion')}><input {...f.bind('qty')} type="number" step="any" min="0.0001" required /></Field>
          <Field label={t('Unit')}><select {...f.bind('unit')}>{['kg', 'g', 'litres', 'ml', 'pieces'].map((u) => <option key={u} value={u}>{t(u)}</option>)}</select></Field>
          <Btn kind="primary" type="submit" busy={f.busy}>{t('Add')}</Btn><FormMsg msg={f.msg} />
        </form>}
        <Table cols={[{ label: t('Item'), key: 'item' }, { label: t('Ingredient'), key: 'ingredient' }, { label: t('Per portion'), num: true, render: (r) => `${fmt(r.qty, 4)} ${t(r.unit)}` },
          { label: '', render: (r) => (isManager(ctx) ? <TrashBtn kind="recipe" id={r.id} onDone={st.reload} /> : null) }]} rows={rec} empty={t('No recipes yet')} />
      </Card>}
      <QuickBar items={[{ icon: '📈', label: t('Open AI forecast'), href: '#forecast' }, { icon: '📝', label: t('Add / edit recipe'), onClick: () => setTab('rec') }, { icon: '🛒', label: t('Create purchase list'), onClick: shopCSV },
        { icon: '📦', label: t('Check inventory'), href: '#inventory' }, isManager(ctx) && { icon: '🍱', label: t('Create surplus listing'), href: '#listings' }, { icon: '🖨', label: t('Print prep list'), onClick: () => window.print() }]} />
    </>;
  }}</Loader>;
}

/* ---------------------------------------------------------------- special days (v1.18 layout) */
const EV_CATS = { festival: 'Festival', holiday: 'Holiday', exam: 'Exams', sports: 'Sports', campus: 'Campus event', wedding: 'Wedding / function', custom: 'Other' };
function Events({ ctx }) {
  const since = (() => { const d = new Date(Date.now() - 180 * 864e5); return d.toISOString().slice(0, 10); })();
  const st = useLoad(async () => { const [ev, lg] = await Promise.all([api('/api/provider/events'), api(`/api/provider/logs?from=${since}`).catch(() => ({ logs: [] }))]); return { events: ev.events, logs: lg.logs }; });
  const blank = { event_date: '', end_date: '', name: '', category: 'festival', demand_pct: '', repeat_yearly: false, note: '' };
  const f = useForm(blank);
  const [month, setMonth] = useState(todayISO().slice(0, 7));
  const [show, setShow] = useState('upcoming');
  const moveMonth = (n) => { const [y, m] = month.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); setMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); };
  return <Loader state={st}>{({ events, logs }) => {
    const td = todayISO(), in30 = (() => { const d = new Date(Date.now() + 30 * 864e5); return d.toISOString().slice(0, 10); })();
    const up = events.filter((e) => e.event_date >= td).sort((a, b) => a.event_date.localeCompare(b.event_date)), past = events.filter((e) => e.event_date < td);
    // demand on special days vs other days, per day total sold, from the kitchen's own logs
    const byDay = {}; for (const l of logs) { const x = (byDay[l.log_date] ||= { sold: 0, special: false }); x.sold += l.sold; if (l.special_event) x.special = true; }
    const evDates = new Set(events.map((e) => e.event_date)); for (const [d, x] of Object.entries(byDay)) if (evDates.has(d)) x.special = true;
    const sp = Object.values(byDay).filter((x) => x.special), nm = Object.values(byDay).filter((x) => !x.special);
    const avg = (a) => (a.length ? a.reduce((s, x) => s + x.sold, 0) / a.length : null);
    const change = sp.length >= 2 && nm.length >= 7 ? avg(sp) / avg(nm) - 1 : null;
    const marks = Object.fromEntries(events.map((e) => [e.event_date, e.name]));
    const rows = show === 'upcoming' ? up : past.slice().reverse();
    return <>
      <Grid cols={4}>
        <Kpi icon="📅" label={t('Upcoming special days')} value={fmt(up.filter((e) => e.event_date <= in30).length)} sub={t('in the next 30 days')} />
        <Kpi icon="⏭" label={t('Next special day')} value={up[0] ? day(up[0].event_date) : '—'} sub={up[0]?.name || t('none added')} />
        <Kpi icon="📈" label={t('Demand change on special days')} value={change === null ? '—' : `${change >= 0 ? '+' : ''}${fmt(change * 100, 1)}%`} sub={change === null ? t('needs at least 2 special days in your logs') : t('your logs, last 6 months')} />
        <Kpi icon="🗂" label={t('Past special days')} value={fmt(past.length)} sub={t('used to train the forecast')} />
      </Grid>
      <Grid cols={3}>
        {isManager(ctx) && <Card icon="➕" title={t('Add a special day')}>
          <p className="muted small">{t('Festivals, exams, holidays, college fests — days when demand changes. Upcoming days are used by the forecast; past days teach the model. National holidays added by the admin apply to everyone.')}</p>
          <form className="form" onSubmit={(e) => f.submit(e, async (v) => { if (v.end_date && v.end_date < v.event_date) throw new Error(t('End date must be on or after the start date'));
            await api('/api/provider/events', { method: 'POST', body: { ...v, end_date: v.end_date || undefined, demand_pct: v.demand_pct === '' ? undefined : +v.demand_pct, note: v.note || undefined } }); st.reload(); f.setV(blank); return t('Special day saved'); })}>
            <Field label={t('Name')}><input required minLength={2} maxLength={80} placeholder={t('Diwali, mid-term exams, college fest…')} {...f.bind('name')} /></Field>
            <Grid cols={2}><Field label={t('Start date')}><input type="date" required {...f.bind('event_date')} /></Field><Field label={t('End date (optional)')}><input type="date" min={f.v.event_date || undefined} {...f.bind('end_date')} /></Field></Grid>
            <Grid cols={2}><Field label={t('Category')}><select {...f.bind('category')}>{Object.entries(EV_CATS).map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></Field>
              <Field label={t('Expected demand change %')} hint={t('your guess, e.g. 20 or -30')}><input type="number" min="-100" max="500" step="1" {...f.bind('demand_pct')} /></Field></Grid>
            <Field label={t('Note (optional)')}><input maxLength={200} {...f.bind('note')} /></Field>
            <Check label={t('Repeats every year')} {...f.bind('repeat_yearly', 'check')} />
            <FormMsg msg={f.msg} /><div className="actions"><Btn kind="primary" type="submit" busy={f.busy}>{t('Save special day')}</Btn><Btn onClick={() => f.setV(blank)}>{t('Reset')}</Btn></div></form></Card>}
        <Card icon="🗓" title={t('Calendar')} right={<span className="actions"><Btn size="sm" onClick={() => moveMonth(-1)} aria-label={t('Previous month')}>‹</Btn><b>{new Date(month + '-01T12:00:00').toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</b><Btn size="sm" onClick={() => moveMonth(1)} aria-label={t('Next month')}>›</Btn><Btn size="sm" onClick={() => setMonth(td.slice(0, 7))}>{t('Today')}</Btn></span>}>
          <MiniMonth month={month} marks={marks} onPick={(d) => f.setV((x) => ({ ...x, event_date: d }))} />
          <p className="muted small">{t('Highlighted days have a special day. Click a day to fill the date in the form.')}</p>
        </Card>
        <Card icon="✦" title={t('AI demand insight')}>
          <div className="rec-list">
            {change !== null ? <div className="rec"><span className="ri"><Ic i={change >= 0 ? '↑' : '↓'} size={18} /></span><div><b>{t('On your special days you sold {p} {dir} than on other days', { p: `${fmt(Math.abs(change) * 100, 1)}%`, dir: t(change >= 0 ? 'more' : 'less') })}</b><small>{t('{a} special days and {b} other days in your logs', { a: sp.length, b: nm.length })}</small></div></div>
              : <div className="rec"><span className="ri"><Ic i="ℹ" size={18} /></span><div><b>{t('Not enough special days in your logs yet')}</b><small>{t('Tick “Special day?” in the daily log on those days.')}</small></div></div>}
            {up.slice(0, 2).map((e) => <div key={e.id} className="rec"><span className="ri"><Ic i="📅" size={18} /></span><div><b>{e.name} · {day(e.event_date)}</b><small>{t('Check the forecast and stock a few days before.')}</small></div></div>)}
          </div>
          <a className="btn btn-sm" href="#forecast">{t('View forecast impact')} →</a>
        </Card>
      </Grid>
      <HeroSide><h4><Ic i="🔗" size={16} /> {t('Connected with AI forecast')}</h4><div className="hs-row"><span className="hs-tag">✓ {t('Enabled')}</span></div><small>{t('Special days are used by the forecast and the prep plan.')}</small></HeroSide>
      <div className="ov-row2" style={{ gridTemplateColumns: '1.5fr 1fr' }}>
      <Card icon="📋" title={t('Your special days')} right={<Tabs tabs={[['upcoming', `${t('Upcoming')} (${up.length})`], ['past', `${t('Past')} (${past.length})`]]} value={show} onChange={setShow} />}>
        <Table cols={[{ label: t('Date'), render: (e) => <>{day(e.event_date)}{e.end_date && e.end_date !== e.event_date ? <> – {day(e.end_date)}</> : null}</> },
          { label: t('Name'), render: (e) => <><b>{e.name}</b>{e.repeat_yearly ? <small className="muted"> · 🔁 {t('every year')}</small> : null}<br /><small className="muted">{t(EV_CATS[e.category] || 'Other')}{e.note ? ' · ' + e.note : ''}</small></> },
          { label: t('Expected change'), num: true, render: (e) => (e.demand_pct === null || e.demand_pct === undefined ? '—' : `${e.demand_pct > 0 ? '+' : ''}${fmt(e.demand_pct)}%`) },
          { label: t('Status'), render: (e) => <Badge s={e.event_date >= td ? 'pending' : 'closed'}>{t(e.event_date >= td ? 'Upcoming' : 'Past')}</Badge> },
          { label: t('Sold that day'), num: true, render: (e) => (byDay[e.event_date] ? fmt(byDay[e.event_date].sold) : '—') },
          { label: '', render: (e) => (isManager(ctx) ? <TrashBtn kind="org_event" id={e.id} onDone={st.reload} /> : null) }]} rows={rows} empty={show === 'upcoming' ? t('No special days added yet') : t('No past special days')} />
      </Card>
      <Card icon="📊" title={t('Demand impact')} sub={t('expected change you entered for upcoming days')}>
        <RankBars rows={up.filter((e) => e.demand_pct !== null && e.demand_pct !== undefined).slice(0, 8).map((e) => [`${day(e.event_date)} · ${e.name}`, e.demand_pct])} format={(v) => `${v > 0 ? '+' : ''}${fmt(v)}%`} empty={t('Add an expected demand change to an upcoming special day to see it here.')} />
        {change !== null && <p className="muted small">{t('In your logs, special days sold {p} {dir} than other days.', { p: `${fmt(Math.abs(change) * 100, 1)}%`, dir: t(change >= 0 ? 'more' : 'less') })}</p>}
      </Card>
      </div>
      <QuickBar items={[{ icon: '📈', label: t('Explore AI forecast'), href: '#forecast' }, { icon: '🧺', label: t('Prep list & ingredients'), href: '#prep' }, { icon: '✎', label: t('Daily food log'), href: '#log' },
        isManager(ctx) && events.some((e) => e.repeat_yearly) && { icon: '🔁', label: t('Add yearly days for next year'), onClick: async () => { const r = await act(() => api('/api/provider/events/repeat', { method: 'POST' })); if (r) { toast(tr(r.message)); st.reload(); } } },
        { icon: '⬇', label: t('Export'), onClick: () => downloadCSV('special-days', events.map(({ event_date, end_date, name, category, demand_pct, repeat_yearly }) => ({ date: event_date, end_date: end_date || '', name, category, expected_change_pct: demand_pct ?? '', every_year: repeat_yearly ? 'yes' : 'no' }))) || toast(t('Nothing to download'), 'warn') }]} />
    </>;
  }}</Loader>;
}

/* ---------------------------------------------------------------- inventory (v1.18 layout) */
function Inventory({ ctx }) {
  const [tab, setTab] = useState('stock');
  const [list, setList] = useState('all');
  const st = useLoad(async () => { const [b, s] = await Promise.all([api('/api/provider/inventory?all=1'), api('/api/provider/suppliers').catch(() => ({ suppliers: [] }))]); return { ...b, suppliers: s.suppliers.filter((x) => x.active) }; });
  const sum = useStockSummary();
  const reloadAll = () => { st.reload(); sum.reload(); };
  const blank = { name: '', kind: 'raw', quantity: '', unit: 'kg', expiry_at: localDT(72), batch_no: '', unit_price: '', supplier_id: '', location: '', min_level: '' };
  const f = useForm(blank);
  const [q, setQ] = useState(''); const [kindF, setKindF] = useState('');
  async function donate(b) {
    if (b.hours_left <= 0) { toast(t('Expired food cannot be donated.'), 'err'); return; }
    const exp = new Date(String(b.expiry_at).replace(' ', 'T') + 'Z'); exp.setMinutes(exp.getMinutes() - exp.getTimezoneOffset());
    const d = await ask({ title: t('Donate {name}', { name: b.name }), submit: t('Publish listing'), initial: { title: `${b.name} – ${fmt(b.quantity, 2)} ${t(b.unit)}`, meals_estimate: '', best_before: exp.toISOString().slice(0, 16) },
      validate: (v) => (!v.meals_estimate ? t('Enter approx. meals') : null),
      render: (v, set) => <><Field label={t('Title')}><input value={v.title} onChange={(e) => set('title', e.target.value)} /></Field>
        <Field label={t('Approx. meals this can feed')}><input type="number" min="1" value={v.meals_estimate} onChange={(e) => set('meals_estimate', e.target.value)} /></Field>
        <Field label={t('Best before')}><input type="datetime-local" value={v.best_before} onChange={(e) => set('best_before', e.target.value)} /></Field></> });
    if (!d) return;
    if (await act(async () => {
      await api('/api/provider/listings', { method: 'POST', body: { title: d.title, quantity: b.quantity, unit: b.unit, meals_estimate: +d.meals_estimate, best_before: new Date(d.best_before).toISOString(), description: t('From inventory') } });
      await api(`/api/provider/inventory/${b.id}`, { method: 'PATCH', body: { status: 'donated' } });
    }, t('Listed as surplus — nearby partners notified'))) reloadAll();
  }
  const mark = (b, status) => act(async () => { await api(`/api/provider/inventory/${b.id}`, { method: 'PATCH', body: { status } }); reloadAll(); });
  const usePart = async (b) => { const d = await ask({ title: t('Use part of {name}', { name: b.name }), submit: t('Save'), initial: { used: '', reason: '' },
    render: (v, set) => <><Field label={t('Quantity used ({u})', { u: t(b.unit) })} hint={t('{n} left now', { n: fmt(b.quantity, 3) })}><input type="number" min="0.001" step="any" max={b.quantity} value={v.used} onChange={(e) => set('used', e.target.value)} /></Field>
      <Field label={t('For what? (optional)')}><input maxLength={120} value={v.reason} onChange={(e) => set('reason', e.target.value)} placeholder={t('Lunch prep')} /></Field></>,
    validate: (v) => (!(+v.used > 0) || +v.used > b.quantity ? t('Enter a quantity up to what is left') : null) });
    if (!d) return; const left = Math.round((b.quantity - +d.used) * 1000) / 1000;
    if (await act(() => api(`/api/provider/inventory/${b.id}`, { method: 'PATCH', body: left <= 0 ? { status: 'used', reason: d.reason || undefined } : { quantity: left, reason: d.reason || undefined } }), t('Saved'))) reloadAll(); };
  const left = (b) => (b.status !== 'in_stock' ? <Badge s={b.status} /> : b.hours_left <= 0 ? <Badge s="expired">{t('Expired')}</Badge> : b.hours_left <= 72 ? <Badge s="high">{t('Expiring soon')}</Badge>
    : (b.min_level !== null && b.min_level !== undefined && b.quantity < b.min_level) ? <Badge s="medium">{t('Low stock')}</Badge> : <Badge s="active">{t('Sufficient')}</Badge>);
  const csv = (batches) => downloadCSV(`inventory_${todayISO()}`, batches.map(({ name, kind, quantity, unit, expiry_at, status, batch_no, unit_price, location }) => ({ name, kind, quantity, unit, expiry_at, status, batch_no: batch_no || '', unit_price: unit_price ?? '', location: location || '' }))) || toast(t('Nothing to download'), 'warn');
  return <Loader state={st}>{({ batches, suppliers }) => {
    const inStock = batches.filter((b) => b.status === 'in_stock'), usable = inStock.filter((b) => b.hours_left > 0), expired = inStock.filter((b) => b.hours_left <= 0);
    const soon7 = usable.filter((b) => b.hours_left <= 7 * 24), soon3 = usable.filter((b) => b.hours_left <= 72);
    const low = sum.data?.low_stock || [];
    const names = new Set(usable.map((b) => b.name.toLowerCase()));
    const health = inStock.length ? Math.round(((usable.length - soon3.length) / inStock.length) * 100) : null;
    const byDay = {}; for (const b of usable) if (b.hours_left <= 14 * 24) { const k = String(b.expiry_at).slice(0, 10); byDay[k] = (byDay[k] || 0) + b.quantity; }
    const kinds = {}; for (const b of usable) kinds[b.kind] = (kinds[b.kind] || 0) + 1;
    const shown = (list === 'expiry' ? [...expired, ...soon7] : list === 'history' ? batches.filter((b) => b.status !== 'in_stock') : usable)
      .filter((b) => (!q || b.name.toLowerCase().includes(q.toLowerCase())) && (!kindF || b.kind === kindF)).sort((a, b) => (a.status === 'in_stock' && b.status === 'in_stock' ? a.hours_left - b.hours_left : 0));
    const totalQty = {}; for (const b of shown) totalQty[b.unit] = (totalQty[b.unit] || 0) + b.quantity;
    const totalVal = shown.reduce((a, b) => a + (b.unit_price !== null && b.unit_price !== undefined ? b.unit_price * b.quantity : 0), 0);
    // recommendations come only from the kitchen's own stock
    const recs = [
      ...soon3.slice(0, 2).map((b) => ({ i: '⏱', t: t('Use {name} ({q} {u}) within {h} h to avoid waste.', { name: b.name, q: fmt(b.quantity, 2), u: t(b.unit), h: Math.max(1, Math.round(b.hours_left)) }) })),
      ...low.slice(0, 2).map((x) => ({ i: '🛒', t: t('Restock {name}: only {q} {u} left (minimum {m}).', { name: x.name, q: fmt(x.qty, 2), u: t(x.unit), m: fmt(x.min_level, 2) }) })),
      ...(expired.length ? [{ i: '⛔', t: t('{n} batch(es) have expired. Mark them discarded so stock figures stay right.', { n: expired.length }) }] : []),
    ];
    return <>
      {health !== null && <HeroSide><HealthBox title={t('Inventory health')} pct={health} value={`${health}%`} tag={t(health >= 80 ? 'Good' : health >= 50 ? 'Fair' : 'Poor')} tone={health >= 80 ? 'ok' : health >= 50 ? 'warn' : 'bad'} note={t('usable batches not expiring in 3 days')} /></HeroSide>}
      <Grid cols={5}>
        <Kpi icon="📦" label={t('Total items')} value={fmt(names.size)} sub={t('{n} batches in stock', { n: usable.length })} />
        <Kpi icon="💰" label={t('Total stock value')} value={sum.data ? `₹${fmt(sum.data.value)}` : '—'} sub={sum.data?.unpriced_items ? t('{n} without a price', { n: sum.data.unpriced_items }) : t('from your purchase prices')} />
        <Kpi icon="⚠" tone={low.length ? 'warn' : ''} label={t('Low stock items')} value={fmt(low.length)} sub={t('below the minimum you set')} />
        <Kpi icon="📅" tone={soon7.length ? 'warn' : ''} label={t('Expiring in 7 days')} value={t('{n} items', { n: soon7.length })} sub={expired.length ? t('{n} already expired', { n: expired.length }) : t('none expired')} />
        <Kpi icon="🤝" label={t('Donated from stock')} value={fmt(batches.filter((b) => b.status === 'donated').length)} sub={t('batches listed as surplus')} />
      </Grid>
      <TabBar tabs={[['stock', `📦 ${t('Inventory (all stock)')}`], ['expiry', `⚠ ${t('Expiry & alerts')} (${expired.length + soon7.length})`], ['ledger', `📈 ${t('Stock movement')}`], ['orders', `🛒 ${t('Purchase orders')}${sum.data?.open_orders ? ` (${sum.data.open_orders})` : ''}`], ['suppliers', `🏪 ${t('Suppliers')}`]]}
        value={tab} onChange={(k) => { setTab(k); if (k === 'expiry') setList('expiry'); else if (k === 'stock') setList('all'); }}
        actions={<><Btn size="sm" onClick={() => csv(batches)}>⬇ {t('Export')}</Btn><a className="btn btn-sm btn-ghost" href="#integrations">⇪ {t('Import')}</a><Btn size="sm" kind="primary" onClick={() => window.print()}>⬇ {t('Download report')}</Btn></>} />
      {tab === 'suppliers' && <Suppliers ctx={ctx} onChange={st.reload} />}
      {tab === 'orders' && <PurchaseOrders ctx={ctx} onChange={reloadAll} />}
      {tab === 'ledger' && <StockLedger />}
      {['stock', 'expiry'].includes(tab) && <div className="with-rail">
        <div className="stack">
          <Card icon="➕" title={t('Add stock')}>
            <form className="form row1" onSubmit={(e) => f.submit(e, async (v) => { if (new Date(v.expiry_at) <= new Date()) throw new Error(t('Expiry must be in the future'));
              const body = { ...v, quantity: +v.quantity, expiry_at: new Date(v.expiry_at).toISOString(), unit_price: v.unit_price === '' ? undefined : +v.unit_price, min_level: v.min_level === '' ? undefined : +v.min_level, supplier_id: v.supplier_id ? +v.supplier_id : undefined, batch_no: v.batch_no || undefined, location: v.location || undefined };
              await api('/api/provider/inventory', { method: 'POST', body }); reloadAll(); f.setV({ ...blank, kind: v.kind, unit: v.unit }); return t('Stock added'); })}>
              <Field label={t('Ingredient') + ' *'}><input required minLength={2} list="inv-names" placeholder={t('Rice, paneer, milk, cooked dal…')} {...f.bind('name')} /><datalist id="inv-names">{[...new Set(batches.map((b) => b.name))].map((n) => <option key={n} value={n} />)}</datalist></Field>
              <Field label={t('Type') + ' *'}><select {...f.bind('kind')}><option value="raw">{t('Raw material')}</option><option value="cooked">{t('Cooked batch')}</option></select></Field>
              <Field label={t('Quantity') + ' *'}><input type="number" min="0.01" step="any" required placeholder="0.00" {...f.bind('quantity')} /></Field>
              <Field label={t('Unit') + ' *'}><select {...f.bind('unit')}>{['kg', 'litres', 'pieces', 'packets', 'meals'].map((u) => <option key={u} value={u}>{t(u)}</option>)}</select></Field>
              <Field label={t('Batch / lot no.')}><input maxLength={40} placeholder="BTH-001" {...f.bind('batch_no')} /></Field>
              <Field label={t('Expiry date') + ' *'}><input type="datetime-local" required {...f.bind('expiry_at')} /></Field>
              <Btn kind="primary" type="submit" busy={f.busy}>{t('Add stock')}</Btn>
              <details className="more-fields span-all"><summary>{t('More details: price, supplier, storage place, minimum level')}</summary>
                <Grid cols={4}><Field label={t('Price per unit ₹ (optional)')}><input type="number" min="0" step="any" {...f.bind('unit_price')} /></Field>
                  <Field label={t('Supplier (optional)')}><select {...f.bind('supplier_id')}><option value="">—</option>{suppliers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
                  <Field label={t('Storage place (optional)')}><input maxLength={60} placeholder={t('Cold room, rack 2…')} {...f.bind('location')} /></Field>
                  <Field label={t('Alert below (optional)')}><input type="number" min="0" step="any" {...f.bind('min_level')} /></Field></Grid></details>
              <FormMsg msg={f.msg} />
            </form>
          </Card>
          <Card icon="📦" title={t(list === 'expiry' ? 'Expiry & alerts' : list === 'history' ? 'Stock history' : 'Current inventory')} right={<>
            <select value={list} onChange={(e) => setList(e.target.value)} aria-label={t('Status')}><option value="all">{t('All status')}</option><option value="expiry">{t('Expiring & expired')}</option><option value="history">{t('Used, donated & discarded')}</option></select>
            <select value={kindF} onChange={(e) => setKindF(e.target.value)} aria-label={t('Type')}><option value="">{t('All categories')}</option><option value="raw">{t('Raw material')}</option><option value="cooked">{t('Cooked batch')}</option></select>
            <input type="search" className="mgmt-search" placeholder={t('Search in inventory…')} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t('Search')} /></>}>
            <Table cols={[
              { label: t('Ingredient'), render: (b) => <><b>{b.name}</b>{b.batch_no ? <><br /><small className="muted">{t('Batch')} {b.batch_no}</small></> : null}</> },
              { label: t('Category'), render: (b) => <span className="pill-ok">{t(b.kind === 'cooked' ? 'Cooked batch' : 'Raw material')}</span> },
              { label: t('In stock'), num: true, render: (b) => `${fmt(b.quantity, 2)} ${t(b.unit)}` },
              { label: t('Expiry date'), render: (b) => <>{day(String(b.expiry_at).slice(0, 10))}{b.status === 'in_stock' && b.hours_left > 0 ? <><br /><small className="muted">{b.hours_left < 48 ? t('{n} h left', { n: Math.round(b.hours_left) }) : t('{n} days left', { n: Math.round(b.hours_left / 24) })}</small></> : null}</> },
              { label: t('Status'), render: left },
              { label: t('Stock value (₹)'), num: true, render: (b) => (b.unit_price !== null && b.unit_price !== undefined ? fmt(b.unit_price * b.quantity, 2) : '—') },
              { label: t('Actions'), render: (b) => (b.status === 'in_stock' ? <div className="icon-acts">
                {b.hours_left > 0 && <Btn size="sm" title={t('Use part')} aria-label={t('Use part')} onClick={() => usePart(b)}>🍳</Btn>}
                {b.hours_left > 0 && <Btn size="sm" title={t('All used')} aria-label={t('All used')} onClick={() => mark(b, 'used')}>✔</Btn>}
                {isManager(ctx) && b.hours_left > 0 && <Btn size="sm" title={t('Donate')} aria-label={t('Donate')} onClick={() => donate(b)}>🤝</Btn>}
                <Btn size="sm" title={t('Discarded')} aria-label={t('Discarded')} onClick={() => mark(b, 'discarded')}>🗑</Btn></div> : null) }]} rows={shown}
              empty={list === 'expiry' ? t('Great! No upcoming expiry alerts found.') : batches.length ? t('Nothing here') : t('No inventory recorded yet')} />
            {shown.length > 0 && <div className="total-line"><b>{t('Total')}</b><span>{Object.entries(totalQty).map(([u, v]) => `${fmt(v, 2)} ${t(u)}`).join(' · ')}</span><b>{totalVal ? `₹${fmt(totalVal, 2)}` : ''}</b></div>}
            <p className="muted small">{t('Sorted by expiry: use the batch that expires first (first expiry, first out).')}</p>
          </Card>
        </div>
        <aside className="rail">
          <Card icon="⚠" title={t('Expiry alerts')} right={<button className="as-link small" onClick={() => { setTab('expiry'); setList('expiry'); }}>{t('View all ({n})', { n: expired.length + soon7.length })} →</button>}>
            <AlertList rows={[...expired, ...soon7].slice(0, 6).map((b) => ({ key: b.id, icon: b.kind === 'cooked' ? '🍲' : '🥗', title: b.name, sub: b.hours_left <= 0 ? t('expired') : t('Expires in {n}', { n: b.hours_left < 48 ? t('{n} h', { n: Math.round(b.hours_left) }) : t('{n} days', { n: Math.round(b.hours_left / 24) }) }), tag: t(b.hours_left <= 48 ? 'Urgent' : 'Soon'), tone: b.hours_left <= 48 ? 'urgent' : 'soon' }))} empty={t('Great! No upcoming expiry alerts found.')} />
          </Card>
          <Card icon="✦" title={t('AI recommendations')} right={<span className="pill-ok">{t('From your stock')}</span>}>
            {recs.length ? <div className="rec-list">{recs.map((r, i) => <div key={i} className="rec"><span className="ri"><Ic i={r.i} size={18} /></span><div>{r.t}</div></div>)}</div> : <p className="muted small">{t('Nothing to do now. Recommendations appear when stock is low or close to expiry.')}</p>}
            <a className="btn btn-primary btn-wide" href="#prep">{t('Open prep list')} →</a>
          </Card>
        </aside>
      </div>}
      {['stock', 'expiry'].includes(tab) && <div className="chart-row3">
        <Card icon="📊" title={t('Stock value by item')} sub={t('usable stock × your purchase price')}><RankBars rows={(sum.data?.items || []).filter((x) => x.value).sort((a, b) => b.value - a.value).slice(0, 6).map((x) => [x.name, x.value])} format={(v) => `₹${fmt(v)}`} empty={t('Add purchase prices to see stock value')} /></Card>
        <Card icon="🍩" title={t('Stock by category')}><Donut segments={[[t('Raw material'), kinds.raw || 0, 'var(--brand)'], [t('Cooked batch'), kinds.cooked || 0, 'var(--c-amber)']]} sub={t('batches')} empty={t('No inventory recorded yet')} /></Card>
        <Card icon="📅" title={t('Upcoming expiry')} sub={t('next 14 days')}><RankBars rows={Object.entries(byDay).sort().map(([d, n]) => [day(d), n])} color="var(--c-red)" format={(v) => fmt(v, 1)} empty={t('Nothing expires in the next 14 days')} /></Card>
      </div>}
      <QuickBar items={[{ icon: '➕', label: t('Add stock'), onClick: () => { setTab('stock'); window.scrollTo({ top: 0, behavior: 'smooth' }); } }, { icon: '🍳', label: t('Record usage'), onClick: () => setTab('ledger') }, { icon: '🛒', label: t('Create purchase order'), onClick: () => setTab('orders') },
        { icon: '🔔', label: t('Expiry & alerts'), onClick: () => { setTab('expiry'); setList('expiry'); } }, { icon: '🧺', label: t('Prep list & ingredients'), href: '#prep' }, { icon: '⬇', label: t('Export / download'), onClick: () => csv(batches) }]} />
    </>;
  }}</Loader>;
}

/* ---------------------------------------------------------------- listings (v1.18 layout) */
function Listings({ ctx }) {
  const st = useLoad(async () => { const [{ listings }, { items }, em, s] = await Promise.all([api('/api/provider/listings'), api('/api/provider/items'), api('/api/public/emergencies').catch(() => ({ emergencies: [] })), api('/api/provider/summary').catch(() => null)]); return { listings, items, emergencies: em.emergencies, s }; }, [], { live: ['notification', 'listing'] });
  const f = useForm({ title: '', item_id: '', quantity: '', unit: 'meals', meals_estimate: '', best_before: localDT(4), pickup_start: localDT(0.5), pickup_end: localDT(3), description: '', is_veg: true, grade: 'human', category: 'cooked', emergency_id: '', temp_c: '', tags: [], safe: false });
  const [tab, setTab] = useState('create');
  const [flt, setFlt] = useState('');
  return <Loader state={st}>{({ listings, items, emergencies, s }) => {
    const n = (k) => listings.filter((l) => l.status === k).length;
    const shown = listings.filter((l) => !flt || l.status === flt || (flt === 'done' && ['picked_up', 'delivered'].includes(l.status)));
    return <>
      <Grid cols={6}>
        <Kpi icon="🍱" label={t('Total listings')} value={fmt(listings.length)} sub={t('all time')} />
        <Kpi icon="🟢" label={t('Available for pickup')} value={fmt(n('open'))} sub={t('open now')} />
        <Kpi icon="⏳" tone={s?.pending_requests ? 'warn' : ''} label={t('Pending pickup requests')} value={fmt(s?.pending_requests ?? 0)} sub={t('waiting for you')} />
        <Kpi icon="🤝" label={t('Meals donated')} value={fmt(s?.donated.meals ?? 0)} sub={t('confirmed at delivery')} />
        <Kpi icon="⚖" label={t('Food saved')} value={`${fmt(s?.estimate?.food_kg ?? 0)} kg`} sub={<>{t('from delivered meals')} <Est /></>} />
        <Kpi icon="🌍" label={t('CO₂e avoided')} value={`${fmt(s?.estimate?.co2_kg ?? 0)} kg`} sub={<Est />} />
      </Grid>
      <HeroSide><h4><Ic i="🏅" size={16} /> {t('Surplus impact')}</h4><div className="hello-stats sm"><div><Ic i="🍽" size={20} /><b>{fmt(s?.donated.meals ?? 0)}</b><small>{t('meals donated')}</small></div><div><Ic i="⚖" size={20} /><b>~{fmt(s?.estimate?.food_kg ?? 0)} kg</b><small>{t('food saved')}</small></div></div><small><Est /></small></HeroSide>
      <TabBar tabs={[['create', `➕ ${t('Create listing')}`], ['list', `📋 ${t('Your listings')} (${listings.length})`]]} value={tab} onChange={setTab}
        actions={<><a className="btn btn-sm btn-ghost" href="#requests">🤝 {t('Pickup requests')}{s?.pending_requests ? <em className="tab-n warn">{s.pending_requests}</em> : null}</a><a className="btn btn-sm btn-ghost" href="#impact">📊 {t('Impact & reports')}</a></>} />
      {tab === 'create' && <Grid cols={3}>
        <Card icon="🍱" className="span2" title={t('Create surplus listing')} right={<span className="muted small">{t('Nearby verified partners are notified instantly; more partners are told if nobody responds')}</span>}>
          <form className="form cols" onSubmit={(e) => f.submit(e, async (v) => {
            if (!v.safe) throw new Error(t('Please confirm the food is safe to eat.'));
            if (v.pickup_end && new Date(v.pickup_end) > new Date(v.best_before)) throw new Error(t('Pickup must end before the best-before time'));
            const body = { ...v, quantity: +v.quantity, meals_estimate: +v.meals_estimate, item_id: v.item_id ? +v.item_id : undefined, emergency_id: v.emergency_id ? +v.emergency_id : undefined, temp_c: v.temp_c === '' ? undefined : +v.temp_c };
            delete body.safe;
            for (const k of ['best_before', 'pickup_start', 'pickup_end']) if (v[k]) body[k] = new Date(v[k]).toISOString();
            if (!body.description) delete body.description;
            const r = await api('/api/provider/listings', { method: 'POST', body }); st.reload(); f.setV((x) => ({ ...x, title: '', quantity: '', meals_estimate: '', description: '', safe: false }));
            return t('Listing published — {n} nearby partner(s) notified', { n: r.notified });
          })}>
            <Field label={t('Title')}><input required minLength={3} placeholder={t('Lunch thali – 30 packed meals')} {...f.bind('title')} /></Field>
            <Field label={t('Menu item (optional)')}><select {...f.bind('item_id')}><option value="">—</option>{items.filter((i) => i.active).map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</select></Field>
            <Field label={t('Quantity')}><input type="number" min="0.1" step="any" required {...f.bind('quantity')} /></Field>
            <Field label={t('Unit')}><select {...f.bind('unit')}>{['meals', 'kg', 'plates', 'pieces', 'litres'].map((u) => <option key={u} value={u}>{t(u)}</option>)}</select></Field>
            <Field label={t('Approx. meals')}><input type="number" min="1" required {...f.bind('meals_estimate')} /></Field>
            <Field label={t('Best before')}><input type="datetime-local" required {...f.bind('best_before')} /></Field>
            <Field label={t('Pickup from')}><input type="datetime-local" {...f.bind('pickup_start')} /></Field>
            <Field label={t('Pickup until')}><input type="datetime-local" {...f.bind('pickup_end')} /></Field>
            <Field label={t('Notes for partner')} className="span-all"><input maxLength={500} placeholder={t('Packing, allergens, entrance to use…')} {...f.bind('description')} /></Field>
            <Field label={t('Fit for')}><select {...f.bind('grade')}><option value="human">{t('People (NGOs, shelters)')}</option><option value="animal">{t('Animals (shelters, gaushala)')}</option><option value="compost">{t('Compost / biogas')}</option></select></Field>
            <Field label={t('Type of food')}><select {...f.bind('category')}>{[['cooked', 'Cooked'], ['raw', 'Raw material'], ['packaged', 'Packaged'], ['bakery', 'Bakery'], ['fruit_veg', 'Fruit & vegetables']].map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></Field>
            <Field label={t('Temperature now °C (optional)')}><input type="number" step="0.5" {...f.bind('temp_c')} /></Field>
            {emergencies.length > 0 && <Field label={t('Emergency relief')}><select {...f.bind('emergency_id')}><option value="">—</option>{emergencies.map((e) => <option key={e.id} value={e.id}>🚨 {e.title}</option>)}</select></Field>}
            <Field group label={t('Allergens & tags')} className="span-all"><div className="check-grid">{ALL_TAGS.map((k) => <Check key={k} label={t(TAG_LABEL[k])} checked={f.v.tags.includes(k)} onChange={(e) => f.setV((x) => ({ ...x, tags: e.target.checked ? [...x.tags, k] : x.tags.filter((y) => y !== k) }))} />)}</div></Field>
            <Check label={t('Vegetarian')} {...f.bind('is_veg', 'check')} />
            <Check label={t('I confirm the food is safe, properly stored and within its safe time.')} {...f.bind('safe', 'check')} />
            <div className="actions span-all"><Btn kind="primary" type="submit" busy={f.busy}>{t('Publish listing')}</Btn><Btn onClick={() => f.setV((x) => ({ ...x, title: '', quantity: '', meals_estimate: '', description: '', tags: [], safe: false }))}>{t('Reset')}</Btn></div><FormMsg msg={f.msg} />
          </form>
        </Card>
        <div className="stack"><Card icon="🛡" title={t('Food safety tips')}>
          <div className="rec-list">
            <div className="rec"><span className="ri"><Ic i="⏱" size={18} /></span><div><b>{t('Pickup must end before best-before')}</b><small>{t('Listings that break this rule are refused.')}</small></div></div>
            <div className="rec"><span className="ri"><Ic i="❄" size={18} /></span><div><b>{t('Keep cooked food hot or chilled')}</b><small>{t('Write the temperature if you know it.')}</small></div></div>
            <div className="rec"><span className="ri"><Ic i="🥜" size={18} /></span><div><b>{t('Mark allergens')}</b><small>{t('Nuts, gluten, dairy, egg, soy, seafood.')}</small></div></div>
            <div className="rec"><span className="ri"><Ic i="⛔" size={18} /></span><div><b>{t('Never list spoiled or expired food')}</b><small>{t('When in doubt, do not list it.')}</small></div></div>
          </div>
        </Card>
        <Card icon="⚡" title={t('Quick actions')}><div className="qa-list">
          <Btn onClick={() => setTab('list')}>📋 {t('View your listings')}</Btn><a className="btn btn-ghost" href="#requests">🤝 {t('Pickup requests')}</a><a className="btn btn-ghost" href="#impact">📊 {t('Impact report')}</a></div></Card></div>
      </Grid>}
      {(tab === 'list' || tab === 'create') && <Card icon="📋" title={t('Your surplus listings')} right={<><select value={flt} onChange={(e) => setFlt(e.target.value)} aria-label={t('Status')}><option value="">{t('All statuses')}</option><option value="open">{t('open')}</option><option value="reserved">{t('reserved')}</option><option value="done">{t('Picked up / delivered')}</option><option value="expired">{t('expired')}</option><option value="cancelled">{t('cancelled')}</option></select> <Btn size="sm" kind="primary" onClick={() => setTab('create')}>➕ {t('Create listing')}</Btn></>}>
        <Table cols={[{ label: t('Listing'), render: (l) => <><b>{l.title}</b><br /><small className="muted">{fmt(l.quantity, 1)} {t(l.unit)} · ~{l.meals_estimate} {t('meals')}</small></> },
          { label: t('Best before'), render: (l) => <>{when(l.best_before)}<br /><small className="muted">{['open', 'reserved'].includes(l.status) ? timeLeft(l.best_before) : ''}</small></> },
          { label: t('Status'), render: (l) => <Badge s={l.status} /> },
          { label: t('Partner'), render: (l) => l.partner_name || (l.pending_requests ? t('{n} request(s)', { n: l.pending_requests }) : '—') },
          { label: t('Photo'), render: (l) => <div className="actions nowrap"><ListingPhotoBtn l={l} onDone={st.reload} /></div> },
          { label: '', render: (l) => (['open', 'reserved'].includes(l.status) ? <Btn size="sm" kind="danger" onClick={async () => { if (await confirmAsk(t('Cancel this listing?'), t('Partners who requested it will be notified.'), t('Cancel listing'))) { if (await act(() => api(`/api/provider/listings/${l.id}`, { method: 'PATCH', body: { status: 'cancelled' } }), t('Listing cancelled'))) st.reload(); } }}>{t('Cancel')}</Btn> : null) }]} rows={shown}
          empty={listings.length ? t('Nothing matches this filter') : t('No surplus food listings yet')} />
      </Card>}
      <QuickBar items={[{ icon: '➕', label: t('Create listing'), onClick: () => setTab('create') }, { icon: '📋', label: t('View your listings'), onClick: () => setTab('list') }, { icon: '🤝', label: t('Pickup requests'), href: '#requests' },
        { icon: '🏅', label: t('Impact report'), href: '#impact' }, { icon: '⬇', label: t('Export'), onClick: () => downloadCSV('surplus-listings', listings.map(({ title, quantity, unit, meals_estimate, best_before, status, partner_name }) => ({ title, quantity, unit, meals_estimate, best_before, status, partner: partner_name || '' }))) || toast(t('Nothing to download'), 'warn') }]} />
    </>;
  }}</Loader>;
}

/* ---------------------------------------------------------------- requests (v1.18 layout, with live volunteer location) */
const REQ_TABS = [['', 'All requests'], ['requested', 'Waiting for you'], ['accepted', 'Accepted'], ['picked_up', 'Picked up'], ['delivered', 'Delivered'], ['closed', 'Declined / cancelled']];
function Requests({ ctx }) {
  const st = useLoad(() => api('/api/provider/requests'), [], { live: ['notification', 'location', 'listing'] });
  const [tab, setTab] = useState('');
  const track = async (id) => { const r = await act(() => api(`/api/requests/${id}/track`)); if (r) toast(r.eta_min !== null ? t('{n} min away ({km} km) · heading to the {to}', { n: r.eta_min, km: fmt(r.distance_km, 1), to: t(r.heading_to) }) : t('The collector has not shared a location yet')); };
  const partAccept = async (r) => {
    const d = await ask({ title: t('Accept part of “{t}”', { t: r.title }), submit: t('Accept'), initial: { quantity: '' },
      text: t('Give this partner only part of the food. The rest stays listed for other partners, and anyone else who asked keeps their request.'),
      render: (v, set) => <Field label={t('Quantity for this partner ({u})', { u: t(r.unit || '') })} hint={t('listed: {q}', { q: fmt(r.quantity, 2) })}><input type="number" min="0.01" step="any" value={v.quantity} onChange={(e) => set('quantity', e.target.value)} /></Field>,
      validate: (v) => (!(+v.quantity > 0) || (r.quantity && +v.quantity > r.quantity) ? t('Enter a quantity up to the listed amount') : null) });
    if (d && await act(() => api(`/api/provider/requests/${r.id}`, { method: 'PATCH', body: { action: 'accept', quantity: +d.quantity } }), t('Pickup confirmed — partner notified'))) st.reload();
  };
  const decline = async (r) => {
    const d = await ask({ title: t('Decline this request?'), submit: t('Decline'), danger: true, initial: { reason: '' }, render: (v, set) => <Field label={t('Reason (shown to the partner)')}><select value={v.reason} onChange={(e) => set('reason', e.target.value)}>
      <option value="">{t('No reason given')}</option>{['Already given to another partner', 'Too far for safe transport', 'Pickup time does not work', 'Food is no longer available', 'Partner capacity is too small'].map((x) => <option key={x} value={x}>{t(x)}</option>)}</select></Field> });
    if (d && await act(() => api(`/api/provider/requests/${r.id}`, { method: 'PATCH', body: { action: 'reject', reason: d.reason ? t(d.reason) : undefined } }), t('Request declined'))) st.reload();
  };
  const reschedule = async (r) => {
    const d = await ask({ title: t('New pickup time'), submit: t('Save'), initial: { at: localDT(1), reason: '' }, render: (v, set) => <><Field label={t('Pickup at')} hint={t('must be before {w}', { w: when(r.best_before) })}><input type="datetime-local" value={v.at} onChange={(e) => set('at', e.target.value)} /></Field>
      <Field label={t('Reason (optional)')}><input maxLength={200} value={v.reason} onChange={(e) => set('reason', e.target.value)} /></Field></> });
    if (d && await act(() => api(`/api/provider/requests/${r.id}`, { method: 'PATCH', body: { action: 'reschedule', pickup_at: new Date(d.at).toISOString(), reason: d.reason || undefined } }), t('Pickup time changed — partner notified'))) st.reload();
  };
  const km = (a, b) => { if ([a?.lat, a?.lng, b?.lat, b?.lng].some((x) => x === null || x === undefined)) return null; const R = 6371, r = (d) => (d * Math.PI) / 180; const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };
  return <Loader state={st}>{({ requests }) => {
    const n = (k) => requests.filter((r) => (k === 'closed' ? ['rejected', 'cancelled'].includes(r.status) : r.status === k)).length;
    const shown = requests.filter((r) => !tab || (tab === 'closed' ? ['rejected', 'cancelled'].includes(r.status) : r.status === tab));
    const meals = requests.filter((r) => r.status === 'delivered').reduce((a, r) => a + (r.meals_delivered || 0), 0);
    return <>
      <Grid cols={6}>
        <Kpi icon="📋" label={t('Total requests')} value={fmt(requests.length)} sub={t('all time')} />
        <Kpi icon="⏳" tone={n('requested') ? 'warn' : ''} label={t('Waiting for you')} value={fmt(n('requested'))} sub={t('needs your action')} />
        <Kpi icon="📅" label={t('Accepted')} value={fmt(n('accepted'))} sub={t('pickup planned')} />
        <Kpi icon="🚚" label={t('Picked up')} value={fmt(n('picked_up'))} sub={t('on the way')} />
        <Kpi icon="✅" label={t('Delivered')} value={fmt(n('delivered'))} sub={t('{n} meals', { n: fmt(meals) })} />
        <Kpi icon="✖" label={t('Declined / cancelled')} value={fmt(n('closed'))} sub={t('all time')} />
      </Grid>
      <Tabs tabs={REQ_TABS.map(([k, l]) => [k, `${t(l)} (${k ? n(k) : requests.length})`])} value={tab} onChange={setTab} />
      <Card icon="🤝" title={t('Pickup requests')} sub={t('Ranked by match score: distance, capacity, urgency, verification')}>
        <Table perPage={10} detailTitle={(r) => r ? r.title : t('Request details')} detail={(r) => <><KV rows={[[t('NGO / partner'), <>{r.partner_name} {r.partner_verified ? '✅' : ''}</>], [t('Request status'), <Badge s={r.status} />], [t('Quantity'), `${fmt(r.quantity, 1)} ${t(r.unit || '')} · ~${r.meals_estimate} ${t('meals')}`],
            [t('Best before'), when(r.best_before)], [t('Pickup at'), r.pickup_at ? when(r.pickup_at) : '—'], [t('Contact number'), r.partner_phone], [t('Capacity'), fmt(r.capacity_meals)], [t('Match'), `${fmt(r.match_score)}/100`], [t('Distance'), r.distance_km !== null && r.distance_km !== undefined ? `${fmt(r.distance_km, 1)} km` : '—'],
            r.reject_reason && [t('Reason'), r.reject_reason], r.thanks_note && [t('Message'), r.thanks_note]]} /><PickupTimeline r={r} /></>} cols={[
          { label: t('Listing'), render: (r) => <><b>{r.title}</b><br /><small className="muted">~{r.meals_estimate} {t('meals')} · {timeLeft(r.best_before)}</small></> },
          { label: t('Partner'), render: (r) => <>{r.partner_name} {r.partner_verified ? <span className="vchk" title={t('Verified')}><Ic i="✔" size={13} /></span> : null}<br /><small className="muted">{orgType(r.partner_type)} · {t('capacity {n}', { n: fmt(r.capacity_meals) })}{r.partner_phone ? ' · ' + r.partner_phone : ''}</small></> },
          { label: t('Match'), num: true, render: (r) => <>{r.match_score === null || r.match_score === undefined ? '—' : <><b>{fmt(r.match_score)}</b>/100</>}{r.distance_km !== null ? <><br /><small className="muted">{fmt(r.distance_km, 1)} km</small></> : null}</> },
          { label: t('Volunteer'), render: (r) => { if (!['accepted', 'picked_up'].includes(r.status)) return '—';
            const d = r.vol_lat !== null && r.vol_lat !== undefined ? km({ lat: r.vol_lat, lng: r.vol_lng }, { lat: ctx.user.lat, lng: ctx.user.lng }) : null;
            return <>{r.volunteer_name || t('not assigned')}{r.volunteer_phone ? <><br /><small className="muted">☎ {r.volunteer_phone}</small></> : null}
              {r.vol_lat !== null && r.vol_lat !== undefined ? <><br /><span className="live-dot" /> <small>{d !== null ? t('{km} km away · updated {when}', { km: fmt(d, 1), when: when(r.vol_loc_at) }) : t('location shared')}</small> <a href={`https://www.google.com/maps?q=${r.vol_lat},${r.vol_lng}`} target="_blank" rel="noopener noreferrer">↗</a></> : null}</>; } },
          { label: t('Status'), render: (r) => <><Badge s={r.status} />{r.approved_qty ? <><br /><small className="muted">{t('Part given: {q}', { q: fmt(r.approved_qty, 2) })}</small></> : null}{r.pickup_at ? <><br /><small>🕒 {t('Pickup at {w}', { w: when(r.pickup_at) })}</small></> : null}{r.meals_delivered ? <><br /><small className="muted">{t('{n} meals delivered', { n: r.meals_delivered })}</small></> : null}
            {r.status === 'accepted' && r.otp_plain ? <><br /><span className="otp" title={t('Give this code to the person who collects the food')}>{t('Handover code')}: <b>{r.otp_plain}</b></span></> : null}
            {r.otp_verified_at ? <><br /><small className="muted">✔ {t('code checked')}</small></> : null}
            {r.proof_photo ? <><br /><button className="as-link" onClick={() => act(() => openFile(`/api/requests/${r.id}/proof`))}>📸 {t('delivery photo')}</button></> : null}
            {r.thanks_note ? <><br /><small>💬 “{r.thanks_note}”</small></> : null}</> },
          { label: '', render: (r) => (r.status !== 'requested' ? (['accepted', 'picked_up'].includes(r.status) ? <div className="actions"><Btn size="sm" onClick={() => track(r.id)}>{t('Track')}</Btn>{r.status === 'accepted' && isManager(ctx) && <Btn size="sm" onClick={() => reschedule(r)}>{t('Reschedule')}</Btn>}</div>
            : r.status === 'rejected' && r.reject_reason ? <small className="muted">{t('Reason')}: {r.reject_reason}</small> : null) : <div className="actions">
            <Btn size="sm" kind="primary" onClick={async () => { if (await act(() => api(`/api/provider/requests/${r.id}`, { method: 'PATCH', body: { action: 'accept' } }), t('Pickup confirmed — partner notified'))) st.reload(); }}>{t('Accept')}</Btn>
            <Btn size="sm" onClick={() => partAccept(r)}>{t('Accept part')}</Btn>
            <Btn size="sm" onClick={() => decline(r)}>{t('Decline')}</Btn></div>) }]} rows={shown}
          empty={requests.length ? t('Nothing matches this filter') : t('No pickup requests yet')} />
        {!requests.length && <p className="muted small">{t('Once NGOs request your surplus food, you can review, approve and schedule pickups here.')}</p>}
      </Card>
      <QuickBar items={[{ icon: '🍱', label: t('View surplus listings'), href: '#listings' }, { icon: '🏅', label: t('Donation history'), href: '#impact' }, { icon: '🧾', label: t('Receipts'), href: '#receipts' },
        { icon: '⬇', label: t('Download report'), onClick: () => downloadCSV('pickup-requests', requests.map((r) => ({ listing: r.title, partner: r.partner_name, status: r.status, match: r.match_score, meals_delivered: r.meals_delivered || '' }))) || toast(t('Nothing to download'), 'warn') }]} />
    </>;
  }}</Loader>;
}
function RequestsPage({ ctx }) { return <Requests ctx={ctx} />; }

/* ---------------------------------------------------------------- menu items (v1.18 layout) */
function Items({ ctx }) {
  const st = useLoad(() => api('/api/provider/items'));
  const f = useForm({ name: '', category: 'main', unit: 'meals', shelf_life_hours: 6, meal_slot: 'lunch', is_veg: true, food_type: 'cooked_veg', kcal: '', protein_g: '', tags: [], price: '', serving_size: '', description: '' });
  const edit = async (i) => {
    const d = await ask({ title: t('Edit {name}', { name: i.name }), submit: t('Save'), wide: true, initial: { name: i.name, category: i.category, unit: i.unit, shelf_life_hours: i.shelf_life_hours, food_type: i.food_type, kcal: i.kcal ?? '', price: i.price ?? '', serving_size: i.serving_size || '', description: i.description || '', is_veg: !!i.is_veg },
      render: (v, set) => <Grid cols={3}><Field label={t('Name')}><input value={v.name} maxLength={80} onChange={(e) => set('name', e.target.value)} /></Field>
        <Field label={t('Category')}><select value={v.category} onChange={(e) => set('category', e.target.value)}>{['main', 'rice', 'bread', 'side', 'snack', 'dessert', 'beverage'].map((c) => <option key={c} value={c}>{t(c)}</option>)}</select></Field>
        <Field label={t('Unit')}><select value={v.unit} onChange={(e) => set('unit', e.target.value)}>{['meals', 'plates', 'kg', 'pieces', 'litres'].map((u) => <option key={u} value={u}>{t(u)}</option>)}</select></Field>
        <Field label={t('Selling price ₹')}><input type="number" min="0" step="any" value={v.price} onChange={(e) => set('price', e.target.value)} /></Field>
        <Field label={t('Serving size')}><input maxLength={40} placeholder={t('1 plate, 250 g…')} value={v.serving_size} onChange={(e) => set('serving_size', e.target.value)} /></Field>
        <Field label={t('Shelf life (hours)')}><input type="number" min="1" max="240" value={v.shelf_life_hours} onChange={(e) => set('shelf_life_hours', e.target.value)} /></Field>
        <Field label={t('Food type')}><select value={v.food_type} onChange={(e) => set('food_type', e.target.value)}>{Object.entries(FOOD_TYPES).map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></Field>
        <Field label={t('kcal per unit (optional)')}><input type="number" min="0" max="5000" value={v.kcal} onChange={(e) => set('kcal', e.target.value)} /></Field>
        <Check label={t('Vegetarian')} checked={v.is_veg} onChange={(e) => set('is_veg', e.target.checked)} />
        <Field label={t('Description')} className="span-all"><input maxLength={300} value={v.description} onChange={(e) => set('description', e.target.value)} /></Field></Grid> });
    if (!d) return;
    const body = { ...d, shelf_life_hours: +d.shelf_life_hours, kcal: d.kcal === '' ? undefined : +d.kcal, price: d.price === '' ? '' : +d.price };
    if (await act(() => api(`/api/provider/items/${i.id}`, { method: 'PATCH', body }), t('Saved'))) st.reload();
  };
  const [tab, setTab] = useState(isManager(ctx) ? 'add' : 'menu');
  const [q, setQ] = useState(''); const [slot, setSlot] = useState('');
  return <Loader state={st}>{({ items }) => {
    const act1 = items.filter((i) => i.active);
    const cats = {}; for (const i of act1) cats[i.category] = (cats[i.category] || 0) + 1;
    const slots = {}; for (const i of act1) slots[i.meal_slot] = (slots[i.meal_slot] || 0) + 1;
    const shown = items.filter((i) => (!q || i.name.toLowerCase().includes(q.toLowerCase())) && (!slot || i.meal_slot === slot));
    return <>
      <Grid cols={6}>
        <Kpi icon="☰" label={t('Total menu items')} value={fmt(items.length)} sub={t('all items')} />
        <Kpi icon="🟢" label={t('Active items')} value={fmt(act1.length)} sub={t('currently in use')} />
        <Kpi icon="⏸" label={t('Inactive items')} value={fmt(items.length - act1.length)} sub={t('not in use')} />
        <Kpi icon="🏷" label={t('Categories')} value={fmt(Object.keys(cats).length)} sub={t('in active items')} />
        <Kpi icon="📈" label={t('Ready for forecast')} value={fmt(act1.filter((i) => i.history_days >= 14).length)} sub={t('14+ days of logs')} />
        <Kpi icon="🥗" label={t('Vegetarian')} value={fmt(act1.filter((i) => i.is_veg).length)} sub={t('of active items')} />
      </Grid>
      <Tabs tabs={[['menu', `☰ ${t('Your menu items')} (${items.length})`], ...(isManager(ctx) ? [['add', `➕ ${t('Add menu item')}`]] : []), ['cats', `🏷 ${t('Categories')}`]]} value={tab} onChange={setTab} />
      {tab === 'add' && isManager(ctx) && <div className="with-rail"><Card icon="➕" title={t('Add / edit menu item')}>
        <form className="form cols" onSubmit={(e) => f.submit(e, async (v) => { await api('/api/provider/items', { method: 'POST', body: { ...v, shelf_life_hours: +v.shelf_life_hours, kcal: v.kcal === '' ? undefined : +v.kcal, protein_g: v.protein_g === '' ? undefined : +v.protein_g, price: v.price === '' ? undefined : +v.price, serving_size: v.serving_size || undefined, description: v.description || undefined } }); st.reload(); f.setV((x) => ({ ...x, name: '' })); return t('Item added'); })}>
          <Field label={t('Name')}><input required minLength={2} placeholder={t('Veg Thali')} {...f.bind('name')} /></Field>
          <Field label={t('Meal')}><select {...f.bind('meal_slot')}>{Object.entries(SLOTS).map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></Field>
          <Field label={t('Category')}><select {...f.bind('category')}>{['main', 'rice', 'bread', 'side', 'snack', 'dessert', 'beverage'].map((c) => <option key={c} value={c}>{t(c)}</option>)}</select></Field>
          <Field label={t('Unit')}><select {...f.bind('unit')}>{['meals', 'plates', 'kg', 'pieces', 'litres'].map((u) => <option key={u} value={u}>{t(u)}</option>)}</select></Field>
          <Field label={t('Shelf life (hours)')}><input type="number" min="1" max="240" {...f.bind('shelf_life_hours')} /></Field>
          <Field label={t('Food type')}><select {...f.bind('food_type')}>{Object.entries(FOOD_TYPES).map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></Field>
          <Field label={t('kcal per unit (optional)')} hint={t('entered by you, not verified')}><input type="number" min="0" max="5000" {...f.bind('kcal')} /></Field>
          <Field label={t('Protein g per unit (optional)')}><input type="number" min="0" max="300" {...f.bind('protein_g')} /></Field>
          <Field label={t('Selling price ₹ (optional)')}><input type="number" min="0" step="any" {...f.bind('price')} /></Field>
          <Field label={t('Serving size (optional)')}><input maxLength={40} placeholder={t('1 plate, 250 g…')} {...f.bind('serving_size')} /></Field>
          <Field label={t('Description (optional)')} className="span-all"><input maxLength={300} {...f.bind('description')} /></Field>
          <Field group label={t('Allergens & tags')} className="span-all"><div className="check-grid">{ALL_TAGS.map((k) => <Check key={k} label={t(TAG_LABEL[k])} checked={f.v.tags.includes(k)} onChange={(e) => f.setV((x) => ({ ...x, tags: e.target.checked ? [...x.tags, k] : x.tags.filter((y) => y !== k) }))} />)}</div></Field>
          <Check label={t('Vegetarian')} {...f.bind('is_veg', 'check')} />
          <Btn kind="primary" type="submit" busy={f.busy}>{t('Add menu item')}</Btn><FormMsg msg={f.msg} />
        </form></Card>
        <aside className="rail"><Card icon="✦" title={t('AI suggestions')} right={<span className="pill-ok">{t('Beta')}</span>}>
          <div className="rec-list">
            {items.filter((x) => x.active && x.history_days < 14).slice(0, 2).map((x) => <div key={x.id} className="rec"><span className="ri"><Ic i="📈" size={18} /></span><div>{t('{item}: log {n} more day(s) so it gets a forecast.', { item: x.name, n: 14 - x.history_days })}</div></div>)}
            {items.filter((x) => x.active && !x.kcal).length > 0 && <div className="rec"><span className="ri"><Ic i="🥗" size={18} /></span><div>{t('Add nutrition info for {n} item(s) to improve reports.', { n: items.filter((x) => x.active && !x.kcal).length })}</div></div>}
            {items.filter((x) => x.active && (x.price === null || x.price === undefined)).length > 0 && <div className="rec"><span className="ri"><Ic i="💰" size={18} /></span><div>{t('Add a selling price for {n} item(s) to see the value of waste.', { n: items.filter((x) => x.active && (x.price === null || x.price === undefined)).length })}</div></div>}
            {!items.length && <p className="muted small">{t('Add your first menu item. No sample menu is added for you.')}</p>}
          </div></Card>
          <Card icon="⚡" title={t('Quick actions')}><div className="qa-list"><a className="btn btn-ghost" href="#integrations">⇪ {t('Bulk import (CSV)')}</a><Btn onClick={() => downloadCSV('menu-items', items.map(({ name, meal_slot, category, unit, price }) => ({ name, meal_slot, category, unit, price: price ?? '' }))) || toast(t('Nothing to download'), 'warn')}>⬇ {t('Export menu')}</Btn><Btn onClick={() => setTab('cats')}>🏷 {t('Manage categories')}</Btn><a className="btn btn-ghost" href="#prep">📝 {t('Recipes')}</a></div></Card></aside></div>}
      {(tab === 'menu' || tab === 'add') && <Card icon="☰" title={t('Your menu items')} right={<><input type="search" className="mgmt-search" placeholder={t('Search menu items…')} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t('Search')} />
        <select value={slot} onChange={(e) => setSlot(e.target.value)} aria-label={t('Meal')}><option value="">{t('All meals')}</option>{Object.entries(SLOTS).map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></>}>
        {!items.length ? <Empty icon="☰" title={t('No menu items yet')} text={t('Add your first menu item. No sample menu is added for you.')} action={isManager(ctx) && <Btn size="sm" kind="primary" onClick={() => setTab('add')}>{t('Add menu item')}</Btn>} /> :
          <Table cols={[{ label: t('Item'), render: (i) => <div className="it-cell"><ItemThumb item={i} /><span><b>{i.name}</b><br /><small className="muted">{t(i.category)} · {t(FOOD_TYPES[i.food_type] || '')}{i.serving_size ? ` · ${i.serving_size}` : ''}</small>{i.description ? <><br /><small className="muted">{i.description}</small></> : null}</span></div> },
            { label: t('Price'), num: true, render: (i) => (i.price !== null && i.price !== undefined ? `₹${fmt(i.price, 2)}` : '—') }, { label: t('Meal'), render: (i) => (isManager(ctx)
              ? <select value={i.meal_slot} onChange={(e) => act(async () => { await api(`/api/provider/items/${i.id}`, { method: 'PATCH', body: { meal_slot: e.target.value } }); st.reload(); })}>{Object.entries(SLOTS).map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select> : t(SLOTS[i.meal_slot])) },
            { label: t('Unit'), render: (i) => t(i.unit) }, { label: t('Shelf life'), render: (i) => `${i.shelf_life_hours} h` }, { label: t('Veg'), render: (i) => (i.is_veg ? '🟢' : '🔴') },
            { label: t('kcal'), num: true, render: (i) => (i.kcal ? fmt(i.kcal) : '—') },
            { label: t('Days logged'), key: 'history_days', num: true },
            { label: t('Forecast'), render: (i) => (i.history_days >= 14 ? <Badge s="ready" /> : <small className="muted">{t('needs {n} more days', { n: 14 - i.history_days })}</small>) },
            { label: t('Status'), render: (i) => <Badge s={i.active ? 'active' : 'inactive'} /> },
            { label: '', render: (i) => (isManager(ctx) ? <div className="actions"><ItemPhotoBtn item={i} onDone={st.reload} /><Btn size="sm" onClick={() => edit(i)}>{t('Edit')}</Btn><Btn size="sm" onClick={() => act(async () => { await api(`/api/provider/items/${i.id}`, { method: 'PATCH', body: { active: !i.active } }); st.reload(); })}>{t(i.active ? 'Deactivate' : 'Activate')}</Btn>{!i.active && <TrashBtn kind="food_item" id={i.id} onDone={st.reload} />}</div> : null) }]} rows={shown} empty={t('Nothing matches this filter')}
            select={isManager(ctx) ? trashSelect('food_item', st.reload, [], (i) => !i.active) : undefined} />}
        {isManager(ctx) && <p className="muted small">{t('Deactivate an item you stopped cooking — its history keeps improving the forecast. Move it to the trash only if it was added by mistake; its daily logs go with it.')}</p>}
      </Card>}
      {tab === 'cats' && <Grid cols={2}>
        <Card icon="🏷" title={t('Items by category')}><RankBars rows={Object.entries(cats).sort((a, b) => b[1] - a[1]).map(([k, v]) => [t(k), v])} empty={t('No menu items yet')} /></Card>
        <Card icon="🍽" title={t('Items by meal')}><Donut segments={Object.entries(slots).map(([k, v], i) => [t(SLOTS[k] || k), v, PALETTE[i % PALETTE.length]])} sub={t('items')} empty={t('No menu items yet')} /></Card>
      </Grid>}
      <QuickBar items={[isManager(ctx) && { icon: '➕', label: t('Add menu item'), onClick: () => setTab('add') }, { icon: '📝', label: t('Create recipe'), href: '#prep' }, { icon: '🏷', label: t('Categories'), onClick: () => setTab('cats') },
        { icon: '⇪', label: t('Import CSV'), href: '#integrations' }, { icon: '⬇', label: t('Export menu'), onClick: () => downloadCSV('menu-items', items.map(({ name, meal_slot, category, unit, shelf_life_hours, is_veg, food_type, kcal, active }) => ({ name, meal_slot, category, unit, shelf_life_hours, veg: is_veg ? 'yes' : 'no', food_type, kcal: kcal ?? '', active: active ? 'yes' : 'no' }))) || toast(t('Nothing to download'), 'warn') }]} />
    </>;
  }}</Loader>;
}

/* ---------------------------------------------------------------- reports (v1.18 layout) */
function Reports({ ctx }) {
  const [range, setRange] = useState({ from: '', to: '' });
  const st = useLoad(() => api(`/api/provider/reports?from=${range.from}&to=${range.to}`), [range]);
  const [draft, setDraft] = useState(range);
  const [tab, setTab] = useState('overview');
  const preset = (n) => { const to = todayISO(); const d = new Date(Date.now() - (n - 1) * 864e5); const from = d.toISOString().slice(0, 10); setDraft({ from, to }); setRange({ from, to }); };
  return <Loader state={st}>{(r) => {
    const tot = r.byItem.reduce((a, x) => ({ p: a.p + x.prepared, w: a.w + x.wasted, s: a.s + x.sold }), { p: 0, w: 0, s: 0 });
    const csvItems = () => downloadCSV(`waste-by-item_${r.from}_${r.to}`, r.byItem.map((x) => ({ ...x, waste_pct: x.prepared ? (x.wasted / x.prepared * 100).toFixed(1) : '' })));
    const csvWeek = () => downloadCSV(`weekly_${r.from}_${r.to}`, r.byWeek);
    return <>
      <Card icon="🗓" title={t('Filters')}><Toolbar>
        <Tabs tabs={[[7, t('7 days')], [30, t('30 days')], [90, t('90 days')]]} value={null} onChange={preset} />
        <Field label={t('From')}><input type="date" value={draft.from || r.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} /></Field>
        <Field label={t('To')}><input type="date" value={draft.to || r.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} /></Field>
        <Btn kind="primary" onClick={() => setRange(draft)}>{t('Apply filters')}</Btn><Btn onClick={() => { setDraft({ from: '', to: '' }); setRange({ from: '', to: '' }); }}>{t('Reset')}</Btn>
      </Toolbar><p className="muted small">{t('Showing {a} to {b}', { a: day(r.from), b: day(r.to) })}</p></Card>
      <Grid cols={6}>
        <Kpi icon="🍲" label={t('Prepared')} value={fmt(tot.p)} sub={t('units, all items')} />
        <Kpi icon="🛒" label={t('Sold / served')} value={fmt(tot.s)} sub={tot.p ? t('{p} of prepared', { p: pct(tot.s / tot.p) }) : '—'} />
        <Kpi icon="🗑" tone="warn" label={t('Wasted')} value={fmt(tot.w)} sub={tot.p ? t('{p} of prepared', { p: pct(tot.w / tot.p) }) : ''} />
        <Kpi icon="♻" label={t('Waste rate')} value={tot.p ? pct(tot.w / tot.p) : '—'} sub={t('wasted ÷ prepared')} />
        <Kpi icon="🤝" label={t('Meals donated')} value={fmt(r.donations.meals)} sub={t('{n} rescues', { n: r.donations.rescues })} />
        <Kpi icon="☰" label={t('Menu items')} value={fmt(r.byItem.length)} sub={t('with logs in this period')} />
      </Grid>
      <Tabs tabs={[['overview', `◧ ${t('Overview')}`], ['waste', `🗑 ${t('Food waste')}`], ['menu', `☰ ${t('Menu performance')}`], ['make', `⬇ ${t('Generate report')}`]]} value={tab} onChange={setTab} />
      {tab === 'overview' && <><div className="chart-row3" style={{ gridTemplateColumns: '1.4fr 1fr 1fr' }}>
        <Card icon="📈" title={t('Weekly trend')}><LineChart labels={r.byWeek.map((w) => w.week.slice(5))} series={[{ name: t('Prepared'), values: r.byWeek.map((w) => w.prepared), color: 'var(--c-blue)' }, { name: t('Sold'), values: r.byWeek.map((w) => w.sold), color: 'var(--brand)' }, { name: t('Wasted'), values: r.byWeek.map((w) => w.wasted), color: 'var(--c-red)' }]} /></Card>
        <Card icon="🍩" title={t('Food waste by reason')}><Donut segments={r.byReason.map((x, i) => [t(REASONS[x.reason] || 'Not given'), x.wasted, PALETTE[(i + 3) % PALETTE.length]])} sub={t('wasted')} empty={t('No waste recorded')} /></Card>
        <Card icon="⬇" title={t('Generate report')}>
          <div className="qa-list"><Btn onClick={csvItems}>☰ {t('Waste by menu item (CSV)')}</Btn><Btn onClick={csvWeek}>📈 {t('Weekly operations (CSV)')}</Btn><Btn kind="primary" onClick={() => window.print()}>🖨 {t('This page as PDF')}</Btn></div>
          <p className="muted small">{t('Files use the dates chosen above and only your own records.')}</p></Card>
      </div>
      <div className="chart-row3" style={{ gridTemplateColumns: '1.4fr 1fr 1fr' }}>
        <Card icon="🏆" title={t('Top menu items')} sub={t('by amount sold')}>
          <Table rows={[...r.byItem].sort((a, b) => b.sold - a.sold).slice(0, 5).map((x, n) => ({ ...x, n: n + 1 }))} rowKey={(x) => x.item} cols={[{ label: '#', key: 'n' }, { label: t('Menu item'), render: (x) => <b>{x.item}</b> }, { label: t('Sold'), num: true, render: (x) => fmt(x.sold) },
            { label: t('% of total'), num: true, render: (x) => (tot.s ? pct(x.sold / tot.s) : '—') }, { label: t('Waste rate'), num: true, render: (x) => (x.prepared ? pct(x.wasted / x.prepared) : '—') }]} empty={t('No report data available')} /></Card>
        <Card icon="🌍" title={t('Impact summary')}>
          <ImpactTiles items={[{ icon: '🍽', value: fmt(r.donations.meals), label: t('Meals donated') }, { icon: '🤝', value: fmt(r.donations.rescues), label: t('Completed rescues') }, { icon: '♻', value: tot.p ? pct(tot.w / tot.p) : '—', label: t('Waste rate') }]} /></Card>
        <WeeklyReportCard ctx={ctx} />
      </div>
      <Card icon="✦" title={t('Key insights')} right={<span className="pill-ok">{t('Beta')}</span>}>
        <div className="insight-row">
          {r.byItem[0] && r.byItem[0].wasted > 0 && <div className="rec"><span className="ri"><Ic i="🎯" size={18} /></span><div><b>{r.byItem[0].item}</b><small>{t('Most waste in this period: {n} ({p} of prepared).', { n: fmt(r.byItem[0].wasted), p: r.byItem[0].prepared ? pct(r.byItem[0].wasted / r.byItem[0].prepared) : '—' })}</small></div></div>}
          {r.byReason[0] && <div className="rec"><span className="ri"><Ic i="💡" size={18} /></span><div><b>{t(REASONS[r.byReason[0].reason] || 'Not given')}</b><small>{t('Top waste reason.')}</small></div></div>}
          {r.byWeek.length >= 2 && (() => { const a = r.byWeek[r.byWeek.length - 2], b = r.byWeek[r.byWeek.length - 1]; const ra = a.prepared ? a.wasted / a.prepared : 0, rb = b.prepared ? b.wasted / b.prepared : 0;
            return <div className="rec"><span className="ri"><Ic i={rb <= ra ? '📉' : '📈'} size={18} /></span><div><b>{t(rb <= ra ? 'Waste went down' : 'Waste went up')}</b><small>{t('Last week {b} vs the week before {a}.', { a: pct(ra), b: pct(rb) })}</small></div></div>; })()}
          {!r.byItem.length && <p className="muted small">{t('Insights appear after a few days of logs.')}</p>}
        </div></Card></>}
      {tab === 'waste' && <Grid cols={2}>
        <Card icon="🗑" title={t('Why food was wasted')}>{r.byReason.length ? <BarChart labels={r.byReason.map((x) => t(REASONS[x.reason] || 'Not given'))} values={r.byReason.map((x) => x.wasted)} color="var(--c-red)" /> : <Empty title={t('No waste recorded')} />}</Card>
        <Card icon="📋" title={t('Highest waste items')}><RankBars rows={r.byItem.filter((x) => x.wasted > 0).slice(0, 8).map((x) => [x.item, x.wasted])} color="var(--c-red)" empty={t('No waste recorded')} /></Card>
      </Grid>}
      {tab === 'menu' && <Card icon="☰" title={t('By menu item')} right={<span className="muted small">{t('most waste first')}</span>}>
        <Table cols={[{ label: t('Item'), render: (x) => <b>{x.item}</b> }, { label: t('Days'), key: 'days', num: true }, { label: t('Prepared'), num: true, render: (x) => fmt(x.prepared) },
          { label: t('Sold'), num: true, render: (x) => fmt(x.sold) }, { label: t('Wasted'), num: true, render: (x) => fmt(x.wasted) },
          { label: t('Waste %'), num: true, render: (x) => (x.prepared ? <Badge s={x.wasted / x.prepared > 0.15 ? 'high' : x.wasted / x.prepared > 0.08 ? 'medium' : 'low'}>{pct(x.wasted / x.prepared)}</Badge> : '—') }]} rows={r.byItem} empty={t('No report data available')} rowKey={(x) => x.item} />
      </Card>}
      {tab === 'make' && <Grid cols={2}>
        <Card icon="⬇" title={t('Generate report')}>
          <p className="muted small">{t('Files use the dates chosen above and only your own records.')}</p>
          <div className="rec-list">
            <div className="rec"><span className="ri"><Ic i="☰" size={18} /></span><div><b>{t('Waste by menu item (CSV)')}</b><small><Btn size="sm" onClick={csvItems}>⬇ {t('Download')}</Btn></small></div></div>
            <div className="rec"><span className="ri"><Ic i="📈" size={18} /></span><div><b>{t('Weekly operations (CSV)')}</b><small><Btn size="sm" onClick={csvWeek}>⬇ {t('Download')}</Btn></small></div></div>
            <div className="rec"><span className="ri"><Ic i="🖨" size={18} /></span><div><b>{t('This page as PDF')}</b><small><Btn size="sm" onClick={() => window.print()}>🖨 {t('Print / save as PDF')}</Btn></small></div></div>
          </div>
        </Card>
        <WeeklyReportCard ctx={ctx} />
      </Grid>}
      {!r.byItem.length && <Empty icon="📊" title={t('No report data available')} text={t('Start recording daily food preparation, consumption and waste to generate meaningful reports.')} action={<a className="btn btn-primary btn-sm" href="#log">{t('Open daily food log')}</a>} />}
      <QuickBar title={t('Quick reports')} items={[{ icon: '✎', label: t('Daily food log'), href: '#log' }, { icon: '🤝', label: t('Donation summary'), href: '#impact' }, { icon: '🗑', label: t('Waste analysis'), onClick: () => setTab('waste') },
        { icon: '☰', label: t('Menu performance'), onClick: () => setTab('menu') }, { icon: '📦', label: t('Inventory & expiry'), href: '#inventory' }]} />
    </>;
  }}</Loader>;
}

/* ---------------------------------------------------------------- impact & certificate (v1.18 layout) */
function Impact({ ctx }) {
  const st = useLoad(() => api('/api/provider/impact'));
  const [tab, setTab] = useState('overview');
  return <Loader state={st}>{(m) => {
    const b = m.waste_rate_first_month, a = m.waste_rate_last_30, e = m.estimate || {};
    const cert = <Card icon="🏅" title={t('Impact certificate')} right={m.meals ? <Btn kind="primary" size="sm" className="no-print" onClick={() => window.print()}>🖨 {t('Print / save as PDF')}</Btn> : null}>
      {m.meals ? <div className="cert">
        {ctx.branding.logo && <img src={'/' + ctx.branding.logo} alt="" className="cert-logo" />}
        <p>{ctx.branding.site_name} · {t('Certificate of impact')}</p><h2>{m.org.name}</h2><p>{m.org.city || ''}</p>
        <p style={{ marginTop: 18 }}>{t('has donated surplus food that reached people through verified partners')}</p>
        <div className="big">{t('{n} meals', { n: fmt(m.meals) })}</div><p>{t('in {r} completed rescues with {p} partner organisation(s)', { r: m.rescues, p: m.partners })}</p>
        <p className="cert-foot">{t('Issued {date} · figures confirmed at delivery', { date: new Date().toLocaleDateString() })}</p><CertQr /></div>
        : <Empty icon="🏅" title={t('No verified deliveries yet')} text={t('Your impact certificate becomes available after your first successfully verified food donation.')} action={<a className="btn btn-primary btn-sm" href="#listings">{t('View surplus listings')}</a>} />}
    </Card>;
    return <>
      <Grid cols={6}>
        <Kpi icon="🍽" label={t('Meals donated')} value={fmt(m.meals)} sub={t('confirmed at delivery')} />
        <Kpi icon="👥" label={t('People reached')} value={fmt(m.people_served)} sub={t('reported by partners')} />
        <Kpi icon="🤝" label={t('Partners served')} value={fmt(m.partners)} sub={t('{n} completed rescues', { n: m.rescues })} />
        <Kpi icon="⚖" label={t('Food rescued')} value={`${fmt(e.food_kg)} kg`} sub={<Est />} />
        <Kpi icon="🌍" label={t('CO₂e avoided')} value={`${fmt(e.co2_kg)} kg`} sub={<Est />} />
        <Kpi icon="💧" label={t('Water saved')} value={`${fmt(e.water_l)} L`} sub={<Est />} />
      </Grid>
      <Tabs tabs={[['overview', `◧ ${t('Overview')}`], ['partners', `🤝 ${t('Partners')}`], ['history', `🕘 ${t('Impact history')}`], ['cert', `🏅 ${t('Certificate')}`]]} value={tab} onChange={setTab} />
      {tab === 'overview' && <><div className="chart-row3" style={{ gridTemplateColumns: '1.4fr 1fr 1fr' }}>
        <Card icon="📈" title={t('Impact trend')} sub={t('meals donated by month')}>{m.by_month?.length ? <LineChart labels={m.by_month.map((x) => x.month)} series={[{ name: t('Meals'), values: m.by_month.map((x) => x.meals) }]} /> : <Empty title={t('No verified deliveries yet')} />}</Card>
        <Card icon="🍩" title={t('Overall impact')}><Donut segments={[[t('Meals donated'), m.meals, 'var(--brand)'], [t('Food rescued (kg)'), Math.round(e.food_kg || 0), 'var(--c-amber)'], [t('CO₂e avoided (kg)'), Math.round(e.co2_kg || 0), 'var(--c-violet)']]} center={fmt(m.meals)} sub={t('meals')} empty={t('No verified deliveries yet')} /><p className="muted small"><Est /> {t('kg and CO₂e are estimates from delivered meals.')}</p></Card>
        <Card icon="🏅" title={t('Your impact certificate')}>
          {m.meals ? <div className="cert-mini"><Ic i="🏅" size={34} /><b>{t('Food donation impact certificate')}</b><small>{t('{n} meals', { n: fmt(m.meals) })} · {m.org.name}</small></div> : <p className="muted small">{t('Your impact certificate becomes available after your first successfully verified food donation.')}</p>}
          <div className="qa-list">{m.meals > 0 && <Btn kind="primary" onClick={() => { setTab('cert'); setTimeout(() => window.print(), 300); }}>⬇ {t('Download certificate (PDF)')}</Btn>}<Btn onClick={() => setTab('cert')}>👁 {t('View certificate')}</Btn></div></Card>
      </div>
      <div className="chart-row3" style={{ gridTemplateColumns: '1fr 1fr 1fr' }}>
        <Card icon="🤝" title={t('Donation summary')}><StatList rows={[[t('Total meals'), fmt(m.meals)], [t('Completed pickups'), fmt(m.rescues)], [t('Partner NGOs'), fmt(m.partners)], [t('People reached'), fmt(m.people_served)], [t('Partner rating'), m.rating.n ? <><Stars n={m.rating.avg} /> {fmt(m.rating.avg, 1)}</> : t('no ratings yet')]]} /></Card>
        <Card icon="♻" title={t('Waste reduction summary')}>
          {b !== null && a !== null ? <StatList rows={[[t('First month on WasteLess AI'), pct(b)], [t('Last 30 days'), pct(a)], [t('Change'), a < b ? t('▼ {n} points lower', { n: fmt((b - a) * 100, 1) }) : a > b ? t('▲ {n} points higher', { n: fmt((a - b) * 100, 1) }) : t('no change')]]} />
            : <Empty title={t('Not enough history yet')} text={t('This appears after about a month of daily logs.')} />}</Card>
        <Card icon="🌍" title={t('Environmental impact')} sub={t('estimated')}><StatList rows={[[t('Food rescued'), `${fmt(e.food_kg)} kg`], [t('CO₂e avoided'), `${fmt(e.co2_kg)} kg`], [t('Water saved'), `${fmt(e.water_l)} L`]]} />
          <p className="muted small">{t('Food rescued = delivered meals × {k} kg. CO₂e = food × {c} kg per kg. Water = food × {w} litres per kg. The administrator sets these factors. They are estimates, not measurements.', { k: e.factors?.meal_kg, c: e.factors?.co2_per_kg, w: e.factors?.water_l_per_kg })}</p></Card>
      </div>
      <Card icon="🕘" title={t('Recent impact records')}>
        <Table cols={[{ label: t('Date'), render: (x) => when(x.delivered_at) }, { label: t('Listing'), render: (x) => <b>{x.title}</b> }, { label: t('Partner'), key: 'partner' }, { label: t('Meals'), num: true, render: (x) => fmt(x.meals_delivered) }, { label: t('Status'), render: () => <Badge s="delivered" /> }]} rows={(m.recent || []).slice(0, 5)} empty={t('No verified deliveries yet')} />
      </Card></>}
      {tab === 'partners' && <Card icon="🤝" title={t('Partner impact')}>
        <Table cols={[{ label: t('Partner'), render: (p) => <><b>{p.partner}</b> {p.verified ? <span className="vchk" title={t('Verified')}><Ic i="✔" size={13} /></span> : null}</> }, { label: t('Meals'), num: true, render: (p) => fmt(p.meals) }, { label: t('Rescues'), num: true, key: 'rescues' }, { label: t('Last donation'), render: (p) => when(p.last) }]} rows={m.by_partner || []} rowKey={(p) => p.partner} empty={t('No verified deliveries yet')} />
      </Card>}
      {tab === 'history' && <Card icon="🕘" title={t('Recent impact records')}>
        <Table cols={[{ label: t('Date'), render: (x) => when(x.delivered_at) }, { label: t('Listing'), render: (x) => <b>{x.title}</b> }, { label: t('Partner'), key: 'partner' }, { label: t('Meals'), num: true, render: (x) => fmt(x.meals_delivered) }, { label: t('Status'), render: () => <Badge s="delivered" /> }]} rows={m.recent || []} empty={t('No verified deliveries yet')} />
      </Card>}
      {tab === 'cert' && cert}
      <QuickBar items={[{ icon: '🖨', label: t('Print certificate'), onClick: () => { setTab('cert'); setTimeout(() => window.print(), 300); } }, { icon: '🤝', label: t('View partners'), onClick: () => setTab('partners') }, { icon: '🏆', label: t('Badges & impact'), href: '#impact2' },
        { icon: '🧾', label: t('Receipts'), href: '#receipts' }, { icon: '⬇', label: t('Download impact report'), onClick: () => downloadCSV('impact-by-month', (m.by_month || []).map((x) => ({ month: x.month, meals_delivered: x.meals, rescues: x.rescues }))) || toast(t('Nothing to download'), 'warn') }]} />
    </>;
  }}</Loader>;
}

/* ---------------------------------------------------------------- profile (v1.18 layout) */
function ProfileTabs() {
  const go = (id) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  return <TabBar tabs={[['p-details', `🏢 ${t('Profile & details')}`], ['p-location', `📍 ${t('Location & service area')}`], ['p-legal', `🛡 ${t('Verification & compliance')}`], ['p-consent', `✅ ${t('Agreements')}`]]} value="p-details" onChange={go}
    actions={<><a className="btn btn-sm btn-ghost" href="#support">📄 {t('Documents')}</a><Btn size="sm" kind="primary" onClick={() => window.print()}>⬇ {t('Download profile')}</Btn></>} />;
}
export function Profile({ ctx }) {
  const u = ctx.user;
  const f = useForm({ phone: u.phone || '', address: u.address || '', lat: u.lat ?? '', lng: u.lng ?? '', capacity_meals: u.capacity_meals || 0, veg_only: !!u.veg_only, fl_opt_in: !!u.fl_opt_in, reg_80g: u.reg_80g || '' });
  const geo = async () => { try { const { geolocate } = await import('../../ui/kit.jsx'); const p = await geolocate(); f.setV((x) => ({ ...x, ...p })); } catch (e) { toast(e.message, 'err'); } };
  // profile completeness from the saved account (not from the unsaved form)
  const checks = [[t('Organisation name'), !!u.org_name], [t('Phone'), !!u.phone], [t('Address'), !!u.address], [t('Location on the map'), u.lat != null && u.lng != null], [t('City'), !!u.city],
    ...(u.role === 'ngo' ? [[t('Meals you can receive per day'), u.capacity_meals > 0]] : []), [t('Verified by the administrator'), !!u.org_verified]];
  const done = checks.filter(([, ok]) => ok).length;
  return <>
    <ProfileTabs />
    <Grid cols={4}>
      <Kpi icon="🏢" label={t('Organisation')} value={u.org_name} sub={`${orgType(u.org_type)} · ${u.city || '—'}`} />
      <Kpi icon="🛡" tone={u.org_verified ? '' : 'warn'} label={t('Verification')} value={t(u.org_verified ? 'Verified' : 'Pending review')} sub={u.org_verified ? t('confirmed by the administrator') : t('upload documents in Verification & support')} />
      <Kpi icon="📍" tone={u.lat != null ? '' : 'warn'} label={t('Location')} value={u.lat != null ? t('Saved') : t('Not set')} sub={t('used to match nearby partners')} />
      <Kpi icon="✅" label={t('Profile completeness')} value={pct(done / checks.length)} sub={t('{a} of {b} done', { a: done, b: checks.length })} />
    </Grid>
    <Grid cols={2}>
      <Card id="p-details" icon="🏢" title={t('Organisation details')} right={<Badge s={u.org_verified ? 'verified' : 'pending'} />}>
        <p><b>{u.org_name}</b></p><p className="muted small">{orgType(u.org_type)} · {u.city}</p>
        {u.org_role === 'staff' ? <p className="muted small">{t('Only the organisation manager can change these details.')}</p> :
          <form className="form" onSubmit={(e) => f.submit(e, async (v) => {
            const body = { phone: v.phone, address: v.address, lat: v.lat === '' ? undefined : +v.lat, lng: v.lng === '' ? undefined : +v.lng };
            if (u.role === 'ngo') { body.capacity_meals = +v.capacity_meals; body.veg_only = v.veg_only; body.reg_80g = v.reg_80g; } else body.fl_opt_in = v.fl_opt_in;
            await api('/api/profile', { method: 'PATCH', body }); await ctx.reloadMe(); return t('Profile saved');
          })}>
            {u.role === 'ngo' && <><Field label={t('Meals you can receive per day')}><input type="number" min="0" {...f.bind('capacity_meals')} /></Field><Check label={t('We accept vegetarian food only')} {...f.bind('veg_only', 'check')} /><Field label={t('80G / 12A registration number (for donation receipts)')}><input maxLength={60} {...f.bind('reg_80g')} /></Field></>}
            {u.role === 'provider' && <Check label={t('Include this kitchen in federated training (runs on the WasteLess server; other organisations never see your logs)')} {...f.bind('fl_opt_in', 'check')} />}
            <Grid cols={2}><Field label={t('Phone')}><input {...f.bind('phone')} /></Field><Field label={t('Address')}><input {...f.bind('address')} /></Field>
              <Field label={t('Latitude')}><input type="number" step="any" {...f.bind('lat')} /></Field><Field label={t('Longitude')}><input type="number" step="any" {...f.bind('lng')} /></Field></Grid>
            <Toolbar><Btn size="sm" onClick={geo}>⌖ {t('Use my current location')}</Btn></Toolbar>
            <FormMsg msg={f.msg} /><Btn kind="primary" type="submit" busy={f.busy}>{t('Save')}</Btn>
          </form>}
      </Card>
      <div className="stack">
        <Card id="p-location" icon="📍" title={t('Location & matching')}>
          {u.lat != null && u.lng != null
            ? <p className="ok-note">✓ {t('Location saved. Partners are matched by distance from here.')}</p>
            : <div className="note warn">⌖ {t('No location yet. Without it, partners cannot be matched by distance and route planning does not work. Use “Use my current location” or type the latitude and longitude, then Save.')}</div>}
          <StatList rows={[[t('City'), u.city || '—'], [t('Coordinates'), u.lat != null ? `${fmt(u.lat, 5)}, ${fmt(u.lng, 5)}` : '—']]} />
          <p className="muted small">{t('To tell people about food that reached someone, use the Share a story page.')} <a href="#stories">{t('Open Share a story')}</a></p>
        </Card>
        <Card icon="✅" title={t('Profile completeness')}>
          <div className="score"><span className="bar"><i style={{ width: `${(done / checks.length) * 100}%` }} /></span><b>{pct(done / checks.length)}</b></div>
          <div className="rec-list">{checks.map(([l, ok]) => <div key={l} className="rec"><span className="ri"><Ic i={ok ? '✅' : '○'} size={18} /></span><div><b>{l}</b><small>{ok ? t('done') : t('missing')}</small></div></div>)}</div>
        </Card>
      </div>
    </Grid>
    <OrgDetails ctx={ctx} />
    <QuickBar items={[{ icon: '🛡', label: t('Verification & documents'), href: '#support' }, { icon: '👥', label: t('Staff accounts'), href: '#staff' }, { icon: '🔐', label: t('Security & preferences'), href: '#security' }]} />
  </>;
}

export const providerPages = {
  group: 'Food provider',
  pages: [
    { key: 'overview', title: 'Overview', icon: '◧', Comp: Overview },
    { key: 'today', title: "Today's kitchen", icon: '🍳', Comp: Today },
    { key: 'log', title: 'Daily food log', icon: '✎', Comp: DailyLog },
    { key: 'forecast', title: 'AI forecast', icon: '📈', Comp: Forecast },
    { key: 'prep', title: 'Prep list & ingredients', icon: '🧺', Comp: Prep },
    { key: 'events', title: 'Special days', icon: '📅', Comp: Events },
    { key: 'inventory', title: 'Inventory & expiry', icon: '📦', Comp: Inventory },
    { key: 'listings', title: 'Surplus listings', icon: '🍱', Comp: Listings, manager: true },
    { key: 'requests', title: 'Pickup requests', icon: '🤝', Comp: RequestsPage, manager: true },
    { key: 'items', title: 'Menu items', icon: '☰', Comp: Items },
    { key: 'reports', title: 'Reports', icon: '📊', Comp: Reports },
    { key: 'impact', title: 'Impact & certificate', icon: '🏅', Comp: Impact },
    { key: 'profile', title: 'Organisation profile', icon: '🏢', Comp: Profile },
  ],
};
void Tabs;
