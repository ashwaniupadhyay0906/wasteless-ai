// v1.18: building blocks for the reference layouts (donut, quick actions bar, ranked bars, mini calendar).
// They only draw what they are given; every number comes from the page's own API data.
import React from 'react';
import { t, fmt, pct } from '../lib/i18n.js';
import { Ic } from './icons.jsx';

export const PALETTE = ['var(--brand)', 'var(--c-blue)', 'var(--c-amber)', 'var(--c-red)', 'var(--c-violet)', 'var(--c-green)', 'var(--faint)'];

// Donut with a total in the middle. segments: [[label, value, colour?]]; zero segments are skipped.
export function Donut({ segments, center, sub, size = 168, empty }) {
  const segs = segments.filter(([, v]) => v > 0);
  const total = segs.reduce((a, [, v]) => a + v, 0);
  if (!total) return <p className="muted small">{empty || t('Nothing recorded yet')}</p>;
  const r = 15.9155, C = 100; let off = 25;
  return (
    <div className="donut-wrap">
      <svg viewBox="0 0 42 42" width={size} height={size} className="donut" role="img" aria-label={segs.map(([l, v]) => `${l}: ${fmt(v)}`).join(', ')}>
        <circle cx="21" cy="21" r={r} fill="none" stroke="var(--line)" strokeWidth="5" />
        {segs.map(([l, v, c], i) => { const len = (v / total) * C; const el = <circle key={l} cx="21" cy="21" r={r} fill="none" stroke={c || PALETTE[i % PALETTE.length]} strokeWidth="5" strokeDasharray={`${len} ${C - len}`} strokeDashoffset={off}><title>{`${l}: ${fmt(v)} (${pct(v / total)})`}</title></circle>; off -= len; return el; })}
        <text x="21" y="21" textAnchor="middle" className="donut-num">{center ?? fmt(total)}</text>
        {sub && <text x="21" y="26.5" textAnchor="middle" className="donut-sub">{sub}</text>}
      </svg>
      <ul className="donut-legend">{segs.map(([l, v, c], i) => <li key={l}><i style={{ background: c || PALETTE[i % PALETTE.length] }} /><span>{l}</span><b>{fmt(v)}</b><small>{pct(v / total)}</small></li>)}</ul>
    </div>
  );
}

// Quick actions bar at the bottom of a page. items: [{ icon, label, href } | { icon, label, onClick }]
export function QuickBar({ items, title }) {
  const list = items.filter(Boolean);
  if (!list.length) return null;
  return (
    <section className="qa-bar" aria-label={title || t('Quick actions')}>
      <b><Ic i="⚡" size={20} /> {title || t('Quick actions')}</b>
      {list.map((a) => (a.href
        ? <a key={a.label} className="btn btn-sm" href={a.href}><Ic i={a.icon} size={17} /> {a.label}</a>
        : <button key={a.label} type="button" className="btn btn-sm" onClick={a.onClick}><Ic i={a.icon} size={17} /> {a.label}</button>))}
    </section>
  );
}

// Ranked horizontal bars. rows: [[label, value]]
export function RankBars({ rows, color = 'var(--brand)', format = (v) => fmt(v), empty }) {
  const max = Math.max(0, ...rows.map(([, v]) => v));
  if (!rows.length || !max) return <p className="muted small">{empty || t('Nothing recorded yet')}</p>;
  return <div className="rank-bars">{rows.map(([l, v]) => <div key={l} className="rb"><span className="rb-l">{l}</span><span className="rb-t"><i style={{ width: `${(v / max) * 100}%`, background: color }} /></span><b>{format(v)}</b></div>)}</div>;
}

// Small month calendar with marked days. marks: { 'YYYY-MM-DD': 'label' }
export function MiniMonth({ month, marks = {}, onPick }) {
  const [y, m] = month.split('-').map(Number);
  const first = new Date(y, m - 1, 1), days = new Date(y, m, 0).getDate(), lead = first.getDay();
  const today = new Date(); const tk = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const cells = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)];
  const wd = [...Array(7)].map((_, i) => new Date(2023, 0, 1 + i).toLocaleDateString(undefined, { weekday: 'short' }));
  return (
    <div className="mini-month">
      {wd.map((d) => <span key={d} className="mm-wd">{d}</span>)}
      {cells.map((k, i) => (k ? <button type="button" key={k} className={`mm-d${marks[k] ? ' on' : ''}${k === tk ? ' today' : ''}`} title={marks[k] || ''} onClick={() => onPick?.(k)}>{+k.slice(8)}</button> : <span key={'e' + i} />))}
    </div>
  );
}

