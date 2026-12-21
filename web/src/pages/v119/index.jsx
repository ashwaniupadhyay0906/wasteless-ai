// v1.19: the remaining features from the panel briefs, as blocks the existing pages include.
import { useState, useEffect, useRef } from 'react';
import { api, openFile, downloadCSV } from '../../lib/api.js';
import { t, tr, fmt, when, day } from '../../lib/i18n.js';
import { qrSvg } from '../../lib/qr.js';
import { useLoad, Loader, Card, Kpi, Badge, Table, Btn, Grid, Field, Check, Tabs, Empty, act, ask, toast, confirmAsk, useForm, FormMsg } from '../../ui/kit.jsx';
import { Donut, RankBars } from '../../ui/blocks.jsx';

const localDT = (h) => { const d = new Date(Date.now() + h * 36e5); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
const isManager = (ctx) => ctx.user.org_role !== 'staff';
const money = (v, cur = '₹') => (v === null || v === undefined ? '—' : `${cur}${fmt(v, 2)}`);
const fileData = (file) => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1]); fr.onerror = () => rej(new Error(t('Could not read the file'))); fr.readAsDataURL(file); });
const MOVE_LABEL = { received: 'Received', used: 'Used', donated: 'Donated', discarded: 'Discarded', adjusted: 'Adjusted', restored: 'Back in stock' };

/* ================================================================ inventory */
export function useStockSummary() { return useLoad(() => api('/api/provider/stock-summary').catch(() => null)); }

export function Suppliers({ ctx, onChange }) {
  const st = useLoad(() => api('/api/provider/suppliers'));
  const f = useForm({ name: '', contact: '', phone: '', email: '', categories: '', lead_days: 1 });
  const edit = async (s) => {
    const d = await ask({ title: t('Edit supplier'), submit: t('Save'), initial: { ...s }, render: (v, set) => <Grid cols={2}>
      {[['name', 'Name'], ['contact', 'Contact person'], ['phone', 'Phone'], ['email', 'Email'], ['categories', 'What they supply']].map(([k, l]) => <Field key={k} label={t(l)}><input value={v[k] || ''} onChange={(e) => set(k, e.target.value)} /></Field>)}
      <Field label={t('Delivery time (days)')}><input type="number" min="0" max="60" value={v.lead_days} onChange={(e) => set('lead_days', e.target.value)} /></Field></Grid> });
    if (d && await act(() => api(`/api/provider/suppliers/${s.id}`, { method: 'PATCH', body: { ...d, lead_days: +d.lead_days, email: d.email || undefined } }), t('Saved'))) { st.reload(); onChange?.(); }
  };
  return <Loader state={st}>{({ suppliers }) => <Grid cols={3}>
    {isManager(ctx) && <Card icon="🏪" title={t('Add a supplier')}>
      <form className="form" onSubmit={(e) => f.submit(e, async (v) => { await api('/api/provider/suppliers', { method: 'POST', body: { ...v, lead_days: +v.lead_days, email: v.email || undefined } }); st.reload(); onChange?.(); f.setV({ name: '', contact: '', phone: '', email: '', categories: '', lead_days: 1 }); return t('Supplier added'); })}>
        <Field label={t('Name')}><input required minLength={2} maxLength={80} {...f.bind('name')} /></Field>
        <Field label={t('Contact person')}><input maxLength={80} {...f.bind('contact')} /></Field>
        <Grid cols={2}><Field label={t('Phone')}><input type="tel" maxLength={20} {...f.bind('phone')} /></Field><Field label={t('Delivery time (days)')}><input type="number" min="0" max="60" {...f.bind('lead_days')} /></Field></Grid>
        <Field label={t('Email')}><input type="email" {...f.bind('email')} /></Field>
        <Field label={t('What they supply')}><input maxLength={120} placeholder={t('Vegetables, dairy, grains…')} {...f.bind('categories')} /></Field>
        <FormMsg msg={f.msg} /><div><Btn kind="primary" type="submit" busy={f.busy}>{t('Add supplier')}</Btn></div>
      </form></Card>}
    <Card icon="📇" className={isManager(ctx) ? 'span2' : 'span3'} title={t('Suppliers')} right={<span className="muted small">{t('{n} active', { n: suppliers.filter((s) => s.active).length })}</span>}>
      <Table rows={suppliers} empty={t('No suppliers added yet')} cols={[
        { label: t('Supplier'), render: (s) => <><b>{s.name}</b><br /><small className="muted">{s.categories || '—'}</small></> },
        { label: t('Contact'), render: (s) => <>{s.contact || '—'}{s.phone ? <><br /><a href={`tel:${s.phone}`}>{s.phone}</a></> : null}</> },
        { label: t('Delivery time'), render: (s) => t('{n} day(s)', { n: s.lead_days }) },
        { label: t('Orders'), num: true, key: 'orders' }, { label: t('Batches'), num: true, key: 'batches' },
        { label: t('Status'), render: (s) => <Badge s={s.active ? 'active' : 'inactive'} /> },
        { label: '', render: (s) => (isManager(ctx) ? <div className="actions"><Btn size="sm" onClick={() => edit(s)}>{t('Edit')}</Btn>
          <Btn size="sm" onClick={() => act(async () => { await api(`/api/provider/suppliers/${s.id}`, { method: 'PATCH', body: { active: !s.active } }); st.reload(); onChange?.(); })}>{t(s.active ? 'Deactivate' : 'Activate')}</Btn></div> : null) }]} />
    </Card>
  </Grid>}</Loader>;
}

