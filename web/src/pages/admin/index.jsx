import { useState, useEffect, useRef } from 'react';
import { api, fileToB64, download, openFile, downloadCSV } from '../../lib/api.js';
import { t, tr, fmt, pct, when, day, shortDate, currentLang } from '../../lib/i18n.js';
import { THEMES } from '../../lib/theme.js';
import { useLoad, Loader, Card, Kpi, Badge, Table, Empty, Btn, Grid, Toolbar, Field, PwInput, Check, FormMsg, useForm, act, ask, confirmAsk, toast, LineChart, BarChart, Tabs, useRecheck, orgType, SumStrip, tallyItems, autoDetail, KV } from '../../ui/kit.jsx';
import { trashPage } from '../shared/trash.jsx';
import { Ic } from '../../ui/icons.jsx';
import { HeroSide } from '../../ui/hero.jsx';
import { RankBars, BarChartMulti, TabBar, AlertList, Donut, ImpactTiles, MiniMonth } from '../../ui/blocks.jsx';
import { TrashBtn, trashSelect, trashItem, trashMany } from '../../ui/trash.jsx';
import { processLogo } from '../../ui/logoproc.js';
import { canDo } from '../../App.jsx';
import Cms from './cms.jsx';
import Updates from './updates.jsx';

import { adminSupportPage } from '../support/index.jsx';
import { appearancePage } from '../appearance/index.jsx';
import { loadLeaflet } from '../../lib/leaflet.js';
import { SlaTimer, AssignSelect, useAssignees } from '../v114/admin.jsx';
import { ExpiryCell } from '../shared/index.jsx';
import { NotificationCenter } from '../v122/notifications.jsx';
import { SecurityCenter as AccountSecurity } from '../v122/security.jsx';
import { MyProfile } from '../v122/profile.jsx';
import { AiCenter } from '../v122/ai.jsx';
import { OverviewCharts, Announcements as Announcements121, LanguageProgress, ReviewQueue } from '../v121/admin.jsx';

// v1.11: verifying an organisation without a document asks first
async function verifyOrg(o, verified) {
  try { await api(`/api/admin/organizations/${o.id}`, { method: 'PATCH', body: { verified } }); }
  catch (e) {
    if (!e.details?.no_documents) throw e;
    if (!(await confirmAsk(t('{o} has no document', { o: o.name }), t('No licence or registration document has been uploaded. Verified organisations rank higher in matching. Verify anyway?'), t('Verify anyway')))) throw new Error(t('Not verified'));
    await api(`/api/admin/organizations/${o.id}`, { method: 'PATCH', body: { verified, force: true } });
  }
}

const ROLE_INFO = { super: 'Super admin — everything', verifier: 'Verifier — approvals, organisations, documents, resets', moderator: 'Moderator — stories, messages, complaints, announcements', content: 'Content manager — website, branding, translations and software updates', analyst: 'Analyst — ML, reports and map' };
const THEME_LABEL = { system: 'System', light: 'Light', dark: 'Dark', night: 'Night', contrast: 'High contrast' };
const countOf = (arr, k, v) => arr.filter((x) => x[k] === v).reduce((a, x) => a + x.n, 0);
const reason = (label, minLength = 3) => ask({ title: label, submit: t('Save'), initial: { text: '' }, validate: (v) => (v.text.trim().length < minLength ? t('Please write a short reason') : null),
  render: (v, set) => <Field label={t('Reason / decision (sent to the organisation)')}><textarea rows={3} value={v.text} onChange={(e) => set('text', e.target.value)} /></Field> });

const Search = ({ value, onChange, placeholder }) => <input type="search" className="mgmt-search" placeholder={placeholder || t('Search…')} value={value} onChange={(e) => onChange(e.target.value)} aria-label={t('Search')} />;
const has = (q, ...xs) => !q || xs.some((x) => String(x ?? '').toLowerCase().includes(q.toLowerCase()));

/* =========================== overview =========================== */
// v1.06: setup checklist — shows what is connected and what still needs keys, with a link to fix each one
const CHECK = {
  ai_service: ['🧠', 'AI service (forecasts, AI Studio, logo tools)'], email: ['✉', 'Email (password reset, alerts)'], assistant_ai: ['✦', 'AI assistant key'], login_places: ['📍', 'Sign-in places (city / country)'],
  sms: ['📱', 'SMS alerts'], whatsapp: ['💬', 'WhatsApp alerts'], photo_text: ['🖼', 'Remove text from slide photos'], domain: ['🌐', 'Live website (domain and HTTPS)'],
};
function SetupCheck({ ctx }) {
  const st = useLoad(() => api('/api/admin/setup-check'), []);
  useRecheck(st, !!st.data?.checks?.some((c) => c.starting));
  const [hide, setHide] = useState(() => { try { return localStorage.getItem('wl_setup_hide') === '1'; } catch { return false; } });
  if (st.loading || st.error || !st.data) return null;
  const d = st.data;
  if (hide && !d.missing_required) return null;
  const toggle = () => { const v = !hide; setHide(v); try { localStorage.setItem('wl_setup_hide', v ? '1' : '0'); } catch { /* storage blocked */ } };
  return <section className="card setup-check">
    <div className="setup-head"><div><h3>{t('Setup checklist')}</h3><p className="muted small">{t('{n} of {t} ready', { n: d.ready, t: d.total })}</p></div>
      <div className="setup-bar" aria-hidden="true"><i style={{ width: `${(d.ready / d.total) * 100}%` }} /></div>
      {!d.missing_required && <Btn size="sm" onClick={toggle}>{t('Hide')}</Btn>}</div>
    <ul className="setup-list">{d.checks.map((c) => <li key={c.key} className={c.ok ? 'ok' : c.need ? 'need' : 'opt'}>
      <span className="setup-ic" aria-hidden="true">{CHECK[c.key][0]}</span>
      <div><b>{t(CHECK[c.key][1])}</b>{(!c.ok || c.note) && c.fix && <small>{t(c.fix)}</small>}</div>
      <span className="setup-st">{c.ok ? <Badge s="active">{t('Connected')}</Badge> : c.starting ? <Badge s="pending">{t('Starting…')}</Badge> : c.need ? <Badge s="pending">{t('Needed')}</Badge> : <Badge s="optional">{t('Optional')}</Badge>}
        {!c.ok && !c.starting && c.key !== 'domain' && canDo(ctx.user, c.page === 'integrations' ? 'settings' : 'ml') && <a className="btn btn-ghost btn-sm" href={`#${c.page}`}>{t('Set up')}</a>}</span>
    </li>)}</ul>
  </section>;
}

const RANGES = [[7, '7 days'], [30, '30 days'], [90, '90 days'], [365, '1 year']];
function Overview({ ctx }) {
  const [days, setDays] = useState(() => +(sessionStorage.getItem('wl_ovd') || 30));
  const st = useLoad(() => api('/api/admin/overview?days=' + days), [days], { live: ['notification', 'listing'] });
  const rl = t(RANGES.find((r) => r[0] === days)?.[1] || '30 days');
  return <Loader state={st}>{(o) => {
    const users = (role) => o.users.filter((u) => u.role === role && u.status === 'active').reduce((a, u) => a + u.n, 0);
    const wr = o.waste.prepared ? o.waste.wasted / o.waste.prepared : null;
    const queues = [['users', '👥', 'Pending approvals', o.pending, 'users'], ['documents', '📄', 'Documents to review', o.documents, 'documents'], ['complaints', '⚠', 'Open complaints', o.complaints, 'complaints'],
      ['resets', '🔑', 'Password reset requests', o.resets, 'resets'], ['messages', '✉', 'New messages', o.messages, 'messages'], ['stories', '📝', 'Stories to review', o.stories, 'stories']].filter((q) => canDo(ctx.user, q[4]));
    return <>
      {ctx.user.admin_role === 'super' && <SetupCheck ctx={ctx} />}
      {o.pending > 0 && canDo(ctx.user, 'users') && <div className="alert medium"><span className="ai">⏳</span><div>{t('{n} registration(s) waiting for approval.', { n: o.pending })} <a href="#users">{t('Review now →')}</a></div></div>}
      {(o.expiring?.listings > 0 || o.expiring?.documents > 0 || o.expiring?.overdue_complaints > 0) && <div className="alert high"><span className="ai">⏱</span><div>
        {o.expiring.listings > 0 && <div>{t('{n} open listing(s) expire within 2 hours and nobody has taken them yet.', { n: o.expiring.listings })} {canDo(ctx.user, 'listings') && <a href="#listings">{t('See listings →')}</a>}</div>}
        {o.expiring.documents > 0 && <div>{t('{n} approved document(s) expire within 30 days or have expired.', { n: o.expiring.documents })} {canDo(ctx.user, 'documents') && <a href="#documents">{t('See documents →')}</a>}</div>}
        {o.expiring.overdue_complaints > 0 && <div>{t('{n} complaint(s) are past their answer time.', { n: o.expiring.overdue_complaints })} {canDo(ctx.user, 'complaints') && <a href="#complaints">{t('See complaints →')}</a>}</div>}</div></div>}
      <div className="range-row"><span className="muted small">{t('Show figures for')}</span><div className="tabs-row" role="tablist">{RANGES.map(([d, l]) => <button key={d} role="tab" aria-selected={days === d} className={days === d ? 'on' : ''} onClick={() => { sessionStorage.setItem('wl_ovd', d); setDays(d); }}>{t(l)}</button>)}</div></div>
      <section className="attn-wrap card">
        <div className="attn-head"><h3 className="attn-title">{t('Needs your attention')}</h3>{queues.every((q) => !q[3]) && <span className="pill-ok">✓ {t('All clear — nothing waiting')}</span>}</div>
        <div className="attn">{queues.map(([k, ic, l, n]) => <a key={k} className={`attn-tile${n > 0 ? ' hot' : ''}`} href={`#${k}`}><span className="kpi-ic"><Ic i={ic} size={20} /></span><b>{n}</b><span>{t(l)}</span></a>)}</div>
      </section>
      <div className="kpi-tiles">
        {[['🍽', fmt(o.range_impact.meals), t('Meals delivered'), o.prev_meals ? trendTxt(o.range_impact.meals, o.prev_meals) : t('{n} rescues', { n: o.range_impact.rescues })],
          ['🏢', fmt((o.orgs.providers || 0) + (o.orgs.partners || 0)), t('Organisations'), t('{n} unverified', { n: o.orgs.unverified || 0 })],
          ['♻', wr === null ? '—' : pct(wr), t('Network waste rate'), t('{a} of {b} units', { a: fmt(o.waste.wasted), b: fmt(o.waste.prepared) })],
          ['🍱', fmt(countOf(o.listings, 'status', 'open')), t('Open listings'), t('{n} pickups in progress', { n: countOf(o.listings, 'status', 'reserved') + countOf(o.listings, 'status', 'picked_up') })],
          ['👥', fmt(o.users_total), t('Active users'), t('{n} pending', { n: o.pending })],
          ['🤝', fmt(users('ngo')), t('Active partner accounts'), t('{n} partner organisations', { n: o.orgs.partners || 0 })],
          ['🚚', fmt(o.impact.rescues), t('Completed pickups'), t('all time')],
          ['🧠', o.health.ai === null ? '—' : t(o.health.ai ? 'Active' : 'Off'), t('AI forecasting status'), o.health.ai ? t('AI service answering') : t('forecasts use the simple method')]].map(([ic, v, l, sub]) => <div key={l} className="kpi-tile"><Ic i={ic} size={34} /><b>{v}</b><span>{l}</span><small className={String(sub).startsWith('↓') ? 'down' : ''}>{sub}</small></div>)}
      </div>
      <div className="ov-row2" style={{ gridTemplateColumns: '1fr 1fr' }}>
        <Card icon="📈" title={t('Meals delivered analytics')} sub={t('Meals rescued and delivered over time')} right={<span className="muted small">{rl}</span>}>
          <LineChart labels={o.deliveries.map((d) => shortDate(d.date))} series={[{ name: t('meals'), values: o.deliveries.map((d) => d.meals) }]} /></Card>
        <Card icon="📊" title={t('Food waste analytics')} sub={t('Food logged as prepared vs wasted')} right={<span className="muted small">{rl}</span>}>
          {o.wasteTrend.length ? <BarChartMulti labels={o.wasteTrend.slice(-12).map((d) => shortDate(d.date))} series={[[t('Prepared'), o.wasteTrend.slice(-12).map((d) => d.prepared), 'var(--brand)'], [t('Wasted'), o.wasteTrend.slice(-12).map((d) => d.wasted), 'var(--c-amber)']]} /> : <Empty title={t('No data yet')} icon="📊" />}</Card>
      </div>
      <div className="ov-row3">
        <Card icon="✦" title={t('AI insights & predictions')} right={<span className="pill-ok">AI</span>}>
          <div className="rec-list">
            {wr !== null && <a className="rec" href="#reports"><span className="ri"><Ic i="📈" size={18} /></span><div><b>{t('Network waste rate {p}', { p: pct(wr) })}</b><small>{t('{a} of {b} units prepared were wasted in {r}', { a: fmt(o.waste.wasted), b: fmt(o.waste.prepared), r: rl })}</small></div></a>}
            {o.expiring?.listings > 0 && <a className="rec" href="#listings"><span className="ri"><Ic i="⚠" size={18} /></span><div><b>{t('Waste risk alerts')}</b><small>{t('{n} open listing(s) expire within 2 hours and nobody has taken them yet.', { n: o.expiring.listings })}</small></div></a>}
            {(o.orgs.unverified || 0) > 0 && <a className="rec" href="#orgs"><span className="ri"><Ic i="🎯" size={18} /></span><div><b>{t('Verify organisations')}</b><small>{t('{n} organisations unverified', { n: o.orgs.unverified })}</small></div></a>}
            {wr === null && !o.expiring?.listings && !(o.orgs.unverified > 0) && <p className="muted small">{t('Insights appear when kitchens log food and list surplus.')}</p>}
          </div></Card>
        <Card icon="🏆" title={t('Organisation performance (top 5)')} right={<a className="btn btn-ghost btn-sm" href="#reports">{t('View all')} →</a>}>
          <Table rows={o.top_orgs.map((x, i) => ({ ...x, i: i + 1 }))} rowKey={(x) => x.name} empty={t('No deliveries yet')} cols={[{ label: '#', key: 'i' }, { label: t('Organisation'), render: (x) => <b>{x.name}</b> }, { label: t('Meals delivered'), num: true, render: (x) => fmt(x.meals) }, { label: t('Pickups'), num: true, key: 'pickups' }]} /></Card>
        <Card icon="📍" title={t('City-wise food rescue')} right={<a className="btn btn-ghost btn-sm" href="#map">{t('View map')} →</a>}>
          <RankBars rows={o.cities.map((c) => [c.city, c.meals])} format={(v) => t('{n} meals', { n: fmt(v) })} empty={t('No deliveries yet')} /></Card>
      </div>
      <OverviewCharts />
      <div className="ov-row2">
        <Card icon="🕘" title={t('Recent activities')} right={canDo(ctx.user, 'audit') && <a className="btn btn-ghost btn-sm" href="#audit">{t('View all')} →</a>}>
          <div className="act-list">{o.recent.length ? o.recent.map((a, i) => <div key={i}><Ic i="📌" size={16} /><span>{t(a.action.replace(/_/g, ' '))}{a.user_name ? ` — ${a.user_name}` : ''}</span><small>{when(a.created_at)}</small></div>) : <p className="muted small">{t('No activity yet')}</p>}</div></Card>
        <Card icon="📶" title={t('System health')} right={canDo(ctx.user, 'system') && <a className="btn btn-ghost btn-sm" href="#system">{t('View details')} →</a>}>
          <div className="health-strip">
            {[['🖥', 'Backend API', true, 'Online'], ['💾', 'Database', o.health.db, 'Healthy'], ['🧠', 'AI service', o.health.ai, o.health.ai ? 'Active' : 'Off'], ['✉', 'Email service', o.health.email, o.health.email ? 'Connected' : 'Not set up'],
              ['📨', 'SMS service', o.health.sms, o.health.sms ? 'Connected' : 'Not set up'], ['💬', 'WhatsApp', o.health.whatsapp, o.health.whatsapp ? 'Connected' : 'Not set up']].map(([ic, l, ok, txt]) =>
              <div key={l}><span><Ic i={ic} size={16} /> {t(l)}</span><b><i className={`ok-dot2${ok ? '' : ok === false ? ' off' : ' off'}`} /> {t(txt)}</b></div>)}
            <div><span><Ic i="🗓" size={16} /> {t('Last backup')}</span><b>{o.health.last_backup ? when(o.health.last_backup) : t('none yet')}</b></div>
            <div><span><Ic i="⚠" size={16} /> {t('Errors (24 h)')}</span><b><i className={`ok-dot2${o.health.errors_24h ? ' bad' : ''}`} /> {fmt(o.health.errors_24h)}</b></div>
          </div>
          <p className="muted small">{t('Running {v}', { v: o.version.label })} — {(currentLang() !== 'en' && o.version.titles?.[currentLang()]) || o.version.title}. <a href="#updates">{t('See all updates →')}</a></p></Card>
      </div>
      <HeroSide><div className="hello-stats">
        <div><Ic i="🍽" size={24} /><b>{fmt(o.impact.meals)}</b><small>{t('Meals rescued')}</small></div>
        <div><Ic i="♻" size={24} /><b>{fmt(o.impact.rescues)}</b><small>{t('Completed rescues')}</small></div>
        <div><Ic i="👥" size={24} /><b>{fmt(o.users_total)}</b><small>{t('Total users')}</small></div></div></HeroSide>
    </>;
  }}</Loader>;
}

