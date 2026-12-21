import { useState } from 'react';
import { api } from '../../lib/api.js';
import { t, fmt, pct, when, shortDate } from '../../lib/i18n.js';
import { useLoad, useRecheck, Loader, Card, Kpi, Badge, Table, Empty, Btn, Grid, Toolbar, Field, Check, FormMsg, useForm, act, toast, LineChart, BarChart, SumStrip, tallyItems } from '../../ui/kit.jsx';

const MODEL_NAMES = { ma7: '7-day average (baseline)', naive7: 'Same day last week (baseline)', linear_central: 'Linear model · centralized', linear_fl: 'Linear model · federated (FedAvg)', gbm: 'Gradient boosting', random_forest: 'Random forest' };

function RoundsChart({ h }) {
  if (!h?.length) return null;
  return <><h3 className="sub-h">{t("Federated rounds — validation error falls as clients' updates are averaged")}</h3>
    <LineChart height={200} yFmt={(v) => fmt(v, 1)} labels={h.map((r) => 'R' + r.round)} series={[{ name: t('Validation MAE (units)'), values: h.map((r) => r.val_mae) }]} /></>;
}

function Models() {
  const st = useLoad(async () => { const [m, d, ai] = await Promise.all([api('/api/ml/models'), api('/api/ml/data-stats'), api('/api/ml/ai-status').catch(() => null)]); return { ...m, providers: d.providers, ai }; });
  useRecheck(st, !!st.data?.ai?.ai?.starting);
  const [rounds, setRounds] = useState(30);
  const [hist, setHist] = useState(null);
  const [cmp, setCmp] = useState(null);
  const [busy, setBusy] = useState(null);
  async function train(mode) {
    setBusy(mode); const r = await act(() => api('/api/ml/train', { method: 'POST', body: { mode, rounds: +rounds || 30 } }));
    setBusy(null); if (r) { toast(t('Model {v} trained — MAE {m}', { v: r.version, m: fmt(r.metrics.mae, 2) })); setHist(r.history); st.reload(); }
  }
  async function compare() { setBusy('cmp'); const r = await act(() => api(`/api/ml/compare?rounds=${+rounds || 30}`)); setBusy(null); if (r) setCmp(r.comparison || 'none'); }
  return <Loader state={st}>{({ models, active, providers, ai }) => {
    const m = active?.metrics;
    const better = m ? (1 - m.mae / m.baseline_ma7_mae) * 100 : null;
    return <>
      <Grid cols={3}>
        <Kpi icon="🐍" tone={ai?.ai?.ok ? '' : 'warn'} label={t('Python AI service')} value={ai?.ai?.ok ? t('Running') : ai?.ai?.starting ? t('Starting…') : t('Offline')} sub={ai?.ai?.ok ? 'Starlette · scikit-learn · pandas' : ai?.ai?.starting ? t('the first start can take a minute') : t('built-in JavaScript model in use')} />
        <Kpi icon="🌦" label={t('Weather data')} value={ai?.weather?.cells ? t('{n} area(s)', { n: ai.weather.cells }) : '—'} sub={ai?.weather?.last ? t('updated {when}', { when: when(ai.weather.last) }) : t('no data yet (needs internet)')} />
        <Kpi icon="📅" label={t('Holidays in calendar')} value={ai?.holidays ?? 0} sub={<a href="#holidays">{t('Holiday calendar')}</a>} />
      </Grid>
      <Card title={<>{t('Active forecasting model')} {active && <Badge s={active.mode} />}</>} right={<Btn size="sm" onClick={() => act(async () => { await api('/api/ml/weather/refresh', { method: 'POST' }); st.reload(); }, t('Weather refreshed'))}>🌦 {t('Refresh weather')}</Btn>}>
        {active ? <><div className="model-card">
          {[[t('Version'), active.version], [t('Mean absolute error'), `${fmt(m.mae, 2)} ${t('units')}`, better !== null ? <span className="better">{better >= 0 ? '▼' : '▲'} {t('{n}% vs 7-day average', { n: fmt(Math.abs(better), 1) })}</span> : null],
            ['MAPE', m.mape === null ? '—' : `${fmt(m.mape, 1)}%`], [t('Baseline: 7-day average'), fmt(m.baseline_ma7_mae, 2)], [t('Baseline: same day last week'), fmt(m.baseline_naive_mae, 2)],
            [t('Clients · training rows'), `${m.clients} · ${fmt(m.train_samples)}`], [t('Trained by'), m.engine === 'python' ? 'Python (numpy FedAvg)' : 'JavaScript']].map(([l, v, n], i) => <div key={i}><small>{l}</small><b>{v}</b>{n}</div>)}
        </div><p className="muted small">{t("Errors are measured on each kitchen's most recent 14 days, which the model never saw during training.")}</p></>
          : <Empty title={t('No model yet')} text={t('Train the first model once providers have about three weeks of daily logs.')} />}
      </Card>
      <Grid cols={2}>
        <Card title={t('Train a new model')}>
          <p className="muted small">{t('Federated learning: each provider’s records train a separate model and only the weights are averaged (FedAvg). This runs on the WasteLess server, which also stores the logs. Centralized training pools all rows — use it as the comparison baseline.')}</p>
          <div className="form cols"><Field label={t('Federated rounds')}><input type="number" min="1" max="100" value={rounds} onChange={(e) => setRounds(e.target.value)} /></Field>
            <Btn kind="primary" busy={busy === 'federated'} onClick={() => train('federated')}>{t('Train federated')}</Btn><Btn busy={busy === 'centralized'} onClick={() => train('centralized')}>{t('Train centralized')}</Btn></div>
          <RoundsChart h={hist} />
        </Card>
        <Card title={t('Federated vs centralized')} right={<Btn size="sm" busy={busy === 'cmp'} onClick={compare}>{t('Run comparison')}</Btn>}>
          {!cmp ? <p className="muted small">{t('Trains both on the same split (nothing is saved) and compares test error.')}</p> : cmp === 'none' ? <Empty title={t('Not enough data yet')} /> : <>
            <Table rowKey={(r) => r.k} cols={[{ label: t('Metric'), key: 'k' }, { label: t('Centralized'), key: 'c', num: true }, { label: t('Federated'), key: 'f', num: true }]} rows={[
              { k: t('MAE (units)'), c: fmt(cmp.centralized.mae, 2), f: fmt(cmp.federated.mae, 2) }, { k: 'MAPE', c: `${fmt(cmp.centralized.mape, 1)}%`, f: `${fmt(cmp.federated.mape, 1)}%` },
              { k: t('Baseline MAE (7-day avg)'), c: fmt(cmp.centralized.baseline_ma7_mae, 2), f: fmt(cmp.federated.baseline_ma7_mae, 2) }, { k: t('Raw data shared'), c: t('All rows'), f: t('None — weights only') }]} />
            <p className="muted small">{t('{n} clients. The federated model reaches {p}% of the centralized accuracy without pooling data.', { n: cmp.clients, p: fmt((cmp.centralized.mae / cmp.federated.mae) * 100, 0) })}</p>
            <RoundsChart h={cmp.fl_history} /></>}
        </Card>
      </Grid>
      <Card title={t('Training history')}>
        <Table cols={[{ label: t('Version'), render: (x) => <b>{x.version}</b> }, { label: t('Mode'), render: (x) => <Badge s={x.mode} /> }, { label: 'MAE', num: true, render: (x) => fmt(x.metrics.mae, 2) },
          { label: 'MAPE', num: true, render: (x) => (x.metrics.mape === null ? '—' : `${fmt(x.metrics.mape, 1)}%`) }, { label: t('Baseline MAE'), num: true, render: (x) => fmt(x.metrics.baseline_ma7_mae, 2) },
          { label: t('Clients'), num: true, render: (x) => x.metrics.clients }, { label: t('Engine'), render: (x) => (x.metrics.engine === 'python' ? 'Python' : 'JS') }, { label: t('Trained'), render: (x) => when(x.created_at) },
          { label: '', render: (x) => <div className="actions">{x.is_active ? <Badge s="active" /> : <Btn size="sm" onClick={() => act(async () => { await api(`/api/ml/activate/${x.id}`, { method: 'POST' }); st.reload(); }, t('Model activated and forecasts refreshed'))}>{t('Activate')}</Btn>}
            {x.mode === 'federated' && <Btn size="sm" onClick={async () => { const r = await act(() => api(`/api/ml/rounds/${x.id}`)); if (r) setHist(r.rounds.map((y) => ({ round: y.round_no, train_loss: y.train_loss, val_mae: y.val_mae }))); }}>{t('Rounds')}</Btn>}</div> }]} rows={models} empty={t('No models trained yet')} />
      </Card>
      <Card title={t('Training data per provider (federated clients)')}>
        <Table cols={[{ label: t('Provider'), render: (p) => <><b>{p.name}</b><br /><small className="muted">{p.city || ''}</small></> }, { label: t('Daily rows'), key: 'rows', num: true }, { label: t('From'), key: 'first' }, { label: t('To'), key: 'last' },
          { label: t('Waste rate'), num: true, render: (p) => (p.prepared ? pct(p.wasted / p.prepared) : '—') }]} rows={providers} empty={t('No providers yet')} />
      </Card>
    </>;
  }}</Loader>;
}

