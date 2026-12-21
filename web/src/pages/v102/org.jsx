// v1.02 pages for kitchens, NGOs and volunteers.
import { Ic } from '../../ui/icons.jsx';
import { useState, useEffect } from 'react';
import { api, download, openFile, downloadCSV } from '../../lib/api.js';
import { t, tr, fmt, pct, when, day, shortDate, timeLeft } from '../../lib/i18n.js';
import { qrSvg } from '../../lib/qr.js';
import { useLoad, Loader, Card, Kpi, Badge, Table, Btn, Grid, Field, PwInput, Check, Tabs, Empty, LineChart, BarChart, ScoreBar, act, ask, toast, confirmAsk, geolocate } from '../../ui/kit.jsx';
import { TrashBtn, trashSelect } from '../../ui/trash.jsx';
import { ApiKeys } from './admin.jsx';
import { sampleCsv, daysOut } from '../v114/index.jsx';
import { Donut, QuickBar, RankBars, StatList, Est, AlertList, TabBar, HealthBox, ImpactTiles } from '../../ui/blocks.jsx';
import { HeroSide } from '../../ui/hero.jsx';
import { RsvpSettings, RecallFiles, recallUpdate, SevBadge, RecallStatus, SEVERITY, STORY_CATS, StoryPhotos, ScanBox, BoxActions, BoxBadge, BoxMoves, printBoxLabels, cancelReceipt, ReceiptTemplate, PromoBuy, UsageCard } from '../v119/index.jsx';

const copy = (s) => { navigator.clipboard?.writeText(s); toast(t('Copied')); };
const Qr = ({ text, size = 160 }) => <span className="qr" style={{ width: size, height: size }} dangerouslySetInnerHTML={{ __html: qrSvg(text, { margin: 2 }) }} />;
const FOOD_TYPE_LABEL = { cooked_veg: 'Cooked veg', cooked_nonveg: 'Cooked non-veg', rice: 'Rice', dairy: 'Dairy / sweets', bakery: 'Bakery', raw_veg: 'Raw vegetables', fruit: 'Fruit', packaged: 'Packaged', dry: 'Dry ration' };
const BADGE_IC = { first_rescue: '🌱', meals_100: '💯', meals_1000: '🏅', meals_10000: '🏆', streak_7: '🔥', safety_star: '⭐', waste_cutter: '✂', quick_responder: '⚡', proof_pro: '📸' };
const share = (url, text) => ({ whatsapp: `https://wa.me/?text=${encodeURIComponent(text + ' ' + url)}`, x: `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`,
  facebook: `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`, linkedin: `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(url)}`, telegram: `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}` });
export const ShareRow = ({ url, text }) => <div className="actions share-row">{Object.entries(share(url, text)).map(([k, href]) => <a key={k} className="btn btn-ghost btn-sm" href={href} target="_blank" rel="noopener">{{ whatsapp: 'WhatsApp', x: 'X', facebook: 'Facebook', linkedin: 'LinkedIn', telegram: 'Telegram' }[k]}</a>)}<Btn size="sm" onClick={() => copy(url)}>{t('Copy link')}</Btn></div>;