const PO_STATUS = { draft: 'Draft', ordered: 'Ordered', partly_received: 'Partly received', received: 'Received', cancelled: 'Cancelled' };
export function PurchaseOrders({ ctx, onChange }) {
  const st = useLoad(async () => { const [o, s] = await Promise.all([api('/api/provider/purchase-orders'), api('/api/provider/suppliers')]); return { orders: o.orders, suppliers: s.suppliers.filter((x) => x.active) }; });
  const [lines, setLines] = useState([{ name: '', quantity: '', unit: 'kg', unit_price: '' }]);
  const [head, setHead] = useState({ supplier_id: '', expected_on: '', note: '' });
  const [busy, setBusy] = useState(false);
  const setLine = (i, p) => setLines((l) => l.map((x, k) => (k === i ? { ...x, ...p } : x)));
  const total = lines.reduce((a, l) => a + (+l.quantity || 0) * (+l.unit_price || 0), 0);
  async function create(status) {
    const items = lines.filter((l) => l.name.trim() && +l.quantity > 0).map((l) => ({ name: l.name.trim(), quantity: +l.quantity, unit: l.unit, unit_price: l.unit_price === '' ? undefined : +l.unit_price }));
    if (!items.length) { toast(t('Add at least one item to the order'), 'err'); return; }
    setBusy(true);
    const ok = await act(() => api('/api/provider/purchase-orders', { method: 'POST', body: { ...head, supplier_id: head.supplier_id ? +head.supplier_id : undefined, expected_on: head.expected_on || undefined, note: head.note || undefined, status, items } }), t(status === 'ordered' ? 'Order placed' : 'Draft saved'));
    setBusy(false);
    if (ok) { setLines([{ name: '', quantity: '', unit: 'kg', unit_price: '' }]); setHead({ supplier_id: '', expected_on: '', note: '' }); st.reload(); }
  }
  async function receive(o) {
    const open = o.items.filter((i) => i.received_qty < i.quantity);
    const init = Object.fromEntries(open.flatMap((i) => [[`q${i.id}`, String(+(i.quantity - i.received_qty).toFixed(3))], [`e${i.id}`, localDT(24 * 7)], [`b${i.id}`, ''], [`l${i.id}`, '']]));
    const d = await ask({ title: t('Receive order #{n}', { n: o.id }), submit: t('Add to stock'), wide: true, initial: init,
      text: t('Enter what really arrived. Each line becomes a stock batch with its own expiry. Leave the quantity empty for items that did not come.'),
      render: (v, set) => <div className="stack">{open.map((i) => <div key={i.id} className="po-recv"><b>{i.name}</b> <small className="muted">{t('ordered {q} {u}, received {r}', { q: fmt(i.quantity, 2), u: t(i.unit), r: fmt(i.received_qty, 2) })}</small>
        <Grid cols={4}><Field label={t('Quantity')}><input type="number" min="0" step="any" value={v[`q${i.id}`]} onChange={(e) => set(`q${i.id}`, e.target.value)} /></Field>
          <Field label={t('Expires at')}><input type="datetime-local" value={v[`e${i.id}`]} onChange={(e) => set(`e${i.id}`, e.target.value)} /></Field>
          <Field label={t('Batch no.')}><input maxLength={40} value={v[`b${i.id}`]} onChange={(e) => set(`b${i.id}`, e.target.value)} /></Field>
          <Field label={t('Storage place')}><input maxLength={60} placeholder={t('Cold room, rack 2…')} value={v[`l${i.id}`]} onChange={(e) => set(`l${i.id}`, e.target.value)} /></Field></Grid></div>)}</div> });
    if (!d) return;
    const body = { lines: open.filter((i) => +d[`q${i.id}`] > 0).map((i) => ({ item_id: i.id, quantity: +d[`q${i.id}`], expiry_at: new Date(d[`e${i.id}`]).toISOString(), batch_no: d[`b${i.id}`] || undefined, location: d[`l${i.id}`] || undefined })) };
    if (await act(() => api(`/api/provider/purchase-orders/${o.id}/receive`, { method: 'POST', body }), t('Added to stock'))) { st.reload(); onChange?.(); }
  }
  const setStatus = async (o, status) => { if (status === 'cancelled' && !(await confirmAsk(t('Cancel this order?'), t('The supplier is not told automatically. Call them too.'), t('Cancel order')))) return; if (await act(() => api(`/api/provider/purchase-orders/${o.id}`, { method: 'PATCH', body: { status } }), t('Saved'))) st.reload(); };
  return <Loader state={st}>{({ orders, suppliers }) => {
    const n = (k) => orders.filter((o) => o.status === k).length;
    return <>
      <Grid cols={4}>
        <Kpi icon="📝" label={t('Draft orders')} value={fmt(n('draft'))} sub={t('not sent yet')} />
        <Kpi icon="🚚" label={t('Waiting for delivery')} value={fmt(n('ordered') + n('partly_received'))} sub={t('ordered from suppliers')} />
        <Kpi icon="✅" label={t('Received')} value={fmt(n('received'))} sub={t('all time')} />
        <Kpi icon="💰" label={t('Value of open orders')} value={money(orders.filter((o) => ['ordered', 'partly_received'].includes(o.status)).reduce((a, o) => a + o.total, 0))} sub={t('from the prices you entered')} />
      </Grid>
      {isManager(ctx) && <Card icon="🧾" title={t('New purchase order')}>
        <Grid cols={3}><Field label={t('Supplier')}><select value={head.supplier_id} onChange={(e) => setHead({ ...head, supplier_id: e.target.value })}><option value="">{t('Not chosen')}</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
          <Field label={t('Expected delivery')}><input type="date" value={head.expected_on} onChange={(e) => setHead({ ...head, expected_on: e.target.value })} /></Field>
          <Field label={t('Note')}><input maxLength={300} value={head.note} onChange={(e) => setHead({ ...head, note: e.target.value })} /></Field></Grid>
        <div className="po-lines">{lines.map((l, i) => <div key={i} className="toolbar">
          <input aria-label={t('Item')} placeholder={t('Item')} value={l.name} onChange={(e) => setLine(i, { name: e.target.value })} />
          <input aria-label={t('Quantity')} placeholder={t('Quantity')} type="number" min="0" step="any" value={l.quantity} onChange={(e) => setLine(i, { quantity: e.target.value })} />
          <select aria-label={t('Unit')} value={l.unit} onChange={(e) => setLine(i, { unit: e.target.value })}>{['kg', 'litres', 'pieces', 'packets'].map((u) => <option key={u} value={u}>{t(u)}</option>)}</select>
          <input aria-label={t('Price per unit (₹)')} placeholder={t('Price per unit (₹)')} type="number" min="0" step="any" value={l.unit_price} onChange={(e) => setLine(i, { unit_price: e.target.value })} />
          <Btn size="sm" aria-label={t('Remove')} onClick={() => setLines(lines.length > 1 ? lines.filter((_, k) => k !== i) : lines)}>✕</Btn></div>)}</div>
        <div className="actions"><Btn size="sm" onClick={() => setLines([...lines, { name: '', quantity: '', unit: 'kg', unit_price: '' }])}>+ {t('Add a line')}</Btn><span className="muted small">{t('Total')}: <b>{money(total)}</b></span>
          <span className="grow" /><Btn busy={busy} onClick={() => create('draft')}>{t('Save draft')}</Btn><Btn kind="primary" busy={busy} onClick={() => create('ordered')}>{t('Place order')}</Btn></div>
      </Card>}
      <Card icon="📦" title={t('Purchase orders')}>
        <Table rows={orders} empty={t('No purchase orders yet')} cols={[
          { label: t('Order'), render: (o) => <><b>#{o.id}</b><br /><small className="muted">{when(o.created_at)}</small></> },
          { label: t('Supplier'), render: (o) => o.supplier_name || '—' },
          { label: t('Items'), render: (o) => o.items.map((i) => <div key={i.id} className="small">{i.name} · {fmt(i.received_qty, 2)}/{fmt(i.quantity, 2)} {t(i.unit)}</div>) },
          { label: t('Total'), num: true, render: (o) => money(o.total) },
          { label: t('Expected'), render: (o) => (o.expected_on ? day(o.expected_on) : '—') },
          { label: t('Status'), render: (o) => <Badge s={o.status}>{t(PO_STATUS[o.status])}</Badge> },
          { label: '', render: (o) => (isManager(ctx) ? <div className="actions">
            {o.status === 'draft' && <Btn size="sm" kind="primary" onClick={() => setStatus(o, 'ordered')}>{t('Place order')}</Btn>}
            {['ordered', 'partly_received'].includes(o.status) && <Btn size="sm" kind="primary" onClick={() => receive(o)}>{t('Receive')}</Btn>}
            {['draft', 'ordered'].includes(o.status) && <Btn size="sm" kind="danger" onClick={() => setStatus(o, 'cancelled')}>{t('Cancel')}</Btn>}</div> : null) }]} />
      </Card>
    </>;
  }}</Loader>;
}

export function StockLedger() {
  const st = useLoad(() => api('/api/provider/stock-moves'));
  const [k, setK] = useState('');
  return <Loader state={st}>{({ moves }) => { const rows = moves.filter((m) => !k || m.kind === k);
    return <Card icon="📒" title={t('Stock movements')} right={<><select value={k} onChange={(e) => setK(e.target.value)} aria-label={t('Type')}><option value="">{t('All movements')}</option>{Object.entries(MOVE_LABEL).map(([a, b]) => <option key={a} value={a}>{t(b)}</option>)}</select>
      <Btn size="sm" onClick={() => downloadCSV('stock-movements', rows.map((m) => ({ when: m.created_at, item: m.item_name, movement: m.kind, qty: m.qty, unit: m.unit, balance: m.balance ?? '', reason: m.reason || '', by: m.user_name || '' }))) || toast(t('Nothing to download'), 'warn')}>⬇ CSV</Btn></>}>
      <p className="muted small">{t('Every change to stock is written here and never edited. Movements before v1.19 were not recorded.')}</p>
      <Table rows={rows} empty={t('No stock movements yet')} cols={[{ label: t('When'), render: (m) => when(m.created_at) }, { label: t('Item'), render: (m) => <b>{m.item_name}</b> },
        { label: t('Movement'), render: (m) => <Badge s={m.kind === 'received' || m.kind === 'restored' ? 'active' : m.kind === 'discarded' ? 'rejected' : m.kind === 'donated' ? 'donated' : 'used'}>{t(MOVE_LABEL[m.kind] || m.kind)}</Badge> },
        { label: t('Change'), num: true, render: (m) => <span className={m.qty < 0 ? 'warn-txt' : ''}>{m.qty > 0 ? '+' : ''}{fmt(m.qty, 3)} {t(m.unit)}</span> },
        { label: t('Left in batch'), num: true, render: (m) => (m.balance === null ? '—' : `${fmt(m.balance, 3)} ${t(m.unit)}`) },
        { label: t('Reason'), render: (m) => <small>{m.reason ? tr(m.reason) : '—'}</small> }, { label: t('By'), render: (m) => m.user_name || '—' }]} />
    </Card>; }}</Loader>;
}

export function StockValueCard({ sum }) {
  if (!sum) return null;
  return <Card icon="💰" title={t('Stock value')} right={<span className="muted small">{t('usable stock × your purchase price')}</span>}>
    <b className="big-num">{money(sum.value)}</b>
    {sum.unpriced_items > 0 && <p className="muted small">{t('{n} item(s) have no price, so they are not counted.', { n: sum.unpriced_items })}</p>}
    {sum.low_stock.length ? <><h4>{t('Below minimum level')}</h4><RankBars rows={sum.low_stock.map((x) => [x.name, x.qty])} color="var(--c-red)" format={(v) => fmt(v, 2)} /></> : <p className="muted small">{t('No item is below its minimum level.')}</p>}
  </Card>;
}

/* ================================================================ containers */
const BOX_STATUS = { home: 'At kitchen', out: 'With partner', cleaning: 'In cleaning', damaged: 'Damaged', lost: 'Lost', retired: 'Retired' };
const BOX_TONE = { home: 'active', out: 'accepted', cleaning: 'pending', damaged: 'rejected', lost: 'rejected', retired: 'closed' };
export const BoxBadge = ({ s }) => <Badge s={BOX_TONE[s] || 'closed'}>{t(BOX_STATUS[s] || s)}</Badge>;

export function boxQrLabel(c) { return `WLC:${c.code}`; }
export async function printBoxLabels(list) {
  const w = window.open('', '_blank', 'width=800,height=900'); if (!w) { toast(t('Allow pop-ups to print labels'), 'err'); return; }
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  w.document.write(`<!doctype html><title>${esc(t('Container labels'))}</title><style>body{font:14px system-ui;margin:16px}.g{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}.l{border:1px dashed #999;padding:8px;text-align:center}.l svg{width:110px;height:110px}b{display:block;font-size:18px}</style><div class="g">${list.map((c) => `<div class="l">${qrSvg(boxQrLabel(c), { margin: 1 })}<b>${esc(c.code)}</b><small>${esc(c.kind)}</small></div>`).join('')}</div><script>setTimeout(()=>print(),300)</script>`);
  w.document.close();
}

// QR scan with the camera where the browser supports it (BarcodeDetector); typing the code always works
export function ScanBox({ onFound }) {
  const [code, setCode] = useState('');
  const [cam, setCam] = useState(false);
  const vid = useRef(null);
  useEffect(() => {
    if (!cam) return undefined;
    let stream, stop = false;
    (async () => {
      try {
        // eslint-disable-next-line no-undef
        const det = new BarcodeDetector({ formats: ['qr_code'] });
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        vid.current.srcObject = stream; await vid.current.play();
        while (!stop) {
          const r = await det.detect(vid.current).catch(() => []);
          if (r[0]?.rawValue) { setCam(false); look(r[0].rawValue); break; }
          await new Promise((x) => setTimeout(x, 300));
        }
      } catch (e) { toast(t('Camera could not start. Type the code instead.'), 'err'); setCam(false); }
    })();
    return () => { stop = true; stream?.getTracks().forEach((x) => x.stop()); };
  }, [cam]);
  async function look(c) { const r = await act(() => api(`/api/containers/lookup?code=${encodeURIComponent(c)}`)); if (r) onFound(r); }
  const canCam = typeof window !== 'undefined' && 'BarcodeDetector' in window && !!navigator.mediaDevices;
  return <div className="stack">
    <form className="toolbar" onSubmit={(e) => { e.preventDefault(); if (code.trim()) look(code.trim()); }}>
      <input aria-label={t('Container code')} placeholder={t('Type the code, e.g. C001')} value={code} onChange={(e) => setCode(e.target.value)} maxLength={24} />
      <Btn kind="primary" type="submit">{t('Find')}</Btn>
      {canCam && <Btn onClick={() => setCam(!cam)}>📷 {t(cam ? 'Stop camera' : 'Scan QR')}</Btn>}
    </form>
    {!canCam && <small className="muted">{t('This browser cannot read QR codes with the camera. Type the code printed under the QR.')}</small>}
    {cam && <video ref={vid} className="scan-video" muted playsInline />}
  </div>;
}

export async function boxAction(c, action, partners, done) {
  let body = { action };
  if (action === 'issue') {
    const d = await ask({ title: t('Issue {code}', { code: c.code }), submit: t('Issue'), initial: { partner_org_id: partners[0]?.id || '', expected_back: new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10), note: '' },
      render: (v, set) => <><Field label={t('Partner')}><select value={v.partner_org_id} onChange={(e) => set('partner_org_id', e.target.value)}>{partners.length ? partners.map((p) => <option key={p.id} value={p.id}>{p.name}</option>) : <option value="">{t('No partner has collected from you yet')}</option>}</select></Field>
        <Field label={t('Expected back by')}><input type="date" value={v.expected_back} onChange={(e) => set('expected_back', e.target.value)} /></Field>
        <Field label={t('Note')}><input maxLength={200} value={v.note} onChange={(e) => set('note', e.target.value)} /></Field></> });
    if (!d) return; body = { ...body, partner_org_id: +d.partner_org_id, expected_back: d.expected_back, note: d.note || undefined };
  } else if (action === 'return') {
    const d = await ask({ title: t('Return {code}', { code: c.code }), submit: t('Save'), initial: { condition: 'needs_cleaning', note: '' },
      render: (v, set) => <><Field label={t('Condition')}><select value={v.condition} onChange={(e) => set('condition', e.target.value)}><option value="needs_cleaning">{t('Needs cleaning')}</option><option value="good">{t('Clean and good')}</option><option value="damaged">{t('Damaged')}</option></select></Field>
        <Field label={t('Note')}><input maxLength={200} value={v.note} onChange={(e) => set('note', e.target.value)} /></Field></> });
    if (!d) return; body = { ...body, condition: d.condition, note: d.note || undefined };
  } else if (['damaged', 'lost', 'retire'].includes(action)) {
    const d = await ask({ title: t({ damaged: 'Mark {code} as damaged', lost: 'Mark {code} as lost', retire: 'Retire {code}' }[action], { code: c.code }), submit: t('Save'), danger: true, initial: { note: '' },
      render: (v, set) => <Field label={t('What happened?')}><input maxLength={200} value={v.note} onChange={(e) => set('note', e.target.value)} /></Field> });
    if (!d) return; body = { ...body, note: d.note || undefined };
  }
  if (await act(() => api(`/api/containers/${c.id}/action`, { method: 'POST', body }), t('Saved'))) done();
}