function Backtest() {
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  async function run() { setBusy(true); setErr(null); try { setRes(await api('/api/ml/backtest', { method: 'POST' })); } catch (e) { setErr(e.message); } setBusy(false); }
  const best = res?.results?.[0];
  return <>
    <Card title={t('Backtesting & model comparison')} right={<Btn kind="primary" busy={busy} onClick={run}>{t('Run backtest')}</Btn>}>
      <p className="muted small">{t('Rolling-origin backtest: the models are trained on the past and tested on the following 7 days, several times, using every kitchen\'s real logs. Lower error is better. Coverage shows how often the real demand fell inside the 80% range.')}</p>
      {err && <div className="alert high"><span className="ai">⚠</span><div>{err}</div></div>}
      {busy && <p className="muted">{t('Training and testing 6 models — this can take a minute…')}</p>}
      {res && (res.results.length ? <>
        <SumStrip items={[[t('Best model'), t(MODEL_NAMES[best.model] || best.model)], ['MAE', fmt(best.mae, 2)], [t('Models tested'), res.results.length]]} />
        <Table rowKey={(r) => r.model} cols={[{ label: t('Model'), render: (r) => <><b>{t(MODEL_NAMES[r.model] || r.model)}</b>{r.model === best.model && <> <Badge s="active">{t('best')}</Badge></>}</> },
          { label: 'MAE', num: true, render: (r) => fmt(r.mae, 2) }, { label: 'MAPE', num: true, render: (r) => (r.mape === null ? '—' : `${fmt(r.mape, 1)}%`) },
          { label: t('80% range coverage'), num: true, render: (r) => (r.interval_coverage === null || r.interval_coverage === undefined ? '—' : pct(r.interval_coverage)) }, { label: t('Test points'), key: 'n', num: true }]} rows={res.results} />
        <BarChart labels={res.results.map((r) => r.model)} values={res.results.map((r) => +r.mae.toFixed(2))} name="MAE" yFmt={(v) => fmt(v, 1)} />
        <p className="muted small">{t('{f} folds × {h} days. The live system uses the federated linear model because only it can be trained without pooling kitchens\' data; the others are shown for comparison.', { f: res.folds, h: res.horizon_days })}</p>
      </> : <Empty title={t('Not enough data yet')} text={t('Backtesting needs about five weeks of daily logs.')} />)}
    </Card>
  </>;
}

