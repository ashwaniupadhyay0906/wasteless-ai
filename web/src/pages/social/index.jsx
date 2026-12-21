// Social media & ads: write once, publish to Facebook, Instagram, LinkedIn, YouTube, X, Telegram, Threads and
// Pinterest, schedule, track clicks and sign-ups, and run paid campaigns.
import { useState, useEffect } from 'react';
import { api } from '../../lib/api.js';
import { t, tr, when, fmt } from '../../lib/i18n.js';
import { useLoad, Loader, Card, Badge, Btn, Grid, Field, PwInput, Check, Table, Tabs, Empty, Kpi, act, ask, toast, confirmAsk, SumStrip, tallyItems } from '../../ui/kit.jsx';
import { TrashBtn } from '../../ui/trash.jsx';

const ICON = { facebook: 'ⓕ', instagram: '◎', threads: '@', linkedin: 'in', youtube: '▶', x: '𝕏', telegram: '✈', pinterest: 'P' };
const STATUS_TONE = { scheduled: 'pending', pending_approval: 'pending', publishing: 'accepted', published: 'published', partly_published: 'medium', failed: 'rejected', draft: 'draft' };
const copy = (s) => { navigator.clipboard?.writeText(s); toast(t('Copied')); };

function Compose({ accounts, onDone }) {
  const qs = new URLSearchParams(location.hash.split('?')[1] || '');
  const [v, setV] = useState({ title: '', caption: '', asset_id: qs.get('asset') || '', account_ids: [], when: 'now', scheduled_at: '', link_target: '/', track: true });
  const [busy, setBusy] = useState(false);
  const assets = useLoad(() => api('/api/studio/assets'));
  const set = (k, x) => setV((o) => ({ ...o, [k]: x }));
  const asset = assets.data?.assets.find((a) => a.id === +v.asset_id);
  async function caption() {
    const r = await act(() => api('/api/social/caption', { method: 'POST', body: { topic: v.caption ? '' : v.title, asset_id: v.asset_id ? +v.asset_id : undefined, platform: accounts.find((a) => v.account_ids.includes(a.id))?.platform } }));
    if (r) set('caption', r.caption);
  }
  async function submit(draft) {
    setBusy(true);
    const r = await act(() => api('/api/social/posts', { method: 'POST', body: { title: v.title || undefined, caption: v.caption, asset_id: v.asset_id ? +v.asset_id : undefined, account_ids: v.account_ids, draft,
      publish_now: v.when === 'now', scheduled_at: v.when === 'later' && v.scheduled_at ? new Date(v.scheduled_at).toISOString() : undefined, link_target: v.track ? v.link_target || '/' : '' } }));
    setBusy(false);
    if (r) {
      toast(r.status === 'published' ? t('Published') : r.status === 'pending_approval' ? t('Sent for approval') : r.status === 'scheduled' ? t('Scheduled') : r.status === 'draft' ? t('Saved as draft') : t('Some platforms failed — see the post below'), r.status === 'failed' ? 'err' : 'ok');
      setV((o) => ({ ...o, caption: '', title: '' })); onDone();
    }
  }
  const len = v.caption.length, xSel = accounts.some((a) => a.platform === 'x' && v.account_ids.includes(a.id));
  return <Card title={t('New post')}>
    <Grid cols={2}>
      <div className="form">
        <Field label={t('Title (for YouTube / Pinterest, optional)')}><input maxLength={100} value={v.title} onChange={(e) => set('title', e.target.value)} /></Field>
        <Field label={t('Caption')} hint={xSel && len > 280 ? t('X allows 280 characters') : `${len} ${t('characters')}`}><textarea rows={6} maxLength={3000} value={v.caption} onChange={(e) => set('caption', e.target.value)} /></Field>
        <Btn size="sm" onClick={caption}>✦ {t('Write caption with AI')}</Btn>
        <Field label={t('Picture or video from AI Studio')}><select value={v.asset_id} onChange={(e) => set('asset_id', e.target.value)}><option value="">{t('No media (text only)')}</option>
          {(assets.data?.assets || []).filter((a) => ['image', 'video', 'animation'].includes(a.kind)).map((a) => <option key={a.id} value={a.id}>{a.kind} · {a.title}</option>)}</select></Field>
        {asset && (asset.kind === 'image' ? <img className="st-thumb" src={'/' + asset.path} alt="" /> : <video className="st-thumb" src={'/' + asset.path} muted />)}
      </div>
      <div className="form">
        <Field group label={t('Post to')}>{accounts.length ? <div className="check-grid">{accounts.map((a) => <Check key={a.id} label={`${ICON[a.platform] || ''} ${a.name}`} checked={v.account_ids.includes(a.id)} onChange={(e) => set('account_ids', e.target.checked ? [...v.account_ids, a.id] : v.account_ids.filter((x) => x !== a.id))} />)}</div>
          : <p className="muted small">{t('Connect an account in the Accounts tab first.')}</p>}</Field>
        <Field label={t('When')}><select value={v.when} onChange={(e) => set('when', e.target.value)}><option value="now">{t('Publish now')}</option><option value="later">{t('Schedule')}</option></select></Field>
        {v.when === 'later' && <Field label={t('Date and time')}><input type="datetime-local" value={v.scheduled_at} onChange={(e) => set('scheduled_at', e.target.value)} /></Field>}
        <Check label={t('Add a tracked link (counts clicks and sign-ups)')} checked={v.track} onChange={(e) => set('track', e.target.checked)} />
        {v.track && <Field label={t('Link goes to')}><select value={v.link_target} onChange={(e) => set('link_target', e.target.value)}><option value="/">{t('Home page')}</option><option value="/?register=provider">{t('Register a kitchen')}</option><option value="/?register=ngo">{t('Register an NGO')}</option><option value="/donate">{t('Donate food')}</option><option value="/transparency">{t('Transparency page')}</option></select></Field>}
        <div className="actions"><Btn kind="primary" busy={busy} disabled={!v.caption.trim() || !v.account_ids.length} onClick={() => submit(false)}>{v.when === 'now' ? t('Publish') : t('Schedule')}</Btn><Btn busy={busy} disabled={!v.caption.trim()} onClick={() => submit(true)}>{t('Save draft')}</Btn></div>
        <p className="muted small">{t('Posts by non-marketing admins wait for approval when approval is turned on in Platform settings.')}</p>
      </div>
    </Grid>
  </Card>;
}