export function BoxActions({ c, partners, done, own = true }) {
  if (!own) return c.status === 'out' ? <Btn size="sm" kind="primary" onClick={() => boxAction(c, 'return', partners, done)}>{t('Return')}</Btn> : null;
  return <div className="actions nowrap">
    {c.status === 'home' && <Btn size="sm" kind="primary" onClick={() => boxAction(c, 'issue', partners, done)}>{t('Issue')}</Btn>}
    {c.status === 'out' && <Btn size="sm" onClick={() => boxAction(c, 'return', partners, done)}>{t('Returned')}</Btn>}
    {c.status === 'out' && <Btn size="sm" title={t('Send a return reminder to the NGO')} onClick={() => act(() => api(`/api/containers/${c.id}/remind`, { method: 'POST' }), t('Reminder sent'))}>🔔</Btn>}
    {c.status === 'cleaning' && <Btn size="sm" kind="primary" onClick={() => boxAction(c, 'cleaned', partners, done)}>{t('Cleaned')}</Btn>}
    {c.status === 'lost' && <Btn size="sm" onClick={() => boxAction(c, 'found', partners, done)}>{t('Found')}</Btn>}
    {['home', 'cleaning', 'out'].includes(c.status) && <Btn size="sm" onClick={() => boxAction(c, 'damaged', partners, done)}>{t('Damaged')}</Btn>}
    {['out', 'home', 'cleaning'].includes(c.status) && <Btn size="sm" kind="danger" onClick={() => boxAction(c, 'lost', partners, done)}>{t('Lost')}</Btn>}
    {['damaged', 'lost'].includes(c.status) && <Btn size="sm" kind="danger" onClick={() => boxAction(c, 'retire', partners, done)}>{t('Retire')}</Btn>}
  </div>;
}

