// v1.14: professional pickup calendar for NGOs — Month, Week and Agenda views, status colours, day/event details panel.
import { useState, useMemo, useEffect } from 'react';
import { api } from '../../lib/api.js';
import { t, utc, currentLang, timeLeft } from '../../lib/i18n.js';
import { useLoad, Loader, Btn, Empty } from '../../ui/kit.jsx';

const LOC = () => (currentLang() === 'hi' ? 'hi-IN' : 'en-IN');
const STATUS = {
  requested: ['Waiting', 'wait'],
  accepted: ['Scheduled', 'sched'],
  picked_up: ['On the way', 'way'],
  delivered: ['Delivered', 'done'],
};
const key = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const startOfWeek = (d) => addDays(d, -((d.getDay() + 6) % 7)); // Monday
const sameDay = (a, b) => key(a) === key(b);
const tm = (d) => d.toLocaleTimeString(LOC(), { hour: 'numeric', minute: '2-digit' });
const HOURS = { from: 6, to: 23 };

function normalise(p) {
  const s = utc(p.start_at);
  let e = p.pickup_end ? utc(p.pickup_end) : null;
  if (!e || isNaN(e) || e <= s) e = new Date(s.getTime() + 60 * 60e3);
  return { ...p, s, e };
}

export function ScheduleCalendar() {
  const st = useLoad(() => api('/api/ngo/schedule?all=1'), [], { live: ['notification'] });
  return <Loader state={st}>{({ pickups }) => <CalendarInner events={pickups.map(normalise).filter((x) => !isNaN(x.s))} />}</Loader>;
}

function CalendarInner({ events }) {
  const [view, setView] = useState(() => sessionStorage.getItem('wl_calv') || (window.innerWidth < 720 ? 'agenda' : 'month'));
  const [cur, setCur] = useState(() => new Date());
  const [sel, setSel] = useState(() => ({ day: key(new Date()), ev: null }));
  const [hide, setHide] = useState(() => new Set());
  useEffect(() => { sessionStorage.setItem('wl_calv', view); }, [view]);

  const shown = events.filter((e) => !hide.has(e.status));
  const byDay = useMemo(() => { const m = {}; for (const e of shown) (m[key(e.s)] ||= []).push(e); for (const k in m) m[k].sort((a, b) => a.s - b.s); return m; }, [shown]);
  const today = new Date();

  const move = (n) => setCur((d) => (view === 'month' ? new Date(d.getFullYear(), d.getMonth() + n, 1) : view === 'week' ? addDays(d, 7 * n) : addDays(d, 30 * n)));
  const title = view === 'week'
    ? (() => { const a = startOfWeek(cur), b = addDays(a, 6); return `${a.toLocaleDateString(LOC(), { day: 'numeric', month: 'short' })} – ${b.toLocaleDateString(LOC(), { day: 'numeric', month: 'short', year: 'numeric' })}`; })()
    : cur.toLocaleDateString(LOC(), { month: 'long', year: 'numeric' });
  const monthCount = shown.filter((e) => e.s.getMonth() === cur.getMonth() && e.s.getFullYear() === cur.getFullYear()).length;
  const pick = (d, ev = null) => setSel({ day: key(d), ev: ev?.id ?? null });

  return <div className="pcal">
    <div className="pcal-bar">
      <div className="pcal-nav">
        <Btn size="sm" onClick={() => { setCur(new Date()); pick(new Date()); }}>{t('Today')}</Btn>
        <button type="button" className="pcal-arrow" aria-label={t('Previous')} onClick={() => move(-1)}>‹</button>
        <button type="button" className="pcal-arrow" aria-label={t('Next')} onClick={() => move(1)}>›</button>
        <h3 className="pcal-title">{title}</h3>
        {view === 'month' && <span className="pcal-count">{t('{n} pickup(s)', { n: monthCount })}</span>}
      </div>
      <div className="pcal-seg" role="tablist">{[['month', 'Month'], ['week', 'Week'], ['agenda', 'Agenda']].map(([k, l]) =>
        <button key={k} type="button" role="tab" aria-selected={view === k} className={view === k ? 'on' : ''} onClick={() => setView(k)}>{t(l)}</button>)}</div>
    </div>
    <div className="pcal-legend">{Object.entries(STATUS).map(([k, [l, c]]) =>
      <button key={k} type="button" className={`pcal-lg ${hide.has(k) ? 'off' : ''}`} aria-pressed={!hide.has(k)} title={t('Show or hide')}
        onClick={() => setHide((h) => { const n = new Set(h); n.has(k) ? n.delete(k) : n.add(k); return n; })}><i className={`c-${c}`} />{t(l)}</button>)}</div>

    <div className="pcal-body">
      <div className="pcal-main">
        {view === 'month' && <MonthView cur={cur} today={today} byDay={byDay} sel={sel} pick={pick} />}
        {view === 'week' && <WeekView cur={cur} today={today} byDay={byDay} sel={sel} pick={pick} />}
        {view === 'agenda' && <AgendaView cur={cur} today={today} byDay={byDay} sel={sel} pick={pick} />}
      </div>
      <DetailPanel sel={sel} byDay={byDay} events={shown} onBack={() => setSel((s) => ({ ...s, ev: null }))} pick={pick} />
    </div>
  </div>;
}