function Quality() {
  const st = useLoad(() => api('/api/ml/quality'));
  return <Loader state={st}>{({ providers }) => <Card title={t('Training data quality')} right={<span className="muted small">{t('checked before every training run')}</span>}>
    <SumStrip items={(() => { const q = providers.map((p) => p.quality).filter((x) => x !== null && x !== undefined); const avg = q.length ? Math.round(q.reduce((a, x) => a + x, 0) / q.length) : null; return [[t('Kitchens checked'), providers.length], [t('Average quality'), avg === null ? '—' : `${avg}/100`], [t('Below 70'), q.filter((x) => x < 70).length, q.some((x) => x < 70) ? 'warn' : '']]; })()} />
    <p className="muted small">{t("Missing days and unusual values make forecasts worse. Outliers are days where sales are more than 3 standard deviations from that item's average.")}</p>
    <Table cols={[{ label: t('Provider'), render: (p) => <b>{p.name}</b> }, { label: t('Items'), key: 'items', num: true }, { label: t('Daily rows'), key: 'rows', num: true }, { label: t('Missing days'), key: 'missing_days', num: true },
      { label: t('Outliers'), key: 'outliers', num: true }, { label: t('Days with >30% waste'), key: 'heavy_waste_days', num: true }, { label: t('Waste without reason'), key: 'waste_without_reason', num: true },
      { label: t('Quality score'), render: (p) => (p.quality === null ? '—' : <Badge s={p.quality >= 90 ? 'low' : p.quality >= 70 ? 'medium' : 'high'}>{p.quality}/100</Badge>) }]} rows={providers} empty={t('No providers yet')} />
  </Card>}</Loader>;
}

