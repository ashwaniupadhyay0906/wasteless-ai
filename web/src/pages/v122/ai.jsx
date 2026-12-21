// v1.22: Admin → AI control center. Switches and limits are the real assistant settings; usage, feedback, errors
// and actions are counted from the database. Provider keys stay in Integrations (never shown here).
import { api } from '../../lib/api.js';
import { t, fmt, when, shortDate } from '../../lib/i18n.js';
import { useLoad, Loader, Card, Kpi, Grid, Badge, Table, Btn, act, LineChart } from '../../ui/kit.jsx';
import { RankBars } from '../../ui/blocks.jsx';
import { Ic } from '../../ui/icons.jsx';

const SWITCHES = [['enabled', 'Assistant on'], ['visitor_enabled', 'Website visitors can chat'], ['files_enabled', 'Files (CSV, Excel, PDF, text, photo)'], ['actions_enabled', 'Actions after confirmation'],
  ['role_provider', 'Food providers'], ['role_ngo', 'NGOs / partners'], ['role_admin', 'Administrators']];
const LIMITS = [['chat_per_day_user', 'Messages per signed-in user per day'], ['chat_per_day_visitor', 'Messages per website visitor per day'], ['retention_days', 'Keep chats for (days, 0 = keep)']];

export function AiCenter() {
  const st = useLoad(() => api('/api/admin/ai-center'));
  const save = async (patch) => { if (await act(() => api('/api/admin/settings/assistant', { method: 'PATCH', body: patch }), t('Saved'))) st.reload(); };
  return <Loader state={st}>{(d) => {
    const s = d.settings;
    return <>
      <Grid cols={4}>
        <Kpi icon="🤖" label={t('AI provider')} value={d.provider.ready ? d.provider.name : t('Not connected')} tone={d.provider.ready ? '' : 'warn'} sub={d.provider.ready ? d.provider.model : t('Built-in answers are used')} />
        <Kpi icon="💬" label={t('Requests today')} value={fmt(d.day.n || 0)} sub={t('{a} by AI · {b} built-in', { a: fmt(d.day.ai || 0), b: fmt(d.day.builtin || 0) })} />
        <Kpi icon="⚠" label={t('Errors today')} value={fmt(d.day.errors || 0)} tone={d.day.errors ? 'warn' : ''} sub={d.day.ms ? t('average {n} ms', { n: fmt(Math.round(d.day.ms)) }) : ''} />
        <Kpi icon="👍" label={t('Feedback · 30 days')} value={`${fmt(d.feedback.up || 0)} / ${fmt(d.feedback.down || 0)}`} sub={t('helpful / not helpful')} />
      </Grid>
      <Grid cols={2}>
        <Card icon="⚙" title={t('Assistant settings')} sub={t('Only administrators with settings permission can change these.')}>
          {SWITCHES.map(([k, l]) => <div key={k} className="np-row"><Ic i={k.startsWith('role_') ? '👥' : '✦'} size={16} /><span><b>{t(l)}</b></span>
            <label className="switch"><input type="checkbox" checked={!!s[k]} onChange={(e) => save({ [k]: e.target.checked })} aria-label={t(l)} /><i /></label></div>)}
          {LIMITS.map(([k, l]) => <div key={k} className="np-row"><Ic i="⏱" size={16} /><span><b>{t(l)}</b></span>
            <input type="number" min="0" max="10000" defaultValue={s[k]} style={{ width: 90 }} onBlur={(e) => +e.target.value !== s[k] && save({ [k]: +e.target.value })} aria-label={t(l)} /></div>)}
          <p className="muted small">{t('Provider, model and API key are set in Integrations → AI. Keys are kept on the server and are never sent to browsers.')} <a href="#integrations">{t('Open Integrations')}</a></p>
        </Card>
        <Card icon="📈" title={t('Usage · last 14 days')} sub={t(d.note)}>
          {d.by_day.length > 1 ? <LineChart height={190} labels={d.by_day.map((x) => shortDate(x.d))} series={[{ name: t('requests'), values: d.by_day.map((x) => x.n) }, { name: t('by AI provider'), values: d.by_day.map((x) => x.ai || 0), color: 'var(--c-amber)' }]} />
            : <p className="muted small">{t('The chart fills in as people use the assistant.')}</p>}
          <div className="pf-grid"><div><small>{t('Requests · 30 days')}</small><b>{fmt(d.month.n || 0)}</b></div><div><small>{t('Characters sent / received · 30 days')}</small><b>{fmt(d.month.cin || 0)} / {fmt(d.month.cout || 0)}</b></div>
            <div><small>{t('Conversations kept')}</small><b>{fmt(d.conversations)}</b></div><div><small>{t('Errors · 30 days')}</small><b>{fmt(d.month.errors || 0)}</b></div></div>
        </Card>
      </Grid>
      <Grid cols={2}>
        <Card icon="👥" title={t('Use by account type · 30 days')}><RankBars rows={d.by_role.map((r) => [t(r.role), r.n])} empty={t('No use yet')} /></Card>
        <Card icon="🧭" title={t('Pages where it is used · 30 days')}><RankBars rows={d.by_page.map((r) => [r.page, r.n])} empty={t('No use yet')} /></Card>
      </Grid>
      <Card icon="🧰" title={t('Available AI tools')} sub={t('Tools only read or change the signed-in person’s own organisation, with the same checks as the pages. Tools that change data always ask for confirmation first.')}>
        <div className="ai-tools">{Object.entries(d.tools).map(([role, list]) => <div key={role}><h4>{t(role === 'visitor' ? 'Website visitors' : role === 'provider' ? 'Food providers' : role === 'ngo' ? 'NGOs / partners' : 'Administrators')}</h4>
          <ul>{list.map((x) => <li key={x.name}><code>{x.name}</code>{x.changes_data && <Badge s="pending">{t('asks first')}</Badge>}<small className="muted">{x.description}</small></li>)}</ul></div>)}</div>
      </Card>
      <Grid cols={2}>
        <Card icon="⚠" title={t('Error log')}><Table rows={d.errors} rowKey={(r, i) => i} empty={t('No errors')} cols={[{ label: t('When'), render: (r) => when(r.created_at) }, { label: t('Page'), render: (r) => r.page || '—' }, { label: t('Error'), render: (r) => <small>{r.error}</small> }]} /></Card>
        <Card icon="🧾" title={t('AI action audit log')}><Table rows={d.actions} rowKey={(r, i) => i} empty={t('No actions yet')} cols={[{ label: t('When'), render: (r) => when(r.created_at) }, { label: t('Who'), render: (r) => r.name || '—' },
          { label: t('What'), render: (r) => <Badge s={r.action === 'ai_action_failed' ? 'rejected' : 'approved'}>{t(r.action.replace(/_/g, ' '))}</Badge> }, { label: t('Details'), render: (r) => <small>{r.details}</small> }]} /></Card>
      </Grid>
      <div className="actions"><Btn onClick={st.reload}>⟳ {t('Refresh')}</Btn></div>
    </>;
  }}</Loader>;
}