const Chip = ({ e, onClick, on, compact }) => <button type="button" className={`pcal-chip c-${STATUS[e.status]?.[1] || 'sched'}${on ? ' on' : ''}`} onClick={(x) => { x.stopPropagation(); onClick(); }}
  title={`${tm(e.s)} · ${e.title} · ${e.provider_name}`}>
  {!compact && <b>{tm(e.s)}</b>}<span>{e.title}</span></button>;

function MonthView({ cur, today, byDay, sel, pick }) {
  const first = new Date(cur.getFullYear(), cur.getMonth(), 1);
  const start = startOfWeek(first);
  const weeks = Math.ceil((((first.getDay() + 6) % 7) + new Date(cur.getFullYear(), cur.getMonth() + 1, 0).getDate()) / 7);
  const days = Array.from({ length: weeks * 7 }, (_, i) => addDays(start, i));
  const wd = Array.from({ length: 7 }, (_, i) => addDays(start, i).toLocaleDateString(LOC(), { weekday: 'short' }));
  return <div className="pcal-month">
    <div className="pcal-wd">{wd.map((d, i) => <span key={i} className={i > 4 ? 'we' : ''}>{d}</span>)}</div>
    <div className="pcal-grid" style={{ gridTemplateRows: `repeat(${weeks}, minmax(0, 1fr))` }}>
      {days.map((d, i) => {
        const k = key(d), list = byDay[k] || [], out = d.getMonth() !== cur.getMonth();
        return <div key={k} role="button" tabIndex={0} className={`pcal-cell${out ? ' out' : ''}${i % 7 > 4 ? ' we' : ''}${sel.day === k ? ' sel' : ''}`}
          onClick={() => pick(d)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && pick(d)} aria-label={`${d.toLocaleDateString(LOC(), { day: 'numeric', month: 'long' })}, ${t('{n} pickup(s)', { n: list.length })}`}>
          <span className={`pcal-num${sameDay(d, today) ? ' today' : ''}`}>{d.getDate()}</span>
          <div className="pcal-evs">{list.slice(0, 3).map((e) => <Chip key={e.id} e={e} on={sel.ev === e.id} onClick={() => pick(d, e)} />)}
            {list.length > 3 && <button type="button" className="pcal-more" onClick={(x) => { x.stopPropagation(); pick(d); }}>{t('+{n} more', { n: list.length - 3 })}</button>}</div>
          {list.length > 0 && <span className="pcal-dots" aria-hidden="true">{list.slice(0, 4).map((e) => <i key={e.id} className={`c-${STATUS[e.status]?.[1]}`} />)}</span>}
        </div>;
      })}
    </div>
  </div>;
}

function WeekView({ cur, today, byDay, sel, pick }) {
  const start = startOfWeek(cur);
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const hours = Array.from({ length: HOURS.to - HOURS.from }, (_, i) => HOURS.from + i);
  const span = (HOURS.to - HOURS.from) * 60;
  const now = new Date(), nowMin = now.getHours() * 60 + now.getMinutes() - HOURS.from * 60;
  return <div className="pcal-week">
    <div className="pcal-wk-head"><span />{days.map((d) => <button key={key(d)} type="button" className={`pcal-wk-day${sameDay(d, today) ? ' today' : ''}${sel.day === key(d) ? ' sel' : ''}`} onClick={() => pick(d)}>
      <small>{d.toLocaleDateString(LOC(), { weekday: 'short' })}</small><b>{d.getDate()}</b></button>)}</div>
    <div className="pcal-wk-body">
      <div className="pcal-hours">{hours.map((h) => <span key={h}>{new Date(2024, 0, 1, h).toLocaleTimeString(LOC(), { hour: 'numeric' })}</span>)}</div>
      {days.map((d) => {
        const list = byDay[key(d)] || [];
        return <div key={key(d)} className={`pcal-col${sameDay(d, today) ? ' today' : ''}`} onClick={() => pick(d)}>
          {hours.map((h) => <i key={h} className="pcal-slot" />)}
          {sameDay(d, today) && nowMin > 0 && nowMin < span && <span className="pcal-now" style={{ top: `${(nowMin / span) * 100}%` }} />}
          {list.map((e, n) => {
            const a = Math.max(0, e.s.getHours() * 60 + e.s.getMinutes() - HOURS.from * 60);
            const b = Math.min(span, Math.max(a + 30, (sameDay(e.e, e.s) ? e.e.getHours() * 60 + e.e.getMinutes() : HOURS.to * 60) - HOURS.from * 60));
            const lap = list.filter((x, j) => j < n && x.e > e.s).length;
            return <button key={e.id} type="button" className={`pcal-blk c-${STATUS[e.status]?.[1]}${sel.ev === e.id ? ' on' : ''}`}
              style={{ top: `${(a / span) * 100}%`, height: `${((b - a) / span) * 100}%`, left: `${4 + lap * 14}%`, right: '4%' }}
              onClick={(x) => { x.stopPropagation(); pick(d, e); }}><b>{tm(e.s)}</b><span>{e.title}</span><small>{e.provider_name}</small></button>;
          })}
        </div>;
      })}
    </div>
  </div>;
}