const trendTxt = (a, b) => { const p = b ? (a - b) / b : 0; return `${p >= 0 ? '↑' : '↓'} ${pct(Math.abs(p))} ${t('vs previous period')}`; };

/* =========================== users =========================== */
function Users({ ctx }) {
  const [f, setF] = useState(() => JSON.parse(sessionStorage.getItem('wl_uf') || '{}'));
  const [qIn, setQIn] = useState(f.q || '');
  useEffect(() => { const h = setTimeout(() => setF((x) => ({ ...x, q: qIn })), 350); return () => clearTimeout(h); }, [qIn]);
  useEffect(() => sessionStorage.setItem('wl_uf', JSON.stringify(f)), [f]);
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  const st = useLoad(() => api('/api/admin/users' + (qs ? '?' + qs : '')), [qs]);
  // v1.11: verifying without any uploaded document asks first ("verify anyway")
  const patchUser = async (u, body) => {
    try { await api(`/api/admin/users/${u.id}`, { method: 'PATCH', body }); }
    catch (e) {
      if (!e.details?.no_documents) throw e;
      if (!(await confirmAsk(t('{o} has no document', { o: u.org_name || u.name }), t('No licence or registration document has been uploaded. Verify anyway? You can also approve the account now and verify after a document arrives.'), t('Verify anyway')))) {
        await api(`/api/admin/users/${u.id}`, { method: 'PATCH', body: { ...body, verify_org: undefined } }); return;
      }
      await api(`/api/admin/users/${u.id}`, { method: 'PATCH', body: { ...body, force: true } });
    }
  };
  const upd = (u, body) => act(async () => { await patchUser(u, body); st.reload(); }, t('User updated'));
  const many = (body, okText) => async (rows) => {
    let n = 0; for (const u of rows) { try { await patchUser(u, body); n++; } catch (e) { toast(`${u.name}: ${e.message}`, 'err'); } }
    if (n) toast(okText(n)); st.reload(); return true;
  };
  const bulk = { can: (u) => u.id !== ctx.user.id, actions: [
    { label: `✓ ${t('Approve & verify')}`, kind: 'primary', run: many({ status: 'active', verify_org: true }, (n) => t('{n} users approved', { n })) },
    { label: t('Suspend'), run: async (rows) => ((await confirmAsk(t('Suspend {n} users?', { n: rows.length }), t('They are signed out everywhere and cannot log in.'), t('Suspend'))) ? many({ status: 'suspended' }, (n) => t('{n} users suspended', { n }))(rows) : false) },
    { label: `🗑 ${t('Move to trash')}`, kind: 'danger', run: (rows) => trashMany('user', rows, { onDone: st.reload }) },
  ] };
  return <>
    <Card><Toolbar><input className="grow" placeholder={t('Search name, email, organisation…')} value={qIn} onChange={(e) => setQIn(e.target.value)} aria-label={t('Search')} /></Toolbar>
      <div className="pl-chips" role="group" aria-label={t('Status')}>{['', 'pending', 'active', 'suspended'].map((x) => <button key={'s' + x} className={`pl-chip${(f.status || '') === x ? ' on' : ''}`} onClick={() => setF({ ...f, status: x })}>{t(x || 'All statuses')}</button>)}</div>
      <div className="pl-chips" role="group" aria-label={t('Role')}>{['', 'provider', 'ngo', 'admin'].map((x) => <button key={'r' + x} className={`pl-chip${(f.role || '') === x ? ' on' : ''}`} onClick={() => setF({ ...f, role: x })}>{t(x || 'All roles')}</button>)}</div></Card>
    <Loader state={st}>{({ users }) => <><SumStrip items={[[t('Shown'), fmt(users.length)], [t('Pending approval'), fmt(users.filter((u) => u.status === 'pending').length), users.some((u) => u.status === 'pending') ? 'warn' : ''], [t('Active'), fmt(users.filter((u) => u.status === 'active').length)], [t('Suspended'), fmt(users.filter((u) => u.status === 'suspended').length)], [t('Two-step on'), fmt(users.filter((u) => u.totp_enabled).length)]]} /><Card icon="👥" title={t('Users')} right={<span className="muted small">{t('{n} shown', { n: users.length })}</span>}>
      <Table detail={autoDetail} cols={[{ label: t('User'), render: (u) => <><b>{u.name}</b><br /><small className="muted">{u.email}</small></> }, { label: t('Role'), render: (u) => <Badge s={u.role} /> },
        { label: t('Organisation'), render: (u) => (u.org_name ? <>{u.org_name} {u.verified ? '✅' : ''}<br /><small className="muted">{orgType(u.org_type)} · {u.city || ''}</small></> : '—') },
        { label: t('Status'), render: (u) => <><Badge s={u.status} />{u.locked_until && new Date(u.locked_until.replace(' ', 'T') + 'Z') > new Date() ? <> <Badge s="locked" /></> : null}{u.totp_enabled ? <> <span title={t('Two-step verification on')}>🔐</span></> : null}</> },
        { label: t('Joined'), render: (u) => when(u.created_at) },
        { label: '', render: (u) => (u.id === ctx.user.id ? <small className="muted">{t('you')}</small> : <div className="actions">
          {u.status === 'pending' && <><Btn size="sm" kind="primary" onClick={() => upd(u, { status: 'active', verify_org: true })}>{t('Approve & verify')}</Btn>{u.org_name && <Btn size="sm" onClick={() => upd(u, { status: 'active' })}>{t('Approve only')}</Btn>}<Btn size="sm" kind="danger" onClick={() => upd(u, { status: 'suspended' })}>{t('Reject')}</Btn></>}
          {u.status === 'active' && <Btn size="sm" kind="danger" onClick={async () => { if (await confirmAsk(t('Suspend {name}?', { name: u.name }), t('They are signed out everywhere and cannot log in.'), t('Suspend'))) upd(u, { status: 'suspended' }); }}>{t('Suspend')}</Btn>}
          {u.status === 'suspended' && <Btn size="sm" onClick={() => upd(u, { status: 'active' })}>{t('Reactivate')}</Btn>}
          {u.locked_until && <Btn size="sm" onClick={() => act(async () => { await api(`/api/admin/users/${u.id}/unlock`, { method: 'POST' }); st.reload(); }, t('Account unlocked'))}>{t('Unlock')}</Btn>}
          {u.status === 'active' && <Btn size="sm" onClick={() => act(async () => { const r = await api(`/api/admin/users/${u.id}/revoke-sessions`, { method: 'POST' }); toast(t('{n} device(s) signed out', { n: r.revoked })); })}>{t('Sign out devices')}</Btn>}
          {u.status !== 'active' && <TrashBtn kind="user" id={u.id} onDone={st.reload} />}
          {u.role !== 'admin' && (ctx.user.admin_role || 'super') === 'super' && <Btn size="sm" title={t('Open the panel exactly as this user sees it (read-only)')} onClick={() => act(async () => { await api(`/api/admin/view-as/${u.id}`, { method: 'POST' }); window.open('/app', '_blank', 'noopener'); })}>👁 {t('View as')}</Btn>}
        </div>) }]} rows={users} select={bulk} empty={t('No users match')} />
      <p className="muted small">{t('To remove someone: suspend first (they are signed out at once), then move them to the trash. Restore from Trash within 30 days if it was a mistake.')}</p>
    </Card></>}</Loader>
  </>;
}

