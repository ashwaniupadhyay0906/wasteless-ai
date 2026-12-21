// v1.02 admin pages: countries & cities, integrations, feature switches, backups, monitoring, emergencies,
// sponsors, ledger, city dashboard, donor offers, food-safety inspection and research.
import { useState } from 'react';
import { api, download } from '../../lib/api.js';
import { t, tr, fmt, pct, when, shortDate } from '../../lib/i18n.js';
import { useLoad, Loader, Card, Kpi, Badge, Table, Btn, Grid, Field, PwInput, Check, Tabs, Empty, LineChart, BarChart, act, ask, toast, confirmAsk, SumStrip, tallyItems, autoDetail } from '../../ui/kit.jsx';
import { TrashBtn, trashSelect } from '../../ui/trash.jsx';
import { PlanEditor, RestoreBanner, restoreBackup } from '../v114/admin.jsx';
import { PromoCodes } from '../v119/index.jsx';
import { HostMonitor, SetupSteps, IntegrationLogs, Inspections, EmergencyDetail, DonorOfferMap, DonorSources, CitySources } from '../v121/admin.jsx';
import { TabBar } from '../../ui/blocks.jsx';

const copy = (s) => { navigator.clipboard?.writeText(s); toast(t('Copied')); };
const CHANNEL_LABEL = { email: 'Email', sms: 'SMS', whatsapp: 'WhatsApp', telegram: 'Telegram', push: 'Phone push notifications', ai: 'AI assistant', storage: 'Cloud copy', billing: 'Payments', voice: 'Missed call / IVR (Twilio Voice)' };
const SETTING_LABEL = { radius_km: 'Max pickup distance (km)', notify_top: 'Partners told per round', cascade_minutes: 'Minutes between rounds', min_meals: 'Smallest listing (meals)' };

