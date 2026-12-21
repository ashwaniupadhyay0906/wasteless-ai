import { useState } from 'react';
import { Ic } from '../../ui/icons.jsx';
import { NotifyCategories } from '../v119/index.jsx';
import { api, fileToB64, downloadCSV } from '../../lib/api.js';
import { StatList, QuickBar, TabBar } from '../../ui/blocks.jsx';
import { t, tr, when, fmt } from '../../lib/i18n.js';
import { THEMES } from '../../lib/theme.js';
import { LANGS } from '../../lib/i18n.js';
import { MoreSettings, TotpQr } from '../v102/settings.jsx';
import { trashPage } from './trash.jsx';
import { useLoad, Loader, Card, Badge, Table, Btn, Grid, Field, PwInput, Check, FormMsg, useForm, act, toast, confirmAsk, Empty, Tabs, ask, Kpi } from '../../ui/kit.jsx';
import { TrashBtn } from '../../ui/trash.jsx';
import { NotificationCenter } from '../v122/notifications.jsx';
import { SecurityCenter } from '../v122/security.jsx';
import { MyProfile } from '../v122/profile.jsx';

const KIND = { food_safety: 'Food safety', no_show: 'No-show', late: 'Late pickup / delivery', behaviour: 'Behaviour', other: 'Other' };
const DOC_TYPES = { provider: ['FSSAI licence', 'GST certificate', 'Shop & establishment licence', 'Other'], ngo: ['NGO registration certificate', '12A / 80G certificate', 'Trust / society deed', 'Other'] };
const THEME_LABEL = { system: 'System', light: 'Light', dark: 'Dark', night: 'Night', contrast: 'High contrast' };

// v1.18: summary cards, category tabs, search and a details panel (v1.14: All / Unread, mark one or all as read)
const NCAT = { donations: ['new_request', 'request_accepted', 'request_rejected', 'request_cancelled', 'picked_up', 'delivered', 'new_listing', 'listing_cancelled', 'no_partner', 'food_refused', 'donor_offer', 'thanks', 'receipt', 'container', 'recall', 'volunteer', 'fridge', 'emergency'],
  account: ['approved', 'approval', 'verified', 'document', 'document_review', 'security', 'password_reset', 'referral', 'complaint', 'complaint_update', 'support', 'contact'],
  ai: ['over_prep', 'expiring', 'inventory', 'temperature', 'weekly_coach', 'zero_waste', 'model_drift', 'auto_retrain'],
  billing: ['billing'], system: ['software_update', 'announcement', 'monitoring', 'backup', 'city_launch', 'social'] };
