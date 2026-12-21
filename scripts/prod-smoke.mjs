// Production smoke test: run this against the live server after every deploy.
//
//   BASE_URL=https://your-domain.org node scripts/prod-smoke.mjs
//   BASE_URL=https://your-domain.org ADMIN_EMAIL=you@x.org ADMIN_PASSWORD='...' node scripts/prod-smoke.mjs
//
// Read-only except for one login attempt per check. It never creates, edits or deletes data.
// Exit code 0 = every check passed; 1 = at least one failed (the failing line says what to look at).

const BASE = (process.env.BASE_URL || '').replace(/\/+$/, '');
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || '';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';

if (!BASE) {
  console.error('Set BASE_URL, for example BASE_URL=https://your-domain.org node scripts/prod-smoke.mjs');
  process.exit(2);
}

const results = [];
const check = async (name, fn) => {
  try {
    const detail = await fn();
    results.push({ ok: true, name, detail: detail || '' });
  } catch (e) {
    results.push({ ok: false, name, detail: e.message });
  }
};
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };
const get = (path, init = {}) => fetch(BASE + path, { redirect: 'manual', ...init });
const postJson = (path, body, headers = {}) =>
  get(path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

// 1. Server is up and reachable over the expected address
await check('Health endpoint answers', async () => {
  const r = await get('/api/health');
  expect(r.status === 200, `status ${r.status}`);
  const j = await r.json();
  expect(j.ok === true, 'ok flag missing');
  return 'ok';
});

// 2. Public website
await check('Landing page loads', async () => {
  const r = await get('/');
  expect(r.status === 200, `status ${r.status}`);
  const html = await r.text();
  expect(!/portal\s*[:=]\s*['"]admin['"]/.test(html), 'landing page mentions the admin portal login');
  expect(!/href=["']\/admin["']/.test(html), 'landing page links to /admin');
  return 'no admin login on landing page';
});

await check('Public data endpoints return JSON', async () => {
  for (const p of ['/api/public/impact', '/api/public/stories', '/api/public/sponsors']) {
    const r = await get(p);
    expect(r.status === 200, `${p} status ${r.status}`);
    const ct = r.headers.get('content-type') || '';
    expect(ct.includes('application/json'), `${p} content-type ${ct}`);
  }
  return 'impact, stories, sponsors';
});

// 3. Admin sign-in page is separate and hidden from search engines
await check('Admin sign-in page is separate and noindex', async () => {
  const r = await get('/admin');
  expect(r.status === 200, `status ${r.status}`);
  const html = await r.text();
  expect(/<meta[^>]+name=["']robots["'][^>]+noindex/i.test(html), 'noindex meta missing');
  return 'noindex present';
});

// 4. Security headers
await check('Content-Security-Policy blocks inline scripts', async () => {
  const r = await get('/');
  const csp = r.headers.get('content-security-policy') || '';
  expect(csp, 'no CSP header');
  const scriptSrc = (csp.match(/script-src([^;]*)/) || [])[1] || '';
  expect(scriptSrc.includes("'self'"), "script-src lacks 'self'");
  expect(!scriptSrc.includes("'unsafe-inline'"), "script-src allows 'unsafe-inline'");
  return 'strict script-src';
});

await check('HTTPS and HSTS in place', async () => {
  if (!BASE.startsWith('https://')) throw new Error('BASE_URL is not https; production must use https');
  const r = await get('/');
  expect(r.headers.get('strict-transport-security'), 'HSTS header missing');
  return 'https + HSTS';
});

// 5. Protected routes refuse anonymous access
await check('Anonymous access to admin API is refused', async () => {
  const r = await get('/api/admin/config');
  expect(r.status === 401 || r.status === 403, `expected 401/403, got ${r.status}`);
  return `status ${r.status}`;
});

await check('Unknown API route returns JSON 404', async () => {
  const r = await get('/api/this-route-does-not-exist');
  expect(r.status === 404, `status ${r.status}`);
  return 'ok';
});

// 6. Login portals are separate (only if admin credentials are supplied)
if (ADMIN_EMAIL && ADMIN_PASSWORD) {
  await check('Admin account is refused on the public login', async () => {
    const r = await postJson('/api/auth/login', { email: ADMIN_EMAIL, password: ADMIN_PASSWORD, portal: 'public' });
    expect(r.status === 401, `expected 401, got ${r.status}`);
    return 'refused';
  });

  await check('Admin account signs in on the admin portal', async () => {
    const r = await postJson('/api/auth/login', { email: ADMIN_EMAIL, password: ADMIN_PASSWORD, portal: 'admin' });
    expect(r.status === 200, `expected 200, got ${r.status}`);
    const j = await r.json();
    // Either a session is issued, or a 2-step code is required (both are correct behaviour)
    expect(j.challenge || j.user || j.ok || j.csrf, 'unexpected login response');
    return j.challenge ? 'password accepted, 2-step code required' : 'signed in';
  });
} else {
  results.push({ ok: null, name: 'Login portal checks', detail: 'skipped: set ADMIN_EMAIL and ADMIN_PASSWORD to run' });
}

// Report
const icon = (r) => (r.ok === null ? '–' : r.ok ? '✔' : '✖');
console.log(`\nWasteLess AI production smoke test — ${BASE}\n`);
for (const r of results) console.log(`${icon(r)} ${r.name}${r.detail ? `  (${r.detail})` : ''}`);
const failed = results.filter((r) => r.ok === false).length;
const passed = results.filter((r) => r.ok === true).length;
console.log(`\n${passed} passed, ${failed} failed, ${results.length - passed - failed} skipped`);
process.exit(failed ? 1 : 0);