/* ------------------------------------------------ countries, cities, waiting list, holidays, languages */
function Geo({ ctx }) {
  const [tab, setTab] = useState('cities');
  const [cty, setCty] = useState('');
  const st = useLoad(() => api('/api/admin/geo'));
  const cmp = useLoad(() => api('/api/admin/geo/compare').catch(() => ({ cities: [] })));
  const langs = useLoad(() => api('/api/public/languages'));
  async function addCountry() {
    const d = await ask({ title: t('Add a country'), submit: t('Add'), initial: { code: '', name: '', currency: '', timezone: '', phone_code: '+', units: 'metric', privacy_law: '', languages: 'en', meal_value: 50 },
      render: (v, set) => <Grid cols={2}>{[['code', 'Country code (2 letters)'], ['name', 'Name'], ['currency', 'Currency (3 letters)'], ['timezone', 'Time zone (e.g. Asia/Dubai)'], ['phone_code', 'Phone code'], ['privacy_law', 'Privacy law'], ['languages', 'Languages (codes)'], ['meal_value', 'Value of one meal']].map(([k, l]) =>
        <Field key={k} label={t(l)}><input value={v[k]} onChange={(e) => set(k, e.target.value)} /></Field>)}<Field label={t('Units')}><select value={v.units} onChange={(e) => set('units', e.target.value)}><option value="metric">{t('metric')}</option><option value="imperial">{t('imperial')}</option></select></Field></Grid> });
    if (d && await act(() => api('/api/admin/countries', { method: 'POST', body: { ...d, meal_value: +d.meal_value } }), t('Country added'))) st.reload();
  }
  async function addCity(countries) {
    const d = await ask({ title: t('Add a city'), submit: t('Add'), initial: { country_id: countries[0]?.id, name: '', state: '', lat: '', lng: '', status: 'coming_soon' },
      render: (v, set) => <Grid cols={2}><Field label={t('Country')}><select value={v.country_id} onChange={(e) => set('country_id', e.target.value)}>{countries.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        <Field label={t('City')}><input value={v.name} onChange={(e) => set('name', e.target.value)} /></Field><Field label={t('State / region')}><input value={v.state} onChange={(e) => set('state', e.target.value)} /></Field>
        <Field label={t('Status')}><select value={v.status} onChange={(e) => set('status', e.target.value)}><option value="coming_soon">{t('coming soon')}</option><option value="live">{t('live')}</option></select></Field>
        <Field label={t('Latitude')}><input value={v.lat} onChange={(e) => set('lat', e.target.value)} /></Field><Field label={t('Longitude')}><input value={v.lng} onChange={(e) => set('lng', e.target.value)} /></Field></Grid> });
    if (d && await act(() => api('/api/admin/cities', { method: 'POST', body: { ...d, country_id: +d.country_id, lat: d.lat === '' ? undefined : +d.lat, lng: d.lng === '' ? undefined : +d.lng } }), t('City added'))) st.reload();
  }
  async function citySettings(c, keys) {
    const cur = c.settings ? JSON.parse(c.settings) : {};
    const d = await ask({ title: t('Settings for {c}', { c: c.name }), submit: t('Save'), text: t('Leave empty to use the platform default.'), initial: Object.fromEntries(keys.map((k) => [k, cur[k] ?? ''])),
      render: (v, set) => <Grid cols={2}>{keys.map((k) => <Field key={k} label={t(SETTING_LABEL[k] || k)}><input type="number" value={v[k]} onChange={(e) => set(k, e.target.value)} /></Field>)}</Grid> });
    if (d && await act(() => api(`/api/admin/cities/${c.id}`, { method: 'PATCH', body: { settings: d } }), t('Saved'))) st.reload();
  }
  const setStatus = async (c, s) => { if (await act(() => api(`/api/admin/cities/${c.id}`, { method: 'PATCH', body: { status: s } }), t('Saved'))) st.reload(); };
  return <Loader state={st}>{({ countries, cities, waitlist, city_setting_keys }) => <>
    <Grid cols={4}><Kpi label={t('Countries')} value={countries.length} /><Kpi label={t('Cities live')} value={cities.filter((c) => c.status === 'live').length} /><Kpi label={t('Coming soon')} value={cities.filter((c) => c.status === 'coming_soon').length} /><Kpi label={t('On the waiting list')} value={waitlist.length} /></Grid>
    <Tabs value={tab} onChange={setTab} tabs={[['cities', t('Cities')], ['countries', t('Countries')], ['compare', t('Compare cities')], ['waitlist', t('Waiting list')], ['holidays', t('Holidays by country')], ['languages', t('Languages')]]} />
    {tab === 'cities' && <div className="geo-split"><Card icon="🌍" title={t('Countries')}><ul className="geo-list">
      <li><button type="button" className={cty === '' ? 'on' : ''} onClick={() => setCty('')}><span>{t('All countries')}</span><b>{cities.length}</b></button></li>
      {countries.map((c) => <li key={c.id}><button type="button" className={cty === c.id ? 'on' : ''} onClick={() => setCty(c.id)}><span>{c.name} <small className="muted">{c.code}</small></span><b>{cities.filter((x) => x.country_id === c.id).length}</b></button></li>)}</ul></Card>
      <Card title={t('Cities')} sub={cty ? countries.find((c) => c.id === cty)?.name : t('All countries')} right={<Btn size="sm" kind="primary" onClick={() => addCity(countries)}>+ {t('Add a city')}</Btn>}>
      <Table perPage={15} detail={autoDetail} detailTitle={(c) => c.name} rows={cty ? cities.filter((c) => c.country_id === cty) : cities} cols={[{ label: t('City'), render: (c) => <><b>{c.name}</b><br /><small className="muted">{c.state || ''} {c.country_code}</small></> }, { label: t('Status'), render: (c) => <Badge s={c.status === 'live' ? 'active' : c.status === 'paused' ? 'suspended' : 'pending'}>{t(c.status.replace('_', ' '))}</Badge> },
        { label: t('Kitchens / NGOs'), num: true, render: (c) => `${c.providers} / ${c.partners}` }, { label: t('Waiting'), num: true, key: 'waitlist' },
        { label: '', render: (c) => <div className="actions">{c.status !== 'live' && <Btn size="sm" kind="primary" onClick={() => setStatus(c, 'live')}>{t('Go live')}</Btn>}{c.status === 'live' && <Btn size="sm" onClick={() => setStatus(c, 'paused')}>{t('Pause')}</Btn>}<Btn size="sm" onClick={() => citySettings(c, city_setting_keys)}>{t('Settings')}</Btn></div> }]} />
    </Card></div>}
    {tab === 'countries' && <Card title={t('Countries')} right={(ctx.user.admin_role || 'super') === 'super' && <Btn size="sm" kind="primary" onClick={addCountry}>+ {t('Add a country')}</Btn>}>
      <Table rows={countries} cols={[{ label: t('Country'), render: (c) => <><b>{c.name}</b> <small className="muted">{c.code}</small></> }, { label: t('Currency'), key: 'currency' }, { label: t('Time zone'), key: 'timezone' }, { label: t('Phone'), key: 'phone_code' },
        { label: t('Privacy law'), render: (c) => c.privacy_law || '—' }, { label: t('Cities'), num: true, key: 'cities' }, { label: t('Organisations'), num: true, key: 'organizations' },
        { label: '', render: (c) => <Btn size="sm" onClick={() => act(() => api(`/api/admin/countries/${c.id}`, { method: 'PATCH', body: { active: !c.active } })).then(st.reload)}>{t(c.active ? 'Deactivate' : 'Activate')}</Btn> }]} />
    </Card>}
    {tab === 'compare' && <Card title={t('City comparison · last 30 days')}><Loader state={cmp}>{({ cities: rows }) => <Table rows={rows} cols={[{ label: t('City'), render: (c) => <b>{c.name} <small className="muted">{c.country}</small></b> },
      { label: t('Kitchens'), num: true, key: 'providers' }, { label: t('NGOs'), num: true, key: 'partners' }, { label: t('Waste rate'), num: true, render: (c) => (c.prepared ? pct(c.wasted / c.prepared) : '—') },
      { label: t('Meals delivered'), num: true, render: (c) => fmt(c.meals) }, { label: t('Minutes to accept'), num: true, render: (c) => (c.min_to_accept ? fmt(c.min_to_accept) : '—') }]} />}</Loader></Card>}
    {tab === 'waitlist' && <Card title={t('People waiting for their city')}><Table rows={waitlist} empty={t('Nobody yet')} cols={[{ label: t('Name'), render: (w) => <>{w.name || '—'}<br /><small className="muted">{w.email}</small></> }, { label: t('City'), render: (w) => w.city || w.city_name }, { label: t('As'), render: (w) => t(w.kind || '—') }, { label: t('When'), render: (w) => when(w.created_at) }]} /></Card>}
    {tab === 'holidays' && <Holidays countries={countries} />}
    {tab === 'languages' && <Loader state={langs}>{({ languages }) => <Card title={t('Languages')} right={<Btn size="sm" kind="primary" onClick={async () => {
      const d = await ask({ title: t('Add a language'), submit: t('Add'), text: t('After adding, translate the text in Admin → Languages. Until then English is shown.'), initial: { code: '', label: '', dir: 'ltr' },
        render: (v, set) => <Grid cols={3}><Field label={t('Code (e.g. ta, bn, ar)')}><input value={v.code} onChange={(e) => set('code', e.target.value)} /></Field><Field label={t('Name')}><input value={v.label} onChange={(e) => set('label', e.target.value)} placeholder="தமிழ்" /></Field>
          <Field label={t('Direction')}><select value={v.dir} onChange={(e) => set('dir', e.target.value)}><option value="ltr">{t('left to right')}</option><option value="rtl">{t('right to left (Arabic, Urdu)')}</option></select></Field></Grid> });
      if (d && await act(() => api('/api/admin/languages', { method: 'POST', body: d }), t('Language added'))) langs.reload(); }}>+ {t('Add a language')}</Btn>}>
      <Table rows={languages} rowKey={(l) => l.code} cols={[{ label: t('Language'), render: (l) => <b>{l.label}</b> }, { label: t('Code'), key: 'code' }, { label: t('Direction'), key: 'dir' },
        { label: '', render: (l) => (['en', 'hi', 'hinglish'].includes(l.code) ? <small className="muted">{t('built-in')}</small> : <Btn size="sm" kind="danger" onClick={async () => { if (await confirmAsk(t('Remove this language?'), t('People using it switch to English. Its translations are deleted for good.'), t('Delete forever'))) act(() => api(`/api/admin/languages/${l.code}`, { method: 'DELETE' })).then(langs.reload); }}>{t('Remove')}</Btn>) }]} />
    </Card>}</Loader>}
  </>}</Loader>;
}
function Holidays({ countries }) {
  const [cc, setCc] = useState(countries[0]?.code || 'IN');
  const st = useLoad(() => api(`/api/admin/country-holidays?country=${cc}`), [cc]);
  return <Card title={t('Holidays and festivals')} right={<div className="actions"><select value={cc} onChange={(e) => setCc(e.target.value)}>{countries.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</select>
    <Btn size="sm" onClick={async () => { const y = new Date().getFullYear(); const r = await act(() => api('/api/admin/country-holidays', { method: 'POST', body: { import: true, country_code: cc, year: y } })); if (r) { toast(t('{n} holidays imported', { n: r.imported })); st.reload(); } }}>{t('Import this year')}</Btn>
    <Btn size="sm" kind="primary" onClick={async () => { const d = await ask({ title: t('Add a holiday'), submit: t('Add'), initial: { holiday_date: '', name: '' }, render: (v, set) => <Grid cols={2}><Field label={t('Date')}><input type="date" value={v.holiday_date} onChange={(e) => set('holiday_date', e.target.value)} /></Field><Field label={t('Name')}><input value={v.name} onChange={(e) => set('name', e.target.value)} /></Field></Grid> });
      if (d && await act(() => api('/api/admin/country-holidays', { method: 'POST', body: { ...d, country_code: cc } }), t('Saved'))) st.reload(); }}>+ {t('Add')}</Btn></div>}>
    <p className="muted small">{t('Festival dates (Diwali, Eid, Holi…) change every year. Import public holidays, then check and add festivals yourself.')}</p>
    <Loader state={st}>{({ holidays }) => <Table rows={holidays} empty={t('No holidays yet')} cols={[{ label: t('Date'), render: (h) => shortDate(h.holiday_date) + ' ' + h.holiday_date.slice(0, 4) }, { label: t('Name'), key: 'name' }, { label: t('Source'), key: 'source' },
      { label: '', render: (h) => <TrashBtn kind="country_holiday" id={h.id} onDone={st.reload} /> }]} select={trashSelect('country_holiday', st.reload)} />}</Loader>
  </Card>;
}

/* ------------------------------------------------ integrations (keys and connections) */
const GROUP_INFO = { ai: ['AI (chatbot, captions, images, videos)', 'Claude, GPT or Gemini key. Without it the assistant and Studio use the built-in engine.'], email: ['Email (SMTP)', 'Any SMTP server: Gmail app password, Zoho, Amazon SES…'],
  sms: ['SMS', 'Twilio, Fast2SMS, MSG91 or your own webhook.'], whatsapp: ['WhatsApp Cloud API', 'Meta WhatsApp Business: phone number ID, token and an approved template.'], telegram: ['Telegram bot', 'Create a bot with @BotFather.'],
  push: ['Phone push notifications', 'Keys are created automatically. Contact email for push services.'], voice: ['Missed call / IVR (Twilio Voice)', 'Point your Twilio number to the voice URL below.'], holidays_api: ['Festival calendar API', 'Calendarific key for festivals in many countries (optional).'],
  storage: ['Cloud backup storage (S3 / R2 / B2)', 'Any S3-compatible bucket for daily backups.'], billing: ['Payments (Razorpay)', 'Key ID, secret and webhook secret; plans as JSON.'],
  oauth_meta: ['Meta app (Facebook, Instagram, Threads, ads)', 'From developers.facebook.com. Ad account ID looks like act_123…'], oauth_linkedin: ['LinkedIn app', 'From linkedin.com/developers.'], oauth_google: ['Google app (YouTube, Google Ads)', 'From console.cloud.google.com.'],
  oauth_x: ['X app', 'From developer.x.com (paid plan needed to post).'], oauth_pinterest: ['Pinterest app', 'From developers.pinterest.com.'] };
function ConfigGroup({ g, fields, values, onSaved }) {
  const [v, setV] = useState(() => Object.fromEntries(Object.entries(fields).map(([k, type]) => [k, type === 'secret' ? '' : values[k] ?? ''])));
  const [busy, setBusy] = useState(false);
  const save = async () => { setBusy(true); const body = Object.fromEntries(Object.entries(v).filter(([k, x]) => k !== 'plans' && (fields[k] !== 'secret' || x))); if (await act(() => api(`/api/admin/config/${g}`, { method: 'PATCH', body }), t('Saved'))) onSaved(); setBusy(false); };
  return <div className="form">
    <Grid cols={2}>{Object.entries(fields).map(([k, type]) => <Field key={k} label={t(k.replace(/_/g, ' '))} hint={type === 'secret' ? (values[k]?.set ? `${t('saved')} ${values[k].hint}` : t('not set')) : ''}>
      {type.startsWith('select:') ? <select value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })}>{type.slice(7).split('|').map((o) => <option key={o} value={o}>{t(o)}</option>)}</select>
        : k === 'plans' ? <span className="muted small">{t('Set below in “Plans and monthly prices”.')}</span>
          : type === 'secret' ? <PwInput autoComplete="new-password" name={`secret-${k}`} value={v[k]} placeholder={values[k]?.set ? '••••••' : ''} onChange={(e) => setV({ ...v, [k]: e.target.value })} />
            : <input type={type === 'number' ? 'number' : 'text'} autoComplete="off" name={`cfg-${k}`} value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} />}</Field>)}</Grid>
    <div className="actions"><Btn kind="primary" busy={busy} onClick={save}>{t('Save')}</Btn>
      {['email', 'sms', 'whatsapp', 'telegram', 'push'].includes(g) && <Btn onClick={async () => { const to = g === 'push' ? '' : prompt(t('Send a test to (email / phone / chat ID):')) ?? null; if (to === null) return; const r = await act(() => api(`/api/admin/config/test/${g}`, { method: 'POST', body: { to } })); if (r) toast(r.ok ? t('Test sent') : tr(r.error || 'Failed'), r.ok ? 'ok' : 'err'); }}>{t('Send test')}</Btn>}</div>
    {g === 'billing' && <><PlanEditor /><h4>{t('Promo codes')}</h4><PromoCodes /></>}
  </div>;
}
function Integrations() {
  const st = useLoad(() => api('/api/admin/config'));
  const urls = useLoad(() => api('/api/integrations/sms/info'));
  const msgs = useLoad(() => api('/api/admin/messages'));
  const [open, setOpen] = useState('ai');
  return <Loader state={st}>{({ groups, status, public_url }) => <>
    {!public_url && <div className="alert medium"><span className="ai">ℹ</span><div>{t('Set PUBLIC_URL (your https:// address) in the server settings — logins with Facebook/Google, webhooks and links in messages need it.')}</div></div>}
    <Grid cols={4}>{Object.entries(status).map(([k, on]) => <Kpi key={k} label={t(CHANNEL_LABEL[k] || k)} value={on ? t('On') : t('Not set')} sub={on ? t('Keys saved') : t('Add the keys below to turn it on')} tone={on ? '' : 'warn'} />)}</Grid>
    <SetupSteps status={status} onOpen={(g) => { if (groups[g]) { setOpen(g); document.querySelector('.cfg-list')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }} />
    <Grid cols={2}>
      <Card title={t('Connections')}><ul className="cfg-list">{Object.keys(groups).map((g) => <li key={g}><button className={open === g ? 'on' : ''} onClick={() => setOpen(g)}><b>{t(GROUP_INFO[g]?.[0] || g)}</b><small className="muted">{t(GROUP_INFO[g]?.[1] || '')}</small></button></li>)}</ul></Card>
      <Card title={t(GROUP_INFO[open]?.[0] || open)}><ConfigGroup key={open} g={open} fields={groups[open].fields} values={groups[open].values} onSaved={st.reload} /></Card>
    </Grid>
    <Loader state={urls}>{(u) => <Card title={t('Addresses to paste into other services')}><Table rows={[['SMS inbound (Twilio)', u.twilio_url], ['SMS inbound (other providers)', u.inbound_url], ['Voice / missed call (Twilio)', u.voice_url], ['Telegram bot webhook', u.telegram_url], ['Razorpay webhook', `${public_url || ''}/api/integrations/razorpay/webhook`], ['OAuth redirect (Meta)', `${public_url || ''}/api/social/oauth/meta/callback`], ['OAuth redirect (Google)', `${public_url || ''}/api/social/oauth/google/callback`], ['OAuth redirect (LinkedIn)', `${public_url || ''}/api/social/oauth/linkedin/callback`], ['API documentation', `${public_url || ''}/api-docs`]]}
      rowKey={(r) => r[0]} cols={[{ label: t('For'), render: (r) => t(r[0]) }, { label: t('Address'), render: (r) => <code className="small">{r[1]}</code> }, { label: '', render: (r) => <Btn size="sm" onClick={() => copy(r[1])}>{t('Copy')}</Btn> }]} /></Card>}</Loader>
    <IntegrationLogs />
    <ApiKeys admin />
    <Card title={t('Messages sent')}><Loader state={msgs}>{({ messages }) => <Table rows={messages.slice(0, 100)} empty={t('No messages yet')} cols={[{ label: t('When'), render: (m) => when(m.created_at) }, { label: t('Channel'), render: (m) => <>{m.direction === 'in' ? '⬅ ' : ''}{m.channel}</> }, { label: t('To'), key: 'address' },
      { label: t('Message'), render: (m) => <span className="small">{(m.subject ? m.subject + ' — ' : '') + (m.body || '').slice(0, 90)}</span> }, { label: t('Status'), render: (m) => <><Badge s={m.status === 'sent' || m.status === 'received' ? 'active' : m.status === 'failed' ? 'rejected' : 'pending'}>{t(m.status)}</Badge>{m.error && <><br /><small className="err-text">{m.error.slice(0, 80)}</small></>}</> }]} />}</Loader></Card>
  </>}</Loader>;
}

/* ------------------------------------------------ API keys & webhooks (admins and organisations) */
export function ApiKeys({ admin }) {
  const st = useLoad(async () => { const [k, w] = await Promise.all([api('/api/api-keys'), api('/api/webhooks')]); return { ...k, ...w }; });
  async function newKey() {
    const d = await ask({ title: t('New API key'), submit: t('Create'), initial: { name: '', read: true, pos: !admin, iot: false, write: false },
      render: (v, set) => <><Field label={t('Name')}><input value={v.name} onChange={(e) => set('name', e.target.value)} placeholder={admin ? 'Reporting dashboard' : 'Petpooja POS'} /></Field>
        <div className="check-grid">{[['read', 'Read data'], ['pos', 'Send POS sales'], ['iot', 'Send device readings'], ['write', 'Change data (full)']].map(([k, l]) => <Check key={k} label={t(l)} checked={v[k]} onChange={(e) => set(k, e.target.checked)} />)}</div></> });
    if (!d) return;
    const r = await act(() => api('/api/api-keys', { method: 'POST', body: { name: d.name, scopes: ['read', 'pos', 'iot', 'write'].filter((k) => d[k]) } }));
    if (r) { await ask({ title: t('Your new API key'), submit: t('Done'), text: t('Copy this key now — it will not be shown again.'), render: () => <><code className="secret">{r.key}</code> <Btn size="sm" onClick={() => copy(r.key)}>{t('Copy')}</Btn></> }); st.reload(); }
  }
  async function newHook(events) {
    const d = await ask({ title: t('New webhook'), submit: t('Create'), wide: true, initial: { url: 'https://', ev: {} },
      render: (v, set) => <><Field label={t('URL')}><input value={v.url} onChange={(e) => set('url', e.target.value)} /></Field>
        <div className="check-grid">{events.map((e) => <Check key={e} label={e} checked={!!v.ev[e]} onChange={(x) => set('ev', { ...v.ev, [e]: x.target.checked })} />)}</div><p className="muted small">{t('Nothing ticked = all events.')}</p></> });
    if (!d) return;
    const r = await act(() => api('/api/webhooks', { method: 'POST', body: { url: d.url, events: Object.keys(d.ev).filter((k) => d.ev[k]) } }));
    if (r) { await ask({ title: t('Webhook secret'), submit: t('Done'), text: t('Use this secret to check the X-WasteLess-Signature header. It is shown only once.'), render: () => <><code className="secret">{r.secret}</code> <Btn size="sm" onClick={() => copy(r.secret)}>{t('Copy')}</Btn></> }); st.reload(); }
  }
  return <Loader state={st}>{({ keys, webhooks, events }) => <Grid cols={2}>
    <Card title={t('API keys')} right={<Btn size="sm" kind="primary" onClick={newKey}>+ {t('New key')}</Btn>}>
      <p className="muted small">{t('Send the key in the X-API-Key header.')} <a href="/api-docs" target="_blank" rel="noopener">{t('API documentation')}</a></p>
      <Table rows={keys} empty={t('No keys yet')} cols={[{ label: t('Name'), render: (k) => <><b>{k.name}</b><br /><small className="muted">wl_{k.prefix}_… · {k.scopes}</small></> }, { label: t('Last used'), render: (k) => when(k.last_used) },
        { label: '', render: (k) => (k.revoked ? <Badge s="rejected">{t('revoked')}</Badge> : <Btn size="sm" kind="danger" onClick={async () => { if (await confirmAsk(t('Revoke this key?'), t('Anything using it stops working.'), t('Revoke'))) { await act(() => api(`/api/api-keys/${k.id}`, { method: 'DELETE' })); st.reload(); } }}>{t('Revoke')}</Btn>) }]} />
    </Card>
    <Card title={t('Webhooks')} right={<Btn size="sm" kind="primary" onClick={() => newHook(events)}>+ {t('New webhook')}</Btn>}>
      <Table rows={webhooks} empty={t('No webhooks yet')} cols={[{ label: t('URL'), render: (w) => <><span className="small">{w.url}</span><br /><small className="muted">{w.events}</small></> }, { label: t('Last result'), render: (w) => <>{w.last_status || '—'}<br /><small className="muted">{when(w.last_at)}</small></> },
        { label: '', render: (w) => <div className="actions"><Btn size="sm" onClick={async () => { const r = await act(() => api(`/api/webhooks/${w.id}/test`, { method: 'POST' })); if (r) { toast(r.ok ? t('Delivered') : t('Failed') + ` ${r.status || r.error || ''}`, r.ok ? 'ok' : 'err'); st.reload(); } }}>{t('Test')}</Btn>
          <Btn size="sm" kind="danger" title={t('Remove')} onClick={async () => { if (await confirmAsk(t('Remove this webhook?'), t('It stops getting events at once. This cannot be undone.'), t('Delete forever'))) act(() => api(`/api/webhooks/${w.id}`, { method: 'DELETE' })).then(st.reload); }}>✕</Btn></div> }]} />
    </Card>
  </Grid>}</Loader>;
}

/* ------------------------------------------------ feature switches */
function Flags() {
  const st = useLoad(() => api('/api/admin/flags'));
  const save = async (k, f) => { if (await act(() => api('/api/admin/flags', { method: 'PATCH', body: { flags: { [k]: f } } }), t('Saved'))) st.reload(); };
  return <Loader state={st}>{({ features, flags, cities }) => <><SumStrip items={(() => { const keys = Object.keys(features); return [[t('Features'), keys.length], [t('Switched off'), keys.filter((k) => flags[k] && flags[k].enabled === false).length, keys.some((k) => flags[k] && flags[k].enabled === false) ? 'warn' : ''], [t('Limited to roles or cities'), keys.filter((k) => flags[k] && ((flags[k].roles || []).length || (flags[k].cities || []).length)).length]]; })()} /><Card title={t('Feature switches')}>
    <p className="muted small">{t('Turn features on or off for everyone, only some roles, or only some cities — without changing code.')}</p>
    <Table rows={Object.entries(features)} rowKey={(r) => r[0]} cols={[{ label: t('Feature'), render: ([k, l]) => <b>{t(l)}</b> },
      { label: t('Status'), render: ([k]) => { const f = flags[k] || { enabled: true }; return <label className="switch"><input type="checkbox" checked={f.enabled !== false} onChange={(e) => save(k, { ...f, enabled: e.target.checked })} aria-label={t('On')} /><i /><span>{t(f.enabled !== false ? 'Enabled' : 'Disabled')}</span></label>; } },
      { label: t('Only for roles'), render: ([k]) => { const f = flags[k] || { enabled: true }; return <div className="role-chips">{['provider', 'ngo', 'admin'].map((r) => <button key={r} type="button" className={`pl-chip${(f.roles || []).includes(r) ? ' on' : ''}`} onClick={() => save(k, { ...f, roles: (f.roles || []).includes(r) ? (f.roles || []).filter((x) => x !== r) : [...(f.roles || []), r] })}>{t(r)}</button>)}</div>; } },
      { label: t('Only in cities'), render: ([k]) => { const f = flags[k] || { enabled: true }; return !cities.length ? <span className="muted small">{t('Add a city first (Countries & cities)')}</span> : <select multiple size={Math.min(3, cities.length || 1)} value={(f.cities || []).map(String)} onChange={(e) => save(k, { ...f, cities: [...e.target.selectedOptions].map((o) => +o.value) })}>{cities.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>; } }]} />
  </Card></>}</Loader>;
}

/* ------------------------------------------------ backups and monitoring */
function Backups() {
  const st = useLoad(() => api('/api/admin/backups'));
  const [busy, setBusy] = useState(false);
  return <Loader state={st}>{({ last, settings, storage, files }) => <>
    <Grid cols={3}><Kpi label={t('Last backup')} value={last ? when(last.at) : '—'} sub={last ? `${fmt(last.size / 1048576, 1)} MB${last.uploaded === true ? ' · ' + t('copied to cloud') : last.uploaded === false ? ' · ' + t('cloud upload failed') : ''}` : t('none yet')} />
      <Kpi label={t('Daily at')} value={settings.enabled ? `${settings.hour}:00` : t('Off')} sub={t('keeps the last {n}', { n: settings.keep })} /><Kpi label={t('Cloud copy')} value={settings.upload && storage ? t('On') : t('Off')} sub={storage ? '' : t('add storage in Integrations')} /></Grid>
    <Card title={t('Backups')} right={<Btn kind="primary" size="sm" busy={busy} onClick={async () => { setBusy(true); await act(() => api('/api/admin/backups', { method: 'POST' }), t('Backup made')); setBusy(false); st.reload(); }}>{t('Back up now')}</Btn>}>
      <p className="muted small">{t('A backup is a full copy of the database. Restore puts all data back to how it was in that backup; a fresh backup of the current data is made first.')}</p>
      <RestoreBanner key={files.length} />
      <Table rows={files} rowKey={(f) => f.name} empty={t('No backups yet')} cols={[{ label: t('File'), key: 'name' }, { label: t('Size'), num: true, render: (f) => `${fmt(f.size / 1048576, 1)} MB` }, { label: t('Made'), render: (f) => when(f.at) },
        { label: '', render: (f) => <div className="actions"><Btn size="sm" onClick={() => act(() => download(`/api/admin/backups/${f.name}`, f.name))}>{t('Download')}</Btn><Btn size="sm" onClick={() => restoreBackup(f.name, st.reload)}>♻ {t('Restore')}</Btn><Btn size="sm" kind="danger" title={t('Delete forever')} onClick={async () => { if (await confirmAsk(t('Delete this backup forever?'), t('The backup file is removed from the server. This cannot be undone.'), t('Delete forever'))) { await act(() => api(`/api/admin/backups/${f.name}`, { method: 'DELETE' })); st.reload(); } }}>✕</Btn></div> }]} />
    </Card></>}</Loader>;
}
function Monitoring() {
  const [hours, setHours] = useState(6);
  const st = useLoad(() => api(`/api/admin/monitoring?hours=${hours}`), [hours]);
  return <><HostMonitor /><Loader state={st}>{(m) => <>
    <Grid cols={4}><Kpi label={t('Uptime')} value={m.uptime_s < 3600 ? `${Math.max(1, Math.round(m.uptime_s / 60))} ${t('min')}` : `${fmt(m.uptime_s / 3600, 1)} ${t('h')}`} sub={m.node} /><Kpi label={t('Requests')} value={fmt(m.total)} sub={t('last {h} h', { h: hours })} />
      <Kpi label={t('Error rate')} value={`${m.error_pct}%`} tone={m.error_pct > 2 ? 'warn' : ''} sub={t('{n} errors', { n: m.errors })} /><Kpi label={t('Memory')} value={`${m.memory_mb} MB`} sub={`${t('database')} ${m.db.size_mb} MB`} /></Grid>
    <Card title={t('Traffic and speed')} right={<Tabs value={String(hours)} onChange={(x) => setHours(+x)} tabs={[['1', '1 h'], ['6', '6 h'], ['24', '24 h']]} />}>
      <LineChart labels={m.minutes.map((x) => new Date(x.t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }))} series={[{ name: t('requests / min'), values: m.minutes.map((x) => x.requests) }, { name: t('p95 ms'), values: m.minutes.map((x) => x.p95), color: 'var(--c-amber)' }, { name: t('errors'), values: m.minutes.map((x) => x.errors), color: 'var(--c-red)' }]} />
    </Card>
    <Grid cols={2}>
      <Card title={t('Slowest pages')}><Table rows={m.slowest} rowKey={(r) => r.route} cols={[{ label: t('Route'), render: (r) => <code className="small">{r.route}</code> }, { label: t('Avg ms'), num: true, key: 'avg_ms' }, { label: t('Requests'), num: true, key: 'requests' }, { label: t('Errors'), num: true, key: 'errors' }]} /></Card>
      <Card title={t('Recent errors')}><Table rows={m.recent_errors} rowKey={(r, i) => i} empty={t('No errors 🎉')} cols={[{ label: t('When'), render: (e) => when(e.time) }, { label: t('Where'), render: (e) => <code className="small">{e.route}</code> }, { label: t('Error'), render: (e) => <span className="small">{e.message}</span> }]} /></Card>
    </Grid></>}</Loader></>;
}

/* ------------------------------------------------ emergencies and sponsors */
function Emergencies() {
  const [sel, setSel] = useState(null);
  const st = useLoad(async () => { const [e, g] = await Promise.all([api('/api/admin/emergencies'), api('/api/public/geo')]); return { ...e, cities: g.cities }; });
  async function start(cities) {
    const d = await ask({ title: t('Start emergency mode'), submit: t('Start and alert everyone'), danger: true, initial: { title: '', description: '', city_id: cities[0]?.id || '', meals_needed: '' },
      render: (v, set) => <><Field label={t('What happened')}><input value={v.title} onChange={(e) => set('title', e.target.value)} placeholder={t('Flood relief — Gomti Nagar')} /></Field>
        <Field label={t('Details for kitchens and NGOs')}><textarea rows={3} value={v.description} onChange={(e) => set('description', e.target.value)} /></Field>
        <Grid cols={2}><Field label={t('City')}><select value={v.city_id} onChange={(e) => set('city_id', e.target.value)}><option value="">{t('All cities')}</option>{cities.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
          <Field label={t('Meals needed (if known)')}><input type="number" value={v.meals_needed} onChange={(e) => set('meals_needed', e.target.value)} /></Field></Grid></> });
    if (!d) return;
    const r = await act(() => api('/api/admin/emergencies', { method: 'POST', body: { title: d.title, description: d.description || undefined, city_id: d.city_id ? +d.city_id : undefined, meals_needed: d.meals_needed ? +d.meals_needed : undefined } }));
    if (r) { toast(t('{n} organisations alerted', { n: r.organisations_told })); st.reload(); }
  }
  return <Loader state={st}>{({ emergencies, cities }) => <><SumStrip items={[[t('Active'), emergencies.filter((e) => e.status === 'active').length, emergencies.some((e) => e.status === 'active') ? 'warn' : ''], [t('Closed'), emergencies.filter((e) => e.status !== 'active').length], [t('Meals delivered'), fmt(emergencies.reduce((a, e) => a + (e.meals_delivered || 0), 0))]]} /><Card title={t('Emergency / disaster mode')} right={<Btn kind="danger" size="sm" onClick={() => start(cities)}>🚨 {t('Start emergency')}</Btn>}>
    <p className="muted small">{t('Every verified kitchen and NGO in the city gets an alert. The website shows a banner, and kitchens can mark food as “Emergency relief”.')}</p>
    <Table rows={emergencies} empty={t('No emergencies')} cols={[{ label: t('Emergency'), render: (e) => <><b>{e.title}</b><br /><small className="muted">{e.city || t('All cities')} · {when(e.created_at)}</small></> },
      { label: t('Meals'), num: true, render: (e) => `${fmt(e.meals_delivered)}${e.meals_needed ? ' / ' + fmt(e.meals_needed) : ''}` }, { label: t('Status'), render: (e) => <Badge s={e.status === 'active' ? 'high' : 'resolved'}>{t(e.status)}</Badge> },
      { label: '', render: (e) => <div className="actions"><Btn size="sm" kind={sel === e.id ? 'primary' : 'ghost'} onClick={() => setSel(sel === e.id ? null : e.id)}>👥 {t('Teams & resources')}</Btn><Btn size="sm" onClick={() => act(() => api(`/api/admin/emergencies/${e.id}`, { method: 'PATCH', body: { status: e.status === 'active' ? 'closed' : 'active' } })).then(st.reload)}>{t(e.status === 'active' ? 'Close' : 'Reopen')}</Btn>{e.status !== 'active' && <TrashBtn kind="emergency" id={e.id} onDone={st.reload} />}</div> }]} />
  </Card>{sel && <EmergencyDetail key={sel} id={sel} onClose={() => setSel(null)} />}</>}</Loader>;
}
function Sponsors() {
  const st = useLoad(() => api('/api/admin/sponsors'));
  return <Loader state={st}>{({ sponsors }) => <><SumStrip items={[[t('Sponsors'), sponsors.length], [t('Shown on website'), sponsors.filter((x) => x.active).length], [t('Hidden'), sponsors.filter((x) => !x.active).length]]} /><Card title={t('CSR sponsors shown on the website')} right={<Btn size="sm" kind="primary" onClick={async () => {
    const d = await ask({ title: t('Add a sponsor'), submit: t('Add'), initial: { name: '', url: '', logo_data: '', logo_name: '', note: '' }, render: (v, set) => <>
      {[['name', 'Name'], ['url', 'Website'], ['note', 'What they support']].map(([k, l]) => <Field key={k} label={t(l)}><input value={v[k]} onChange={(e) => set(k, e.target.value)} /></Field>)}
      <Field label={t('Logo (PNG, JPG or WEBP, up to 1 MB)')}><label className="btn btn-ghost btn-sm">⬆ {t('Choose logo')}<input type="file" hidden accept=".png,.jpg,.jpeg,.webp" onChange={(e) => { const f = e.target.files[0]; if (!f) return; if (f.size > 1048576) { toast(t('Sponsor logo must be 1 MB or smaller')); return; } const rd = new FileReader(); rd.onload = () => { set('logo_data', rd.result); set('logo_name', f.name); }; rd.readAsDataURL(f); }} /></label> <small className="muted">{v.logo_name || ''}</small></Field>
      </> });
    if (d) { const body = Object.fromEntries(Object.entries(d).filter(([k, x]) => x && k !== 'logo_name')); if (await act(() => api('/api/admin/sponsors', { method: 'POST', body }), t('Added'))) st.reload(); } }}>+ {t('Add')}</Btn>}>
    <Table rows={sponsors} empty={t('No sponsors yet')} cols={[{ label: t('Sponsor'), render: (s) => <><b>{s.name}</b><br /><small className="muted">{s.url || ''}</small></> }, { label: t('Note'), render: (s) => s.note || '—' },
      { label: t('Shown'), render: (s) => <Check label="" checked={!!s.active} onChange={(e) => act(() => api(`/api/admin/sponsors/${s.id}`, { method: 'PATCH', body: { active: e.target.checked } })).then(st.reload)} /> },
      { label: '', render: (s) => <div className="actions"><Btn size="sm" onClick={async () => {
        const d = await ask({ title: t('Edit sponsor'), submit: t('Save'), initial: { name: s.name, url: s.url || '', note: s.note || '' }, render: (v, set) => <>{[['name', 'Name'], ['url', 'Website'], ['note', 'What they support']].map(([k, l]) => <Field key={k} label={t(l)}><input value={v[k]} onChange={(e) => set(k, e.target.value)} /></Field>)}</> });
        if (d && await act(() => api(`/api/admin/sponsors/${s.id}`, { method: 'PATCH', body: d }), t('Sponsor updated'))) st.reload(); }}>{t('Edit')}</Btn>
        <TrashBtn kind="sponsor" id={s.id} onDone={st.reload} /></div> }]} />
  </Card></>}</Loader>;
}

/* ------------------------------------------------ trust: ledger, city dashboard, donor offers */
function Ledger() {
  const st = useLoad(() => api('/api/admin/ledger'));
  return <Loader state={st}>{({ chain, entries }) => <>
    <div className={`alert ${chain.ok ? '' : 'high'}`}><span className="ai">{chain.ok ? '🔒' : '⚠'}</span><div>{chain.ok ? t('Ledger is intact: {n} entries checked.', { n: chain.checked }) : t('The ledger was changed at entry #{id} — investigate the database.', { id: chain.broken_at })}</div></div>
    <SumStrip items={[[t('Entries'), entries.length], [t('Chain'), chain.ok ? t('Intact') : t('Broken'), chain.ok ? '' : 'warn']]} />
    <Card title={t('Tamper-proof ledger')}><p className="muted small">{t('Every delivery, donor collection, receipt and certificate is chained by SHA-256. Anyone can check an entry at /verify.')}</p>
      <Table rows={entries} cols={[{ label: '#', key: 'id' }, { label: t('Kind'), render: (e) => <Badge s="accepted">{t(e.kind)}</Badge> }, { label: t('Details'), render: (e) => <small>{Object.entries(e.payload).filter(([k]) => !['at', 'kind'].includes(k)).map(([k, x]) => `${k}: ${x}`).join(' · ')}</small> },
        { label: t('Hash'), render: (e) => <a className="small mono" href={`/verify?h=${e.hash}`} target="_blank" rel="noopener">{e.hash.slice(0, 16)}…</a> }, { label: t('When'), render: (e) => when(e.created_at) }]} /></Card></>}</Loader>;
}
function Municipal({ ctx }) {
  const geo = useLoad(() => api('/api/public/geo'));
  const [city, setCity] = useState(ctx.user.scope_city_id || '');
  const st = useLoad(() => api(`/api/admin/municipal${city ? '?city_id=' + city : ''}`), [city]);
  return <><Card title={t('City dashboard')} right={!ctx.user.scope_city_id && <select value={city} onChange={(e) => setCity(e.target.value)}><option value="">{t('All my area')}</option>{(geo.data?.cities || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}>
    <p className="muted small">{t('For municipal corporations and city officers: food rescued, waste rate, hunger hotspots, fridges and emergencies in one place.')}</p></Card>
    <Loader state={st}>{(m) => <>
      <Grid cols={4}><Kpi icon="🍽" label={t('Meals delivered')} value={fmt(m.totals.meals)} sub={t('{n} rescues', { n: m.totals.rescues })} /><Kpi icon="⚖" label={t('Food saved')} value={`${fmt(m.totals.food_kg)} kg`} sub={t('about {n} kg CO₂e avoided', { n: fmt(m.totals.co2_kg) })} />
        <Kpi icon="♻" label={t('Waste rate · 30 days')} value={pct(m.waste_rate_30d)} /><Kpi icon="🏢" label={t('Kitchens / NGOs')} value={`${m.orgs.providers || 0} / ${m.orgs.partners || 0}`} sub={t('{n} not verified', { n: m.orgs.unverified || 0 })} /></Grid>
      <Grid cols={3}><Kpi icon="🧊" label={t('Community fridges')} value={fmt(m.fridges.n)} sub={t('{a} empty · {b} broken', { a: m.fridges.empty || 0, b: m.fridges.broken || 0 })} /><Kpi icon="🚨" label={t('Active emergencies')} value={m.emergencies} /><Kpi icon="🎉" label={t('Donor collections')} value={fmt(m.donors.n)} sub={t('{n} meals', { n: fmt(m.donors.meals) })} /></Grid>
      <Grid cols={2}>
        <Card title={t('Zero-waste chain · 30 days')}><Table rows={m.zero_waste} rowKey={(r) => r.grade} empty={t('No listings yet')} cols={[{ label: t('Grade'), render: (r) => t({ human: 'For people', animal: 'For animals', compost: 'Compost / biogas' }[r.grade] || r.grade) }, { label: t('Listings'), num: true, key: 'listings' }, { label: t('Delivered'), num: true, key: 'delivered' }, { label: t('Expired'), num: true, key: 'expired' }]} /></Card>
        <Card title={t('Hunger hotspots')}><Table rows={m.hotspots} rowKey={(h, i) => i} empty={t('No hotspots marked by NGOs yet')} cols={[{ label: t('Place'), key: 'name' }, { label: t('Need'), render: (h) => '●'.repeat(h.need_level) }, { label: t('People'), num: true, render: (h) => fmt(h.people_est) }]} /></Card>
      </Grid><CitySources m={m} /></>}</Loader></>;
}
function DonorOffers() {
  const st = useLoad(() => api('/api/admin/donor-offers'));
  async function cancel(o) {
    const d = await ask({ title: t('Cancel this donor offer'), submit: t('Cancel offer'), danger: true, initial: { text: '' }, validate: (v) => (v.text.trim().length < 3 ? t('Please write a short reason') : null),
      render: (v, set) => <Field label={t('Reason (sent to the NGO, if one claimed it)')}><textarea rows={3} value={v.text} onChange={(e) => set('text', e.target.value)} /></Field> });
    if (d && await act(() => api(`/api/admin/donor-offers/${o.id}`, { method: 'PATCH', body: { status: 'cancelled', reason: d.text } }), t('Offer cancelled'))) st.reload();
  }
  return <Loader state={st}>{({ offers }) => <><SumStrip items={[[t('All offers'), fmt(offers.length)], [t('Open'), fmt(offers.filter((o) => o.status === 'open').length)], [t('Claimed'), fmt(offers.filter((o) => o.status === 'claimed').length)], [t('Collected'), fmt(offers.filter((o) => o.status === 'collected').length)], [t('Meals collected'), fmt(offers.reduce((a, o) => a + (o.meals_delivered || 0), 0))]]} /><Card title={t('Food from homes, weddings and events')}><Table rows={offers} empty={t('No donor offers yet')} cols={[{ label: t('Donor'), render: (o) => <><b>{o.name}</b><br /><small className="muted">{t(o.event_type)} · {o.address}</small>{o.phone && <><br /><a className="small" href={`tel:${o.phone.replace(/\s+/g, '')}`}>📞 {o.phone}</a></>}</> },
    { label: t('Food'), render: (o) => <>{o.description}<br /><small className="muted">~{o.meals_estimate} {t('meals')} · {o.is_veg ? t('veg') : t('non-veg')}</small></> }, { label: t('NGO'), render: (o) => o.ngo_name || '—' },
    { label: t('Status'), render: (o) => <Badge s={o.status === 'collected' ? 'delivered' : o.status === 'open' ? 'open' : o.status === 'claimed' ? 'accepted' : 'expired'}>{t(o.status)}</Badge> }, { label: t('Meals'), num: true, render: (o) => fmt(o.meals_delivered) }, { label: t('When'), render: (o) => when(o.created_at) },
    { label: '', render: (o) => (['open', 'claimed'].includes(o.status) ? <Btn size="sm" kind="danger" onClick={() => cancel(o)}>{t('Cancel')}</Btn> : null) }]} /></Card>
    <div className="ov-row2" style={{ gridTemplateColumns: '1.6fr 1fr' }}><DonorOfferMap offers={offers} /><DonorSources offers={offers} /></div></>}</Loader>;
}

/* ------------------------------------------------ Food Safety Officer (read-only) */
function InspectBusinesses() {
  const [qs, setQs] = useState('');
  const [sel, setSel] = useState(null);
  const st = useLoad(() => api(`/api/inspect/orgs${qs ? '?q=' + encodeURIComponent(qs) : ''}`), [qs]);
  const one = useLoad(() => (sel ? api(`/api/inspect/orgs/${sel}`) : Promise.resolve(null)), [sel]);
  return <>
    <Card title={t('Food businesses')} right={<input placeholder={t('Search by name')} value={qs} onChange={(e) => setQs(e.target.value)} />}>
      <p className="muted small">{t('Read-only view for Food Safety Officers: safety checks at pickup, complaints, recalls, storage temperature and licences.')}</p>
      <Loader state={st}>{({ orgs }) => <><SumStrip items={[[t('Businesses'), orgs.length], [t('Safety score below 60'), orgs.filter((o) => o.safety !== null && o.safety < 60).length, orgs.some((o) => o.safety !== null && o.safety < 60) ? 'warn' : ''], [t('Unverified'), orgs.filter((o) => !o.verified).length]]} /><Table rows={orgs} cols={[{ label: t('Business'), render: (o) => <><b>{o.name}</b><br /><small className="muted">{o.org_type} · {o.city || ''}</small></> }, { label: t('Safety score'), num: true, render: (o) => (o.safety === null ? '—' : <b className={o.safety < 60 ? 'err-text' : ''}>{o.safety}</b>) },
        { label: t('Food complaints'), num: true, key: 'food_complaints' }, { label: t('Listings'), num: true, key: 'listings' }, { label: t('Verified'), render: (o) => <Badge s={o.verified ? 'verified' : 'unverified'} /> }, { label: '', render: (o) => <Btn size="sm" onClick={() => setSel(o.id)}>{t('Inspect')}</Btn> }]} /></>}</Loader>
    </Card>
    {sel && <Loader state={one}>{(d) => d && <Card title={d.org.name} right={<Btn size="sm" onClick={() => setSel(null)}>✕</Btn>}>
      <Grid cols={4}><Kpi label={t('Safety score')} value={d.safety.score ?? '—'} /><Kpi label={t('Checks at pickup')} value={d.safety.checks} /><Kpi label={t('Complaints (6 months)')} value={d.safety.complaints} /><Kpi label={t('Recalls')} value={d.recalls.length} /></Grid>
      <Table rows={d.safety.parts} rowKey={(p) => p.key} cols={[{ label: t('Part'), render: (p) => t(p.label) }, { label: t('Weight'), num: true, key: 'weight' }, { label: t('Result'), num: true, render: (p) => pct(p.value) }]} />
      <h4>{t('Pickup safety checks')}</h4>
      <Table rows={d.checks.slice(0, 30)} empty={t('No checks yet')} cols={[{ label: t('When'), render: (c) => when(c.created_at) }, { label: t('Listing'), key: 'title' }, { label: t('Result'), render: (c) => (c.condition_ok && c.packaging_ok && c.temperature_ok ? <Badge s="approved">{t('passed')}</Badge> : <Badge s="rejected">{t('problem')}</Badge>) }, { label: t('Notes'), render: (c) => c.notes || '' }]} />
      {d.temperature.length > 0 && <><h4>{t('Storage temperature · 7 days')}</h4><LineChart labels={d.temperature.slice().reverse().map((x) => x.created_at.slice(5, 16))} series={[{ name: '°C', values: d.temperature.slice().reverse().map((x) => x.value) }]} /></>}
      <h4>{t('Complaints')}</h4><Table rows={d.complaints} empty={t('None')} cols={[{ label: t('When'), render: (c) => when(c.created_at) }, { label: t('Kind'), key: 'kind' }, { label: t('Details'), key: 'description' }, { label: t('Status'), render: (c) => <Badge s={c.status} /> }]} />
      <h4>{t('Licences')}</h4><Table rows={d.documents} rowKey={(x, i) => i} empty={t('No documents uploaded')} cols={[{ label: t('Document'), key: 'doc_type' }, { label: t('Status'), render: (x) => <Badge s={x.status} /> }, { label: t('Uploaded'), render: (x) => when(x.created_at) }]} />
    </Card>}</Loader>}
  </>;
}

function Inspect() {
  const [tab, setTab] = useState('plan');
  return <><TabBar value={tab} onChange={setTab} tabs={[['plan', t('Inspections')], ['biz', t('Food businesses')]]} />{tab === 'plan' ? <Inspections /> : <InspectBusinesses />}</>;
}

/* ------------------------------------------------ research (paper-style comparison) */
function Research() {
  const st = useLoad(() => api('/api/ml/research'));
  const pv = useLoad(() => api('/api/ml/privacy'));
  return <>
    <Loader state={st}>{(r) => <>
      <Grid cols={4}><Kpi label={t('Kitchens (clients)')} value={r.clients} /><Kpi label={t('Cities')} value={r.cities} /><Kpi label={t('Rounds')} value={r.rounds} /><Kpi label={t('Test points')} value={fmt(r.test_points)} /></Grid>
      <Card title={t('Model comparison (lower error is better)')} right={<Btn size="sm" onClick={() => act(() => download('/api/ml/research/dataset.csv', 'wasteless-research.csv'))}>{t('Download anonymised dataset')}</Btn>}>
        <Table rows={r.table} rowKey={(x) => x.model} cols={[{ label: t('Model'), render: (x) => t(x.model) }, { label: t('Mean absolute error'), num: true, render: (x) => fmt(x.mae, 3) }, { label: t('Shared between kitchens (protocol)'), render: (x) => t(x.raw_data_shared) }]} />
        <p className="muted small">{t('Baselines')}: {t('7-day average')} {fmt(r.baselines.ma7, 3)} · {t('same day last week')} {fmt(r.baselines.naive7, 3)}. {t('Secure aggregation (simulated on the server) error')}: {r.secure_aggregation_error?.toExponential?.(1) ?? '—'}</p>
      </Card>
      <Grid cols={2}>
        <Card title={t('Privacy vs accuracy')}>{r.privacy_curve.length ? <LineChart labels={r.privacy_curve.map((p) => String(p.noise))} series={[{ name: t('error (MAE)'), values: r.privacy_curve.map((p) => p.mae) }]} /> : <Empty title={t('No data yet')} text={t('Train a model to see the privacy curve.')} />}
          <Table rows={r.privacy_curve} rowKey={(p) => p.noise} cols={[{ label: t('Noise'), key: 'noise' }, { label: 'MAE', num: true, key: 'mae' }, { label: 'ε', num: true, render: (p) => (p.epsilon === null || !Number.isFinite(p.epsilon) ? '∞' : fmt(p.epsilon, 2)) }]} /></Card>
        <Card title={t('Hierarchical training (city → country → global)')}>{r.hierarchical_history.length ? <LineChart labels={r.hierarchical_history.map((h) => String(h.round))} series={[{ name: t('error'), values: r.hierarchical_history.map((h) => h.val_mae) }]} /> : <Empty title={t('No data yet')} text={t('Hierarchical training runs with the federated model.')} />}</Card>
      </Grid>
      {r.personalisation?.length > 0 && <Card title={t('Personalised model per kitchen')}><Table rows={r.personalisation} rowKey={(p, i) => i} cols={[{ label: t('Kitchen'), render: (p) => p.name || p.kitchen }, { label: t('Shared model'), num: true, render: (p) => fmt(p.shared_mae, 2) }, { label: t('Personalised'), num: true, render: (p) => fmt(p.personal_mae, 2) }]} /></Card>}
    </>}</Loader>
    <Loader state={pv}>{(p) => <Card title={t('Privacy budget (ε) for {n} rounds', { n: p.rounds })}><p className="muted small">{t('Smaller ε means stronger privacy. Computed with the Rényi DP accountant for the Gaussian mechanism, δ = {d}. Bars above 50 are drawn at 50.', { d: p.delta })}</p>
      <BarChart labels={p.curve.map((c) => String(c.noise))} values={p.curve.map((c) => Math.min(50, c.epsilon ?? 50))} name="ε" /></Card>}</Loader>
  </>;
}

export const v102AdminPages = [
  { group: 'Regions & reach', pages: [
    { key: 'geo', title: 'Countries & cities', icon: '🌍', Comp: Geo, perm: 'geo' },
    { key: 'municipal', title: 'City dashboard', icon: '🏙', Comp: Municipal, perm: 'impact' },
    { key: 'emergency', title: 'Emergency mode', icon: '🚨', Comp: Emergencies, perm: 'emergency' },
    { key: 'donors', title: 'Donor offers', icon: '🎉', Comp: DonorOffers, perm: 'listings' },
    { key: 'inspect', title: 'Food safety inspection', icon: '🔬', Comp: Inspect, perm: 'inspect' },
  ] },
  { group: 'Platform', pages: [
    { key: 'integrations', title: 'Integrations', icon: '🔌', Comp: Integrations, perm: 'settings' },
    { key: 'flags', title: 'Feature switches', icon: '🎚', Comp: Flags, perm: 'settings' },
    { key: 'backups', title: 'Backups', icon: '💾', Comp: Backups, perm: 'settings' },
    { key: 'monitoring', title: 'Monitoring', icon: '📟', Comp: Monitoring, perm: 'settings' },
    { key: 'ledger', title: 'Ledger', icon: '🔗', Comp: Ledger, perm: 'reports' },
    { key: 'sponsors', title: 'Sponsors', icon: '🤝', Comp: Sponsors, perm: 'cms' },
    { key: 'research', title: 'Research', icon: '📑', Comp: Research, perm: 'research' },
  ] },
];
void Empty; void tr;
