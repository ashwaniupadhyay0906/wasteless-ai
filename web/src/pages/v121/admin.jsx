// v1.21 admin blocks: overview charts, scheduled announcements, language progress and review, host monitoring,
// integration delivery logs and setup steps, food-safety inspections, emergency teams and resource requests,
// donor-offer map and sources, city food sources and alerts. All numbers come from the server; none are made up here.
import { useState, useEffect, useRef } from 'react';
import { api } from '../../lib/api.js';
import { t, fmt, when, shortDate } from '../../lib/i18n.js';
import { useLoad, Loader, Card, Kpi, Badge, Table, Btn, Grid, Field, Check, FormMsg, useForm, act, ask, confirmAsk, toast, LineChart, SumStrip, Empty } from '../../ui/kit.jsx';
import { Donut, BarChartMulti, RankBars, AlertList, TabBar, PALETTE } from '../../ui/blocks.jsx';
import { TrashBtn, trashSelect } from '../../ui/trash.jsx';
import { Ic } from '../../ui/icons.jsx';
import { loadLeaflet, escHtml } from '../../lib/leaflet.js';

const localNow = (min = 60) => { const d = new Date(Date.now() + min * 6e4); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
const month = (m) => { const [y, mm] = m.split('-'); return new Date(Date.UTC(+y, +mm - 1, 1)).toLocaleDateString(undefined, { month: 'short' }); };

/* ---------------- overview: user growth, delivery success, recent donations ---------------- */
export function OverviewCharts() {
  const st = useLoad(() => api('/api/admin/overview-charts'));
  return <Loader state={st}>{(c) => <div className="ov-row3">
    <Card icon="👥" title={t('User growth')} sub={t('kitchens and NGOs joining · 6 months')}>
      {c.growth.some((g) => g.total) ? <><LineChart height={190} labels={c.growth.map((g) => month(g.month))} series={[{ name: t('total users'), values: c.growth.map((g) => g.total) }]} />
        <div className="ds-grid">{[[t('Total users'), c.growth[5].total], [t('Food providers'), c.growth.reduce((a, g) => a + g.providers, 0)], [t('NGOs / partners'), c.growth.reduce((a, g) => a + g.ngos, 0)]].map(([k, v]) => <div key={k} className="ds-cell"><span className="muted small">{k}</span><b>{fmt(v)}</b></div>)}</div>
        <p className="muted small">{t('Joined in the last 6 months, except the total.')}</p></>
        : <p className="muted small">{t('Nobody has joined yet.')}</p>}
    </Card>
    <Card icon="🚚" title={t('Delivery success')} sub={t('pickup requests per week · 8 weeks')}>
      {c.delivery.length ? <><LineChart height={190} labels={c.delivery.map((w) => shortDate(w.start))} yFmt={(v) => `${fmt(v)}%`} series={[{ name: t('delivered %'), values: c.delivery.map((w) => w.rate ?? 0) }]} />
        <p className="muted small">{t('{a} of {b} requests delivered in this period.', { a: fmt(c.delivery.reduce((a, w) => a + w.delivered, 0)), b: fmt(c.delivery.reduce((a, w) => a + w.total, 0)) })}</p></>
        : <p className="muted small">{t('No pickup requests in the last 8 weeks.')}</p>}
    </Card>
    <Card icon="🍱" title={t('Recent donations')} sub={t('last delivered pickups')}>
      {c.recent.length ? <div className="act-list">{c.recent.map((r) => <div key={r.id}><Ic i="✅" size={16} /><span><b>{r.title}</b><br /><small className="muted">{r.provider} → {r.ngo} · {t('{n} meals', { n: fmt(r.meals_delivered) })}</small></span><small>{when(r.delivered_at)}</small></div>)}</div>
        : <p className="muted small">{t('No deliveries yet')}</p>}
    </Card>
  </div>}</Loader>;
}

/* ---------------- announcements: title, channels, schedule ---------------- */
const AUD = { all: 'Everyone', provider: 'Food providers', ngo: 'NGOs / partners' };
const CH = [['push', 'App / browser push'], ['email', 'Email'], ['sms', 'SMS'], ['whatsapp', 'WhatsApp'], ['telegram', 'Telegram']];
const AN_TONE = { sent: 'delivered', scheduled: 'pending', cancelled: 'cancelled', sending: 'in_progress' };
export function Announcements() {
  const st = useLoad(() => api('/api/admin/announcements'));
  const f = useForm({ audience: 'all', title: '', message: '', channels: ['push'], later: false, scheduled_at: localNow(60) });
  const v = f.v;
  const toggle = (c) => f.setV({ ...v, channels: v.channels.includes(c) ? v.channels.filter((x) => x !== c) : [...v.channels, c] });
  async function change(a, action) {
    if (action === 'cancel' && !await confirmAsk(t('Cancel this scheduled announcement?'), a.message, t('Cancel announcement'))) return;
    const r = await act(() => api(`/api/admin/announcements/${a.id}`, { method: 'PATCH', body: { action } }));
    if (r) { if (action === 'send_now') toast(t('Sent to {n} user(s)', { n: r.recipients })); st.reload(); }
  }
  return <Loader state={st}>{({ announcements }) => {
    const sent = announcements.filter((a) => (a.status || 'sent') === 'sent'), sched = announcements.filter((a) => a.status === 'scheduled');
    return <><SumStrip items={[[t('Sent'), sent.length], [t('Scheduled'), sched.length], [t('Recipients'), fmt(sent.reduce((a, x) => a + (x.recipients || 0), 0))], [t('Last sent'), sent[0] ? when(sent[0].sent_at || sent[0].created_at) : '—']]} />
      <Grid cols={2}>
        <Card icon="📣" title={t('Send an announcement')}>
          <form className="form" onSubmit={(e) => f.submit(e, async (x) => {
            const body = { audience: x.audience, title: x.title || undefined, message: x.message, channels: x.channels, scheduled_at: x.later ? x.scheduled_at : undefined };
            const r = await api('/api/admin/announcements', { method: 'POST', body });
            f.setV({ ...x, title: '', message: '' }); st.reload();
            return r.scheduled_at ? t('Scheduled for {d}', { d: when(r.scheduled_at) }) : t('Sent to {n} user(s)', { n: r.recipients });
          })}>
            <div className="grid g2"><Field label={t('Audience')}><select {...f.bind('audience')}>{Object.entries(AUD).map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></Field>
              <Field label={t('Title (optional)')}><input maxLength={100} {...f.bind('title')} /></Field></div>
            <Field label={t('Message')}><textarea rows={4} required minLength={5} maxLength={500} {...f.bind('message')} /></Field>
            <Field label={t('Also send by')}><div className="chip-row">{CH.map(([k, l]) => <label key={k} className={`chip-check ${v.channels.includes(k) ? 'on' : ''}`}><input type="checkbox" checked={v.channels.includes(k)} onChange={() => toggle(k)} /> {t(l)}</label>)}</div>
              <small className="muted">{t('The bell list always gets it. Other channels reach only people who turned them on, and only when that channel is set up in Integrations.')}</small></Field>
            <Check label={t('Send later')} checked={v.later} onChange={(e) => f.setV({ ...v, later: e.target.checked })} />
            {v.later && <Field label={t('Send at')}><input type="datetime-local" value={v.scheduled_at} min={localNow(1)} onChange={(e) => f.setV({ ...v, scheduled_at: e.target.value })} /></Field>}
            <FormMsg msg={f.msg} /><Btn kind="primary" type="submit" busy={f.busy}>📣 {t(v.later ? 'Schedule announcement' : 'Send announcement')}</Btn>
          </form>
          <h4>{t('Announcement preview')}</h4>
          <div className="ann-prev"><Ic i="📣" size={26} /><div><b>{v.title || t(AUD[v.audience])}</b><p>{v.message || t('Your message appears here as you type.')}</p>
            <small className="muted">{t(AUD[v.audience])} · {[t('Bell'), ...v.channels.map((c) => t(CH.find((x) => x[0] === c)[1]))].join(', ')}{v.later ? ` · ${when(v.scheduled_at.replace('T', ' '))}` : ''}</small></div></div>
        </Card>
        <Card icon="🕘" title={t('History')}>
          <Table perPage={10} rows={announcements} select={trashSelect('announcement', st.reload)} empty={t('Nothing sent yet')} cols={[
            { label: t('When'), render: (a) => when(a.status === 'scheduled' ? a.scheduled_at : (a.sent_at || a.created_at)) },
            { label: t('Message'), render: (a) => <span className="small">{a.title ? <b>{a.title}: </b> : null}{a.message}<br /><small className="muted">{t(AUD[a.audience])}{a.channels ? ` · ${a.channels.split(',').map((c) => t(CH.find((x) => x[0] === c)?.[1] || c)).join(', ')}` : ''}</small></span> },
            { label: t('Status'), render: (a) => <Badge s={AN_TONE[a.status || 'sent']}>{t(a.status || 'sent')}</Badge> },
            { label: t('Recipients'), key: 'recipients', num: true },
            { label: '', render: (a) => (a.status === 'scheduled' ? <div className="actions"><Btn size="sm" onClick={() => change(a, 'send_now')}>{t('Send now')}</Btn><Btn size="sm" kind="danger" onClick={() => change(a, 'cancel')}>{t('Cancel')}</Btn></div> : <TrashBtn kind="announcement" id={a.id} onDone={st.reload} />) }]} />
          <p className="muted small">{t('Removing an announcement from this history does not take it back from people who already got it.')}</p>
        </Card>
      </Grid></>;
  }}</Loader>;
}

/* ---------------- languages: progress and review ---------------- */
export function LanguageProgress({ onPick }) {
  const st = useLoad(() => api('/api/admin/languages/progress'));
  return <Loader state={st}>{(p) => <Card icon="🔤" title={t('Translation progress')} sub={t('{n} phrases in the app', { n: fmt(p.total) })}>
    <div className="lang-prog">{p.languages.map((l) => <button type="button" key={l.code} className="lp-row" onClick={() => onPick?.(l.code)}>
      <span className="lp-name"><b>{l.name}</b><small className="muted">{l.code}</small></span>
      <span className="lp-bar"><i style={{ width: `${l.percent}%` }} /></span><b className="lp-pct">{l.percent}%</b>
      <small className="muted lp-sub">{t('{a} missing · {b} edited here · {c} waiting for review', { a: fmt(l.missing), b: fmt(l.overrides), c: fmt(l.pending_review) })}</small></button>)}</div>
  </Card>}</Loader>;
}
export function ReviewQueue() {
  const [all, setAll] = useState(false);
  const st = useLoad(() => api(`/api/admin/translations/review${all ? '?all=1' : ''}`), [all]);
  const mark = async (x, reviewed) => { if (await act(() => api('/api/admin/translations/review', { method: 'POST', body: { lang: x.lang, phrase: x.phrase, reviewed } }))) st.reload(); };
  return <Card icon="☑" title={t('Review queue')} sub={t('text changed by admins, checked by a second person')} right={<Check label={t('Show reviewed too')} checked={all} onChange={(e) => setAll(e.target.checked)} />}>
    <Loader state={st}>{({ items }) => <Table perPage={10} rows={items} rowKey={(x) => `${x.lang}|${x.phrase}`} empty={t('Nothing waiting for review')} cols={[
      { label: t('Language'), render: (x) => <Badge s="accepted">{x.lang}</Badge> }, { label: t('English'), render: (x) => <span className="small">{x.phrase}</span> },
      { label: t('Translation'), render: (x) => <span className="small">{x.value}</span> }, { label: t('Changed'), render: (x) => when(x.updated_at) },
      { label: t('Status'), render: (x) => (x.reviewed ? <Badge s="approved">{t('Reviewed')}{x.reviewer ? ` · ${x.reviewer}` : ''}</Badge> : <Badge s="pending">{t('Waiting')}</Badge>) },
      { label: '', render: (x) => <Btn size="sm" kind={x.reviewed ? 'ghost' : 'primary'} onClick={() => mark(x, !x.reviewed)}>{t(x.reviewed ? 'Undo' : 'Approve')}</Btn> }]} />}</Loader>
  </Card>;
}

/* ---------------- monitoring: host and background jobs ---------------- */
export function HostMonitor() {
  const st = useLoad(() => api('/api/admin/monitoring/host'));
  useEffect(() => { const id = setInterval(() => st.reload(), 60e3); return () => clearInterval(id); }, []); // eslint-disable-line
  return <Loader state={st}>{(m) => {
    const last = m.samples[m.samples.length - 1] || {};
    const lbl = m.samples.map((s) => new Date(s.at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }));
    return <><Grid cols={4}>
      <Kpi icon="⚙️" label={t('CPU (this app)')} value={`${fmt(last.cpu_pct ?? 0, 1)}%`} sub={t('load {l} · {n} cores', { l: m.host.load[0], n: m.host.cpus })} />
      <Kpi icon="💾" label={t('Memory (RSS)')} value={`${fmt(last.rss_mb)} MB`} sub={t('{a} MB free of {b} MB', { a: fmt(last.sys_free_mb), b: fmt(last.sys_total_mb) })} />
      <Kpi icon="💽" label={t('Disk used')} value={last.disk_used_pct != null ? `${fmt(last.disk_used_pct, 1)}%` : '—'} tone={last.disk_used_pct > 85 ? 'warn' : ''} sub={t('where uploads are stored')} />
      <Kpi icon="🔁" label={t('Background jobs')} value={fmt(m.jobs.length)} tone={m.jobs.some((j) => j.last_ok === false) ? 'warn' : ''} sub={t('{n} failed last time', { n: m.jobs.filter((j) => j.last_ok === false).length })} /></Grid>
      <Grid cols={2}>
        <Card icon="📈" title={t('CPU and memory')} sub={t('one sample a minute')}>{m.samples.length > 1 ? <LineChart height={200} labels={lbl} series={[{ name: t('CPU %'), values: m.samples.map((s) => s.cpu_pct) }, { name: t('memory MB'), values: m.samples.map((s) => s.rss_mb), color: 'var(--c-amber)' }]} />
          : <p className="muted small">{t('The chart fills in as samples are taken (one a minute).')}</p>}<p className="muted small">{t(m.note)}</p></Card>
        <Card icon="🔁" title={t('Background jobs')} sub={t('since the server started')}>
          <Table rows={m.jobs} rowKey={(j) => j.name} empty={t('No job has run yet since the server started.')} cols={[{ label: t('Job'), render: (j) => <code className="small">{j.name}</code> },
            { label: t('Last run'), render: (j) => when(j.last_at) }, { label: t('Result'), render: (j) => (j.last_ok ? <Badge s="approved">{t('OK')}</Badge> : <Badge s="rejected" >{t('Failed')}</Badge>) },
            { label: t('Time'), num: true, render: (j) => `${fmt(j.last_ms)} ms` }, { label: t('Runs / failed'), num: true, render: (j) => `${fmt(j.runs)} / ${fmt(j.fails)}` }]} /></Card>
      </Grid></>;
  }}</Loader>;
}

/* ---------------- integrations: setup steps and delivery logs ---------------- */
const SETUP = [['email', 'Email (SMTP)', 'email'], ['sms', 'SMS', 'sms'], ['whatsapp', 'WhatsApp', 'whatsapp'], ['telegram', 'Telegram bot', 'telegram'], ['push', 'Browser push', 'push'], ['billing', 'Payments (Razorpay)', 'billing'], ['ai', 'AI assistant', 'ai'], ['storage', 'Cloud copy', 'storage']];
export function SetupSteps({ status, onOpen }) {
  const rows = SETUP.filter(([k]) => k in status);
  const done = rows.filter(([k]) => status[k]).length;
  return <Card icon="🪄" title={t('Setup steps')} sub={t('{a} of {b} connected', { a: done, b: rows.length })}>
    <div className="kt-progress"><i style={{ width: `${rows.length ? (done / rows.length) * 100 : 0}%` }} /></div>
    <ol className="setup-steps">{rows.map(([k, l, g], i) => <li key={k} className={status[k] ? 'done' : ''}><span className="ss-n">{status[k] ? <Ic i="✅" size={16} /> : i + 1}</span>
      <span><b>{t(l)}</b><br /><small className="muted">{status[k] ? t('Connected — keys are saved') : t('Add the keys from your provider, save, then send a test.')}</small></span>
      {!status[k] && <Btn size="sm" onClick={() => onOpen(g)}>{t('Set up')}</Btn>}</li>)}</ol>
    <p className="muted small">{t('A channel shows as connected once its keys are saved. It is only proven to work after a test message gets through — check the delivery log below.')}</p>
  </Card>;
}
export function IntegrationLogs() {
  const [ch, setCh] = useState('');
  const st = useLoad(() => api(`/api/admin/integration-logs${ch ? '?channel=' + ch : ''}`), [ch]);
  return <Loader state={st}>{(d) => <Card icon="🧾" title={t('Delivery and sync log')} sub={t('last 200 messages · addresses are partly hidden')} right={<select value={ch} onChange={(e) => setCh(e.target.value)} aria-label={t('Channel')}><option value="">{t('All channels')}</option>{CH.map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select>}>
    <SumStrip items={['sent', 'failed', 'skipped', 'queued'].map((s) => [t(s), fmt(d.by_status.filter((x) => x.status === s).reduce((a, x) => a + x.n, 0)), s === 'failed' && d.by_status.some((x) => x.status === 'failed') ? 'warn' : ''])} />
    <Table perPage={10} rows={d.messages} empty={t('No messages sent yet')} cols={[{ label: t('When'), render: (m) => when(m.created_at) }, { label: t('Channel'), render: (m) => <Badge s="accepted">{m.channel}</Badge> },
      { label: t('To'), render: (m) => <code className="small">{m.address || '—'}</code> }, { label: t('Status'), render: (m) => <Badge s={m.status === 'sent' || m.status === 'received' ? 'approved' : m.status === 'failed' ? 'rejected' : 'pending'}>{t(m.status)}</Badge> },
      { label: t('Error'), render: (m) => <small className="muted">{m.error || ''}</small> }]} />
    <h4>{t('Webhook calls · last result')}</h4>
    <Table rows={d.webhooks} empty={t('No webhooks yet')} cols={[{ label: t('Address'), render: (w) => <code className="small">{w.url}</code> }, { label: t('Organisation'), render: (w) => w.org || t('Platform') },
      { label: t('Events'), render: (w) => <small>{w.events}</small> }, { label: t('Last result'), render: (w) => (w.last_status ? <Badge s={/^2/.test(w.last_status) ? 'approved' : 'rejected'}>{w.last_status}</Badge> : '—') }, { label: t('Last call'), render: (w) => (w.last_at ? when(w.last_at) : '—') }]} />
  </Card>}</Loader>;
}

/* ---------------- food-safety inspections ---------------- */
const INSP_TONE = { scheduled: 'pending', passed: 'approved', conditional: 'medium', failed: 'rejected', cancelled: 'cancelled' };
export function Inspections() {
  const st = useLoad(() => api('/api/admin/inspections'));
  const [tab, setTab] = useState('upcoming');
  async function schedule(d0) {
    const d = await ask({ title: t('Schedule an inspection'), submit: t('Schedule'), initial: { org_id: d0.orgs[0]?.id || '', scheduled_at: localNow(24 * 60), inspector_id: d0.inspectors[0]?.id || '', notes: '' },
      render: (v, set) => <>
        <Field label={t('Food business')}><select value={v.org_id} onChange={(e) => set('org_id', e.target.value)}>{d0.orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></Field>
        <div className="grid g2"><Field label={t('Date and time')}><input type="datetime-local" value={v.scheduled_at} onChange={(e) => set('scheduled_at', e.target.value)} /></Field>
          <Field label={t('Inspector')}><select value={v.inspector_id} onChange={(e) => set('inspector_id', e.target.value)}><option value="">{t('Not assigned')}</option>{d0.inspectors.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field></div>
        <Field label={t('Notes')}><textarea rows={2} value={v.notes} onChange={(e) => set('notes', e.target.value)} /></Field></> });
    if (d && await act(() => api('/api/admin/inspections', { method: 'POST', body: { org_id: +d.org_id, scheduled_at: d.scheduled_at, inspector_id: d.inspector_id ? +d.inspector_id : undefined, notes: d.notes || undefined } }), t('Inspection scheduled — the business is told'))) st.reload();
  }
  async function record(i) {
    const d = await ask({ title: t('Record the result'), submit: t('Save result'), initial: { status: 'passed', score: i.score ?? '', notes: i.notes || '' },
      validate: (v) => (v.score === '' || +v.score < 0 || +v.score > 100 ? t('Score must be between 0 and 100') : null),
      render: (v, set) => <><div className="grid g2"><Field label={t('Result')}><select value={v.status} onChange={(e) => set('status', e.target.value)}>{['passed', 'conditional', 'failed'].map((s) => <option key={s} value={s}>{t(s)}</option>)}</select></Field>
        <Field label={t('Score (0–100)')}><input type="number" min="0" max="100" value={v.score} onChange={(e) => set('score', e.target.value)} /></Field></div>
        <Field label={t('Notes')}><textarea rows={3} value={v.notes} onChange={(e) => set('notes', e.target.value)} /></Field></> });
    if (d && await act(() => api(`/api/admin/inspections/${i.id}`, { method: 'PATCH', body: { status: d.status, score: +d.score, notes: d.notes } }), t('Result saved — the business is told'))) st.reload();
  }
  return <Loader state={st}>{(d) => {
    const list = d.inspections;
    const shown = tab === 'upcoming' ? list.filter((i) => i.status === 'scheduled') : list.filter((i) => i.status !== 'scheduled');
    const scored = list.filter((i) => i.score != null);
    return <><Grid cols={4}><Kpi icon="🗓" label={t('Scheduled')} value={fmt(list.filter((i) => i.status === 'scheduled').length)} /><Kpi icon="✅" label={t('Passed')} value={fmt(list.filter((i) => i.status === 'passed').length)} />
      <Kpi icon="⚠" label={t('Failed or conditional')} tone={list.some((i) => i.status === 'failed') ? 'warn' : ''} value={fmt(list.filter((i) => ['failed', 'conditional'].includes(i.status)).length)} />
      <Kpi icon="🎯" label={t('Average score')} value={scored.length ? fmt(scored.reduce((a, i) => a + i.score, 0) / scored.length, 0) : '—'} /></Grid>
      <Card icon="🔬" title={t('Inspections')} right={<Btn size="sm" kind="primary" onClick={() => schedule(d)} disabled={!d.orgs.length}>+ {t('Schedule')}</Btn>}>
        <TabBar value={tab} onChange={setTab} tabs={[['upcoming', t('Upcoming')], ['done', t('Done')]]} />
        <Table perPage={10} rows={shown} empty={t(tab === 'upcoming' ? 'No inspections planned' : 'No results yet')} cols={[{ label: t('Business'), render: (i) => <><b>{i.org_name}</b><br /><small className="muted">{i.city || ''}</small></> },
          { label: t('When'), render: (i) => when(i.scheduled_at) }, { label: t('Inspector'), render: (i) => i.inspector || '—' },
          { label: t('Status'), render: (i) => <Badge s={INSP_TONE[i.status]}>{t(i.status)}</Badge> }, { label: t('Score'), num: true, render: (i) => (i.score ?? '—') },
          { label: t('Notes'), side: true, render: (i) => i.notes || '—' },
          { label: '', render: (i) => (i.status === 'scheduled' ? <div className="actions"><Btn size="sm" kind="primary" onClick={() => record(i)}>{t('Record result')}</Btn><Btn size="sm" onClick={() => act(() => api(`/api/admin/inspections/${i.id}`, { method: 'PATCH', body: { status: 'cancelled' } })).then(st.reload)}>{t('Cancel')}</Btn></div> : null) }]} />
      </Card></>;
  }}</Loader>;
}

/* ---------------- emergency: teams and resource requests ---------------- */
export function EmergencyDetail({ id, onClose }) {
  const st = useLoad(() => api(`/api/admin/emergencies/${id}/detail`), [id]);
  const [tab, setTab] = useState('teams');
  async function addTeam() {
    const d = await ask({ title: t('Add a response team'), submit: t('Add'), initial: { name: '', lead_name: '', phone: '', members: 1 }, render: (v, set) => <>
      <Field label={t('Team name')}><input value={v.name} onChange={(e) => set('name', e.target.value)} /></Field>
      <div className="grid g2"><Field label={t('Team lead')}><input value={v.lead_name} onChange={(e) => set('lead_name', e.target.value)} /></Field><Field label={t('Phone')}><input value={v.phone} onChange={(e) => set('phone', e.target.value)} /></Field></div>
      <Field label={t('Members')}><input type="number" min="1" value={v.members} onChange={(e) => set('members', e.target.value)} /></Field></> });
    if (d && await act(() => api(`/api/admin/emergencies/${id}/teams`, { method: 'POST', body: { ...d, members: +d.members || 1, lead_name: d.lead_name || undefined, phone: d.phone || undefined } }))) st.reload();
  }
  async function addReq() {
    const d = await ask({ title: t('Add a resource request'), submit: t('Add'), initial: { item: '', quantity: '', unit: 'meals' }, render: (v, set) => <>
      <Field label={t('What is needed')}><input value={v.item} onChange={(e) => set('item', e.target.value)} placeholder={t('e.g. Drinking water')} /></Field>
      <div className="grid g2"><Field label={t('Quantity')}><input type="number" min="0" value={v.quantity} onChange={(e) => set('quantity', e.target.value)} /></Field><Field label={t('Unit')}><input value={v.unit} onChange={(e) => set('unit', e.target.value)} /></Field></div></> });
    if (d && await act(() => api(`/api/admin/emergencies/${id}/requests`, { method: 'POST', body: { item: d.item, quantity: +d.quantity, unit: d.unit || 'meals' } }))) st.reload();
  }
  async function fulfil(r, orgs) {
    const d = await ask({ title: t('Mark as fulfilled'), submit: t('Save'), initial: { org: '' }, render: (v, set) => <Field label={t('Who provided it (optional)')}><select value={v.org} onChange={(e) => set('org', e.target.value)}><option value="">—</option>{orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></Field> });
    if (d && await act(() => api(`/api/admin/emergency-requests/${r.id}`, { method: 'PATCH', body: { status: 'fulfilled', fulfilled_by: d.org ? +d.org : undefined } }))) st.reload();
  }
  const teamStatus = (x, s) => act(() => api(`/api/admin/emergency-teams/${x.id}`, { method: 'PATCH', body: { status: s } })).then(st.reload);
  return <Loader state={st}>{(d) => <Card icon="🚨" title={d.emergency.title} sub={t('response teams and resources')} right={<Btn size="sm" onClick={onClose}>✕</Btn>}>
    <SumStrip items={[[t('Teams active'), d.teams.filter((x) => x.status === 'active').length], [t('People in teams'), fmt(d.teams.filter((x) => x.status !== 'released').reduce((a, x) => a + x.members, 0))], [t('Open requests'), d.requests.filter((r) => r.status === 'open').length, d.requests.some((r) => r.status === 'open') ? 'warn' : ''], [t('Fulfilled'), d.requests.filter((r) => r.status === 'fulfilled').length]]} />
    <TabBar value={tab} onChange={setTab} tabs={[['teams', t('Response teams')], ['requests', t('Resource requests')]]} actions={tab === 'teams' ? <Btn size="sm" kind="primary" onClick={addTeam}>+ {t('Add team')}</Btn> : <Btn size="sm" kind="primary" onClick={addReq}>+ {t('Add request')}</Btn>} />
    {tab === 'teams' ? <Table rows={d.teams} empty={t('No teams yet')} cols={[{ label: t('Team'), render: (x) => <><b>{x.name}</b><br /><small className="muted">{[x.lead_name, x.phone].filter(Boolean).join(' · ')}</small></> },
      { label: t('Members'), num: true, key: 'members' }, { label: t('Status'), render: (x) => <Badge s={x.status === 'active' ? 'active' : x.status === 'standby' ? 'pending' : 'closed'}>{t(x.status)}</Badge> },
      { label: '', render: (x) => <select value={x.status} onChange={(e) => teamStatus(x, e.target.value)} aria-label={t('Status')}>{['active', 'standby', 'released'].map((s) => <option key={s} value={s}>{t(s)}</option>)}</select> }]} />
      : <Table rows={d.requests} empty={t('No resource requests yet')} cols={[{ label: t('Item'), render: (r) => <b>{r.item}</b> }, { label: t('Quantity'), num: true, render: (r) => `${fmt(r.quantity)} ${r.unit}` },
        { label: t('Status'), render: (r) => <Badge s={r.status === 'open' ? 'pending' : r.status === 'fulfilled' ? 'delivered' : 'cancelled'}>{t(r.status)}</Badge> }, { label: t('By'), render: (r) => r.fulfilled_by_name || '—' },
        { label: '', render: (r) => (r.status === 'open' ? <div className="actions"><Btn size="sm" kind="primary" onClick={() => fulfil(r, d.orgs)}>{t('Fulfilled')}</Btn><Btn size="sm" onClick={() => act(() => api(`/api/admin/emergency-requests/${r.id}`, { method: 'PATCH', body: { status: 'cancelled' } })).then(st.reload)}>{t('Cancel')}</Btn></div> : null) }]} />}
  </Card>}</Loader>;
}

/* ---------------- maps: points with a popup ---------------- */
export function PointsMap({ points, origin, label, height = 320, legend }) {
  const el = useRef(null); const [err, setErr] = useState(null);
  const pts = points.filter((p) => p.lat != null && p.lng != null);
  useEffect(() => {
    if (!el.current || (!pts.length && !origin)) return undefined;
    let map;
    loadLeaflet().then((L) => {
      if (!el.current) return;
      map = L.map(el.current);
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© OpenStreetMap contributors' }).addTo(map);
      const all = [];
      if (origin) { all.push([origin.lat, origin.lng]); L.circleMarker([origin.lat, origin.lng], { radius: 10, color: '#2f7d32', fillOpacity: 0.9, weight: 3 }).bindPopup(`<b>${escHtml(origin.name)}</b>`).addTo(map); }
      for (const p of pts) {
        all.push([p.lat, p.lng]);
        if (origin) L.polyline([[origin.lat, origin.lng], [p.lat, p.lng]], { color: p.color || '#6fe08a', weight: 2, dashArray: '4 6' }).addTo(map);
        L.circleMarker([p.lat, p.lng], { radius: 9, color: p.color || '#6fe08a', fillOpacity: 0.75, weight: 2 }).bindPopup(p.html).addTo(map);
      }
      map.fitBounds(all, { padding: [40, 40], maxZoom: 14 });
    }).catch((e) => setErr(e.message));
    return () => map?.remove();
  }, [points, origin]); // eslint-disable-line
  if (!pts.length && !origin) return <Empty icon="🗺" title={t('Nothing to show on the map')} text={t('Places appear here once they have a location.')} />;
  return <>{err ? <p className="form-msg err">{err}</p> : null}<div ref={el} className="map" style={{ height }} role="region" aria-label={label} />{legend}</>;
}

const OFFER_COLOR = { open: '#3fbf63', claimed: '#3b82f6', collected: '#2f7d32', cancelled: '#9ca3af', expired: '#ff7a6b' };
export function DonorOfferMap({ offers }) {
  const pts = offers.filter((o) => ['open', 'claimed'].includes(o.status)).map((o) => ({ lat: o.lat, lng: o.lng, color: OFFER_COLOR[o.status],
    html: `<b>${escHtml(t(o.event_type))}</b><br>${escHtml(o.description || '')}<br>~${o.meals_estimate} ${escHtml(t('meals'))} · ${escHtml(t(o.status))}` }));
  return <Card icon="🗺" title={t('Open offers on the map')} sub={t('{n} with a location', { n: pts.filter((p) => p.lat != null).length })}>
    <PointsMap points={pts} label={t('Map of donor offers')} legend={<p className="muted small"><span style={{ color: OFFER_COLOR.open }}>●</span> {t('open')} · <span style={{ color: OFFER_COLOR.claimed }}>●</span> {t('claimed')}</p>} /></Card>;
}
export function DonorSources({ offers }) {
  const by = {};
  for (const o of offers) { const k = o.event_type || 'other'; by[k] = (by[k] || 0) + 1; }
  const seg = Object.entries(by).sort((a, b) => b[1] - a[1]).map(([k, n], i) => [t(k), n, PALETTE[i % PALETTE.length]]);
  return <Card icon="🍩" title={t('Where offers come from')} sub={t('by kind of event')}>
    <Donut segments={seg} center={fmt(offers.length)} sub={t('offers')} empty={t('No donor offers yet')} /></Card>;
}

/* ---------------- city dashboard: food sources and alerts ---------------- */
const ALERT_ICON = { expired: '⏱', unverified: '🛡', emergency: '🚨', fridge_broken: '🧊', fridge_empty: '🧊', waste: '🗑' };
export function CitySources({ m }) {
  return <Grid cols={2}>
    <Card icon="🏪" title={t('Food sources · 30 days')} sub={t('listings by kind of food business')}>
      <RankBars rows={(m.sources || []).map((s) => [t(s.source), s.listings])} format={(v) => t('{n} listings', { n: fmt(v) })} empty={t('No listings yet')} /></Card>
    <Card icon="⚠" title={t('Alerts')} sub={t('things that need attention')}>
      <AlertList rows={(m.alerts || []).map((a) => ({ key: a.kind, icon: ALERT_ICON[a.kind] || '⚠', title: t(a.text), tag: fmt(a.n), tone: a.level === 'danger' ? 'urgent' : a.level === 'warn' ? 'soon' : 'ok' }))} empty={t('Nothing needs attention right now')} /></Card>
  </Grid>;
}
void Btn;
