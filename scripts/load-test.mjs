// Simple load test (no dependencies). Run against a staging server, never production:
//   node scripts/load-test.mjs http://localhost:3000 30 20
// = 30 seconds, 20 parallel virtual users hitting the public pages and APIs.
const [base = 'http://localhost:3000', secs = '20', vus = '10'] = process.argv.slice(2);
const paths = ['/api/health', '/api/public/impact', '/api/public/ticker', '/api/public/transparency', '/api/public/geo', '/api/public/leaderboard', '/', '/api/public/site?lang=en'];
const lat = [], codes = {}; let n = 0, errors = 0;
const end = Date.now() + +secs * 1000;
async function vu() {
  while (Date.now() < end) {
    const p = paths[Math.floor(Math.random() * paths.length)], t0 = performance.now();
    try { const r = await fetch(base + p); await r.arrayBuffer(); codes[r.status] = (codes[r.status] || 0) + 1; if (r.status >= 500) errors++; }
    catch { errors++; codes.network = (codes.network || 0) + 1; }
    lat.push(performance.now() - t0); n++;
  }
}
await Promise.all(Array.from({ length: +vus }, vu));
lat.sort((a, b) => a - b);
const q = (x) => lat[Math.min(lat.length - 1, Math.floor(x * lat.length))].toFixed(1);
console.log(JSON.stringify({ base, seconds: +secs, users: +vus, requests: n, rps: +(n / +secs).toFixed(1), errors, codes, p50_ms: +q(0.5), p95_ms: +q(0.95), p99_ms: +q(0.99) }, null, 1));
process.exit(errors > n * 0.01 ? 1 : 0);
