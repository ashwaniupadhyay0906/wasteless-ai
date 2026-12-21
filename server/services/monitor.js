// Live monitoring: request counts, error rate, latency (p50/p95), memory and event-loop lag per minute.
// Kept in memory for the last 24 hours; an alert goes to super admins when the error rate is too high.
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { q, notify } from '../db.js';
import { getSetting } from '../settings.js';
import { recentErrors } from '../lib/errors.js';

const lag = monitorEventLoopDelay({ resolution: 20 });
lag.enable();
const minutes = [];            // [{t, n, err, ms:[...], routes:{}}]
const startedAt = Date.now();
let lastAlert = 0;

function bucket() {
  const t = Math.floor(Date.now() / 60e3) * 60e3;
  let b = minutes[minutes.length - 1];
  if (!b || b.t !== t) {
    if (b) finalise(b);
    b = { t, n: 0, err: 0, ms: [], routes: {} };
    minutes.push(b);
    while (minutes.length > 1440) minutes.shift();
  }
  return b;
}
function pct(arr, p) { if (!arr.length) return 0; const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; }
function finalise(b) {
  if (b.done) return;
  b.p50 = pct(b.ms, 0.5); b.p95 = pct(b.ms, 0.95); b.ms = [];
  b.mem = Math.round(process.memoryUsage().rss / 1048576);
  b.lag = Math.round(lag.mean / 1e6); lag.reset();
  b.done = true;
  const limit = getSetting('monitoring').error_rate_alert_pct;
  if (b.n >= 20 && (b.err / b.n) * 100 >= limit && Date.now() - lastAlert > 30 * 60e3) {
    lastAlert = Date.now();
    for (const a of q.all("SELECT id FROM users WHERE role = 'admin' AND status = 'active' AND (admin_role = 'super' OR admin_role IS NULL)"))
      notify({ userId: a.id, kind: 'monitoring', message: `Server errors are high: ${Math.round((b.err / b.n) * 100)}% of requests failed in the last minute. Open Monitoring to see which pages.` });
  }
}

export function metricsStart(ctx) { ctx._t0 = process.hrtime.bigint(); }
export function metricsEnd(method, pathname, status, t0) {
  const b = bucket();
  const ms = t0 ? Number(process.hrtime.bigint() - t0) / 1e6 : 0;
  b.n++; if (status >= 500) b.err++;
  if (b.ms.length < 5000) b.ms.push(ms);
  const key = `${method} ${pathname.replace(/\/\d+(?=\/|$)/g, '/:id')}`;
  const r = (b.routes[key] ||= { n: 0, err: 0, ms: 0 });
  r.n++; r.ms += ms; if (status >= 500) r.err++;
}

export function snapshot(hours = 6) {
  bucket();
  const from = Date.now() - hours * 3600e3;
  const rows = minutes.filter((m) => m.t >= from).map((m) => {
    const live = !m.done;
    return { t: new Date(m.t).toISOString(), requests: m.n, errors: m.err, p50: live ? pct(m.ms, 0.5) : m.p50, p95: live ? pct(m.ms, 0.95) : m.p95, mem_mb: m.mem ?? Math.round(process.memoryUsage().rss / 1048576), lag_ms: m.lag ?? Math.round(lag.mean / 1e6) };
  });
  const routes = {};
  for (const m of minutes.filter((x) => x.t >= from)) for (const [k, r] of Object.entries(m.routes)) { const x = (routes[k] ||= { n: 0, err: 0, ms: 0 }); x.n += r.n; x.err += r.err; x.ms += r.ms; }
  const total = rows.reduce((s, r) => s + r.requests, 0), errs = rows.reduce((s, r) => s + r.errors, 0);
  return {
    uptime_s: Math.round((Date.now() - startedAt) / 1000), node: process.version, pid: process.pid,
    memory_mb: Math.round(process.memoryUsage().rss / 1048576), heap_mb: Math.round(process.memoryUsage().heapUsed / 1048576),
    total, errors: errs, error_pct: total ? +((errs / total) * 100).toFixed(2) : 0,
    minutes: rows,
    slowest: Object.entries(routes).map(([k, r]) => ({ route: k, requests: r.n, errors: r.err, avg_ms: +(r.ms / r.n).toFixed(1) })).sort((a, b) => b.avg_ms - a.avg_ms).slice(0, 15),
    busiest: Object.entries(routes).map(([k, r]) => ({ route: k, requests: r.n })).sort((a, b) => b.requests - a.requests).slice(0, 10),
    recent_errors: recentErrors.slice(-20).reverse(),
    db: { size_mb: +((q.get('PRAGMA page_count').page_count * q.get('PRAGMA page_size').page_size) / 1048576).toFixed(2) },
  };
}
