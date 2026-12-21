// Design-system components shared by every panel
import { useEffect, useState, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { t, fmt, when } from '../lib/i18n.js';
import { onLive } from '../lib/live.js';
import { exportReport } from './report.js';
import { Ic, splitIcon } from './icons.jsx';
import { setTabsImpl } from './blocks.jsx';

/* ---------------- data loading ---------------- */
// useLoad(fn, deps, { live: ['notification','listing'] }) → { data, error, loading, reload, setData }
export function useLoad(fn, deps = [], opts = {}) {
  const [s, setS] = useState({ data: null, error: null, loading: true });
  const alive = useRef(true);
  const run = useCallback(async (quiet) => {
    if (!quiet) setS((x) => ({ ...x, loading: true }));
    try { const data = await fn(); if (alive.current) setS({ data, error: null, loading: false }); }
    catch (error) { if (alive.current) setS({ data: null, error, loading: false }); }
  }, deps); // eslint-disable-line
  useEffect(() => { alive.current = true; run(); return () => { alive.current = false; }; }, [run]);
  useEffect(() => {
    if (!opts.live) return undefined;
    return onLive((e) => { if (opts.live.includes(e.type)) run(true); });
  }, [run]); // eslint-disable-line
  return { ...s, reload: () => run(true), setData: (d) => setS((x) => ({ ...x, data: typeof d === 'function' ? d(x.data) : d })) };
}

// v1.09: while something is still starting (the AI service after npm start), check again by itself
export function useRecheck(state, when, ms = 4000) {
  useEffect(() => {
    if (!when) return undefined;
    const id = setTimeout(() => state.reload(), ms);
    return () => clearTimeout(id);
  }, [state.data, when]); // eslint-disable-line
}

export function Loader({ state, children }) {
  if (state.loading && !state.data) return <div className="center-pad"><span className="spinner" aria-label={t('Loading…')} /></div>;
  if (state.error) return <Empty title={t('Could not load this page')} text={state.error.message} />;
  return children(state.data);
}

/* ---------------- basics ---------------- */
// v1.20: a leading emoji in a button label becomes its line icon
const iconKids = (children) => {
  const arr = Array.isArray(children) ? children : [children];
  const out = [...arr];
  const k = out.findIndex((c) => c !== null && c !== undefined && c !== false && c !== '');
  if (k >= 0 && typeof out[k] === 'string') {
    const s = out[k]; const m = s.match(/^(\S{1,4})(\s+)([\s\S]*)$/) || s.match(/^(\S{1,4})()()$/);
    if (m) { const [ic, rest] = splitIcon(m[3] ? s : s + ' x'); if (ic) { out[k] = <Ic key="ic" i={ic} size={16} />; if (m[3]) out.splice(k + 1, 0, ' ' + m[3]); return out; } }
  }
  return children;
};
export const Btn = ({ kind = 'ghost', size, busy, children, className = '', ...p }) => (
  <button type="button" className={`btn btn-${kind}${size ? ' btn-' + size : ''} ${className}`} disabled={busy || p.disabled} {...p}>
    {busy ? <span className="spinner sm" /> : null}{iconKids(children)}
  </button>
);
export function ExportMenu({ target, title, page = false }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState('');
  const [hasTable, setHasTable] = useState(true);
  const wrapRef = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (!wrapRef.current?.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);
  const el = () => (typeof target === 'function' ? target() : target?.current);
  const run = async (kind) => {
    setOpen(false); const node = el(); if (!node) return;
    setBusy(kind);
    try {
      const n = await exportReport(node, title, kind);
      toast(kind === 'pdf' ? t('PDF report downloaded ({n} pages)', { n }) : kind === 'xlsx' ? t('Excel file downloaded ({n} tables)', { n }) : t('Image downloaded'));
    } catch (e) { toast(e.message || t('Could not create the file'), 'err'); } finally { setBusy(''); }
  };
  return (
    <span className={`export-wrap no-print${page ? ' page-export' : ''}`} ref={wrapRef}>
      <button type="button" className="btn btn-ghost btn-sm export-btn" aria-haspopup="menu" aria-expanded={open} disabled={!!busy}
        onClick={() => { setHasTable(!!el()?.querySelector('table')); setOpen((m) => !m); }} title={page ? t('Download this page as a PDF report, image or Excel file') : t('Download this section')}>
        {busy ? <span className="spinner sm" /> : <span aria-hidden="true">⤓</span>} {page ? t('Download') : t('Export')}
      </button>
      {open && (
        <div className="export-menu" role="menu">
          <button type="button" role="menuitem" onClick={() => run('pdf')}><b>📄 {t('PDF report')}</b><small>{t('A4, branded, page numbers')}</small></button>
          <button type="button" role="menuitem" onClick={() => run('png')}><b>🖼 {t('Image (PNG)')}</b><small>{t('High-resolution picture')}</small></button>
          {hasTable && <button type="button" role="menuitem" onClick={() => run('xlsx')}><b>📊 {t('Excel (.xlsx)')}</b><small>{t('Every table on its own sheet')}</small></button>}
        </div>
      )}
    </span>
  );
}
export function Card({ title, right, icon, sub, children, className = '', ...p }) {
  const ref = useRef(null);
  // v1.20: the Export menu shows only on cards that hold a table (as in the reference designs)
  const [tbl, setTbl] = useState(false);
  useEffect(() => { const h = !!ref.current?.querySelector('table'); if (h !== tbl) setTbl(h); });
  return (
    <section ref={ref} className={`card ${className}`} {...p}>
      {(title || right) && (
        <header className="card-head">
          <h2>{icon && <span className="ch-ic" aria-hidden="true"><Ic i={icon} size={20} /></span>}<span className="ch-t">{title}{sub ? <small className="ch-sub">{sub}</small> : null}</span></h2>
          <div className="card-right">
            {right}
            {tbl && title && typeof title === 'string' && <ExportMenu target={ref} title={title} />}
          </div>
        </header>
      )}
      {children}
    </section>
  );
}
// v1.18: icon tile on the left, then label, value and note (reference design)
export const Kpi = ({ label, value, sub, tone, icon, trend }) => (
  <div className={`card kpi kx ${tone || ''}${icon ? '' : ' no-ic'}`}>
    {icon && <span className="kpi-ic" aria-hidden="true"><Ic i={icon} size={24} /></span>}
    <div className="kpi-body"><small>{label}</small><b>{value}</b>{sub ? <span className="sub">{sub}</span> : null}</div>
    {trend && trend.length > 1 && <Spark values={trend} />}
  </div>
);
// tiny trend line inside a KPI card, drawn only from real values
export function Spark({ values }) {
  const max = Math.max(...values), min = Math.min(...values), r = max - min || 1, n = values.length;
  const pts = values.map((v, i) => `${(i / (n - 1)) * 60},${22 - ((v - min) / r) * 20}`).join(' ');
  return <svg className="kpi-spark" viewBox="0 0 60 24" aria-hidden="true"><polyline points={pts} fill="none" /></svg>;
}
const TONE = { open: 'green', active: 'green', delivered: 'green', published: 'green', resolved: 'green', approved: 'green', verified: 'green', low: 'green', participating: 'green', in_stock: 'green', ready: 'green', followed: 'green',
  pending: 'amber', requested: 'amber', reserved: 'amber', new: 'amber', medium: 'amber', investigating: 'amber', draft: 'amber', link_issued: 'amber', special: 'amber',
  high: 'red', suspended: 'red', rejected: 'red', expired: 'red', cancelled: 'red', dismissed: 'red', discarded: 'red', locked: 'red', unverified: 'red', 'opted out': 'red',
  accepted: 'blue', in_progress: 'blue', solved: 'green', closed: 'grey', normal: 'grey', picked_up: 'blue', read: 'blue', used: 'blue', donated: 'blue', staff: 'blue', manager: 'green', ordered: 'blue', received: 'green', partly_received: 'amber', critical: 'red', inactive: 'grey', issued: 'blue' };
const ORG_TYPES = { restaurant: 'Restaurant', canteen: 'College / office canteen', hotel: 'Hotel', caterer: 'Caterer', vendor: 'Food vendor', ngo: 'NGO', shelter: 'Shelter', community_kitchen: 'Community kitchen', volunteer_group: 'Volunteer group', hostel_mess: 'Hostel / mess', religious_kitchen: 'Langar / temple / religious kitchen', grocery: 'Grocery / supermarket', event_venue: 'Banquet / event venue', food_bank: 'Food bank', animal_shelter: 'Animal shelter', gaushala: 'Gaushala', compost: 'Compost unit', biogas: 'Biogas plant' };
export const orgType = (k) => t(ORG_TYPES[k] || k || '');
export const Badge = ({ s, children }) => <span className={`badge b-${TONE[s] || 'grey'}`}>{children ?? t(String(s).replace(/_/g, ' '))}</span>;
export const Empty = ({ title, text, icon = '🌱', action }) => (
  <div className="empty"><div className="empty-ic" aria-hidden="true"><Ic i={icon} size={30} /></div><b>{title}</b>{text && <p>{text}</p>}{action}</div>
);
export const Stars = ({ n }) => <span className="stars" aria-label={`${n}/5`}>{n ? '★'.repeat(Math.round(n)) + '☆'.repeat(5 - Math.round(n)) : '—'}</span>;
export const Grid = ({ cols = 2, children }) => <div className={`grid g${cols}`}>{children}</div>;
export const Toolbar = ({ children }) => <div className="toolbar">{children}</div>;

/* ---------------- table ---------------- */
// select: { actions: [{ label, kind, run: async (rows) => bool }], can?: (row) => bool } adds checkboxes and a bulk-action bar
export function Table({ cols: allCols, rows, empty, rowKey = (r, i) => r.id ?? i, select, detail, detailTitle, perPage = 25 }) {
  // columns marked side: true move into the details panel when there is one
  const isSide = (c, i) => c.side || (i === allCols.length - 1 && c.label === '' && c.render);
  const cols = detail ? allCols.filter((c, i) => !isSide(c, i)) : allCols, sideCols = detail ? allCols.filter((c, i) => isSide(c, i)) : [];
  const [picked, setPicked] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  // v1.20: pages of rows and a details panel for the chosen row (reference list pages)
  const [pg, setPg] = useState(0);
  const [size, setSize] = useState(perPage);
  const [cur, setCur] = useState(null);
  useEffect(() => { setPg(0); }, [rows?.length]);
  const can = select?.can || (() => true);
  const keys = (rows || []).filter(can).map((r, i) => rowKey(r, i));
  useEffect(() => { setPicked((p) => new Set([...p].filter((k) => keys.includes(k)))); }, [rows]); // eslint-disable-line
  if (!rows?.length) return <Empty title={empty || t('Nothing here yet')} />;
  const chosen = rows.filter((r, i) => picked.has(rowKey(r, i)));
  const all = keys.length > 0 && keys.every((k) => picked.has(k));
  const toggle = (k) => setPicked((p) => { const n = new Set(p); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const pages = Math.max(1, Math.ceil(rows.length / size)), p0 = Math.min(pg, pages - 1);
  const view = rows.length > size ? rows.slice(p0 * size, p0 * size + size) : rows;
  const curRow = detail ? (rows.find((r, i) => rowKey(r, i) === cur) || view[0]) : null;
  const curKey = curRow ? rowKey(curRow, rows.indexOf(curRow)) : null;
  const pick = (e, k) => { if (!detail || e.target.closest('button, a, input, select, textarea, label')) return; setCur(k); };
  const pager = rows.length > Math.min(size, 25) || size !== perPage ? <div className="tbl-pager no-print"><span className="muted small">{t('Showing {a}–{b} of {n}', { a: p0 * size + 1, b: Math.min(rows.length, p0 * size + size), n: rows.length })}</span>
    <span className="grow" /><label className="muted small">{t('Rows per page')} <select value={size} onChange={(e) => { setSize(+e.target.value); setPg(0); }}>{[10, 25, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
    <button className="btn btn-ghost btn-sm" disabled={p0 === 0} onClick={() => setPg(p0 - 1)} aria-label={t('Previous page')}>‹</button>
    {Array.from({ length: pages }, (_, i) => i).filter((i) => i === 0 || i === pages - 1 || Math.abs(i - p0) <= 1).map((i, j, arr) => <span key={i}>{j && i - arr[j - 1] > 1 ? '… ' : ''}<button className={`btn btn-sm ${i === p0 ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setPg(i)}>{i + 1}</button></span>)}
    <button className="btn btn-ghost btn-sm" disabled={p0 >= pages - 1} onClick={() => setPg(p0 + 1)} aria-label={t('Next page')}>›</button></div> : null;
  const tableEl = (
    <>
      {select && chosen.length > 0 && (
        <div className="bulk-bar no-print" role="toolbar" aria-label={t('Selected items')}>
          <b>{t('{n} selected', { n: chosen.length })}</b>
          {select.actions.map((a) => <Btn key={a.label} size="sm" kind={a.kind} busy={busy} onClick={async () => { setBusy(true); try { if (await a.run(chosen)) setPicked(new Set()); } finally { setBusy(false); } }}>{a.label}</Btn>)}
          <Btn size="sm" kind="ghost" onClick={() => setPicked(new Set())}>{t('Clear selection')}</Btn>
        </div>
      )}
      <div className="tbl-wrap"><table>
        <thead><tr>{select && <th className="sel no-print"><input type="checkbox" aria-label={t('Select all')} checked={all} disabled={!keys.length} onChange={() => setPicked(all ? new Set() : new Set(keys))} /></th>}{cols.map((c, i) => <th key={i} className={c.num ? 'num' : ''}>{c.label}</th>)}</tr></thead>
        <tbody>{view.map((r) => { const i = rows.indexOf(r); const k = rowKey(r, i); return <tr key={k} className={`${picked.has(k) ? 'picked' : ''}${detail && k === curKey ? ' cur' : ''}${detail ? ' clickable' : ''}`} onClick={(e) => pick(e, k)}>
          {select && <td className="sel no-print">{can(r) ? <input type="checkbox" aria-label={t('Select')} checked={picked.has(k)} onChange={() => toggle(k)} /> : null}</td>}
          {cols.map((c, j) => <td key={j} className={c.num ? 'num' : ''} data-label={c.label}>{c.render ? c.render(r, i) : (r[c.key] ?? '—')}</td>)}</tr>; })}</tbody>
      </table></div>
      {pager}
    </>
  );
  if (!detail) return tableEl;
  return <div className="md-wrap"><div className="md-list">{tableEl}</div>
    <aside className="md-panel" aria-label={t('Details')}><div className="md-head"><Ic i="📄" size={18} /><b>{detailTitle ? detailTitle(curRow) : t('Details')}</b></div>{curRow ? <>{detail(curRow)}{sideCols.map((c, j) => <div key={j} className="md-side">{c.label ? <h4>{c.label}</h4> : null}{c.render(curRow, rows.indexOf(curRow))}</div>)}</> : null}</aside></div>;
}
// generic details: every plain field of the row, without ids, hashes or secrets
const HIDE = /(^id$|_id$|hash|password|token|secret|otp|totp|recovery|csrf|^lat$|^lng$|^meta$|^payload$)/i;
const DT = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/;
export const autoDetail = (r) => <KV rows={Object.entries(r).filter(([k, v]) => !HIDE.test(k) && v !== null && v !== undefined && v !== '' && typeof v !== 'object')
  .slice(0, 18).map(([k, v]) => [t(k.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())), typeof v === 'string' && DT.test(v) ? when(v) : typeof v === 'number' ? fmt(v) : String(v).length > 160 ? String(v).slice(0, 160) + '…' : t(String(v))])} />;
// key / value rows for a details panel
export const KV = ({ rows }) => <dl className="kv">{rows.filter(Boolean).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v === null || v === undefined || v === '' ? '—' : v}</dd></div>)}</dl>;

/* ---------------- forms ---------------- */
export function useForm(initial) {
  const [v, setV] = useState(initial);
  const [errors, setErrors] = useState({});
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const bind = (name, kind) => kind === 'check'
    ? { checked: !!v[name], onChange: (e) => setV((x) => ({ ...x, [name]: e.target.checked })), name }
    : { value: v[name] ?? '', onChange: (e) => setV((x) => ({ ...x, [name]: e.target.value })), name, 'aria-invalid': errors[name] ? true : undefined };
  async function submit(e, fn) {
    e?.preventDefault?.();
    setBusy(true); setErrors({}); setMsg(null);
    try { const m = await fn(v); if (m) setMsg({ ok: true, text: m }); }
    catch (err) { setMsg({ ok: false, text: err.message }); setErrors(err.details || {}); }
    finally { setBusy(false); }
  }
  return { v, setV, bind, submit, errors, msg, setMsg, busy };
}
// v1.11: `group` renders a <div role="group"> instead of a <label>, for fields that hold several inputs
// (a label wrapping checkboxes ticks the first one when its text is clicked: the "Contains nuts" bug)
export const Field = ({ label, hint, error, children, className = '', group = false }) => group
  ? <div role="group" aria-label={typeof label === 'string' ? label : undefined} className={`field ${className}`}><span>{label}{hint && <small> {hint}</small>}</span>{children}{error && <em className="field-err">{error}</em>}</div>
  : <label className={`field ${className}`}><span>{label}{hint && <small> {hint}</small>}</span>{children}{error && <em className="field-err">{error}</em>}</label>;
export const Check = ({ label, ...p }) => <label className="check"><input type="checkbox" {...p} /> <span>{label}</span></label>;
export const FormMsg = ({ msg }) => (msg ? <p className={`form-msg ${msg.ok ? 'ok' : 'err'}`} role="status">{msg.text}</p> : null);
// v1.11: password box with a show/hide (eye) button. Use it for every password field.
const EyeIcon = ({ off }) => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {off ? <><path d="M17.94 17.94A10.07 10.07 0 0 1 12 19c-7 0-11-7-11-7a18.5 18.5 0 0 1 5.06-5.94" /><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 7 11 7a18.5 18.5 0 0 1-2.16 3.19" /><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24" /><path d="M1 1l22 22" /></>
      : <><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z" /><circle cx="12" cy="12" r="3" /></>}
  </svg>
);
export const PwInput = (props) => {
  const [show, setShow] = useState(false);
  const label = show ? t('Hide password') : t('Show password');
  return (
    <span className="pw-wrap">
      <input {...props} type={show ? 'text' : 'password'} />
      <button type="button" className="pw-eye" aria-label={label} title={label} aria-pressed={show} onClick={() => setShow((s) => !s)}><EyeIcon off={show} /></button>
    </span>
  );
};

/* ---------------- toasts ---------------- */
let pushToast = () => {};
export const toast = (text, kind = 'ok', action = null) => pushToast({ text, kind, action, id: Math.random() });
export function Toasts() {
  const [list, setList] = useState([]);
  const drop = (id) => setList((l) => l.filter((y) => y.id !== id));
  useEffect(() => { pushToast = (x) => { setList((l) => [...l, x]); setTimeout(() => drop(x.id), x.action ? 7000 : 3800); }; }, []);
  return <div className="toast-wrap" aria-live="polite">{list.map((x) => <div key={x.id} className={`toast ${x.kind}`}>
    <span>{x.text}</span>{x.action && <button type="button" className="toast-act" onClick={() => { drop(x.id); x.action.run(); }}>{x.action.label}</button>}
  </div>)}</div>;
}
// Run an async action with a toast on success/failure
export async function act(fn, okText) {
  try { const r = await fn(); if (okText) toast(okText); return r ?? true; } catch (e) { toast(e.message, 'err'); return false; }
}

/* ---------------- modal / dialogs ---------------- */
export function Modal({ title, onClose, children, wide, footer }) {
  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape') onClose(); };
    addEventListener('keydown', k); return () => removeEventListener('keydown', k);
  }, [onClose]);
  return createPortal(
    <div className="modal" role="dialog" aria-modal="true" aria-label={title} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`modal-card ${wide ? 'wide' : ''}`}>
        <header className="modal-head"><h3>{title}</h3><button className="icon-btn" onClick={onClose} aria-label={t('Close')}>✕</button></header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-foot">{footer}</footer>}
      </div>
    </div>, document.body);
}
// Imperative dialog: await ask({ title, render: (v, set) => <>…</>, initial, submit }) → values | null
let openDialog = () => {};
export function DialogHost() {
  const [d, setD] = useState(null);
  useEffect(() => { openDialog = (cfg) => new Promise((resolve) => setD({ ...cfg, resolve, values: cfg.initial || {} })); }, []);
  if (!d) return null;
  const close = (val) => { d.resolve(val); setD(null); };
  const set = (k, val) => setD((x) => ({ ...x, values: { ...x.values, [k]: val } }));
  return (
    <Modal title={d.title} onClose={() => close(null)} wide={d.wide}
      footer={d.info ? <Btn kind="primary" onClick={() => close(null)}>{t('OK')}</Btn> : <><Btn onClick={() => close(null)}>{t('Cancel')}</Btn><Btn kind={d.danger ? 'danger' : 'primary'} onClick={() => { if (d.validate) { const err = d.validate(d.values); if (err) { setD((x) => ({ ...x, err })); return; } } close(d.values); }}>{d.submit || t('Save')}</Btn></>}>
      {d.text && <p className="muted">{d.text}</p>}
      {d.render?.(d.values, set)}
      {d.err && <p className="form-msg err">{d.err}</p>}
    </Modal>
  );
}
export const ask = (cfg) => openDialog(cfg);
export const confirmAsk = (title, text, submit, danger = true) => openDialog({ title, text, submit, danger }).then((v) => v !== null);

/* ---------------- charts (SVG) ---------------- */
const COLORS = ['var(--brand)', 'var(--c-blue)', 'var(--c-amber)', 'var(--c-red)', 'var(--c-violet)'];
// Axis maximum = 4 round steps (1, 2, 2.5, 5 or 10 × 10^k), so grid labels read 0, 25, 50, 75, 100 — never 23, 45, 68.
const niceMax = (v) => { if (v <= 0) return 4; const raw = (v * 1.1) / 4; const p = 10 ** Math.floor(Math.log10(raw)); const f = raw / p; const step = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10; return step * p * 4; };
export function LineChart({ labels, series, height = 240, yFmt = (v) => fmt(v) }) {
  const all = series.flatMap((s) => [...s.values, ...(s.band || []).flat()]).filter((x) => x !== null && x !== undefined && !Number.isNaN(x));
  if (!labels.length || !all.length) return <Empty title={t('No data yet')} icon="📈" />;
  const W = 760, H = height, L = 48, R = 12, T = 12, B = 26, max = niceMax(Math.max(...all)), n = labels.length;
  const x = (i) => L + (n === 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (n - 1));
  const y = (v) => T + (H - T - B) * (1 - v / max);
  const every = Math.ceil(n / 8);
  return (
    <figure className="chart-fig">
      <svg className="chart" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img">
        {[0, 0.25, 0.5, 0.75, 1].map((k) => <g key={k} className="grid"><line x1={L} x2={W - R} y1={y(max * k)} y2={y(max * k)} /><text x={L - 8} y={y(max * k) + 4} textAnchor="end">{yFmt(max * k)}</text></g>)}
        {labels.map((l, i) => (i % every === 0 || (i === n - 1 && (n - 1) % every >= every * 0.6)) && <text key={i} x={x(i)} y={H - 6} textAnchor={i === n - 1 && n > 1 ? 'end' : 'middle'}>{l}</text>)}
        {series.map((s, si) => {
          const c = s.color || COLORS[si % COLORS.length];
          const pts = s.values.map((v, i) => (v === null || v === undefined ? null : [x(i), y(v)])).filter(Boolean);
          const d = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
          return (
            <g key={si}>
              {s.band && <polygon className="band" fill={c} points={[...s.band.map((b, i) => `${x(i)},${y(b[1])}`), ...s.band.map((b, i) => `${x(i)},${y(b[0])}`).reverse()].join(' ')} />}
              {si === 0 && !s.dash && pts.length > 1 && <path className="area" fill={c} d={`${d} L${pts[pts.length - 1][0].toFixed(1)} ${y(0)} L${pts[0][0].toFixed(1)} ${y(0)} Z`} />}
              <path className="series" stroke={c} strokeDasharray={s.dash ? '5 5' : undefined} d={d} pathLength="1" />
              {n <= 31 && s.values.map((v, i) => (v === null || v === undefined ? null : <circle key={i} cx={x(i)} cy={y(v)} r="3" fill={c}><title>{`${labels[i]}: ${yFmt(v)} ${s.name}`}</title></circle>))}
            </g>
          );
        })}
        {(() => { const s0 = series[0]; if (!s0) return null; let li = -1; s0.values.forEach((v, i) => { if (v !== null && v !== undefined) li = i; }); if (li < 0) return null; const tx = Math.min(x(li), W - R - 40);
          return <g className="last-bubble"><rect x={tx - 34} y={y(s0.values[li]) - 30} width="68" height="20" rx="6" /><text x={tx} y={y(s0.values[li]) - 16} textAnchor="middle">{yFmt(s0.values[li])}</text></g>; })()}
      </svg>
      {series.length > 1 && <figcaption className="legend">{series.map((s, i) => <span key={i}><i style={{ background: s.color || COLORS[i % COLORS.length] }} />{s.name}</span>)}</figcaption>}
    </figure>
  );
}
export function BarChart({ labels, values, name = '', color = 'var(--brand)', height = 220, yFmt = (v) => fmt(v) }) {
  if (!labels.length) return <Empty title={t('No data yet')} icon="📊" />;
  const W = 760, H = height, L = 48, R = 8, T = 12, B = 26, max = niceMax(Math.max(...values, 0)), n = labels.length, bw = (W - L - R) / n;
  const y = (v) => T + (H - T - B) * (1 - v / max);
  const every = Math.ceil(n / 10);
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img">
      {[0, 0.5, 1].map((k) => <g key={k} className="grid"><line x1={L} x2={W - R} y1={y(max * k)} y2={y(max * k)} /><text x={L - 8} y={y(max * k) + 4} textAnchor="end">{yFmt(max * k)}</text></g>)}
      {values.map((v, i) => <rect key={i} className="bar" style={{ animationDelay: `${i * 25}ms` }} x={L + i * bw + bw * 0.18} y={y(v)} width={bw * 0.64} height={Math.max(0, H - B - y(v))} rx="4" fill={color}><title>{`${labels[i]}: ${yFmt(v)} ${name}`}</title></rect>)}
      {labels.map((l, i) => (i % every === 0) && <text key={i} x={L + i * bw + bw / 2} y={H - 6} textAnchor="middle">{l}</text>)}
    </svg>
  );
}

/* ---------------- misc ---------------- */
export function Tabs({ tabs, value, onChange }) {
  // v1.20: "📦 Stock (3)" → line icon, label and a count badge
  const parts = (l) => { const [ic, rest] = splitIcon(l); const m = typeof rest === 'string' ? rest.match(/^(.*?)\s*\((\d+)\)$/) : null; return [ic, m ? m[1] : rest, m ? m[2] : null]; };
  return <div className="tabs-row" role="tablist">{tabs.map(([k, l]) => { const [ic, txt, n] = parts(l); return <button key={k} role="tab" aria-selected={value === k} className={value === k ? 'on' : ''} onClick={() => onChange(k)}>{ic && <Ic i={ic} size={17} />}<span>{txt}</span>{n !== null && <em className="tab-n">{n}</em>}</button>; })}</div>;
}
export const ScoreBar = ({ value }) => <div className="score"><span className="bar"><i style={{ width: `${value}%` }} /></span><b>{value}</b></div>;
export const geolocate = () => new Promise((resolve, reject) => {
  if (!navigator.geolocation) return reject(new Error(t('Location is not available in this browser')));
  navigator.geolocation.getCurrentPosition((p) => resolve({ lat: +p.coords.latitude.toFixed(5), lng: +p.coords.longitude.toFixed(5) }), () => reject(new Error(t('Could not get your location'))), { enableHighAccuracy: true, timeout: 10000 });
});

/* shared panel pieces: a summary strip above a list, and a tally helper */
export const tallyItems = (rows, key) => Object.entries(rows.reduce((a, r) => ({ ...a, [r[key]]: (a[r[key]] || 0) + 1 }), {})).map(([kk, n]) => [t(kk), n]);
// v1.18: summary strips are drawn as KPI cards (reference layout); up to 6 per row
export function SumStrip({ items }) {
  const n = Math.min(6, Math.max(2, items.length));
  // v1.20: every summary card gets an icon (4th item, or one by position)
  const POS = ['📋', '⏳', '✅', '✖', '📊', '📅'];
  return <div className={`grid g${n} sum-kpis`}>{items.map(([l, v, tone, ic], i) => <Kpi key={l} icon={ic || POS[i % POS.length]} label={l} value={v} tone={tone === 'warn' || tone === 'bad' ? 'warn' : ''} />)}</div>;
}
setTabsImpl(Tabs);
