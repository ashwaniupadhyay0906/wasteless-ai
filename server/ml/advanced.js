// Advanced machine learning for WAI v.1.02
//  • Hierarchical federated learning: kitchens → city model → country model → global model
//  • Personalised FL (FedProx-style local fine-tuning) and a "local only" baseline
//  • Secure aggregation (pairwise masks that cancel out: the server only sees the sum)
//  • Differential-privacy accounting (Rényi DP of the Gaussian mechanism → ε for a chosen δ)
//  • Privacy–accuracy curve, research comparison table, anonymised research dataset
//  • Kitchen analytics: anomalies, waste root causes, menu optimisation, price suggestions,
//    what-if simulator, "why" explanations, food freshness guidance, morning briefing, weekly coach
import crypto from 'node:crypto';
import { q, notify } from '../db.js';
import { getSetting } from '../settings.js';
import { initWeights, trainLocal, evaluate, mse, dot, featurize, phi, FEATURE_NAMES, dateAdd, trainFederated, trainCentralized } from './model.js';
import { clientSeries, jsClients, activeModel, eventDays } from './service.js';
import { weatherFor } from '../services/weather.js';

const DIM = FEATURE_NAMES.length;
const avg = (list) => { const N = list.reduce((a, u) => a + u.n, 0) || 1; const w = new Array(DIM).fill(0); for (const u of list) for (let i = 0; i < DIM; i++) w[i] += (u.n / N) * u.w[i]; return { w, n: N }; };
const today = () => new Date().toISOString().slice(0, 10);

/* ------------------------------------------------------------ secure aggregation */
// Each pair of clients agrees on a random mask; one adds it, the other subtracts it.
// The server sums masked vectors: masks cancel, so it learns only the total — never one kitchen's update.
export function secureAggregate(updates, seed = 1) {
  const n = updates.length;
  const masked = updates.map((u) => u.w.map((x) => x * u.n));
  let rnd = seed; const rand = () => ((rnd = (rnd * 48271) % 2147483647) / 2147483647 - 0.5) * 200;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    for (let k = 0; k < DIM; k++) { const m = rand(); masked[i][k] += m; masked[j][k] -= m; }
  }
  const N = updates.reduce((a, u) => a + u.n, 0) || 1;
  const sum = new Array(DIM).fill(0);
  for (const v of masked) for (let k = 0; k < DIM; k++) sum[k] += v[k];
  const plain = avg(updates).w;
  const w = sum.map((x) => x / N);
  return { w, max_diff_vs_plain: Math.max(...w.map((x, k) => Math.abs(x - plain[k]))), sample_masked: masked[0]?.slice(0, 3) };
}

/* ------------------------------------------------------------ privacy accounting */
// Gaussian mechanism with noise multiplier z (std = z · clip), applied once per round to every client update.
// Rényi DP: ε_α = T·α / (2 z²); converted to (ε, δ)-DP: ε = min_α ε_α + ln(1/δ)/(α − 1).
export function privacyBudget(noiseMultiplier, rounds, delta = 1e-5) {
  if (!noiseMultiplier || noiseMultiplier <= 0) return { epsilon: null, delta, note: 'no noise — no formal privacy guarantee' };
  let best = Infinity;
  for (let a = 1.25; a <= 256; a *= 1.1) best = Math.min(best, (rounds * a) / (2 * noiseMultiplier ** 2) + Math.log(1 / delta) / (a - 1));
  return { epsilon: +best.toFixed(2), delta, rounds, noise_multiplier: noiseMultiplier };
}

/* ------------------------------------------------------------ hierarchical + personalised FL */
function fedRound(w, clients, { localEpochs, lr, r, mu = 0 }) {
  return clients.map((c, i) => {
    const { w: wl, loss } = trainLocal(w, c.train, { epochs: localEpochs, lr, seed: r * 131 + i });
    // FedProx-style proximal pull towards the shared model keeps local models from drifting
    const wp = mu > 0 ? wl.map((x, k) => x - mu * (x - w[k])) : wl;
    return { w: wp, n: c.train.length, loss };
  });
}

