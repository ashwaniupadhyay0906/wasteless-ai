// Glue between the database and the models: training, forecasts, alerts.
// Uses the Python AI service (Pandas + scikit-learn) when it is running; otherwise the built-in
// JavaScript model with the same features, so the platform keeps working either way.
import { q, tx, notify } from '../db.js';
import { getSetting, setSetting } from '../settings.js';
import {
  buildRows, splitClient, trainCentralized, trainFederated, forecastSeries,
  wasteRisk, riskLevel, MIN_HISTORY, FEATURE_NAMES, dateAdd,
} from './model.js';
import { callAI } from './ai-client.js';
import { HttpError } from '../lib/http.js';
import { weatherFor } from '../services/weather.js';
import { holidaysFor } from '../geo.js';

const todayStr = () => new Date().toISOString().slice(0, 10);

// Special days for an organisation (its own events + platform holidays) → { 'YYYY-MM-DD': 1 }
export function eventDays(orgId) {
  const out = Object.fromEntries(q.all('SELECT event_date AS d FROM org_events WHERE org_id = ?', orgId).map((e) => [e.d, 1]));
  if (getSetting('forecast').use_holidays) for (const h of holidaysFor(orgId)) out[h.d] = 1;
  return out;
}

// Demand = portions sold + portions asked for after the food ran out (unmet demand)
function itemSeries(itemId, events = {}, weather = new Map()) {
  return q.all('SELECT log_date AS date, sold + unmet AS demand, prepared, special_event AS event FROM daily_logs WHERE item_id = ? ORDER BY log_date', itemId)
    .map((r) => ({ ...r, event: r.event || events[r.date] ? 1 : 0, temp: weather.get(r.date)?.temp ?? null, rain: weather.get(r.date)?.rain ?? null }));
}

// Raw series per opted-in provider (one federated client = one organisation)
export function clientSeries() {
  return q.all("SELECT * FROM organizations WHERE kind = 'provider' AND fl_opt_in = 1").map((o) => {
    const ev = eventDays(o.id), wx = weatherFor(o);
    return { id: o.id, name: o.name, city_id: o.city_id, country_id: q.get('SELECT country_id FROM cities WHERE id = ?', o.city_id)?.country_id ?? null, items: q.all('SELECT id FROM food_items WHERE org_id = ?', o.id).map((it) => ({ item_id: it.id, series: itemSeries(it.id, ev, wx) })) };
  }).filter((c) => c.items.some((i) => i.series.length));
}
export function jsClients(raw) {
  return raw.map((c) => {
    const train = [], test = [];
    for (const it of c.items) { const s = splitClient(buildRows(it.series)); train.push(...s.train); test.push(...s.test); }
    return { orgId: c.id, name: c.name, cityId: c.city_id, countryId: c.country_id, train, test };
  }).filter((c) => c.train.length + c.test.length > 0);
}

export function activeModel() {
  const m = q.get('SELECT * FROM ml_models WHERE is_active = 1 ORDER BY id DESC LIMIT 1');
  if (!m) return null;
  return { ...m, weights: JSON.parse(m.weights), metrics: JSON.parse(m.metrics) };
}

const tooLittle = () => Object.assign(new Error('Not enough history to train yet. Providers need at least ~3 weeks of daily logs.'), { status: 400 });

