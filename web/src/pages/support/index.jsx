// v1.11: Customer support — kitchens and NGOs open tickets; administrators answer them from the Support inbox
// (the answer is emailed to the registered address when email is connected, and always shows in the panel).
import { Ic } from '../../ui/icons.jsx';
import { RateTicket, TicketNotes, SupportStats } from '../v119/index.jsx';
import { useState } from 'react';
import { api } from '../../lib/api.js';
import { t, tr, when } from '../../lib/i18n.js';
import { useLoad, Loader, Card, Badge, Table, Btn, Grid, Field, FormMsg, useForm, act, toast, Empty, Kpi, Check } from '../../ui/kit.jsx';
import { QuickBar } from '../../ui/blocks.jsx';
import { fmt } from '../../lib/i18n.js';

export const CATEGORY = {
  login: 'Login or password', pickup: 'Pickups and deliveries', listing: 'Surplus listings', food_log: 'Food log and forecast', volunteers: 'Volunteers',
  receipts: 'Receipts and certificates', documents: 'Documents and verification', billing: 'Plan and billing', food_safety: 'Food safety', account: 'My account and data', bug: 'Something is not working', other: 'Something else',
};
const PANEL_CATS = { provider: ['login', 'listing', 'pickup', 'food_log', 'documents', 'billing', 'food_safety', 'account', 'bug', 'other'], ngo: ['login', 'pickup', 'volunteers', 'receipts', 'documents', 'billing', 'food_safety', 'account', 'bug', 'other'] };

function Thread({ messages }) {
  return <ol className="thread">{messages.map((m) => <li key={m.id} className={m.from_admin ? 'from-admin' : 'from-user'}>
    <div className="thread-meta"><b>{m.from_admin ? (m.automatic ? t('Automatic help') : t('Support team')) : (m.author || t('You'))}</b> <small className="muted">{when(m.created_at)}</small></div>
    <div className="thread-body">{m.body}</div></li>)}</ol>;
}