function AgendaView({ cur, today, byDay, sel, pick }) {
  const from = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate());
  const ks = Object.keys(byDay).filter((k) => k >= key(from) && k <= key(addDays(from, 60))).sort();
  if (!ks.length) return <Empty icon="📅" title={t('No pickups in the next 60 days')} text={t('Accepted pickups appear here in time order.')} />;
  return <div className="pcal-agenda">{ks.map((k) => { const d = new Date(k + 'T12:00:00');
    return <div key={k} className={`pcal-ag-day${sameDay(d, today) ? ' today' : ''}`}>
      <div className="pcal-ag-date"><b>{d.getDate()}</b><small>{d.toLocaleDateString(LOC(), { weekday: 'short', month: 'short' })}</small></div>
      <div className="pcal-ag-list">{byDay[k].map((e) => <button key={e.id} type="button" className={`pcal-ag-ev${sel.ev === e.id ? ' on' : ''}`} onClick={() => pick(d, e)}>
        <i className={`c-${STATUS[e.status]?.[1]}`} /><span className="t">{tm(e.s)} – {tm(e.e)}</span><span className="n"><b>{e.title}</b><small>{e.provider_name} · ~{e.meals_estimate} {t('meals')}</small></span>
        <span className={`pcal-tag c-${STATUS[e.status]?.[1]}`}>{t(STATUS[e.status]?.[0] || e.status)}</span></button>)}</div>
    </div>; })}</div>;
}

function DetailPanel({ sel, byDay, events, onBack, pick }) {
  const ev = sel.ev ? events.find((e) => e.id === sel.ev) : null;
  const d = new Date(sel.day + 'T12:00:00');
  const list = byDay[sel.day] || [];
  if (ev) {
    const c = STATUS[ev.status]?.[1];
    return <aside className="pcal-side">
      <button type="button" className="as-link small" onClick={onBack}>‹ {d.toLocaleDateString(LOC(), { weekday: 'long', day: 'numeric', month: 'long' })}</button>
      <div className={`pcal-ev-head c-${c}`}><span className={`pcal-tag c-${c}`}>{t(STATUS[ev.status]?.[0] || ev.status)}</span><h4>{ev.title}</h4></div>
      <dl className="pcal-dl">
        <dt>🕒 {t('Pickup')}</dt><dd>{tm(ev.s)} – {tm(ev.e)}</dd>
        <dt>🏪 {t('Provider')}</dt><dd>{ev.provider_name}{ev.provider_phone && ev.status !== 'delivered' ? <><br /><a href={`tel:${ev.provider_phone}`}>☎ {ev.provider_phone}</a></> : null}</dd>
        {(ev.address || ev.city) && <><dt>📍 {t('Address')}</dt><dd>{[ev.address, ev.city].filter(Boolean).join(', ')}</dd></>}
        <dt>🍽 {t('Meals')}</dt><dd>{ev.status === 'delivered' && ev.meals_delivered !== null ? t('{n} meals delivered', { n: ev.meals_delivered }) : `~${ev.meals_estimate}`}</dd>
        {ev.status !== 'delivered' && <><dt>⏳ {t('Best before')}</dt><dd>{utc(ev.best_before)?.toLocaleString(LOC(), { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })} · {timeLeft(ev.best_before)}</dd></>}
        <dt>🙋 {t('Volunteer')}</dt><dd>{ev.volunteer_name || t('not assigned')}</dd>
      </dl>
      <div className="actions"><a className="btn btn-primary btn-sm" href="#pickups">{t('Open in My pickups')}</a>
        {(ev.address || ev.city) && ev.status !== 'delivered' && <a className="btn btn-ghost btn-sm" target="_blank" rel="noopener noreferrer" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([ev.address, ev.city].filter(Boolean).join(' '))}`}>{t('Directions')} ↗</a>}</div>
    </aside>;
  }
  return <aside className="pcal-side">
    <div className="pcal-side-date"><b>{d.getDate()}</b><div><span>{d.toLocaleDateString(LOC(), { weekday: 'long' })}</span><small>{d.toLocaleDateString(LOC(), { month: 'long', year: 'numeric' })}</small></div></div>
    {list.length ? <div className="pcal-side-list">{list.map((e) => <button key={e.id} type="button" className="pcal-ag-ev" onClick={() => pick(d, e)}>
      <i className={`c-${STATUS[e.status]?.[1]}`} /><span className="t">{tm(e.s)}</span><span className="n"><b>{e.title}</b><small>{e.provider_name}</small></span></button>)}</div>
      : <p className="muted small pcal-free">{t('No pickups on this day.')}</p>}
  </aside>;
}
