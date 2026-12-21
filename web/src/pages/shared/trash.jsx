// v1.04 Trash panel — the same screen for admins and for kitchen / NGO managers.
// Restore brings a record back with everything that was deleted with it; only a super admin deletes forever.
import { useState } from 'react';
import { api } from '../../lib/api.js';
import { t, when, fmt } from '../../lib/i18n.js';
import { useLoad, Loader, Card, Table, Btn, act, confirmAsk, toast, Kpi, Grid, Tabs, KV } from '../../ui/kit.jsx';
import { Ic } from '../../ui/icons.jsx';
import { kindName, linkName } from '../../ui/trash.jsx';

const daysLeft = (s) => Math.max(0, Math.ceil((new Date(String(s).replace(' ', 'T') + 'Z') - Date.now()) / 86400e3));

export function Trash({ ctx }) {
  const st = useLoad(() => api('/api/trash'), [], { live: ['notification'] });
  const [kind, setKind] = useState('');
  const [q, setQ] = useState('');
  const isSuper = ctx.user.role === 'admin' && (ctx.user.admin_role || 'super') === 'super';
  const restore = async (rows) => {
    try {
      const r = await api('/api/trash/restore-many', { method: 'POST', body: { ids: rows.map((x) => x.id) } });
      if (r.failed.length) toast(t('{a} restored, {b} could not be restored: {why}', { a: r.done, b: r.failed.length, why: t(r.failed[0].error) }), 'err');
      else toast(t('{n} restored', { n: r.done }));
      st.reload(); return true;
    } catch (e) { toast(e.message, 'err'); return false; }
  };
  const forever = async (rows) => {
    if (!(await confirmAsk(t('Delete {n} items forever?', { n: rows.length }), t('This cannot be undone. Files are removed from the server too.'), t('Delete forever')))) return false;
    let done = 0;
    for (const x of rows) { try { await api(`/api/trash/${x.id}`, { method: 'DELETE' }); done++; } catch (e) { toast(e.message, 'err'); } }
    if (done) toast(t('{n} deleted forever', { n: done }));
    st.reload(); return true;
  };
  return <Loader state={st}>{({ items, days }) => {
    const kinds = [...new Set(items.map((x) => x.kind))];
    const rows = items.filter((x) => (!kind || x.kind === kind) && (!q || `${x.label} ${x.org_name || ''} ${x.deleted_by_name || ''}`.toLowerCase().includes(q.toLowerCase())));
    const soon = items.filter((x) => daysLeft(x.purge_after) <= 3).length;
    return <>
      {/* v1.18: KPI cards and type tabs like the reference designs */}
      <Grid cols={4}>
        <Kpi icon="🗑" label={t('In trash')} value={fmt(items.length)} sub={t('items you can restore')} />
        <Kpi icon="🗂" label={t('Types')} value={fmt(kinds.length)} sub={t('kinds of items')} />
        <Kpi icon="⏳" label={t('Kept for')} value={t('{n} days', { n: days })} sub={t('then deleted for good')} />
        <Kpi icon="⚠" label={t('Deleted for good within 3 days')} value={fmt(soon)} tone={soon ? 'warn' : ''} sub={t(soon ? 'restore them now if needed' : 'nothing urgent')} />
      </Grid>
      {kinds.length > 0 && <Tabs tabs={[['', `${t('All types')} (${fmt(items.length)})`], ...kinds.map((k) => [k, `${kindName(k)} (${fmt(items.filter((x) => x.kind === k).length)})`])]} value={kind} onChange={setKind} />}
      <Card icon="🗑" title={t('Trash')} right={<>
        <input type="search" className="mgmt-search" placeholder={t('Search…')} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t('Search')} />
        {isSuper && items.length > 0 && <Btn size="sm" kind="danger" onClick={async () => { if (await confirmAsk(t('Empty the trash?'), t('Everything in the trash is deleted for good. This cannot be undone.'), t('Empty trash')) && await act(() => api('/api/trash/empty', { method: 'POST' }), t('Trash emptied'))) st.reload(); }}>{t('Empty trash')}</Btn>}
      </>}>
        <p className="muted small">{isSuper ? t('Restore brings an item back with everything that was deleted with it. Items are deleted for good after {n} days.', { n: days }) : t('Restore brings an item back with everything that was deleted with it. After {n} days items are deleted for good; only a super admin can delete earlier.', { n: days })}</p>
        <Table rows={rows} perPage={10} detailTitle={() => t('Item details')} detail={(x) => <KV rows={[[t('Item'), x.label], [t('Type'), kindName(x.kind)], [t('Organisation'), x.org_name], [t('Deleted on'), when(x.deleted_at)], [t('Deleted by'), x.deleted_by_name], [t('Days left'), t('{n} days', { n: daysLeft(x.purge_after) })]]} />} empty={t(items.length ? 'Nothing matches this filter' : 'The trash is empty')}
          select={{ actions: [{ label: `↺ ${t('Restore')}`, kind: 'primary', run: restore }, ...(isSuper ? [{ label: t('Delete forever'), kind: 'danger', run: forever }] : [])] }}
          cols={[
            { label: t('Item'), render: (x) => <><b>{x.label}</b><br /><small className="muted">{kindName(x.kind)}{x.org_name ? ` · ${x.org_name}` : ''}</small></> },
            { label: t('Went with it'), render: (x) => { const l = Object.entries(x.linked || {}).filter(([, n]) => n); return l.length ? <small>{l.slice(0, 3).map(([k, n]) => `${fmt(n)} ${linkName(k)}`).join(' · ')}{l.length > 3 ? ' …' : ''}</small> : <small className="muted">—</small>; } },
            { label: t('Deleted'), render: (x) => <>{when(x.deleted_at)}<br /><small className="muted">{x.deleted_by_name || '—'}</small></> },
            { label: t('Deleted for good in'), render: (x) => { const d = daysLeft(x.purge_after); return <span className={d <= 3 ? 'text-warn' : ''}>{d ? t('{n} days', { n: d }) : t('today')}</span>; } },
            { label: '', render: (x) => <div className="actions">
              <Btn size="sm" kind="primary" onClick={() => restore([x])}>↺ {t('Restore')}</Btn>
              {isSuper && <Btn size="sm" kind="danger" onClick={() => forever([x])}>{t('Delete forever')}</Btn>}
            </div> },
          ]} />
      </Card>
      <Card icon="ℹ" title={t('How trash works')}><ul className="task-list">{[t('Deleted items are kept for {n} days.', { n: days }), t('You can restore items any time before they are deleted for good.'), t('After the retention period, items are deleted from the system.')].map((x) => <li key={x} className="done-no"><Ic i="✔" size={16} /><span>{x}</span></li>)}</ul></Card>
    </>;
  }}</Loader>;
}
export const trashPage = { key: 'trash', title: 'Trash', icon: '🗑', Comp: Trash };