/* ---------------- kitchen / NGO panel ---------------- */
function CustomerSupport({ ctx }) {
  const u = ctx.user;
  const meta = useLoad(() => api('/api/support/categories'));
  const st = useLoad(() => api('/api/support/tickets'), [], { live: ['notification'] });
  const f = useForm({ category: '', subject: '', body: '' });
  const [open, setOpen] = useState(null);
  // v1.18 "Report a problem": page, browser and app version are added only if the person leaves this ticked. No screenshot, no form data.
  const [tech, setTech] = useState(true);
  const lastPage = (() => { try { return (sessionStorage.getItem('wl_lastpage') || '').split('|'); } catch { return []; } })();
  const ref = `WL-${Date.now().toString(36).toUpperCase()}`;
  const techText = () => { const ua = navigator.userAgent; const br = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
    const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
    return `\n\n---\n${t('Technical details')}: ${t('page')} ${lastPage[1] ? t(lastPage[1]) : '—'} (#${lastPage[0] || '—'}) · ${br} ${os} · ${window.innerWidth}×${window.innerHeight} · ${ctx.version?.label || ''} · ${t('reference')} ${ref}`; };
  const [reply, setReply] = useState('');
  const cats = PANEL_CATS[u.role] || Object.keys(CATEGORY);
  const tk = st.data?.tickets || [];
  return <>
    <Grid cols={4}>
      <Kpi icon="🎫" label={t('My tickets')} value={fmt(tk.length)} sub={t('all time')} />
      <Kpi icon="📬" tone={tk.some((x) => x.status === 'open') ? 'warn' : ''} label={t('Open')} value={fmt(tk.filter((x) => x.status === 'open').length)} sub={t('waiting for the team')} />
      <Kpi icon="🔧" label={t('In progress')} value={fmt(tk.filter((x) => x.status === 'in_progress').length)} sub={t('being worked on')} />
      <Kpi icon="✅" label={t('Solved / closed')} value={fmt(tk.filter((x) => ['solved', 'closed'].includes(x.status)).length)} sub={t('finished')} />
    </Grid>
    <div className="ov-row2" style={{ gridTemplateColumns: '1.4fr 1fr' }}>
      <Card icon="🎫" title={t('Submit a support request')}>
        <p className="muted small">{t('Choose what the problem is about, write a short subject and the details. The administrator gets it at once and replies here and to your registered email ({e}).', { e: u.email })}</p>
        <form className="form" onSubmit={(e) => f.submit(e, async (v) => {
          const r = await api('/api/support/tickets', { method: 'POST', body: { ...v, body: (v.body + (tech ? techText() : '')).slice(0, 4000) } }); f.setV({ category: '', subject: '', body: '' }); st.reload(); setOpen(r.id);
          return t('Ticket #{n} sent.', { n: r.id }) + ' ' + tr(r.message);
        })}>
          <Field label={t('Problem')}><select required {...f.bind('category')}><option value="">{t('Choose…')}</option>{cats.map((c) => <option key={c} value={c}>{t(CATEGORY[c])}</option>)}</select></Field>
          {f.v.category === 'food_safety' && <div className="note warn small">⚠ {t('Food-safety tickets go to the top of the administrator’s list. If someone is ill, call a doctor or 108 first.')}</div>}
          <Field label={t('Subject')}><input required minLength={4} maxLength={120} placeholder={t('For example: pickup marked late but we were on time')} {...f.bind('subject')} /></Field>
          <Field label={t('Details')} hint={t('what happened, when, which pickup or page')}><textarea rows={6} required minLength={10} maxLength={4000} {...f.bind('body')} /></Field>
          <Check label={t('Add technical details: the page I came from ({p}), browser and app version', { p: lastPage[1] ? t(lastPage[1]) : '—' })} checked={tech} onChange={(e) => setTech(e.target.checked)} />
          <p className="muted small">{t('No screenshot and nothing you typed on other pages is sent. Never write passwords or card numbers in a ticket.')}</p>
          <FormMsg msg={f.msg} /><Btn kind="primary" type="submit" busy={f.busy}>{t('Send ticket')}</Btn>
        </form>
      </Card>
      <div className="stack"><Card icon="📚" title={t('Quick help')} sub={t('Find answers quickly from our most popular articles.')}>
        <div>{[['🚀', 'Getting started', 'start'], ['✎', 'Menu & food logs', 'log'], ['📈', 'AI forecasting', 'forecast'], ['🤝', 'Donations & pickup', 'pickup'], ['💳', 'Plan & billing', 'billing']].map(([i, l]) => <a key={l} className="alert-row as-row" href="#help"><span className="ar-ic"><Ic i={i} size={17} /></span><b>{t(l)}</b><span>›</span></a>)}</div></Card>
      <Card icon="💡" title={t('Before you write')}>
        <p className="small">{t('Many questions are answered in the Help center. When your ticket matches a help article, it is added to the ticket automatically; the ticket still stays open for the administrator.')}</p>
        <div className="actions"><a className="btn btn-ghost btn-sm" href="#help">❓ {t('Open Help center')}</a></div>
        <Loader state={meta}>{({ email }) => (email
          ? <p className="ok-note small">✓ {t('Replies are also emailed to you.')}</p>
          : <div className="note small">{t('Email is not connected on this website yet, so replies show only here. You get a notification in the bell.')}</div>)}</Loader>
        <p className="muted small">{t('Payments, documents, food safety and account questions are always answered by a person, never automatically.')}</p>
      </Card>
      <Card icon="🎧" title={t('Need immediate help?')}><p className="muted small">{t('Live chat with a person is not available yet. Send a ticket — urgent food-safety tickets go to the top of the list. If someone is ill, call 108 first.')}</p></Card></div>
    </div>
    <Loader state={st}>{({ tickets }) => <Card icon="📋" title={t('My tickets')} right={<span className="muted small">{t('{n} total', { n: tickets.length })}</span>}>
      {!tickets.length ? <Empty title={t('No tickets yet')} text={t('When you send one, it appears here with every reply.')} /> : <>
        <Table rows={tickets} cols={[{ label: '#', render: (x) => x.id }, { label: t('Subject'), render: (x) => <><b>{x.subject}</b><br /><small className="muted">{t(CATEGORY[x.category] || x.category)}</small></> },
          { label: t('Status'), render: (x) => <><Badge s={x.status} />{x.priority === 'high' && <> <Badge s="high">{t('urgent')}</Badge></>}<br /><RateTicket tk={x} done={st.reload} /></> }, { label: t('Updated'), render: (x) => when(x.updated_at) },
          { label: '', render: (x) => <Btn size="sm" onClick={() => setOpen(open === x.id ? null : x.id)}>{open === x.id ? t('Close') : t('Open')}</Btn> }]} />
        {tickets.filter((x) => x.id === open).map((x) => <div key={x.id} className="ticket-open">
          <h4>#{x.id} · {x.subject}</h4><Thread messages={x.messages} />
          {x.status !== 'closed' && <div className="form"><Field label={t('Add a reply')}><textarea rows={3} maxLength={4000} value={reply} onChange={(e) => setReply(e.target.value)} /></Field>
            <Btn kind="primary" size="sm" disabled={reply.trim().length < 2} onClick={async () => { if (await act(() => api(`/api/support/tickets/${x.id}/reply`, { method: 'POST', body: { body: reply } }), t('Reply sent'))) { setReply(''); st.reload(); } }}>{t('Send reply')}</Btn></div>}
        </div>)}
      </>}
    </Card>}</Loader>
  </>;
}

export const supportPanelPages = { group: 'Customer support', pages: [{ key: 'helpdesk', title: 'Support', icon: '💬', Comp: CustomerSupport }] };