const ncat = (k) => Object.keys(NCAT).find((c) => NCAT[c].includes(k)) || 'system';
const NCAT_LABEL = { donations: 'Donations & pickup', account: 'Account', ai: 'AI & forecast', billing: 'Billing', system: 'System & updates' };
const NCAT_IC = { donations: '🤝', account: '👤', ai: '📈', billing: '💳', system: '⚙' };
const NLINK = { donations: 'requests', account: 'support', ai: 'forecast', billing: 'billing' };
function Notifications({ ctx }) {
  const [only, setOnly] = useState('all');
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(null);
  const st = useLoad(() => api('/api/notifications'), [], { live: ['notification'] });
  const read = async (id) => { await act(() => api(id ? `/api/notifications/${id}/read` : '/api/notifications/read', { method: 'POST' })); st.reload(); };
  return <Loader state={st}>{({ notifications }) => {
    const unread = notifications.filter((n) => !n.is_read).length;
    const today = new Date().toISOString().slice(0, 10);
    const rows = notifications.filter((n) => (only === 'all' || (only === 'unread' ? !n.is_read : ncat(n.kind) === only)) && (!q || tr(n.message).toLowerCase().includes(q.toLowerCase())));
    const cur = notifications.find((n) => n.id === sel);
    const link = cur && NLINK[ncat(cur.kind)];
    const linkOk = link && (ctx.user.role !== 'ngo' || link !== 'requests');
    return <>
      <Grid cols={4}>
        <Kpi icon="🔔" label={t('All notifications')} value={fmt(notifications.length)} sub={t('latest 50')} />
        <Kpi icon="✉" tone={unread ? 'warn' : ''} label={t('Unread')} value={fmt(unread)} sub={t('not opened yet')} />
        <Kpi icon="🤝" label={t('Donations & pickup')} value={fmt(notifications.filter((n) => ncat(n.kind) === 'donations').length)} sub={t('requests and deliveries')} />
        <Kpi icon="📅" label={t('Today')} value={fmt(notifications.filter((n) => String(n.created_at).slice(0, 10) === today).length)} sub={t('received today')} />
      </Grid>
      <Tabs tabs={[['all', `${t('All')} (${notifications.length})`], ['unread', `${t('Unread')} (${unread})`], ...Object.keys(NCAT).map((c) => [c, `${NCAT_IC[c]} ${t(NCAT_LABEL[c])}`])]} value={only} onChange={setOnly} />
      <Grid cols={3}>
        <Card icon="🔔" className="span2" title={t('Notifications')} right={<div className="actions"><input type="search" className="mgmt-search" placeholder={t('Search notifications…')} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t('Search')} />{unread ? <Btn size="sm" onClick={() => read()}>✓ {t('Mark all read')}</Btn> : null}</div>}>
          <Table cols={[{ label: t('When'), render: (n) => when(n.created_at) }, { label: t('Type'), render: (n) => <span className="nowrap ntype"><Ic i={NCAT_IC[ncat(n.kind)]} size={15} /> {t(NCAT_LABEL[ncat(n.kind)])}</span> },
            { label: t('Message'), render: (n) => <>{n.is_read ? null : <span className="ok-dot" />}{n.is_read ? tr(n.message) : <b>{tr(n.message)}</b>}</> },
            { label: '', render: (n) => <div className="actions"><Btn size="sm" kind="ghost" onClick={() => setSel(n.id)}>{t('View')}</Btn>{n.is_read ? null : <Btn size="sm" kind="ghost" onClick={() => read(n.id)}>{t('Mark read')}</Btn>}</div> }]} rows={rows} empty={only === 'unread' ? t('No unread notifications.') : t('No notifications yet.')} />
          <Btn size="sm" onClick={() => downloadCSV('notifications', rows.map((n) => ({ when: n.created_at, type: NCAT_LABEL[ncat(n.kind)], message: tr(n.message), read: n.is_read ? 'yes' : 'no' }))) || toast(t('Nothing to download'), 'warn')}>⬇ {t('Export CSV')}</Btn>
        </Card>
        <div className="stack"><NotifyCategories />
        <Card icon="📄" title={t('Notification details')}>
          {cur ? <><p className="small muted">{NCAT_IC[ncat(cur.kind)]} {t(NCAT_LABEL[ncat(cur.kind)])} · {when(cur.created_at)}</p><p><b>{tr(cur.message)}</b></p>
            <StatList rows={[[t('Status'), t(cur.is_read ? 'Read' : 'Unread')]]} />
            <div className="actions">{linkOk && <a className="btn btn-primary btn-sm" href={'#' + link}>{t('Open related page')}</a>}{!cur.is_read && <Btn size="sm" onClick={() => read(cur.id)}>✓ {t('Mark read')}</Btn>}</div></>
            : <Empty icon="🔔" title={t('Choose a notification')} text={t('Click View on a notification to see it here.')} />}
          <p className="muted small">{t('Email and phone alerts are set in Security & preferences.')} <a href="#security">{t('Open')}</a></p>
        </Card></div>
      </Grid>
    </>;
  }}</Loader>;
}

// v1.14: when a licence runs out
const expiryState = (d) => {
  if (!d) return null;
  const left = Math.ceil((Date.parse(d + 'T23:59:59') - Date.now()) / 864e5);
  return left < 0 ? ['rejected', t('Expired')] : left <= 30 ? ['pending', t('{n} days left', { n: left })] : ['active', t('Valid')];
};
export function ExpiryCell({ d, onSave }) {
  const s = expiryState(d.expires_on);
  return <span className="nowrap">{d.expires_on ? <>{d.expires_on} <Badge s={s[0]}>{s[1]}</Badge></> : <span className="muted">—</span>}
    {onSave && <> <Btn size="sm" kind="ghost" title={t('Set expiry date')} onClick={async () => {
      const v = await ask({ title: t('Expiry date'), submit: t('Save'), initial: { expires_on: d.expires_on || '' },
        render: (x, set) => <Field label={t('Valid until')} hint={t('Leave empty if the document does not expire')}><input type="date" value={x.expires_on} onChange={(e) => set('expires_on', e.target.value)} /></Field> });
      if (v) await act(() => onSave(v.expires_on || null), t('Saved')); }}>📅</Btn></>}</span>;
}