export function trainHierarchical(clients, { rounds = 20, localEpochs = 3, lr = 0.1, cityRounds = 2, secure = true } = {}) {
  let w = initWeights();
  const active = clients.filter((c) => c.train.length);
  const byCity = new Map();
  for (const c of active) { const k = c.cityId ?? 'none'; if (!byCity.has(k)) byCity.set(k, []); byCity.get(k).push(c); }
  const history = []; let secureCheck = null;
  for (let r = 1; r <= rounds; r++) {
    const cityModels = [];
    for (const [cityId, list] of byCity) {
      let wc = w.slice();
      for (let k = 0; k < cityRounds; k++) {
        const ups = fedRound(wc, list, { localEpochs, lr, r: r * 10 + k });
        if (secure && ups.length > 1) { const sa = secureAggregate(ups, r * 7 + k); wc = sa.w; secureCheck = sa.max_diff_vs_plain; } else wc = avg(ups).w;
      }
      cityModels.push({ w: wc, n: list.reduce((a, c) => a + c.train.length, 0), cityId, countryId: list[0].countryId });
    }
    // city → country → global
    const byCountry = new Map();
    for (const m of cityModels) { const k = m.countryId ?? 'none'; if (!byCountry.has(k)) byCountry.set(k, []); byCountry.get(k).push(m); }
    const countryModels = [...byCountry.values()].map((list) => avg(list));
    w = avg(countryModels).w;
    history.push({ round: r, cities: cityModels.length, countries: countryModels.length, val_mae: evaluate(w, active.flatMap((c) => c.test)).mae });
  }
  return { w, history, cities: byCity.size, secure_sum_error: secureCheck, metrics: evaluate(w, active.flatMap((c) => c.test)), sigma: Math.sqrt(mse(w, active.flatMap((c) => c.train))) };
}

// Personalisation: start from the shared model and fine-tune briefly on each kitchen's own data
export function personalise(wGlobal, clients, { epochs = 3, lr = 0.05, mu = 0.3 } = {}) {
  let ae = 0, n = 0; const per = [];
  for (const c of clients.filter((x) => x.train.length && x.test.length)) {
    const { w } = trainLocal(wGlobal, c.train, { epochs, lr, seed: c.orgId });
    const wp = w.map((x, k) => x - mu * (x - wGlobal[k]));
    const ev = evaluate(wp, c.test), evg = evaluate(wGlobal, c.test);
    per.push({ org_id: c.orgId, name: c.name, shared_mae: +evg.mae.toFixed(2), personal_mae: +ev.mae.toFixed(2) });
    ae += ev.mae * c.test.length; n += c.test.length;
  }
  return { mae: n ? ae / n : null, per_kitchen: per };
}

function localOnly(clients) {
  let ae = 0, n = 0;
  for (const c of clients.filter((x) => x.train.length && x.test.length)) {
    const { w } = trainLocal(initWeights(), c.train, { epochs: 60, lr: 0.05 });
    const ev = evaluate(w, c.test); ae += ev.mae * c.test.length; n += c.test.length;
  }
  return n ? ae / n : null;
}

// Research comparison: the table a paper would show
export function researchComparison({ rounds, noiseLevels = [0, 0.05, 0.1, 0.2, 0.5] } = {}) {
  const ml = getSetting('ml'); rounds = rounds || ml.rounds;
  const clients = jsClients(clientSeries());
  if (!clients.some((c) => c.train.length) || !clients.some((c) => c.test.length)) return null;
  const opts = { rounds, localEpochs: ml.local_epochs, lr: ml.lr };
  const central = trainCentralized(clients, { epochs: 60, lr: ml.lr });
  const flat = trainFederated(clients, opts);
  const hier = trainHierarchical(clients, opts);
  const pers = personalise(flat.w, clients);
  const local = localOnly(clients);
  const curve = noiseLevels.map((z) => {
    const r = trainFederated(clients, { ...opts, dpNoise: z, clipNorm: ml.clip_norm });
    return { noise: z, mae: +r.metrics.mae.toFixed(3), epsilon: privacyBudget(z, rounds).epsilon };
  });
  const row = (name, mae, shares) => ({ model: name, mae: mae === null ? null : +mae.toFixed(3), raw_data_shared: shares });
  return {
    clients: clients.length, cities: hier.cities, rounds, test_points: clients.reduce((a, c) => a + c.test.length, 0),
    baselines: { ma7: +central.metrics.baseline_ma7_mae.toFixed(3), naive7: +central.metrics.baseline_naive_mae.toFixed(3) },
    table: [
      row('Local only (each kitchen alone)', local, 'none'),
      row('Centralized (all data pooled)', central.metrics.mae, 'all rows'),
      row('Federated (FedAvg)', flat.metrics.mae, 'weights only'),
      row('Hierarchical FL (city → country → global)', hier.metrics.mae, 'weights only'),
      row('Personalised FL (shared + local fine-tune)', pers.mae, 'weights only'),
    ],
    hierarchical_history: hier.history, secure_aggregation_error: hier.secure_sum_error,
    personalisation: pers.per_kitchen, privacy_curve: curve,
  };
}