function Fva() {
  const [days, setDays] = useState(() => Number(sessionStorage.getItem('wl_fva') || 30));
  const st = useLoad(() => api(`/api/ml/forecast-vs-actual?days=${days}`), [days]);
  return <>
    <Toolbar><span className="grow muted">{t('How the live forecasts compared with what was actually sold, after the day happened.')}</span>
      <Field label={t('Period')}><select value={days} onChange={(e) => { sessionStorage.setItem('wl_fva', e.target.value); setDays(+e.target.value); }}>{[14, 30, 60, 90].map((d) => <option key={d} value={d}>{t('{n} days', { n: d })}</option>)}</select></Field></Toolbar>
    <Loader state={st}>{(r) => <>
      {r.alert && <div className="alert high"><span className="ai">⚠</span><div>{t('Model drift: live error is {n}% above the training error. Retrain the model in Models & training.', { n: fmt(r.drift_pct, 0) })}</div></div>}
      <Grid cols={3}><Kpi label={t('Live error (MAE per item-day)')} value={r.live_mae === null ? '—' : fmt(r.live_mae, 2)} sub={r.live_mae === null ? t('Needs data') : undefined} /><Kpi label={t('Error during training')} value={r.train_mae === null ? '—' : fmt(r.train_mae, 2)} />
        <Kpi tone={r.alert ? 'warn' : ''} label={t('Drift')} value={r.drift_pct === null ? '—' : `${r.drift_pct > 0 ? '+' : ''}${fmt(r.drift_pct, 0)}%`} sub={r.drift_pct === null ? t('Needs data') : undefined} /></Grid>
      <Card title={t('Network total: forecast vs actual')}>{r.rows.length ? <LineChart labels={r.rows.map((x) => shortDate(x.date))} series={[{ name: t('Forecast'), values: r.rows.map((x) => x.predicted), color: 'var(--c-blue)', dash: true }, { name: t('Actual (sold)'), values: r.rows.map((x) => x.actual) }]} />
        : <Empty title={t('Nothing to compare yet')} text={t('This fills in once forecast days have passed and kitchens have logged them.')} />}</Card>
    </>}</Loader>
  </>;
}