function Posts({ ctx }) {
  const acc = useLoad(() => api('/api/social/accounts'));
  const st = useLoad(() => api('/api/social/posts'));
  const approver = ctx.user.admin_role === 'super' || ctx.user.admin_role === 'marketing' || !ctx.user.admin_role;
  const action = async (p, a) => { if (await act(() => api(`/api/social/posts/${p.id}`, { method: 'PATCH', body: { action: a } }), t('Done'))) st.reload(); };
  return <>
    <Loader state={acc}>{({ accounts }) => <Compose accounts={accounts} onDone={st.reload} />}</Loader>
    <Card title={t('Posts')}><Loader state={st}>{({ posts }) => <><SumStrip items={tallyItems(posts, 'status')} /><Table rows={posts} empty={t('No posts yet')} cols={[
      { label: t('Post'), render: (p) => <><b>{p.title || p.caption.slice(0, 60)}</b><br /><small className="muted">{p.author} · {when(p.created_at)}</small></> },
      { label: t('Status'), render: (p) => <><Badge s={STATUS_TONE[p.status] || p.status}>{t(p.status.replace(/_/g, ' '))}</Badge>{p.status === 'scheduled' && <><br /><small className="muted">{when(p.scheduled_at)}</small></>}</> },
      { label: t('Where'), render: (p) => p.results ? Object.values(p.results).map((r, i) => <div key={i} className="small">{ICON[r.platform]} {r.name}: {r.ok ? (r.url ? <a href={r.url} target="_blank" rel="noopener">{t('view')}</a> : '✔') : <span className="err-text" title={r.error}>✕ {tr(r.error || '').slice(0, 60)}</span>}
        {r.metrics ? <span className="muted"> · {Object.entries(r.metrics).map(([k, x]) => `${t(k)} ${fmt(x)}`).join(' · ')}</span> : null}</div>) : <small className="muted">{t('{n} account(s)', { n: p.account_ids.length })}</small> },
      { label: t('Clicks / sign-ups'), num: true, render: (p) => p.link_code ? `${fmt(p.clicks)} / ${fmt(p.registrations)}` : '—' },
      { label: '', render: (p) => <div className="actions">
        {p.status === 'pending_approval' && approver && <><Btn size="sm" kind="primary" onClick={() => action(p, 'approve')}>{t('Approve')}</Btn><Btn size="sm" onClick={() => action(p, 'reject')}>{t('Back to draft')}</Btn></>}
        {['failed', 'partly_published'].includes(p.status) && <Btn size="sm" onClick={() => action(p, 'retry')}>{t('Retry')}</Btn>}
        {['published', 'partly_published'].includes(p.status) && <Btn size="sm" onClick={() => act(() => api(`/api/social/posts/${p.id}/metrics`, { method: 'POST' })).then(st.reload)}>{t('Refresh stats')}</Btn>}
        {!['published', 'partly_published', 'publishing'].includes(p.status) && <TrashBtn kind="social_post" id={p.id} onDone={st.reload} />}
      </div> }]} /></>}</Loader></Card>
  </>;
}