// A label: value list for side cards
export const StatList = ({ rows }) => <dl className="stat-list">{rows.filter(Boolean).map(([l, v]) => <React.Fragment key={l}><dt>{l}</dt><dd>{v}</dd></React.Fragment>)}</dl>;

// "Estimate" tag next to computed (not recorded) values
export const Est = () => <span className="est-tag" title={t('Calculated estimate, not a recorded figure')}>{t('estimate')}</span>;

// Grouped bars per label. series: [[name, values[], colour]]
export function BarChartMulti({ labels, series, height = 230 }) {
  const max = Math.max(1, ...series.flatMap(([, v]) => v));
  const W = 640, H = height, padL = 36, padB = 26, n = labels.length, g = (W - padL) / Math.max(1, n), bw = Math.max(2, Math.min(16, (g * 0.75) / series.length));
  const y = (v) => H - padB - (v / max) * (H - padB - 10);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(max * f));
  const every = Math.ceil(n / 10);
  return (
    <div className="chart-wrap">
      <svg viewBox={`0 0 ${W} ${H}`} className="bar-multi" role="img" aria-label={series.map(([s]) => s).join(', ')} preserveAspectRatio="none">
        {ticks.map((tk) => <g key={tk}><line x1={padL} x2={W} y1={y(tk)} y2={y(tk)} stroke="var(--line)" /><text x={padL - 6} y={y(tk) + 4} textAnchor="end" className="ax">{fmt(tk)}</text></g>)}
        {labels.map((l, i) => <g key={l + i}>
          {series.map(([s, v, c], j) => <rect key={s} x={padL + i * g + (g - bw * series.length) / 2 + j * bw} y={y(v[i] || 0)} width={bw - 1} height={Math.max(0, H - padB - y(v[i] || 0))} rx="2" fill={c}><title>{`${l} · ${s}: ${fmt(v[i] || 0)}`}</title></rect>)}
          {i % every === 0 && <text x={padL + i * g + g / 2} y={H - 8} textAnchor="middle" className="ax">{l}</text>}
        </g>)}
      </svg>
      <div className="legend">{series.map(([s, , c]) => <span key={s}><i style={{ background: c }} />{s}</span>)}</div>
    </div>
  );
}

/* ---------------- v1.20: reference layout helpers ---------------- */
// tabs on the left, the page's own buttons on the right (Import/Export, Download report, + Add)
export function TabBar({ tabs, value, onChange, actions }) {
  return <div className="tabbar"><TabsRow tabs={tabs} value={value} onChange={onChange} />{actions && <div className="actions">{actions}</div>}</div>;
}
let TabsRow = () => null;
export const setTabsImpl = (C) => { TabsRow = C; };
// list of alerts in a side card: [{ icon, title, sub, tag, tone: 'urgent' | 'soon' | 'ok' }]
export function AlertList({ rows, empty }) {
  if (!rows.length) return <p className="muted small">{empty || t('Nothing to show')}</p>;
  return <div>{rows.map((r, i) => <div key={r.key ?? i} className="alert-row"><span className="ar-ic"><Ic i={r.icon || '⚠'} size={17} /></span>
    <div><b>{r.title}</b>{r.sub ? <><br /><small className="muted">{r.sub}</small></> : null}</div>{r.tag ? <span className={`pill-${r.tone || 'ok'}`}>{r.tag}</span> : <span />}</div>)}</div>;
}
// summary box for the page banner (needs HeroSide from hero.jsx around it)
export function HealthBox({ title, value, pct: p, tag, tone = 'ok', note }) {
  return <><h4>{title}</h4><div className="hs-row">{p !== null && p !== undefined && <span className="hs-bar"><i style={{ width: `${Math.max(0, Math.min(100, p))}%` }} /></span>}<span className="hs-val">{value}</span>{tag && <span className={`hs-tag ${tone}`}>{tag}</span>}</div>{note && <small>{note}</small>}</>;
}
// small impact tiles (icon, number, label)
export function ImpactTiles({ items }) {
  return <div className="impact-tiles">{items.map((x) => <div key={x.label}><Ic i={x.icon} size={34} /><div><b>{x.value}</b><small>{x.label}</small></div></div>)}</div>;
}
