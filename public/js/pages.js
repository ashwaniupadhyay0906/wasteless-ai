// WasteLess AI — public pages: /verify, /donate, /rsvp, /transparency, /api-docs (WAI v.1.02)
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
let LANG = (() => { try { return localStorage.getItem('wl_lang') || 'en'; } catch { return 'en'; } })();
let DICT = {};
const fill = (s, p) => (p ? s.replace(/\{(\w+)\}/g, (m, k) => (p[k] ?? m)) : s);
const t = (s, p) => fill((LANG !== 'en' && DICT[s]) || s, p);
const fmt = (n) => Number(n || 0).toLocaleString(LANG === 'hi' ? 'hi-IN' : 'en-IN');
const when = (s) => (s ? new Date(s.replace(' ', 'T') + (s.includes('Z') || s.includes('+') ? '' : 'Z')).toLocaleString(LANG === 'hi' ? 'hi-IN' : 'en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const qs = new URLSearchParams(location.search);
async function api(path, opts = {}) {
  const res = await fetch(path, { credentials: 'same-origin', ...opts, headers: { 'Content-Type': 'application/json', 'X-Lang': LANG, ...(opts.headers || {}) } });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(d.error || t('Request failed')), { details: d.details });
  return d;
}
const main = $('#main');
async function submit(form, fn) {
  const msg = $('.msg', form), btn = $('button[type=submit]', form);
  form.querySelectorAll('.invalid').forEach((x) => x.classList.remove('invalid'));
  msg.className = 'msg'; msg.textContent = ''; btn.disabled = true;
  try { const m = await fn(Object.fromEntries([...new FormData(form)].filter(([, v]) => v !== ''))); if (m) { msg.textContent = m; msg.classList.add('ok'); } }
  catch (e) { msg.textContent = e.message; msg.classList.add('err'); for (const k of Object.keys(e.details || {})) form.elements[k]?.classList.add('invalid'); }
  finally { btn.disabled = false; }
}

/* ---------------- verify a ledger record ---------------- */
async function verify() {
  const h = (qs.get('h') || '').trim().toLowerCase();
  main.innerHTML = `<h1>${esc(t('Verify a record'))}</h1><p class="muted">${esc(t('Every delivery, donor collection, receipt and certificate on WasteLess AI is written to a tamper-proof ledger. Paste the code from a certificate or receipt, or scan its QR code.'))}</p>
    <form class="form card" id="vf"><label>${esc(t('Code'))}<input name="h" value="${esc(h)}" placeholder="64 characters" required /></label><p class="msg"></p><button type="submit">${esc(t('Check'))}</button></form><div id="vr"></div>`;
  const show = async (code) => {
    const box = $('#vr');
    try {
      const r = await api('/api/public/verify/' + encodeURIComponent(code));
      const rows = Object.entries(r.payload).filter(([k]) => !['kind'].includes(k)).map(([k, v]) => `<tr><th>${esc(t(k.replace(/_/g, ' ')))}</th><td>${esc(v)}</td></tr>`).join('');
      box.innerHTML = `<div class="card"><h2 class="${r.intact && r.chain.ok ? 'ok' : 'bad'}">${r.intact && r.chain.ok ? '✔ ' + esc(t('Genuine record')) : '⚠ ' + esc(t('This record or the chain was changed'))}</h2>
        <p>${esc(t(String(r.kind).replace(/_/g, " ")))} · ${esc(when(r.created_at))}</p><table>${rows}</table><p class="muted small">${esc(t('Ledger entries checked: {n}', { n: fmt(r.chain.checked) }))}</p></div>`;
    } catch (e) { box.innerHTML = `<div class="card bad">${esc(e.message)}</div>`; }
  };
  $('#vf').addEventListener('submit', (e) => { e.preventDefault(); const c = e.target.h.value.trim().toLowerCase(); history.replaceState(null, '', '?h=' + c); show(c); });
  if (h) show(h);
}

/* ---------------- donate food (homes, weddings, events) ---------------- */
async function donate() {
  const token = qs.get('status');
  if (token) return donateStatus(token);
  const geo = await api('/api/public/geo').catch(() => ({ cities: [] }));
  const soon = new Date(Date.now() + 4 * 3600e3); const local = new Date(soon.getTime() - soon.getTimezoneOffset() * 60e3).toISOString().slice(0, 16);
  main.innerHTML = `<h1>${esc(t('Donate food'))}</h1><p class="muted">${esc(t('Extra food from a wedding, party, langar or your home? Tell us and a verified NGO nearby will collect it. No account needed.'))}</p>
    <form class="form card" id="df" novalidate>
      <div class="grid2"><label>${esc(t('Your name'))}<input name="name" required minlength="2" maxlength="80" /></label><label>${esc(t('Phone'))}<input name="phone" required inputmode="tel" placeholder="+91 98…" /></label></div>
      <div class="grid2"><label>${esc(t('Occasion'))}<select name="event_type">${[['wedding', 'Wedding'], ['party', 'Party / function'], ['religious', 'Langar / religious event'], ['corporate', 'Office event'], ['home', 'Home'], ['other', 'Other']].map(([v, l]) => `<option value="${v}">${esc(t(l))}</option>`).join('')}</select></label>
        <label>${esc(t('About how many people can it feed?'))}<input name="meals_estimate" type="number" min="1" max="5000" required /></label></div>
      <label>${esc(t('What food?'))}<textarea name="description" rows="2" required minlength="5" maxlength="500" placeholder="${esc(t('Dal, rice, paneer, rotis — packed in 4 large containers'))}"></textarea></label>
      <div class="grid2"><label>${esc(t('Good until'))}<input name="best_before" type="datetime-local" value="${local}" required /></label>
        <label>${esc(t('City'))}<select name="city_id"><option value="">—</option>${geo.cities.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></label></div>
      <label>${esc(t('Pickup address'))}<input name="address" required minlength="5" maxlength="200" /></label>
      <label class="chk"><input type="checkbox" name="is_veg" checked /> ${esc(t('Vegetarian'))}</label>
      <div><button type="button" class="ghost" id="gps">⌖ ${esc(t('Use my location'))}</button> <span class="muted small" id="gpsTxt"></span></div>
      <input type="hidden" name="lat" /><input type="hidden" name="lng" />
      <p class="muted small">${esc(t('Please share only food that was kept covered and safe. Do not share food that smells or looks spoiled.'))}</p>
      <p class="msg"></p><button type="submit">${esc(t('Find an NGO'))} →</button></form>`;
  const f = $('#df');
  $('#gps').onclick = () => navigator.geolocation?.getCurrentPosition((p) => { f.lat.value = p.coords.latitude; f.lng.value = p.coords.longitude; $('#gpsTxt').textContent = t('Location added'); }, () => { $('#gpsTxt').textContent = t('Location not available'); });
  f.addEventListener('submit', (e) => { e.preventDefault(); submit(f, async (d) => {
    const body = { name: d.name, phone: d.phone, event_type: d.event_type, description: d.description, meals_estimate: +d.meals_estimate, is_veg: !!d.is_veg, address: d.address,
      best_before: new Date(d.best_before).toISOString(), city_id: d.city_id ? +d.city_id : undefined, lat: d.lat ? +d.lat : undefined, lng: d.lng ? +d.lng : undefined };
    const r = await api('/api/public/donor-offers', { method: 'POST', body: JSON.stringify(body) });
    try { localStorage.setItem('wl_donor', r.token); } catch { /* blocked */ }
    location.href = '/donate?status=' + r.token; return '';
  }); });
}
async function donateStatus(token) {
  const load = async () => {
    try {
      const o = await api('/api/public/donor-offers/' + encodeURIComponent(token));
      const st = { open: t('Waiting for an NGO to accept…'), claimed: t('An NGO is coming to collect the food'), collected: t('Collected — thank you!'), expired: t('The time has passed and nobody could collect it. Sorry!'), cancelled: t('Cancelled') }[o.status];
      main.innerHTML = `<h1>${esc(t('Your food donation'))}</h1><div class="card"><h2>${esc(st)}</h2>
        ${o.ngo ? `<p><b>${esc(o.ngo.name)}</b>${o.ngo.phone ? ` · ☎ <a href="tel:${esc(o.ngo.phone)}">${esc(o.ngo.phone)}</a>` : ''}</p>` : ''}
        ${o.handover_code ? `<p>${esc(t('Give this code to the person who collects the food:'))}</p><p class="big-code">${esc(o.handover_code)}</p>` : ''}
        ${o.meals_delivered ? `<p class="ok">${esc(t('{n} meals will reach people.', { n: fmt(o.meals_delivered) }))}</p>` : ''}
        <p class="muted small">${esc(t('About {n} meals · good until {w}', { n: o.meals_estimate, w: when(o.best_before) }))}</p>
        ${['open', 'claimed'].includes(o.status) ? `<button class="ghost" id="cancel">${esc(t('Cancel the offer'))}</button>` : `<a class="btn" href="/donate">${esc(t('Donate again'))}</a>`}</div>`;
      $('#cancel')?.addEventListener('click', async () => { if (confirm(t('Cancel this offer?'))) { await api(`/api/public/donor-offers/${encodeURIComponent(token)}/cancel`, { method: 'POST' }).catch((e) => alert(e.message)); load(); } });
      return o.status;
    } catch (e) { main.innerHTML = `<div class="card bad">${esc(e.message)}</div>`; return 'error'; }
  };
  const s = await load();
  if (['open', 'claimed'].includes(s)) setInterval(load, 20000);
}

/* ---------------- hostel / mess RSVP ---------------- */
async function rsvp() {
  const code = qs.get('c');
  let info; try { info = await api('/api/public/rsvp/' + encodeURIComponent(code || '-')); } catch (e) { main.innerHTML = `<div class="card bad">${esc(e.message)}</div>`; return; }
  const member = (() => { try { return localStorage.getItem('wl_rsvp_' + code) || ''; } catch { return ''; } })();
  const days = [0, 1, 2].map((i) => { const d = new Date(Date.now() + (i + 1) * 864e5 - new Date().getTimezoneOffset() * 60e3); return d.toISOString().slice(0, 10); });
  main.innerHTML = `<h1>${esc(t('Will you eat at {org}?', { org: info.org }))}</h1><p class="muted">${esc(t('Tell the kitchen which meals you will eat, so less food is wasted. Your roll number is not stored — only a code made from it.'))}</p>
    <form class="form card" id="rf"><label>${esc(t('Roll number / room number'))}<input name="member" required minlength="2" maxlength="40" value="${esc(member)}" /></label>
      <label>${esc(t('Day'))}<select name="date">${days.map((d, i) => `<option value="${d}">${esc(i === 0 ? t('Tomorrow') : new Date(d).toLocaleDateString(LANG === 'hi' ? 'hi-IN' : 'en-IN', { weekday: 'long', day: 'numeric', month: 'short' }))}</option>`).join('')}</select></label>
      <div class="slots">${info.slots.map((s) => `<label><input type="checkbox" name="slot_${s}" checked /> ${esc(t(s.charAt(0).toUpperCase() + s.slice(1)))}</label>`).join('')}</div>
      <p class="muted small">${esc(t('Untick the meals you will skip.'))}</p><p class="msg"></p><button type="submit">${esc(t('Send'))}</button></form>`;
  const f = $('#rf');
  f.addEventListener('submit', (e) => { e.preventDefault(); submit(f, async (d) => {
    const answers = Object.fromEntries(info.slots.map((s) => [s, !!d['slot_' + s]]));
    const r = await api('/api/public/rsvp/' + encodeURIComponent(code), { method: 'POST', body: JSON.stringify({ member: d.member, date: d.date, answers }) });
    try { localStorage.setItem('wl_rsvp_' + code, d.member); } catch { /* blocked */ }
    return t(r.message);
  }); });
}

/* ---------------- public transparency report ---------------- */
async function transparency() {
  const r = await api('/api/public/transparency');
  const s = await api('/api/public/sponsors').catch(() => ({ sponsors: [] }));
  const max = Math.max(1, ...r.monthly.map((m) => m.meals || 0));
  main.innerHTML = `<h1>${esc(t('Transparency report'))}</h1><p class="muted">${esc(t('Live numbers from the platform database. Nothing here is typed in by hand.'))}</p>
    <div class="stats">${[[r.totals.meals, 'meals delivered'], [r.totals.rescues, 'rescues'], [r.totals.people, 'people served'], [r.totals.food_kg, 'kg food saved'], [r.totals.co2_kg, 'kg CO₂e avoided (estimate)'], [r.totals.water_l / 1000, 'm³ water footprint (estimate)']].map(([n, l]) => `<div><b>${fmt(Math.round(n))}</b><small>${esc(t(l))}</small></div>`).join('')}</div>
    <div class="card"><h2>${esc(t('Meals delivered per month'))}</h2>${r.monthly.length ? `<div class="bars">${r.monthly.map((m) => `<div style="height:${Math.round(((m.meals || 0) / max) * 100)}%" title="${m.month}: ${fmt(m.meals)}"><span>${esc(m.month.slice(5))}</span></div>`).join('')}</div><br>` : `<p class="muted">${esc(t('No deliveries yet'))}</p>`}</div>
    <div class="card"><h2>${esc(t('How we prove it'))}</h2><table>
      <tr><th>${esc(t('Food safety checks at pickup'))}</th><td class="num">${fmt(r.safety.passed)} / ${fmt(r.safety.checks)} ${esc(t('passed'))}</td></tr>
      <tr><th>${esc(t('Deliveries with a photo'))}</th><td class="num">${fmt(r.proof.with_photo)} / ${fmt(r.proof.deliveries)}</td></tr>
      <tr><th>${esc(t('Handovers confirmed with a code'))}</th><td class="num">${fmt(r.proof.with_otp)} / ${fmt(r.proof.deliveries)}</td></tr>
      <tr><th>${esc(t('Average time from accept to delivery'))}</th><td class="num">${r.avg_delivery_minutes === null ? '—' : fmt(r.avg_delivery_minutes) + ' min'}</td></tr>
      <tr><th>${esc(t('Ledger'))}</th><td class="num ${r.ledger.intact ? 'ok' : 'bad'}">${fmt(r.ledger.entries)} ${esc(t('entries'))} · ${esc(r.ledger.intact ? t('intact') : t('changed!'))}</td></tr></table>
      ${r.recent.length ? `<h3>${esc(t('Latest deliveries'))}</h3><table>${r.recent.map((x) => `<tr><td>${esc(when(x.at))}</td><td class="num">${fmt(x.meals)} ${esc(t('meals'))}</td><td><a class="code" href="/verify?h=${x.hash}">${x.hash.slice(0, 12)}…</a></td></tr>`).join('')}</table>` : ''}</div>
    <div class="card"><h2>${esc(t('Cities'))}</h2><table><tr><th>${esc(t('City'))}</th><th class="num">${esc(t('Organisations'))}</th><th class="num">${esc(t('Meals'))}</th></tr>${r.cities.map((c) => `<tr><td>${esc(c.name)} <span class="muted small">${esc(c.country)}${c.status !== 'live' ? ' · ' + esc(t('coming soon')) : ''}</span></td><td class="num">${fmt(c.orgs)}</td><td class="num">${fmt(c.meals)}</td></tr>`).join('')}</table></div>
    ${s.sponsors.length ? `<div class="card"><h2>${esc(t('Supported by'))}</h2>${s.sponsors.map((x) => `<p>${x.logo ? `<img src="/${esc(x.logo)}" alt="" loading="lazy" style="height:36px;vertical-align:middle;margin-right:8px">` : ''}<b>${x.url ? `<a href="${esc(x.url)}" rel="noopener" target="_blank">${esc(x.name)}</a>` : esc(x.name)}</b> ${x.note ? '· ' + esc(x.note) : ''}</p>`).join('')}</div>` : ''}
    <p class="muted small">${esc(t('CO₂ and water use standard factors: {a} kg food per meal, {b} kg CO₂e and {c} litres of water per kg of food.', { a: r.factors.meal_kg, b: r.factors.co2_per_kg, c: fmt(r.factors.water_l_per_kg) }))}</p>`;
}

/* ---------------- API documentation (from /api/openapi.json) ---------------- */
async function apiDocs() {
  const spec = await api('/api/openapi.json');
  const groups = {};
  for (const [p, ms] of Object.entries(spec.paths)) for (const [m, op] of Object.entries(ms)) (groups[op.tags[0]] ||= []).push([m.toUpperCase(), p]);
  main.innerHTML = `<h1>${esc(spec.info.title)} <small class="muted">v${esc(spec.info.version)}</small></h1><p>${esc(spec.info.description)}</p>
    <div class="card"><h2>${esc(t('Quick start'))}</h2><pre class="code">curl -H "X-API-Key: wl_xxxx" ${esc(location.origin)}/api/auth/me
curl -X POST -H "X-API-Key: wl_xxxx" -H "Content-Type: application/json" \\
  -d '{"date":"2025-03-14","items":[{"name":"Veg thali","sold":84}]}' ${esc(location.origin)}/api/integrations/pos/sales
curl -X POST -H "X-Device-Key: dev_xxxx" -H "Content-Type: application/json" -d '{"value":4.2}' ${esc(location.origin)}/api/iot/readings</pre>
    <p class="small">${esc(t('Webhook events'))}: <span class="code">${esc(spec['x-webhook-events'].join(', '))}</span>. ${esc(t('Each webhook is signed: X-WasteLess-Signature = sha256=HMAC(secret, body).'))}</p>
    <p class="small"><a href="/api/openapi.json">openapi.json</a> — ${esc(t('import it into Postman or Swagger UI.'))}</p></div>
    ${Object.entries(groups).sort().map(([g, list]) => `<details class="card"><summary>${esc(g)} <span class="muted small">(${list.length})</span></summary>${list.map(([m, p]) => `<div class="ep"><span class="m ${m}">${m}</span><span class="code">${esc(p)}</span></div>`).join('')}</details>`).join('')}`;
}

/* v1.22: the website header (same as the home page), with the website's own light / dark switch */
const LEAF = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#269b45" d="M3 21C3 9.5 10 3 21 3c0 11.5-6.5 18-18 18z"/><path d="M4.5 19.5 15 9" stroke="#a4f05a" stroke-width="1.6" fill="none"/></svg>';
function siteHeader() {
  const head = $('.pg-head'); if (!head) return;
  const sel = $('#langSel'); const here = location.pathname;
  const key = window.wlThemeKey || 'wl_theme_site';
  const cur = () => document.documentElement.dataset.theme === 'dark' || document.documentElement.dataset.theme === 'night' ? 'dark' : 'light';
  head.innerHTML = `<a href="/" class="pg-brand">${LEAF}<span id="brandName">WasteLess AI</span></a>
    <nav class="pg-nav" aria-label="${esc(t('Main'))}"><a href="/">${esc(t('Home'))}</a><a href="/#how">${esc(t('How it works'))}</a><a href="/transparency" class="${here === '/transparency' ? 'on' : ''}">${esc(t('Impact'))}</a><a href="/donate" class="${here === '/donate' ? 'on' : ''}">${esc(t('Donate food'))}</a><a href="/verify" class="${here === '/verify' ? 'on' : ''}">${esc(t('Verify'))}</a></nav>
    <div class="pg-tools"></div>`;
  const tools = $('.pg-tools', head);
  tools.append(sel);
  const tb = document.createElement('button'); tb.type = 'button'; tb.className = 'pg-icon';
  const paint = () => { tb.textContent = cur() === 'dark' ? '☾' : '☀'; tb.setAttribute('aria-label', t(cur() === 'dark' ? 'Switch to light' : 'Switch to dark')); };
  tb.onclick = () => { const n = cur() === 'dark' ? 'light' : 'dark'; document.documentElement.dataset.theme = n; try { localStorage.setItem(key, n); } catch { /* blocked */ } paint(); };
  paint(); tools.append(tb);
  tools.insertAdjacentHTML('beforeend', `<a class="btn pg-login" href="/?login=1">${esc(t('Login'))}</a><a class="btn pg-join" href="/?register=provider">${esc(t('Join the Network'))} →</a>`);
}

(async () => {
  const sel = $('#langSel');
  const { languages = [] } = await api('/api/public/languages').catch(() => ({}));
  for (const l of languages) if (![...sel.options].some((o) => o.value === l.code)) sel.insertAdjacentHTML('beforeend', `<option value="${esc(l.code)}">${esc(l.code.toUpperCase())}</option>`);
  sel.value = [...sel.options].some((o) => o.value === LANG) ? LANG : 'en'; LANG = sel.value;
  const dir = languages.find((l) => l.code === LANG)?.dir; document.documentElement.dir = dir || 'ltr'; document.documentElement.lang = LANG === 'hinglish' ? 'en' : LANG;
  if (LANG !== 'en') DICT = (await api('/api/public/i18n/' + LANG).catch(() => ({ phrases: {} }))).phrases || {};
  sel.onchange = () => { try { localStorage.setItem('wl_lang', sel.value); } catch { /* blocked */ } document.cookie = `wl_lang=${sel.value}; path=/; max-age=31536000; SameSite=Lax`; location.reload(); };
  document.querySelectorAll('.pg-foot a').forEach((a) => { a.textContent = t(a.textContent); });
  siteHeader();
  const page = document.body.dataset.page;
  try { await ({ verify, donate, rsvp, transparency, 'api-docs': apiDocs })[page](); document.title = `${t(document.title.split(' · ')[0])} · WasteLess AI`; }
  catch (e) { main.innerHTML = `<div class="card bad">${esc(e.message)}</div>`; }
})();