const NEEDS = { facebook: 'Page ID and a Page access token', instagram: 'Instagram business account ID and the linked Page token', threads: 'Threads user ID and token', linkedin: 'Organisation URN (urn:li:organization:123) and token',
  youtube: 'OAuth token (use “Connect with Google”)', x: 'OAuth 2.0 user token (use “Connect with X”)', telegram: 'Channel @username or chat ID — the bot must be an admin of the channel', pinterest: 'Board ID and token' };
function Accounts() {
  const st = useLoad(async () => { const [a, p] = await Promise.all([api('/api/social/accounts'), api('/api/social/platforms')]); return { ...a, ...p }; });
  useEffect(() => { const m = /oauth=([^&]+)/.exec(location.hash); if (m) { const x = decodeURIComponent(m[1]); toast(x.startsWith('connected') ? t('{n} account(s) connected', { n: x.split(':')[1] }) : t('Login did not finish') + ': ' + x, x.startsWith('connected') ? 'ok' : 'err'); history.replaceState(null, '', '#social'); } }, []);
  async function add(platforms) {
    const d = await ask({ title: t('Connect an account'), submit: t('Connect'), initial: { platform: 'facebook', name: '', external_id: '', token: '' }, wide: true,
      render: (v, set) => <><Field label={t('Platform')}><select value={v.platform} onChange={(e) => set('platform', e.target.value)}>{platforms.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}</select></Field>
        <p className="muted small">{t('Needed')}: {t(NEEDS[v.platform])}</p>
        <Field label={t('Name shown here')}><input value={v.name} onChange={(e) => set('name', e.target.value)} placeholder="WasteLess Lucknow" /></Field>
        <Field label={t('Page / account / channel ID')}><input value={v.external_id} onChange={(e) => set('external_id', e.target.value)} /></Field>
        <Field label={t('Access token')} hint={v.platform === 'telegram' ? t('leave empty to use the bot from Integrations') : ''}><PwInput value={v.token} onChange={(e) => set('token', e.target.value)} autoComplete="off" /></Field></> });
    if (d && await act(() => api('/api/social/accounts', { method: 'POST', body: d }), t('Account connected'))) st.reload();
  }
  const oauth = async (p) => { const r = await act(() => api(`/api/social/oauth/${p}/start`)); if (r) location.href = r.url; };
  return <Loader state={st}>{({ accounts, platforms, oauth: o, https }) => <>
    {!https && <div className="alert medium"><span className="ai">ℹ</span><div>{t('Instagram, Facebook photos, Threads and Pinterest download your media from your website, so PUBLIC_URL must be your https:// address.')}</div></div>}
    <Card title={t('Connected accounts')} right={<div className="actions">
      {Object.entries({ meta: 'Facebook / Instagram / Threads', linkedin: 'LinkedIn', google: 'YouTube', x: 'X', pinterest: 'Pinterest' }).map(([k, l]) => <Btn key={k} size="sm" disabled={!o[k]} title={o[k] ? '' : t('Add the app ID and secret in Integrations first')} onClick={() => oauth(k)}>{t('Connect with')} {l}</Btn>)}
      <Btn size="sm" kind="primary" onClick={() => add(platforms)}>+ {t('Add with a token')}</Btn></div>}>
      <Table rows={accounts} empty={t('No accounts connected yet')} cols={[{ label: t('Account'), render: (a) => <><b>{ICON[a.platform]} {a.name}</b><br /><small className="muted">{a.platform} · {a.external_id || '—'}</small></> },
        { label: t('Status'), render: (a) => <Badge s={a.status === 'connected' ? 'active' : 'rejected'}>{t(a.status)}</Badge> }, { label: t('Added'), render: (a) => when(a.created_at) },
        { label: '', render: (a) => <div className="actions"><Btn size="sm" onClick={async () => { const r = await act(() => api(`/api/social/accounts/${a.id}/test`, { method: 'POST' })); if (r) { toast(r.ok ? t('Connection works') : t('Connection failed') + (r.status ? ` (HTTP ${r.status})` : ''), r.ok ? 'ok' : 'err'); st.reload(); } }}>{t('Test')}</Btn>
          <Btn size="sm" kind="danger" onClick={async () => { if (await confirmAsk(t('Disconnect this account?'), '', t('Disconnect'))) { await act(() => api(`/api/social/accounts/${a.id}`, { method: 'DELETE' })); st.reload(); } }}>{t('Disconnect')}</Btn></div> }]} />
    </Card>
    <Card title={t('How posting works')}><ul className="small">
      <li>{t('Facebook Pages, Instagram business accounts, Threads and LinkedIn pages need a Meta / LinkedIn developer app; the app must pass their review before it can post for you.')}</li>
      <li>{t('X (Twitter) needs a paid API plan to post.')}</li>
      <li>{t('WhatsApp does not allow posting to Status or Channels from other apps — share the poster from your phone instead.')}</li>
      <li>{t('Tokens are stored encrypted and are never shown again.')}</li></ul></Card>
  </>}</Loader>;
}