export async function train({ mode = 'federated', rounds, userId = null } = {}) {
  const ml = getSetting('ml');
  rounds = rounds || ml.rounds;
  const raw = clientSeries();
  const js = jsClients(raw);
  if (js.reduce((a, c) => a + c.train.length, 0) < 20) throw tooLittle();
  const params = { rounds, local_epochs: ml.local_epochs, lr: ml.lr, dp_noise: ml.dp_noise, clip_norm: ml.clip_norm };
  let result = getSetting('forecast').use_ai_service ? await callAI('/v1/train', { mode, clients: raw, params }) : null;
  if (result) result = { w: result.weights, sigma: result.sigma, metrics: result.metrics, history: result.history, samples: result.metrics.train_samples };
  else {
    const r = mode === 'centralized' ? trainCentralized(js, { lr: ml.lr })
      : trainFederated(js, { rounds, localEpochs: ml.local_epochs, lr: ml.lr, dpNoise: ml.dp_noise, clipNorm: ml.clip_norm });
    result = { ...r, metrics: { ...r.metrics, engine: 'javascript' } };
  }
  const version = `${mode === 'federated' ? 'fl' : 'central'}-${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12)}`;
  const metrics = { ...result.metrics, clients: js.length, train_samples: result.samples, features: FEATURE_NAMES,
    settings: mode === 'federated' ? { rounds, local_epochs: ml.local_epochs, lr: ml.lr, dp_noise: ml.dp_noise } : { lr: ml.lr } };
  return tx(() => {
    q.run('UPDATE ml_models SET is_active = 0');
    const { id } = q.run('INSERT INTO ml_models (mode, version, weights, sigma, metrics, is_active, trained_by) VALUES (?,?,?,?,?,1,?)',
      mode, version, JSON.stringify(result.w), result.sigma, JSON.stringify(metrics), userId);
    for (const h of result.history || []) {
      q.run('INSERT INTO fl_rounds (model_id, round_no, clients, samples, train_loss, val_mae) VALUES (?,?,?,?,?,?)', id, h.round, h.clients, h.samples, h.train_loss, h.val_mae);
    }
    return { id, version, mode, metrics, sigma: result.sigma, weights: result.w, history: result.history || [] };
  });
}

// Train both ways on the same split (nothing stored)
export async function compare(rounds = 20, opts = {}) {
  const ml = { ...getSetting('ml'), ...opts };
  const raw = clientSeries();
  const js = jsClients(raw);
  if (js.reduce((a, c) => a + c.train.length, 0) < 20) return null;
  const params = { rounds, local_epochs: ml.local_epochs, lr: ml.lr, dp_noise: ml.dp_noise, clip_norm: ml.clip_norm };
  const [pc, pf] = await Promise.all([callAI('/v1/train', { mode: 'centralized', clients: raw, params }), callAI('/v1/train', { mode: 'federated', clients: raw, params })]);
  if (pc && pf) return { clients: js.length, engine: 'python', centralized: pc.metrics, federated: pf.metrics, fl_history: pf.history };
  const c = trainCentralized(js, { lr: ml.lr });
  const f = trainFederated(js, { rounds, localEpochs: ml.local_epochs, lr: ml.lr, dpNoise: ml.dp_noise, clipNorm: ml.clip_norm });
  return { clients: js.length, engine: 'javascript', centralized: c.metrics, federated: f.metrics, fl_history: f.history };
}

// Rolling-origin backtest of six models (Python service only)
export async function backtest() {
  const r = await callAI('/v1/backtest', { clients: clientSeries(), folds: 4, horizon: 7 }, 120e3);
  if (!r) throw new HttpError(503, 'The Python AI service is not running, or there is not enough history for backtesting.');
  return r;
}