export function BoxMoves() {
  const st = useLoad(() => api('/api/containers/moves'));
  return <Loader state={st}>{({ moves }) => <Card icon="📒" title={t('Container history')} right={<Btn size="sm" onClick={() => downloadCSV('container-history', moves.map((m) => ({ when: m.created_at, code: m.code, action: m.action, partner: m.partner_name || '', condition: m.condition || '', note: m.note || '', by: m.user_name || '' }))) || toast(t('Nothing to download'), 'warn')}>⬇ CSV</Btn>}>
    <Table rows={moves} empty={t('No container movements yet')} cols={[{ label: t('When'), render: (m) => when(m.created_at) }, { label: t('Code'), render: (m) => <b className="mono">{m.code}</b> },
      { label: t('What happened'), render: (m) => t({ added: 'Added', issued: 'Issued', returned: 'Returned', cleaned: 'Cleaned', lost: 'Lost', damaged: 'Damaged', found: 'Found', retired: 'Retired' }[m.action] || m.action) },
      { label: t('Partner'), render: (m) => m.partner_name || '—' }, { label: t('Condition'), render: (m) => (m.condition ? t(m.condition.replace('_', ' ')) : '—') },
      { label: t('Note'), render: (m) => <small>{m.note || '—'}</small> }, { label: t('By'), render: (m) => m.user_name || '—' }]} />
  </Card>}</Loader>;
}

