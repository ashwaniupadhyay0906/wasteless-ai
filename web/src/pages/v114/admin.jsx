// v1.14 admin additions: plan prices form, backup restore, complaint assignment + answer-time (SLA) timer.
import { useState } from 'react';
import { api } from '../../lib/api.js';
import { t, fmt, when, utc } from '../../lib/i18n.js';
import { useLoad, Badge, Btn, Field, act, ask, toast } from '../../ui/kit.jsx';

/* ---------------- plan prices (monthly, rupees) ---------------- */
export function PlanEditor() {
  const st = useLoad(() => api('/api/admin/plans'));
  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState(false);
  const list = rows ?? (st.data ? (st.data.plans.length ? st.data.plans : [{ id: 'free', name: 'Free', amount: 0, features: [] }]).map((p) => ({ id: p.id, name: p.name || p.id, amount: String(p.amount ?? 0), features: (p.features || []).join('\n'), limits: { staff: p.limits?.staff ?? '', listings_month: p.limits?.listings_month ?? '', studio_month: p.limits?.studio_month ?? '' } })) : null);
  if (!list) return null;
  const upd = (i, k, v) => setRows(list.map((r, n) => (n === i ? { ...r, [k]: v } : r)));
  async function save() {
    setBusy(true);
    const r = await act(() => api('/api/admin/plans', { method: 'POST', body: { plans: list.map((p) => ({ ...p, amount: +p.amount || 0, limits: Object.fromEntries(Object.entries(p.limits || {}).filter(([, v]) => v !== '' && v !== null).map(([k, v]) => [k, +v])) })) } }), t('Plan prices saved'));
    setBusy(false); if (r) { setRows(null); st.reload(); }
  }
  return <div className="plan-editor">
    <h4>{t('Plans and monthly prices')}</h4>
    <p className="muted small">{t('Prices are in rupees per month. A paid plan stays active for 30 days after payment. Keep one free plan (price 0). Features: one per line, up to 5.')}</p>
    <div className="pe-grid">{list.map((p, i) => <div key={i} className="pe-card">
      <div className="pe-row"><Field label={t('Short code')}><input value={p.id} maxLength={20} onChange={(e) => upd(i, 'id', e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''))} /></Field>
        <Field label={t('Name')}><input value={p.name} maxLength={40} onChange={(e) => upd(i, 'name', e.target.value)} /></Field>
        <Field label={t('Price ₹ / month')}><input type="number" min="0" step="1" value={p.amount} onChange={(e) => upd(i, 'amount', e.target.value)} /></Field></div>
      <Field label={t('Features')}><textarea rows={3} value={p.features} onChange={(e) => upd(i, 'features', e.target.value)} placeholder={'Forecasts\nReports'} /></Field>
      <div className="pe-row">{[['staff', 'Team members'], ['listings_month', 'Listings / month'], ['studio_month', 'AI Studio files / month']].map(([k, l]) => <Field key={k} label={t(l)} hint={t('empty = no limit')}><input type="number" min="0" step="1" value={p.limits?.[k] ?? ''} onChange={(e) => upd(i, 'limits', { ...(p.limits || {}), [k]: e.target.value })} /></Field>)}</div>
      {list.length > 1 && <Btn size="sm" kind="danger" onClick={() => setRows(list.filter((_, n) => n !== i))}>🗑 {t('Remove plan')}</Btn>}
    </div>)}</div>
    <div className="actions">{list.length < 6 && <Btn onClick={() => setRows([...list, { id: '', name: '', amount: '0', features: '', limits: {} }])}>+ {t('Add plan')}</Btn>}
      <Btn kind="primary" busy={busy} onClick={save}>{t('Save plans')}</Btn></div>
  </div>;
}

/* ---------------- backup restore ---------------- */
export function RestoreBanner({ onChange }) {
  const st = useLoad(() => api('/api/admin/backups-restore'));
  const d = st.data;
  if (!d) return null;
  return <>
    {d.pending && <div className="alert medium"><span className="ai">♻</span><div><b>{t('Restore is waiting for a restart')}</b><br />
      <span className="small">{t('Backup {name} will replace the current data when the app is restarted (stop it and run npm start again). The current data was saved first as {safety}.', { name: d.pending.name, safety: d.pending.safety })}</span><br />
      <Btn size="sm" onClick={async () => { if (await act(() => api('/api/admin/backups-restore', { method: 'DELETE' }), t('Restore cancelled'))) { st.reload(); onChange?.(); } }}>{t('Cancel restore')}</Btn></div></div>}
    {d.last && !d.pending && <p className="muted small">✓ {t('Last restore: {name} on {when}', { name: d.last.name, when: when(d.last.at) })}</p>}
  </>;
}
export async function restoreBackup(name, done) {
  const d = await ask({ title: t('Restore this backup?'), submit: t('Restore'), danger: true, initial: { confirm: '' },
    validate: (v) => (v.confirm !== 'RESTORE' ? t('Type RESTORE in capital letters') : null),
    render: (v, set) => <>
      <p className="small">{t('All data will go back to how it was in {name}. Anything added after that backup will be replaced.', { name })}</p>
      <p className="small">{t('Before anything changes, a fresh backup of the current data is made, so you can undo this. The restore finishes when the app is restarted.')}</p>
      <Field label={t('Type RESTORE to confirm')}><input autoComplete="off" value={v.confirm} onChange={(e) => set('confirm', e.target.value)} /></Field></> });
  if (!d) return;
  const r = await act(() => api(`/api/admin/backups/${encodeURIComponent(name)}/restore`, { method: 'POST', body: { confirm: d.confirm } }));
  if (r) { toast(t('Restore is ready. Restart the app to finish.')); done?.(); }
}

/* ---------------- complaints: answer-time and assignment ---------------- */
export function useAssignees() { return useLoad(() => api('/api/admin/assignees').catch(() => ({ admins: [], sla_hours: {} }))); }
export function SlaTimer({ c, hours }) {
  if (!['open', 'investigating'].includes(c.status)) return c.resolved_at ? <small className="muted">{t('closed {when}', { when: when(c.resolved_at) })}</small> : null;
  const limit = (hours?.[c.kind] || 72) * 3600e3, left = utc(c.created_at).getTime() + limit - Date.now();
  const h = Math.abs(left) / 3600e3, txt = h >= 24 ? t('{n} days', { n: fmt(h / 24, 1) }) : t('{n} h', { n: fmt(h, h < 10 ? 1 : 0) });
  return <Badge s={left < 0 ? 'high' : left < limit * 0.25 ? 'medium' : 'low'}>{left < 0 ? t('overdue by {x}', { x: txt }) : t('{x} left', { x: txt })}</Badge>;
}
export function AssignSelect({ c, admins, onDone }) {
  if (!['open', 'investigating'].includes(c.status)) return c.assignee_name ? <small className="muted">{c.assignee_name}</small> : null;
  return <select aria-label={t('Assign to')} value={c.assigned_to || ''} onChange={(e) => act(async () => { await api(`/api/admin/complaints/${c.id}/assign`, { method: 'POST', body: { admin_id: e.target.value ? +e.target.value : null } }); onDone(); }, t('Assigned'))}>
    <option value="">{t('Not assigned')}</option>{admins.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>;
}