// Forecast the next `days` days (from `start`, default tomorrow) for every active item of a provider and store them
export async function forecastForOrg(orgId, days = 7, start = dateAdd(todayStr(), 1)) {
  const model = activeModel();
  const org = q.get('SELECT * FROM organizations WHERE id = ?', orgId);
  const items = q.all('SELECT * FROM food_items WHERE org_id = ? AND active = 1 ORDER BY meal_slot, name', orgId);
  const events = eventDays(orgId), weather = weatherFor(org);
  const buffer = getSetting('forecast').buffer_sd;
  const result = [];
  const todo = [];
  for (const it of items) {
    const series = itemSeries(it.id, events, weather).filter((r) => r.date < start);
    const recent = series.slice(-7);
    const habit = recent.length ? recent.reduce((a, r) => a + r.prepared, 0) / recent.length : null;
    const entry = { item_id: it.id, item: it.name, unit: it.unit, meal_slot: it.meal_slot, history_days: series.length, habit_prep: habit, days: [] };
    result.push(entry);
    if (!model) { entry.status = 'no_model'; continue; }
    if (series.length < MIN_HISTORY) { entry.status = 'need_history'; entry.need_days = MIN_HISTORY - series.length; continue; }
    entry.status = 'ok';
    todo.push({ entry, series });
  }
  if (model && todo.length) {
    const future = Array.from({ length: days }, (_, k) => { const d = dateAdd(start, k); return { date: d, event: events[d] ? 1 : 0, temp: weather.get(d)?.temp ?? null, rain: weather.get(d)?.rain ?? null }; });
    const py = getSetting('forecast').use_ai_service
      ? await callAI('/v1/forecast', { weights: model.weights, sigma: model.sigma, days, buffer_sd: buffer, items: todo.map((t) => ({ item_id: t.entry.item_id, start, series: t.series, future })) })
      : null;
    const byItem = new Map((py?.items || []).map((x) => [x.item_id, x.days]));
    for (const t of todo) {
      const f = byItem.get(t.entry.item_id) || forecastSeries(model.weights, model.sigma, t.series, start, days, events, weather, buffer)
        .map((d) => ({ ...d, low: Math.max(0, d.mean - 1.2816 * d.sd), high: d.mean + 1.2816 * d.sd }));
      t.entry.engine = byItem.has(t.entry.item_id) ? 'python' : 'javascript';
      t.entry.days = f.map((d) => {
        const risk = wasteRisk(d.recommended, d.mean, d.sd);
        const habitRisk = t.entry.habit_prep ? wasteRisk(t.entry.habit_prep, d.mean, d.sd) : null;
        const wx = weather.get(d.date);
        return { date: d.date, event: !!events[d.date], temp: wx?.temp ?? null, rain: wx?.rain ?? null,
          predicted: +(+d.mean).toFixed(1), sd: +(+d.sd).toFixed(2), low: +(+d.low).toFixed(1), high: +(+d.high).toFixed(1),
          recommended: d.recommended, waste_risk: +risk.toFixed(3), risk_level: riskLevel(risk),
          habit_waste_risk: habitRisk === null ? null : +habitRisk.toFixed(3), habit_risk_level: habitRisk === null ? null : riskLevel(habitRisk) };
      });
      // v1.15: the model needs at least 4 of the last 7 days; after a gap in logging say so instead of an empty chart
      if (!t.entry.days.length) t.entry.status = 'need_recent';
      for (const d of t.entry.days) {
        q.run(`INSERT INTO forecasts (org_id, item_id, target_date, predicted_demand, recommended_prep, waste_risk, risk_level, model_id)
               VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(item_id, target_date) DO UPDATE SET
               predicted_demand = excluded.predicted_demand, recommended_prep = excluded.recommended_prep,
               waste_risk = excluded.waste_risk, risk_level = excluded.risk_level, model_id = excluded.model_id, created_at = datetime('now')`,
          orgId, t.entry.item_id, d.date, d.predicted, d.recommended, d.waste_risk, d.risk_level, model.id);
      }
    }
  }
  applyEventsAndRsvp(org, result);
  return { model: model ? { id: model.id, version: model.version, mode: model.mode, engine: model.metrics?.engine } : null, items: result };
}

// Event forecasting (expected attendance) and hostel / mess RSVPs adjust the plan for those days
function applyEventsAndRsvp(org, result) {
  const att = Object.fromEntries(q.all('SELECT event_date AS d, attendance FROM org_events WHERE org_id = ? AND attendance > 0', org.id).map((e) => [e.d, e.attendance]));
  // typical covers = average total demand per day over the last 4 weeks
  const typical = q.get(`SELECT AVG(t) AS a FROM (SELECT SUM(sold + unmet) AS t FROM daily_logs WHERE org_id = ? AND log_date >= date('now','-28 days') GROUP BY log_date)`, org.id)?.a || 0;
  const isMess = org.org_type === 'hostel_mess';
  for (const it of result) {
    for (const d of it.days || []) {
      if (att[d.date] && typical > 0) {
        const f = att[d.date] / typical;
        d.attendance = att[d.date]; d.attendance_factor = +f.toFixed(2);
        d.predicted = +(d.predicted * f).toFixed(1); d.low = +(d.low * f).toFixed(1); d.high = +(d.high * f).toFixed(1); d.recommended = Math.ceil(d.recommended * f);
      }
      if (isMess) {
        const r = q.get('SELECT SUM(eating = 1) AS yes, SUM(eating = 0) AS no FROM mess_rsvps WHERE org_id = ? AND rsvp_date = ? AND meal_slot IN (?, ?)', org.id, d.date, it.meal_slot, 'all_day');
        if (r && (r.yes || r.no)) d.rsvp = { yes: r.yes || 0, no: r.no || 0, suggested: Math.ceil((r.yes || 0) * 1.05) };
      }
    }
  }
}