function Ads() {
  const st = useLoad(async () => { const [a, p, c] = await Promise.all([api('/api/social/ads'), api('/api/social/posts'), api('/api/public/geo').catch(() => ({ countries: [], cities: [] }))]); return { ...a, posts: p.posts, geo: c }; });
  async function create(posts, geo) {
    const d = await ask({ title: t('New ad campaign'), submit: t('Create'), wide: true, initial: { platform: 'meta', name: '', daily_budget: 500, currency: 'INR', start_date: '', end_date: '', post_id: '', link_target: '/', countries: 'IN', cities: '', radius_km: 15, age_min: 18, age_max: 65, interests: '' },
      render: (v, set) => <><Grid cols={2}><Field label={t('Platform')}><select value={v.platform} onChange={(e) => set('platform', e.target.value)}><option value="meta">Facebook + Instagram</option><option value="google">{t('Google / YouTube (prepare)')}</option><option value="linkedin">{t('LinkedIn (prepare)')}</option></select></Field>
        <Field label={t('Campaign name')}><input value={v.name} onChange={(e) => set('name', e.target.value)} /></Field>
        <Field label={t('Daily budget')}><input type="number" min="1" value={v.daily_budget} onChange={(e) => set('daily_budget', e.target.value)} /></Field>
        <Field label={t('Currency')}><input maxLength={3} value={v.currency} onChange={(e) => set('currency', e.target.value.toUpperCase())} /></Field>
        <Field label={t('Start')}><input type="date" value={v.start_date} onChange={(e) => set('start_date', e.target.value)} /></Field><Field label={t('End')}><input type="date" value={v.end_date} onChange={(e) => set('end_date', e.target.value)} /></Field>
        <Field label={t('Use this post (picture + caption)')}><select value={v.post_id} onChange={(e) => set('post_id', e.target.value)}><option value="">—</option>{posts.map((p) => <option key={p.id} value={p.id}>{p.title || p.caption.slice(0, 50)}</option>)}</select></Field>
        <Field label={t('Link goes to')}><select value={v.link_target} onChange={(e) => set('link_target', e.target.value)}><option value="/">{t('Home page')}</option><option value="/?register=provider">{t('Register a kitchen')}</option><option value="/?register=ngo">{t('Register an NGO')}</option><option value="/donate">{t('Donate food')}</option></select></Field>
        <Field label={t('Countries (codes)')}><input value={v.countries} onChange={(e) => set('countries', e.target.value)} placeholder="IN" /></Field>
        <Field label={t('Cities')}><input value={v.cities} onChange={(e) => set('cities', e.target.value)} placeholder={geo.cities.slice(0, 3).map((c) => c.name).join(', ')} /></Field>
        <Field label={t('Radius (km)')}><input type="number" value={v.radius_km} onChange={(e) => set('radius_km', e.target.value)} /></Field>
        <Field label={t('Age')}><div className="row"><input type="number" value={v.age_min} onChange={(e) => set('age_min', e.target.value)} /><input type="number" value={v.age_max} onChange={(e) => set('age_max', e.target.value)} /></div></Field></Grid>
        <Field label={t('Interests')}><input value={v.interests} onChange={(e) => set('interests', e.target.value)} placeholder={t('volunteering, restaurants, charity')} /></Field></> });
    if (!d) return;
    const split = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean);
    if (await act(() => api('/api/social/ads', { method: 'POST', body: { platform: d.platform, name: d.name, daily_budget: +d.daily_budget, currency: d.currency, start_date: d.start_date || undefined, end_date: d.end_date || undefined, post_id: d.post_id ? +d.post_id : undefined, link_target: d.link_target,
      targeting: { countries: split(d.countries), cities: split(d.cities), radius_km: +d.radius_km, age_min: +d.age_min, age_max: +d.age_max, interests: split(d.interests) } } }), t('Campaign saved as draft'))) st.reload();
  }
  const run = async (a, x) => { if (x === 'launch' && !(await confirmAsk(t('Start spending on this campaign?'), t('Meta will charge your ad account up to {b} {c} per day.', { b: a.daily_budget, c: a.currency }), t('Launch'), false))) return; if (await act(() => api(`/api/social/ads/${a.id}/${x}`, { method: 'POST' }), t('Done'))) st.reload(); };
  return <Loader state={st}>{({ ads, posts, meta_ready, geo }) => <>
    {ads.length ? <SumStrip items={tallyItems(ads, 'status')} /> : null}
    {!meta_ready && <div className="alert medium"><span className="ai">ℹ</span><div>{t('To run Facebook / Instagram ads: add the Meta app and your ad account ID in Integrations, then “Connect with Facebook” in Accounts.')}</div></div>}
    <Card title={t('Ad campaigns')} right={<Btn kind="primary" size="sm" onClick={() => create(posts, geo)}>+ {t('New campaign')}</Btn>}>
      <Table rows={ads} empty={t('No campaigns yet')} cols={[{ label: t('Campaign'), render: (a) => <><b>{a.name}</b><br /><small className="muted">{a.platform} · {a.daily_budget} {a.currency}/{t('day')} · {[...a.targeting.countries || [], ...a.targeting.cities || []].join(', ')}</small></> },
        { label: t('Status'), render: (a) => <><Badge s={a.status === 'active' ? 'active' : a.status === 'failed' ? 'rejected' : 'draft'}>{t(a.status)}</Badge>{a.error && <><br /><small className="err-text">{a.error}</small></>}</> },
        { label: t('Results'), render: (a) => <small>{a.metrics ? `${t('impressions')} ${fmt(a.metrics.impressions)} · ${t('clicks')} ${fmt(a.metrics.clicks)} · ${t('spent')} ${fmt(a.metrics.spend, 2)}` : '—'}<br />{t('Link clicks')} {fmt(a.link_clicks)} · {t('sign-ups')} {fmt(a.registrations)}</small> },
        { label: '', render: (a) => <div className="actions">{a.platform === 'meta' ? <>{a.status !== 'active' && <Btn size="sm" kind="primary" onClick={() => run(a, 'launch')}>{t('Launch')}</Btn>}
          {a.status === 'active' && <Btn size="sm" onClick={() => run(a, 'pause')}>{t('Pause')}</Btn>}{a.external_ids && <Btn size="sm" onClick={() => run(a, 'metrics')}>{t('Refresh stats')}</Btn>}</>
          : <Btn size="sm" onClick={() => copy(`${a.name}\n${t('Budget')}: ${a.daily_budget} ${a.currency}/${t('day')}\n${t('Targeting')}: ${JSON.stringify(a.targeting)}\n${t('Link')}: ${location.origin}/r/${a.link_code}`)}>{t('Copy brief')}</Btn>}</div> }]} />
    </Card></>}</Loader>;
}

