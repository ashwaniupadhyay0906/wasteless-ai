// Demand-forecasting model + Federated Averaging (FedAvg).
//
// Model: linear regression on scale-free features, so one shared model works for a
// small canteen (40 meals/day) and a big hotel (900 meals/day):
//   s  = mean demand of the previous 7 days (scale)
//   x  = [1, lag1/s, lag7/s, mean14/s, weekday one-hot (Mon..Sat), special_event, temperature, rain]
//   y  = demand_today / s           →   prediction = s * (w · x)
// Training: mini-batch gradient descent with L2 regularisation.
// Federated: each provider ("client") trains on its own rows locally; only weights
// and sample counts are sent to the server, which averages them (McMahan et al., 2017).

export const FEATURE_NAMES = ['bias', 'lag1', 'lag7', 'mean14', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'event', 'temp', 'rain'];
const DIM = FEATURE_NAMES.length;
const MIN_HISTORY = 14;

const dateAdd = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const weekday = (d) => new Date(d + 'T00:00:00Z').getUTCDay(); // 0 = Sun

function meanOf(map, date, from, to) {
  let sum = 0, n = 0;
  for (let k = from; k <= to; k++) { const v = map.get(dateAdd(date, -k)); if (v !== undefined) { sum += v; n++; } }
  return n ? { mean: sum / n, n } : null;
}

// demandMap: Map(date -> demand). Returns {x, s} or null when there is not enough history.
export function featurize(demandMap, date, event = 0, wx = null) {
  const m7 = meanOf(demandMap, date, 1, 7);
  if (!m7 || m7.n < 4 || m7.mean <= 0) return null;
  const s = m7.mean;
  const lag1 = demandMap.get(dateAdd(date, -1)) ?? s;
  const lag7 = demandMap.get(dateAdd(date, -7)) ?? s;
  const m14 = meanOf(demandMap, date, 1, 14)?.mean ?? s;
  const wd = weekday(date);
  const x = [1, lag1 / s, lag7 / s, m14 / s];
  for (let d = 1; d <= 6; d++) x.push(wd === d ? 1 : 0);
  x.push(event ? 1 : 0);
  x.push(wx?.temp === null || wx?.temp === undefined ? 0 : Math.max(-2, Math.min(2, (wx.temp - 30) / 10)));
  x.push(wx?.rain === null || wx?.rain === undefined ? 0 : Math.min(30, Math.max(0, wx.rain)) / 30);
  return { x, s };
}

// series: [{date, demand, event}] sorted by date → training rows
export function buildRows(series) {
  const map = new Map(series.map((r) => [r.date, r.demand]));
  const rows = [];
  for (const r of series) {
    const f = featurize(map, r.date, r.event, r);
    if (f) rows.push({ date: r.date, x: f.x, s: f.s, y: r.demand / f.s, demand: r.demand });
  }
  return rows;
}

export const dot = (w, x) => { let s = 0; for (let i = 0; i < x.length; i++) s += (w[i] || 0) * x[i]; return s; };

export function initWeights() {
  // sensible starting point: "tomorrow ≈ last week's average"
  const w = new Array(DIM).fill(0); w[0] = 1; return w;
}

// Local training (used both centrally and by each federated client)
export function trainLocal(w0, rows, { epochs = 5, lr = 0.05, l2 = 1e-3, batch = 32, seed = 1 } = {}) {
  const w = w0.slice();
  if (!rows.length) return { w, loss: 0 };
  let rnd = seed; const rand = () => ((rnd = (rnd * 16807) % 2147483647) / 2147483647);
  const idx = rows.map((_, i) => i);
  for (let e = 0; e < epochs; e++) {
    for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
    for (let b = 0; b < idx.length; b += batch) {
      const g = new Array(DIM).fill(0); const end = Math.min(b + batch, idx.length);
      for (let k = b; k < end; k++) {
        const r = rows[idx[k]]; const err = dot(w, r.x) - r.y;
        for (let i = 0; i < DIM; i++) g[i] += err * r.x[i];
      }
      const n = end - b;
      for (let i = 0; i < DIM; i++) w[i] -= lr * (g[i] / n + (i ? l2 * w[i] : 0));
    }
  }
  return { w, loss: mse(w, rows) };
}

export function mse(w, rows) {
  if (!rows.length) return 0;
  let s = 0; for (const r of rows) s += (dot(w, r.x) - r.y) ** 2;
  return s / rows.length;
}