// Alerts: over-preparation risk, listings close to expiry, stock close to expiry
export async function alertsForOrg(orgId) {
  const alerts = [];
  const fc = await forecastForOrg(orgId, 1);
  for (const it of fc.items) {
    const d = it.days[0];
    if (!d) continue;
    if (d.habit_risk_level === 'high' || d.habit_risk_level === 'medium') {
      alerts.push({ level: d.habit_risk_level, kind: 'over_prep', item: it.item,
        message: `${it.item}: you usually prepare ${Math.round(it.habit_prep)} ${it.unit}, expected demand tomorrow is ~${Math.round(d.predicted)}. Prepare about ${d.recommended}.` });
    }
  }
  const soon = q.all(`SELECT id, title, best_before FROM surplus_listings WHERE org_id = ? AND status = 'open'
                      AND best_before <= datetime('now', '+2 hours') ORDER BY best_before`, orgId);
  for (const l of soon) alerts.push({ level: 'high', kind: 'expiring', message: `Listing "${l.title}" expires soon and has no pickup yet.` });
  const hrs = getSetting('inventory').expiry_alert_hours;
  for (const b of q.all(`SELECT name, quantity, unit, expiry_at FROM inventory_batches WHERE org_id = ? AND status = 'in_stock'
                         AND expiry_at <= datetime('now', ?) ORDER BY expiry_at`, orgId, `+${hrs} hours`)) {
    const h = Math.max(0, Math.round((Date.parse(b.expiry_at.replace(' ', 'T') + 'Z') - Date.now()) / 36e5));
    alerts.push({ level: h <= 6 ? 'high' : 'medium', kind: 'inventory', message: `${b.name} (${b.quantity} ${b.unit}) expires in ${h} hour(s) — use it, or donate it before then.` });
  }
  return alerts;
}

// Platform-wide next-day total (landing page card). Null when there is no model/data.
export function platformPreview() {
  const model = activeModel();
  if (!model) return null;
  const tomorrow = dateAdd(todayStr(), 1);
  const r = q.get(`SELECT SUM(predicted_demand) AS predicted, SUM(recommended_prep) AS recommended, AVG(waste_risk) AS risk, COUNT(*) AS items
                   FROM forecasts WHERE target_date = ? AND model_id = ?`, tomorrow, model.id);
  if (!r || !r.items) return null;
  const trend = q.all(`SELECT target_date AS date, SUM(predicted_demand) AS predicted FROM forecasts
                       WHERE model_id = ? AND target_date >= ? GROUP BY target_date ORDER BY target_date LIMIT 7`, model.id, tomorrow);
  return { date: tomorrow, predicted: Math.round(r.predicted), recommended: Math.round(r.recommended),
    risk_level: riskLevel(r.risk), items: r.items, trend, model: { version: model.version, mode: model.mode } };
}

export async function refreshAllForecasts() {
  for (const o of q.all("SELECT id FROM organizations WHERE kind = 'provider'")) await forecastForOrg(o.id, 7);
}

/* ------------------------------------------------------------------ */
/* Analytics for the ML & Analytics panel                              */
/* ------------------------------------------------------------------ */