function Support({ ctx }) {
  const u = ctx.user;
  const st = useLoad(async () => {
    const [d, c, r] = await Promise.all([api('/api/documents'), api('/api/complaints'), api(u.role === 'ngo' ? '/api/ngo/requests' : '/api/provider/requests').catch(() => ({ requests: [] }))]);
    return { documents: d.documents, complaints: c.complaints, requests: r.requests.filter((x) => x.status !== 'requested').slice(0, 50) };
  });
  const doc = useForm({ doc_type: DOC_TYPES[u.role]?.[0] || 'Other', file: null, expires_on: '' });
  const cf = useForm({ kind: 'food_safety', request_id: '', description: '' });
  const [tab, setTab] = useState('docs');
  const insp = useLoad(() => (u.role === 'provider' ? api('/api/inspections/mine') : Promise.resolve({ inspections: [] })));
  return <Loader state={st}>{({ documents, complaints, requests }) => {
    const hasDoc = documents.some((d) => d.status !== 'rejected'), reviewed = documents.some((d) => ['approved', 'verified'].includes(d.status));
    const steps = [[t('Account created'), true], [t('Documents uploaded'), hasDoc], [t('Reviewed by the administrator'), reviewed || !!u.org_verified], [t('Organisation verified'), !!u.org_verified]];
    const openC = complaints.filter((c) => !['resolved', 'closed', 'dismissed'].includes(c.status)).length;
    return <>
    <Grid cols={4}>
      <Kpi icon="🛡" tone={u.org_verified ? '' : 'warn'} label={t('Organisation')} value={t(u.org_verified ? 'Verified' : 'Pending review')} sub={t('checked by the administrator')} />
      <Kpi icon="📄" label={t('Documents')} value={fmt(documents.length)} sub={t('{n} approved', { n: documents.filter((d) => ['approved', 'verified'].includes(d.status)).length })} />
      <Kpi icon="⏳" tone={documents.some((d) => d.expires_on && Date.parse(d.expires_on) - Date.now() < 30 * 864e5) ? 'warn' : ''} label={t('Expiring in 30 days')} value={fmt(documents.filter((d) => d.expires_on && Date.parse(d.expires_on) - Date.now() < 30 * 864e5).length)} sub={t('renew them in time')} />
      <Kpi icon="💬" label={t('Open complaints')} value={fmt(complaints.filter((c) => !['resolved', 'closed', 'dismissed'].includes(c.status)).length)} sub={t('{n} in total', { n: complaints.length })} />
    </Grid>
    <Card icon="🛡" title={t('Verification progress')} sub={t('{a} of {b} steps done', { a: steps.filter((x) => x[1]).length, b: steps.length })}>
      <ol className="vstep">{steps.map(([l, ok], n) => <li key={l} className={ok ? 'done' : steps.findIndex((x) => !x[1]) === n ? 'now' : ''}><span className="vs-dot">{ok ? <Ic i="✅" size={16} /> : n + 1}</span><span>{l}</span></li>)}</ol>
    </Card>
    <TabBar value={tab} onChange={setTab} tabs={[['docs', t('Documents')], ['report', t('Report a problem')], ['mine', `${t('My complaints')}${openC ? ` (${openC})` : ''}`], ...(u.role === 'provider' ? [['insp', t('Inspections')]] : [])]} />
    {tab === 'docs' && <Card icon="📄" title={<>{t('Verification documents')} <Badge s={u.org_verified ? 'verified' : 'pending'} /></>}>
        <p className="muted small">{t('Upload a licence or registration certificate (PDF, JPG, PNG or WEBP, up to 3 MB). An administrator reviews it and verifies your organisation. Verified organisations rank higher in matching.')}</p>
        {u.org_verified && !documents.some((d) => d.status !== 'rejected') ? <div className="note warn small">⚠ {t('Your organisation was verified by the administrator, but no document is on file yet. Please upload your licence or registration certificate so the verification stays valid.')}</div> : null}
        {u.org_role !== 'staff' ? <form className="form" onSubmit={(e) => doc.submit(e, async (v) => {
          const data = await fileToB64(v.file); const m = await api('/api/media', { method: 'POST', body: { filename: v.file.name, data, purpose: 'document' } });
          await api('/api/documents', { method: 'POST', body: { doc_type: v.doc_type, media_id: m.id, expires_on: v.expires_on || undefined } }); st.reload(); return t('Document uploaded for review');
        })}>
          <Field label={t('Document type')}><select {...doc.bind('doc_type')}>{(DOC_TYPES[u.role] || ['Other']).map((d) => <option key={d} value={d}>{t(d)}</option>)}</select></Field>
          <Field label={t('File')}><input type="file" accept=".pdf,.png,.jpg,.jpeg,.webp" required onChange={(e) => doc.setV((x) => ({ ...x, file: e.target.files[0] }))} /></Field>
          <Field label={t('Valid until (optional)')} hint={t('We remind you 30 days before it expires')}><input type="date" {...doc.bind('expires_on')} /></Field>
          <FormMsg msg={doc.msg} /><Btn kind="primary" type="submit" busy={doc.busy}>{t('Upload for review')}</Btn></form> : <p className="muted small">{t('Only the organisation manager can upload documents.')}</p>}
        <Table cols={[{ label: t('Document'), render: (d) => <><b>{t(d.doc_type)}</b><br /><small className="muted">{d.filename}</small></> }, { label: t('Uploaded'), render: (d) => when(d.created_at) },
          { label: t('Valid until'), render: (d) => <ExpiryCell d={d} onSave={u.org_role !== 'staff' ? async (x) => { await api(`/api/documents/${d.id}/expiry`, { method: 'POST', body: { expires_on: x } }); st.reload(); } : null} /> },
          { label: t('Status'), render: (d) => <><Badge s={d.status} />{d.review_note ? <><br /><small className="muted">{d.review_note}</small></> : null}</> }]} rows={documents} empty={t('No documents uploaded yet')} />
      </Card>}
    {tab === 'report' && <Card icon="⚠" title={t('Report a problem')}>
        <p className="muted small">{t('Food safety issues, no-shows, late pickups or anything else. The administrator will review it.')}</p>
        <form className="form" onSubmit={(e) => cf.submit(e, async (v) => { const body = { ...v }; if (!body.request_id) delete body.request_id; else body.request_id = +body.request_id;
          const r = await api('/api/complaints', { method: 'POST', body }); cf.setV({ kind: 'food_safety', request_id: '', description: '' }); st.reload(); return tr(r.message); })}>
          <Field label={t('Type')}><select {...cf.bind('kind')}>{Object.entries(KIND).map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></Field>
          <Field label={t('Related pickup (optional)')}><select {...cf.bind('request_id')}><option value="">—</option>{requests.map((r) => <option key={r.id} value={r.id}>#{r.id} · {r.title} · {r.partner_name || r.provider_name || ''}</option>)}</select></Field>
          <Field label={t('What happened?')}><textarea rows={4} required minLength={8} maxLength={2000} {...cf.bind('description')} /></Field>
          <FormMsg msg={cf.msg} /><Btn kind="primary" type="submit" busy={cf.busy}>{t('Send complaint')}</Btn></form>
      </Card>}
    {tab === 'insp' && <Card icon="🔬" title={t('Food-safety inspections')} sub={t('planned and done by the authority')}><Loader state={insp}>{({ inspections }) => <Table rows={inspections} empty={t('No inspections yet')} cols={[{ label: t('When'), render: (i) => when(i.scheduled_at) },
      { label: t('Status'), render: (i) => <Badge s={i.status === 'scheduled' ? 'pending' : i.status === 'passed' ? 'approved' : i.status === 'failed' ? 'rejected' : 'medium'}>{t(i.status)}</Badge> }, { label: t('Score'), num: true, render: (i) => i.score ?? '—' }, { label: t('Notes'), render: (i) => <small>{i.notes || '—'}</small> }]} />}</Loader></Card>}
    {tab === 'mine' && <Card icon="💬" title={t('My complaints')}>
      <Table cols={[{ label: t('Date'), render: (c) => when(c.created_at) }, { label: t('Type'), render: (c) => t(KIND[c.kind] || c.kind) }, { label: t('Against'), render: (c) => c.against_name || '—' },
        { label: t('Details'), render: (c) => <span className="small">{c.description}</span> },
        { label: t('Status'), render: (c) => <><Badge s={c.status} />{c.resolution ? <><br /><small className="muted">{c.resolution}</small></> : null}</> }]} rows={complaints} empty={t('No complaints sent')} />
    </Card>}
  </>; }}</Loader>;
}

function Staff({ ctx }) {
  const st = useLoad(() => api('/api/org/staff'));
  const f = useForm({ name: '', email: '', password: '', org_role: 'staff' });
  return <Loader state={st}>{({ staff }) => <div className="stack v118">
    {/* v1.18: team summary, counted from the real list */}
    <Grid cols={4}>
      <Kpi icon="👥" label={t('Team members')} value={staff.length} sub={t('{n} active', { n: staff.filter((s) => s.status === 'active').length })} />
      <Kpi icon="⭐" label={t('Managers')} value={staff.filter((s) => s.org_role === 'manager').length} sub={t('can change settings')} />
      <Kpi icon="🧑‍🍳" label={t('Staff')} value={staff.filter((s) => s.org_role === 'staff').length} sub={t('daily work only')} />
      <Kpi icon="⏸" label={t('Suspended')} value={staff.filter((s) => s.status !== 'active').length} tone={staff.some((s) => s.status !== 'active') ? 'warn' : ''} sub={t('cannot sign in')} />
    </Grid>
    <Grid cols={2}>
    <Card icon="➕" title={t('Add a staff member')}>
      <p className="muted small">{ctx.user.role === 'provider' ? t('Staff can fill the daily food log, see forecasts and manage inventory. They cannot list surplus, accept requests or change settings.') : t('Staff can see nearby surplus and handle pickups and deliveries. They cannot change settings or volunteers.')}</p>
      <form className="form" autoComplete="off" onSubmit={(e) => f.submit(e, async (v) => { await api('/api/org/staff', { method: 'POST', body: v }); f.setV({ name: '', email: '', password: '', org_role: 'staff' }); st.reload(); return t('Staff account created — share the email and temporary password with them'); })}>
        <Field label={t('Name')}><input required minLength={2} {...f.bind('name')} /></Field>
        <Field label={t('Email')}><input type="email" required autoComplete="off" name="staff-email" {...f.bind('email')} /></Field>
        <Field label={t('Temporary password')} hint={t('8+ characters with letters and numbers')}><PwInput minLength={8} required autoComplete="new-password" {...f.bind('password')} /></Field>
        <Field label={t('Role')} hint={t(f.v.org_role === 'manager' ? 'Managers can list surplus, accept requests, add staff and change settings.' : 'Staff can only do daily work; they cannot change settings or staff.')}>
          <select {...f.bind('org_role')}><option value="staff">{t('Staff')}</option><option value="manager">{t('Manager')}</option></select></Field>
        <FormMsg msg={f.msg} /><Btn kind="primary" type="submit" busy={f.busy}>{t('Create staff account')}</Btn></form>
    </Card>
    <Card icon="👥" title={t('Team')}>
      <Table cols={[{ label: t('Name'), render: (s) => <><b>{s.name}</b><br /><small className="muted">{s.email}</small></> }, { label: t('Role'), render: (s) => <Badge s={s.org_role} /> },
        { label: t('Status'), render: (s) => <Badge s={s.status} /> }, { label: t('Last login'), render: (s) => when(s.last_login_at) },
        { label: '', render: (s) => (s.org_role === 'staff' ? <Btn size="sm" kind={s.status === 'active' ? 'danger' : 'ghost'} onClick={() => act(async () => { await api(`/api/org/staff/${s.id}`, { method: 'PATCH', body: { status: s.status === 'active' ? 'suspended' : 'active' } }); st.reload(); }, t('Staff updated'))}>{t(s.status === 'active' ? 'Suspend' : 'Reactivate')}</Btn> : null) },
        // v1.14: make manager / staff, remove (to the trash, restorable for 30 days)
        { label: '', render: (s) => (s.id === ctx.user.id ? <span className="muted small">{t('you')}</span> : <span className="actions nowrap">
          <Btn size="sm" kind="ghost" onClick={async () => { const to = s.org_role === 'staff' ? 'manager' : 'staff';
            if (await confirmAsk(t(to === 'manager' ? 'Make manager?' : 'Make staff?'), t(to === 'manager' ? 'Managers can list surplus, accept requests, add staff and change settings.' : 'Staff can only do daily work; they cannot change settings or staff.'), t('Change role'), false)) await act(async () => { await api(`/api/org/staff/${s.id}/role`, { method: 'POST', body: { org_role: to } }); st.reload(); }, t('Role changed')); }}>{t(s.org_role === 'staff' ? 'Make manager' : 'Make staff')}</Btn>
          {s.org_role === 'staff' && <TrashBtn kind="staff" id={s.id} what={s.name} onDone={st.reload} />}</span>) }]} rows={staff} />
    </Card>
  </Grid></div>}</Loader>;
}

/* ---------------------------------------------------------------- account security (all roles) */

// Short, readable device name from a browser user-agent (e.g. "Chrome · Linux").
export function deviceName(ua = '') {
  if (!ua) return t('Unknown');
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  const br = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  return [br, os].filter(Boolean).join(' · ') || ua.slice(0, 40);
}

export function Security({ ctx }) {
  const u = ctx.user;
  const pw = useForm({ current: '', next: '', confirm: '' });
  const [setup, setSetup] = useState(null);
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState(null);
  const [busy, setBusy] = useState(false);
  const sess = useLoad(() => api('/api/auth/sessions'));
  async function start() { const r = await act(() => api('/api/auth/2fa/setup', { method: 'POST' })); if (r) setSetup(r); }
  async function enable() {
    setBusy(true); const r = await act(() => api('/api/auth/2fa/enable', { method: 'POST', body: { code: code.replace(/\s/g, '') } }), t('Two-step verification is on'));
    setBusy(false); if (r) { setCodes(r.recovery_codes); setSetup(null); setCode(''); ctx.reloadMe(); }
  }
  async function disable() {
    const { ask } = await import('../../ui/kit.jsx');
    const d = await ask({ title: t('Turn off two-step verification'), submit: t('Turn off'), danger: true, initial: { password: '' },
      render: (v, set) => <Field label={t('Current password')}><PwInput autoComplete="current-password" value={v.password} onChange={(e) => set('password', e.target.value)} /></Field> });
    if (d && await act(() => api('/api/auth/2fa/disable', { method: 'POST', body: d }), t('Two-step verification is off'))) ctx.reloadMe();
  }
  const nDev = sess.data?.sessions?.length;
  return <>
    {/* v1.18: account security at a glance (from this account's own records) */}
    <Grid cols={3}>
      <Kpi icon="🛡" label={t('Two-step verification')} value={t(u.totp_enabled ? 'On' : 'Off')} tone={u.totp_enabled ? '' : 'warn'} sub={t(u.totp_enabled ? 'Your account has extra protection' : 'Turn it on for extra protection')} />
      <Kpi icon="💻" label={t('Signed-in devices')} value={nDev ?? '…'} sub={t('including this one')} />
      <Kpi icon="🌐" label={t('Language & theme')} value={LANGS.find((l) => l.code === ctx.lang)?.label || ctx.lang} sub={t(THEME_LABEL[ctx.theme] || ctx.theme)} />
    </Grid>
    <Grid cols={2}>
      <Card icon="🔐" title={<>{t('Two-step verification')} <Badge s={u.totp_enabled ? 'on' : 'off'}>{t(u.totp_enabled ? 'On' : 'Off')}</Badge></>}>
        <p className="muted small">{t('After your password, you also enter a 6-digit code from an authenticator app (Google Authenticator, Microsoft Authenticator, Authy, 2FAS…). This protects the account even if the password leaks.')}</p>
        {codes && <div className="alert medium"><span className="ai">🔑</span><div><b>{t('Save these recovery codes now')}</b><br /><small>{t('Each code works once if you lose your phone. They will not be shown again.')}</small>
          <div className="codes">{codes.map((c) => <code key={c}>{c}</code>)}</div>
          <Btn size="sm" onClick={() => { navigator.clipboard?.writeText(codes.join('\n')); toast(t('Copied')); }}>{t('Copy')}</Btn></div></div>}
        {!u.totp_enabled && !setup && <Btn kind="primary" onClick={start}>{t('Set up two-step verification')}</Btn>}
        {setup && <div className="form">
          <div className="qr-row"><TotpQr uri={setup.uri} /><p className="small">{t('Scan this QR code with your authenticator app, or type the key below.')}</p></div>
          <ol className="steps-list"><li>{t('Open your authenticator app and choose "Enter a setup key".')}</li>
            <li>{t('Account: {email} · Key:', { email: u.email })}<br /><code className="secret">{setup.secret.match(/.{1,4}/g).join(' ')}</code> <Btn size="sm" onClick={() => { navigator.clipboard?.writeText(setup.secret); toast(t('Copied')); }}>{t('Copy')}</Btn></li>
            <li>{t('On a phone with the app installed you can also tap:')} <a href={setup.uri}>{t('Open in authenticator')}</a></li>
            <li>{t('Enter the 6-digit code the app shows:')}</li></ol>
          <Field label={t('Code')}><input inputMode="numeric" autoComplete="one-time-code" maxLength={8} value={code} onChange={(e) => setCode(e.target.value)} /></Field>
          <div className="actions"><Btn kind="primary" busy={busy} onClick={enable}>{t('Verify and turn on')}</Btn><Btn onClick={() => setSetup(null)}>{t('Cancel')}</Btn></div>
        </div>}
        {u.totp_enabled ? <Btn kind="danger" onClick={disable}>{t('Turn off')}</Btn> : null}
      </Card>
      <Card icon="🔑" title={t('Change password')}>
        <form className="form" onSubmit={(e) => pw.submit(e, async (v) => {
          if (v.next !== v.confirm) throw new Error(t('The two new passwords do not match'));
          await api('/api/auth/password', { method: 'POST', body: { current: v.current, next: v.next } }); pw.setV({ current: '', next: '', confirm: '' }); sess.reload();
          return t('Password changed. Other devices were signed out.');
        })}>
          <Field label={t('Current password')}><PwInput required autoComplete="current-password" {...pw.bind('current')} /></Field>
          <Field label={t('New password')} hint={t('8+ characters with letters and numbers')}><PwInput required minLength={8} autoComplete="new-password" {...pw.bind('next')} /></Field>
          <Field label={t('Repeat new password')}><PwInput required minLength={8} autoComplete="new-password" {...pw.bind('confirm')} /></Field>
          <FormMsg msg={pw.msg} /><Btn kind="primary" type="submit" busy={pw.busy}>{t('Change password')}</Btn></form>
      </Card>
    </Grid>
    <SecurityQuestions ctx={ctx} />
    <Grid cols={2}>
      <Card icon="💻" title={t('Signed-in devices')} right={<Btn size="sm" onClick={async () => { if (await confirmAsk(t('Sign out other devices?'), t('Every other browser and phone will need to log in again.'), t('Sign out others'))) { const r = await act(() => api('/api/auth/sessions/revoke-others', { method: 'POST' })); if (r) { toast(t('{n} device(s) signed out', { n: r.revoked })); sess.reload(); } } }}>{t('Sign out others')}</Btn>}>
        <Loader state={sess}>{({ sessions }) => <Table cols={[{ label: t('Device'), render: (s) => <><span className="small">{deviceName(s.user_agent)}</span>{s.current && <> <Badge s="active">{t('this device')}</Badge></>}</> },
          { label: t('IP'), render: (s) => <span className="nowrap">{s.ip}</span> }, { label: t('Last active'), render: (s) => when(s.last_seen) }]} rows={sessions} rowKey={(s) => s.id} />}</Loader>
      </Card>
      <Card icon="⚙" title={t('Preferences')}>
        <p className="muted small">{t('Language and theme are saved to your account and follow you on every device. You can also change them from the top bar.')}</p>
        <Grid cols={2}>
          <Field label={t('Language')}><select value={ctx.lang} onChange={(e) => ctx.setLang(e.target.value)}>{LANGS.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}</select></Field>
          <Field label={t('Theme')}><select value={ctx.theme} onChange={(e) => ctx.changeTheme(e.target.value)}>{THEMES.map((x) => <option key={x} value={x}>{t(THEME_LABEL[x])}</option>)}</select></Field>
        </Grid>
        <p className="muted small">{t('Your data: we store only what is needed to run the service (DPDP Act 2023). To correct or delete your account, use Verification & support or contact the administrator.')}</p>
      </Card>
    </Grid>
    {!u.viewed_by && <MoreSettings ctx={ctx} />}
  </>;
}
void Check; void Empty;

export const sharedPages = (user) => ({
  group: 'Account',
  pages: [
    { key: 'me', title: 'My profile', icon: '👤', Comp: MyProfile },
    { key: 'notifications', title: 'Notifications', icon: '🔔', Comp: NotificationCenter },
    ...(user.role !== 'admin' ? [{ key: 'support', title: 'Verification & support', icon: '🛡', Comp: Support }, { key: 'staff', title: 'Staff accounts', icon: '👤', Comp: Staff, manager: true }, { ...trashPage, manager: true }] : []),
    { key: 'security', title: 'Security & preferences', icon: '🔐', Comp: SecurityCenter },
  ],
});

/* v1.11: two security questions, used on "Forgot password" */
export function SecurityQuestions({ ctx }) {
  const st = useLoad(() => api('/api/auth/security-questions'));
  const f = useForm({ q1: '', a1: '', q2: '', a2: '', password: '' });
  return <Loader state={st}>{({ options, set, q1, q2, updated_at }) => <Card icon="❓" title={t('Security questions')} right={<Badge s={set ? 'active' : 'pending'}>{t(set ? 'Set' : 'Not set')}</Badge>}>
    <p className="muted small">{t('Used on “Forgot password”: answer both to choose a new password. Pick answers that only you know and that do not change. Answers are stored only in scrambled (hashed) form; capital letters and extra spaces do not matter.')}</p>
    {set && <p className="small">{t('Your questions')}: <b>{t(q1)}</b> · <b>{t(q2)}</b> <span className="muted">({when(updated_at)})</span></p>}
    <form className="form" autoComplete="off" onSubmit={(e) => f.submit(e, async (v) => {
      const r = await api('/api/auth/security-questions', { method: 'POST', body: v }); f.setV({ q1: '', a1: '', q2: '', a2: '', password: '' }); st.reload(); return tr(r.message);
    })}>
      <Grid cols={2}>
        <Field label={t('Question 1')}><select required {...f.bind('q1')}><option value="">{t('Choose…')}</option>{options.map((o) => <option key={o} value={o} disabled={o === f.v.q2}>{t(o)}</option>)}</select></Field>
        <Field label={t('Answer 1')}><input required minLength={2} maxLength={120} autoComplete="off" {...f.bind('a1')} /></Field>
        <Field label={t('Question 2')}><select required {...f.bind('q2')}><option value="">{t('Choose…')}</option>{options.map((o) => <option key={o} value={o} disabled={o === f.v.q1}>{t(o)}</option>)}</select></Field>
        <Field label={t('Answer 2')}><input required minLength={2} maxLength={120} autoComplete="off" {...f.bind('a2')} /></Field>
      </Grid>
      {/* v1.18: browsers put the saved email into the text box just before a password box ("Answer 2").
          This hidden username box takes it instead, so answers are never pre-filled. */}
      <input type="text" name="username" autoComplete="username" value={ctx.user.email || ''} readOnly hidden aria-hidden="true" tabIndex={-1} />
      <Field label={t('Current password')}><PwInput required autoComplete="current-password" {...f.bind('password')} /></Field>
      <FormMsg msg={f.msg} />
      <div className="actions"><Btn kind="primary" type="submit" busy={f.busy}>{t(set ? 'Change questions' : 'Save questions')}</Btn>
        {set && <Btn kind="ghost" onClick={async () => { if (await confirmAsk(t('Remove security questions?'), t('You will not be able to use them on “Forgot password”.'), t('Remove'))) { await act(() => api('/api/auth/security-questions', { method: 'DELETE' })); st.reload(); } }}>{t('Remove')}</Btn>}</div>
    </form>
  </Card>}</Loader>;
}