/* ================================================================ recalls */
export const SEVERITY = { low: 'Low', medium: 'Medium', high: 'High', critical: 'Critical' };
const SEV_TONE = { low: 'low', medium: 'medium', high: 'high', critical: 'high' };
export const SevBadge = ({ s }) => <Badge s={SEV_TONE[s] || 'high'}>{t(SEVERITY[s] || s)}</Badge>;
export const RecallStatus = ({ s }) => <Badge s={s === 'closed' ? 'closed' : s === 'investigating' ? 'investigating' : 'high'}>{t({ active: 'Active', investigating: 'Investigating', closed: 'Closed' }[s] || s)}</Badge>;

export function RecallFiles({ r, canAdd }) {
  const st = useLoad(() => api(`/api/recalls/${r.id}/files`));
  const inp = useRef(null);
  async function up(file) {
    if (!file) return;
    if (file.size > 3 * 1024 * 1024) { toast(t('File is larger than 3 MB'), 'err'); return; }
    const data = await fileData(file);
    if (await act(() => api(`/api/provider/recalls/${r.id}/files`, { method: 'POST', body: { filename: file.name, data, label: file.name.slice(0, 80) } }), t('File added'))) st.reload();
  }
  return <Loader state={st}>{({ files }) => <div className="stack">
    {files.length ? files.map((f) => <div key={f.id} className="small"><button className="as-link" onClick={() => act(() => openFile(`/api/recalls/${r.id}/files/${f.id}`))}>📎 {f.filename}</button> <span className="muted">· {when(f.created_at)}</span></div>) : <small className="muted">{t('No evidence files')}</small>}
    {canAdd && r.status !== 'closed' && <><input ref={inp} type="file" hidden accept="image/png,image/jpeg,image/webp,application/pdf" onChange={(e) => up(e.target.files[0])} /><Btn size="sm" onClick={() => inp.current.click()}>📎 {t('Add evidence')}</Btn></>}
  </div>}</Loader>;
}

