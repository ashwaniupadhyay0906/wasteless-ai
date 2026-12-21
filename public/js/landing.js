// WasteLess AI — landing page. All text, slides, FAQ and pages come from Admin → Website content (/api/public/site).
// v1.02: live map, Try the AI, impact calculator, ticker, country/city + waiting list, referral links, emergency banner.
// v1.01: English / हिन्दी / Hinglish, themes, branding (logo + favicon), cookie sessions with two-step verification.
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
/* ---------------- language ---------------- */
const LANGS = ['en', 'hi', 'hinglish']; const LANG_DIR = {};
let LANG = (() => { try { const l = localStorage.getItem('wl_lang') || (document.cookie.match(/wl_lang=(\w+)/) || [])[1]; return LANGS.includes(l) ? l : 'en'; } catch { return 'en'; } })();
let DICT = {}, CSRF = '';
const loc = () => (LANG === 'hi' ? 'hi-IN' : 'en-IN');
const fill = (s, p) => (p ? s.replace(/\{(\w+)\}/g, (m, k) => (p[k] ?? m)) : s);
function t(phrase, p) { return fill((LANG !== 'en' && DICT[phrase]) || phrase, p); }
// translate a server message (exact phrase, then {placeholder} patterns)
function tr(text) {
  if (LANG === 'en' || !text) return text;
  if (DICT[text]) return DICT[text];
  for (const [k, v] of Object.entries(DICT)) {
    if (!k.includes('{')) continue;
    const names = []; const re = new RegExp('^' + k.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\\?\{(\w+)\\?\}/g, (m, n) => { names.push(n); return '(.+?)'; }) + '$');
    const m = text.match(re); if (m) return fill(v, Object.fromEntries(names.map((n, i) => [n, m[i + 1]])));
  }
  return text;
}
async function loadLang(l) {
  LANG = LANGS.includes(l) ? l : 'en';
  DICT = LANG === 'en' ? {} : (await api('/api/public/i18n/' + LANG).catch(() => ({ phrases: {} }))).phrases;
  try { localStorage.setItem('wl_lang', LANG); } catch {}
  document.cookie = `wl_lang=${LANG}; path=/; max-age=31536000; SameSite=Lax`;
  document.documentElement.lang = LANG === 'hinglish' ? 'en' : LANG; document.documentElement.dir = LANG_DIR[LANG] || 'ltr';
}
function applyI18n(root = document) {
  for (const el of root.querySelectorAll('[data-i18n]')) { if (!el.dataset.en) el.dataset.en = el.textContent.trim(); el.textContent = t(el.dataset.en); }
  for (const el of root.querySelectorAll('[data-i18n-aria]')) el.setAttribute('aria-label', t(el.dataset.i18nAria));
  if (root === document) { try { renderCredit(); } catch { /* branding not loaded yet */ } }
}
const fmt = (n) => Number(n).toLocaleString(loc());

/* ---------------- theme ---------------- */
const THEMES = ['system', 'dark', 'light', 'night', 'contrast'];
function applyTheme(th) {
  const v = th === 'system' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : th;
  document.documentElement.dataset.theme = v;
  try { localStorage.setItem(window.wlThemeKey || 'wl_theme_site', th); } catch {}
}
let THEME = (() => { try { return localStorage.getItem(window.wlThemeKey || 'wl_theme_site') || ''; } catch { return ''; } })();
applyTheme(THEMES.includes(THEME) ? THEME : 'light');
const img = (p) => (/^(assets|uploads)\//.test(p || '') ? '/' + p : '');

async function api(path, opts = {}) {
  const res = await fetch(path, { credentials: 'same-origin', ...opts, headers: { 'Content-Type': 'application/json', 'X-Lang': LANG, ...(CSRF ? { 'X-CSRF-Token': CSRF } : {}), ...(opts.headers || {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || t('Request failed')), { details: data.details, status: res.status });
  return data;
}

let SITE = { content: {}, slides: [], faqs: [], version: null };
const C = (k) => SITE.content[k] || {};

/* ---------------- nav ---------------- */
const nav = $('#nav');
const onScroll = () => nav.classList.toggle('solid', scrollY > 30);
addEventListener('scroll', onScroll, { passive: true }); onScroll();
const burger = $('#burger'), links = $('#navLinks');
burger.addEventListener('click', () => {
  const open = !links.classList.contains('open');
  links.classList.toggle('open', open); burger.setAttribute('aria-expanded', open);
});

/* ---------------- hero slideshow (v1.07: photos fade every few seconds; set in Admin → Website content) ---------------- */
const hero = $('#s-hero'), slidesEl = $('#slides'), progress = $('#progress');
let SLIDES = [], DURATION = 2000, cur = -1, timer = null, paused = false, hoverPause = false;
const FOCUS = { center: 'center 43%', left: '20% center', right: '80% center', top: 'center 15%', bottom: 'center 85%' };
function buildSlides(list) {
  SLIDES = list.filter((s) => img(s.image));
  if (!SLIDES.length) SLIDES = [{ image: 'assets/slide-chef.webp', caption: '' }];
  slidesEl.innerHTML = ''; progress.innerHTML = ''; cur = -1;
  SLIDES.forEach((s, i) => {
    const d = document.createElement('div');
    d.className = 'slide';
    d.innerHTML = `<img src="${esc(img(s.image))}" alt="${esc(s.alt || '')}" ${i ? 'loading="lazy"' : 'fetchpriority="high"'} decoding="async" style="object-position:${FOCUS[s.focus] || FOCUS.center}">`;
    slidesEl.appendChild(d);
    const b = document.createElement('button');
    b.setAttribute('role', 'tab'); b.setAttribute('aria-label', t('Photo {n}', { n: i + 1 }));
    b.addEventListener('click', () => go(i));
    progress.appendChild(b);
  });
  progress.hidden = SLIDES.length < 2;
  go(0);
}
function go(i) {
  const n = SLIDES.length; i = (i + n) % n;
  if (i === cur) return;
  const slides = slidesEl.children, dots = progress.children;
  if (cur >= 0 && slides[cur]) slides[cur].classList.remove('on');
  const im = slides[i].firstChild; im.style.animation = 'none'; void im.offsetWidth; im.style.animation = '';
  slides[i].classList.add('on');
  [...dots].forEach((b, k) => b.setAttribute('aria-selected', k === i));
  cur = i;
  const nx = slides[(i + 1) % n].firstChild; if (nx.loading === 'lazy') nx.loading = 'eager';
  schedule();
}
function schedule() { clearTimeout(timer); if (!paused && !hoverPause && !reduceMotion && SLIDES.length > 1) timer = setTimeout(() => go(cur + 1), DURATION); }
// the slideshow waits while the mouse is over the photo, and when the tab is hidden
hero.addEventListener('mouseenter', () => { hoverPause = true; clearTimeout(timer); });
hero.addEventListener('mouseleave', () => { hoverPause = false; schedule(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) clearTimeout(timer); else schedule(); });
let tx0 = null;
hero.addEventListener('touchstart', (e) => { tx0 = e.touches[0].clientX; }, { passive: true });
hero.addEventListener('touchend', (e) => {
  if (tx0 === null) return; const dx = e.changedTouches[0].clientX - tx0; tx0 = null;
  if (Math.abs(dx) > 50) go(cur + (dx < 0 ? 1 : -1));
});
if (reduceMotion) paused = true;
buildSlides([{ image: 'assets/slide-chef.webp', caption: '', alt: '' }]); // instant first paint, replaced by CMS slides

/* ---------------- apply CMS content ---------------- */
// v1.07: buttons whose destination is set in the CMS (signup / login / donate / #section / page / https)
function linkHref(v) { return v === 'donate' ? '/donate' : v === 'signup' || v === 'login' ? '#' : v || '#'; }
document.addEventListener('click', (e) => {
  const a = e.target.closest('[data-link]'); if (!a) return;
  const v = a.dataset.link || '';
  if (v === 'signup' || v === 'login') { e.preventDefault(); openAuth(v); }
  else if (v.startsWith('#')) { e.preventDefault(); openPanel(v.slice(1)); }
});
function setLink(el, v) { if (!el) return; el.dataset.link = v || ''; el.setAttribute('href', linkHref(v)); if (/^https:/.test(v || '')) { el.target = '_blank'; el.rel = 'noopener noreferrer'; } else { el.removeAttribute('target'); el.removeAttribute('rel'); } }

// v1.07: section order, visibility, background and alignment from Admin → Website content → Sections & order
function applyLayout() {
  const lay = C('layout'); if (!lay.order) return;
  const box = $('#sections');
  let alt = false;
  for (const k of lay.order) {
    const sec = $('#s-' + k); if (!sec) continue;
    box.appendChild(sec);
    const cfg = lay.sections?.[k] || {};
    const off = cfg.enabled === false || sec.dataset.empty === '1';
    sec.hidden = off;
    if (k !== 'hero') {
      sec.classList.remove('bg-plain', 'bg-alt', 'bg-glow', 'al-left', 'al-center');
      let bg = cfg.background || 'auto';
      if (!off && bg === 'auto') { bg = alt ? 'alt' : 'plain'; }
      if (!off) alt = bg === 'plain' ? true : bg === 'alt' ? false : alt;
      sec.classList.add('bg-' + bg, 'al-' + (cfg.align || 'left'));
    }
  }
  // menu items of hidden sections disappear (a menu group without items disappears too)
  const nv = C('nav');
  $$('.hdr-nav [data-panel]').forEach((b) => { const k = b.dataset.panel; const sec = $('#s-' + k); b.hidden = k !== 'hero' && (!sec || sec.hidden || nv[k] === false); });
  $$('.hdr-nav [data-dd]').forEach((d) => { d.hidden = !$$('.dd-menu [data-panel]', d).some((b) => !b.hidden); });
  $$('.foot [data-panel]').forEach((b) => { const sec = $('#s-' + b.dataset.panel); if (sec) b.hidden = sec.hidden; });
}

function applySite() {
  const h = C('hero'), seo = C('seo');
  if (seo.title) document.title = seo.title;
  if (seo.description) $('meta[name=description]').setAttribute('content', seo.description);
  const set = (id, v) => { const el = $('#' + id); if (el && v !== undefined && v !== null) el.textContent = v; };
  set('heroBadge', h.badge); set('hl1', h.line1); set('hl2', h.line2); set('hl3', h.accent); set('heroLead', h.lead);
  set('ctaPrimary', h.cta_primary); set('ctaSecondary', h.cta_secondary);
  setLink($('#ctaPrimaryBtn'), h.cta_primary_link ?? 'signup'); setLink($('#ctaSecondaryBtn'), h.cta_secondary_link ?? '#how');
  $('#headline').setAttribute('aria-label', [h.line1, h.line2, h.accent].filter(Boolean).join(' '));
  $('#heroCards').hidden = h.show_forecast_card === false;
  $('#heroStats').hidden = h.show_stats === false;
  DURATION = Math.max(2, Math.min(30, Number(h.slide_seconds) || 2)) * 1000;
  if (SITE.slides.length) buildSlides(SITE.slides);

  // 4-step strip (How it works)
  const flow = Array.isArray(SITE.content.flow) ? SITE.content.flow : [];
  $('#flowTrack').innerHTML = flow.slice(0, 6).map((f, i) => `<div class="flow-step rv"><span class="fi">${String(i + 1).padStart(2, '0')}</span><b>${esc(f.title)}</b><small>${esc(f.text)}</small></div>`).join('');
  fillSections();
  applyLayout();
  if (SITE.preview && !$('#previewBar')) document.body.insertAdjacentHTML('afterbegin', `<div class="preview-bar" id="previewBar" role="status">${esc(t('Preview: you are seeing unpublished drafts. Visitors still see the published website.'))}</div>`);
  applyI18n();
  reveal();

  // announcement bar
  const an = C('announcement');
  let dismissed = false; try { dismissed = sessionStorage.getItem('wl_ann') === an.text; } catch {}
  if (an.enabled && an.text && !dismissed) {
    $('#announceText').textContent = an.text;
    $('#announceMore').hidden = !PANELS[an.link_panel];
    $('#announceMore').onclick = () => openPanel(an.link_panel);
    $('#announce').hidden = false; document.body.classList.add('has-announce');
  }
  // maintenance mode (login still works for admins)
  const mt = C('maintenance');
  if (mt.enabled) { $('#maintText').textContent = mt.message || ''; $('#maint').hidden = false; }
}
// reveal cards as they scroll into view
const revealIO = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); revealIO.unobserve(e.target); } }), { threshold: 0.15 });
function reveal() { $$('.rv:not(.in)').forEach((el) => revealIO.observe(el)); }
$('#announceClose').addEventListener('click', () => {
  $('#announce').hidden = true; document.body.classList.remove('has-announce');
  try { sessionStorage.setItem('wl_ann', C('announcement').text); } catch {}
});