/* v1.11: links shown to people must be full addresses; a localhost address cannot be opened from a phone */
const absUrl = (u) => (!u ? '' : /^https?:\/\//.test(u) ? u : location.origin + (u.startsWith('/') ? u : '/' + u));
const isLocal = (u) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(absUrl(u));
export const LocalLinkNote = ({ url }) => (isLocal(url) ? <div className="note warn small">⚠ {t('This link uses “localhost”, so phones and other computers cannot open it. Ask the administrator to set PUBLIC_URL in the .env file to the website address (for example https://yourdomain.in, or http://192.168.1.20:3000 on the same Wi-Fi) and restart.')}</div> : null);
/* ------------------------------------------------ impact, badges, referral */
function ImpactBadges({ ctx }) {
  const st = useLoad(async () => { const [m, z, ref, lb] = await Promise.all([api('/api/impact/me'), api('/api/impact/zero-waste'), api('/api/referral').catch(() => null), api('/api/public/leaderboard')]); return { ...m, zero: z, ref, lb }; });
  const [tab, setTab] = useState('overview');
  return <Loader state={st}>{({ totals, nutrition, badges, safety, zero, ref, lb }) => <>
    <Grid cols={4}><Kpi icon="🍽" label={t('Meals that reached people')} value={fmt(totals.meals)} sub={t('{n} rescues', { n: totals.rescues })} />
      <Kpi icon="⚖" label={t('Food saved')} value={`${fmt(totals.food_kg)} kg`} sub={<>{t('about {n} kg CO₂e avoided', { n: fmt(totals.co2_kg) })} <Est /></>} />
      <Kpi icon="🔥" label={t('Energy delivered')} value={nutrition.kcal >= 10000 ? `${fmt(nutrition.kcal / 1000, 1)}k kcal` : `${fmt(nutrition.kcal)} kcal`} sub={t('{p} kg protein', { p: fmt(nutrition.protein_kg, 1) })} />
      <Kpi icon="💧" label={t('Water footprint saved')} value={`${fmt(totals.water_l / 1000)} m³`} sub={t('estimate')} /></Grid>
    {nutrition.measured_share !== null && nutrition.measured_share < 1 && <p className="muted small">{t('Nutrition uses the kcal/protein you set on menu items; for {p} of meals the default per meal ({k} kcal, {g} g protein) was used.', { p: pct(1 - nutrition.measured_share), k: nutrition.per_meal_default.kcal, g: nutrition.per_meal_default.protein_g })}</p>}
    <Tabs tabs={[['overview', `◧ ${t('Overview')}`], ['badges', `🏅 ${t('My badges')} (${badges.filter((b) => b.earned).length}/${badges.length})`], ['zero', `♻ ${t('Zero-waste journey')}`], ...(ref ? [['invite', `📣 ${t('Invite & grow')}`]] : []), ['board', `🏆 ${t('Leaderboard')}`]]} value={tab} onChange={setTab} />
    {tab === 'overview' && <>
      <div className="ov-row2" style={{ gridTemplateColumns: '1.3fr 1fr' }}>
        <Card icon="🏅" title={t('Your badges')} sub={t('{n} earned', { n: badges.filter((b) => b.earned).length })} right={<button className="as-link small" onClick={() => setTab('badges')}>{t('View all badges')} →</button>}>
          <div className="badge-row">{badges.slice(0, 8).map((b) => <div key={b.key} className={`badge-tile ${b.earned ? 'on' : ''}`}><span>{BADGE_IC[b.key] || '🏅'}</span><b>{t(b.label)}</b>{b.earned ? <small className="ok-txt">✓</small> : b.progress !== null ? <small className="muted">{Math.round(b.progress * 100)}%</small> : <small className="muted">🔒</small>}</div>)}</div></Card>
        <Card icon="🍽" title={t('Where rescued food went')}><Donut segments={(zero.by_grade || []).map((r, i) => [t({ human: 'People', animal: 'Animals', compost: 'Compost / biogas' }[r.grade] || r.grade), r.meals || 0, ['var(--brand)', 'var(--c-amber)', 'var(--c-violet)'][i % 3]])} sub={t('meals')} empty={t('No deliveries yet')} /></Card>
      </div>
      <div className="chart-row3">
        <Card icon="♻" title={t('Zero-waste journey')}><p className="muted small">{t('Food not fit for people goes to animal shelters and gaushalas; the rest to compost or biogas — nothing to landfill.')}</p><ZeroTable rows={zero.by_grade} /></Card>
        <Card icon="🛡" title={safety ? t('Food safety score') : t('Next badge')}>{safety && safety.score !== null ? <ScoreBar value={safety.score} /> : null}
        {(() => { const nx = badges.filter((b) => !b.earned && b.progress !== null).sort((a, b) => b.progress - a.progress)[0]; return nx ? <StatList rows={[[t('Next badge'), t(nx.label)], [t('Progress'), `${Math.round(nx.progress * 100)}%`]]} /> : <p className="muted small">{t('All badges earned')}</p>; })()}</Card>
        <Card icon="🏆" title={t('Impact certificate')}><div className="cert-mini"><Ic i="🏆" size={40} /><b>{t('Get a verified certificate of your food rescue and environmental impact.')}</b></div>
          <a className="btn btn-primary btn-wide" href={ctx.user.role === 'provider' ? '#impact' : '#reports'}>⬇ {t('Download certificate')}</a></Card>
      </div>
      <div className="ov-row2">
        {ref ? <Card icon="📣" title={t('Invite other kitchens and NGOs')} sub={t('Grow the impact together.')}><div className="up-split" style={{ gridTemplateColumns: 'minmax(0,1fr) 140px' }}><div><code className="secret">{absUrl(ref.url)}</code><LocalLinkNote url={ref.url} /><p className="small muted">{t('{c} clicks · {j} joined', { c: ref.clicks, j: ref.joined })}</p><ShareRow url={absUrl(ref.url)} text={t('Join me on WasteLess AI — together we turn extra food into meals.')} /></div><Qr text={absUrl(ref.url)} size={130} /></div></Card> : <span />}
        <Card icon="🏆" title={t('Leaderboards')} sub={t('last 30 days')} right={<button className="as-link small" onClick={() => setTab('board')}>{t('View full leaderboard')} →</button>}><Grid cols={2}>
          {[['providers', 'Top kitchens'], ['partners', 'Top NGOs']].map(([k, l]) => <div key={k}><h4>{t(l)}</h4><RankBars rows={(lb[k] || []).slice(0, 3).map((o) => [o.name, o.meals ?? o.value ?? 0])} format={(v) => fmt(v)} empty={t('No deliveries yet')} /></div>)}</Grid></Card>
      </div></>}
    {tab === 'badges' && <Grid cols={2}>
      <Card icon="🏅" title={t('Badges')}><div className="badge-grid">{badges.map((b) => <div key={b.key} className={`badge-tile ${b.earned ? 'on' : ''}`}><span>{BADGE_IC[b.key] || '🏅'}</span><b>{t(b.label)}</b>
        {!b.earned && b.progress !== null && <><span className="bar"><i style={{ width: `${Math.round(b.progress * 100)}%` }} /></span><small className="muted">{Math.round(b.progress * 100)}%</small></>}{b.earned ? <small className="ok-txt">✓ {t('Earned')}</small> : null}</div>)}</div></Card>
      {safety ? <Card title={t('Food safety score')}>{safety.score === null ? <Empty title={t('Not enough pickups yet')} text={t('The score appears after partners check your food at pickup.')} /> : <><ScoreBar value={safety.score} />
        <Table rows={safety.parts} rowKey={(p) => p.key} cols={[{ label: t('Part'), render: (p) => t(p.label) }, { label: t('Result'), num: true, render: (p) => pct(p.value) }, { label: t('Weight'), num: true, key: 'weight' }]} /></>}</Card>
        : <Card title={t('Zero-waste chain')}><ZeroTable rows={zero.by_grade} /></Card>}
    </Grid>}
    {tab === 'zero' && <Card icon="♻" title={t('Zero-waste chain')}><p className="muted small">{t('Food not fit for people goes to animal shelters and gaushalas; the rest to compost or biogas — nothing to landfill.')}</p><ZeroTable rows={zero.by_grade} />{zero.expired?.n ? <p className="small muted">{t('{n} listings expired without pickup', { n: zero.expired.n })}</p> : null}</Card>}
    {tab === 'invite' && ref && <Card icon="📣" title={t('Invite other kitchens and NGOs')}><Grid cols={2}><div><p>{t('Share your link. When someone registers with it, you both get credit.')}</p><code className="secret">{absUrl(ref.url)}</code><LocalLinkNote url={ref.url} />
      <p className="small muted">{t('{c} clicks · {j} joined', { c: ref.clicks, j: ref.joined })}</p><ShareRow url={absUrl(ref.url)} text={t('Join me on WasteLess AI — together we turn extra food into meals.')} /></div><Qr text={absUrl(ref.url)} /></Grid></Card>}
    {tab === 'board' && <Card icon="🏆" title={t('Leaderboard · last 30 days')}><Grid cols={2}>
      {[['providers', 'Top kitchens'], ['partners', 'Top NGOs']].map(([k, l]) => <div key={k}><h4>{t(l)}</h4><Table rows={lb[k]} empty={t('No deliveries yet')} cols={[{ label: '#', render: (_, i) => i + 1 }, { label: t('Name'), render: (o) => <>{o.id === ctx.user.org_id ? <b>{o.name} ({t('you')})</b> : o.name}<br /><small>{o.badges.map((b) => BADGE_IC[b]).join(' ')}</small></> }, { label: t('Meals'), num: true, render: (o) => fmt(o.meals) }]} /></div>)}
    </Grid></Card>}
    <QuickBar items={[{ icon: '🏅', label: t('Impact & certificate'), href: ctx.user.role === 'provider' ? '#impact' : '#reports' }, ref && { icon: '📣', label: t('Invite & grow'), onClick: () => setTab('invite') }, { icon: '🏆', label: t('Leaderboard'), onClick: () => setTab('board') }, { icon: '✍', label: t('Share a story'), href: '#stories' }]} />
  </>}</Loader>;
}
const ZeroTable = ({ rows }) => <Table rows={rows} rowKey={(r) => r.grade} empty={t('No listings yet')} cols={[{ label: t('Went to'), render: (r) => t({ human: 'People', animal: 'Animals', compost: 'Compost / biogas' }[r.grade] || r.grade) }, { label: t('Listings'), num: true, key: 'listings' }, { label: t('Meals delivered'), num: true, render: (r) => fmt(r.meals) }]} />;

/* ------------------------------------------------ kitchen insights: briefing, what-if, why, anomalies, menu, freshness */
function Insights() {
  const st = useLoad(async () => { const [ins, items, fc] = await Promise.all([api('/api/provider/insights'), api('/api/provider/items'), api('/api/provider/forecast?days=7').catch(() => ({ items: [] }))]); return { ...ins, items: items.items.filter((i) => i.active), fc }; });
  const [item, setItem] = useState('');
  const [planned, setPlanned] = useState(null);
  const wi = useLoad(() => (item ? api(`/api/provider/what-if/${item}${planned !== null ? '?planned=' + planned : ''}`) : Promise.resolve(null)), [item, planned]);
  const why = useLoad(() => (item ? api(`/api/provider/why/${item}`).catch((e) => ({ error: e.message })) : Promise.resolve(null)), [item]);
  return <Loader state={st}>{({ briefing: b, anomalies, root_causes: rc, menu, items, fc }) => {
    const ok = (fc.items || []).filter((i) => i.status === 'ok' && i.days?.length);
    const dates = ok[0]?.days.map((d) => d.date) || [];
    const sumAt = (k) => dates.map((d, n) => ok.reduce((a, i) => a + (i.days[n]?.[k] || 0), 0));
    return <>
    <section className="card brief">
      <div className="brief-main"><span className="brief-ic"><Ic i="✨" size={30} /></span><div><h3>{t('AI morning briefing')}</h3><p className="muted">{day(b.date)} · {b.weather ? t('Weather: {t} °C, rain {r} mm', { t: fmt(b.weather.temp), r: fmt(b.weather.rain ?? 0, 1) }) : t('No weather data')}{b.special_day ? ' · ' + t('Special day: {n}', { n: b.special_day }) : ''}</p></div></div>
      {menu[0] && <div className="brief-take"><Ic i="💡" size={24} /><div><b>{t('Key takeaway')}</b><p>{menu[0].item}: {tr(menu[0].suggestion)}</p></div></div>}
    </section>
    <Grid cols={4}>
      <Kpi icon="🍽" label={t('Expected demand today')} value={fmt(b.demand_today)} sub={b.change_vs_last_week === null ? <Est /> : t('{p} vs same day last week', { p: (b.change_vs_last_week > 0 ? '+' : '') + pct(b.change_vs_last_week) })} />
      <Kpi icon="🍳" label={t('Prepare today')} value={fmt(b.prepare_today)} sub={<>{t('AI recommendation')} <Est /></>} />
      <Kpi icon="🚚" label={t('Pickup requests waiting')} value={b.pending_requests} tone={b.pending_requests ? 'warn' : ''} sub={<a href="#requests">{t('View requests')} →</a>} />
      <Kpi icon="📦" label={t('Stock expiring in 24 h')} value={b.expiring_stock} tone={b.expiring_stock ? 'warn' : ''} sub={<a href="#inventory">{t('Open inventory')} →</a>} /></Grid>
    <div className="ov-row2" style={{ gridTemplateColumns: '1.2fr 1fr' }}>
      <Card icon="📈" title={t('Demand forecast (next 7 days)')} sub={t('From your past sales, special days and the day of the week')}>
        {dates.length ? <LineChart labels={dates.map((d) => day(d))} series={[{ name: t('Expected demand'), values: sumAt('predicted') }, { name: t('Recommended preparation'), values: sumAt('recommended'), color: 'var(--c-violet)', dash: true }]} /> : <p className="muted small">{t('The forecast appears once the model is trained and items have enough logs.')}</p>}
      </Card>
      <Card icon="🧪" title={t('What-if: plan a different amount')} right={<select value={item} onChange={(e) => { setItem(e.target.value); setPlanned(null); }}><option value="">{t('Choose an item')}</option>{items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</select>}>
        {!item ? <p className="muted">{t('Pick a menu item to see waste, shortage and stock-out chance for every quantity.')}</p> : <Loader state={wi}>{(w) => w && <>
          <Field label={t('Planned quantity: {n} (AI suggests {r})', { n: fmt(w.at.planned), r: w.recommended })}><input type="range" min={Math.max(0, Math.floor(w.mean - 3 * w.sd))} max={Math.ceil(w.mean + 3 * w.sd)} value={planned ?? w.recommended} onChange={(e) => setPlanned(+e.target.value)} /></Field>
          <Grid cols={3}><Kpi label={t('Expected leftover')} value={fmt(w.at.expected_waste, 1)} /><Kpi label={t('Expected shortage')} value={fmt(w.at.expected_short, 1)} /><Kpi label={t('Chance of running out')} value={pct(w.at.stockout_chance)} tone={w.at.stockout_chance > 0.3 ? 'warn' : ''} /></Grid>
          <LineChart labels={w.curve.map((c) => String(c.planned))} series={[{ name: t('leftover'), values: w.curve.map((c) => c.expected_waste), color: 'var(--c-red)' }, { name: t('shortage'), values: w.curve.map((c) => c.expected_short), color: 'var(--c-amber)' }]} />
          {w.pricing && <div className="alert"><span className="ai">🏷</span><div>{t('Dynamic pricing idea: give {d}% off {s} to sell the expected surplus.', { d: w.pricing.discount_pct, s: t(w.pricing.start) })}</div></div>}
        </>}</Loader>}
        {item && <Loader state={why}>{(x) => x && (x.error ? <p className="muted small">{tr(x.error)}</p> : <><h4>{t('Why this number? ({n} for {d})', { n: fmt(x.prediction), d: day(x.date) })}</h4>
          <BarChart labels={x.parts.map((p) => t(p.feature))} values={x.parts.map((p) => Math.abs(p.value))} name={t('effect')} /><p className="muted small">{x.parts.map((p) => `${t(p.feature)} ${p.value > 0 ? '+' : ''}${fmt(p.value, 1)}`).join(' · ')}</p></>)}</Loader>}
      </Card>
    </div>
    <div className="chart-row3">
      <Card icon="🗑" title={t('Why food is wasted')}>{rc.causes?.length ? <><Donut segments={rc.causes.map((c, i) => [tr(c.cause), Math.round(c.share * 1000) / 10, PALETTE_ORG[i % PALETTE_ORG.length]])} sub="%" />
        <ul className="small muted tips">{rc.causes.slice(0, 3).map((c, i) => <li key={i}>{tr(c.tip)}</li>)}</ul></> : <p className="muted small">{t('Not enough waste records yet')}</p>}</Card>
      <Card icon="⚠" title={t('Unusual entries')} right={anomalies.length ? <span className="pill-urgent">{t('{n} items', { n: anomalies.length })}</span> : null}>
        <AlertList rows={anomalies.slice(0, 5).map((a, i) => ({ key: i, icon: '⚠', title: a.item, sub: `${shortDate(a.date)} · ${t(a.field)}: ${fmt(a.value)} (${t('typical {n}', { n: fmt(a.typical) })})`, tag: t(a.value > a.typical ? 'High' : 'Low'), tone: 'soon' }))} empty={t('No unusual entries')} /></Card>
      <Card icon="☰" title={t('Menu suggestions')}>
        {menu.length ? <div className="rec-list">{menu.slice(0, 4).map((m, i) => <div key={i} className="rec"><span className="ri"><Ic i={m.waste_rate > 0.15 ? '↓' : '💡'} size={18} /></span><div><b>{m.item}</b> <small>{t(m.day)} · {t('waste')} {pct(m.waste_rate)}</small><small>{tr(m.suggestion)}</small></div></div>)}</div> : <p className="muted small">{t('No suggestions yet')}</p>}</Card>
    </div>
    <Freshness />
    <QuickBar items={[{ icon: '📈', label: t('AI forecast'), href: '#forecast' }, { icon: '🧺', label: t('Prep list & ingredients'), href: '#prep' }, { icon: '✎', label: t('Daily food log'), href: '#log' }, { icon: '📊', label: t('Reports'), href: '#reports' }]} />
  </>; }}</Loader>;
}
const PALETTE_ORG = ['var(--brand)', 'var(--c-violet)', 'var(--c-amber)', 'var(--c-blue)', 'var(--c-red)', 'var(--faint)'];
function Freshness() {
  const [v, setV] = useState({ food_type: 'cooked_veg', cooked_at: '', storage: 'room', temp_c: '' });
  const [r, setR] = useState(null);
  const check = async () => setR(await act(() => api('/api/provider/freshness', { method: 'POST', body: { food_type: v.food_type, storage: v.storage, cooked_at: v.cooked_at ? new Date(v.cooked_at).toISOString() : undefined, temp_c: v.temp_c === '' ? undefined : +v.temp_c } })));
  return <Card icon="🛡" title={t('Is it still safe? (freshness check)')}><Grid cols={4}>
    <Field label={t('Food')}><select value={v.food_type} onChange={(e) => setV({ ...v, food_type: e.target.value })}>{Object.entries(FOOD_TYPE_LABEL).map(([x, l]) => <option key={x} value={x}>{t(l)}</option>)}</select></Field>
    <Field label={t('Cooked at')}><input type="datetime-local" value={v.cooked_at} onChange={(e) => setV({ ...v, cooked_at: e.target.value })} /></Field>
    <Field label={t('Kept')}><select value={v.storage} onChange={(e) => setV({ ...v, storage: e.target.value })}><option value="room">{t('at room temperature')}</option><option value="fridge">{t('in the fridge')}</option><option value="hot">{t('hot (above 60 °C)')}</option></select></Field>
    <Field label={t('Temperature °C (optional)')}><input type="number" value={v.temp_c} onChange={(e) => setV({ ...v, temp_c: e.target.value })} /></Field></Grid>
    <Btn kind="primary" onClick={check}>{t('Check')}</Btn>
    {r && <div className={`alert ${r.status === 'unsafe' ? 'high' : r.status === 'use_now' ? 'medium' : ''}`}><span className="ai">{r.status === 'unsafe' ? '⛔' : r.status === 'use_now' ? '⏱' : '✔'}</span><div><b>{t(r.status === 'unsafe' ? 'Do not donate for people' : r.status === 'use_now' ? 'Donate right now' : 'Safe')}</b> — {t('safe until {w}', { w: when(r.safe_until) })} ({fmt(r.hours_left, 1)} h). <br /><small>{tr(r.advice)} {t('This is a rule of thumb, not a lab test.')}</small></div></div>}
  </Card>;
}

/* ------------------------------------------------ hostel / mess RSVP */
function Rsvp() {
  const st = useLoad(() => api('/api/provider/rsvp'));
  return <Loader state={st}>{({ url, days, buffer_pct }) => { const nx = days.filter((d) => d.date >= new Date().toISOString().slice(0, 10)); const yes = nx.reduce((a, d) => a + d.yes, 0), no = nx.reduce((a, d) => a + d.no, 0);
    const bySlot = {}; for (const d of nx) { const x = (bySlot[d.slot] ||= { yes: 0, no: 0 }); x.yes += d.yes; x.no += d.no; }
    return <>
    <Grid cols={4}>
      <Kpi icon="✅" label={t('Will eat')} value={fmt(yes)} sub={t('answers for upcoming meals')} />
      <Kpi icon="✖" label={t('Not eating')} value={fmt(no)} sub={t('answers for upcoming meals')} />
      <Kpi icon="📊" label={t('Answer split')} value={yes + no ? pct(yes / (yes + no)) : '—'} sub={t('say they will eat')} />
      <Kpi icon="🗓" label={t('Upcoming meals with answers')} value={fmt(nx.length)} sub={t('day and meal')} />
    </Grid>
    <div className="chart-row3" style={{ gridTemplateColumns: '1.3fr 1fr 1fr' }}>
    <Card icon="🔗" title={t('Share Mess RSVP')} sub={t('Ask students or staff to confirm their meal plan so you can prepare the right quantity.')}>
      <div className="up-split" style={{ gridTemplateColumns: '150px minmax(0,1fr)' }}><Qr text={absUrl(url)} size={140} /><div className="stack"><code className="secret">{absUrl(url)}</code><ShareRow url={absUrl(url)} text={t('Tell the mess if you will eat tomorrow:')} />
        <Btn size="sm" onClick={async () => { if (await confirmAsk(t('Make a new link?'), t('The old link stops working.'), t('New link'))) { await act(() => api('/api/provider/rsvp/reset', { method: 'POST' })); st.reload(); } }}>🔁 {t('New link')}</Btn></div></div>
      <LocalLinkNote url={url} /><p className="muted small">{t('No names are stored — roll numbers are hashed. The forecast uses the answers.')}</p></Card>
    <Card icon="🍩" title={t('Upcoming answers')}><Donut segments={[[t('Will eat'), yes, 'var(--brand)'], [t('Not eating'), no, 'var(--c-red)']]} center={yes + no ? pct(yes / (yes + no)) : '—'} sub={t('will eat')} empty={t('No answers yet')} /></Card>
    <Card icon="📅" title={t('Upcoming meals')}>{days.length ? <div className="act-list">{days.slice(0, 6).map((d) => <div key={d.date + d.slot}><Ic i="🍽" size={16} /><span>{day(d.date)} · {t(d.slot)} <small className="muted">{t('{a} eat · cook {c}', { a: d.yes, c: d.cook })}</small></span><span className="pill-ok">{d.yes + d.no ? pct(d.yes / (d.yes + d.no)) : '—'}</span></div>)}</div> : <p className="muted small">{t('No answers yet')}</p>}</Card>
  </div>
  <div className="chart-row3" style={{ gridTemplateColumns: '1.3fr 1fr 1fr' }}>
    <Card icon="📋" title={t('Answers')}><Table rows={days} rowKey={(d) => d.date + d.slot} empty={t('No answers yet')} perPage={8} cols={[{ label: t('Day'), render: (d) => day(d.date) }, { label: t('Meal'), render: (d) => t(d.slot) }, { label: t('Eating'), num: true, key: 'yes' }, { label: t('Not eating'), num: true, key: 'no' },
      { label: t('Suggested to cook'), num: true, render: (d) => <b>{fmt(d.cook)}</b> }]} />
      <p className="muted small">{t('Suggested = will eat + {p}% extra (change it in RSVP settings).', { p: buffer_pct })}</p></Card>
    <Card icon="🍽" title={t('Meal-wise RSVP')}><RankBars rows={Object.entries(bySlot).map(([k, v]) => [t(k), v.yes])} empty={t('No answers yet')} /></Card>
    <Card icon="⚡" title={t('Quick actions')}><div className="qa-list"><Btn onClick={() => navigator.clipboard?.writeText(absUrl(url)).then(() => toast(t('Copied')))}>🔗 {t('Copy RSVP link')}</Btn><a className="btn btn-ghost" href="#items">✎ {t('Edit meal slots')}</a>
      <Btn onClick={() => downloadCSV('rsvp-answers', days.map((d) => ({ date: d.date, meal: d.slot, eating: d.yes, not_eating: d.no, suggested_cook: d.cook }))) || toast(t('Nothing to download'), 'warn')}>⬇ {t('Export responses (CSV)')}</Btn><a className="btn btn-ghost" href="#forecast">📈 {t('AI forecast')}</a></div></Card>
  </div>
    <RsvpSettings />
    <p className="muted small">{t('An RSVP is what people said, not who really came. The forecast uses it as one signal.')}</p>
    <QuickBar items={[{ icon: '⬇', label: t('Export responses (CSV)'), onClick: () => downloadCSV('rsvp-answers', days.map((d) => ({ date: d.date, meal: d.slot, eating: d.yes, not_eating: d.no }))) || toast(t('Nothing to download'), 'warn') }, { icon: '📈', label: t('AI forecast'), href: '#forecast' }]} />
  </>; }}</Loader>;
}

/* ------------------------------------------------ recalls and containers */
function TraceSearch({ recalls }) {
  const [q, setQ] = useState('');
  const hits = q.trim() ? recalls.filter((r) => `${r.item_name || ''} #${r.listing_id || ''} ${r.reason} ${r.affected.map((a) => a.partner_name + ' ' + a.title).join(' ')}`.toLowerCase().includes(q.toLowerCase())) : [];
  return <><div className="toolbar"><input type="search" placeholder={t('Menu item, listing no. or partner…')} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t('Search')} /></div>
    {q.trim() && (hits.length ? <div className="act-list">{hits.slice(0, 5).map((r) => <div key={r.id}><Ic i="📌" size={16} /><span>{r.item_name || `#${r.listing_id}`} · {t('{n} pickup(s)', { n: r.affected.length })}</span><small>{when(r.created_at)}</small></div>)}</div> : <p className="muted small">{t('Nothing found')}</p>)}</>;
}
function Recalls() {
  const st = useLoad(async () => { const [r, i, l, a] = await Promise.all([api('/api/provider/recalls'), api('/api/provider/items'), api('/api/provider/listings'), api('/api/recall-acks')]); return { ...r, items: i.items, listings: l.listings, acks: a.acks }; });
  async function start(items, listings) {
    const d = await ask({ title: t('Recall food'), submit: t('Send recall'), danger: true, wide: true, initial: { by: 'item', item_id: items[0]?.id, listing_id: listings[0]?.id, from_date: '', to_date: '', reason: '', severity: 'high' },
      render: (v, set) => <><Field label={t('What')}><select value={v.by} onChange={(e) => set('by', e.target.value)}><option value="item">{t('A menu item over some days')}</option><option value="listing">{t('One listing')}</option></select></Field>
        {v.by === 'item' ? <Grid cols={3}><Field label={t('Item')}><select value={v.item_id} onChange={(e) => set('item_id', e.target.value)}>{items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</select></Field>
          <Field label={t('From')}><input type="date" value={v.from_date} onChange={(e) => set('from_date', e.target.value)} /></Field><Field label={t('To')}><input type="date" value={v.to_date} onChange={(e) => set('to_date', e.target.value)} /></Field></Grid>
          : <Field label={t('Listing')}><select value={v.listing_id} onChange={(e) => set('listing_id', e.target.value)}>{listings.map((l) => <option key={l.id} value={l.id}>#{l.id} {l.title} · {when(l.created_at)}</option>)}</select></Field>}
        <Field label={t('Reason')}><textarea rows={2} value={v.reason} onChange={(e) => set('reason', e.target.value)} placeholder={t('Supplier told us the paneer batch was spoiled')} /></Field>
        <Field label={t('Severity')}><select value={v.severity} onChange={(e) => set('severity', e.target.value)}>{Object.entries(SEVERITY).map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></Field></> });
    if (!d) return;
    const r = await act(() => api('/api/provider/recalls', { method: 'POST', body: d.by === 'item' ? { item_id: +d.item_id, from_date: d.from_date || undefined, to_date: d.to_date || undefined, reason: d.reason, severity: d.severity } : { listing_id: +d.listing_id, reason: d.reason, severity: d.severity } }));
    if (r) { toast(t('{n} pickup(s) found — partners alerted', { n: r.affected.length })); st.reload(); }
  }
  return <Loader state={st}>{({ recalls, items, listings, acks }) => { const reached = recalls.flatMap((r) => r.affected.map((a) => ({ r, a }))); const ok = reached.filter(({ r, a }) => acks.some((x) => x.recall_id === r.id && x.org_name === a.partner_name)).length;
    return <>
    <Grid cols={4}>
      <Kpi icon="⚠" tone={recalls.some((r) => r.status !== 'closed') ? 'warn' : ''} label={t('Open recalls')} value={fmt(recalls.filter((r) => r.status !== 'closed').length)} sub={t('{n} all time', { n: recalls.length })} />
      <Kpi icon="🤝" label={t('Pickups reached')} value={fmt(reached.length)} sub={t('partners were alerted')} />
      <Kpi icon="✅" label={t('Confirmed by partners')} value={fmt(ok)} sub={reached.length ? pct(ok / reached.length) : '—'} />
      <Kpi icon="⏳" tone={reached.length - ok ? 'warn' : ''} label={t('Waiting for confirmation')} value={fmt(reached.length - ok)} sub={t('follow up with these partners')} />
    </Grid>
    <div className="chart-row3" style={{ gridTemplateColumns: '1.3fr 1fr 1fr' }}>
      <Card icon="📈" title={t('Recall status trend')} sub={t('last 30 days')}>{(() => { const ds = Array.from({ length: 30 }, (_, n) => new Date(Date.now() - (29 - n) * 864e5).toISOString().slice(0, 10)); const c = (d, closed) => recalls.filter((r) => String(r.created_at).slice(0, 10) <= d && (closed ? r.closed_at && String(r.closed_at).slice(0, 10) <= d : !(r.closed_at && String(r.closed_at).slice(0, 10) <= d))).length;
        return recalls.length ? <LineChart labels={ds.map((d) => shortDate(d))} series={[{ name: t('Active recalls'), values: ds.map((d) => c(d, false)), color: 'var(--c-red)' }, { name: t('Closed recalls'), values: ds.map((d) => c(d, true)), color: 'var(--brand)' }]} /> : <p className="muted small">{t('No recalls')}</p>; })()}</Card>
      <Card icon="⚡" title={t('Quick actions')}><div className="qa-list"><Btn kind="primary" onClick={() => start(items, listings)}>➕ {t('Create food recall')}</Btn><a className="btn btn-ghost" href="#inventory">🔎 {t('Trace a batch')}</a><a className="btn btn-ghost" href="#requests">📣 {t('Pickup requests')}</a>
        <Btn onClick={() => downloadCSV('recalls', recalls.map((r) => ({ when: r.created_at, what: r.item_name || `#${r.listing_id}`, reason: r.reason, severity: r.severity, status: r.status, pickups_reached: r.affected.length }))) || toast(t('Nothing to download'), 'warn')}>⬇ {t('Download report')}</Btn></div></Card>
      <Card icon="🔎" title={t('Food tracing')} sub={t('Find a recall by menu item, listing or reason')}><TraceSearch recalls={recalls} /></Card>
    </div>
    <Card icon="🔁" title={t('Recall workflow')}><div className="steps-row">{[['🔎', 'Identify issue'], ['🧭', 'Trace source'], ['📋', 'Assess impact'], ['📣', 'Notify partners'], ['✅', 'Close & report']].map(([i, l], k) => <div key={l} className="step-tile"><span>{i}</span><b>{k + 1}. {t(l)}</b></div>)}</div></Card>
    <Card icon="⚠" title={t('Food recalls & batch tracing')} right={<Btn kind="danger" size="sm" onClick={() => start(items, listings)}>{t('Recall food')}</Btn>}>
    <p className="muted small">{t('If a batch turns out unsafe, find every NGO that received it and alert them at once.')}</p>
    <Table rows={recalls} empty={t('No recalls')} cols={[{ label: t('When'), render: (r) => when(r.created_at) }, { label: t('What'), render: (r) => r.item_name || `#${r.listing_id}` }, { label: t('Reason'), render: (r) => <>{r.reason}{r.closed_note ? <><br /><small className="muted">✅ {r.closed_note}</small></> : null}</> },
      { label: t('Severity'), render: (r) => <SevBadge s={r.severity || 'high'} /> }, { label: t('Status'), render: (r) => <><RecallStatus s={r.status || 'active'} />{r.closed_at ? <><br /><small className="muted">{when(r.closed_at)}</small></> : null}</> },
      { label: t('Evidence'), render: (r) => <RecallFiles r={r} canAdd /> },
      { label: '', render: (r) => (r.status !== 'closed' ? <Btn size="sm" onClick={() => recallUpdate(r, st.reload)}>{t('Update')}</Btn> : null) },
      { label: t('Reached'), render: (r) => r.affected.length ? r.affected.map((a) => { const k = acks.find((x) => x.recall_id === r.id && x.org_name === a.partner_name);
        return <div key={a.request_id} className="small">{a.partner_name} · {t(a.status)} {k ? <Badge s="active">✓ {t('confirmed')}</Badge> : <Badge s="pending">{t('not confirmed yet')}</Badge>}</div>; }) : <small className="muted">{t('no pickups matched')}</small> }]} />
  </Card>
    <QuickBar items={[{ icon: '⚠', label: t('Recall food'), onClick: () => start(items, listings) }, { icon: '🤝', label: t('Pickup requests'), href: '#requests' }, { icon: '⬇', label: t('Download report'), onClick: () => downloadCSV('recalls', recalls.map((r) => ({ when: r.created_at, what: r.item_name || `#${r.listing_id}`, reason: r.reason, pickups_reached: r.affected.length }))) || toast(t('Nothing to download'), 'warn') }]} />
  </>; }}</Loader>;
}
// v1.08: an NGO sees every recall that reached its pickups (the notification points here)
function NgoRecalls() {
  const st = useLoad(async () => { const [r, a] = await Promise.all([api('/api/ngo/recalls'), api('/api/recall-acks')]); return { recalls: r.recalls, acks: new Map(a.acks.map((x) => [x.recall_id, x.acked_at])) }; });
  async function ack(r) {
    const d = await ask({ title: t('Confirm you acted on this recall'), submit: t('Confirm'), initial: { note: '' },
      render: (v, set) => <><p className="small">{t('Confirm that you stopped serving this food. The kitchen is told.')}</p><Field label={t('What did you do? (optional)')}><input maxLength={300} value={v.note} onChange={(e) => set('note', e.target.value)} placeholder={t('Thrown away the remaining packets')} /></Field></> });
    if (d && await act(() => api(`/api/ngo/recalls/${r.id}/ack`, { method: 'POST', body: d.note ? d : {} }), t('Thank you — the kitchen was told'))) st.reload();
  }
  return <Loader state={st}>{({ recalls, acks }) => <><Grid cols={3}>
    <Kpi icon="⚠" label={t('Recalls that reached you')} value={fmt(recalls.length)} sub={t('all time')} />
    <Kpi icon="✅" label={t('Confirmed')} value={fmt(recalls.filter((r) => acks.has(r.id)).length)} sub={t('you told the kitchen')} />
    <Kpi icon="⏳" tone={recalls.some((r) => !acks.has(r.id)) ? 'warn' : ''} label={t('Need your action')} value={fmt(recalls.filter((r) => !acks.has(r.id)).length)} sub={t('stop serving and confirm')} />
  </Grid><Card icon="⚠" title={t('Food recalls')}>
    <p className="muted small">{t('When a kitchen finds that food it gave you may be unsafe, it appears here. Stop serving that food and check the pickups listed.')}</p>
    {recalls.length ? <Table rows={recalls} cols={[{ label: t('When'), render: (r) => when(r.created_at) }, { label: t('From'), key: 'provider_name' }, { label: t('Reason'), render: (r) => <><b>{r.reason}</b>{r.closed_note ? <><br /><small className="muted">✅ {r.closed_note}</small></> : null}</> },
      { label: t('Severity'), render: (r) => <><SevBadge s={r.severity || 'high'} /><br /><RecallStatus s={r.status || 'active'} /></> }, { label: t('Evidence'), render: (r) => <RecallFiles r={r} /> },
      { label: t('Your pickups'), render: (r) => r.affected.map((a) => <div key={a.request_id} className="small">#{a.request_id} {a.title} · {t(a.status)}{a.delivered_at ? ' · ' + when(a.delivered_at) : ''}</div>) },
      { label: t('Action'), render: (r) => (acks.has(r.id) ? <><Badge s="active">✓ {t('Confirmed')}</Badge><br /><small className="muted">{when(acks.get(r.id))}</small></> : <Btn size="sm" kind="primary" onClick={() => ack(r)}>{t('Stopped serving — confirm')}</Btn>) }]} />
      : <Empty icon="✅" title={t('No recalls')} text={t('No kitchen has recalled food that reached you.')} />}
  </Card></>}</Loader>;
}

// v1.08: kitchens and NGOs share a story; an administrator reviews it before it appears on the website
function Stories({ ctx }) {
  const st = useLoad(() => api('/api/org/stories'));
  const blank = { title: '', body: '', category: 'donation', photos: [], c_true: false, c_perm: false, c_photo: false, c_private: false };
  const [f, setF] = useState(blank);
  const [busy, setBusy] = useState(false);
  async function send(e, ctxRole) {
    e.preventDefault();
    if (!f.c_true || !f.c_perm || !f.c_private || (f.photos.length && !f.c_photo)) { toast(t('Please confirm the consent statements'), 'err'); return; }
    setBusy(true);
    const body = { title: f.title, body: f.body, category: f.category, media: f.photos.map((p) => p.id), consent: { true_story: f.c_true, permission: f.c_perm, photo_people: f.c_photo, no_private_data: f.c_private } };
    const ok = await act(() => api(`/api/${ctxRole === 'ngo' ? 'ngo' : 'provider'}/stories`, { method: 'POST', body }), t('Story sent. An administrator will review it before it appears on the website.'));
    setBusy(false); if (ok) { setF(blank); st.reload(); }
  }
  return <StoriesInner st={st} f={f} setF={setF} busy={busy} send={send} role={ctx.user.role} />;
}
function StoriesInner({ st, f, setF, busy, send, role }) {
  const list = st.data?.stories || [];
  const cnt = (k) => list.filter((x) => x.status === k).length;
  return <>
    <Grid cols={4}>
      <Kpi icon="✍" label={t('Stories sent')} value={fmt(list.length)} sub={t('all time')} />
      <Kpi icon="🌐" label={t('On the website')} value={fmt(cnt('published'))} sub={t('approved by an admin')} />
      <Kpi icon="⏳" label={t('Waiting for review')} value={fmt(list.length - cnt('published') - cnt('rejected'))} sub={t('an admin will check')} />
      <Kpi icon="✖" label={t('Not published')} value={fmt(cnt('rejected'))} sub={t('you can write a new one')} />
    </Grid>
    <Grid cols={3}>
    <Card icon="✍" className="span2" title={t('Create a story')}>
      <p className="muted small">{t('Tell people about food that reached someone. Write only what really happened; an administrator reviews every story before it is published.')}</p>
      <form className="form" onSubmit={(e) => send(e, role)}>
        <Field label={t('Title')}><input value={f.title} minLength={5} maxLength={120} required onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <Field label={t('Category')}><select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{Object.entries(STORY_CATS).map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></Field>
        <Field label={t('Story')} hint={`${f.body.length} / 2000`}><textarea rows={5} value={f.body} minLength={20} maxLength={2000} required onChange={(e) => setF({ ...f, body: e.target.value })} /></Field>
        <Field group label={t('Photos (optional)')}><StoryPhotos ids={f.photos} setIds={(fn) => setF((x) => ({ ...x, photos: typeof fn === 'function' ? fn(x.photos) : fn }))} /></Field>
        <Field group label={t('Consent')}><div className="stack">
          <Check label={t('This really happened and the details are correct.')} checked={f.c_true} onChange={(e) => setF({ ...f, c_true: e.target.checked })} />
          <Check label={t('WasteLess AI may publish this story on its website and social pages.')} checked={f.c_perm} onChange={(e) => setF({ ...f, c_perm: e.target.checked })} />
          <Check label={t('It has no phone numbers, addresses or other private details of anyone.')} checked={f.c_private} onChange={(e) => setF({ ...f, c_private: e.target.checked })} />
          {f.photos.length > 0 && <Check label={t('Everyone who can be recognised in the photos agreed to be shown (a parent or guardian for children).')} checked={f.c_photo} onChange={(e) => setF({ ...f, c_photo: e.target.checked })} />}
        </div></Field>
        <div><Btn kind="primary" type="submit" busy={busy}>{t('Send for review')}</Btn></div>
      </form>
    </Card>
    <div className="stack"><Card icon="👁" title={t('Preview')}><p className="muted small">{t('This is how your story will look after approval.')}</p>
      <div className="story-prev"><span className="pill-ok">{t(STORY_CATS[f.category] || 'Other')}</span><h3>{f.title || t('Your story title')}</h3><p>{f.body || t('Your story text appears here as you type.')}</p>{f.photos.length > 0 && <small className="muted">🖼 {t('{n} photo(s) attached', { n: f.photos.length })}</small>}</div></Card>
      <Card icon="💡" title={t('Tips for a great story')}><ul className="task-list">{[t('Share the impact (meals served, people reached).'), t('Add a clear, positive photo (with consent).'), t('Mention partners or volunteers (optional).'), t('Keep it short and true.')].map((x) => <li key={x} className="done-no"><Ic i="✔" size={16} /><span>{x}</span></li>)}</ul></Card></div>
    </Grid>
    <Card icon="📚" title={t('Your stories')}><Loader state={st}>{({ stories }) => <Table rows={stories} empty={t('No stories yet')} cols={[{ label: t('Sent'), render: (x) => when(x.created_at) },
      { label: t('Title'), render: (x) => <><b>{x.title}</b><br /><small className="muted">{t(STORY_CATS[x.category] || 'Other')}{(() => { try { const m = JSON.parse(x.media || '[]'); return m.length ? ` · 🖼 ${m.length}` : ''; } catch { return ''; } })()}</small></> },
      { label: t('Admin note'), render: (x) => (x.review_note ? <small>{x.review_note}</small> : '—') }, { label: t('Status'), render: (x) => <Badge s={x.status === 'published' ? 'active' : x.status === 'rejected' ? 'rejected' : 'pending'}>{t(x.status === 'published' ? 'On the website' : x.status === 'rejected' ? 'Not published' : 'Waiting for review')}</Badge> }]} />}</Loader></Card>
  </>;
}

function Containers({ ctx }) {
  const prov = ctx.user.role === 'provider';
  const st = useLoad(async () => { const [c, m, o] = await Promise.all([api('/api/containers'), prov ? api('/api/containers/moves') : Promise.resolve({ partners: [] }), prov ? api('/api/containers/overdue') : Promise.resolve({ overdue: [] })]); return { ...c, partners: m.partners, overdue: o.overdue }; });
  const [tab, setTab] = useState('list');
  const [found, setFound] = useState(null);
  const [flt, setFlt] = useState('');
  const reload = () => { st.reload(); setFound(null); };
  return <Loader state={st}>{({ own, held, partners, overdue }) => { const n = (k) => own.filter((c) => c.status === k).length; const shown = own.filter((c) => !flt || c.status === flt);
    return <>
    {prov && <Grid cols={6}><Kpi icon="📦" label={t('Total containers')} value={fmt(own.length - n('retired'))} sub={t('in use, owned by you')} /><Kpi icon="🏠" label={t('At kitchen')} value={fmt(n('home'))} sub={t('clean and ready')} /><Kpi icon="🤝" label={t('With partners')} value={fmt(n('out'))} sub={t('in circulation')} />
      <Kpi icon="⏰" tone={overdue.length ? 'warn' : ''} label={t('Overdue')} value={fmt(overdue.length)} sub={t('past the return date')} /><Kpi icon="🧼" label={t('In cleaning')} value={fmt(n('cleaning'))} sub={t('returned, not yet clean')} />
      <Kpi icon="✖" tone={n('lost') + n('damaged') ? 'warn' : ''} label={t('Lost / damaged')} value={fmt(n('lost') + n('damaged'))} sub={t('need a decision')} /></Grid>}
    {!prov && <Grid cols={3}><Kpi icon="🤲" label={t('Containers you are holding')} value={fmt(held.length)} sub={t('return them to the kitchen')} />
      <Kpi icon="⏰" tone={held.some((c) => c.expected_back && c.expected_back < new Date().toISOString().slice(0, 10)) ? 'warn' : ''} label={t('Overdue')} value={fmt(held.filter((c) => c.expected_back && c.expected_back < new Date().toISOString().slice(0, 10)).length)} sub={t('past the return date')} />
      <Kpi icon="🏢" label={t('Kitchens')} value={fmt(new Set(held.map((c) => c.owner_name)).size)} sub={t('containers belong to')} /></Grid>}
    <Card icon="📷" title={t('Scan a container')} right={<span className="muted small">{t('QR label or code')}</span>}>
      <ScanBox onFound={setFound} />
      {found && <div className="scan-result"><div className="toolbar"><b className="mono big">{found.container.code}</b><BoxBadge s={found.container.status} /><span className="muted">{found.container.kind} · {found.own ? (found.container.holder_name || t('at your kitchen')) : t('owned by {o}', { o: found.container.owner_name })}</span>
        {found.container.expected_back && <small className={found.container.expected_back < new Date().toISOString().slice(0, 10) ? 'warn-txt' : 'muted'}>{t('back by {d}', { d: day(found.container.expected_back) })}</small>}</div>
        <BoxActions c={found.container} own={found.own} partners={partners} done={reload} />
        {found.moves.length > 0 && <ul className="small muted">{found.moves.slice(0, 5).map((m) => <li key={m.id}>{when(m.created_at)} · {t(m.action)}{m.partner_name ? ' · ' + m.partner_name : ''}</li>)}</ul>}</div>}
    </Card>
    {prov && <Tabs tabs={[['list', `📦 ${t('Containers')}`], ['history', `📒 ${t('History')}`]]} value={tab} onChange={setTab} />}
    {prov && tab === 'history' && <BoxMoves />}
    {prov && tab === 'list' && <Grid cols={3}>
      <Card icon="📦" className="span2" title={t('Reusable containers')} right={<span className="actions"><select value={flt} onChange={(e) => setFlt(e.target.value)} aria-label={t('Status')}><option value="">{t('All')}</option>{['home', 'out', 'cleaning', 'damaged', 'lost', 'retired'].map((k) => <option key={k} value={k}>{t({ home: 'At kitchen', out: 'With partner', cleaning: 'In cleaning', damaged: 'Damaged', lost: 'Lost', retired: 'Retired' }[k])}</option>)}</select>
        <Btn size="sm" onClick={() => (shown.length ? printBoxLabels(shown) : toast(t('Nothing to print'), 'warn'))}>🖨 {t('QR labels')}</Btn>
        <Btn size="sm" kind="primary" onClick={async () => { const d = await ask({ title: t('Add containers'), submit: t('Add'), initial: { count: 10, kind: 'box', prefix: 'C' }, render: (v, set) => <Grid cols={3}><Field label={t('How many')}><input type="number" min="1" max="500" value={v.count} onChange={(e) => set('count', e.target.value)} /></Field><Field label={t('Type')}><input value={v.kind} onChange={(e) => set('kind', e.target.value)} /></Field><Field label={t('Code prefix')}><input value={v.prefix} maxLength={6} onChange={(e) => set('prefix', e.target.value)} /></Field></Grid> });
          if (d && await act(() => api('/api/containers', { method: 'POST', body: { ...d, count: +d.count } }), t('Added'))) st.reload(); }}>+ {t('Add containers')}</Btn></span>}>
        <Table rows={shown} empty={t('No containers yet')} cols={[{ label: t('Code'), render: (c) => <><b className="mono">{c.code}</b><br /><small className="muted">{c.kind} · {t('{n} trip(s)', { n: c.cycles || 0 })}</small></> },
          { label: t('Status'), render: (c) => <BoxBadge s={c.status} /> },
          { label: t('Where'), render: (c) => (c.status === 'out' ? <>{c.holder_name}<br /><small className={c.expected_back && c.expected_back < new Date().toISOString().slice(0, 10) ? 'warn-txt' : 'muted'}>{c.expected_back ? t('back by {d}', { d: day(c.expected_back) }) : t('out for {n} day(s)', { n: daysOut(c) })}</small></> : '—') },
          { label: t('Condition'), render: (c) => t((c.condition || 'good').replace('_', ' ')) },
          { label: '', render: (c) => <BoxActions c={c} partners={partners} done={st.reload} /> }]} /></Card>
      <div className="stack">
        <Card icon="🍩" title={t('Where containers are')}><Donut segments={[[t('At kitchen'), n('home'), 'var(--brand)'], [t('With partner'), n('out'), 'var(--c-blue)'], [t('In cleaning'), n('cleaning'), 'var(--c-amber)'], [t('Lost / damaged'), n('lost') + n('damaged'), 'var(--c-red)']]} sub={t('containers')} empty={t('No containers yet')} /></Card>
        <Card icon="⏰" title={t('Overdue returns')}>{overdue.length ? <div className="rec-list">{overdue.slice(0, 8).map((c) => <div key={c.id} className="rec"><span className="ri"><Ic i="⏰" size={18} /></span><div><b>{c.code}</b> · {c.holder_name}<small>{t('due {d}', { d: day(c.expected_back) })}</small></div></div>)}</div> : <Empty icon="✅" title={t('Nothing overdue')} />}</Card>
      </div></Grid>}
    <Card icon="🤲" title={t('Containers you are holding')}><Table rows={held} empty={t('None')} cols={[{ label: t('Code'), render: (c) => <b className="mono">{c.code}</b> }, { label: t('Owner'), key: 'owner_name' }, { label: t('Return by'), render: (c) => (c.expected_back ? <span className={c.expected_back < new Date().toISOString().slice(0, 10) ? 'warn-txt' : ''}>{day(c.expected_back)}</span> : t('{n} day(s)', { n: daysOut(c) })) }, { label: '', render: (c) => <BoxActions c={c} own={false} partners={[]} done={st.reload} /> }]} /></Card>
  </>; }}</Loader>;
}

/* ------------------------------------------------ receipts */
function Receipts({ ctx }) {
  const st = useLoad(() => api('/api/receipts'));
  return <Loader state={st}>{({ receipts }) => { const cur = receipts[0]?.currency || ''; const total = receipts.filter((r) => r.status !== 'cancelled').reduce((a, r) => a + (+r.value_amount || 0), 0); const month = new Date().toISOString().slice(0, 7);
    const valid = receipts.filter((r) => r.status !== 'cancelled');
    return <><Grid cols={4}>
      <Kpi icon="🧾" label={t('Total receipts')} value={fmt(valid.length)} sub={t('{n} cancelled', { n: receipts.length - valid.length })} />
      <Kpi icon="💰" label={t('Total value')} value={`${cur} ${fmt(total)}`} sub={t('as written on the receipts')} />
      <Kpi icon="🤝" label={ctx.user.role === 'ngo' ? t('Donors') : t('NGOs')} value={fmt(new Set(receipts.map((r) => (ctx.user.role === 'ngo' ? r.provider_name : r.ngo_name))).size)} sub={t('different organisations')} />
      <Kpi icon="📅" label={t('This month')} value={fmt(receipts.filter((r) => String(r.created_at).slice(0, 7) === month).length)} sub={t('receipts issued')} />
    </Grid><Card icon="🧾" title={t('Donation receipts (80G)')}>
    {ctx.user.role === 'ngo' && !ctx.user.reg_80g && <div className="alert medium"><span className="ai">ℹ</span><div>{t('Add your 80G registration number in Organisation profile to issue receipts. Then use “Receipt” on a delivered pickup.')}</div></div>}
    <Table rows={receipts} empty={t('No receipts yet')} perPage={10} detailTitle={() => t('Receipt preview')} detail={(r) => <div className="rcpt">
      <div className="rcpt-head"><Ic i="🧾" size={26} /><div><b>{t('Food donation receipt')}</b><small>{r.number}</small></div>{r.status === 'cancelled' ? <Badge s="cancelled">{t('Cancelled')}</Badge> : <Badge s="active">{t('Issued')}</Badge>}</div>
      <div className="rcpt-two"><div><small className="muted">{t('Donor')}</small><b>{r.provider_name}</b></div><div><small className="muted">{t('Received by')}</small><b>{r.ngo_name}</b></div></div>
      <KV rows={[[t('Date'), when(r.created_at)], [t('Value'), `${r.currency} ${fmt(r.value_amount)}`], [t('80G registration'), r.reg_no], r.status === 'cancelled' && [t('Reason'), r.cancel_reason]]} />
      <p className="muted small">{t('Open the PDF for the full receipt with its QR verification code.')}</p></div>}
      cols={[{ label: t('No.'), key: 'number' }, { label: t('NGO'), key: 'ngo_name' }, { label: t('Donor'), key: 'provider_name' }, { label: t('Value'), num: true, render: (r) => `${r.currency} ${fmt(r.value_amount)}` }, { label: t('Date'), render: (r) => when(r.created_at) },
      { label: t('Status'), render: (r) => (r.status === 'cancelled' ? <Badge s="cancelled">{t('Cancelled')}</Badge> : <Badge s="active">{t('Issued')}</Badge>) },
      { label: '', render: (r) => <div className="actions"><Btn size="sm" onClick={() => act(() => openFile(`/api/receipts/${r.id}/pdf`))}>PDF</Btn>
        {r.ledger_hash && <a className="btn btn-ghost btn-sm" href={`/verify?h=${r.ledger_hash}`} target="_blank" rel="noopener">{t('Verify')}</a>}
        {ctx.user.role === 'ngo' && ctx.user.org_role !== 'staff' && r.status !== 'cancelled' && <Btn size="sm" kind="danger" onClick={() => cancelReceipt(r, st.reload)}>{t('Cancel')}</Btn>}</div> }]} />
  </Card>
    {ctx.user.role === 'ngo' && ctx.user.org_role !== 'staff' && <ReceiptTemplate />}
    <QuickBar items={[{ icon: '⬇', label: t('Download report'), onClick: () => downloadCSV('receipts', receipts.map((r) => ({ number: r.number, ngo: r.ngo_name, donor: r.provider_name, value: r.value_amount, currency: r.currency, date: r.created_at }))) || toast(t('Nothing to download'), 'warn') }, { icon: '🤝', label: ctx.user.role === 'ngo' ? t('My pickups') : t('Pickup requests'), href: ctx.user.role === 'ngo' ? '#pickups' : '#requests' }]} />
  </>; }}</Loader>;
}

/* ------------------------------------------------ integrations for kitchens: IoT, POS, import */
function OrgIntegrations({ ctx }) {
  const [tab, setTab] = useState(ctx.user.role === 'provider' ? 'import' : 'keys');
  return <><IntegrationKpis /><TabBar value={tab} onChange={setTab} tabs={[...(ctx.user.role === 'provider' ? [['import', `⇪ ${t('Import Excel / CSV')}`], ['iot', `⚖ ${t('Smart scale & sensors')}`], ['pos', `💳 ${t('POS / billing')}`]] : []), ['keys', `🔑 ${t('API keys & webhooks')}`]]} />
    {tab === 'import' ? <><div className="with-rail"><Import /><aside className="rail"><Card icon="📃" title={t('CSV upload tips')}><ul className="task-list">{[t('Formats: CSV, XLS, XLSX'), t('Columns: date, item, prepared, sold (wasted optional)'), t('Dates like 2025-03-14 or 14/03/2025'), t('Check the file first, then import')].map((x) => <li key={x} className="done-no"><Ic i="✔" size={16} /><span>{x}</span></li>)}</ul></Card></aside></div><IntegrationHealth /></>
      : tab === 'iot' ? <Iot /> : tab === 'pos' ? <Pos /> : <ApiKeys />}</>;
}
// v1.20: what is connected, from the organisation's own records (no sample data)
function IntegrationKpis() {
  const st = useLoad(async () => { const [d, k, w] = await Promise.all([api('/api/iot/devices').catch(() => ({ devices: [] })), api('/api/api-keys').catch(() => ({ keys: [] })), api('/api/webhooks').catch(() => ({ webhooks: [] }))]); return { devices: d.devices || [], keys: (k.keys || []).filter((x) => !x.revoked), hooks: w.webhooks || [] }; });
  if (!st.data) return null;
  const { devices, keys, hooks } = st.data;
  return <Grid cols={4}><Kpi icon="🔑" label={t('Active API keys')} value={fmt(keys.length)} sub={t('not revoked')} /><Kpi icon="⚖" label={t('Devices')} value={fmt(devices.length)} sub={t('scales and sensors')} />
    <Kpi icon="📡" label={t('Devices online (24 h)')} value={fmt(devices.filter((x) => x.last_seen && Date.now() - Date.parse(String(x.last_seen).replace(' ', 'T') + 'Z') < 864e5).length)} sub={t('sent a reading')} /><Kpi icon="🔗" label={t('Webhooks')} value={fmt(hooks.length)} sub={t('event deliveries')} /></Grid>;
}
function IntegrationHealth() {
  const st = useLoad(async () => { const [d, k, m, w] = await Promise.all([api('/api/iot/devices').catch(() => ({ devices: [] })), api('/api/api-keys').catch(() => ({ keys: [] })), api('/api/integrations/pos/mapping').catch(() => ({ mapping: {} })), api('/api/webhooks').catch(() => ({ webhooks: [] }))]); return { devices: d.devices || [], keys: (k.keys || []).filter((x) => !x.revoked), mapping: m.mapping || {}, hooks: w.webhooks || [] }; });
  return <Loader state={st}>{({ devices, keys, mapping, hooks }) => {
    const recent = (d) => d.last_seen && Date.now() - Date.parse(String(d.last_seen).replace(' ', 'T') + 'Z') < 864e5;
    const rows = [['💳', t('POS / billing system'), t('Sync menu, sales and food prepared data.'), keys.some((k) => String(k.scopes).includes('pos'))],
      ['⚖', t('Smart scale (kitchen)'), t('Auto-capture prepared and leftover food weight.'), devices.some((d) => d.kind !== 'temperature' && recent(d))],
      ['🌡', t('Temperature sensor'), t('Track food storage temperature (cold chain).'), devices.some((d) => d.kind === 'temperature' && recent(d))],
      ['🔗', t('Webhooks'), t('Send events to your own system.'), hooks.length > 0]];
    const on = rows.filter((r) => r[3]).length;
    return <div className="ov-row2" style={{ gridTemplateColumns: '1.2fr 1fr' }}>
      <Card icon="🔌" title={t('Connected integrations')} sub={t('Manage and monitor your connected systems.')}>
        <div>{rows.map(([i, l, d, ok]) => <div key={l} className="alert-row"><span className="ar-ic"><Ic i={i} size={17} /></span><div><b>{l}</b><br /><small className="muted">{d}</small></div><span className={ok ? 'pill-ok' : 'pill-soon'}>{t(ok ? 'Connected' : 'Not connected')}</span></div>)}</div>
        {Object.keys(mapping).length > 0 && <p className="muted small">{t('{n} POS item names mapped.', { n: Object.keys(mapping).length })}</p>}</Card>
      <Card icon="📶" title={t('Integration health')}><Donut segments={[[t('Connected'), on, 'var(--brand)'], [t('Not connected'), rows.length - on, 'var(--faint)']]} center={`${on}/${rows.length}`} sub={t('connected')} />
        <p className="muted small">{t('A device counts as connected when it sent a reading in the last 24 hours.')}</p></Card>
    </div>; }}</Loader>;
}
function Import() {
  const [file, setFile] = useState(null);
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const [create, setCreate] = useState(false);
  async function run(commit) {
    if (!file) return toast(t('Choose a file first'), 'err');
    setBusy(true);
    const data = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(String(fr.result).split(',')[1]); fr.readAsDataURL(file); });
    const r = await act(() => api('/api/provider/import', { method: 'POST', body: { filename: file.name, data, commit, create_items: create } }), commit ? t('Imported') : null);
    setBusy(false); if (r) setRes(r);
  }
  return <Card title={t('Import past food logs')}>
    <p className="muted small">{t('Upload an Excel (.xlsx) or CSV file with columns: date, item, prepared, sold (and optionally wasted). Dates like 2025-03-14 or 14/03/2025 both work. More history = better forecasts.')}</p>
    <p className="small"><button type="button" className="as-link" onClick={sampleCsv}>⬇ {t('Download a blank template (CSV)')}</button></p>
    <div className="actions"><input type="file" accept=".csv,.xlsx,.xls,.txt" onChange={(e) => { setFile(e.target.files[0]); setRes(null); }} /><Check label={t('Create menu items that do not exist yet')} checked={create} onChange={(e) => setCreate(e.target.checked)} />
      <Btn busy={busy} onClick={() => run(false)}>{t('Check file')}</Btn>{res?.preview && res.rows > 0 && <Btn kind="primary" busy={busy} onClick={() => run(true)}>{t('Import {n} rows', { n: res.rows })}</Btn>}</div>
    {res && <>{res.saved !== undefined && <p className="form-msg ok">{t('{n} rows saved', { n: res.saved })}</p>}
      {res.new_items?.length > 0 && <p className="small">{t('New items')}: {res.new_items.join(', ')}</p>}
      {res.error_count > 0 && <p className="form-msg err">{t('{n} rows have problems', { n: res.error_count })}: {res.errors.slice(0, 8).map((e) => `${t('line')} ${e.line}: ${tr(e.error)}`).join(' · ')}</p>}
      {res.preview && <Table rows={res.preview} rowKey={(r, i) => i} cols={[{ label: t('Date'), key: 'log_date' }, { label: t('Item'), key: 'name' }, { label: t('Prepared'), num: true, key: 'prepared' }, { label: t('Sold'), num: true, key: 'sold' }, { label: t('Wasted'), num: true, key: 'wasted' }]} />}</>}
  </Card>;
}
function Iot() {
  const st = useLoad(async () => { const [d, i] = await Promise.all([api('/api/iot/devices'), api('/api/provider/items')]); return { ...d, items: i.items }; });
  const [sel, setSel] = useState(null);
  const rd = useLoad(() => (sel ? api(`/api/iot/devices/${sel}/readings?days=2`) : Promise.resolve(null)), [sel]);
  async function add(items) {
    const d = await ask({ title: t('Add a device'), submit: t('Add'), initial: { kind: 'temperature', name: '', item_id: '', min_c: 0, max_c: 5 },
      render: (v, set) => <><Grid cols={2}><Field label={t('Type')}><select value={v.kind} onChange={(e) => set('kind', e.target.value)}><option value="temperature">{t('Thermometer (fridge / hot box)')}</option><option value="scale">{t('Waste scale')}</option><option value="bin">{t('Smart bin')}</option></select></Field>
        <Field label={t('Name')}><input value={v.name} onChange={(e) => set('name', e.target.value)} placeholder={t('Walk-in fridge')} /></Field></Grid>
        {v.kind === 'temperature' ? <Grid cols={2}><Field label={t('Lowest allowed °C')}><input type="number" value={v.min_c} onChange={(e) => set('min_c', e.target.value)} /></Field><Field label={t('Highest allowed °C')}><input type="number" value={v.max_c} onChange={(e) => set('max_c', e.target.value)} /></Field></Grid>
          : <Field label={t('Menu item (weight is added to its waste when the item is counted in kg)')}><select value={v.item_id} onChange={(e) => set('item_id', e.target.value)}><option value="">—</option>{items.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.unit})</option>)}</select></Field>}</> });
    if (!d) return;
    const r = await act(() => api('/api/iot/devices', { method: 'POST', body: { kind: d.kind, name: d.name, item_id: d.item_id ? +d.item_id : undefined, min_c: d.kind === 'temperature' ? +d.min_c : undefined, max_c: d.kind === 'temperature' ? +d.max_c : undefined } }));
    if (r) { await ask({ title: t('Device key'), submit: t('Done'), text: t('Put this key in the device. It is shown only once.'), render: () => <><code className="secret">{r.device_key}</code> <Btn size="sm" onClick={() => copy(r.device_key)}>{t('Copy')}</Btn>
      <pre className="code small">{`POST ${r.endpoint || location.origin + '/api/iot/readings'}\nX-Device-Key: ${r.device_key}\n{"value": 4.2}`}</pre><p className="small muted">{t('An ESP32 example sketch is in docs/IOT.md.')}</p></> }); st.reload(); }
  }
  return <Loader state={st}>{({ devices, items }) => <>
    <Card title={t('Devices')} right={<Btn size="sm" kind="primary" onClick={() => add(items)}>+ {t('Add a device')}</Btn>}>
      <Table rows={devices} empty={t('No devices yet')} cols={[{ label: t('Device'), render: (d) => <><b>{d.name}</b><br /><small className="muted">{t(d.kind)}{d.item_name ? ' · ' + d.item_name : ''}{d.kind === 'temperature' ? ` · ${d.min_c ?? '–'}…${d.max_c ?? '–'} °C` : ''}</small></> },
        { label: t('Last reading'), render: (d) => (d.last_seen ? <>{fmt(d.last_value, 1)} {d.kind === 'temperature' ? '°C' : 'kg'}<br /><small className="muted">{when(d.last_seen)}</small></> : <small className="muted">{t('never')}</small>) },
        { label: '', render: (d) => <div className="actions"><Btn size="sm" onClick={() => setSel(d.id)}>{t('Chart')}</Btn><TrashBtn kind="iot_device" id={d.id} onDone={st.reload} /></div> }]} />
    </Card>
    {sel && <Card title={t('Readings · 48 hours')}><Loader state={rd}>{(r) => r && <LineChart labels={r.readings.map((x) => x.created_at.slice(11, 16))} series={[{ name: r.readings[0]?.unit || '', values: r.readings.map((x) => x.value) }]} />}</Loader></Card>}
  </>}</Loader>;
}
function Pos() {
  return <><Card title={t('Connect your billing / POS')}>
    <p>{t('Your POS can send each day\'s sales here. Sold quantities fill the daily food log automatically, so staff only enter what was prepared and wasted.')}</p>
    <ol className="small"><li>{t('Create an API key with “Send POS sales” in the API keys tab.')}</li><li>{t('Ask your POS provider (Petpooja, Posist, etc.) to send sales to this address, or use our sample script.')}</li><li>{t('Item names must match your menu items (or set a mapping).')}</li></ol>
    <pre className="code small">{`POST ${location.origin}/api/integrations/pos/sales\nX-API-Key: wl_xxxx\n{"date":"2025-03-14","items":[{"name":"Veg thali","sold":84},{"name":"Dal makhani","sold":40}]}`}</pre></Card>
    <PosMapping />
    <ApiKeys /></>;
}
// v1.08: when the POS calls an item differently ("VEG THALI REG"), map that name to a menu item
function PosMapping() {
  const st = useLoad(async () => { const [m, i] = await Promise.all([api('/api/integrations/pos/mapping'), api('/api/provider/items')]); return { rows: Object.entries(m.mapping).map(([name, id]) => ({ name, id })), items: i.items }; });
  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState(false);
  return <Loader state={st}>{({ rows: saved, items }) => { const list = rows ?? saved; const set = (i, patch) => setRows(list.map((r, k) => (k === i ? { ...r, ...patch } : r)));
    async function save() { setBusy(true); const mapping = Object.fromEntries(list.filter((r) => r.name.trim() && r.id).map((r) => [r.name.trim(), +r.id]));
      const ok = await act(() => api('/api/integrations/pos/mapping', { method: 'PATCH', body: { mapping } }), t('Saved')); setBusy(false); if (ok) { setRows(null); st.reload(); } }
    return <Card title={t('POS item names')}>
      <p className="muted small">{t('Sales whose name already matches a menu item need nothing here. Add a row only when your POS uses a different name.')}</p>
      {list.length ? <div className="pos-map">{list.map((r, i) => <div key={i} className="toolbar">
        <input value={r.name} placeholder={t('Name in the POS')} maxLength={80} onChange={(e) => set(i, { name: e.target.value })} aria-label={t('Name in the POS')} />
        <span aria-hidden="true">→</span>
        <select value={r.id || ''} onChange={(e) => set(i, { id: e.target.value })} aria-label={t('Menu item')}><option value="">{t('Choose a menu item')}</option>{items.map((it) => <option key={it.id} value={it.id}>{it.name}</option>)}</select>
        <Btn size="sm" onClick={() => setRows(list.filter((_, k) => k !== i))} aria-label={t('Remove')}>✕</Btn></div>)}</div> : <p className="muted small">{t('No names mapped yet.')}</p>}
      <div className="actions"><Btn size="sm" onClick={() => setRows([...list, { name: '', id: '' }])}>+ {t('Add a name')}</Btn>{rows && <Btn kind="primary" busy={busy} onClick={save}>{t('Save')}</Btn>}</div>
    </Card>; }}</Loader>;
}

/* ------------------------------------------------ billing and white-label */
function Billing({ ctx }) {
  const st = useLoad(() => api('/api/billing'));
  async function buy(p, keyId) {
    const o = await act(() => api('/api/billing/order', { method: 'POST', body: { plan: p.id, code: p.code } })); if (!o) return;
    await new Promise((res, rej) => { if (window.Razorpay) return res(); const s = document.createElement('script'); s.src = 'https://checkout.razorpay.com/v1/checkout.js'; s.onload = res; s.onerror = () => rej(new Error('Payment window could not load')); document.head.appendChild(s); }).catch((e) => toast(e.message, 'err'));
    if (!window.Razorpay) return;
    new window.Razorpay({ key: o.key_id || keyId, order_id: o.order_id, amount: o.amount, currency: o.currency, name: 'WasteLess AI', description: o.name, prefill: { name: ctx.user.name, email: ctx.user.email },
      handler: async (resp) => { if (await act(() => api('/api/billing/verify', { method: 'POST', body: resp }), t('Payment received — plan active'))) { st.reload(); ctx.reloadMe(); } } }).open();
  }
  const [btab, setBtab] = useState('overview');
  const [wl, setWl] = useState(() => { try { return JSON.parse(ctx.user.white_label || '{}'); } catch { return {}; } });
  return <Loader state={st}>{({ plans, current, key_id, subscriptions }) => { const cp = plans.find((p) => p.id === current); const last = subscriptions.find((x) => x.status === 'active');
    return <>
    <Grid cols={4}>
      <Kpi icon="👑" label={t('Current plan')} value={cp?.name || current || t('Free')} sub={<Badge s="active">{t('Active')}</Badge>} />
      <Kpi icon="💳" label={t('Monthly price')} value={cp?.amount ? `₹${fmt(cp.amount)}` : t('Free')} sub={t('set by the administrator')} />
      <Kpi icon="📅" label={t('Valid until')} value={last?.period_end || '—'} sub={last ? t('from your last payment') : t('no paid plan')} />
      <Kpi icon="🔌" tone={key_id ? '' : 'warn'} label={t('Online payment')} value={t(key_id ? 'Available' : 'Not set up')} sub={key_id ? t('Razorpay') : t('contact the admin')} />
    </Grid>
    <TabBar tabs={[['overview', `👑 ${t('Plan overview')}`], ['plans', `🚀 ${t('Upgrade plan')}`], ['history', `🧾 ${t('Billing history')}`]]} value={btab} onChange={setBtab} />
    {btab === 'overview' && <><div className="ov-row2" style={{ gridTemplateColumns: '1fr 1.4fr' }}>
      <Card icon="⭐" title={t('Plan features')} sub={t('What your current plan includes')}>
        {cp?.features?.length ? <ul className="task-list">{cp.features.map((f) => <li key={f} className="done-no"><Ic i="✔" size={16} /><span>{t(f)}</span></li>)}</ul> : <p className="muted small">{t('The administrator has not listed features for this plan.')}</p>}
        <Btn kind="primary" onClick={() => setBtab('plans')}>🚀 {t('Upgrade plan')}</Btn></Card>
      <Card icon="🧾" title={t('Billing history')} right={<button className="as-link small" onClick={() => setBtab('history')}>{t('View all')} →</button>}><Table rows={subscriptions.slice(0, 4)} empty={t('No payments yet')} cols={[{ label: t('Invoice'), render: (s2) => s2.invoice_no || `#${s2.id}` }, { label: t('Date'), render: (s2) => when(s2.created_at) }, { label: t('Amount'), num: true, render: (s2) => `${s2.currency} ${fmt(s2.amount)}` }, { label: t('Status'), render: (s2) => <Badge s={s2.status === 'active' ? 'active' : s2.status === 'created' ? 'pending' : 'expired'}>{t(s2.status === 'active' ? 'Paid' : s2.status)}</Badge> },
        { label: '', render: (s2) => (s2.status === 'active' ? <Btn size="sm" onClick={() => act(() => openFile(`/api/billing/invoices/${s2.id}/pdf`))}>⬇ {t('Download')}</Btn> : null) }]} /></Card>
    </div>
    <div className="chart-row3">
      <Card icon="💳" title={t('Payment method')}><StatList rows={[[t('Online payment'), key_id ? t('Razorpay') : t('Not set up')], [t('Who can pay'), t('Organisation managers')]]} />{!key_id && <p className="muted small">{t('Online payment is not set up yet — contact the admin.')}</p>}</Card>
      <UsageCard />
      <Card icon="🎧" title={t('Need help?')}><p className="muted small">{t('Questions about plans, invoices or GST? Write to the team.')}</p><a className="btn btn-primary" href="#helpdesk">💬 {t('Contact support')}</a></Card>
    </div></>}
    {btab === 'plans' && <Grid cols={3}>{plans.map((p) => <Card key={p.id} icon={p.id === current ? '👑' : '💳'} title={p.name} className={p.id === current ? 'plan on' : 'plan'}><b className="price">{p.amount ? `₹${fmt(p.amount)}` : t('Free')}</b>{p.amount ? <small> / {t('month')}</small> : null}
      {p.features && <ul className="small">{p.features.map((f) => <li key={f}>{t(f)}</li>)}</ul>}
      {p.amount ? <small className="muted">+ {t('GST')}</small> : null}
      {p.id === current ? <Badge s="active">{t('Current plan')}</Badge> : p.amount ? <PromoBuy plan={p} disabled={!key_id || ctx.user.org_role !== 'manager'} onPay={(code) => buy({ ...p, code }, key_id)} /> : null}</Card>)}</Grid>}
    {btab === 'plans' && !key_id && <p className="muted small">{t('Online payment is not set up yet — contact the admin.')}</p>}
    {['pro', 'enterprise'].includes(current) && <Card title={t('White-label')}><Grid cols={3}><Field label={t('Name shown to your team')}><input value={wl.name || ''} onChange={(e) => setWl({ ...wl, name: e.target.value })} /></Field>
      <Field label={t('Colour')}><input type="color" value={wl.color || '#1d6b3c'} onChange={(e) => setWl({ ...wl, color: e.target.value })} /></Field><div><Btn kind="primary" onClick={() => act(() => api('/api/org/white-label', { method: 'PATCH', body: wl }), t('Saved')).then(ctx.reloadMe)}>{t('Save')}</Btn></div></Grid></Card>}
    {btab === 'history' && <Card icon="🧾" title={t('Billing history')}><Table rows={subscriptions} empty={t('No payments yet')} cols={[{ label: t('Plan'), key: 'plan' }, { label: t('Amount'), num: true, render: (s) => `${s.currency} ${fmt(s.amount)}` }, { label: t('Status'), render: (s) => <Badge s={s.status === 'active' ? 'active' : s.status === 'created' ? 'pending' : 'expired'}>{t(s.status)}</Badge> }, { label: t('Valid until'), render: (s) => s.period_end || '—' }, { label: t('Date'), render: (s) => when(s.created_at) },
      { label: t('Invoice'), render: (s) => (s.status === 'active' ? <Btn size="sm" onClick={() => act(() => openFile(`/api/billing/invoices/${s.id}/pdf`))}>{s.invoice_no || t('GST invoice')}</Btn> : '—') }]} /></Card>}
    <QuickBar items={[{ icon: '❓', label: t('Help center'), href: '#help' }, { icon: '💬', label: t('Contact support'), href: '#support' }]} />
  </>; }}</Loader>;
}

/* ------------------------------------------------ help center */
export function Help() {
  const [qs, setQs] = useState('');
  const st = useLoad(() => api(`/api/help${qs ? '?q=' + encodeURIComponent(qs) : ''}`), [qs]);
  const [open, setOpen] = useState(null);
  const TOPICS = [['🚀', 'Getting started', 'start'], ['✎', 'Menu & food logs', 'log'], ['📈', 'AI forecasting', 'forecast'], ['🤝', 'Donations & pickup', 'pickup'], ['📦', 'Inventory & expiry', 'inventory'], ['📊', 'Reports & impact', 'report'], ['🔌', 'Integrations', 'import'], ['💳', 'Plan & billing', 'plan'], ['🔐', 'Account & security', 'password']];
  return <>
  <section className="help-hero"><h2>{t('How can we help you today?')}</h2><p className="muted">{t('Search guides, FAQs and troubleshooting tips.')}</p>
    <input type="search" className="help-search" placeholder={t('Search for help (e.g. “add menu item”, “download report”)')} value={qs} onChange={(e) => setQs(e.target.value)} aria-label={t('Search help')} /></section>
  <div className="topic-grid">{TOPICS.map(([i, l, q]) => <button key={l} type="button" className="topic" onClick={() => setQs(q)}><span><Ic i={i} size={22} /></span><b>{t(l)}</b></button>)}</div>
  <Grid cols={3}><Card icon="📚" className="span2" title={qs ? t('Results') : t('Popular articles')} right={qs && <Btn size="sm" onClick={() => setQs('')}>✕ {t('Clear')}</Btn>}>
    <Loader state={st}>{({ articles }) => articles.length ? <div className="help-list">{articles.map((a) => <details key={a.id} open={open === a.id} onToggle={(e) => e.target.open && setOpen(a.id)}><summary>{a.title}</summary><div className="help-body">{a.body.split('\n').map((p, i) => <p key={i}>{p}</p>)}</div></details>)}</div>
      : <Empty title={t('No articles found')} text={t('Ask the assistant (✦ button) — it knows how everything works.')} />}</Loader>
  </Card>
  <Card icon="🎧" title={t('Need more help?')}><p className="muted small">{t('Can’t find what you are looking for? Send a request to the WasteLess AI team.')}</p>
    <a className="btn btn-primary" href="#support">{t('Submit a support request')}</a>
    <p className="muted small">{t('Or ask the assistant with the ✦ button.')}</p>
    <StatList rows={[[t('What\'s new'), <a key="w" href="#" onClick={(e) => { e.preventDefault(); document.querySelector('.version-chip')?.click(); }}>{t('Open')}</a>], [t('API documentation'), <a key="a" href="/api-docs" target="_blank" rel="noopener">{t('Open')}</a>], [t('Privacy policy'), <a key="p" href="/#privacy" target="_blank" rel="noopener">{t('Open')}</a>]]} /></Card>
  </Grid></>;
}

/* ------------------------------------------------ NGO: donor offers */
function DonorOffers() {
  const st = useLoad(() => api('/api/ngo/donor-offers'), [], { live: ['notification'] });
  const claim = async (o) => { const r = await act(() => api(`/api/ngo/donor-offers/${o.id}/claim`, { method: 'POST' }), t('Claimed — the donor has been told')); if (r) { toast(`☎ ${r.phone} · ${r.address}`); st.reload(); } };
  async function collect(o) {
    const d = await ask({ title: t('Collect food'), submit: t('Confirm'), initial: { otp: '', meals_delivered: o.meals_estimate }, render: (v, set) => <><Field label={t('Handover code from the donor')}><input inputMode="numeric" maxLength={4} value={v.otp} onChange={(e) => set('otp', e.target.value)} /></Field>
      <Field label={t('Meals collected')}><input type="number" value={v.meals_delivered} onChange={(e) => set('meals_delivered', e.target.value)} /></Field></> });
    if (d && await act(() => api(`/api/ngo/donor-offers/${o.id}/collect`, { method: 'POST', body: { otp: d.otp, meals_delivered: +d.meals_delivered } }), t('Collected — thank you!'))) st.reload();
  }
  return <Loader state={st}>{({ open, mine }) => <>
    <Grid cols={4}>
      <Kpi icon="🎉" label={t('Offers near you')} value={fmt(open.length)} sub={t('open right now')} />
      <Kpi icon="🙋" label={t('Claimed by you')} value={fmt(mine.filter((o) => o.status === 'claimed').length)} sub={t('to collect')} />
      <Kpi icon="✅" label={t('Collected')} value={fmt(mine.filter((o) => o.status === 'collected').length)} sub={t('{n} meals', { n: fmt(mine.filter((o) => o.status === 'collected').reduce((a, o) => a + (o.meals_delivered || 0), 0)) })} />
      <Kpi icon="🍽" label={t('Meals offered near you')} value={fmt(open.reduce((a, o) => a + (o.meals_estimate || 0), 0))} sub={t('donor estimate')} />
    </Grid>
    <Card icon="🎉" title={t('Food offered by homes, weddings and events near you')}>
      <Table rows={open} empty={t('No offers near you right now')} cols={[{ label: t('Food'), render: (o) => <><b>{o.description}</b><br /><small className="muted">{t(o.event_type)} · ~{o.meals_estimate} {t('meals')} · {o.is_veg ? t('veg') : t('non-veg')}</small></> },
        { label: t('Where'), render: (o) => <>{o.address}{o.distance_km !== null ? <><br /><small className="muted">{fmt(o.distance_km, 1)} km</small></> : null}</> }, { label: t('Good until'), render: (o) => timeLeft(o.best_before) },
        { label: '', render: (o) => <Btn size="sm" kind="primary" onClick={() => claim(o)}>{t('I will collect')}</Btn> }]} />
    </Card>
    <Card icon="🙋" title={t('My donor pickups')}><Table rows={mine} empty={t('None yet')} cols={[{ label: t('Food'), render: (o) => <><b>{o.description}</b><br /><small className="muted">{o.name} · ☎ {o.phone} · {o.address}</small></> }, { label: t('Status'), render: (o) => <Badge s={o.status === 'collected' ? 'delivered' : o.status === 'claimed' ? 'accepted' : 'expired'}>{t(o.status)}</Badge> },
      { label: '', render: (o) => o.status === 'claimed' && <div className="actions"><Btn size="sm" kind="primary" onClick={() => collect(o)}>{t('Collected')}</Btn><Btn size="sm" onClick={() => act(() => api(`/api/ngo/donor-offers/${o.id}/release`, { method: 'POST' })).then(st.reload)}>{t('Cannot go')}</Btn></div> }]} /></Card>
  </>}</Loader>;
}

/* ------------------------------------------------ NGO: hotspots and fridges */
function Places({ ctx }) {
  const hs = useLoad(() => api('/api/ngo/hotspots'));
  const fr = useLoad(() => api('/api/fridges'));
  async function addHotspot() {
    let pos = {}; try { pos = await geolocate(); } catch { /* fill by hand */ }
    const d = await ask({ title: t('Mark a hunger hotspot'), submit: t('Save'), initial: { name: '', lat: pos.lat ?? '', lng: pos.lng ?? '', need_level: 3, people_est: '' },
      render: (v, set) => <><Field label={t('Place')}><input value={v.name} onChange={(e) => set('name', e.target.value)} placeholder={t('Railway station gate 2')} /></Field>
        <Grid cols={2}><Field label={t('Latitude')}><input value={v.lat} onChange={(e) => set('lat', e.target.value)} /></Field><Field label={t('Longitude')}><input value={v.lng} onChange={(e) => set('lng', e.target.value)} /></Field>
          <Field label={t('How great is the need (1–5)')}><input type="range" min="1" max="5" value={v.need_level} onChange={(e) => set('need_level', e.target.value)} /> {v.need_level}</Field><Field label={t('About how many people')}><input type="number" value={v.people_est} onChange={(e) => set('people_est', e.target.value)} /></Field></Grid></> });
    if (d && await act(() => api('/api/ngo/hotspots', { method: 'POST', body: { name: d.name, lat: +d.lat, lng: +d.lng, need_level: +d.need_level, people_est: d.people_est ? +d.people_est : undefined } }), t('Saved'))) hs.reload();
  }
  async function addFridge() {
    let pos = {}; try { pos = await geolocate(); } catch { /* fill by hand */ }
    const d = await ask({ title: t('Add a community fridge'), submit: t('Add'), initial: { name: '', address: '', lat: pos.lat ?? '', lng: pos.lng ?? '' }, render: (v, set) => <>{[['name', 'Name'], ['address', 'Address'], ['lat', 'Latitude'], ['lng', 'Longitude']].map(([k, l]) => <Field key={k} label={t(l)}><input value={v[k]} onChange={(e) => set(k, e.target.value)} /></Field>)}</> });
    if (d && await act(() => api('/api/fridges', { method: 'POST', body: { ...d, lat: +d.lat, lng: +d.lng } }), t('Added'))) fr.reload();
  }
  const setFill = async (f, fill) => { if (await act(() => api(`/api/fridges/${f.id}`, { method: 'PATCH', body: { fill_level: fill } }))) fr.reload(); };
  return <><Grid cols={3}>
    <Kpi icon="📌" label={t('Hunger hotspots')} value={fmt(hs.data?.hotspots?.length ?? 0)} sub={t('{n} active', { n: fmt(hs.data?.hotspots?.filter((h) => h.active).length ?? 0) })} />
    <Kpi icon="👥" label={t('People at hotspots')} value={fmt(hs.data?.hotspots?.reduce((a, h) => a + (h.people_est || 0), 0) ?? 0)} sub={t('your estimate')} />
    <Kpi icon="🧊" label={t('Community fridges')} value={fmt(fr.data?.fridges?.length ?? 0)} sub={t('{n} need food', { n: fmt(fr.data?.fridges?.filter((f) => f.fill_level <= 25).length ?? 0) })} />
  </Grid><Grid cols={2}>
    <Card icon="📌" title={t('Hunger hotspots')} right={ctx.user.org_role === 'manager' && <Btn size="sm" kind="primary" onClick={addHotspot}>+ {t('Add')}</Btn>}>
      <p className="muted small">{t('Places where people need food. Listings near your hotspots rank higher for you. Only your NGO and admins see them.')}</p>
      <Loader state={hs}>{({ hotspots }) => <Table rows={hotspots} empty={t('No hotspots yet')} cols={[{ label: t('Place'), render: (h) => <><b>{h.name}</b><br /><small className="muted">{h.lat.toFixed(4)}, {h.lng.toFixed(4)}</small></> }, { label: t('Need'), render: (h) => '●'.repeat(h.need_level) + '○'.repeat(5 - h.need_level) }, { label: t('People'), num: true, render: (h) => fmt(h.people_est) },
        { label: '', render: (h) => ctx.user.org_role === 'manager' && <div className="actions"><Btn size="sm" onClick={() => act(() => api(`/api/ngo/hotspots/${h.id}`, { method: 'PATCH', body: { active: !h.active } })).then(hs.reload)}>{t(h.active ? 'Pause' : 'Activate')}</Btn><TrashBtn kind="hotspot" id={h.id} onDone={hs.reload} /></div> }]} />}</Loader>
    </Card>
    <Card icon="🧊" title={t('Community fridges')} right={ctx.user.org_role === 'manager' && <Btn size="sm" kind="primary" onClick={addFridge}>+ {t('Add')}</Btn>}>
      <Loader state={fr}>{({ fridges }) => <Table rows={fridges} empty={t('No fridges yet')} cols={[{ label: t('Fridge'), render: (f) => <><b>{f.name}</b><br /><small className="muted">{f.address || ''}</small></> }, { label: t('Fill'), render: (f) => <><ScoreBar value={f.fill_level} /><small className="muted">{t(f.status.replace(/_/g, ' '))} · {when(f.updated_at)}</small></> },
        { label: '', render: (f) => <div className="actions"><select value="" aria-label={t('Update fill level')} onChange={(e) => e.target.value !== '' && setFill(f, +e.target.value)}><option value="">{t('Update')}</option>{[0, 25, 50, 75, 100].map((x) => <option key={x} value={x}>{x}%</option>)}</select>
          {ctx.user.org_role === 'manager' && f.host_org_id === ctx.user.org_id && <TrashBtn kind="fridge" id={f.id} onDone={fr.reload} />}</div> }]} />}</Loader>
    </Card>
  </Grid></>;
}

/* ------------------------------------------------ NGO: route plan for several pickups */
function RoutePlan() {
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const plan = async (useGps) => { setBusy(true); let start; if (useGps) { try { start = await geolocate(); } catch (e) { toast(e.message, 'err'); } } let r = null, err = null; try { r = await api('/api/ngo/route-plan', { method: 'POST', body: start ? { start } : {} }); } catch (e) { err = e.message; } setBusy(false); setRes(r || { error: err }); };
  useEffect(() => { plan(false); }, []); // eslint-disable-line
  return <Card icon="🧭" title={t('Best route for today\'s pickups')} right={<div className="actions"><Btn size="sm" busy={busy} onClick={() => plan(true)}>📍 {t('From where I am')}</Btn>{res?.maps_url && <a className="btn btn-primary btn-sm" href={res.maps_url} target="_blank" rel="noopener">{t('Open in Google Maps')}</a>}</div>}>
    {!res ? <span className="spinner" /> : res.error ? <Empty icon="📍" title={t('Route cannot be planned yet')} text={tr(res.error)} action={<div className="actions"><a className="btn btn-primary btn-sm" href="#profile">{t('Open profile')}</a><Btn size="sm" onClick={() => plan(true)}>📍 {t('Use where I am now')}</Btn></div>} /> : !res.stops.length ? <Empty title={t('No accepted pickups with a location')} /> : <>
      <Grid cols={3}><Kpi icon="📍" label={t('Stops')} value={res.stops.length} /><Kpi icon="🛣" label={t('Distance')} value={`${fmt(res.km, 1)} km`} /><Kpi icon="⏱" label={t('Time')} value={`${fmt(res.eta_min)} min`} sub={t('including 5 min per stop')} /></Grid>
      <ol className="route-list">{res.stops.map((s) => <li key={s.org_id} className={s.late ? 'late' : ''}><b>{s.name}</b> <small className="muted">{s.address || ''} · {fmt(s.leg_km, 1)} km · {t('arrive about {t}', { t: when(s.arrive_at) })}</small>{s.late && <Badge s="high">{t('after best-before!')}</Badge>}
        <div className="small">{s.requests.map((r) => r.title).join(', ')}</div></li>)}</ol>
      <p className="muted small">{tr(res.note)}</p></>}
  </Card>;
}

/* ------------------------------------------------ NGO: volunteer logins, hours, certificates */
function VolunteerHours({ ctx }) {
  const st = useLoad(() => api('/api/ngo/volunteers'));
  const [sel, setSel] = useState(null);
  const hrs = useLoad(() => (sel ? api(`/api/ngo/volunteers/${sel}/hours`) : Promise.resolve(null)), [sel]);
  async function login(v) {
    const d = await ask({ title: t('Create a login for {n}', { n: v.name }), submit: t('Create'), initial: { email: v.email || '', password: '' }, render: (x, set) => <><Field label={t('Email')}><input type="email" autoComplete="off" value={x.email} onChange={(e) => set('email', e.target.value)} /></Field>
      <Field label={t('Temporary password')} hint={t('8+ characters with letters and numbers')}><PwInput autoComplete="new-password" value={x.password} onChange={(e) => set('password', e.target.value)} /></Field><p className="muted small">{t('Volunteers see only their own tasks, can share live location and mark pickups done.')}</p></> });
    if (d) { const r = await act(() => api(`/api/ngo/volunteers/${v.id}/account`, { method: 'POST', body: d })); if (r) { toast(tr(r.message)); st.reload(); } }
  }
  async function details(v) {
    const d = await ask({ title: v.name, submit: t('Save'), initial: { availability: v.availability || '', affiliation: v.affiliation || '', vehicle: v.vehicle || '' }, render: (x, set) => <><Field label={t('When available')}><input value={x.availability} onChange={(e) => set('availability', e.target.value)} placeholder={t('Weekdays after 6 pm, Sundays')} /></Field>
      <Field label={t('Programme')}><select value={x.affiliation} onChange={(e) => set('affiliation', e.target.value)}><option value="">—</option><option value="nss">NSS</option><option value="ncc">NCC</option><option value="college">{t('College')}</option><option value="corporate">{t('Corporate volunteering')}</option><option value="individual">{t('Individual')}</option></select></Field>
      <Field label={t('Vehicle')}><input value={x.vehicle} onChange={(e) => set('vehicle', e.target.value)} /></Field></> });
    if (d && await act(() => api(`/api/ngo/volunteers/${v.id}/details`, { method: 'PATCH', body: d }), t('Saved'))) st.reload();
  }
  async function addHours(id) {
    const d = await ask({ title: t('Add hours'), submit: t('Add'), initial: { work_date: new Date().toISOString().slice(0, 10), hours: 2, note: '' }, render: (x, set) => <Grid cols={3}><Field label={t('Date')}><input type="date" value={x.work_date} onChange={(e) => set('work_date', e.target.value)} /></Field><Field label={t('Hours')}><input type="number" step="0.25" value={x.hours} onChange={(e) => set('hours', e.target.value)} /></Field><Field label={t('Note')}><input value={x.note} onChange={(e) => set('note', e.target.value)} /></Field></Grid> });
    if (d && await act(() => api(`/api/ngo/volunteers/${id}/hours`, { method: 'POST', body: { ...d, hours: +d.hours } }), t('Saved'))) hrs.reload();
  }
  return <Loader state={st}>{({ volunteers }) => <>
    <Grid cols={3}>
      <Kpi icon="🙋" label={t('Volunteers')} value={fmt(volunteers.length)} sub={t('{n} with a login', { n: volunteers.filter((v) => v.user_id).length })} />
      <Kpi icon="🚚" label={t('Deliveries')} value={fmt(volunteers.reduce((a, v) => a + (v.deliveries || 0), 0))} sub={t('by all volunteers')} />
      <Kpi icon="🎓" label={t('NSS / NCC volunteers')} value={fmt(volunteers.filter((v) => ['nss', 'ncc'].includes(v.affiliation)).length)} sub={t('can download a certificate')} />
    </Grid>
    <Card icon="⏱" title={t('Volunteers, hours and certificates')}><p className="muted small">{t('Hours are logged automatically from pickup to delivery. NSS / NCC students can download a verified certificate.')}</p>
      <Table rows={volunteers} empty={t('Add volunteers in the Volunteers page first')} cols={[{ label: t('Volunteer'), render: (v) => <><b>{v.name}</b> {v.affiliation && <Badge s="accepted">{v.affiliation.toUpperCase()}</Badge>}<br /><small className="muted">{v.availability || ''}</small></> },
        { label: t('Deliveries'), num: true, key: 'deliveries' }, { label: t('Login'), render: (v) => (v.user_id ? <Badge s="active">{t('yes')}</Badge> : ctx.user.org_role === 'manager' ? <Btn size="sm" onClick={() => login(v)}>{t('Create login')}</Btn> : '—') },
        { label: '', render: (v) => <div className="actions"><Btn size="sm" onClick={() => setSel(v.id)}>{t('Hours')}</Btn>{ctx.user.org_role === 'manager' && <Btn size="sm" onClick={() => details(v)}>{t('Details')}</Btn>}<Btn size="sm" onClick={() => act(() => openFile(`/api/ngo/volunteers/${v.id}/certificate`))}>{t('Certificate')}</Btn></div> }]} /></Card>
    {sel && <Loader state={hrs}>{(h) => h && <Card title={t('{n} — {h} hours', { n: h.volunteer.name, h: fmt(h.total, 1) })} right={<div className="actions">{ctx.user.org_role === 'manager' && <Btn size="sm" kind="primary" onClick={() => addHours(sel)}>+ {t('Add hours')}</Btn>}<Btn size="sm" onClick={() => setSel(null)}>✕</Btn></div>}>
      <Table rows={h.hours} empty={t('No hours yet')} cols={[{ label: t('Date'), render: (x) => day(x.work_date) }, { label: t('Hours'), num: true, key: 'hours' }, { label: t('Note'), render: (x) => x.note || '' }, { label: '', render: (x) => !x.request_id && ctx.user.org_role === 'manager' && <TrashBtn kind="volunteer_hours" id={x.id} onDone={hrs.reload} /> }]} /></Card>}</Loader>}
  </>}</Loader>;
}

/* ------------------------------------------------ volunteer's own panel */
function VolunteerHome({ ctx }) {
  const st = useLoad(() => api('/api/volunteer/me'), [], { live: ['notification'] });
  const [sharing, setSharing] = useState(null);
  useEffect(() => {
    if (!sharing || !navigator.geolocation) return undefined;
    const id = navigator.geolocation.watchPosition((p) => api(`/api/ngo/requests/${sharing}/location`, { method: 'POST', body: { lat: p.coords.latitude, lng: p.coords.longitude } }).catch(() => {}), () => {}, { enableHighAccuracy: true, maximumAge: 15000 });
    return () => navigator.geolocation.clearWatch(id);
  }, [sharing]);
  async function step(task, action) {
    let body = { action };
    if (action === 'picked_up') {
      const d = await ask({ title: t('Pickup'), submit: t('Confirm'), initial: { otp: '', condition_ok: true, packaging_ok: true, temperature_ok: true }, render: (v, set) => <><Field label={t('Handover code from the kitchen')}><input inputMode="numeric" maxLength={4} value={v.otp} onChange={(e) => set('otp', e.target.value)} /></Field>
        <div className="check-grid"><Check label={t('Looks, smells fine')} checked={v.condition_ok} onChange={(e) => set('condition_ok', e.target.checked)} /><Check label={t('Packed & covered')} checked={v.packaging_ok} onChange={(e) => set('packaging_ok', e.target.checked)} /><Check label={t('Hot / cold as needed')} checked={v.temperature_ok} onChange={(e) => set('temperature_ok', e.target.checked)} /></div></> });
      if (!d) return; body = { ...body, ...d, otp: d.otp || undefined };
    }
    if (action === 'delivered') {
      const d = await deliveryDialog(task.meals_estimate); if (!d) return; body = { ...body, ...d };
    }
    if (await act(() => api(`/api/volunteer/requests/${task.id}`, { method: 'PATCH', body }), t('Saved'))) { if (action === 'delivered') setSharing(null); st.reload(); }
  }
  return <Loader state={st}>{({ volunteer, org, hours, tasks, done }) => <>
    <Grid cols={3}><Kpi icon="🏢" label={t('Your NGO')} value={org} /><Kpi icon="⏱" label={t('Hours given')} value={fmt(hours, 1)} /><Kpi icon="🚚" label={t('Deliveries')} value={done.length} /></Grid>
    <Card icon="📋" title={t('My tasks')}>{tasks.length ? tasks.map((x) => <div key={x.id} className="task-card"><b>{x.title}</b> · ~{x.meals_estimate} {t('meals')} · {timeLeft(x.best_before)}<br /><small className="muted">{x.provider_name} · {x.address} {x.provider_phone ? '· ☎ ' + x.provider_phone : ''}</small>
      <div className="actions">{x.lat && <a className="btn btn-ghost btn-sm" href={`https://www.google.com/maps/dir/?api=1&destination=${x.lat},${x.lng}`} target="_blank" rel="noopener">{t('Directions')}</a>}
        <Btn size="sm" onClick={() => setSharing(sharing === x.id ? null : x.id)}>{sharing === x.id ? t('Stop sharing location') : t('Share live location')}</Btn>
        {x.status === 'accepted' && <Btn size="sm" kind="primary" onClick={() => step(x, 'picked_up')}>{t('Picked up')}</Btn>}{x.status === 'picked_up' && <Btn size="sm" kind="primary" onClick={() => step(x, 'delivered')}>{t('Delivered')}</Btn>}</div></div>) : <Empty title={t('No tasks right now')} text={t('Your NGO will assign pickups to you.')} />}</Card>
    <Card title={t('Availability')}><Field label={t('When can you help?')}><input defaultValue={volunteer.availability || ''} onBlur={(e) => act(() => api('/api/volunteer/me', { method: 'PATCH', body: { availability: e.target.value } }), t('Saved'))} /></Field>
      <Btn onClick={() => act(() => openFile(`/api/ngo/volunteers/${volunteer.id}/certificate`))}>{t('Download my certificate')}</Btn></Card>
    <Card title={t('Done')}><Table rows={done} cols={[{ label: t('Food'), key: 'title' }, { label: t('Meals'), num: true, key: 'meals_delivered' }, { label: t('When'), render: (d) => when(d.delivered_at) }]} /></Card>
  </>}</Loader>;
}

// Delivery dialog with photo + GPS proof, beneficiary rating and thank-you note (shared with the NGO pickups page)
export async function deliveryDialog(meals, groups) {
  let gps = null; geolocate().then((g) => { gps = g; }).catch(() => {});
  const d = await ask({ title: t('Confirm delivery'), submit: t('Confirm'), wide: true, initial: { meals_delivered: meals, place: '', group_type: 'shelter', people_served: '', photo: null, beneficiary_rating: 0, thanks_note: '' },
    validate: (v) => (!v.place || v.place.length < 2 ? t('Where was it distributed?') : v.people_served === '' ? t('People served') : null),
    render: (v, set) => <><Grid cols={2}><Field label={t('How many meals reached people?')}><input type="number" min="0" value={v.meals_delivered} onChange={(e) => set('meals_delivered', e.target.value)} /></Field>
      <Field label={t('Where was it distributed?')}><input maxLength={120} placeholder={t('Night shelter, Sector 12')} value={v.place} onChange={(e) => set('place', e.target.value)} /></Field>
      <Field label={t('Group')}><select value={v.group_type} onChange={(e) => set('group_type', e.target.value)}>{Object.entries(groups || { shelter: 'Shelter', slum: 'Slum / basti', old_age_home: 'Old-age home', orphanage: 'Orphanage', street: 'Street / homeless', hospital: 'Hospital', other: 'Other' }).map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></Field>
      <Field label={t('People served')}><input type="number" min="0" value={v.people_served} onChange={(e) => set('people_served', e.target.value)} /></Field></Grid>
      <Field label={t('Photo of the handover (proof)')}><input type="file" accept="image/*" capture="environment" onChange={(e) => { const f = e.target.files[0]; if (!f) return; const fr = new FileReader(); fr.onload = () => set('photo', fr.result); fr.readAsDataURL(f); }} /></Field>
      {v.photo && <img className="st-thumb" src={v.photo} alt="" />}
      <Field label={t('How happy were the people? (optional)')}><div className="rating-pick">{[1, 2, 3, 4, 5].map((n) => <button type="button" key={n} className={n <= v.beneficiary_rating ? 'on' : ''} onClick={() => set('beneficiary_rating', n)}>★</button>)}</div></Field>
      <Field label={t('A thank-you message for the kitchen (optional)')}><input maxLength={300} value={v.thanks_note} onChange={(e) => set('thanks_note', e.target.value)} placeholder={t('The children loved the kheer!')} /></Field></> });
  if (!d) return null;
  return { meals_delivered: +d.meals_delivered, place: d.place, group_type: d.group_type, people_served: +d.people_served, photo: d.photo || undefined, lat: gps?.lat, lng: gps?.lng, beneficiary_rating: d.beneficiary_rating || undefined, thanks_note: d.thanks_note || undefined };
}

export const v102ProviderPages = { group: 'Grow & connect', pages: [
  { key: 'insights', title: 'AI insights & what-if', icon: '💡', Comp: Insights },
  { key: 'impact2', title: 'Badges & impact', icon: '🏆', Comp: ImpactBadges },
  { key: 'rsvp', title: 'Mess RSVP', icon: '🙋', Comp: Rsvp, manager: true, flag: 'hostel' },
  { key: 'recalls', title: 'Recalls & tracing', icon: '⚠', Comp: Recalls, manager: true },
  { key: 'stories', title: 'Share a story', icon: '✍', Comp: Stories },
  { key: 'containers', title: 'Containers', icon: '📦', Comp: Containers, flag: 'containers' },
  { key: 'receipts', title: 'Receipts', icon: '🧾', Comp: Receipts, flag: 'receipts' },
  { key: 'integrations', title: 'Integrations', icon: '🔌', Comp: OrgIntegrations, manager: true },
  { key: 'billing', title: 'Plan & billing', icon: '💳', Comp: Billing, manager: true, flag: 'billing' },
  { key: 'help', title: 'Help center', icon: '❓', Comp: Help },
] };
export const v102NgoPages = { group: 'Reach more people', pages: [
  { key: 'donors', title: 'Donor offers', icon: '🎉', Comp: DonorOffers, flag: 'donors' },
  { key: 'recalls', title: 'Food recalls', icon: '⚠', Comp: NgoRecalls },
  { key: 'stories', title: 'Share a story', icon: '✍', Comp: Stories },
  { key: 'route', title: 'Route plan', icon: '🧭', Comp: RoutePlan },
  { key: 'places', title: 'Hotspots & fridges', icon: '📌', Comp: Places },
  { key: 'volhours', title: 'Volunteer hours', icon: '⏱', Comp: VolunteerHours },
  { key: 'impact2', title: 'Badges & impact', icon: '🏆', Comp: ImpactBadges },
  { key: 'receipts', title: 'Receipts', icon: '🧾', Comp: Receipts, flag: 'receipts' },
  { key: 'containers', title: 'Containers', icon: '📦', Comp: Containers, flag: 'containers' },
  { key: 'integrations', title: 'Integrations', icon: '🔌', Comp: OrgIntegrations, manager: true },
  { key: 'billing', title: 'Plan & billing', icon: '💳', Comp: Billing, manager: true, flag: 'billing' },
  { key: 'help', title: 'Help center', icon: '❓', Comp: Help },
] };
export const volunteerPages = { group: 'Volunteer', pages: [{ key: 'home', title: 'My tasks', icon: '🚴', Comp: VolunteerHome }, { key: 'help', title: 'Help center', icon: '❓', Comp: Help }] };
void Check; void download; void BarChart;