export async function recallUpdate(r, done) {
  const d = await ask({ title: t('Update recall'), submit: t('Save'), initial: { severity: r.severity || 'high', status: r.status || 'active', note: '' }, wide: true,
    render: (v, set) => <><Grid cols={2}><Field label={t('Severity')}><select value={v.severity} onChange={(e) => set('severity', e.target.value)}>{Object.entries(SEVERITY).map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></Field>
      <Field label={t('Status')}><select value={v.status} onChange={(e) => set('status', e.target.value)}><option value="active">{t('Active')}</option><option value="investigating">{t('Investigating')}</option><option value="closed">{t('Closed')}</option></select></Field></Grid>
      {v.status === 'closed' && <Field label={t('Closing note')} hint={t('What was found and what was done. Partners are told.')}><textarea rows={3} maxLength={500} value={v.note} onChange={(e) => set('note', e.target.value)} /></Field>}</>,
    validate: (v) => (v.status === 'closed' && v.note.trim().length < 5 ? t('Write a closing note: what was found and what was done') : null) });
  if (d && await act(() => api(`/api/provider/recalls/${r.id}`, { method: 'PATCH', body: { severity: d.severity, status: d.status, note: d.status === 'closed' ? d.note : undefined } }), t('Saved'))) done();
}

/* ================================================================ receipts */
export async function cancelReceipt(r, done) {
  const d = await ask({ title: t('Cancel receipt {n}', { n: r.number }), submit: t('Cancel receipt'), danger: true, initial: { reason: '' },
    text: t('A cancelled receipt is kept with a “Cancelled” mark and the reason. It is never deleted, and its QR still shows that it was cancelled.'),
    render: (v, set) => <Field label={t('Reason')}><textarea rows={2} maxLength={300} value={v.reason} onChange={(e) => set('reason', e.target.value)} /></Field>,
    validate: (v) => (v.reason.trim().length < 5 ? t('Write the reason (at least 5 characters)') : null) });
  if (d && await act(() => api(`/api/receipts/${r.id}/cancel`, { method: 'POST', body: d }), t('Receipt cancelled'))) done();
}
export function ReceiptTemplate() {
  const st = useLoad(() => api('/api/receipts/template'));
  const f = useForm({ receipt_footer: '', receipt_signatory: '' });
  useEffect(() => { if (st.data) f.setV({ receipt_footer: st.data.receipt_footer || '', receipt_signatory: st.data.receipt_signatory || '' }); }, [st.data]);
  return <Card icon="🖋" title={t('Receipt template')}>
    <form className="form" onSubmit={(e) => f.submit(e, async (v) => { await api('/api/receipts/template', { method: 'PATCH', body: v }); return t('Saved'); })}>
      <Field label={t('Footer text')} hint={t('For example your address, PAN of the NGO, or a thank-you line')}><textarea rows={2} maxLength={400} {...f.bind('receipt_footer')} /></Field>
      <Field label={t('Authorised by (name and role)')} hint={t('Printed as text. No signature image is added.')}><input maxLength={120} placeholder={t('Name, Secretary')} {...f.bind('receipt_signatory')} /></Field>
      <FormMsg msg={f.msg} /><div><Btn kind="primary" type="submit" busy={f.busy}>{t('Save template')}</Btn></div>
    </form></Card>;
}

/* ================================================================ billing */
export function PromoBuy({ plan, onPay, disabled }) {
  const [code, setCode] = useState('');
  const [qt, setQt] = useState(null);
  const check = async () => { const r = await act(() => api('/api/billing/quote', { method: 'POST', body: { plan: plan.id, code: code || undefined } })); if (r) setQt(r); };
  return <div className="stack">
    <div className="toolbar"><input aria-label={t('Promo code')} placeholder={t('Promo code (optional)')} value={code} maxLength={24} onChange={(e) => { setCode(e.target.value); setQt(null); }} /><Btn size="sm" onClick={check}>{t('Check price')}</Btn></div>
    {qt && <div className="small quote"><div>{t('Plan')}: ₹{fmt(qt.list_price, 2)}</div>{qt.discount > 0 && <div>{t('Promo {c}', { c: qt.code })}: −₹{fmt(qt.discount, 2)}</div>}<div>{t('GST {p}%', { p: qt.gst_percent })}: ₹{fmt(qt.gst, 2)}</div><b>{t('Total')}: ₹{fmt(qt.total, 2)}</b></div>}
    <Btn kind="primary" disabled={disabled} onClick={() => onPay(code || undefined)}>{t('Choose')}</Btn>
  </div>;
}
export function UsageCard() {
  const st = useLoad(() => api('/api/billing/usage'));
  return <Loader state={st}>{(u) => { const rows = [['staff', 'Active team members'], ['listings_month', 'Surplus listings this month'], ['studio_month', 'AI Studio files this month']];
    return <Card icon="📊" title={t('Usage & limits')} right={<span className="muted small">{u.plan.name}</span>}>
      <div className="usage-list">{rows.map(([k, l]) => { const lim = u.limits[k], used = u.used[k], p = lim ? Math.min(1, used / lim) : null;
        return <div key={k} className="usage-row"><div className="toolbar"><span>{t(l)}</span><span className="grow" /><b>{fmt(used)}</b><span className="muted">/ {lim === null ? t('no limit') : fmt(lim)}</span></div>
          {p !== null && <span className="bar"><i style={{ width: `${p * 100}%`, background: p >= 1 ? 'var(--c-red)' : p >= 0.8 ? 'var(--c-amber)' : 'var(--brand)' }} /></span>}</div>; })}</div>
      <p className="muted small">{t('Limits come from the plan set by the administrator. Prices include GST at {p}% on top of the plan price.', { p: u.gst_percent })}</p>
    </Card>; }}</Loader>;
}

/* ================================================================ organisation profile */
const CONSENTS = [['terms', 'Terms of use', true], ['privacy', 'Privacy policy', true], ['food_safety', 'Food safety rules', true], ['public_listing', 'Show our name on the public impact pages', false], ['marketing', 'Product news by email', false]];
export function OrgDetails({ ctx }) {
  const st = useLoad(() => api('/api/org/details'));
  const f = useForm({ legal_name: '', gstin: '', fssai_no: '', pan: '', website: '', description: '', service_radius_km: '', billing_address: '' });
  useEffect(() => { if (st.data) { const d = st.data; f.setV({ legal_name: d.legal_name || '', gstin: d.gstin || '', fssai_no: d.fssai_no || '', pan: '', website: d.website || '', description: d.description || '', service_radius_km: d.service_radius_km ?? '', billing_address: d.billing_address || '' }); } }, [st.data]);
  const mgr = isManager(ctx);
  return <Loader state={st}>{(d) => { const latest = Object.fromEntries(d.consents.map((c) => [c.key, c]));
    return <Grid cols={3}>
      <Card id="p-legal" icon="🏛" className="span2" title={t('Legal & tax details')} right={<span className="muted small">{t('Used on invoices and receipts')}</span>}>
        <form className="form cols" onSubmit={(e) => f.submit(e, async (v) => { const body = { ...v, service_radius_km: v.service_radius_km === '' ? undefined : +v.service_radius_km }; if (!body.pan) delete body.pan; await api('/api/org/details', { method: 'PATCH', body }); st.reload(); return t('Saved'); })}>
          <Field label={t('Legal name')}><input maxLength={120} disabled={!mgr} {...f.bind('legal_name')} /></Field>
          <Field label={t('Website')}><input type="url" placeholder="https://" maxLength={200} disabled={!mgr} {...f.bind('website')} /></Field>
          <Field label={t('GSTIN')} hint={t('15 characters')}><input maxLength={15} disabled={!mgr} {...f.bind('gstin')} /></Field>
          <Field label={t('FSSAI licence no.')} hint={t('14 digits')}><input inputMode="numeric" maxLength={14} disabled={!mgr} {...f.bind('fssai_no')} /></Field>
          <Field label={t('PAN')} hint={d.pan_masked ? t('Saved: {p}. Type again only to change it.', { p: d.pan_masked }) : t('Stored privately, shown masked')}><input maxLength={10} autoComplete="off" disabled={!mgr} {...f.bind('pan')} /></Field>
          <Field label={t('Service radius (km)')}><input type="number" min="0.5" max="200" step="0.5" disabled={!mgr} {...f.bind('service_radius_km')} /></Field>
          <Field label={t('Billing address')} className="span-all"><input maxLength={300} disabled={!mgr} {...f.bind('billing_address')} /></Field>
          <Field label={t('About the organisation')} className="span-all"><textarea rows={3} maxLength={600} disabled={!mgr} {...f.bind('description')} /></Field>
          {mgr && <div className="actions span-all"><Btn kind="primary" type="submit" busy={f.busy}>{t('Save details')}</Btn></div>}<FormMsg msg={f.msg} />
        </form>
      </Card>
      <Card id="p-consent" icon="✅" title={t('Agreements & consent')} right={<span className="muted small">{t('version {v}', { v: d.consent_version })}</span>}>
        <div className="stack">{CONSENTS.map(([k, l, req]) => { const c = latest[k];
          return <div key={k} className="consent-row"><Check label={<>{t(l)}{req ? <small className="muted"> · {t('required')}</small> : null}</>} checked={!!c?.value} disabled={!mgr || (req && !!c?.value)}
            onChange={(e) => act(async () => { await api('/api/org/consents', { method: 'POST', body: { key: k, value: e.target.checked } }); st.reload(); }, t('Saved'))} />
            <small className="muted">{c ? t('{a} by {b} · version {v}', { a: when(c.created_at), b: c.by_name || '—', v: c.version }) : t('not recorded yet')}</small></div>; })}</div>
        <p className="muted small">{t('Each change is saved with the date, the person and the version of the text. Older records are kept.')}</p>
      </Card>
    </Grid>; }}</Loader>;
}

/* ================================================================ support */
export function RateTicket({ tk, done }) {
  if (!['solved', 'closed'].includes(tk.status)) return null;
  if (tk.rating) return <small className="muted">{t('Your rating')}: {'★'.repeat(tk.rating)}{'☆'.repeat(5 - tk.rating)}</small>;
  return <span className="stars-in">{t('Rate this help')}: {[1, 2, 3, 4, 5].map((n) => <button key={n} className="as-link" aria-label={t('{n} stars', { n })} onClick={async () => {
    const d = await ask({ title: t('Rate this help'), submit: t('Send'), initial: { note: '' }, render: (v, set) => <><p>{'★'.repeat(n)}{'☆'.repeat(5 - n)}</p><Field label={t('Anything to add? (optional)')}><input maxLength={400} value={v.note} onChange={(e) => set('note', e.target.value)} /></Field></> });
    if (d && await act(() => api(`/api/support/tickets/${tk.id}/rate`, { method: 'POST', body: { rating: n, note: d.note || undefined } }), t('Thank you for the rating'))) done(); }}>☆</button>)}</span>;
}
export function TicketNotes({ id, assigned, onChange }) {
  const st = useLoad(() => api(`/api/admin/support/${id}/notes`), [id]);
  const [body, setBody] = useState('');
  return <Loader state={st}>{({ notes, admins }) => <div className="stack ticket-notes">
    <Field label={t('Assigned to')}><select value={assigned || ''} onChange={(e) => act(async () => { await api(`/api/admin/support/${id}/assign`, { method: 'PATCH', body: { admin_id: e.target.value || null } }); onChange?.(); }, t('Saved'))}><option value="">{t('Nobody')}</option>{admins.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
    <h4>🔒 {t('Internal notes')} <small className="muted">· {t('only administrators see these')}</small></h4>
    {notes.length ? notes.map((n) => <div key={n.id} className="note small"><b>{n.author || '—'}</b> · <span className="muted">{when(n.created_at)}</span><br />{n.body}</div>) : <small className="muted">{t('No notes yet')}</small>}
    <form className="toolbar" onSubmit={async (e) => { e.preventDefault(); if (body.trim().length < 2) return; if (await act(() => api(`/api/admin/support/${id}/notes`, { method: 'POST', body: { body } }), t('Note added'))) { setBody(''); st.reload(); } }}>
      <input aria-label={t('Internal note')} placeholder={t('Add an internal note…')} maxLength={2000} value={body} onChange={(e) => setBody(e.target.value)} /><Btn size="sm" type="submit">{t('Add')}</Btn></form>
  </div>}</Loader>;
}
export function SupportStats() {
  const st = useLoad(() => api('/api/admin/support-stats'));
  return <Loader state={st}>{(s) => <Grid cols={3}>
    <Kpi icon="⭐" label={t('Average rating')} value={s.rating.avg === null ? '—' : `${fmt(s.rating.avg, 1)} / 5`} sub={t('{n} rating(s)', { n: s.rating.n })} />
    <Kpi icon="👤" tone={s.unassigned ? 'warn' : ''} label={t('Open, not assigned')} value={fmt(s.unassigned)} sub={t('assign an owner')} />
    <Kpi icon="🗂" label={t('Assigned to admins')} value={fmt(s.by_admin.reduce((a, x) => a + x.open, 0))} sub={s.by_admin.map((x) => `${x.name}: ${x.open}`).join(' · ') || t('none')} />
  </Grid>}</Loader>;
}

/* ================================================================ notifications */
const NCAT_LABEL = { pickups: 'Pickups & requests', safety: 'Food safety & recalls', inventory: 'Stock & containers', billing: 'Billing & receipts', support: 'Support & stories', system: 'Account & system' };
export function NotifyCategories() {
  const st = useLoad(() => api('/api/notify/categories'));
  return <Loader state={st}>{({ categories, muted }) => <Card icon="🔕" title={t('Which alerts reach your phone and email')}>
    <p className="muted small">{t('Turn off a group to stop push, SMS, WhatsApp and email for it. Everything still appears in the bell list. Food safety alerts cannot be turned off.')}</p>
    <div className="check-grid">{categories.map((k) => <Check key={k} label={t(NCAT_LABEL[k] || k)} checked={!muted.includes(k)} disabled={k === 'safety'}
      onChange={(e) => act(async () => { await api('/api/notify/categories', { method: 'PATCH', body: { muted: e.target.checked ? muted.filter((x) => x !== k) : [...muted, k] } }); st.reload(); }, t('Saved'))} />)}</div>
  </Card>}</Loader>;
}

/* ================================================================ mess RSVP */
export function RsvpSettings() {
  const st = useLoad(() => api('/api/provider/rsvp/history'));
  const f = useForm({ rsvp_cutoff_hour: 21, rsvp_buffer_pct: 5 });
  useEffect(() => { if (st.data) f.setV(st.data.settings); }, [st.data]);
  return <Loader state={st}>{({ history }) => { const byDay = {}; for (const h of history) { (byDay[h.date] ||= { yes: 0, no: 0 }); byDay[h.date].yes += h.yes; byDay[h.date].no += h.no; }
    return <Grid cols={2}>
      <Card icon="⚙" title={t('RSVP settings')}>
        <form className="form" onSubmit={(e) => f.submit(e, async (v) => { await api('/api/provider/rsvp/settings', { method: 'PATCH', body: { rsvp_cutoff_hour: +v.rsvp_cutoff_hour, rsvp_buffer_pct: +v.rsvp_buffer_pct } }); st.reload(); return t('Saved'); })}>
          <Field label={t('Answers for tomorrow close at')} hint={t('server time, the evening before')}><select {...f.bind('rsvp_cutoff_hour')}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}</select></Field>
          <Field label={t('Extra to cook (%)')} hint={t('added on top of the “will eat” count for guests and late answers')}><input type="number" min="0" max="50" step="1" {...f.bind('rsvp_buffer_pct')} /></Field>
          <FormMsg msg={f.msg} /><div><Btn kind="primary" type="submit" busy={f.busy}>{t('Save')}</Btn></div>
        </form></Card>
      <Card icon="🗂" title={t('Last 14 days')}><RankBars rows={Object.entries(byDay).sort().map(([d, x]) => [day(d), x.yes])} empty={t('No answers in the last 14 days')} />
        <p className="muted small">{t('Bars show how many said they would eat.')}</p></Card>
    </Grid>; }}</Loader>;
}

/* ================================================================ stories */
export const STORY_CATS = { donation: 'Food donation', community: 'Community', volunteer: 'Volunteers', kitchen: 'Kitchen', impact: 'Impact', other: 'Other' };
export function StoryPhotos({ ids, setIds }) {
  const inp = useRef(null);
  async function up(files) {
    for (const file of [...files].slice(0, 4 - ids.length)) {
      if (file.size > 3 * 1024 * 1024) { toast(t('File is larger than 3 MB'), 'err'); continue; }
      const r = await act(() => fileData(file).then((data) => api('/api/org/story-photo', { method: 'POST', body: { filename: file.name, data } })));
      if (r) setIds((x) => [...x, { id: r.id, name: r.filename }]);
    }
  }
  return <div className="stack"><div className="actions">{ids.map((p) => <span key={p.id} className="chip">🖼 {p.name} <button type="button" className="as-link" aria-label={t('Remove')} onClick={() => setIds((x) => x.filter((y) => y.id !== p.id))}>✕</button></span>)}
    {ids.length < 4 && <><input ref={inp} type="file" hidden multiple accept="image/png,image/jpeg,image/webp" onChange={(e) => up(e.target.files)} /><Btn size="sm" type="button" onClick={() => inp.current.click()}>🖼 {t('Add photos')}</Btn></>}</div>
    <small className="muted">{t('Up to 4 photos, 3 MB each. Photos are private until an administrator publishes the story.')}</small></div>;
}

/* ================================================================ admin: promo codes */
export function PromoCodes() {
  const st = useLoad(() => api('/api/admin/promo-codes'));
  const f = useForm({ code: '', kind: 'percent', value: '', expires_on: '', max_uses: '' });
  return <Loader state={st}>{({ codes }) => <Grid cols={3}>
    <Card icon="🏷" title={t('New promo code')}>
      <form className="form" onSubmit={(e) => f.submit(e, async (v) => { await api('/api/admin/promo-codes', { method: 'POST', body: { ...v, value: +v.value, expires_on: v.expires_on || undefined, max_uses: v.max_uses ? +v.max_uses : undefined } }); st.reload(); f.setV({ code: '', kind: 'percent', value: '', expires_on: '', max_uses: '' }); return t('Promo code created'); })}>
        <Field label={t('Code')}><input required minLength={3} maxLength={24} placeholder="LAUNCH10" {...f.bind('code')} /></Field>
        <Grid cols={2}><Field label={t('Type')}><select {...f.bind('kind')}><option value="percent">{t('Percent off')}</option><option value="fixed">{t('Rupees off')}</option></select></Field>
          <Field label={t('Value')}><input type="number" min="0.01" step="any" required {...f.bind('value')} /></Field></Grid>
        <Grid cols={2}><Field label={t('Valid until')}><input type="date" {...f.bind('expires_on')} /></Field><Field label={t('Max uses')}><input type="number" min="1" {...f.bind('max_uses')} /></Field></Grid>
        <FormMsg msg={f.msg} /><div><Btn kind="primary" type="submit" busy={f.busy}>{t('Create')}</Btn></div>
      </form></Card>
    <Card icon="🏷" className="span2" title={t('Promo codes')}>
      <Table rows={codes} empty={t('No promo codes yet')} cols={[{ label: t('Code'), render: (c) => <b className="mono">{c.code}</b> }, { label: t('Discount'), render: (c) => (c.kind === 'percent' ? `${fmt(c.value)}%` : `₹${fmt(c.value, 2)}`) },
        { label: t('Used'), num: true, render: (c) => `${fmt(c.used)}${c.max_uses ? ' / ' + fmt(c.max_uses) : ''}` }, { label: t('Valid until'), render: (c) => (c.expires_on ? day(c.expires_on) : t('no end date')) },
        { label: t('Status'), render: (c) => <Badge s={c.active && !(c.expires_on && c.expires_on < new Date().toISOString().slice(0, 10)) ? 'active' : 'inactive'} /> },
        { label: '', render: (c) => <Btn size="sm" onClick={() => act(async () => { await api(`/api/admin/promo-codes/${c.id}`, { method: 'PATCH', body: { active: !c.active } }); st.reload(); }, t('Saved'))}>{t(c.active ? 'Turn off' : 'Turn on')}</Btn> }]} />
      <p className="muted small">{t('A code is counted as used only after the payment is confirmed by Razorpay.')}</p>
    </Card>
  </Grid>}</Loader>;
}