function Orgs({ ctx }) {
  const st = useLoad(() => api('/api/admin/organizations'));
  const [kind, setKind] = useState('all');
  const [q, setQ] = useState('');
  // v1.08: change an organisation's plan by hand (for example after an offline payment)
  async function changePlan(o) {
    const { plans } = await api('/api/admin/plans').catch(() => ({ plans: [] }));
    if (!plans.length) return toast(t('No plans are set up yet (Integrations → Billing).'), 'err');
    const d = await ask({ title: t('Plan for {x}', { x: o.name }), submit: t('Save'), initial: { plan: o.plan || plans[0].id },
      render: (v, set) => <Field label={t('Plan')}><select value={v.plan} onChange={(e) => set('plan', e.target.value)}>{plans.map((p) => <option key={p.id} value={p.id}>{p.name || p.id}</option>)}</select></Field> });
    if (d && await act(() => api(`/api/admin/organizations/${o.id}/plan`, { method: 'PATCH', body: { plan: d.plan } }), t('Organisation updated'))) st.reload();
  }
  return <Loader state={st}>{({ organizations }) => {
    const count = (f) => organizations.filter(f).length;
    const kitchens = count((o) => o.kind === 'provider'), ngos = count((o) => o.kind === 'partner'), unverified = count((o) => !o.verified);
    const chips = [['all', 'All', organizations.length], ['provider', 'Kitchens', kitchens], ['partner', 'NGOs', ngos], ['unverified', 'Needs verification', unverified]];
    const rows = organizations.filter((o) => (kind === 'all' ? true : kind === 'unverified' ? !o.verified : o.kind === kind) && has(q, o.name, o.city, orgType(o.org_type)));
    return <>
      <Grid cols={4}><Kpi icon="🏢" label={t('Organisations')} value={fmt(organizations.length)} /><Kpi icon="🍳" label={t('Kitchens')} value={fmt(kitchens)} /><Kpi icon="🤝" label={t('NGOs')} value={fmt(ngos)} />
        <Kpi icon="🔎" tone={unverified ? 'warn' : ''} label={t('Needs verification')} value={fmt(unverified)} sub={t('{n} verified', { n: organizations.length - unverified })} /></Grid>
      <Card title={t('Organisations')} right={<><Search value={q} onChange={setQ} placeholder={t('Search name or city…')} /><div className="pl-chips" role="group" aria-label={t('Filter')}>{chips.map(([k, l, c]) => <button key={k} className={`pl-chip${kind === k ? ' on' : ''}`} onClick={() => setKind(k)}>{t(l)} <b>{c}</b></button>)}</div></>}>
        <Table detail={autoDetail} cols={[{ label: t('Organisation'), render: (o) => <><b>{o.name}</b><br /><small className="muted">{orgType(o.org_type)} · {o.city || ''}</small></> }, { label: t('Type'), render: (o) => <Badge s={o.kind} /> },
          { label: t('Location'), render: (o) => (o.lat !== null ? <a target="_blank" rel="noopener noreferrer" href={`https://www.google.com/maps?q=${o.lat},${o.lng}`}>{fmt(o.lat, 3)}, {fmt(o.lng, 3)} ↗</a> : <span className="muted">{t('not set')}</span>) },
          { label: t('Capacity'), num: true, render: (o) => (o.capacity_meals ? fmt(o.capacity_meals) : '—') }, { label: t('Listings'), key: 'listings', num: true },
          { label: t('Meals donated / received'), num: true, render: (o) => fmt(o.kind === 'provider' ? o.meals_donated : o.meals_received) },
          { label: t('Verified'), render: (o) => <Badge s={o.verified ? 'verified' : 'unverified'} /> },
          { label: '', render: (o) => <div className="actions">{canDo(ctx.user, 'settings') && ctx.user.flags?.billing !== false && <Btn size="sm" onClick={() => changePlan(o)}>{t('Plan')}{o.plan ? `: ${o.plan}` : ''}</Btn>}<Btn size="sm" kind={o.verified ? 'ghost' : 'primary'} onClick={() => act(async () => { await verifyOrg(o, !o.verified); st.reload(); }, t('Organisation updated'))}>{t(o.verified ? 'Remove verification' : 'Verify')}</Btn>{o.id !== ctx.user.org_id && <TrashBtn kind="organization" id={o.id} onDone={st.reload} />}</div> }]} rows={rows} empty={t('No organisations in this view')}
          select={{ actions: [{ label: `✓ ${t('Verify')}`, kind: 'primary', run: async (sel) => { for (const o of sel) await verifyOrg(o, true).catch((e) => toast(e.message, 'err')); toast(t('{n} organisations verified', { n: sel.length })); st.reload(); return true; } }] }} />
        <p className="muted small">{t('Moving an organisation to the trash also moves its people, menu, logs and listings — the warning shows exactly how much. Everything comes back on restore.')}</p>
      </Card></>;
  }}</Loader>;
}

function Listings() {
  const [s, setS] = useState(sessionStorage.getItem('wl_ls') || '');
  const [shown, setShown] = useState(50);
  const [q, setQ] = useState('');
  const st = useLoad(() => api('/api/admin/listings' + (s ? '?status=' + s : '')), [s], { live: ['listing'] });
  async function cancel(l) {
    const d = await reason(t('Cancel “{x}”', { x: l.title }));
    if (d && await act(() => api(`/api/admin/listings/${l.id}`, { method: 'PATCH', body: { status: 'cancelled', reason: d.text } }), t('Listing cancelled — the kitchen and NGO were told'))) st.reload();
  }
  const choose = (v) => { sessionStorage.setItem('wl_ls', v); setS(v); setShown(50); };
  const statuses = ['open', 'reserved', 'picked_up', 'delivered', 'expired', 'cancelled'];
  return <>
    <Card><div className="pl-chips" role="group" aria-label={t('Status')}>{['', ...statuses].map((x) => <button key={x || 'all'} className={`pl-chip${s === x ? ' on' : ''}`} onClick={() => choose(x)}>{t(x ? x.replace('_', ' ') : 'All statuses')}</button>)}</div></Card>
    <Loader state={st}>{({ listings: all }) => { const listings = all.filter((l) => has(q, l.title, l.provider_name, l.partner_name, l.city)); return <><SumStrip items={[[t('Listings shown'), fmt(all.length)], [t('Open'), fmt(all.filter((l) => l.status === 'open').length)], [t('Reserved'), fmt(all.filter((l) => l.status === 'reserved').length)], [t('Delivered'), fmt(all.filter((l) => l.status === 'delivered').length)], [t('Expired'), fmt(all.filter((l) => l.status === 'expired').length), all.some((l) => l.status === 'expired') ? 'warn' : '']]} /><Card icon="🍱" title={t('Surplus listings')} right={<><Search value={q} onChange={(x) => { setQ(x); setShown(50); }} placeholder={t('Search food, kitchen or NGO…')} /><span className="muted small">{t('Showing {a} of {b}', { a: Math.min(shown, listings.length), b: listings.length })}</span></>}><Table detail={autoDetail} rows={listings.slice(0, shown)} cols={[{ label: t('Listing'), render: (l) => <><b>{l.title}</b><br /><small className="muted">~{l.meals_estimate} {t('meals')} · {fmt(l.quantity, 1)} {t(l.unit)}</small></> },
      { label: t('Provider'), render: (l) => <>{l.provider_name}<br /><small className="muted">{l.city || ''}</small></> }, { label: t('Created'), render: (l) => when(l.created_at) }, { label: t('Best before'), render: (l) => when(l.best_before) },
      { label: t('Requests'), key: 'requests', num: true }, { label: t('Partner'), render: (l) => l.partner_name || '—' }, { label: t('Status'), render: (l) => <Badge s={l.status} /> },
      { label: '', render: (l) => (['open', 'reserved'].includes(l.status) ? <Btn size="sm" kind="danger" title={t('Stop this listing (for example unsafe or wrong food)')} onClick={() => cancel(l)}>{t('Cancel')}</Btn> : null) }]} empty={t('No listings')} />
      {listings.length > shown && <div style={{ textAlign: 'center', marginTop: 12 }}><Btn size="sm" onClick={() => setShown((n) => n + 50)}>{t('Show 50 more')}</Btn></div>}</Card></>; }}</Loader>
  </>;
}

function Stories() {
  const st = useLoad(() => api('/api/admin/stories'));
  const f = useForm({ title: '', body: '' });
  const set = async (s, status) => {
    let review_note;
    if (status === 'rejected') {
      const d = await ask({ title: t('Not publishing “{t}”', { t: s.title }), submit: t('Save'), initial: { note: '' }, render: (v, set2) => <Field label={t('Note for the organisation')} hint={t('what to change; they see this')}><textarea rows={3} maxLength={400} value={v.note} onChange={(e) => set2('note', e.target.value)} /></Field>,
        validate: (v) => (!v.note.trim() ? t('Write a short note so the organisation knows what to change') : null) });
      if (!d) return; review_note = d.note;
    }
    if (await act(() => api(`/api/admin/stories/${s.id}`, { method: 'PATCH', body: { status, review_note } }), t('Story updated'))) st.reload();
  };
  const consentOf = (s) => { try { return JSON.parse(s.consent || 'null'); } catch { return null; } };
  const mediaOf = (s) => { try { return JSON.parse(s.media || '[]'); } catch { return []; } };
  return <>
    <Card title={t('Publish a story')}><form className="form" onSubmit={(e) => f.submit(e, async (v) => { await api('/api/admin/stories', { method: 'POST', body: v }); f.setV({ title: '', body: '' }); st.reload(); return t('Story published'); })}>
      <Field label={t('Title')}><input required minLength={5} maxLength={120} {...f.bind('title')} /></Field><Field label={t('Story')}><textarea rows={3} required minLength={20} maxLength={2000} {...f.bind('body')} /></Field>
      <FormMsg msg={f.msg} /><Btn kind="primary" type="submit" busy={f.busy}>{t('Publish')}</Btn></form></Card>
    <Loader state={st}>{({ stories }) => <><SumStrip items={tallyItems(stories, 'status')} /><Card title={t('All stories')} right={<span className="muted small">{t('Only published stories appear on the website')}</span>}>
      <Table detail={autoDetail} cols={[{ label: t('Story'), render: (s) => <><b>{s.title}</b><br /><small className="muted">{s.body.slice(0, 140)}{s.body.length > 140 ? '…' : ''}</small>
          {mediaOf(s).length > 0 && <div className="actions">{mediaOf(s).map((m) => <button key={m} className="as-link small" onClick={() => act(() => openFile(`/api/public/stories/${s.id}/photo/${m}`))}>🖼 {t('Photo')}</button>)}</div>}
          {s.review_note && <><br /><small>📝 {s.review_note}</small></>}</> }, { label: t('From'), render: (s) => s.org_name || s.author || t('Admin') },
        { label: t('Consent'), render: (s) => { const c = consentOf(s); return !s.org_id ? '—' : c ? <small className="ok-txt">✓ {t('confirmed')}{c.photo_people ? ' · ' + t('photos') : ''}<br /><span className="muted">{t('version {v}', { v: c.version })}</span></small> : <small className="warn-txt">{t('not recorded (sent before v1.19)')}</small>; } },
        { label: t('Date'), render: (s) => when(s.created_at) }, { label: t('Status'), render: (s) => <Badge s={s.status} /> },
        { label: '', render: (s) => <div className="actions">{s.status !== 'published' && <Btn size="sm" kind="primary" onClick={() => set(s, 'published')}>{t('Publish')}</Btn>}{s.status !== 'rejected' && <Btn size="sm" onClick={() => set(s, 'rejected')}>{t(s.status === 'published' ? 'Unpublish' : 'Reject')}</Btn>}
          <TrashBtn kind="story" id={s.id} onDone={st.reload} /></div> }]} rows={stories} select={trashSelect('story', st.reload, [{ label: `✓ ${t('Publish')}`, kind: 'primary', run: async (rows) => { for (const x of rows) await api(`/api/admin/stories/${x.id}`, { method: 'PATCH', body: { status: 'published' } }).catch((e) => toast(e.message, 'err')); toast(t('{n} stories published', { n: rows.length })); st.reload(); return true; } }])} empty={t('No stories yet')} />
    </Card></>}</Loader>
  </>;
}

function Messages() {
  const st = useLoad(() => api('/api/admin/messages'), [], { live: ['notification'] });
  const [q, setQ] = useState('');
  const set = (m, status) => act(async () => { await api(`/api/admin/messages/${m.id}`, { method: 'PATCH', body: { status } }); st.reload(); });
  const reply = (m) => { if (m.status === 'new') set(m, 'read'); location.href = `mailto:${m.email}?subject=${encodeURIComponent('Re: ' + (m.subject || t('Your message')))}&body=${encodeURIComponent(`\n\n---\n${m.name} ${t('wrote')}:\n${m.message}`)}`; };
  const del = (m) => trashItem('message', m.id, { onDone: st.reload });
  const markAll = (status, okText) => async (rows) => { for (const m of rows) await api(`/api/admin/messages/${m.id}`, { method: 'PATCH', body: { status } }).catch((e) => toast(e.message, 'err')); toast(okText(rows.length)); st.reload(); return true; };
  return <Loader state={st}>{({ messages: all }) => { const messages = all.filter((m) => has(q, m.name, m.email, m.subject, m.message)); return <><SumStrip items={tallyItems(all, 'status')} /><Card title={t('Contact messages')} right={<Search value={q} onChange={setQ} placeholder={t('Search name, email or text…')} />}>
    <Table detail={autoDetail} cols={[{ label: t('From'), render: (m) => <><b>{m.name}</b><br /><a href={`mailto:${m.email}`}>{m.email}</a></> }, { label: t('Message'), render: (m) => <>{m.subject && <><b>{m.subject}</b><br /></>}<span className="small">{m.message}</span></> },
      { label: t('Received'), render: (m) => when(m.created_at) }, { label: t('Status'), render: (m) => <Badge s={m.status} /> },
      { label: '', render: (m) => <div className="actions">{m.status === 'new' && <Btn size="sm" onClick={() => set(m, 'read')}>{t('Mark read')}</Btn>}<Btn size="sm" onClick={() => reply(m)}>✉ {t('Reply')}</Btn>{m.status !== 'resolved' && <Btn size="sm" kind="primary" onClick={() => set(m, 'resolved')}>{t('Resolve')}</Btn>}<Btn size="sm" kind="danger" title={t('Move to trash')} aria-label={t('Move to trash')} onClick={() => del(m)}>🗑</Btn></div> }]} rows={messages} select={trashSelect('message', st.reload, [{ label: t('Mark read'), run: markAll('read', (n) => t('{n} marked as read', { n })) }, { label: `✓ ${t('Resolve')}`, kind: 'primary', run: markAll('resolved', (n) => t('{n} resolved', { n })) }])} empty={t(all.length ? 'No messages match' : 'No messages yet')} />
  </Card></>; }}</Loader>;
}