function Adherence() {
  const st = useLoad(() => api('/api/ml/adherence'));
  return <Loader state={st}>{(a) => {
    const f = a.followed, n = a.not_followed;
    const diff = f.waste_rate !== null && n.waste_rate !== null ? (n.waste_rate - f.waste_rate) * 100 : null;
    return <>
      <p className="muted small">{t('A natural A/B comparison: days when a kitchen prepared within ±10% of the AI recommendation, versus days when it did not. If the forecast helps, "followed" days should waste less.')}</p>
      <Grid cols={3}>
        <Kpi icon="✅" label={t('Waste when the recommendation was followed')} value={pct(f.waste_rate)} sub={t('{n} item-days', { n: f.days })} />
        <Kpi icon="✋" label={t('Waste when it was not followed')} value={pct(n.waste_rate)} sub={t('{n} item-days', { n: n.days })} />
        <Kpi icon="📉" tone={diff !== null && diff < 0 ? 'warn' : ''} label={t('Difference')} value={diff === null ? '—' : t('{n} points', { n: `${diff >= 0 ? '−' : '+'}${fmt(Math.abs(diff), 1)}` })} sub={diff === null ? t('needs days of both kinds') : diff >= 0 ? t('less waste when following the AI') : t('more waste when following the AI — check the model')} />
      </Grid>
      <Card title={t('By kitchen')}>
        <Table rowKey={(k) => k.name} cols={[{ label: t('Kitchen'), render: (k) => <b>{k.name}</b> }, { label: t('Days with a forecast'), key: 'total', num: true }, { label: t('Followed'), key: 'followed', num: true },
          { label: t('Share followed'), num: true, render: (k) => (k.share === null ? '—' : <Badge s={k.share >= 0.6 ? 'low' : k.share >= 0.3 ? 'medium' : 'high'}>{pct(k.share)}</Badge>) }]} rows={a.kitchens} empty={t('Nothing to compare yet')} />
      </Card>
    </>;
  }}</Loader>;
}

function WasteImpact() {
  const st = useLoad(async () => { const [w, rd] = await Promise.all([api('/api/ml/waste-impact'), api('/api/ml/redistribution')]); return { w, rd }; });
  const mins = (m) => (m === null || m === undefined ? '—' : m < 60 ? t('{n} min', { n: fmt(m) }) : t('{n} h', { n: fmt(m / 60, 1) }));
  return <Loader state={st}>{({ w, rd }) => <>
    <Card title={t('Waste rate before vs after AI forecasting')} right={w.since ? <span className="muted small">{t('first model trained {d}', { d: w.since })}</span> : null}>
      {w.providers.length ? <Table rowKey={(p) => p.name} cols={[{ label: t('Kitchen'), render: (p) => <b>{p.name}</b> }, { label: t('Before'), num: true, render: (p) => (p.rate_before === null ? '—' : pct(p.rate_before)) },
        { label: t('After'), num: true, render: (p) => (p.rate_after === null ? '—' : pct(p.rate_after)) },
        { label: t('Change'), num: true, render: (p) => (p.rate_before === null || p.rate_after === null ? '—' : <Badge s={p.rate_after <= p.rate_before ? 'low' : 'high'}>{p.rate_after <= p.rate_before ? '▼' : '▲'} {t('{n} pts', { n: fmt(Math.abs(p.rate_after - p.rate_before) * 100, 1) })}</Badge>) }]} rows={w.providers} />
        : <Empty title={t('No model trained yet')} text={t('The comparison starts from the date of the first trained model.')} />}
    </Card>
    <h3 className="sub-h">{t('Redistribution · last 90 days')}</h3>
    <Grid cols={4}>
      <Kpi label={t('Fill rate (listings delivered)')} value={rd.fill_rate === null ? '—' : pct(rd.fill_rate)} sub={rd.fill_rate === null ? t('Needs data') : t('{n} listings', { n: rd.listings.total || 0 })} />
      <Kpi tone={rd.expiry_rate > 0.2 ? 'warn' : ''} label={t('Expired without pickup')} value={rd.expiry_rate === null ? '—' : pct(rd.expiry_rate)} sub={rd.expiry_rate === null ? t('Needs data') : undefined} />
      <Kpi label={t('Request → accept')} value={mins(rd.timing.min_to_accept)} sub={t('accept → delivered {t}', { t: mins(rd.timing.min_to_deliver) })} />
      <Kpi label={t('Average match')} value={rd.timing.avg_score === null ? '—' : pct(rd.timing.avg_score)} sub={rd.timing.avg_km === null ? '' : t('{n} km average', { n: fmt(rd.timing.avg_km, 1) })} />
    </Grid>
    <Grid cols={2}><Kpi label={t('Food safety checks passed')} value={rd.safety.checks ? pct((rd.safety.passed || 0) / rd.safety.checks) : '—'} sub={t('{n} checks', { n: rd.safety.checks })} />
      <Kpi label={t('Average provider rating')} value={rd.rating.n ? `${fmt(rd.rating.avg, 1)} / 5` : '—'} sub={rd.rating.n ? t('{n} ratings', { n: rd.rating.n }) : t('Needs data')} /></Grid>
  </>}</Loader>;
}