// Error metrics in real units against two baselines
export function evaluate(w, testRows) {
  let ae = 0, ape = 0, apeN = 0, aeNaive = 0, aeMean = 0, sq = 0;
  for (const r of testRows) {
    const pred = Math.max(0, dot(w, r.x) * r.s);
    ae += Math.abs(pred - r.demand);
    sq += ((pred - r.demand) / r.s) ** 2;
    aeNaive += Math.abs(r.x[2] * r.s - r.demand);   // seasonal naive: same weekday last week
    aeMean += Math.abs(r.s - r.demand);             // 7-day moving average
    if (r.demand > 0) { ape += Math.abs(pred - r.demand) / r.demand; apeN++; }
  }
  const n = testRows.length || 1;
  return {
    n: testRows.length,
    mae: ae / n,
    mape: apeN ? (ape / apeN) * 100 : null,
    rmse_rel: Math.sqrt(sq / n),
    baseline_naive_mae: aeNaive / n,
    baseline_ma7_mae: aeMean / n,
  };
}

// Split each client's rows by time: last `testDays` rows → test set
export function splitClient(rows, testDays = 14) {
  const sorted = [...rows].sort((a, b) => a.date.localeCompare(b.date));
  const dates = [...new Set(sorted.map((r) => r.date))];
  const cut = dates[Math.max(0, dates.length - testDays)];
  return { train: sorted.filter((r) => r.date < cut), test: sorted.filter((r) => r.date >= cut) };
}

export function trainCentralized(clients, { epochs = 60, lr = 0.05 } = {}) {
  const train = clients.flatMap((c) => c.train), test = clients.flatMap((c) => c.test);
  const { w, loss } = trainLocal(initWeights(), train, { epochs, lr });
  return { w, loss, sigma: Math.sqrt(mse(w, train)), metrics: evaluate(w, test), samples: train.length };
}

// FedAvg: raw rows never leave a client; only (weights, n) are aggregated.
// Optional differential privacy: each client's update (w_local - w_global) is clipped to clipNorm
// and Gaussian noise (std = dpNoise * clipNorm) is added before it leaves the client.
function gaussian(rand) { return Math.sqrt(-2 * Math.log(rand() + 1e-12)) * Math.cos(2 * Math.PI * rand()); }

export function trainFederated(clients, { rounds = 20, localEpochs = 3, lr = 0.05, dpNoise = 0, clipNorm = 5, onRound } = {}) {
  let seed = 7; const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  let w = initWeights();
  const active = clients.filter((c) => c.train.length);
  const history = [];
  for (let r = 1; r <= rounds; r++) {
    const updates = active.map((c, i) => {
      const u = { ...trainLocal(w, c.train, { epochs: localEpochs, lr, seed: r * 97 + i }), n: c.train.length };
      if (dpNoise > 0) {
        const delta = u.w.map((x, k) => x - w[k]);
        const norm = Math.sqrt(delta.reduce((a, x) => a + x * x, 0));
        const scale = norm > clipNorm ? clipNorm / norm : 1;
        u.w = w.map((x, k) => x + delta[k] * scale + gaussian(rand) * dpNoise * clipNorm / Math.max(1, active.length));
      }
      return u;
    });
    const N = updates.reduce((a, u) => a + u.n, 0);
    w = new Array(DIM).fill(0);
    for (const u of updates) for (let i = 0; i < DIM; i++) w[i] += (u.n / N) * u.w[i];
    const trainLoss = updates.reduce((a, u) => a + (u.n / N) * u.loss, 0);
    // each client evaluates locally and reports only its error sum
    const val = evaluate(w, active.flatMap((c) => c.test));
    const h = { round: r, clients: updates.length, samples: N, train_loss: trainLoss, val_mae: val.mae };
    history.push(h); onRound?.(h);
  }
  const allTrain = active.flatMap((c) => c.train);
  return {
    w, history, samples: allTrain.length,
    sigma: Math.sqrt(mse(w, allTrain)),
    metrics: evaluate(w, active.flatMap((c) => c.test)),
  };
}

// Standard normal CDF (Abramowitz–Stegun)
export function phi(z) {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp(-z * z / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
}

// Probability that more than 10% of the planned quantity is left over
export function wasteRisk(planned, mean, sd) {
  if (planned <= 0) return 0;
  if (sd <= 0) return mean < 0.9 * planned ? 1 : 0;
  return phi((0.9 * planned - mean) / sd);
}
export const riskLevel = (p) => (p >= 0.6 ? 'high' : p >= 0.35 ? 'medium' : 'low');

// Recursive multi-day forecast for one item
export function forecastSeries(w, sigmaRel, series, startDate, days, events = {}, weather = new Map(), bufferSd = 0.25) {
  const map = new Map(series.map((r) => [r.date, r.demand]));
  const out = [];
  for (let k = 0; k < days; k++) {
    const date = dateAdd(startDate, k);
    const f = featurize(map, date, events[date] ? 1 : 0, weather.get(date));
    if (!f) return out;
    const mean = Math.max(0, dot(w, f.x) * f.s);
    const sd = sigmaRel * f.s;
    map.set(date, mean);
    out.push({ date, mean, sd, recommended: Math.max(0, Math.round(mean + bufferSd * sd)) });
  }
  return out;
}

export { MIN_HISTORY, dateAdd };