function Complaints() {
  const st = useLoad(() => api('/api/admin/complaints'), [], { live: ['notification'] });
  const as = useAssignees();
  async function set(c, status) {
    const body = { status };
    if (status !== 'investigating') { const d = await reason(status === 'resolved' ? t('Resolve complaint') : t('Dismiss complaint')); if (!d) return; body.resolution = d.text; }
    if (await act(() => api(`/api/admin/complaints/${c.id}`, { method: 'PATCH', body }), t('Complaint updated'))) st.reload();
  }
  return <Loader state={st}>{({ complaints, counts }) => <>
    {counts.length > 0 && <div className="alert medium"><span className="ai">⚠</span><div><b>{t('Repeat reports:')}</b> {counts.map((c) => `${c.name} (${c.n})`).join(', ')}. {t('Consider suspending or re-verifying.')}</div></div>}
    <SumStrip items={tallyItems(complaints, 'status')} />
    <Card title={t('Complaints & food safety incidents')}>
      <Table detail={autoDetail} cols={[{ label: t('Date'), render: (c) => when(c.created_at) }, { label: t('Type'), render: (c) => <Badge s={c.kind} /> },
        { label: t('From → against'), render: (c) => <>{c.from_name || '—'} → <b>{c.against_name || '—'}</b>{c.listing_title && <><br /><small className="muted">{c.listing_title}</small></>}</> },
        { label: t('Details'), render: (c) => <><span className="small">{c.description}</span>{c.resolution && <><br /><small className="muted">{t('Decision')}: {c.resolution}</small></>}</> },
        { label: t('Status'), render: (c) => <><Badge s={c.status} /><br /><SlaTimer c={c} hours={as.data?.sla_hours} /></> },
        { label: t('Assigned to'), render: (c) => <AssignSelect c={c} admins={as.data?.admins || []} onDone={st.reload} /> },
        { label: '', render: (c) => (['open', 'investigating'].includes(c.status) ? <div className="actions">{c.status === 'open' && <Btn size="sm" onClick={() => set(c, 'investigating')}>{t('Investigate')}</Btn>}
          <Btn size="sm" kind="primary" onClick={() => set(c, 'resolved')}>{t('Resolve')}</Btn><Btn size="sm" onClick={() => set(c, 'dismissed')}>{t('Dismiss')}</Btn></div> : null) }]} rows={complaints} empty={t('No complaints — good news')} />
    </Card>
  </>}</Loader>;
}

function Documents() {
  const st = useLoad(() => api('/api/admin/documents'));
  async function set(d, status) {
    const body = { status };
    if (status === 'rejected') { const r = await reason(t('Reject document')); if (!r) return; body.review_note = r.text; }
    if (await act(() => api(`/api/admin/documents/${d.id}`, { method: 'PATCH', body }), t('Document reviewed'))) st.reload();
  }
  return <Loader state={st}>{({ documents }) => <><SumStrip items={[[t('Waiting for review'), fmt(documents.filter((d) => d.status === 'pending').length), documents.some((d) => d.status === 'pending') ? 'warn' : ''], [t('Approved'), fmt(documents.filter((d) => d.status === 'approved').length)], [t('Rejected'), fmt(documents.filter((d) => d.status === 'rejected').length)], [t('Expiring in 30 days'), fmt(documents.filter((d) => d.expires_on && Date.parse(d.expires_on) - Date.now() < 30 * 864e5 && Date.parse(d.expires_on) > Date.now()).length)], [t('Expired'), fmt(documents.filter((d) => d.expires_on && Date.parse(d.expires_on + 'T23:59:59') < Date.now()).length)]]} /><Card icon="📄" title={t('Verification documents')}>
    <Table detail={autoDetail} cols={[{ label: t('Organisation'), render: (d) => <><b>{d.org_name}</b> {d.verified ? '✅' : ''}<br /><small className="muted">{orgType(d.org_type)}</small></> },
      { label: t('Document'), render: (d) => <>{t(d.doc_type)}<br /><small className="muted">{d.filename}</small></> }, { label: t('Uploaded'), render: (d) => when(d.created_at) },
      { label: t('Valid until'), render: (d) => <ExpiryCell d={d} onSave={async (x) => { await api(`/api/admin/documents/${d.id}/expiry`, { method: 'POST', body: { expires_on: x } }); st.reload(); }} /> },
      { label: t('Status'), render: (d) => <><Badge s={d.status} />{d.review_note && <><br /><small className="muted">{d.review_note}</small></>}</> },
      { label: '', render: (d) => <div className="actions"><Btn size="sm" onClick={() => openFile(`/api/files/${d.media_id}`).catch((e) => toast(e.message, 'err'))}>{t('View')}</Btn>
        {d.status === 'pending' && <><Btn size="sm" kind="primary" onClick={() => set(d, 'approved')}>{t('Approve & verify')}</Btn><Btn size="sm" kind="danger" onClick={() => set(d, 'rejected')}>{t('Reject')}</Btn></>}</div> }]} rows={documents} select={{ can: (d) => d.status === 'pending', actions: [{ label: `✓ ${t('Approve & verify')}`, kind: 'primary', run: async (rows) => { let n = 0; for (const d of rows) { try { await api(`/api/admin/documents/${d.id}`, { method: 'PATCH', body: { status: 'approved' } }); n++; } catch (e) { toast(e.message, 'err'); } } if (n) toast(t('{n} documents approved', { n })); st.reload(); return true; } }] }} empty={t('No documents uploaded yet')} />
  </Card></>}</Loader>;
}

function Resets() {
  const st = useLoad(() => api('/api/admin/password-resets'));
  async function issue(r) {
    const res = await act(() => api(`/api/admin/password-resets/${r.id}/issue`, { method: 'POST' })); if (!res) return;
    await ask({ title: t('Reset link (valid 24 hours)'), submit: t('Done'), render: () => <><p className="muted small">{t('Copy this link and send it to the user. It is shown only once.')}</p>
      <input readOnly value={res.link} onFocus={(e) => e.target.select()} className="full" /><Btn size="sm" onClick={() => { navigator.clipboard?.writeText(res.link); toast(t('Copied')); }}>{t('Copy link')}</Btn></> });
    st.reload();
  }
  // v1.11: send the link straight to the registered email (plus an SMS note when SMS is connected)
  async function sendMail(r) {
    if (!(await confirmAsk(t('Email a reset link to {e}?', { e: r.email }), t('Check first that the request is genuine (for example by phone). The link works once and expires in 24 hours.'), t('Send')))) return;
    const res = await act(() => api(`/api/admin/password-resets/${r.id}/send`, { method: 'POST' })); if (res) { toast(tr(res.message)); st.reload(); }
  }
  return <Loader state={st}>{({ resets }) => <><SumStrip items={[[t('Waiting'), fmt(resets.filter((r) => r.status === 'requested').length), resets.some((r) => r.status === 'requested') ? 'warn' : ''], [t('Link sent'), fmt(resets.filter((r) => r.status === 'link_issued').length)], [t('Used'), fmt(resets.filter((r) => r.status === 'used').length)], [t('All requests'), fmt(resets.length)]]} /><Card icon="🔑" title={t('Password reset requests')}>
    <p className="muted small">{t('People who could not reset their password with security questions or a code ask here. Check that the request is genuine (for example by phone), then email them a one-time link (valid 24 hours), or create the link and send it yourself.')}</p>
    <Table detail={autoDetail} cols={[{ label: t('User'), render: (r) => <><b>{r.name}</b><br /><small className="muted">{r.email} · {t(r.role)}</small></> }, { label: t('Requested'), render: (r) => when(r.created_at) },
      { label: t('Status'), render: (r) => <><Badge s={r.status} />{r.expires_at && r.status === 'link_issued' && <><br /><small className="muted">{t('expires {when}', { when: when(r.expires_at) })}</small></>}</> },
      { label: '', render: (r) => (['requested', 'link_issued'].includes(r.status) ? <div className="actions"><Btn size="sm" kind="primary" onClick={() => sendMail(r)}>✉ {t('Email the link')}</Btn><Btn size="sm" onClick={() => issue(r)}>{t(r.status === 'requested' ? 'Create link' : 'New link')}</Btn></div> : null) }]} rows={resets} empty={t('No reset requests')} />
  </Card></>}</Loader>;
}

/* =========================== insights =========================== */
function Reports() {
  const [range, setRange] = useState({ from: '', to: '' });
  const [draft, setDraft] = useState({});
  const st = useLoad(() => api(`/api/admin/reports?from=${range.from}&to=${range.to}`), [range]);
  return <Loader state={st}>{(r) => {
    const meals = r.byMonth.reduce((a, m) => a + (m.meals || 0), 0), rescues = r.byMonth.reduce((a, m) => a + m.rescues, 0);
    const csv = (k) => { if (!downloadCSV(`${k}_${r.from}_${r.to}`, r[k])) toast(t('Nothing to export'), 'warn'); };
    const who = (p) => <><b>{p.name}</b><br /><small className="muted">{p.city || ''}</small></>;
    return <>
      <Card><Toolbar><Field label={t('From')}><input type="date" value={draft.from || r.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} /></Field>
        <Field label={t('To')}><input type="date" value={draft.to || r.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} /></Field>
        <Btn onClick={() => setRange({ from: draft.from || r.from, to: draft.to || r.to })}>{t('Apply')}</Btn><span className="grow" />
        <Btn size="sm" onClick={() => window.print()}>🖨 {t('Print')}</Btn></Toolbar></Card>
      {(() => { const lst = r.listings.reduce((a, l) => a + l.n, 0); const wp = r.waste.reduce((a, w) => a + w.prepared, 0), ww = r.waste.reduce((a, w) => a + w.wasted, 0);
        return <Grid cols={5}><Kpi icon="🍽" label={t('Meals delivered')} value={fmt(meals)} sub={t('in this period')} /><Kpi icon="✅" label={t('Completed rescues')} value={fmt(rescues)} sub={t('delivered pickups')} />
          <Kpi icon="🍱" label={t('Listings created')} value={fmt(lst)} sub={r.listings.map((l) => `${l.n} ${t(l.status)}`).join(' · ')} /><Kpi icon="🏪" label={t('Active food providers')} value={fmt(r.topProviders.length)} sub={t('with deliveries')} />
          <Kpi icon="♻" label={t('Network waste rate')} value={wp ? pct(ww / wp) : '—'} sub={t('{a} of {b} units', { a: fmt(ww), b: fmt(wp) })} /></Grid>; })()}
      <div className="chart-row3" style={{ gridTemplateColumns: '1.4fr 1fr 1fr' }}>
        <Card icon="📈" title={t('Meals by month')}>{r.byMonth.length ? <BarChart labels={r.byMonth.map((m) => new Date(m.month + '-01T00:00:00').toLocaleDateString(undefined, { month: 'short', year: 'numeric' }))} values={r.byMonth.map((m) => m.meals)} name={t('meals')} /> : <Empty title={t('No deliveries in this period')} />}</Card>
        <Card icon="📍" title={t('By city (meals delivered)')}><RankBars rows={r.byCity.map((c) => [c.city || '—', c.meals])} format={(v) => fmt(v)} empty={t('No deliveries yet')} /></Card>
        <Card icon="🍩" title={t('Listings by status')}><Donut segments={r.listings.map((l, n) => [t(l.status), l.n, ['var(--brand)', 'var(--c-blue)', 'var(--c-amber)', 'var(--c-violet)', 'var(--c-red)', 'var(--faint)'][n % 6]])} sub={t('listings')} empty={t('No listings yet')} /></Card>
      </div>
      <Grid cols={2}><Card icon="🏪" title={t('Top food providers (by meals)')}><Table cols={[{ label: '#', render: (_, n) => n + 1 }, { label: t('Provider'), render: who }, { label: t('Rescues'), key: 'rescues', num: true }, { label: t('Meals'), key: 'meals', num: true }]} rows={r.topProviders} rowKey={(p) => p.name} empty={t('No data')} /></Card>
        <Card icon="🤝" title={t('Top partners (NGOs)')}><Table cols={[{ label: '#', render: (_, n) => n + 1 }, { label: t('Partner'), render: who }, { label: t('Rescues'), key: 'rescues', num: true }, { label: t('Meals'), key: 'meals', num: true }]} rows={r.topPartners} rowKey={(p) => p.name} empty={t('No data')} /></Card></Grid>
      <div className="ov-row2" style={{ gridTemplateColumns: '1.2fr 1fr' }}>
        <Card icon="🗑" title={t('Waste by kitchen')}><RankBars rows={r.waste.map((w) => [w.name, w.wasted])} color="var(--c-red)" format={(v) => fmt(v)} empty={t('No logs in this period')} /></Card>
        <Card icon="🌍" title={t('Impact summary')}><ImpactTiles items={[{ icon: '🍽', value: fmt(meals), label: t('Meals delivered') }, { icon: '✅', value: fmt(rescues), label: t('Completed rescues') }, { icon: '♻', value: (() => { const wp = r.waste.reduce((a, w) => a + w.prepared, 0), ww = r.waste.reduce((a, w) => a + w.wasted, 0); return wp ? pct(ww / wp) : '—'; })(), label: t('Network waste rate') }]} /></Card>
      </div>
      <Card title={t('Downloads')} right={<span className="muted small">{t('CSV files for the period above')}</span>}>
        <div className="pl-dl">{[['byCity', 'Cities', 'Rescues and meals per city'], ['topProviders', 'Providers', 'Top food providers'], ['topPartners', 'Partners', 'Top NGO partners'], ['waste', 'Waste', 'Waste by kitchen']].map(([k, l, d]) => <button key={k} className="pl-dl-tile" onClick={() => csv(k)}><b>⬇ {t(l)}</b><span className="muted small">{t(d)}</span></button>)}</div>
      </Card>
    </>;
  }}</Loader>;
}