function Links() {
  const st = useLoad(() => api('/api/social/links'));
  async function add() {
    const d = await ask({ title: t('New tracked link'), submit: t('Create'), initial: { target: '/', source: 'whatsapp', campaign: '' },
      render: (v, set) => <><Field label={t('Goes to (path on this site)')}><input value={v.target} onChange={(e) => set('target', e.target.value)} /></Field>
        <Field label={t('Where you will share it')}><input value={v.source} onChange={(e) => set('source', e.target.value)} placeholder="whatsapp, poster, email" /></Field>
        <Field label={t('Campaign')}><input value={v.campaign} onChange={(e) => set('campaign', e.target.value)} /></Field></> });
    if (d) { const r = await act(() => api('/api/social/links', { method: 'POST', body: d })); if (r) { copy(location.origin + '/r/' + r.code); st.reload(); } }
  }
  return <Loader state={st}>{({ links }) => <>
    <Grid cols={3}><Kpi label={t('Links')} value={fmt(links.length)} /><Kpi label={t('Clicks')} value={fmt(links.reduce((a, l) => a + l.clicks, 0))} /><Kpi label={t('Sign-ups from links')} value={fmt(links.reduce((a, l) => a + l.registrations, 0))} /></Grid>
    <Card title={t('Tracked links')} right={<Btn size="sm" kind="primary" onClick={add}>+ {t('New link')}</Btn>}>
      <Table rows={links} cols={[{ label: t('Link'), render: (l) => <button className="as-link" onClick={() => copy(location.origin + '/r/' + l.code)}>/r/{l.code}</button> }, { label: t('Goes to'), key: 'target' },
        { label: t('Source'), render: (l) => <>{l.source}{l.org_name ? ` · ${l.org_name}` : ''}{l.campaign ? <><br /><small className="muted">{l.campaign}</small></> : null}</> },
        { label: t('Clicks'), num: true, render: (l) => fmt(l.clicks) }, { label: t('Sign-ups'), num: true, render: (l) => fmt(l.registrations) }, { label: t('Created'), render: (l) => when(l.created_at) }]} />
    </Card></>}</Loader>;
}

function Social({ ctx }) {
  const [tab, setTab] = useState(/oauth=/.test(location.hash) ? 'accounts' : 'posts');
  return <><Tabs value={tab} onChange={setTab} tabs={[['posts', t('Posts')], ['accounts', t('Accounts')], ['ads', t('Paid ads')], ['links', t('Links & referrals')]]} />
    {tab === 'posts' ? <Posts ctx={ctx} /> : tab === 'accounts' ? <Accounts /> : tab === 'ads' ? <Ads /> : <Links />}</>;
}
void Empty;
export const socialPage = { key: 'social', title: 'Social media & ads', icon: '📣', Comp: Social, perm: 'social' };