/* ---------------- admin: Support inbox ---------------- */
function SupportInbox() {
  const [status, setStatus] = useState('');
  const st = useLoad(() => api('/api/admin/support' + (status ? '?status=' + status : '')), [status], { live: ['support'] });
  const [openId, setOpenId] = useState(null);
  return <Loader state={st}>{({ tickets, counts, email }) => <>
    <SupportStats />
    <Grid cols={4}>{[['open', '📬'], ['in_progress', '🔧'], ['solved', '✅'], ['closed', '🗂']].map(([k, i]) => <Kpi key={k} icon={i} tone={k === 'open' && counts[k] ? 'warn' : ''} label={t(k.replace('_', ' '))} value={fmt(counts[k] || 0)} sub={t('tickets')} />)}</Grid>
    {!email && <div className="note warn small">⚠ {t('Email is not connected (Integrations → Email). Replies are saved and shown in the person’s panel, but cannot be emailed. Website visitors (no account) can only be answered by email.')}</div>}
    <Card icon="📥" title={t('Support inbox')} right={<div className="pl-chips" role="group" aria-label={t('Status')}>{['', 'open', 'in_progress', 'solved', 'closed'].map((x) => <button key={x || 'all'} className={`pl-chip${status === x ? ' on' : ''}`} onClick={() => setStatus(x)}>{t(x ? x.replace('_', ' ') : 'All')}</button>)}</div>}>
      <Table rows={tickets} empty={t('No tickets')} cols={[{ label: '#', render: (x) => x.id },
        { label: t('From'), render: (x) => <><b>{x.name || '—'}</b><br /><small className="muted">{x.org_name || t(x.panel === 'website' ? 'Website visitor' : x.panel || '')} · {x.email}</small></> },
        { label: t('Subject'), render: (x) => <><b>{x.subject}</b><br /><small className="muted">{t(CATEGORY[x.category] || x.category)}</small></> },
        { label: t('Status'), render: (x) => <><Badge s={x.status} />{x.priority === 'high' && <> <Badge s="high">{t('urgent')}</Badge></>}{x.rating ? <><br /><small>{'★'.repeat(x.rating)}</small></> : null}</> },
        { label: t('Received'), render: (x) => when(x.created_at) },
        { label: '', render: (x) => <Btn size="sm" kind={openId === x.id ? 'primary' : 'ghost'} onClick={() => setOpenId(openId === x.id ? null : x.id)}>{openId === x.id ? t('Close') : t('Open')}</Btn> }]} />
    </Card>
    {openId && <TicketAdmin id={openId} email={email} onChange={st.reload} />}
  </>}</Loader>;
}
function TicketAdmin({ id, email, onChange }) {
  const st = useLoad(() => api(`/api/admin/support/${id}`), [id]);
  const [body, setBody] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    const r = await act(() => api(`/api/admin/support/${id}/reply`, { method: 'POST', body: { body: body.trim() || undefined, status: status || undefined } }));
    setBusy(false); if (r) { toast(tr(r.message)); setBody(''); setStatus(''); st.reload(); onChange(); }
  };
  return <Loader state={st}>{({ ticket: x }) => <Card title={`#${x.id} · ${x.subject}`} right={<><Badge s={x.status} />{x.priority === 'high' && <> <Badge s="high">{t('urgent')}</Badge></>}</>}>
    <p className="muted small">{x.name} · {x.email}{x.org_name ? ' · ' + x.org_name : ''} · {t(CATEGORY[x.category] || x.category)} · {when(x.created_at)}</p>
    <Thread messages={x.messages} />
    {x.rating ? <p className="small">{t('Rating')}: {'★'.repeat(x.rating)}{'☆'.repeat(5 - x.rating)}{x.rating_note ? ` — “${x.rating_note}”` : ''}</p> : null}
    <TicketNotes id={x.id} assigned={x.assigned_to} onChange={() => { st.reload(); onChange(); }} />
    <div className="form">
      <Field label={t('Your answer')} hint={email ? t('emailed to {e}', { e: x.email }) : t('shown in their panel (email not connected)')}><textarea rows={5} maxLength={4000} value={body} onChange={(e) => setBody(e.target.value)} /></Field>
      <Field label={t('Status after sending')}><select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">{t('Keep (open → in progress)')}</option>{['in_progress', 'solved', 'closed', 'open'].map((s) => <option key={s} value={s}>{t(s.replace('_', ' '))}</option>)}</select></Field>
      <p className="muted small">{t('Marking a ticket solved sends a short automatic email even without a written answer.')}</p>
      <div className="actions"><Btn kind="primary" busy={busy} disabled={!body.trim() && !status} onClick={send}>{t(body.trim() ? 'Send answer' : 'Update status')}</Btn></div>
    </div>
  </Card>}</Loader>;
}
export const adminSupportPage = { key: 'support-inbox', title: 'Support inbox', icon: '💬', Comp: SupportInbox, perm: 'support' };