/* ---------------- live data: forecast card + impact ---------------- */
function sparkline(points) {
  const W = 300, H = 90, pad = 6;
  const ys = points.map((p) => p.predicted);
  const min = Math.min(...ys), max = Math.max(...ys), span = max - min || 1;
  const xy = points.map((p, i) => [pad + (i * (W - 2 * pad)) / Math.max(1, points.length - 1), H - pad - ((p.predicted - min) / span) * (H - 2 * pad - 10)]);
  const d = xy.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
  return `<svg class="fc-chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
    <defs><linearGradient id="fcGrad" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#a3f060" stop-opacity=".35"/><stop offset="1" stop-color="#a3f060" stop-opacity="0"/></linearGradient></defs>
    <path class="area" d="${d} L ${xy.at(-1)[0]} ${H} L ${xy[0][0]} ${H} Z"/>
    <path class="ln" pathLength="1" d="${d}"/>
    ${xy.map((p, i) => `<circle cx="${p[0]}" cy="${p[1]}" r="3" style="animation-delay:${1.4 + i * 0.15}s"/>`).join('')}
  </svg>`;
}
function countUp(el, to, ms = 1400) {
  if (!el) return; to = +to || 0;
  if (reduceMotion) { el.textContent = fmt(to); return; }
  const t0 = performance.now();
  const step = (t) => { const k = Math.min(1, (t - t0) / ms); el.textContent = fmt(Math.round(to * (1 - Math.pow(1 - k, 3)))); if (k < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}
// v1.07: every number below comes from the database. Missing data shows an honest empty state, never a made-up value.
const DAYNAME = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString(loc(), { weekday: 'short', timeZone: 'UTC' });
async function loadLive() {
  let preview = null, forecastOk = true;
  try { preview = (await api('/api/public/forecast-preview')).preview; } catch { forecastOk = false; }
  // hero forecast card
  if (preview) {
    const day = new Date(preview.date + 'T00:00:00Z').toLocaleDateString(loc(), { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' });
    $('#fcSub').textContent = t('Network-wide · {day}', { day }); $('#fcSub').removeAttribute('data-i18n');
    $('#fcBody').innerHTML = `
      <div class="fc-big"><b><i data-count="${preview.predicted}">0</i> ${esc(t('meals'))}</b><span>${esc(t('expected tomorrow'))}</span></div>
      ${preview.trend.length > 1 ? sparkline(preview.trend) : ''}
      <div class="fc-row"><span>${esc(t('Recommended preparation'))}</span><b><span data-count="${preview.recommended}">0</span> ${esc(t('meals'))}</b></div>
      <div class="fc-row"><span>${esc(t('Waste risk'))}</span><span class="risk ${esc(preview.risk_level)}">${esc(t(preview.risk_level))}</span></div>`;
    $$('#fcBody [data-count]').forEach((el) => countUp(el, +el.dataset.count));
  } else if (!forecastOk) $('#fcBody').innerHTML = `<div class="fc-empty"><p>${esc(t('The forecast is unavailable right now.'))}</p></div>`;

  // AI forecasting section: real 7-day network forecast, or an honest empty state
  const ins = C('insights');
  $('#insNote').textContent = ins.note || '';
  if (preview && preview.trend.length) {
    const max = Math.max(...preview.trend.map((d) => d.predicted)) || 1;
    $('#insSub').textContent = t('Model v{v} · {n} menu items · meals expected per day', { v: preview.model.version, n: preview.items });
    $('#insChart').innerHTML = `<div class="bar-chart rv">${preview.trend.map((d) => `<span class="bar-col"><b>${fmt(Math.round(d.predicted))}</b><span class="bar" style="--h:${Math.max(4, Math.round((d.predicted / max) * 82))}%" title="${esc(DAYNAME(d.date))}: ${fmt(Math.round(d.predicted))}"></span></span>`).join('')}</div>
      <div class="days">${preview.trend.map((d) => `<span>${esc(DAYNAME(d.date))}</span>`).join('')}</div>`;
    $('#insBoxes').innerHTML = `<div class="recommend"><small>${esc(t('Recommended preparation · tomorrow'))}</small><strong>${fmt(preview.recommended)} ${esc(t('meals'))}</strong></div>
      <div class="recommend"><small>${esc(t('Waste risk'))}</small><strong>${esc(t(preview.risk_level))} <em>· ${esc(t('from the active model'))}</em></strong></div>`;
  } else {
    $('#insSub').textContent = '';
    $('#insChart').innerHTML = `<div class="empty-state"><span aria-hidden="true">📈</span><b>${esc(t('Data not available yet'))}</b><p>${esc(forecastOk ? t('The forecast chart appears when partner kitchens have about two weeks of daily logs and a model has been trained.') : t('The forecast is unavailable right now.'))}</p></div>`;
    $('#insBoxes').innerHTML = '';
  }
  reveal();

  // hero numbers: meals and partners are counted; kg and CO₂ are estimates from the published factors
  const S = { meals: $('#stMeals'), kg: $('#stKg'), partners: $('#stPartners'), co2: $('#stCo2') };
  try {
    const [im, tp] = await Promise.all([api('/api/public/impact'), api('/api/public/transparency')]);
    FACTORS = tp.factors || FACTORS;
    countUp(S.meals, im.meals); countUp(S.partners, im.partners);
    countUp(S.kg, Math.round(tp.totals.food_kg || 0)); countUp(S.co2, Math.round(tp.totals.co2_kg || 0));
    Object.values(S).forEach((el) => el.classList.remove('na'));
    const note = $('#statsNote');
    note.innerHTML = im.meals ? `${esc(t('Meals and partners are counted from confirmed deliveries. kg and CO₂e are estimates:'))} <a href="/transparency">${esc(t('how we calculate'))}</a>`
      : esc(t('No deliveries have been confirmed yet. These numbers fill in as partners confirm deliveries.'));
    note.hidden = false;
  } catch {
    Object.values(S).forEach((el) => { el.textContent = t('Not available'); el.classList.add('na'); });
    $('#statsNote').textContent = t('Live numbers are unavailable right now.'); $('#statsNote').hidden = false;
  }
}

/* ---------------- v1.02: ticker, live map, try the AI, calculator ---------------- */
let FACTORS = { meal_kg: 0.4, co2_per_kg: 2.5, water_l_per_kg: 1000 }, CALC = null;
async function loadTicker() {
  try {
    const d = await api('/api/public/ticker'); const tk = $('#ticker');
    if (!d.meals) { tk.hidden = true; return; }
    const items = [t('{n} meals saved', { n: fmt(d.meals) }), t('{n} kg food rescued', { n: fmt(d.food_kg) }), t('{n} kg CO₂e avoided', { n: fmt(d.co2_kg) }), d.meals_today ? t('{n} meals today', { n: fmt(d.meals_today) }) : null, d.open_listings ? t('{n} listings open now', { n: d.open_listings }) : null].filter(Boolean);
    tk.innerHTML = `<div class="tk-track">${[...items, ...items].map((x) => `<span>● ${esc(x)}</span>`).join('')}</div>`; tk.hidden = false;
  } catch { /* hidden */ }
}
async function loadLiveMap() {
  const tr_ = await api('/api/public/transparency').catch(() => null); if (!tr_) return;
  FACTORS = tr_.factors || FACTORS;
  $('#liveTicker').innerHTML = [[tr_.totals.meals, 'meals delivered'], [tr_.totals.food_kg, 'kg food saved'], [tr_.totals.co2_kg, 'kg CO₂e avoided'], [tr_.ledger.entries, 'entries in the public ledger']].map(([n, l]) => `<div><b data-count="${n}">0</b><small>${esc(t(l))}</small></div>`).join('');
  $$('#liveTicker [data-count]').forEach((el) => countUp(el, +el.dataset.count));
  const pts = tr_.cities.filter((c) => c.lat !== null && c.lng !== null);
  const box = $('#liveMap');
  if (!pts.length) box.innerHTML = `<p class="muted">${esc(t('Cities will appear here as they join.'))}</p>`;
  else {
    try {
      if (!window.L) { await new Promise((res, rej) => { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css'; document.head.appendChild(l); const sc = document.createElement('script'); sc.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'; sc.onload = res; sc.onerror = rej; document.head.appendChild(sc); }); }
      box.innerHTML = '';
      const map = window.L.map(box, { scrollWheelZoom: false }).setView([pts[0].lat, pts[0].lng], 5);
      window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '© OpenStreetMap' }).addTo(map);
      const max = Math.max(1, ...pts.map((c) => c.meals));
      for (const c of pts) window.L.circleMarker([c.lat, c.lng], { radius: 6 + 18 * Math.sqrt(c.meals / max), color: c.status === 'live' ? '#a3f060' : '#ffc46b', fillOpacity: 0.55, className: 'pulse-dot' }).addTo(map).bindPopup(`<b>${esc(c.name)}</b><br>${fmt(c.meals)} ${esc(t('meals'))} · ${c.orgs} ${esc(t('organisations'))}${c.status !== 'live' ? '<br>' + esc(t('coming soon')) : ''}`);
      if (pts.length > 1) map.fitBounds(pts.map((c) => [c.lat, c.lng]), { padding: [30, 30] });
    } catch { box.innerHTML = pts.map((c) => `<span class="chip">${esc(c.name)} · ${fmt(c.meals)}</span>`).join(' '); }
  }
  const lb = await api('/api/public/leaderboard').catch(() => null);
  if (lb) $('#liveBoard').innerHTML = `<div class="grid2">${[['providers', 'Top kitchens · 30 days'], ['partners', 'Top NGOs · 30 days']].map(([k, l]) => `<div><h3>${esc(t(l))}</h3>${lb[k].length ? `<ol class="board">${lb[k].map((o) => `<li><b>${esc(o.name)}</b> <small>${esc(o.city || '')}</small><span>${fmt(o.meals)}</span></li>`).join('')}</ol>` : `<p class="muted">${esc(t('No deliveries yet'))}</p>`}</div>`).join('')}</div>`;
}
function bindTry() {
  const f = $('#tryForm');
  const day = $('#tryDay');
  day.innerHTML = [0, 1, 2, 3, 4, 5, 6].map((d) => `<option value="${d}" ${d === new Date().getDay() ? 'selected' : ''}>${esc(new Date(Date.UTC(2024, 0, 7 + d)).toLocaleDateString(loc(), { weekday: 'long', timeZone: 'UTC' }))}</option>`).join('');
  if (f.dataset.bound) return; f.dataset.bound = '1';
  f.addEventListener('submit', (e) => { e.preventDefault(); submitForm(f, async (d) => {
    const r = await api('/api/public/estimate', { method: 'POST', body: JSON.stringify({ prepared: +d.prepared, weekday: +d.weekday, meal_slot: d.meal_slot || undefined }) });
    $('#tryOut').innerHTML = !r.enough_data ? `<div class="callout">${esc(t('Not enough kitchen data on the platform yet for this day ({n} logs). Register your kitchen and the AI learns from your own records.', { n: r.logs }))}</div>`
      : `<div class="try-res"><div><b>${fmt(r.expected_leftover)}</b><small>${esc(t('meals usually left over'))}</small></div><div><b>${fmt(r.range[0])}–${fmt(r.range[1])}</b><small>${esc(t('typical range'))}</small></div><div><b>${fmt(r.suggested_prepare)}</b><small>${esc(t('suggested to prepare'))}</small></div></div>
        <p class="muted small">${esc(t('Based on {n} real daily logs from kitchens on WasteLess AI. Your own forecast uses your history, weather and holidays.', { n: fmt(r.logs) }))}</p><button class="btn btn-primary" data-auth="signup">${esc(t('Get my own forecast'))} →</button>`;
    return '';
  }); });
  const sl = $('#calcMeals'), calc = () => { const n = +sl.value, kg = n * 365 * FACTORS.meal_kg; $('#calcN').textContent = n;
    $('#calcOut').innerHTML = [[n * 365, 'meals for people'], [kg, 'kg food saved'], [kg * FACTORS.co2_per_kg, 'kg CO₂e avoided'], [kg * FACTORS.water_l_per_kg / 1000, 'm³ water footprint']].map(([v, l]) => `<div><b>${fmt(Math.round(v))}</b><small>${esc(t(l))}</small></div>`).join('') + `<p class="muted small">${esc(t('CO₂ and water use standard average factors — estimates, not measurements.'))}</p>`; };
  CALC = calc; sl.addEventListener('input', calc); api('/api/public/transparency').then((x) => { FACTORS = x.factors || FACTORS; calc(); }).catch(calc);
}
async function loadEmergency() {
  try { const { emergencies } = await api('/api/public/emergencies'); const bar = $('#emergencyBar');
    if (emergencies.length) { bar.innerHTML = `🚨 ${emergencies.map((e) => `<b>${esc(e.title)}</b>${e.city ? ' · ' + esc(e.city) : ''}${e.meals_needed ? ' · ' + esc(t('{a} of {b} meals', { a: fmt(e.meals_delivered), b: fmt(e.meals_needed) })) : ''}`).join(' | ')} — <a href="/donate">${esc(t('Give food now'))}</a>`; bar.hidden = false; } } catch { /* none */ }
}
let GEO = { countries: [], cities: [] };
// v1.11: Country → State → City / town. Every country is listed (data: public/geo, ODbL); cities the admin
// has opened on WasteLess are marked. "Not in the list" lets people type their own town or district.
const GEOCACHE = {};
const geoJson = (p) => (GEOCACHE[p] ||= fetch('/geo/' + p).then((r) => (r.ok ? r.json() : [])).catch(() => []));
async function loadGeo() {
  GEO = await api('/api/public/geo').catch(() => GEO);
  const cs = $('#countrySel'), ss = $('#stateSel'), ci = $('#citySel');
  const all = await geoJson('countries.json');
  const open = new Set(GEO.countries.map((c) => c.code));
  const label = (c) => `${c.name}${c.native && c.native !== c.name ? ' · ' + c.native : ''}`;
  const sorted = [...all.filter((c) => open.has(c.code)), ...all.filter((c) => !open.has(c.code))];
  cs.innerHTML = `<option value="" disabled>${esc(t('Choose country'))}</option>` + sorted.map((c) => `<option value="${esc(c.code)}">${esc(label(c))}</option>`).join('');
  cs.value = open.has('IN') ? 'IN' : (GEO.countries[0]?.code || 'IN');
  const OTHER = '__other';
  const cityChange = () => {
    const o = ci.selectedOptions[0]; const other = ci.value === OTHER;
    $('#cityOther').hidden = !other; $('#cityOtherIn').required = other;
    $('#cityIdIn').value = o?.dataset.id || ''; $('#cityLatIn').value = o?.dataset.lat || ''; $('#cityLngIn').value = o?.dataset.lng || '';
    const soon = o && o.dataset.status && o.dataset.status !== 'live';
    const notOpen = other || (o && ci.value && !o.dataset.id && !open.has(cs.value));
    const w = $('#cityWait'); w.hidden = !soon && !notOpen;
    w.textContent = soon || notOpen ? t('If your city is not open yet, we will add you to the waiting list.') : '';
  };
  const fillCities = async () => {
    ci.innerHTML = `<option value="">${esc(t('Loading…'))}</option>`;
    const co = GEO.countries.find((c) => c.code === cs.value), st = ss.selectedOptions[0];
    const stName = st?.dataset.name || '';
    const ours = GEO.cities.filter((c) => co && c.country_id === co.id && (!c.state || !stName || c.state.toLowerCase() === stName.toLowerCase()));
    const list = ss.value ? await geoJson(`cities/${cs.value}-${ss.value}.json`) : [];
    const oursNames = new Set(ours.map((c) => c.name.toLowerCase()));
    const opt = (name, extra) => `<option value="${esc(name)}" ${extra}>${esc(name)}</option>`;
    ci.innerHTML = `<option value="" disabled selected>${esc(t('Choose city / town'))}</option>`
      + (ours.length ? `<optgroup label="${esc(t('Open on WasteLess'))}">${ours.map((c) => `<option value="${esc(c.name)}" data-id="${c.id}" data-status="${c.status}">${esc(c.name)}${c.status !== 'live' ? ' · ' + esc(t('coming soon')) : ''}</option>`).join('')}</optgroup>` : '')
      + (list.length ? `<optgroup label="${esc(t('All cities and towns'))}">${list.filter((r) => !oursNames.has(String(r[0]).toLowerCase())).map((r) => opt(r[0], `data-lat="${r[1] ?? ''}" data-lng="${r[2] ?? ''}"`)).join('')}</optgroup>` : '')
      + `<option value="${OTHER}">${esc(t('Not in the list — type it'))}</option>`;
    cityChange();
  };
  const fillStates = async () => {
    const states = await geoJson(`states/${cs.value}.json`);
    ss.innerHTML = states.length
      ? `<option value="" disabled selected>${esc(t('Choose state'))}</option>` + states.map((x) => `<option value="${esc(x.code)}" data-name="${esc(x.name)}">${esc(x.name)}${x.native && x.native !== x.name ? ' · ' + esc(x.native) : ''}</option>`).join('')
      : `<option value="-" data-name="">${esc(t('No states listed'))}</option>`;
    ss.required = !!states.length;
    await fillCities();
  };
  cs.onchange = fillStates; ss.onchange = fillCities; ci.onchange = cityChange;
  await fillStates();
}
async function loadLanguages() {
  const { languages } = await api('/api/public/languages').catch(() => ({ languages: [] }));
  for (const l of languages) { if (!LANGS.includes(l.code)) LANGS.push(l.code); LANG_DIR[l.code] = l.dir; }
  const sel = $('#langSel'); const known = [...sel.options].map((o) => o.value);
  for (const l of languages) if (!known.includes(l.code)) sel.insertAdjacentHTML('beforeend', `<option value="${esc(l.code)}">${esc(l.code.toUpperCase())}</option>`);
  try { const l = localStorage.getItem('wl_lang'); if (l && LANGS.includes(l)) { LANG = l; sel.value = l; } } catch { /* blocked */ }
}
// referral and campaign links: ?ref=CODE&wl=LINKCODE are kept until registration
(() => { const p = new URLSearchParams(location.search); try { if (p.get('ref')) localStorage.setItem('wl_ref', p.get('ref')); if (p.get('wl')) localStorage.setItem('wl_utm', p.get('wl')); } catch { /* blocked */ }
  if (p.get('register')) setTimeout(() => openAuth('signup', p.get('register') === 'ngo' ? 'ngo' : 'provider'), 400);
  else if (p.get('login')) setTimeout(() => openAuth('login'), 400); })();
(() => { try { if (!localStorage.getItem('wl_cookie_ok')) { $('#cookieBar').hidden = false; $('#cookieOk').onclick = () => { localStorage.setItem('wl_cookie_ok', '1'); $('#cookieBar').hidden = true; }; } } catch { /* blocked */ } })();

/* ---------------- flow strip reveal ---------------- */
const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { threshold: 0.3 });

/* ---------------- drawer panels (content from CMS) ---------------- */
const ticks = (arr) => `<ul class="ticks">${(arr || []).map((t) => `<li>${esc(t)}</li>`).join('')}</ul>`;
const paras = (arr) => `<div class="legal">${(arr || []).map((t) => `<p>${esc(t)}</p>`).join('')}</div>`;
const figure = (p, cls) => (img(p) ? `<div class="${cls}"><img src="${esc(img(p))}" alt="" loading="lazy"></div>` : '');

const PANELS = {
  how: { kicker: 'How it works', title: () => C('how').title, render: () => {
    const h = C('how');
    return `<p class="dlead">${esc(h.lead)}</p><ol class="steps">${(h.steps || []).map((s) => `<li>${img(s.image) ? `<img src="${esc(img(s.image))}" alt="" loading="lazy">` : '<span></span>'}<div><b>${esc(s.title)}</b><p>${esc(s.text)}</p></div></li>`).join('')}</ol>
      ${h.note ? `<div class="callout">${esc(h.note)}</div>` : ''}`;
  } },
  impact: { kicker: 'Impact', title: () => C('impact').title, render: () => `${figure(C('impact').image, 'impact-hero')}
    <div id="impactLive" class="impact-live"><p class="muted">${esc(t('Loading live impact…'))}</p></div><h3>${esc(t('What we measure'))}</h3>${ticks(C('impact').points)}`, after: loadImpact },
  orgs: { kicker: 'For organisations', title: () => C('orgs').title, render: () => {
    const o = C('orgs');
    const card = (x, role, label) => `<article class="org">${img(x?.image) ? `<img src="${esc(img(x.image))}" alt="" loading="lazy">` : ''}
      <h3>${esc(x?.title)}</h3><p>${esc(x?.text)}</p>${ticks(x?.points)}<button class="btn btn-primary" data-auth="signup" data-role="${role}">${label}</button></article>`;
    return `<div class="org-grid">${card(o.provider, 'provider', esc(t('Register as provider')) + ' →')}${card(o.partner, 'ngo', esc(t('Register as partner')) + ' →')}</div>${o.note ? `<div class="callout">${esc(o.note)}</div>` : ''}`;
  } },
  stories: { kicker: 'Stories', title: () => C('stories').title, render: () => `${figure(C('stories').image, 'story-hero')}<div id="storyList"><p class="muted">${esc(t('Loading stories…'))}</p></div>`, after: loadStories },
  about: { kicker: 'About', title: () => C('about').title, render: () => {
    const a = C('about');
    return `<p class="dlead">${esc(a.text)}</p>
      <div class="sdg"><span><b>SDG 2</b>${esc(t('Zero Hunger'))}</span><span><b>SDG 12</b>${esc(t('Responsible Consumption'))}</span><span><b>SDG 13</b>${esc(t('Climate Action'))}</span></div>`;
  } },
  faq: { kicker: 'FAQ', title: () => t('Frequently asked questions'), render: () => (SITE.faqs.length
    ? SITE.faqs.map((f, i) => `<details class="faq" ${i ? '' : 'open'}><summary>${esc(f.question)}</summary><p>${esc(f.answer)}</p></details>`).join('')
    : `<p class="muted">${esc(t('No questions have been added yet.'))}</p>`) + `<div class="callout">${esc(t('Still have a question?'))} <button class="link-btn" data-panel="contact">${esc(t('Contact us'))} →</button></div>` },
  contact: { kicker: 'Contact', title: () => C('contact').title, render: () => {
    const c = C('contact');
    const info = [c.email && `✉ ${esc(c.email)}`, c.phone && `☎ ${esc(c.phone)}`, c.address && `⌖ ${esc(c.address)}`].filter(Boolean);
    return `<p class="dlead">${esc(c.lead)}</p>${info.length ? `<div class="contact-info">${info.map((x) => `<span>${x}</span>`).join('')}</div>` : ''}
      <form id="contactForm" class="form" novalidate>
        <label>${esc(t('Name'))}<input name="name" required minlength="2" maxlength="80" autocomplete="name" /></label>
        <label>${esc(t('Email'))}<input name="email" type="email" required autocomplete="email" /></label>
        <label>${esc(t('Subject'))}<input name="subject" maxlength="120" /></label>
        <label>${esc(t('Message'))}<textarea name="message" rows="5" required minlength="10" maxlength="2000"></textarea></label>
        <p class="form-msg" role="status"></p><button class="btn btn-primary" type="submit">${esc(t('Send message'))} →</button></form>`;
  }, after: bindContact },
  live: { kicker: 'Live', title: () => t('Live impact map'), render: () => `<div class="ticker-big" id="liveTicker"></div><div id="liveMap" class="live-map"></div>
    <div id="liveBoard"><p class="muted">${esc(t('Loading…'))}</p></div><p><a href="/transparency">${esc(t('Full transparency report'))} →</a> · <a href="/verify">${esc(t('Verify a delivery or certificate'))} →</a></p>`, after: loadLiveMap },
  tryai: { kicker: 'Try it', title: () => t('Try the AI'), render: () => `<p class="dlead">${esc(t('Tell us how much your kitchen cooks. The AI looks at real kitchens on WasteLess and estimates how much is usually left over.'))}</p>
    <form id="tryForm" class="form"><div class="grid2"><label>${esc(t('Meals you prepare'))}<input name="prepared" type="number" min="1" required value="200" /></label>
      <label>${esc(t('Day'))}<select name="weekday">${[0, 1, 2, 3, 4, 5, 6].map((d) => `<option value="${d}" ${d === new Date().getDay() ? 'selected' : ''}>${esc(new Date(Date.UTC(2024, 0, 7 + d)).toLocaleDateString(loc(), { weekday: 'long', timeZone: 'UTC' }))}</option>`).join('')}</select></label></div>
      <label>${esc(t('Meal'))}<select name="meal_slot"><option value="">${esc(t('Any'))}</option><option value="breakfast">${esc(t('Breakfast'))}</option><option value="lunch">${esc(t('Lunch'))}</option><option value="dinner">${esc(t('Dinner'))}</option></select></label>
      <p class="form-msg" role="status"></p><button class="btn btn-primary" type="submit">${esc(t('Estimate'))} →</button></form><div id="tryOut"></div>
    <h3>${esc(t('Impact calculator'))}</h3><p class="muted">${esc(t('If your kitchen shares this many meals every day, in one year that is:'))}</p>
    <label class="calc"><input type="range" id="calcMeals" min="5" max="500" value="40" /> <b id="calcN">40</b> ${esc(t('meals / day'))}</label><div class="calc-out" id="calcOut"></div>`, after: bindTry },
  privacy: { kicker: 'Policy', title: () => C('page_privacy').title, render: () => paras(C('page_privacy').body) },
  terms: { kicker: 'Policy', title: () => C('page_terms').title, render: () => paras(C('page_terms').body) },
  safety: { kicker: 'Food safety', title: () => C('page_food_safety').title, render: () => paras(C('page_food_safety').body) },
  updates: { kicker: 'Software updates', title: () => t("What's new in {name}", { name: BRAND.site_name || 'WasteLess AI' }), render: () => `<div id="relList"><p class="muted">${esc(t('Loading release notes…'))}</p></div>`, after: loadReleases },
};

const drawer = $('#drawer'), scrim = $('#scrim'), body = $('#drawerBody');
let lastFocus = null;

/* v1.05: the menu scrolls to sections on the page; only policies and release notes open in the side panel */
const ICON = { provider: '🍳', ngo: '🏠', donor: '🍱', volunteer: '🙋' };
function fillSections() {
  const h = C('how');
  if (h.title) $('#howT').textContent = h.title;
  $('#howLead').textContent = h.lead || '';
  $('#howSteps').innerHTML = (h.steps || []).map((x) => `<article class="how-card rv">${img(x.image) ? `<img src="${esc(img(x.image))}" alt="" loading="lazy">` : ''}<div><b>${esc(x.title)}</b><p>${esc(x.text)}</p></div></article>`).join('');
  $('#howNote').hidden = !h.note; $('#howNote').textContent = h.note || '';
  const ft = C('features');
  if (ft.eyebrow) $('#featEyebrow').textContent = ft.eyebrow;
  if (ft.title) $('#featT').textContent = ft.title;
  $('#featLead').textContent = ft.lead || '';
  $('#featCards').innerHTML = (ft.cards || []).map((x) => `<article class="card rv"><span class="ico" aria-hidden="true">${esc(x.icon || '✦')}</span><h3>${esc(x.title)}</h3><p>${esc(x.text)}</p></article>`).join('');
  const ins = C('insights');
  if (ins.eyebrow) $('#insEyebrow').textContent = ins.eyebrow;
  if (ins.title) $('#insTitle').textContent = ins.title;
  $('#insAccent').textContent = ins.accent || '';
  $('#insLead').textContent = ins.lead || '';
  const cta = C('cta');
  if (cta.eyebrow) $('#ctaEyebrow').textContent = cta.eyebrow;
  if (cta.title) $('#ctaT').textContent = cta.title;
  $('#ctaText').textContent = cta.text || '';
  if (cta.button) $('#ctaBtnText').textContent = cta.button;
  setLink($('#ctaBtn'), cta.link ?? 'signup');
  const fo = C('footer');
  if (fo.tagline) $('#footTag').textContent = fo.tagline;
  const im = C('impact');
  if (im.title) $('#impactT').textContent = im.title;
  $('#impactPoints').innerHTML = (im.points || []).map((x) => `<li>${esc(x)}</li>`).join('');
  const o = C('orgs');
  $('#orgsNote').textContent = o.note || '';
  const role = (x, key, btn) => `<article class="role rv">${img(x?.image) ? `<img src="${esc(img(x.image))}" alt="" loading="lazy">` : `<div class="ri" aria-hidden="true">${ICON[key]}</div>`}
    <span class="tag-top">${esc(t({ provider: 'Kitchen', ngo: 'NGO', donor: 'Donor', volunteer: 'Volunteer' }[key]))}</span>
    <h3>${esc(x?.title)}</h3><p>${esc(x?.text)}</p>${(x?.points || []).length ? `<ul class="ticks">${x.points.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}${btn}</article>`;
  $('#roleGrid').innerHTML = role(o.provider, 'provider', `<button class="btn btn-primary" data-auth="signup" data-role="provider">${esc(t('Register your kitchen'))} →</button>`)
    + role(o.partner, 'ngo', `<button class="btn btn-primary" data-auth="signup" data-role="ngo">${esc(t('Register your NGO'))} →</button>`)
    + role({ title: t('Families and event hosts'), text: t('Extra food from a wedding, a party or a home. No account needed.'), points: [t('Tell us what and where'), t('A nearby NGO picks it up'), t('Track it until it is delivered')] }, 'donor', `<a class="btn btn-ghost" href="/donate">${esc(t('Donate food'))} →</a>`)
    + role({ title: t('Volunteers'), text: t('Help with pickups and deliveries in your city.'), points: [t('Your local NGO adds you to its team'), t('Hours are recorded'), t('Certificates you can verify')] }, 'volunteer', `<button class="btn btn-ghost" data-panel="contact">${esc(t('Contact us'))} →</button>`);
  const a = C('about');
  if (a.title) $('#aboutT').textContent = a.title;
  $('#aboutText').textContent = a.text || '';
  $('#aboutValues').innerHTML = (a.values || []).map((x) => `<article class="card rv"><span class="ico" aria-hidden="true">${esc(x.icon || '✦')}</span><h3>${esc(x.title)}</h3><p>${esc(x.text)}</p></article>`).join('');
  // v1.11: the Technology and Team cards were removed from the About section
  const c = C('contact');
  if (c.title) $('#contactT').textContent = c.title;
  $('#contactLead').textContent = c.lead || '';
  const rows = [c.email && ['✉', 'Email', `<a href="mailto:${esc(c.email)}">${esc(c.email)}</a>`, 'c1'], c.phone && ['☎', 'Phone', `<a href="tel:${esc(c.phone.replace(/\s/g, ''))}">${esc(c.phone)}</a>`, 'c2'], c.address && ['⌖', 'Address', `<b>${esc(c.address)}</b>`, 'c3']].filter(Boolean);
  $('#contactList').innerHTML = rows.map(([i, l, v]) => `<li><span class="qi" aria-hidden="true">${i}</span><div><small>${esc(t(l))}</small>${v}</div></li>`).join('');
}
let liveLoaded = false;
function goSection(key, push = true) {
  const sec = $('#s-' + key);
  if (!sec || sec.hidden) return false;
  closeDropdowns();
  if (drawer.classList.contains('on')) closePanel(false);
  links.classList.remove('open'); burger.setAttribute('aria-expanded', 'false');
  sec.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
  if (push && location.hash !== '#' + key) history.pushState(null, '', '#' + key);
  setCurrent(key);
  return true;
}
function setCurrent(key) {
  $$('.hdr-nav [data-panel]').forEach((b) => b.setAttribute('aria-current', b.dataset.panel === key));
  $$('.hdr-nav [data-dd]').forEach((d) => $('.dd-btn', d).classList.toggle('on', $$('.dd-menu [data-panel]', d).some((b) => b.dataset.panel === key)));
}
// v1.07: Features and About menus open on click (and on hover with a mouse)
function closeDropdowns(except) { $$('.hdr-nav [data-dd]').forEach((d) => { if (d !== except) { d.classList.remove('open'); $('.dd-btn', d).setAttribute('aria-expanded', 'false'); } }); }
$$('.hdr-nav [data-dd]').forEach((d) => {
  const b = $('.dd-btn', d);
  b.addEventListener('click', (e) => { e.stopPropagation(); const open = !d.classList.contains('open'); closeDropdowns(d); d.classList.toggle('open', open); b.setAttribute('aria-expanded', open); });
  d.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeDropdowns(); b.focus(); } });
});
document.addEventListener('click', (e) => { if (!e.target.closest('[data-dd]')) closeDropdowns(); });
const spy = new IntersectionObserver((es) => {
  for (const e of es) if (e.isIntersecting) {
    const key = e.target.id.slice(2); setCurrent(key);
    if (key === 'live' && !liveLoaded) { liveLoaded = true; loadLiveMap(); }
  }
}, { rootMargin: '-45% 0px -50% 0px' });
$$('section[id^="s-"]').forEach((s) => spy.observe(s));

function openPanel(key, push = true) {
  if (goSection(key, push)) return;
  const p = PANELS[key]; if (!p) return;
  lastFocus = document.activeElement;
  if (!modal.hidden) closeAuth();
  $('#drawerKicker').textContent = t(p.kicker); $('#drawerTitle').textContent = p.title() || t(p.kicker);
  body.innerHTML = p.render();
  body.scrollTop = 0;
  scrim.hidden = false; drawer.hidden = false;
  requestAnimationFrame(() => { scrim.classList.add('on'); drawer.classList.add('on'); });
  document.body.style.overflow = 'hidden';
  links.classList.remove('open'); burger.setAttribute('aria-expanded', 'false');
  if (push && location.hash !== '#' + key) history.pushState(null, '', '#' + key);
  setTimeout(() => $('#drawerClose').focus(), 50);
  p.after?.();
}
function closePanel(push = true) {
  if (!drawer.classList.contains('on')) return;
  scrim.classList.remove('on'); drawer.classList.remove('on');
  setTimeout(() => { scrim.hidden = true; drawer.hidden = true; }, 550);
  document.body.style.overflow = '';
  if (push && location.hash) history.pushState(null, '', location.pathname + location.search);
  lastFocus?.focus?.();
}
document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-panel]'); if (t) { e.preventDefault(); openPanel(t.dataset.panel); }
});
$('#drawerClose').addEventListener('click', () => closePanel());
scrim.addEventListener('click', () => closePanel());
addEventListener('popstate', () => { const k = location.hash.slice(1); if ($('#s-' + k)) goSection(k, false); else if (PANELS[k]) openPanel(k, false); else closePanel(false); });
drawer.addEventListener('keydown', (e) => trapFocus(e, drawer));

async function loadImpact() {
  const box = $('#impactLive');
  try {
    const im = await api('/api/public/impact');
    if (!im.meals && !im.providers && !im.partners) {
      box.innerHTML = `<p class="muted empty">${esc(t('No rescues have been recorded yet. These figures fill in automatically as partners confirm deliveries.'))}</p>`;
      return;
    }
    const stats = [[im.meals, 'meals delivered'], [im.rescues, 'completed rescues'], [im.providers, 'verified food providers'], [im.partners, 'verified partners'], [im.cities, 'cities']].map(([n, l]) => [n, esc(t(l))]);
    box.innerHTML = stats.map(([n, l]) => `<div class="stat"><b data-count="${n}">0</b><small>${l}</small></div>`).join('');
    $$('[data-count]', box).forEach((el) => countUp(el, +el.dataset.count, 1000));
  } catch { box.innerHTML = `<p class="muted">${esc(t('Impact data is unavailable right now.'))}</p>`; }
}
async function loadStories() {
  const box = $('#storyList');
  try {
    const { stories } = await api('/api/public/stories');
    box.innerHTML = stories.length
      ? stories.map((s) => `<article class="story"><h4>${esc(s.title)}</h4><p>${esc(s.body)}</p><small>${esc(s.org_name || 'WasteLess AI')}${s.city ? ' · ' + esc(s.city) : ''} · ${new Date(s.created_at.replace(' ', 'T') + 'Z').toLocaleDateString(loc())}</small></article>`).join('')
      : `<p class="muted">${esc(t('Stories from partners appear here after an administrator reviews them.'))}</p>`;
  } catch { box.innerHTML = `<p class="muted">${esc(t('Stories are unavailable right now.'))}</p>`; }
}
async function loadReleases() {
  const box = $('#relList');
  try {
    const { releases } = await api('/api/public/changelog');
    const TYPE = { new: 'New', improved: 'Improved', fixed: 'Fixed', security: 'Security' };
    box.innerHTML = releases.map((r, i) => `<article class="release"><header><b>${esc(r.label)}</b>${i === 0 ? `<span class="tag new">${esc(t('Current'))}</span>` : ''}
      <small>${new Date(r.released_at.replace(' ', 'T') + 'Z').toLocaleDateString(loc(), { day: 'numeric', month: 'long', year: 'numeric' })}</small></header>
      <h4>${esc((LANG !== 'en' && r.titles?.[LANG]) || r.title)}</h4><ul>${r.items.map((it) => `<li><span class="tag ${esc(it.type)}">${esc(t(TYPE[it.type] || it.type))}</span><span>${esc((LANG !== 'en' && it['text_' + LANG]) || it.text)} <span class="area">· ${esc(t(it.area))}</span></span></li>`).join('')}</ul></article>`).join('')
      || `<p class="muted">${esc(t('No release notes yet.'))}</p>`;
  } catch { box.innerHTML = `<p class="muted">${esc(t('Release notes are unavailable right now.'))}</p>`; }
}
function bindContact() {
  const f = $('#contactForm');
  if (!f || f.dataset.bound) return; f.dataset.bound = '1';
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    await submitForm(f, async (data) => { const r = await api('/api/public/contact', { method: 'POST', body: JSON.stringify(data) }); f.reset(); return tr(r.message); });
  });
}

/* ---------------- auth modal ---------------- */
const modal = $('#authModal'), twofaF = $('#twofaForm'), loginF = $('#loginForm'), signupF = $('#signupForm'), forgotF = $('#forgotForm'), resetF = $('#resetForm');
const TYPES = {
  provider: [['restaurant', 'Restaurant'], ['canteen', 'College / office canteen'], ['hostel_mess', 'Hostel / mess'], ['hotel', 'Hotel'], ['caterer', 'Caterer'], ['vendor', 'Food vendor'], ['religious_kitchen', 'Langar / temple / religious kitchen'], ['grocery', 'Grocery / supermarket'], ['event_venue', 'Banquet / event venue']],
  ngo: [['ngo', 'NGO'], ['shelter', 'Shelter'], ['community_kitchen', 'Community kitchen'], ['volunteer_group', 'Volunteer group'], ['food_bank', 'Food bank'], ['animal_shelter', 'Animal shelter'], ['gaushala', 'Gaushala'], ['compost', 'Compost unit'], ['biogas', 'Biogas plant']],
};
const TITLES = { login: 'Welcome back', signup: 'Join the WasteLess network', forgot: 'Reset your password', reset: 'Choose a new password', twofa: 'Two-step verification' };
let CHALLENGE = null, LOGGED_IN = false;
function setRole(role) {
  $(`input[name=role][value=${role}]`, signupF).checked = true;
  $('#orgType').innerHTML = TYPES[role].map(([v, l]) => `<option value="${v}">${esc(t(l))}</option>`).join('');
  $$('.ngo-only', signupF).forEach((el) => (el.hidden = role !== 'ngo'));
}
function setTab(tab) {
  $$('.tabs button', modal).forEach((b) => b.setAttribute('aria-selected', b.dataset.tab === tab));
  $('.tabs', modal).hidden = ['forgot', 'reset', 'twofa'].includes(tab);
  loginF.hidden = tab !== 'login'; signupF.hidden = tab !== 'signup'; forgotF.hidden = tab !== 'forgot'; resetF.hidden = tab !== 'reset'; twofaF.hidden = tab !== 'twofa';
  $('#authTitle').textContent = t(TITLES[tab]);
  if (tab === 'forgot') { recReset(); recLoadMethods(); }
}
function openAuth(tab, role) {
  if (tab === 'login' && LOGGED_IN) { location.href = '/app'; return; }
  lastFocus = document.activeElement;
  closePanel();
  setTab(tab); setRole(role || 'provider');
  modal.hidden = false; document.body.style.overflow = 'hidden';
  setTimeout(() => $('input:not([type=radio]):not([type=hidden])', { login: loginF, signup: signupF, forgot: forgotF, reset: resetF, twofa: twofaF }[tab])?.focus(), 60);
}
function closeAuth() { modal.hidden = true; document.body.style.overflow = ''; lastFocus?.focus?.(); }
document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-auth]'); if (t) { e.preventDefault(); openAuth(t.dataset.auth, t.dataset.role); }
});
$$('.tabs button', modal).forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
$('#toForgot').addEventListener('click', () => setTab('forgot'));
$$('[data-tab-go]', modal).forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tabGo)));
$$('input[name=role]', signupF).forEach((r) => r.addEventListener('change', () => setRole(r.value)));
modal.addEventListener('click', (e) => { if (e.target === modal || e.target.closest('[data-close]')) closeAuth(); });
modal.addEventListener('keydown', (e) => trapFocus(e, modal));
addEventListener('keydown', (e) => { if (e.key === 'Escape') { if (!modal.hidden) closeAuth(); else closePanel(); } });

/* v1.11: "Use my current location" takes the device location and fills country, state, city and address.
   The nearest city is found in our own list (public/geo), so the location is not sent to any other website. */
const km = (a1, o1, a2, o2) => { const r = Math.PI / 180, x = Math.sin((a2 - a1) * r / 2) ** 2 + Math.cos(a1 * r) * Math.cos(a2 * r) * Math.sin((o2 - o1) * r / 2) ** 2; return 12742 * Math.asin(Math.sqrt(x)); };
async function nearestPlace(lat, lng) {
  const idx = await geoJson('near.json');
  // states whose cities could be close: centre distance minus the state's own size
  const cand = idx.map(([cc, st, a, o, rad]) => ({ cc, st, d: km(lat, lng, a, o) - rad * 111 })).sort((x, y) => x.d - y.d).filter((c, i) => i < 6 || c.d < 40).slice(0, 30);
  let best = null;
  for (const c of cand) {
    const rows = await geoJson(`cities/${c.cc}-${c.st}.json`);
    for (const r of rows) if (r[1] != null) { const d = km(lat, lng, r[1], r[2]); if (!best || d < best.d) best = { cc: c.cc, st: c.st, name: r[0], d }; }
  }
  return best;
}
async function selectPlace(p) {
  const cs = $('#countrySel'), ss = $('#stateSel'), ci = $('#citySel');
  if (![...cs.options].some((o) => o.value === p.cc)) return false;
  if (cs.value !== p.cc) { cs.value = p.cc; await cs.onchange(); }
  if (ss.value !== p.st) { ss.value = p.st; await ss.onchange(); }
  const opt = [...ci.options].find((o) => o.value === p.name);
  if (opt) { ci.value = p.name; ci.onchange(); }
  return true;
}
$('#useLoc').addEventListener('click', () => {
  const txt = $('#locTxt'), btn = $('#useLoc');
  txt.removeAttribute('data-i18n');
  if (!navigator.geolocation) { txt.textContent = t('Location is not available in this browser.'); return; }
  if (!isSecureContext) { txt.textContent = t('The browser allows location only on https:// websites (or localhost).'); return; }
  txt.textContent = t('Getting location…'); btn.disabled = true;
  navigator.geolocation.getCurrentPosition(async (pos) => {
    const { latitude: lat, longitude: lng, accuracy } = pos.coords;
    signupF.lat.value = lat.toFixed(5); signupF.lng.value = lng.toFixed(5);
    try {
      const p = await nearestPlace(lat, lng);
      if (p && p.d < 60 && await selectPlace(p)) {
        const country = $('#countrySel').selectedOptions[0]?.textContent.split(' · ')[0] || '';
        const state = $('#stateSel').selectedOptions[0]?.dataset.name || '';
        if (!signupF.address.value.trim()) signupF.address.value = [p.name, state, country].filter(Boolean).join(', ');
        txt.textContent = t('Location saved: near {c} (±{m} m). Check the address and add your street or building.', { c: p.name, m: Math.round(accuracy) });
        signupF.address.focus();
      } else txt.textContent = t('Location saved ({lat}, {lng}). We could not find your city in the list: choose it above.', { lat: signupF.lat.value, lng: signupF.lng.value });
    } catch { txt.textContent = t('Location saved ({lat}, {lng})', { lat: signupF.lat.value, lng: signupF.lng.value }); }
    btn.disabled = false;
  }, (err) => {
    btn.disabled = false;
    txt.textContent = err.code === 1 ? t('Location permission was refused. Allow location for this website in the browser (lock icon in the address bar) and try again, or choose your city above.') : t('Could not get location — you can add it later from your profile.');
  }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
});

async function submitForm(form, fn) {
  const msg = $('.form-msg', form), btn = $('button[type=submit]', form);
  $$('.invalid', form).forEach((el) => el.classList.remove('invalid'));
  msg.className = 'form-msg'; msg.textContent = '';
  const data = Object.fromEntries([...new FormData(form)].filter(([, v]) => v !== ''));
  btn.disabled = true;
  try { const m = await fn(data); if (m) { msg.textContent = m; msg.classList.add('ok'); } }
  catch (err) {
    msg.textContent = err.message; msg.classList.add('err');
    for (const k of Object.keys(err.details || {})) form.elements[k]?.classList?.add('invalid');
  } finally { btn.disabled = false; }
}
loginF.addEventListener('submit', (e) => {
  e.preventDefault();
  submitForm(loginF, async (data) => {
    const r = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ ...data, portal: 'public' }) });
    if (r.twofa_required) { CHALLENGE = r.challenge; setTab('twofa'); setTimeout(() => twofaF.code.focus(), 50); return ''; }
    await syncLang(r.csrf);
    location.href = '/app'; return t('Signed in — opening your dashboard…');
  });
});
signupF.addEventListener('submit', (e) => {
  e.preventDefault();
  submitForm(signupF, async (data) => {
    if (!data.consent) throw Object.assign(new Error(t('Please accept the privacy policy and terms to continue')), { details: { consent: 1 } });
    for (const k of ['lat', 'lng', 'capacity_meals', 'city_id', 'city_lat', 'city_lng']) if (data[k] !== undefined) data[k] = Number(data[k]);
    const ci = $('#citySel');
    if (ci.value && ci.value !== '__other') data.city = ci.value; // chosen from the list (typed name otherwise)
    const st = $('#stateSel').selectedOptions[0]; if (st?.dataset.name) data.state = st.dataset.name; else delete data.state;
    try { data.ref = localStorage.getItem('wl_ref') || undefined; data.utm = localStorage.getItem('wl_utm') || undefined; } catch { /* blocked */ }
    let r;
    try { r = await api('/api/auth/register', { method: 'POST', body: JSON.stringify({ ...data, consent: true, lang: LANG }) }); }
    catch (err) {
      if (err.details?.city) { // city not open yet → waiting list
        await api('/api/public/waitlist', { method: 'POST', body: JSON.stringify({ name: data.name, email: data.email, city_id: data.city_id || undefined, city_name: data.city || undefined, kind: data.role === 'ngo' ? 'ngo' : 'provider' }) });
        signupF.reset(); return t('Your city is not open yet — you are on the waiting list. We will email you when it opens.');
      }
      throw err;
    }
    try { localStorage.removeItem('wl_ref'); localStorage.removeItem('wl_utm'); } catch { /* blocked */ }
    signupF.reset(); setRole('provider'); return tr(r.message) || t('Account created. You can log in now.');
  });
});
/* v1.11: four ways to reset a password — security questions, email code, SMS code, or a link from the administrator */
const REC = { stage: 'choose', methods: null };
const recBtn = (txt) => { $('#recGo span').textContent = t(txt); };
const pwFields = () => `<label><span>${esc(t('New password'))} <small>${esc(t('(8+ characters, letters and numbers)'))}</small></span><input name="password" type="password" required minlength="8" autocomplete="new-password" /></label>
  <label><span>${esc(t('Confirm password'))}</span><input name="confirm" type="password" required minlength="8" autocomplete="new-password" /></label>`;
function recReset() {
  REC.stage = 'choose'; $('#recStep').innerHTML = ''; recBtn('Continue');
  $('.form-msg', forgotF).textContent = ''; $('.form-msg', forgotF).className = 'form-msg';
}
async function recLoadMethods() {
  if (!REC.methods) REC.methods = await api('/api/public/recovery-methods').catch(() => ({ question: true, email: false, sms: false, admin: true }));
  $$('#recMethods input').forEach((r) => {
    const ok = REC.methods[r.value] !== false; r.disabled = !ok;
    const lab = r.closest('.rec-m'); lab.classList.toggle('off', !ok);
    let n = $('.rec-off', lab); if (!ok && !n) lab.querySelector('span').insertAdjacentHTML('beforeend', `<small class="rec-off">${esc(t('Not available yet — the administrator has not connected it'))}</small>`);
  });
  const cur = $('#recMethods input:checked');
  if (!cur || cur.disabled) { const first = $$('#recMethods input').find((r) => !r.disabled); if (first) first.checked = true; }
}
$$('#recMethods input').forEach((r) => r.addEventListener('change', recReset));
forgotF.elements.email.addEventListener('input', () => { if (REC.stage !== 'choose') recReset(); });
const recSendCode = async (email, method) => {
  const r = await api('/api/auth/recover/send', { method: 'POST', body: JSON.stringify({ email, channel: method }) });
  REC.stage = 'code';
  $('#recStep').innerHTML = `<label><span>${esc(t('6-digit code'))}</span><input name="code" inputmode="numeric" autocomplete="one-time-code" required minlength="6" maxlength="6" pattern="[0-9]{6}" /></label>${pwFields()}
    <button type="button" class="link-btn" id="recResend">${esc(t('Send a new code'))}</button>`;
  $('#recResend').onclick = () => submitForm(forgotF, async () => tr((await api('/api/auth/recover/send', { method: 'POST', body: JSON.stringify({ email, channel: method }) })).message));
  recBtn('Reset password'); setTimeout(() => forgotF.elements.code?.focus(), 50);
  return tr(r.message);
};
const recDone = (r) => { setTimeout(() => { forgotF.reset(); recReset(); setTab('login'); }, 1800); return tr(r.message); };
forgotF.addEventListener('submit', (e) => {
  e.preventDefault();
  submitForm(forgotF, async (data) => {
    const email = String(data.email || '').trim(), method = data.method;
    if (!email) throw Object.assign(new Error(t('Enter your account email')), { details: { email: 1 } });
    if (REC.stage !== 'choose' && data.password !== data.confirm) throw Object.assign(new Error(t('Passwords do not match')), { details: { confirm: 1 } });
    if (REC.stage === 'choose') {
      if (method === 'admin') { const r = await api('/api/auth/forgot', { method: 'POST', body: JSON.stringify({ email }) }); return tr(r.message); }
      if (method === 'question') {
        const r = await api('/api/auth/recover/questions', { method: 'POST', body: JSON.stringify({ email }) });
        if (!r.questions) throw new Error(tr(r.message));
        REC.stage = 'question';
        $('#recStep').innerHTML = r.questions.map((q, i) => `<label><span>${esc(t(q))}</span><input name="a${i + 1}" required maxlength="120" autocomplete="off" /></label>`).join('') + pwFields();
        recBtn('Reset password'); setTimeout(() => forgotF.elements.a1?.focus(), 50);
        return '';
      }
      return recSendCode(email, method);
    }
    if (REC.stage === 'question') return recDone(await api('/api/auth/recover/answer', { method: 'POST', body: JSON.stringify({ email, a1: data.a1, a2: data.a2, password: data.password }) }));
    return recDone(await api('/api/auth/recover/verify', { method: 'POST', body: JSON.stringify({ email, code: String(data.code || '').trim(), password: data.password }) }));
  });
});
twofaF.addEventListener('submit', (e) => {
  e.preventDefault();
  submitForm(twofaF, async (data) => {
    const r = await api('/api/auth/2fa', { method: 'POST', body: JSON.stringify({ challenge: CHALLENGE, code: String(data.code || '').replace(/\s/g, '') }) });
    await syncLang(r.csrf);
    location.href = '/app'; return t('Signed in — opening your dashboard…');
  });
});
const resetToken = new URLSearchParams(location.search).get('reset');
resetF.addEventListener('submit', (e) => {
  e.preventDefault();
  submitForm(resetF, async (data) => {
    if (data.password !== data.confirm) throw Object.assign(new Error(t('Passwords do not match')), { details: { confirm: 1 } });
    const r = await api('/api/auth/reset', { method: 'POST', body: JSON.stringify({ token: resetToken, password: data.password }) });
    history.replaceState(null, '', location.pathname);
    setTimeout(() => setTab('login'), 1500);
    return tr(r.message);
  });
});

// the language chosen on the website becomes the dashboard language too
async function syncLang(csrf) {
  CSRF = csrf || CSRF;
  // v1.22: only the language is carried over; the website theme stays with the website
  await api('/api/auth/preferences', { method: 'PATCH', body: JSON.stringify({ lang: LANG }) }).catch(() => {});
}
function trapFocus(e, root) {
  if (e.key !== 'Tab') return;
  const f = $$('button, [href], input:not([type=hidden]), select, textarea', root).filter((el) => !el.disabled && el.offsetParent !== null);
  if (!f.length) return;
  if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f.at(-1).focus(); }
  else if (!e.shiftKey && document.activeElement === f.at(-1)) { e.preventDefault(); f[0].focus(); }
}

/* ---------------- boot ---------------- */
let BRAND = {};
// v1.03: colours chosen in Admin → Design & theme, applied per mode (light / dark)
function designCss(d) {
  if (!d) return '';
  let css = '';
  for (const m of ['light', 'dark']) {
    const x = d[m]; if (!x) continue;
    const v = [];
    if (x.bg) v.push(`--bg:${x.bg}`);
    if (x.card) v.push(`--bg2:${x.card}`);
    if (x.ink) v.push(`--ink:${x.ink}`);
    if (x.muted) v.push(`--muted:${x.muted}`);
    if (x.foot_bg) v.push(`--foot-bg:${x.foot_bg}`);
    if (x.foot_ink) v.push(`--foot-ink:${x.foot_ink}`);
    if (x.foot_head) v.push(`--foot-head:${x.foot_head}`);
    if (v.length) css += `[data-theme="${m}"]{${v.join(';')}}`;
  }
  if (d.motion === 'reduced') css += '*,*::before,*::after{animation-duration:.001ms!important;transition-duration:.001ms!important;scroll-behavior:auto!important}';
  return css;
}
function applyDesign(d) {
  let el = document.getElementById('designOverride');
  if (!el) { el = document.createElement('style'); el.id = 'designOverride'; document.head.appendChild(el); }
  el.textContent = designCss(d);
}
// v1.17: developer credit from Admin → Logo & branding (only the filled fields are shown)
function renderCredit() {
  const cr = BRAND?.credit, fc = $('#footCredit');
  if (fc) {
    fc.hidden = !cr;
    if (cr) {
      const tel = (x) => x.replace(/[^\d+]/g, '');
      const bits = [`<span>${esc(t(cr.label || 'Website developed by'))} ${cr.link ? `<a href="${esc(cr.link)}" target="_blank" rel="noopener noreferrer"><b>${esc(cr.name)}</b></a>` : `<b>${esc(cr.name)}</b>`}${cr.role ? ` <small>(${esc(cr.role)})</small>` : ''}</span>`];
      if (cr.email) bits.push(`<a href="mailto:${esc(cr.email)}"><span aria-hidden="true">✉</span> ${esc(cr.email)}</a>`);
      if (cr.phone) bits.push(`<a href="tel:${esc(tel(cr.phone))}"><span aria-hidden="true">☎</span> ${esc(cr.phone)}</a>`);
      fc.innerHTML = bits.join('<i aria-hidden="true">·</i>');
    }
  }
}
function applyBranding(b) {
  BRAND = b || {};
  applyDesign(b?.design);
  if (b.brand_color) document.documentElement.style.setProperty('--brand', b.brand_color);
  if (!THEMES.includes(THEME) && b.default_theme) { applyTheme(b.default_theme); markTheme(); }
  const logo = b.logo_dark || b.logo;
  // the logo and the site name always show together, so the brand is never just a picture
  const img = $('#brandLogo'), leaf = $('#brandLink .brand-leaf');
  if (img && logo) { img.src = '/' + logo; img.alt = ''; img.hidden = false; img.classList.toggle('plate', !b.logo_dark && (b.logo_luminance ?? 0) < 0.3); if (leaf) leaf.style.display = 'none'; }
  if (b.site_name) { $('#brandName').textContent = b.site_name; $('#footName').textContent = b.site_name; }
  $('#footCopy').textContent = `© ${new Date().getFullYear()} ${b.site_name || 'WasteLess AI'}`;
  renderCredit();
  $('#brandName').hidden = false;
  $('#brandLink').setAttribute('aria-label', b.site_name || 'WasteLess AI');
  const fav = $('link[rel=icon]'); if (fav && b.updated_at) fav.href = '/api/public/favicon?v=' + encodeURIComponent(b.updated_at);
}
const PREVIEW = new URLSearchParams(location.search).get('preview') === '1';
async function loadSite() { try { SITE = await api('/api/public/site?lang=' + LANG + (PREVIEW ? '&preview=1' : '')); applySite(); } catch { applyI18n(); } }
const langSel = $('#langSel');
langSel.value = LANG;
// v1.05: theme button with a small menu (System, Light, Dark, Night, High contrast)
const themeBtn = $('#themeBtn'), themeMenu = $('#themeMenu');
const THEME_ICON = { system: '◐', light: '☀', dark: '☾', night: '✦', contrast: '◑' };
function markTheme() { const cur = THEMES.includes(THEME) ? THEME : (document.documentElement.dataset.theme || 'dark'); $('#themeIcon').textContent = THEME_ICON[cur] || '☾'; $$('[data-theme-set]', themeMenu).forEach((b) => b.setAttribute('aria-checked', b.dataset.themeSet === cur)); }
function toggleThemeMenu(open) { themeMenu.hidden = !open; themeBtn.setAttribute('aria-expanded', open); }
themeBtn.addEventListener('click', (e) => { e.stopPropagation(); toggleThemeMenu(themeMenu.hidden); });
themeMenu.addEventListener('click', (e) => { const b = e.target.closest('[data-theme-set]'); if (!b) return; THEME = b.dataset.themeSet; applyTheme(THEME); markTheme(); toggleThemeMenu(false); themeBtn.focus(); });
document.addEventListener('click', (e) => { if (!themeMenu.hidden && !e.target.closest('.theme-pick')) toggleThemeMenu(false); });
themeMenu.addEventListener('keydown', (e) => { if (e.key === 'Escape') { toggleThemeMenu(false); themeBtn.focus(); } });
markTheme();
langSel.addEventListener('change', async () => {
  await loadLang(langSel.value); await loadSite(); setRole($('input[name=role]:checked', signupF).value); loadGeo();
  if (!modal.hidden) setTab([...$$('.tabs button', modal)].find((b) => b.getAttribute('aria-selected') === 'true')?.dataset.tab || 'login');
  const open = location.hash.slice(1); if (PANELS[open] && drawer.classList.contains('on')) openPanel(open, false);
  bindTry(); CALC?.(); loadHomeSections(); if (liveLoaded) loadLiveMap();
  loadLive();
});
matchMedia('(prefers-color-scheme: light)').addEventListener?.('change', () => { if (THEME === 'system') applyTheme('system'); });

/* v1.03: scroll sections below the hero. Every value comes from the public APIs or SITE content. */
async function loadHomeSections() {
  const imB = $('#sxImpactBox');
  try {
    const [im, tp] = await Promise.all([api('/api/public/impact'), api('/api/public/transparency')]);
    if (!im.meals && !im.providers && !im.partners) {
      imB.innerHTML = `<div class="empty-state"><span aria-hidden="true">🍽</span><b>${esc(t('Data not available yet'))}</b><p>${esc(t('No rescues have been recorded yet. These figures fill in automatically as partners confirm deliveries.'))}</p></div>`;
      $('#impactMethod').textContent = '';
    } else {
      // counted = from delivery records; estimate = counted meals × the published factors
      imB.innerHTML = [[im.meals, 'meals delivered', 0], [im.rescues, 'completed rescues', 0], [im.providers, 'verified food providers', 0], [im.partners, 'verified partners', 0],
        [Math.round(tp.totals.food_kg || 0), 'kg food rescued', 1], [Math.round(tp.totals.co2_kg || 0), 'kg CO₂e avoided', 1]]
        .map(([n, l, est]) => `<div class="stat-box rv"><b data-count="${+n || 0}">0</b><small>${esc(t(l))}</small>${est ? `<em>${esc(t('estimate'))}</em>` : ''}</div>`).join('');
      $$('[data-count]', imB).forEach((el) => countUp(el, +el.dataset.count, 1000));
      $('#impactMethod').innerHTML = `${esc(t('Estimates use {kg} kg per meal and {co2} kg CO₂e per kg of food.', { kg: tp.factors.meal_kg, co2: tp.factors.co2_per_kg }))} <a class="link" href="/transparency">${esc(t('See the method'))}</a>`;
    }
  } catch { imB.innerHTML = `<div class="empty-state"><b>${esc(t('Not available'))}</b><p>${esc(t('Impact data is unavailable right now.'))}</p></div>`; }

  const stB = $('#sxStoriesBox');
  try {
    const { stories } = await api('/api/public/stories');
    // only reviewed, published stories are shown; with none the section stays hidden
    $('#s-stories').dataset.empty = stories.length ? '' : '1';
    stB.innerHTML = stories.slice(0, 6).map((s) => `<article class="story-card rv"><h3>${esc(s.title)}</h3><p>${esc(s.body)}</p><small>${esc(s.org_name || 'WasteLess AI')}${s.city ? ' · ' + esc(s.city) : ''}</small></article>`).join('');
  } catch { $('#s-stories').dataset.empty = '1'; }
  applyLayout(); reveal();

  const faqB = $('#sxFaqBox');
  faqB.innerHTML = SITE.faqs.length ? SITE.faqs.map((f, i) => `<details class="faq" ${i ? '' : 'open'}><summary>${esc(f.question)}</summary><p>${esc(f.answer)}</p></details>`).join('')
    : `<p class="muted">${esc(t('No questions have been added yet.'))}</p>`;
  // one answer open at a time
  $$('details.faq', faqB).forEach((d) => d.addEventListener('toggle', () => { if (d.open) $$('details.faq', faqB).forEach((x) => { if (x !== d) x.open = false; }); }));
}

(async () => {
  await loadLanguages();
  await loadLang(LANG);
  applyI18n();
  loadGeo(); loadEmergency();
  api('/api/public/branding').then(applyBranding).catch(() => {});
  // v1.11: logo saved in the admin panel shows here without a manual reload (checked when the tab is shown again, and every minute)
  const brandCheck = () => api('/api/public/branding').then((b) => { if (b && b.updated_at !== BRAND.updated_at) applyBranding(b); }).catch(() => {});
  document.addEventListener('visibilitychange', () => { if (!document.hidden) brandCheck(); });
  setInterval(() => { if (!document.hidden) brandCheck(); }, 60000);
  await loadSite();
  loadLive();
  bindTry(); bindContact();
  loadHomeSections();
  // already signed in as a kitchen, NGO or volunteer? the Login button opens their dashboard.
  // Administrators are never offered a way in from the public website: they use their own sign-in page.
  try { const me = await api('/api/auth/me'); if (me.user) CSRF = me.csrf || ''; /* v1.11: any open session (even an admin one) must send its token, or forms fail with "Security check failed" */ if (me.user && me.user.role !== 'admin') { LOGGED_IN = true; $$('.hdr [data-auth="login"] span').forEach((sp) => { sp.dataset.en = 'My dashboard'; sp.textContent = t('My dashboard'); }); } } catch { /* visitor */ }
  if (resetToken) openAuth('reset');
  else if (new URLSearchParams(location.search).get('login') === '1' && !LOGGED_IN) { history.replaceState(null, '', location.pathname); openAuth('login'); }
  const initial = location.hash.slice(1);
  if ($('#s-' + initial)) setTimeout(() => goSection(initial, false), 300); else if (PANELS[initial]) openPanel(initial, false);
  // v1.05: suggested questions open the website assistant
  $('#askChips').addEventListener('click', (e) => { const b = e.target.closest('[data-ask]'); if (b) window.wlChatAsk?.(b.textContent.trim()); });
})();

// v1.09: on narrow screens the language menu shows short names (EN · हि · HG) so nothing is cut off;
// the open list and screen readers still get the full names.
(() => {
  const sel = $('#langSel'); if (!sel) return;
  const SHORT = { en: 'EN', hi: 'हि', hinglish: 'HG' };
  const mq = matchMedia('(max-width:430px)');
  const apply = () => { for (const o of sel.options) { o.dataset.full ||= o.textContent; o.textContent = mq.matches ? (SHORT[o.value] || o.value.toUpperCase()) : o.dataset.full; o.setAttribute('aria-label', o.dataset.full); } };
  mq.addEventListener('change', apply);
  new MutationObserver(() => { if ([...sel.options].some((o) => !o.dataset.full)) apply(); }).observe(sel, { childList: true });
  apply();
})();

// v1.09: while the cookie notice shows on a phone, the hero keeps its buttons above it
(() => {
  const bar = $('#cookieBar'); if (!bar) return;
  const root = document.documentElement;
  const set = () => root.style.setProperty('--cookie-h', bar.hidden ? '0px' : Math.ceil(bar.getBoundingClientRect().height + 12) + 'px');
  try { new ResizeObserver(set).observe(bar); } catch { /* old browsers: the notice may cover part of the hero */ }
  new MutationObserver(set).observe(bar, { attributes: true, attributeFilter: ['hidden'] });
  addEventListener('resize', set); set();
})();