function MapView() {
  const st = useLoad(() => api('/api/admin/map'), [], { live: ['listing'] });
  const el = useRef(null); const [err, setErr] = useState(null);
  useEffect(() => {
    const d = st.data; if (!d || !el.current || !d.organizations.length) return undefined;
    let map;
    loadLeaflet().then((L) => {
      if (!el.current) return;
      map = L.map(el.current);
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© OpenStreetMap contributors' }).addTo(map);
      const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
      const pts = [];
      for (const o of d.organizations) { pts.push([o.lat, o.lng]); L.circleMarker([o.lat, o.lng], { radius: 8, color: o.kind === 'provider' ? '#6fe08a' : '#7cc4ff', fillOpacity: 0.8, weight: 2 }).bindPopup(`<b>${esc(o.name)}</b><br>${esc(orgType(o.org_type))} · ${esc(o.city)}${o.verified ? ' ✅' : ''}`).addTo(map); }
      for (const l of d.listings) L.circleMarker([l.lat, l.lng], { radius: 13, color: '#ffc46b', fill: false, weight: 3 }).bindPopup(`<b>${esc(l.title)}</b><br>${esc(l.provider_name)} · ${l.meals_estimate} ${esc(t('meals'))}`).addTo(map);
      map.fitBounds(pts, { padding: [40, 40], maxZoom: 14 });
    }).catch((e) => setErr(e.message));
    return () => map?.remove();
  }, [st.data]);
  return <Loader state={st}>{(d) => <>
    <SumStrip items={[[t('Food providers on map'), fmt(d.organizations.filter((o) => o.kind === 'provider').length), '', '🏪'], [t('Partners on map'), fmt(d.organizations.filter((o) => o.kind !== 'provider').length), '', '🤝'], [t('Active listings'), fmt(d.listings.length), '', '🍱'], [t('Meals on offer'), fmt(d.listings.reduce((a, l) => a + (l.meals_estimate || 0), 0)), '', '🍽']]} />
    <Card icon="🗺" title={t('Live map')} right={<span className="muted small">🟢 {t('providers')} · 🔵 {t('partners')} · 🟠 {t('active listings')}</span>}>
      {d.organizations.length ? (err ? <Empty title={t('Map unavailable')} text={err} /> : <div ref={el} className="map" />) : <Empty title={t('No organisations with a location yet')} />}
      {d.unlocated > 0 && <p className="muted small">{t('{n} organisation(s) have no location yet and are not shown.', { n: d.unlocated })}</p>}</Card>
    <Card title={t('Active listings')}><Table cols={[{ label: t('Listing'), key: 'title' }, { label: t('Provider'), key: 'provider_name' }, { label: t('Meals'), key: 'meals_estimate', num: true }, { label: t('Status'), render: (l) => <Badge s={l.status} /> }, { label: t('Best before'), render: (l) => when(l.best_before) }]} rows={d.listings} empty={t('No active listings')} /></Card>
  </>}</Loader>;
}

const Announcements = Announcements121;

/* =========================== branding =========================== */
function Branding({ ctx }) {
  const st = useLoad(() => api('/api/admin/branding'));
  const [opt, setOpt] = useState({ remove_bg: true, tolerance: 38 });
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(null);
  const f = useForm({});
  useEffect(() => { if (st.data) f.setV({ site_name: st.data.branding.site_name, brand_color: st.data.branding.brand_color, default_theme: st.data.branding.default_theme }); }, [st.data]); // eslint-disable-line
  async function upload(file, variant) {
    setBusy(variant);
    try {
      // v1.05: the browser prepares the logo, icons and favicon too, so branding works even without the AI service
      let local = null;
      try { local = await processLogo(file, { removeBg: opt.remove_bg, tolerance: +opt.tolerance, variant }); } catch { local = null; }
      const data = file.size <= 1.5e6 || !local ? await fileToB64(file) : 'data:image/png;base64,' + local.logo;
      const r = await api('/api/admin/branding/logo', { method: 'POST', body: { data, variant, remove_bg: opt.remove_bg, tolerance: +opt.tolerance, local } });
      setPreview(r.processed); ctx.setBranding(await api('/api/public/branding')); st.reload();
      toast(r.processed.background_removed ? t('Logo uploaded — background removed') : r.processed.note ? tr(r.processed.note) : t('Logo uploaded'));
    } catch (e) { toast(e.message, 'err'); }
    setBusy(null);
  }
  return <Loader state={st}>{({ branding: b }) => <>
    <Grid cols={2}>
      <Card title={t('Logo')}>
        <p className="muted small">{t('Upload your logo (PNG, JPG or WEBP, up to 3 MB). A plain background is removed, the logo is trimmed, and every size is made: navbar, sidebar, login, mobile icon, favicon and app icons.')}</p>
        <div className="logo-previews">
          {[['Sidebar & navbar (dark)', 'dark-bg'], ['Light theme', 'light-bg'], ['Login card', 'card-bg']].map(([l, cls]) => <div key={cls} className={`logo-prev ${cls}`}><small>{t(l)}</small>
            {b.logo ? <img src={'/' + ((cls === 'dark-bg' && b.logo_dark) || b.logo)} alt="" /> : <span className="small" style={{ color: cls === 'light-bg' ? '#0b2a25' : undefined, opacity: cls === 'light-bg' ? 1 : 0.7 }}>{t('Default leaf logo')}</span>}</div>)}
          <div className="logo-prev icons"><small>{t('Favicon & app icons')}</small><div className="icon-row">{b.icons ? ['16', '32', '48', '180', '192'].map((s) => <img key={s} src={'/' + b.icons[s]} alt="" style={{ width: Math.min(+s, 64), height: Math.min(+s, 64) }} title={`${s}×${s}`} />) : <img src="/api/public/favicon" alt="" width="32" height="32" />}</div></div>
        </div>
        <Check label={t('Remove background automatically')} checked={opt.remove_bg} onChange={(e) => setOpt({ ...opt, remove_bg: e.target.checked })} />
        {opt.remove_bg && <Field label={t('Background tolerance')} hint={t('higher removes more')}><input type="range" min="5" max="120" value={opt.tolerance} onChange={(e) => setOpt({ ...opt, tolerance: e.target.value })} /></Field>}
        <Toolbar>
          <label className={`btn btn-primary ${busy === 'main' ? 'disabled' : ''}`}>{busy === 'main' ? <span className="spinner sm" /> : '⬆'} {t('Upload logo')}<input type="file" hidden accept=".png,.jpg,.jpeg,.webp" onChange={(e) => e.target.files[0] && upload(e.target.files[0], 'main')} /></label>
          <label className="btn btn-ghost">{busy === 'dark' ? <span className="spinner sm" /> : '🌙'} {t('Logo for dark themes (optional)')}<input type="file" hidden accept=".png,.jpg,.jpeg,.webp" onChange={(e) => e.target.files[0] && upload(e.target.files[0], 'dark')} /></label>
          {b.logo_dark && <Btn size="sm" onClick={() => act(async () => { await api('/api/admin/branding', { method: 'PATCH', body: { remove_dark_logo: true } }); st.reload(); ctx.setBranding(await api('/api/public/branding')); })}>{t('Remove dark logo')}</Btn>}
        </Toolbar>
        {preview && <p className="muted small">{preview.background_removed ? '✅ ' + t('Background removed') : 'ℹ ' + t(({ already_transparent: 'Logo already has a transparent background', no_surrounding_background: 'Could not find a plain background around the logo. Try a logo on one plain colour.', ai_offline: 'AI service offline: background not removed', disabled: 'Background kept (removal turned off)' })[preview.background_reason] || 'Background kept')}{preview.width ? ` · ${preview.width}×${preview.height}px` : ''}</p>}
        {!st.data.ai && <p className="muted small">{t('The AI service is not running, so your browser removes the background and makes the icons.')}</p>}
      </Card>
      <Card title={t('Name, colour and theme')}>
        <form className="form" onSubmit={(e) => f.submit(e, async (v) => { await api('/api/admin/branding', { method: 'PATCH', body: v }); ctx.setBranding(await api('/api/public/branding')); st.reload(); return t('Branding saved — every panel and the website are updated'); })}>
          <Field label={t('Site name')}><input required minLength={2} maxLength={40} {...f.bind('site_name')} /></Field>
          <Field label={t('Brand colour')} hint={t('buttons, highlights and charts')}><div className="color-row"><input type="color" {...f.bind('brand_color')} /><input pattern="#[0-9a-fA-F]{6}" {...f.bind('brand_color')} /></div></Field>
          <Field label={t('Default theme for new visitors')}><select {...f.bind('default_theme')}>{THEMES.map((x) => <option key={x} value={x}>{t(THEME_LABEL[x])}</option>)}</select></Field>
          <FormMsg msg={f.msg} /><Toolbar><Btn kind="primary" type="submit" busy={f.busy}>{t('Save')}</Btn>
            <Btn kind="danger" onClick={async () => { if (await confirmAsk(t('Restore default branding?'), t('The uploaded logo, icons, colour and name are reset.'), t('Restore'))) { if (await act(() => api('/api/admin/branding/reset', { method: 'POST' }), t('Default restored'))) { st.reload(); ctx.setBranding(await api('/api/public/branding')); } } }}>{t('Restore default')}</Btn></Toolbar>
        </form>
      </Card>
    </Grid>
    <CreditCard credit={b.credit} onSaved={async () => { st.reload(); ctx.setBranding(await api('/api/public/branding')); }} />
  </>}</Loader>;
}