const FEATURE_LABEL = { bias: 'Baseline', lag1: 'Yesterday', lag7: 'Same day last week', mean14: '14-day average', mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', event: 'Special day / holiday', temp: 'Temperature', rain: 'Rain' };
function Explain() {
  const st = useLoad(() => api('/api/ml/explain'));
  return <Loader state={st}>{({ explain }) => {
    if (!explain) return <Empty title={t('No model yet')} text={t('Train a model first.')} />;
    const f = explain.features.filter((x) => x.feature !== 'bias');
    const max = Math.max(...f.map((x) => Math.abs(x.weight)), 0.0001);
    const top = f.slice().sort((x, y) => Math.abs(y.weight) - Math.abs(x.weight))[0];
    return <><SumStrip items={[[t('Factors'), f.length], [t('Strongest'), top ? t(FEATURE_LABEL[top.feature] || top.label) : '—'], [t('Model version'), explain.version]]} /><Card title={t('What drives the forecast')} right={<span className="muted small">{t('model {v}', { v: explain.version })}</span>}>
      <p className="muted small">{t("Each bar shows how much a factor moves tomorrow's predicted demand, relative to last week's average. Green pushes demand up, red pushes it down.")}</p>
      <div className="explain">{f.map((x) => <div key={x.feature} className="ex-row"><span className="small">{t(FEATURE_LABEL[x.feature] || x.label)}</span>
        <span className="ex-bar"><i className={x.weight >= 0 ? 'up' : 'down'} style={{ width: `${(Math.abs(x.weight) / max) * 50}%` }} /></span>
        <b className="num small">{x.weight >= 0 ? '+' : ''}{fmt(x.weight * 100, 1)}%</b></div>)}</div>
      <p className="muted small">{t("Baseline term: {w} × last week's average.", { w: fmt(explain.features[0].weight, 3) })}</p>
    </Card></>;
  }}</Loader>;
}

function Privacy() {
  const st = useLoad(() => api('/api/ml/settings'));
  return <Loader state={st}>{({ settings: s, participation }) => <>
    <SumStrip items={[[t('Training rounds'), s.rounds], [t('Privacy noise'), s.dp_noise], [t('Auto-retraining'), s.auto_retrain ? t('On') : t('Off')], [t('Drift alert at'), `${s.drift_alert_pct}%`]]} />
    <Grid cols={2}><PrivacyForm s={s} /><AutoForm s={s} /></Grid>
    <Card title={t('Kitchen participation')}><p className="muted small">{t('Kitchens choose this in their own Profile & settings. Kitchens that opt out are not used for training but still receive forecasts.')}</p>
      <Table cols={[{ label: t('Kitchen'), render: (p) => <><b>{p.name}</b><br /><small className="muted">{p.city || ''}</small></> }, { label: t('Daily rows'), key: 'rows', num: true }, { label: t('Federated learning'), render: (p) => <Badge s={p.fl_opt_in ? 'participating' : 'opted out'} /> }]} rows={participation} empty={t('No kitchens yet')} />
    </Card>
  </>}</Loader>;
}
const num = (f, k) => ({ value: f.v[k], onChange: (e) => f.setV((x) => ({ ...x, [k]: Number(e.target.value) })) });
function PrivacyForm({ s }) {
  const f = useForm({ rounds: s.rounds, local_epochs: s.local_epochs, lr: s.lr, clip_norm: s.clip_norm, dp_noise: s.dp_noise });
  return <form className="card form" onSubmit={(e) => f.submit(e, async (v) => { await api('/api/ml/settings', { method: 'PATCH', body: v }); return t('Saved — used for the next training run'); })}>
    <h2>{t('Federated learning & privacy')}</h2>
    <div className="grid g2"><Field label={t('Rounds')}><input type="number" min="1" max="100" {...num(f, 'rounds')} /></Field><Field label={t('Local epochs per round')}><input type="number" min="1" max="20" {...num(f, 'local_epochs')} /></Field>
      <Field label={t('Learning rate')}><input type="number" step="0.001" min="0.001" max="0.5" {...num(f, 'lr')} /></Field><Field label={t('Update clipping norm')}><input type="number" step="0.1" min="0.1" max="50" {...num(f, 'clip_norm')} /></Field></div>
    <Field label={t('Differential-privacy noise (0 = off)')}><input type="number" step="0.01" min="0" max="2" {...num(f, 'dp_noise')} /></Field>
    <p className="muted small">{t("Each kitchen's model update is clipped and random noise is added before averaging, which makes it harder to read one kitchen's data back from the shared model. This happens on the server, so it does not hide logs from the server itself. More noise = more privacy, slightly less accuracy. Try values in Experiments first.")}</p>
    <FormMsg msg={f.msg} /><div><Btn kind="primary" type="submit" busy={f.busy}>{t('Save')}</Btn></div></form>;
}
function AutoForm({ s }) {
  const f = useForm({ auto_retrain: !!s.auto_retrain, retrain_days: s.retrain_days, drift_alert_pct: s.drift_alert_pct });
  return <form className="card form" onSubmit={(e) => f.submit(e, async (v) => { await api('/api/ml/settings', { method: 'PATCH', body: v }); return t('Saved'); })}>
    <h2>{t('Auto-retraining & drift alerts')}</h2>
    <Check label={t('Retrain the federated model automatically')} {...f.bind('auto_retrain', 'check')} />
    <Field label={t('Retrain every (days)')}><input type="number" min="1" max="90" {...num(f, 'retrain_days')} /></Field>
    <Field label={t('Alert admins when live error exceeds training error by (%)')}><input type="number" min="1" max="500" {...num(f, 'drift_alert_pct')} /></Field>
    <p className="muted small">{t('Checked every 6 hours by the server.')}</p><FormMsg msg={f.msg} /><div><Btn kind="primary" type="submit" busy={f.busy}>{t('Save')}</Btn></div></form>;
}

function Experiments() {
  const [runs, setRuns] = useState(() => JSON.parse(sessionStorage.getItem('wl_ex') || '[]'));
  const f = useForm({ mode: 'federated', rounds: 30, local_epochs: 5, lr: 0.1, dp_noise: 0 });
  const save = (r) => { setRuns(r); sessionStorage.setItem('wl_ex', JSON.stringify(r.slice(-10))); };
  const fl = runs.filter((r) => r.history?.length);
  return <>
    <Card title={t('Experiments lab')}><p className="muted small">{t('Try different training settings on the same data split. Nothing is saved and live forecasts do not change.')}</p>
      <form className="form cols" onSubmit={(e) => f.submit(e, async (v) => { const r = await api('/api/ml/experiment', { method: 'POST', body: v }); save([...runs, r]); return `MAE ${fmt(r.metrics.mae, 2)}`; })}>
        <Field label={t('Mode')}><select {...f.bind('mode')}><option value="federated">{t('Federated')}</option><option value="centralized">{t('Centralized')}</option></select></Field>
        <Field label={t('Rounds')}><input type="number" min="1" max="100" {...num(f, 'rounds')} /></Field><Field label={t('Local epochs')}><input type="number" min="1" max="20" {...num(f, 'local_epochs')} /></Field>
        <Field label={t('Learning rate')}><input type="number" step="0.001" min="0.001" max="0.5" {...num(f, 'lr')} /></Field><Field label={t('DP noise')}><input type="number" step="0.01" min="0" max="2" {...num(f, 'dp_noise')} /></Field>
        <Btn kind="primary" type="submit" busy={f.busy}>{t('Run experiment')}</Btn><FormMsg msg={f.msg} /></form></Card>
    <SumStrip items={(() => { const maes = runs.map((r) => r.metrics?.mae).filter((x) => typeof x === 'number'); return [[t('Runs'), runs.length], [t('Best MAE'), maes.length ? fmt(Math.min(...maes), 2) : '—']]; })()} />
    <Card title={t('Results')} right={<Btn size="sm" onClick={() => save([])}>{t('Clear')}</Btn>}>
      <Table rowKey={(r, i) => i} cols={[{ label: t('Run'), render: (r, i) => i + 1 }, { label: t('Mode'), render: (r) => <Badge s={r.mode} /> },
        { label: t('Settings'), render: (r) => <small>{r.mode === 'federated' ? t('{r} rounds · {e} epochs · ', { r: r.settings.rounds, e: r.settings.local_epochs }) : ''}lr {r.settings.lr}{r.mode === 'federated' ? ` · ${t('noise')} ${r.settings.dp_noise}` : ''}</small> },
        { label: 'MAE', num: true, render: (r) => fmt(r.metrics.mae, 2) }, { label: 'MAPE', num: true, render: (r) => (r.metrics.mape === null ? '—' : `${fmt(r.metrics.mape, 1)}%`) },
        { label: t('vs 7-day average'), num: true, render: (r) => t('{n}% better', { n: fmt((1 - r.metrics.mae / r.metrics.baseline_ma7_mae) * 100, 1) }) }, { label: t('Engine'), render: (r) => (r.engine === 'python' ? 'Python' : 'JS') }]} rows={runs} empty={t('Run an experiment to see results here')} />
      {fl.length > 0 && <><h3 className="sub-h">{t('Validation error per round')}</h3><LineChart height={200} yFmt={(v) => fmt(v, 1)} labels={fl[0].history.map((h) => 'R' + h.round)}
        series={fl.slice(-4).map((r) => ({ name: t('Run {n}: noise {d}, lr {l}', { n: runs.indexOf(r) + 1, d: r.settings.dp_noise, l: r.settings.lr }), values: r.history.map((h) => h.val_mae) }))} /></>}
    </Card>
  </>;
}

export const mlPages = [{
  group: 'ML & Analytics',
  pages: [
    { key: 'ml', title: 'Models & training', icon: '🧠', Comp: Models, perm: 'ml' },
    { key: 'backtest', title: 'Backtest & comparison', icon: '🏁', Comp: Backtest, perm: 'ml' },
    { key: 'quality', title: 'Data quality', icon: '🧹', Comp: Quality, perm: 'ml' },
    { key: 'fva', title: 'Forecast vs actual', icon: '🎯', Comp: Fva, perm: 'ml' },
    { key: 'adherence', title: 'Recommendation adherence', icon: '⚖', Comp: Adherence, perm: 'ml' },
    { key: 'waste-impact', title: 'Waste & redistribution', icon: '♻', Comp: WasteImpact, perm: 'ml' },
    { key: 'explain', title: 'Explainability', icon: '🔍', Comp: Explain, perm: 'ml' },
    { key: 'privacy', title: 'Privacy & automation', icon: '🔒', Comp: Privacy, perm: 'ml' },
    { key: 'experiments', title: 'Experiments lab', icon: '🧪', Comp: Experiments, perm: 'ml' },
  ],
}];