// Anonymised research dataset (one row per kitchen-item-day; organisation and item ids are hashed)
export function researchDatasetCsv() {
  const salt = crypto.randomBytes(8).toString('hex');
  const hid = (x) => crypto.createHash('sha256').update(salt + x).digest('hex').slice(0, 10);
  const rows = q.all(`SELECT d.org_id, d.item_id, d.log_date, d.prepared, d.sold, d.wasted, d.unmet, d.ran_out, d.special_event, d.waste_reason,
      o.org_type, ci.name AS city, co.code AS country, f.meal_slot
    FROM daily_logs d JOIN organizations o ON o.id = d.org_id JOIN food_items f ON f.id = d.item_id
    LEFT JOIN cities ci ON ci.id = o.city_id LEFT JOIN countries co ON co.id = ci.country_id WHERE o.fl_opt_in = 1 ORDER BY d.log_date`);
  const head = ['kitchen', 'item', 'date', 'weekday', 'kitchen_type', 'city', 'country', 'meal_slot', 'prepared', 'sold', 'wasted', 'unmet', 'ran_out', 'special_day', 'waste_reason'];
  const lines = [head.join(',')];
  for (const r of rows) lines.push([hid('o' + r.org_id), hid('i' + r.item_id), r.log_date, new Date(r.log_date + 'T00:00:00Z').getUTCDay(), r.org_type, r.city || '', r.country || '', r.meal_slot,
    r.prepared, r.sold, r.wasted, r.unmet, r.ran_out, r.special_event, r.waste_reason || ''].map((x) => (/[",\n]/.test(String(x)) ? `"${String(x).replace(/"/g, '""')}"` : x)).join(','));
  return lines.join('\n');
}

/* ------------------------------------------------------------ kitchen analytics */
const median = (a) => { const s = [...a].sort((x, y) => x - y); const m = Math.floor(s.length / 2); return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : 0; };

// Unusual entries: robust z-score (median / MAD) per item, plus impossible combinations
export function anomalies(orgId, days = 60) {
  const out = [];
  const items = q.all('SELECT id, name FROM food_items WHERE org_id = ?', orgId);
  for (const it of items) {
    const logs = q.all("SELECT * FROM daily_logs WHERE item_id = ? AND log_date >= date('now', ?) ORDER BY log_date", it.id, `-${days} days`);
    if (logs.length < 7) continue;
    for (const field of ['prepared', 'sold', 'wasted']) {
      const vals = logs.map((l) => l[field]), med = median(vals), mad = median(vals.map((x) => Math.abs(x - med))) || 1;
      for (const l of logs) {
        const z = 0.6745 * (l[field] - med) / mad;
        if (Math.abs(z) > 4.5 && Math.abs(l[field] - med) > 5) out.push({ date: l.log_date, item: it.name, field, value: l[field], typical: Math.round(med), kind: z > 0 ? 'unusually high' : 'unusually low' });
      }
    }
    for (const l of logs) if (l.wasted > l.prepared - l.sold + 0.01) out.push({ date: l.log_date, item: it.name, field: 'wasted', value: l.wasted, typical: Math.round(l.prepared - l.sold), kind: 'more than what was left' });
  }
  return out.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 50);
}

// Why was food wasted? Share of waste from over-preparation, weekdays, rain/heat, items and logged reasons
export function rootCauses(orgId, days = 60) {
  const logs = q.all(`SELECT d.*, f.name FROM daily_logs d JOIN food_items f ON f.id = d.item_id WHERE d.org_id = ? AND d.log_date >= date('now', ?)`, orgId, `-${days} days`);
  const total = logs.reduce((a, l) => a + l.wasted, 0);
  if (!logs.length || total <= 0) return { total_wasted: 0, causes: [], tips: [] };
  const org = q.get('SELECT * FROM organizations WHERE id = ?', orgId), wx = weatherFor(org);
  const fc = new Map(q.all('SELECT item_id, target_date, recommended_prep FROM forecasts WHERE org_id = ?', orgId).map((f) => [`${f.item_id}|${f.target_date}`, f.recommended_prep]));
  let overprep = 0;
  for (const l of logs) { const rec = fc.get(`${l.item_id}|${l.log_date}`); if (rec !== undefined && l.prepared > rec) overprep += Math.min(l.wasted, l.prepared - rec); }
  const byWd = Array.from({ length: 7 }, () => ({ w: 0, p: 0 }));
  for (const l of logs) { const d = new Date(l.log_date + 'T00:00:00Z').getUTCDay(); byWd[d].w += l.wasted; byWd[d].p += l.prepared; }
  const names = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const rate = (x) => (x.p ? x.w / x.p : 0);
  const overall = logs.reduce((a, l) => a + l.prepared, 0) ? total / logs.reduce((a, l) => a + l.prepared, 0) : 0;
  const worstWd = byWd.map((x, i) => ({ i, r: rate(x) })).sort((a, b) => b.r - a.r)[0];
  const rainy = logs.filter((l) => (wx.get(l.log_date)?.rain || 0) >= 5), dry = logs.filter((l) => (wx.get(l.log_date)?.rain || 0) < 5);
  const rr = (list) => { const p = list.reduce((a, l) => a + l.prepared, 0); return p ? list.reduce((a, l) => a + l.wasted, 0) / p : null; };
  const byItem = {}; for (const l of logs) { byItem[l.name] ||= { w: 0, p: 0 }; byItem[l.name].w += l.wasted; byItem[l.name].p += l.prepared; }
  const topItem = Object.entries(byItem).sort((a, b) => b[1].w - a[1].w)[0];
  const reasons = {}; for (const l of logs) if (l.wasted > 0) reasons[l.waste_reason || 'not_given'] = (reasons[l.waste_reason || 'not_given'] || 0) + l.wasted;
  const causes = [];
  if (overprep > 0) causes.push({ cause: 'Prepared more than the AI recommended', share: overprep / total, tip: 'Follow the recommended quantity in AI forecast — it already includes a safety buffer.' });
  if (worstWd && rate(byWd[worstWd.i]) > overall * 1.3) causes.push({ cause: `Weak demand on ${names[worstWd.i]}`, share: byWd[worstWd.i].w / total, tip: `Cook less on ${names[worstWd.i]}, or offer a smaller menu that day.` });
  const rRain = rr(rainy), rDry = rr(dry);
  if (rRain !== null && rDry !== null && rainy.length >= 3 && rRain > rDry * 1.25) causes.push({ cause: 'Rainy days bring fewer customers', share: rainy.reduce((a, l) => a + l.wasted, 0) / total, tip: 'On days with rain in the forecast, reduce preparation by about 10–15%.' });
  if (topItem) causes.push({ cause: `${topItem[0]} is wasted the most`, share: topItem[1].w / total, tip: `Check portion size and quantity of ${topItem[0]}; consider cooking it in two smaller batches.` });
  for (const [k, w] of Object.entries(reasons).sort((a, b) => b[1] - a[1]).slice(0, 2)) if (k !== 'not_given' && k !== 'over_prepared') causes.push({ cause: `Logged reason: ${k.replace(/_/g, ' ')}`, share: w / total, tip: k === 'spoiled' || k === 'storage' ? 'Improve storage: cover food, keep hot food above 60 °C and cold food below 5 °C.' : k === 'plate_waste' ? 'Serve smaller first portions and offer refills.' : 'Review this reason with your team.' });
  return { total_wasted: Math.round(total), waste_rate: overall, causes: causes.sort((a, b) => b.share - a.share).slice(0, 5).map((c) => ({ ...c, share: +c.share.toFixed(3) })) };
}

// Menu optimisation: per item and weekday, how well it sells; suggest cutting or swapping weak combinations
export function menuSuggestions(orgId, days = 56) {
  const rows = q.all(`SELECT f.id, f.name, f.meal_slot, strftime('%w', d.log_date) AS wd, SUM(d.prepared) AS p, SUM(d.sold) AS s, SUM(d.wasted) AS w, COUNT(*) AS n
    FROM daily_logs d JOIN food_items f ON f.id = d.item_id WHERE d.org_id = ? AND d.log_date >= date('now', ?) GROUP BY f.id, wd`, orgId, `-${days} days`);
  const names = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const out = [];
  for (const r of rows) {
    if (r.n < 3 || !r.p) continue;
    const wr = r.w / r.p;
    if (wr >= 0.2) {
      const alt = rows.filter((x) => x.meal_slot === r.meal_slot && x.wd === r.wd && x.id !== r.id && x.p && x.w / x.p < 0.08).sort((a, b) => b.s / b.p - a.s / a.p)[0];
      out.push({ item: r.name, day: names[+r.wd], waste_rate: +wr.toFixed(3), suggestion: alt ? `Replace with more of ${alt.name} on ${names[+r.wd]} (sells ${Math.round((alt.s / alt.p) * 100)}% of what is made)` : `Cook about ${Math.round(wr * 100)}% less ${r.name} on ${names[+r.wd]}` });
    }
  }
  return out.sort((a, b) => b.waste_rate - a.waste_rate).slice(0, 15);
}

// Dynamic pricing suggestion for canteens: discount late in the day when a surplus is expected
export function priceSuggestion(expectedLeftover, prepared) {
  if (!prepared || expectedLeftover <= 0) return null;
  const share = expectedLeftover / prepared;
  const discount = share >= 0.3 ? 40 : share >= 0.2 ? 30 : share >= 0.1 ? 20 : 10;
  return { discount_pct: discount, start: share >= 0.2 ? '1 hour before closing' : '30 minutes before closing', expected_leftover_share: +share.toFixed(2) };
}

// What-if simulator: for a planned quantity P and demand ~ N(μ, σ): expected waste, expected shortfall and stock-out chance
export function whatIf(mean, sd, planned) {
  const s = Math.max(sd, 1e-6), z = (planned - mean) / s, pdf = Math.exp(-z * z / 2) / Math.sqrt(2 * Math.PI), cdf = phi(z);
  return { planned, expected_waste: +Math.max(0, (planned - mean) * cdf + s * pdf).toFixed(1), expected_short: +Math.max(0, s * pdf - (planned - mean) * (1 - cdf)).toFixed(1), stockout_chance: +(1 - cdf).toFixed(3) };
}

// "Why this number?" — contribution of each feature to the forecast for one item and day
export function explainForecast(itemId, date) {
  const model = activeModel(); if (!model) return null;
  const it = q.get('SELECT * FROM food_items WHERE id = ?', itemId); if (!it) return null;
  const org = q.get('SELECT * FROM organizations WHERE id = ?', it.org_id);
  const events = eventDays(it.org_id), wx = weatherFor(org);
  const logs = q.all('SELECT log_date AS d, sold + unmet AS demand FROM daily_logs WHERE item_id = ? AND log_date < ? ORDER BY log_date', itemId, date);
  const f = featurize(new Map(logs.map((l) => [l.d, l.demand])), date, events[date] ? 1 : 0, wx.get(date));
  if (!f) return null;
  const parts = FEATURE_NAMES.map((n, i) => ({ feature: n, value: +(model.weights[i] * f.x[i] * f.s).toFixed(1) })).filter((p) => Math.abs(p.value) >= 0.5 || p.feature === 'bias');
  return { item: it.name, date, base: +f.s.toFixed(1), prediction: +Math.max(0, dot(model.weights, f.x) * f.s).toFixed(1), parts: parts.sort((a, b) => Math.abs(b.value) - Math.abs(a.value)) };
}

// Food freshness guidance (food-safety rules of thumb, not a laboratory test):
// hot cooked food should be eaten within about 2 h in the "danger zone" (5–60 °C); cold storage extends it.
const SAFE_HOURS = { cooked_veg: 4, cooked_nonveg: 3, rice: 3, dairy: 3, bakery: 24, raw_veg: 48, fruit: 72, packaged: 168, dry: 720 };
export function freshness({ food_type = 'cooked_veg', cooked_at, temp_c = null, storage = 'room' }) {
  let h = SAFE_HOURS[food_type] ?? 4;
  const t = temp_c ?? (storage === 'fridge' ? 4 : storage === 'hot' ? 65 : 30);
  if (t <= 5) h *= food_type.startsWith('cooked') || food_type === 'rice' || food_type === 'dairy' ? 6 : 2;
  else if (t >= 60) h *= 1.5;
  else if (t >= 40) h *= 0.5;
  else if (t >= 32) h *= 0.7;
  const start = cooked_at ? Date.parse(cooked_at) : Date.now();
  const until = new Date(start + h * 36e5);
  const left = (until - Date.now()) / 36e5;
  return { safe_hours: +h.toFixed(1), safe_until: until.toISOString(), hours_left: +left.toFixed(1), status: left <= 0 ? 'unsafe' : left < 1 ? 'use_now' : 'ok',
    advice: t > 5 && t < 60 ? 'Keep hot food above 60 °C or cool it quickly below 5 °C.' : 'Storage temperature is safe — keep it there until pickup.' };
}

// Morning briefing for a kitchen: weather, tomorrow vs last week, pending pickups, expiring stock
export function morningBriefing(orgId) {
  const org = q.get('SELECT * FROM organizations WHERE id = ?', orgId);
  const t = today(), wx = weatherFor(org).get(t);
  const todayPlan = q.get('SELECT SUM(predicted_demand) AS d, SUM(recommended_prep) AS p FROM forecasts WHERE org_id = ? AND target_date = ?', orgId, t);
  const lastWeek = q.get('SELECT SUM(sold + unmet) AS d FROM daily_logs WHERE org_id = ? AND log_date = ?', orgId, dateAdd(t, -7));
  const pending = q.get("SELECT COUNT(*) AS n FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id WHERE l.org_id = ? AND pr.status = 'requested'", orgId).n;
  const expiring = q.get("SELECT COUNT(*) AS n FROM inventory_batches WHERE org_id = ? AND status = 'in_stock' AND expiry_at <= datetime('now','+24 hours')", orgId).n;
  const ev = q.get('SELECT name, attendance FROM org_events WHERE org_id = ? AND event_date = ?', orgId, t) || q.all('SELECT holiday_date AS d, name FROM holidays').find((h) => h.d === t);
  const change = todayPlan?.d && lastWeek?.d ? (todayPlan.d - lastWeek.d) / lastWeek.d : null;
  return { date: t, weather: wx || null, demand_today: todayPlan?.d ? Math.round(todayPlan.d) : null, prepare_today: todayPlan?.p ? Math.round(todayPlan.p) : null,
    change_vs_last_week: change === null ? null : +change.toFixed(3), pending_requests: pending, expiring_stock: expiring, special_day: ev?.name || null };
}

// Weekly coach: every Monday each kitchen gets its waste change and the top tips
export function weeklyCoach() {
  const sent = [];
  for (const o of q.all("SELECT id, name FROM organizations WHERE kind = 'provider'")) {
    const w = (from, to) => q.get(`SELECT SUM(wasted) AS w, SUM(prepared) AS p FROM daily_logs WHERE org_id = ? AND log_date BETWEEN date('now', ?) AND date('now', ?)`, o.id, from, to);
    const a = w('-7 days', '-1 days'), b = w('-14 days', '-8 days');
    if (!a?.p) continue;
    const ra = a.w / a.p, rb = b?.p ? b.w / b.p : null;
    const tips = rootCauses(o.id, 28).causes.slice(0, 2).map((c) => c.tip);
    const head = rb === null ? `This week your waste was ${(ra * 100).toFixed(1)}% of what you prepared.`
      : ra < rb ? `Well done! Waste fell from ${(rb * 100).toFixed(1)}% to ${(ra * 100).toFixed(1)}% this week.` : `Waste rose from ${(rb * 100).toFixed(1)}% to ${(ra * 100).toFixed(1)}% this week.`;
    notify({ orgId: o.id, kind: 'weekly_coach', message: head });
    for (const tip of tips) notify({ orgId: o.id, kind: 'weekly_coach', message: tip });
    sent.push(o.id);
  }
  return sent.length;
}
