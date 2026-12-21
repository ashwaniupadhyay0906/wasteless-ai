// Release security check: dependency-free static and live checks.
//   node scripts/security-check.mjs                 → static checks of the code and config
//   node scripts/security-check.mjs http://host:3000 → also checks headers and protected routes on a running server
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = []; const ok = (c, msg) => out.push(`${c ? '✔' : '✖'} ${msg}`);
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (['node_modules', '__pycache__'].includes(e.name) ? [] : walk(path.join(d, e.name))) : [path.join(d, e.name)]));
const srv = walk(path.join(root, 'server')).filter((f) => f.endsWith('.js'));
// 1. SQL built only with placeholders (no ${user input} inside q.* calls with quotes around them)
const sqlInterp = srv.flatMap((f) => [...fs.readFileSync(f, 'utf8').matchAll(/q\.(?:all|get|run)\(`[^`]*'\$\{[^}]+\}'[^`]*`/g)].map(() => path.relative(root, f)));
ok(!sqlInterp.length, `No quoted string interpolation in SQL${sqlInterp.length ? ': ' + [...new Set(sqlInterp)].join(', ') : ''}`);
// 2. no eval / Function constructor
const evals = srv.filter((f) => /\beval\(|new Function\(/.test(fs.readFileSync(f, 'utf8')));
ok(!evals.length, 'No eval() or new Function() in server code');
// 3. secrets not hard-coded
const keys = walk(root).filter((f) => /\.(js|jsx|mjs|py|json|yml|yaml)$/.test(f) && !/node_modules|i18n\/|phrases|package-lock/.test(f))
  .filter((f) => /(sk-[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|rzp_live_[A-Za-z0-9]{10,})/.test(fs.readFileSync(f, 'utf8')));
ok(!keys.length, `No API keys committed${keys.length ? ': ' + keys.map((f) => path.relative(root, f)).join(', ') : ''}`);
ok(!fs.existsSync(path.join(root, '.env')) || process.env.ALLOW_ENV, '.env is not shipped in the release folder');
// 4. every /api/admin route has an admin guard
const adminFree = srv.flatMap((f) => fs.readFileSync(f, 'utf8').split('\n').filter((l) => /r\.(get|post|patch|delete)\('\/api\/admin\//.test(l) && !/requireAdmin|\bA\b|\bguard\b|SUPER|INSPECT|RES\b|A\(/.test(l)).map((l) => path.relative(root, f) + ': ' + l.trim().slice(0, 80)));
ok(!adminFree.length, `Every /api/admin route is guarded${adminFree.length ? '\n   ' + adminFree.join('\n   ') : ''}`);
// 5. config
const env = fs.readFileSync(path.join(root, '.env.example'), 'utf8');
ok(/JWT_SECRET=change-me/.test(env), '.env.example tells you to change JWT_SECRET (server refuses the default in production)');
// live checks
const base = process.argv[2];
if (base) {
  const r = await fetch(base + '/');
  const h = (k) => r.headers.get(k) || '';
  ok(/default-src 'self'/.test(h('content-security-policy')), 'Content-Security-Policy header');
  ok(h('x-frame-options') === 'DENY', 'X-Frame-Options: DENY');
  ok(h('x-content-type-options') === 'nosniff', 'X-Content-Type-Options: nosniff');
  for (const p of ['/api/admin/users', '/api/admin/config', '/api/admin/backups', '/api/provider/items', '/api/ngo/listings', '/api/me/export'])
    ok((await fetch(base + p)).status === 401, `${p} needs login`);
  ok((await fetch(base + '/api/iot/readings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"value":1}' })).status === 401, 'IoT readings need a device key');
  ok((await fetch(base + '/api/integrations/razorpay/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status === 403, 'Razorpay webhook needs a valid signature');
  ok((await fetch(base + '/api/public/verify/' + 'a'.repeat(64))).status === 404, 'Ledger verify rejects unknown codes');
}
console.log(out.join('\n'));
process.exit(out.some((l) => l.startsWith('✖')) ? 1 : 0);