// Data quality per provider: coverage, missing days, outliers (|z| > 3 on sold), heavy-waste days
export function dataQuality() {
  const out = [];
  for (const o of q.all("SELECT id, name FROM organizations WHERE kind = 'provider'")) {
    const items = q.all('SELECT id, name FROM food_items WHERE org_id = ?', o.id);
    let rows = 0, missing = 0, outliers = 0, heavyWaste = 0, noReason = 0;
    for (const it of items) {
      const logs = q.all('SELECT log_date, prepared, sold, wasted, waste_reason FROM daily_logs WHERE item_id = ? ORDER BY log_date', it.id);
      if (!logs.length) continue;
      rows += logs.length;
      const span = (Date.parse(logs.at(-1).log_date) - Date.parse(logs[0].log_date)) / 864e5 + 1;
      missing += Math.max(0, span - logs.length);
      const m = logs.reduce((a, l) => a + l.sold, 0) / logs.length;
      const sd = Math.sqrt(logs.reduce((a, l) => a + (l.sold - m) ** 2, 0) / logs.length) || 1;
      outliers += logs.filter((l) => Math.abs(l.sold - m) / sd > 3).length;
      heavyWaste += logs.filter((l) => l.prepared && l.wasted / l.prepared > 0.3).length;
      noReason += logs.filter((l) => l.wasted > 0 && !l.waste_reason).length;
    }
    out.push({ org_id: o.id, name: o.name, items: items.length, rows, missing_days: missing, outliers, heavy_waste_days: heavyWaste, waste_without_reason: noReason,
      quality: rows ? Math.max(0, Math.round(100 - (missing / (rows + missing)) * 100 - (outliers / rows) * 100)) : null });
  }
  return out;
}

// Forecast vs actual for days that have already happened
export function forecastVsActual(days = 30) {
  const rows = q.all(`SELECT f.target_date AS date, SUM(f.predicted_demand) AS predicted, SUM(d.sold) AS actual,
                      SUM(ABS(f.predicted_demand - d.sold)) AS abs_err, COUNT(*) AS n
                      FROM forecasts f JOIN daily_logs d ON d.item_id = f.item_id AND d.log_date = f.target_date
                      WHERE f.target_date >= date('now', ?) GROUP BY f.target_date ORDER BY f.target_date`, `-${days} days`);
  const model = activeModel();
  const n = rows.reduce((a, r) => a + r.n, 0);
  const mae = n ? rows.reduce((a, r) => a + r.abs_err, 0) / n : null;
  const trainMae = model?.metrics?.mae ?? null;
  const driftPct = mae !== null && trainMae ? ((mae - trainMae) / trainMae) * 100 : null;
  return { rows, live_mae: mae, train_mae: trainMae, drift_pct: driftPct, alert: driftPct !== null && driftPct > getSetting('ml').drift_alert_pct };
}

// Waste rate before vs after the first model was trained
export function wasteBeforeAfter() {
  const first = q.get('SELECT MIN(created_at) AS t FROM ml_models')?.t;
  if (!first) return { since: null, providers: [] };
  const since = first.slice(0, 10);
  const providers = q.all(`SELECT o.id, o.name,
      SUM(CASE WHEN d.log_date < ? THEN d.prepared END) AS prep_before, SUM(CASE WHEN d.log_date < ? THEN d.wasted END) AS waste_before,
      SUM(CASE WHEN d.log_date >= ? THEN d.prepared END) AS prep_after, SUM(CASE WHEN d.log_date >= ? THEN d.wasted END) AS waste_after
      FROM organizations o JOIN daily_logs d ON d.org_id = o.id WHERE o.kind = 'provider' GROUP BY o.id`, since, since, since, since)
    .map((p) => ({ ...p, rate_before: p.prep_before ? p.waste_before / p.prep_before : null, rate_after: p.prep_after ? p.waste_after / p.prep_after : null }));
  return { since, providers };
}