/* v1.17: "Website developed by …" line in the website footer */
function CreditCard({ credit, onSaved }) {
  const init = { show: true, label: 'Website developed by', name: '', role: '', email: '', phone: '', link: '', ...Object.fromEntries(Object.entries(credit || {}).map(([k, v]) => [k, v ?? ''])) };
  const [v, setV] = useState(init);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setV((x) => ({ ...x, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  async function save(e) {
    e.preventDefault(); setBusy(true);
    if (await act(() => api('/api/admin/branding', { method: 'PATCH', body: { credit: v } }), v.show ? t('Saved — the footer shows the credit') : t('Saved — the credit is hidden'))) await onSaved();
    setBusy(false);
  }
  const parts = [v.email && `✉ ${v.email}`, v.phone && `☎ ${v.phone}`].filter(Boolean);
  return <Card title={`👨‍💻 ${t('Developer credit in the website footer')}`} right={<Badge s={v.show ? 'active' : 'inactive'}>{t(v.show ? 'Shown' : 'Hidden')}</Badge>}>
    <p className="muted small">{t('Shown at the bottom of the website, next to the copyright. Only the fields you fill in are shown. Email and phone become clickable.')}</p>
    <form className="form" onSubmit={save}>
      <Check label={t('Show the developer credit in the footer')} checked={!!v.show} onChange={set('show')} />
      <Grid cols={3}>
        <Field label={t('Text before the name')}><input maxLength={60} value={v.label} onChange={set('label')} placeholder="Website developed by" /></Field>
        <Field label={t('Developer name')}><input maxLength={80} required={!!v.show} value={v.name} onChange={set('name')} /></Field>
        <Field label={t('Role (optional)')}><input maxLength={60} value={v.role} onChange={set('role')} placeholder="MCA, GCET" /></Field>
        <Field label={t('Email (optional)')}><input type="email" maxLength={120} value={v.email} onChange={set('email')} /></Field>
        <Field label={t('Mobile number (optional)')}><input inputMode="tel" maxLength={20} value={v.phone} onChange={set('phone')} placeholder="+91 98765 43210" /></Field>
        <Field label={t('Link (optional)')} hint={t('portfolio, LinkedIn or GitHub; the name opens it')}><input type="url" maxLength={200} value={v.link} onChange={set('link')} placeholder="https://" /></Field>
      </Grid>
      <div className={`credit-preview${v.show ? '' : ' off'}`} aria-label={t('Preview')}><small className="muted">{t('Preview')}</small>
        <div>{v.show && v.name ? <>{t(v.label || 'Website developed by')} <b>{v.name}</b>{v.role ? ` (${v.role})` : ''}{parts.map((x) => <span key={x}> · {x}</span>)}</> : <span className="muted">{t('Hidden — nothing is shown in the footer')}</span>}</div></div>
      <Toolbar><Btn kind="primary" type="submit" busy={busy}>{t('Save')}</Btn></Toolbar>
    </form>
  </Card>;
}

/* =========================== design & theme (v1.03) =========================== */
const DESIGN_DEFAULT = {
  light: { bg: '#eef5f2', card: '#ffffff', ink: '#0b2a25', muted: '#4f6e66', foot_bg: '#dce9e4', foot_ink: '#3d5f57', foot_head: '#2f7a3a' },
  dark: { bg: '#041b18', card: '#0a3530', ink: '#eaf6f2', muted: '#9fbdb6', foot_bg: '#0a2a26', foot_ink: '#9fbdb6', foot_head: '#a3f060' },
};
const DESIGN_LABEL = { bg: 'Page background', card: 'Card and panel', ink: 'Main text', muted: 'Secondary text', foot_bg: 'Footer background', foot_ink: 'Footer text', foot_head: 'Footer headings' };
function Design() {
  const st = useLoad(() => api('/api/admin/branding'));
  const [mode, setMode] = useState('light');
  const [d, setD] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!st.data) return;
    const saved = st.data.branding.design || {};
    setD({ light: { ...DESIGN_DEFAULT.light, ...(saved.light || {}) }, dark: { ...DESIGN_DEFAULT.dark, ...(saved.dark || {}) }, motion: saved.motion || 'on', radius: saved.radius || 'medium', shadow: saved.shadow || 'soft', spacing: saved.spacing || 'default' });
  }, [st.data]);
  if (!d) return <Loader state={st}>{() => null}</Loader>;
  const cur = d[mode];
  const setColour = (k, val) => setD({ ...d, [mode]: { ...cur, [k]: val } });
  const save = async () => {
    setBusy(true);
    try { await api('/api/admin/branding', { method: 'PATCH', body: { design: d } }); toast(t('Design saved — the website and every panel are updated')); st.reload(); }
    catch (e) { toast(e.message, 'err'); }
    setBusy(false);
  };
  const reset = async () => {
    if (!(await confirmAsk(t('Reset the design to the default colours?'), t('Your custom colours are removed for both modes.'), t('Reset')))) return;
    try { await api('/api/admin/branding', { method: 'PATCH', body: { design: null } }); setD({ light: { ...DESIGN_DEFAULT.light }, dark: { ...DESIGN_DEFAULT.dark }, motion: 'on', radius: 'medium', shadow: 'soft', spacing: 'default' }); toast(t('Default design restored')); st.reload(); }
    catch (e) { toast(e.message, 'err'); }
  };
  return <Grid cols={2}>
    <Card title={t('Colours')}>
      <p className="muted small">{t('Choose the colours for each mode. The website and every panel use them as soon as you save.')}</p>
      <Tabs value={mode} onChange={setMode} tabs={[['light', t('Light mode')], ['dark', t('Dark mode')]]} />
      <div className="form">
        {Object.keys(DESIGN_LABEL).map((k) => <Field key={k} label={t(DESIGN_LABEL[k])}>
          <div className="color-row"><input type="color" value={cur[k]} onChange={(e) => setColour(k, e.target.value)} aria-label={t(DESIGN_LABEL[k])} />
            <input pattern="#[0-9a-fA-F]{6}" value={cur[k]} onChange={(e) => setColour(k, e.target.value)} /></div>
        </Field>)}
        <Field label={t('Motion')} hint={t('reduced turns off animations')}><select value={d.motion} onChange={(e) => setD({ ...d, motion: e.target.value })}><option value="on">{t('On')}</option><option value="reduced">{t('Reduced')}</option></select></Field>
        <div className="preset-rows">{[['radius', 'Border radius', 'Roundness for cards, buttons and inputs', [['none', 'None'], ['small', 'Small'], ['medium', 'Medium'], ['large', 'Large'], ['full', 'Full']]],
          ['shadow', 'Shadows (elevation)', 'Shadow style for cards', [['none', 'None'], ['soft', 'Soft'], ['medium', 'Medium'], ['strong', 'Strong']]],
          ['spacing', 'Spacing (scale)', 'Space between sections and inside cards', [['compact', 'Compact'], ['default', 'Default'], ['relaxed', 'Relaxed']]]].map(([k, l, h, opts]) =>
          <div key={k}><b>{t(l)}</b> <small className="muted">{t(h)}</small><div className="pl-chips">{opts.map(([v, lb]) => <button key={v} type="button" className={`pl-chip${d[k] === v ? ' on' : ''}`} onClick={() => setD({ ...d, [k]: v })}>{t(lb)}</button>)}</div></div>)}</div>
        <Toolbar><Btn kind="primary" busy={busy} onClick={save}>{t('Save')}</Btn><Btn kind="danger" onClick={reset}>{t('Reset to default')}</Btn></Toolbar>
      </div>
    </Card>
    <Card title={t('Preview')}>
      <div style={{ background: cur.bg, color: cur.ink, borderRadius: 16, padding: 18, border: `1px solid ${cur.muted}33` }}>
        <div style={{ background: cur.card, borderRadius: 14, padding: 16, marginBottom: 14 }}>
          <b style={{ color: cur.ink, fontSize: '1.05rem' }}>{t('Kitchen impact this week')}</b>
          <p style={{ color: cur.muted, margin: '6px 0 0', fontSize: '.9rem' }}>{t('Meals shared, food saved and CO₂ avoided.')}</p>
        </div>
        <div style={{ background: cur.foot_bg, color: cur.foot_ink, borderRadius: 14, padding: 16, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, fontSize: '.85rem' }}>
          <div><b style={{ color: cur.foot_head, fontSize: '.72rem', letterSpacing: '.1em', textTransform: 'uppercase' }}>{t('For kitchens')}</b><div>{t('AI demand forecast')}</div></div>
          <div><b style={{ color: cur.foot_head, fontSize: '.72rem', letterSpacing: '.1em', textTransform: 'uppercase' }}>{t('Trust and help')}</b><div>{t('FAQ')}</div></div>
        </div>
      </div>
      <p className="muted small" style={{ marginTop: 10 }}>{t('Footer colours follow the mode you pick here, so the footer always matches the theme a visitor chose.')}</p>
    </Card>
  </Grid>;
}

/* =========================== translations =========================== */
function Translations() {
  const [lang, setLang] = useState('hi');
  const [filter, setFilter] = useState('missing');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(0);
  const st = useLoad(() => api(`/api/admin/translations?lang=${lang}`), [lang]);
  useEffect(() => setPage(0), [lang, filter, q]);
  return <>
    <div className="ov-row2" style={{ gridTemplateColumns: '1fr 1.6fr' }}><LanguageProgress onPick={(c) => ['hi', 'hinglish'].includes(c) && setLang(c)} /><ReviewQueue /></div>
    <Toolbar><Tabs tabs={[['hi', 'हिन्दी'], ['hinglish', 'Hinglish']]} value={lang} onChange={setLang} />
      <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label={t('Show')}><option value="missing">{t('Missing only')}</option><option value="all">{t('All phrases')}</option><option value="override">{t('Edited by admin')}</option></select>
      <input className="grow" placeholder={t('Search…')} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t('Search')} /></Toolbar>
    <Loader state={st}>{(d) => {
      const list = d.phrases.filter((p) => (filter === 'missing' ? !p.value : filter === 'override' ? p.override : true) && (!q || p.phrase.toLowerCase().includes(q.toLowerCase()) || p.value.includes(q)));
      const shown = list.slice(page * 50, page * 50 + 50);
      return <>
        <Grid cols={3}><Kpi label={t('Phrases in the software')} value={fmt(d.total)} /><Kpi tone={d.missing ? 'warn' : ''} label={t('Missing')} value={fmt(d.missing)} sub={d.total ? t('{p} translated', { p: pct(1 - d.missing / d.total) }) : ''} />
          <Kpi tone={d.cms_missing.length ? 'warn' : ''} label={t('Website sections not translated')} value={d.cms_missing.length} sub={d.cms_missing.length ? <a href="#cms">{t('Open Website content')}</a> : t('all done')} /></Grid>
        <Card title={t('Translations')} right={<span className="muted small">{t('Leave a box empty to use the built-in translation. Changes apply immediately.')}</span>}>
          {shown.length ? <div className="tr-list">{shown.map((p) => <div key={p.phrase} className="tr-row"><div className="tr-en">{p.phrase}{p.override && <Badge s="active">{t('edited')}</Badge>}</div>
            <textarea rows={1} defaultValue={p.value} key={lang + p.phrase} aria-label={p.phrase} onBlur={(e) => { if (e.target.value !== p.value) act(async () => { await api('/api/admin/translations', { method: 'PATCH', body: { lang, phrase: p.phrase, value: e.target.value } }); st.reload(); }, t('Saved')); }} /></div>)}</div>
            : <Empty icon="✅" title={t('Nothing to show')} text={filter === 'missing' ? t('Every phrase has a translation.') : ''} />}
          {list.length > 50 && <Toolbar><Btn size="sm" disabled={!page} onClick={() => setPage(page - 1)}>←</Btn><span className="muted small">{t('{a}–{b} of {n}', { a: page * 50 + 1, b: Math.min(list.length, page * 50 + 50), n: list.length })}</span><Btn size="sm" disabled={(page + 1) * 50 >= list.length} onClick={() => setPage(page + 1)}>→</Btn></Toolbar>}
        </Card>
      </>;
    }}</Loader>
  </>;
}

/* =========================== holidays =========================== */
function Holidays() {
  const st = useLoad(() => api('/api/admin/holidays'));
  const f = useForm({ holiday_date: '', name: '' });
  const [csv, setCsv] = useState('');
  const year = new Date().getFullYear();
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const moveM = (n) => { const [y, m] = month.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); setMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); };
  return <Loader state={st}>{({ holidays }) => <>
    {(() => { const today = new Date().toISOString().slice(0, 10); const in30 = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
      return <SumStrip items={[[t('Total holidays'), fmt(holidays.length), '', '📅'], [t('This year'), fmt(holidays.filter((h) => h.holiday_date.startsWith(String(year))).length), '', '🗓'], [t('Next year'), fmt(holidays.filter((h) => h.holiday_date.startsWith(String(year + 1))).length), '', '⏭'], [t('Upcoming (next 30 days)'), fmt(holidays.filter((h) => h.holiday_date >= today && h.holiday_date <= in30).length), '', '⏰']]} />; })()}
    <div className="chart-row3" style={{ gridTemplateColumns: '1fr 1fr' }}>
      <Card icon="🗓" title={t('Calendar')} right={<span className="actions"><Btn size="sm" onClick={() => moveM(-1)} aria-label={t('Previous month')}>‹</Btn><b>{new Date(month + '-01T12:00:00').toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</b><Btn size="sm" onClick={() => moveM(1)} aria-label={t('Next month')}>›</Btn></span>}>
        <MiniMonth month={month} marks={Object.fromEntries(holidays.map((h) => [h.holiday_date, h.name]))} onPick={(d) => f.setV((x) => ({ ...x, holiday_date: d }))} />
        <p className="muted small">{t('Highlighted days are holidays. Click a day to fill the date in the form.')}</p></Card>
      <Card icon="📋" title={t('Upcoming holidays')}><AlertList rows={holidays.filter((h) => h.holiday_date >= new Date().toISOString().slice(0, 10)).sort((x, y) => (x.holiday_date < y.holiday_date ? -1 : 1)).slice(0, 6).map((h) => ({ key: h.id, icon: '📅', title: h.name, sub: day(h.holiday_date) }))} empty={t('No holidays added')} /></Card>
    </div>
    <Grid cols={2}>
    <div className="stack">
      <Card title={t('Add a holiday')}><p className="muted small">{t('National and regional holidays apply to every kitchen\'s forecast. Festival dates (Diwali, Holi, Eid…) change every year — add them here for the coming year.')}</p>
        <form className="form" onSubmit={(e) => f.submit(e, async (v) => { await api('/api/admin/holidays', { method: 'POST', body: v }); f.setV({ holiday_date: '', name: '' }); st.reload(); return t('Holiday saved'); })}>
          <Grid cols={2}><Field label={t('Date')}><input type="date" required {...f.bind('holiday_date')} /></Field><Field label={t('Name')}><input required minLength={2} maxLength={80} {...f.bind('name')} /></Field></Grid>
          <FormMsg msg={f.msg} /><Btn kind="primary" type="submit" busy={f.busy}>{t('Add')}</Btn></form>
        <Toolbar><Btn size="sm" onClick={() => act(async () => { await api('/api/admin/holidays', { method: 'POST', body: { defaults: true, year } }); await api('/api/admin/holidays', { method: 'POST', body: { defaults: true, year: year + 1 } }); st.reload(); }, t('Fixed national holidays added'))}>{t('Add fixed national holidays ({a}, {b})', { a: year, b: year + 1 })}</Btn></Toolbar></Card>
      <Card title={t('Import a list')}><p className="muted small">{t('One per line: date, name — for example 2026-11-08, Diwali')}</p>
        <textarea rows={5} value={csv} onChange={(e) => setCsv(e.target.value)} placeholder="2026-03-04, Holi" className="full mono" />
        <Toolbar><Btn kind="primary" disabled={!csv.trim()} onClick={async () => { const r = await act(() => api('/api/admin/holidays', { method: 'POST', body: { csv } })); if (r) { toast(t('{n} holiday(s) imported', { n: r.imported })); setCsv(''); st.reload(); } }}>{t('Import')}</Btn></Toolbar></Card>
    </div>
    <Card title={t('Holiday calendar')} right={<span className="muted small">{t('{n} days', { n: holidays.length })}</span>}>
      <SumStrip items={(() => { const today = new Date().toISOString().slice(0, 10); const up = holidays.filter((h) => h.holiday_date >= today).sort((x, y) => (x.holiday_date < y.holiday_date ? -1 : 1)); return [[t('Upcoming'), up.length], [t('Next'), up[0] ? day(up[0].holiday_date) : '—']]; })()} />
      <Table cols={[{ label: t('Date'), render: (h) => day(h.holiday_date) }, { label: t('Name'), key: 'name' }, { label: '', render: (h) => <TrashBtn kind="holiday" id={h.id} onDone={st.reload} /> }]} rows={holidays} select={trashSelect('holiday', st.reload)} empty={t('No holidays added')} />
    </Card>
  </Grid></>}</Loader>;
}

/* =========================== settings =========================== */
function SettingsForm({ group, title, intro, fields, values, defaults, reload }) {
  const f = useForm(values);
  return <form className="card form" onSubmit={(e) => f.submit(e, async (v) => { await api(`/api/admin/settings/${group}`, { method: 'PATCH', body: v }); reload(); return t('Settings saved'); })}>
    <h2>{t(title)}</h2>{intro && <p className="muted small">{t(intro)}</p>}
    <div className="grid g2">{fields.map(([k, label, type, min, max, step]) => (type === 'bool' ? <Check key={k} label={t(label)} {...f.bind(k, 'check')} />
      : <Field key={k} label={t(label)}><input type="number" min={min} max={max} step={step || 1} value={f.v[k]} onChange={(e) => f.setV((x) => ({ ...x, [k]: Number(e.target.value) }))} /></Field>))}</div>
    <FormMsg msg={f.msg} /><div className="actions"><Btn kind="primary" type="submit" busy={f.busy}>{t('Save')}</Btn>
      {defaults && <Btn type="button" title={t('Fill in the original values; nothing changes until you press Save')} onClick={() => { f.setV((x) => ({ ...x, ...defaults })); f.setMsg({ ok: true, text: t('Default values filled in — press Save to keep them') }); }}>↺ {t('Reset to default')}</Btn>}</div>
  </form>;
}
function Settings() {
  const st = useLoad(() => api('/api/admin/settings'));
  return <Loader state={st}>{({ settings: s, defaults: d }) => <><SumStrip items={[[t('Settings groups'), fmt(Object.keys(s).length), '', '⚙'], [t('Search radius'), `${s.matching?.radius_km ?? '—'} km`, '', '📍'], [t('Weather in forecast'), t(s.forecast?.use_weather ? 'On' : 'Off'), '', '🌤'], [t('Admin 2-step'), t(s.security?.require_admin_2fa ? 'Required' : 'Optional'), s.security?.require_admin_2fa ? '' : 'warn', '🔐']]} /><Grid cols={2}>
    <SettingsForm group="matching" defaults={d.matching} title="Matching & notifications" intro="How surplus is ranked for partners, and how the notification cascade works when nobody responds." values={s.matching} reload={st.reload}
      fields={[['radius_km', 'Search radius (km)', 'n', 1, 200], ['notify_top', 'Partners notified per round', 'n', 1, 50], ['cascade_minutes', 'Minutes before notifying the next partners', 'n', 1, 240], ['cascade_rounds', 'Notification rounds', 'n', 1, 10],
        ['w_distance', 'Weight: distance', 'n', 0, 100], ['w_capacity', 'Weight: capacity fit', 'n', 0, 100], ['w_urgency', 'Weight: urgency', 'n', 0, 100], ['w_verified', 'Weight: verified partner', 'n', 0, 100]]} />
    <SettingsForm group="forecast" defaults={d.forecast} title="Forecasting" intro="Signals the AI forecast uses. The Python AI service is used when it is running; otherwise the built-in model is used." values={s.forecast} reload={st.reload}
      fields={[['use_weather', 'Use weather (Open-Meteo, free)', 'bool'], ['use_holidays', 'Use the holiday calendar', 'bool'], ['use_ai_service', 'Use the Python AI service', 'bool'], ['buffer_sd', 'Safety buffer (× standard deviation)', 'n', 0, 2, 0.05]]} />
    <SettingsForm group="inventory" defaults={d.inventory} title="Inventory alerts" values={s.inventory} reload={st.reload} fields={[['expiry_alert_hours', 'Warn kitchens this many hours before stock expires', 'n', 1, 720]]} />
    <SettingsForm group="security" defaults={d.security} title="Security" intro="When on, every administrator must turn on two-step verification before using the panel." values={s.security} reload={st.reload} fields={[['require_admin_2fa', 'Require two-step verification for administrators', 'bool']]} />
    <p className="muted small">{t('Machine-learning settings (rounds, privacy noise, auto-retraining) are in ML & Analytics → Privacy & automation.')}</p>
  </Grid></>}</Loader>;
}

/* =========================== security centre =========================== */
function SecurityCenter() {
  const st = useLoad(() => api('/api/admin/security'));
  return <Loader state={st}>{(s) => <>
    <Grid cols={4}>
      <Kpi icon="🔐" label={t('Accounts with two-step verification')} value={`${s.with2fa.on2fa || 0} / ${s.with2fa.total}`} />
      <Kpi icon="💻" label={t('Active sessions')} value={s.sessions.n} sub={s.sessions.users === 1 ? t('1 user') : t('{n} users', { n: s.sessions.users })} />
      <Kpi icon="🔒" tone={s.locked.length ? 'warn' : ''} label={t('Locked accounts')} value={s.locked.length} sub={t('after 5 wrong passwords, for 15 minutes')} />
      <Kpi icon="📡" label={t('Live connections')} value={s.live_connections} />
    </Grid>
    {(() => { const ds = Array.from({ length: 7 }, (_, n) => new Date(Date.now() - (6 - n) * 864e5).toISOString().slice(0, 10)); const cnt = (d, a) => s.recent.filter((e) => String(e.created_at).slice(0, 10) === d && a.test(e.action)).length;
      const fails = s.recent.filter((e) => /fail|locked/.test(e.action)).slice(0, 4);
      return <div className="chart-row3" style={{ gridTemplateColumns: '1.4fr 1fr 1fr' }}>
        <Card icon="📈" title={t('Login activity (last 7 days)')} sub={t('from the latest security events')}><LineChart labels={ds.map((d) => shortDate(d))} series={[{ name: t('Logins'), values: ds.map((d) => cnt(d, /^login$/)) }, { name: t('Failed attempts'), values: ds.map((d) => cnt(d, /fail/)), color: 'var(--c-red)' }]} /></Card>
        <Card icon="🛡" title={t('Security alerts')}><AlertList rows={fails.map((e, n) => ({ key: n, icon: '⚠', title: t(e.action.replace(/_/g, ' ')), sub: `${e.email || '—'} · ${when(e.created_at)}`, tag: t('Check'), tone: 'soon' }))} empty={t('No failed sign-ins in the latest events.')} /></Card>
        <Card icon="⚡" title={t('Quick actions')}><div className="qa-list"><a className="btn btn-ghost" href="#users">🔒 {t('Lock or suspend a user')}</a><a className="btn btn-ghost" href="#settings">🔐 {t('Require 2-step for admins')}</a><a className="btn btn-ghost" href="#audit">🧾 {t('View audit log')}</a><a className="btn btn-ghost" href="#admins">👥 {t('Manage admins')}</a></div></Card>
      </div>; })()}
    <Grid cols={2}>
      <Card title={t('Administrators')} right={<span className="muted small">{s.settings.require_admin_2fa ? t('2-step required') : <a href="#settings">{t('Require 2-step for admins')}</a>}</span>}>
        <Table cols={[{ label: t('Name'), render: (a) => <><b>{a.name}</b><br /><small className="muted">{a.email}</small></> }, { label: t('Role'), render: (a) => t((ROLE_INFO[a.admin_role || 'super'] || '').split(' — ')[0] || a.admin_role || 'super') },
          { label: t('2-step'), render: (a) => <Badge s={a.totp_enabled ? 'active' : 'pending'}>{t(a.totp_enabled ? 'On' : 'Off')}</Badge> }, { label: t('Last login'), render: (a) => when(a.last_login_at) }]} rows={s.admins} />
      </Card>
      <Card title={t('Locked accounts')}>
        <Table cols={[{ label: t('User'), render: (u) => <><b>{u.name}</b><br /><small className="muted">{u.email}</small></> }, { label: t('Locked until'), render: (u) => when(u.locked_until) },
          { label: '', render: (u) => <Btn size="sm" onClick={() => act(async () => { await api(`/api/admin/users/${u.id}/unlock`, { method: 'POST' }); st.reload(); }, t('Account unlocked'))}>{t('Unlock')}</Btn> }]} rows={s.locked} empty={t('No locked accounts')} />
      </Card>
    </Grid>
    <Card icon="🕘" title={t('Recent security events')}>
      <Table perPage={10} cols={[{ label: t('Time'), render: (e) => when(e.created_at) }, { label: t('Event'), render: (e) => <code>{e.action}</code> }, { label: t('User'), render: (e) => e.email || '—' }, { label: 'IP', render: (e) => <small className="muted">{e.ip || ''}</small> }]} rows={s.recent} rowKey={(e, i) => i} empty={t('No events yet')} />
    </Card>
    <Card title={t('Protection in place')}><ul className="ticks">{['Passwords hashed with scrypt; weak and common passwords are refused', 'Sessions in HttpOnly, SameSite cookies with CSRF tokens', 'Two-step verification (TOTP) with one-time recovery codes',
      'Account lockout after repeated wrong passwords, plus rate limits', 'Content-Security-Policy, X-Frame-Options and other security headers', 'Role-based admin permissions and a full audit log', 'Consent recorded at registration (DPDP Act 2023)'].map((x) => <li key={x}>{t(x)}</li>)}</ul></Card>
  </>}</Loader>;
}