// How well redistribution works
export function redistributionStats(days = 90) {
  const p = `-${days} days`;
  const l = q.get(`SELECT COUNT(*) AS total, SUM(status='delivered') AS delivered, SUM(status='expired') AS expired, SUM(status='cancelled') AS cancelled
                   FROM surplus_listings WHERE created_at >= datetime('now', ?)`, p);
  const t = q.get(`SELECT AVG((julianday(pr.accepted_at) - julianday(pr.requested_at)) * 1440) AS min_to_accept,
                   AVG((julianday(pr.delivered_at) - julianday(pr.accepted_at)) * 1440) AS min_to_deliver,
                   AVG(pr.distance_km) AS avg_km, AVG(pr.match_score) AS avg_score
                   FROM pickup_requests pr WHERE pr.status = 'delivered' AND pr.requested_at >= datetime('now', ?)`, p);
  const safety = q.get(`SELECT COUNT(*) AS checks, SUM(condition_ok AND packaging_ok AND temperature_ok) AS passed FROM safety_checks WHERE created_at >= datetime('now', ?)`, p);
  const rating = q.get('SELECT AVG(rating) AS avg, COUNT(*) AS n FROM ratings WHERE created_at >= datetime(\'now\', ?)', p);
  return { listings: l, fill_rate: l.total ? (l.delivered || 0) / l.total : null, expiry_rate: l.total ? (l.expired || 0) / l.total : null, timing: t, safety, rating };
}

// Explainability: model weights with plain-language meaning
const FEATURE_TEXT = {
  bias: 'Baseline: last week\'s average', lag1: 'Yesterday\'s demand', lag7: 'Same day last week', mean14: 'Two-week average',
  mon: 'Monday effect', tue: 'Tuesday effect', wed: 'Wednesday effect', thu: 'Thursday effect', fri: 'Friday effect', sat: 'Saturday effect', event: 'Special day (festival / exam / holiday)',
};
export function explain() {
  const m = activeModel();
  if (!m) return null;
  return { version: m.version, features: FEATURE_NAMES.map((f, i) => ({ feature: f, label: FEATURE_TEXT[f], weight: +m.weights[i].toFixed(4) })) };
}

// Experiments lab: train with custom settings without saving anything
export async function experiment({ mode = 'federated', rounds = 20, local_epochs = 3, lr = 0.05, dp_noise = 0 }) {
  const raw = clientSeries();
  const py = await callAI('/v1/train', { mode, clients: raw, params: { rounds, local_epochs, lr, dp_noise, clip_norm: getSetting('ml').clip_norm } });
  if (py) return { mode, engine: 'python', settings: { rounds, local_epochs, lr, dp_noise }, metrics: py.metrics, history: py.history || [] };
  const clients = jsClients(raw);
  if (clients.reduce((a, c) => a + c.train.length, 0) < 20) return null;
  const r = mode === 'centralized' ? trainCentralized(clients, { lr, epochs: 60 })
    : trainFederated(clients, { rounds, localEpochs: local_epochs, lr, dpNoise: dp_noise, clipNorm: getSetting('ml').clip_norm });
  return { mode, engine: 'javascript', settings: { rounds, local_epochs, lr, dp_noise }, metrics: r.metrics, history: r.history || [] };
}

// Auto-retraining + drift alert (called by the background job)
export async function autoRetrainCheck() {
  const ml = getSetting('ml');
  const admins = q.all("SELECT id FROM users WHERE role = 'admin' AND status = 'active'");
  const fva = forecastVsActual(14);
  if (fva.alert && !ml._drift_notified) {
    for (const a of admins) notify({ userId: a.id, kind: 'model_drift', message: `Forecast error is ${Math.round(fva.drift_pct)}% above the training error. Consider retraining the model.` });
    setSetting('ml', { _drift_notified: true });
  }
  if (!ml.auto_retrain) return null;
  const last = q.get('SELECT MAX(created_at) AS t FROM ml_models')?.t;
  if (last && (Date.now() - Date.parse(last.replace(' ', 'T') + 'Z')) / 864e5 < ml.retrain_days) return null;
  try {
    const res = await train({ mode: 'federated' });
    await refreshAllForecasts();
    setSetting('ml', { _drift_notified: false });
    for (const a of admins) notify({ userId: a.id, kind: 'auto_retrain', message: `Model ${res.version} was retrained automatically (MAE ${res.metrics.mae.toFixed(2)}).` });
    return res;
  } catch { return null; }
}