function SystemHealth() {
  const st = useLoad(async () => { const [s, ai] = await Promise.all([api('/api/admin/system'), api('/api/ml/ai-status').catch(() => null)]); return { s, ai }; });
  useRecheck(st, !!st.data?.ai?.ai?.starting);
  return <Loader state={st}>{({ s, ai }) => {
    const mb = (b) => `${fmt(b / 1048576, 2)} MB`;
    const up = `${Math.floor(s.uptime_s / 86400)}d ${Math.floor((s.uptime_s % 86400) / 3600)}h ${Math.floor((s.uptime_s % 3600) / 60)}m`;
    return <>
      <Grid cols={4}><Kpi icon="🚀" label={t('Version')} value={s.version.label} /><Kpi icon="⏱" label={t('Uptime')} value={up} sub={t('since {when}', { when: when(s.started_at.replace('T', ' ').slice(0, 19)) })} />
        <Kpi icon="💾" label={t('Database')} value={mb(s.db_bytes)} sub={t('uploads {n}', { n: mb(s.uploads_bytes) })} /><Kpi icon="⚠" tone={s.errors.length ? 'warn' : ''} label={t('Recent server errors')} value={s.errors.length} sub={t('memory {n} MB', { n: s.memory_mb })} /></Grid>
      <div className="ov-row2" style={{ gridTemplateColumns: '1.3fr 1fr' }}>
        <Card icon="🩺" title={t('Service health')}><Table rows={[{ k: t('Web application (API)'), ok: true, v: t('Operational') }, { k: t('Database'), ok: true, v: mb(s.db_bytes) }, { k: t('AI forecasting'), ok: !!ai?.ai?.ok, v: ai?.ai?.ok ? t('Operational') : t('Off — the simple method is used') },
          { k: t('Memory'), ok: s.memory_mb < 1024, v: `${fmt(s.memory_mb)} MB` }, { k: t('Server errors (latest)'), ok: !s.errors.length, v: fmt(s.errors.length) }]} rowKey={(r) => r.k}
          cols={[{ label: t('Service'), render: (r) => <b>{r.k}</b> }, { label: t('Status'), render: (r) => <Badge s={r.ok ? 'active' : 'pending'}>{t(r.ok ? 'OK' : 'Check')}</Badge> }, { label: t('Detail'), render: (r) => r.v }]} /></Card>
        <Card icon="⚡" title={t('Quick actions')}><div className="qa-grid">{[['💾', t('Download backup'), () => act(() => download('/api/admin/system/backup', 'wasteless-backup.db'), t('Backup downloaded'))], ['🔁', t('Run health check'), st.reload], ['🧾', t('Audit log'), () => { location.hash = 'audit'; }], ['📶', t('Monitoring'), () => { location.hash = 'monitoring'; }], ['♻', t('Backups & restore'), () => { location.hash = 'backups'; }], ['⚙', t('Platform settings'), () => { location.hash = 'settings'; }]].map(([ic, l, fn]) => <a key={l} href="#system" onClick={(e) => { e.preventDefault(); fn(); }}><Ic i={ic} size={22} /><span>{l}</span></a>)}</div></Card>
      </div>
      <Grid cols={2}>
        <Card title={t('Backup')}><p className="muted small">{t('Downloads a complete copy of the database (all tables). Keep it somewhere safe. Uploaded images and documents are in the server\'s data folder.')}</p>
          <p className="small">{t('Last backup:')} <b>{s.last_backup ? when(s.last_backup) : t('never')}</b></p>
          <Btn kind="primary" onClick={() => act(() => download('/api/admin/system/backup', 'wasteless-backup.db'), t('Backup downloaded'))}>⬇ {t('Download backup')}</Btn></Card>
        <Card title={t('Services')}><Table cols={[{ label: t('Item'), key: 'k' }, { label: t('Value'), key: 'v' }]} rowKey={(r) => r.k} rows={[{ k: 'Node.js', v: s.node }, { k: t('Platform'), v: s.platform },
          { k: t('Python AI service'), v: ai?.ai?.ok ? `✅ ${ai.ai.url}` : ai?.ai?.starting ? `⏳ ${t('starting… the first start can take a minute')}` : `⚠ ${t('offline — built-in model in use')}` }, { k: t('Weather'), v: ai?.weather ? (ai.weather.cells ? t('{n} area(s) cached', { n: ai.weather.cells }) : t('no data yet')) : '—' }]} /></Card>
      </Grid>
      <Grid cols={2}><Card title={t('Tables')}><Table cols={[{ label: t('Table'), render: (x) => <code>{x.table}</code> }, { label: t('Rows'), key: 'rows', num: true }]} rowKey={(x) => x.table} rows={s.tables} /></Card>
        <Card title={t('Recent errors')}><Table cols={[{ label: t('Time'), key: 'time' }, { label: t('Route'), key: 'route' }, { label: t('Message'), key: 'message' }]} rows={s.errors} rowKey={(e, i) => i} empty={t('No errors since the server started')} /></Card></Grid>
    </>;
  }}</Loader>;
}

const prettyDetails = (d) => {
  if (!d) return '';
  try { const o = JSON.parse(d); return o && typeof o === 'object' ? Object.entries(o).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(' · ') : String(o); } catch { return d; }
};
function Audit() {
  const st = useLoad(() => api('/api/admin/audit'));
  const [q, setQ] = useState('');
  const [action, setAction] = useState('');
  return <Loader state={st}>{({ logs: all }) => { const actions = [...new Set(all.map((l) => l.action))].sort(); const logs = all.filter((l) => (!action || l.action === action) && has(q, l.user_name, l.action, l.entity, l.details, l.ip)); return <Card title={t('Audit log')} right={<><select value={action} onChange={(e) => setAction(e.target.value)} aria-label={t('Action')}><option value="">{t('All actions')}</option>{actions.map((a) => <option key={a} value={a}>{a}</option>)}</select><Search value={q} onChange={setQ} placeholder={t('Search person, action, IP…')} /><span className="muted small">{t('last 300 actions')}</span></>}>
    <SumStrip items={[[t('Actions shown'), logs.length], [t('Logins'), logs.filter((l) => l.action === 'login').length], [t('People'), new Set(logs.map((l) => l.user_name)).size]]} />
    <Table detail={autoDetail} cols={[{ label: t('Time'), render: (l) => when(l.created_at) }, { label: t('User'), render: (l) => <>{l.user_name || '—'} {l.role && <small className="muted">{t(l.role)}</small>}</> }, { label: t('Action'), render: (l) => <code>{l.action}</code> },
      { label: t('Entity'), render: (l) => (l.entity ? `${l.entity} #${l.entity_id ?? ''}` : '—') }, { label: t('Details'), render: (l) => <small className="muted">{prettyDetails(l.details)}</small> }, { label: 'IP', render: (l) => <small className="muted">{l.ip || ''}</small> }]} rows={logs} empty={t(all.length ? 'Nothing matches this filter' : 'No activity yet')} />
  </Card>; }}</Loader>;
}

function Admins({ ctx }) {
  const st = useLoad(() => api('/api/admin/users?role=admin'));
  const f = useForm({ name: '', email: '', admin_role: 'verifier', password: '' });
  return <Loader state={st}>{({ users }) => <><SumStrip items={[[t('Administrators'), fmt(users.length)], [t('Super admins'), fmt(users.filter((u) => (u.admin_role || 'super') === 'super').length)], [t('Two-step on'), fmt(users.filter((u) => u.totp_enabled).length), users.some((u) => !u.totp_enabled) ? 'warn' : ''], [t('Suspended'), fmt(users.filter((u) => u.status !== 'active').length)]]} /><div className="admins-grid">
    <Card icon="➕" title={t('Add an administrator')}><form className="form" onSubmit={(e) => f.submit(e, async (v) => { await api('/api/admin/users', { method: 'POST', body: v }); f.setV({ name: '', email: '', admin_role: 'verifier', password: '' }); st.reload(); return t('Administrator created'); })}>
      <Field label={t('Name')}><input required minLength={2} {...f.bind('name')} /></Field><Field label={t('Email')}><input type="email" required autoComplete="off" name="new-admin-email" {...f.bind('email')} /></Field>
      <Field label={t('Role')} hint={t(ROLE_INFO[f.v.admin_role] || '')}><select {...f.bind('admin_role')}>{Object.entries(ROLE_INFO).map(([k, l]) => <option key={k} value={k}>{t(l.split(' — ')[0])}</option>)}</select></Field>
      <Field label={t('Temporary password')} hint={t('8+ characters with letters and numbers')}><PwInput minLength={8} required autoComplete="new-password" {...f.bind('password')} /></Field>
      <FormMsg msg={f.msg} /><Btn kind="primary" type="submit" busy={f.busy}>{t('Create admin')}</Btn></form></Card>
    <Card icon="🔐" title={t('Administrators')}><Table detail={autoDetail} cols={[{ label: t('Name'), render: (u) => <><b>{u.name}</b><br /><small className="muted">{u.email}</small></> },
      { label: t('Role'), render: (u) => <select value={u.admin_role || 'super'} disabled={u.id === ctx.user.id} aria-label={t('Role')} onChange={(e) => act(async () => { await api(`/api/admin/admins/${u.id}`, { method: 'PATCH', body: { admin_role: e.target.value } }); st.reload(); }, t('Role updated'))}>{Object.entries(ROLE_INFO).map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select> },
      { label: t('2-step'), render: (u) => (u.totp_enabled ? '🔐' : '—') }, { label: t('Status'), render: (u) => <Badge s={u.status} /> }]} rows={users} /></Card>
  </div>
    <div className="chart-row3">
      <Card icon="🛡" title={t('Role & permission management')}><p className="muted small">{t('Each role decides which admin pages a person can open. Change a role in the table above.')}</p><ul className="task-list">{Object.entries(ROLE_INFO).slice(0, 5).map(([k, l]) => <li key={k} className="done-no"><Ic i="👤" size={16} /><span>{t(l)}</span></li>)}</ul></Card>
      <Card icon="🔐" title={t('Security & access')}><ul className="task-list">{[t('Two-step verification (TOTP)'), t('Account lock after 5 wrong passwords'), t('Separate admin sign-in'), t('Every admin action is in the audit log')].map((x) => <li key={x} className="done-no"><Ic i="✔" size={16} /><span>{x}</span></li>)}</ul><a className="btn btn-ghost" href="#settings">⚙ {t('Security settings')}</a></Card>
      <Card icon="🕘" title={t('Recent admin activity')}><div className="act-list">{users.filter((u) => u.last_login_at).sort((a, b) => (a.last_login_at < b.last_login_at ? 1 : -1)).slice(0, 5).map((u) => <div key={u.id}><Ic i="🔑" size={16} /><span>{t('{n} signed in', { n: u.name })}</span><small>{when(u.last_login_at)}</small></div>)}</div><a className="btn btn-ghost" href="#audit">🧾 {t('View full audit log')}</a></Card>
    </div></>}</Loader>;
}

export const adminPages = [
  { group: 'Administration', pages: [
    { key: 'overview', title: 'Overview', icon: '◧', Comp: Overview },
    { key: 'users', title: 'Approvals & users', icon: '👥', Comp: Users, perm: 'users' },
    { key: 'orgs', title: 'Organisations', icon: '🏢', Comp: Orgs, perm: 'orgs' },
    { key: 'listings', title: 'Listings & pickups', icon: '🍱', Comp: Listings, perm: 'listings' },
    { key: 'stories', title: 'Stories', icon: '📝', Comp: Stories, perm: 'stories' },
    { key: 'messages', title: 'Messages', icon: '✉', Comp: Messages, perm: 'messages' },
  ] },
  { group: 'Trust & safety', pages: [
    { key: 'complaints', title: 'Complaints', icon: '⚠', Comp: Complaints, perm: 'complaints' },
    adminSupportPage,
    { key: 'documents', title: 'Documents', icon: '📄', Comp: Documents, perm: 'documents' },
    { key: 'resets', title: 'Password resets', icon: '🔑', Comp: Resets, perm: 'resets' },
    { key: 'securitycenter', title: 'Security centre', icon: '🛡', Comp: SecurityCenter, perm: 'security' },
  ] },
  { group: 'Insights', pages: [
    { key: 'reports', title: 'Reports', icon: '📊', Comp: Reports, perm: 'reports' },
    { key: 'map', title: 'Live map', icon: '🗺', Comp: MapView, perm: 'map' },
  ] },
  { group: 'Website & updates', pages: [
    { key: 'cms', title: 'Website content', icon: '🖥', Comp: Cms, perm: 'cms' },
    { key: 'branding', title: 'Logo & branding', icon: '🎨', Comp: Branding, perm: 'branding' },
    appearancePage,
    { key: 'design', title: 'Design & theme', icon: '🖌', Comp: Design, perm: 'branding' },
    { key: 'translations', title: 'Languages', icon: '🌐', Comp: Translations, perm: 'translations' },
    { key: 'updates', title: 'Software updates', icon: '🚀', Comp: Updates },
    { key: 'announcements', title: 'Announcements', icon: '📣', Comp: Announcements, perm: 'announcements' },
  ] },
  { group: 'System', pages: [
    { key: 'holidays', title: 'Holiday calendar', icon: '📅', Comp: Holidays, perm: 'holidays' },
    { key: 'settings', title: 'Platform settings', icon: '⚙', Comp: Settings, perm: 'settings' },
    { key: 'ai-center', title: 'AI control center', icon: '🤖', Comp: AiCenter, perm: 'settings' },
    { key: 'system', title: 'System health & backup', icon: '🩺', Comp: SystemHealth, perm: 'system' },
    { key: 'audit', title: 'Audit log', icon: '🧾', Comp: Audit, perm: 'audit' },
    trashPage,
    { key: 'admins', title: 'Administrators', icon: '🔐', Comp: Admins, perm: 'admins' },
  ] },
  { group: 'Account', pages: [{ key: 'notifications', title: 'Notifications', icon: '🔔', Comp: NotificationCenter }, { key: 'security', title: 'Security & preferences', icon: '🔐', Comp: AccountSecurity }, { key: 'me', title: 'My profile', icon: '👤', Comp: MyProfile }] },
];
