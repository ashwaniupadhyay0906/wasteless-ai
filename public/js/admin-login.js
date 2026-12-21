// v1.22: admin sign-in — sign in, two-step code, forgot / reset password, locked and success screens.
// Every screen talks to the real API; nothing is faked. External file so the Content-Security-Policy allows it.
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const root = document.documentElement;
const KEY = window.wlThemeKey || 'wl_theme_admin';
let LANG = (() => { try { return localStorage.getItem('wl_admin_lang') || localStorage.getItem('wl_lang') || 'en'; } catch { return 'en'; } })();
let DICT = {};
const t = (s, p) => ((LANG !== 'en' && DICT[s]) || s).replace(/\{(\w+)\}/g, (m, k) => (p && p[k] != null ? p[k] : m));
let challenge = null, opts = { google: false, email_codes: false }, resetToken = null, lockTimer = null;

/* ---------- theme (admin area only) ---------- */
function applyTheme(th) {
  const v = th === 'system' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : th;
  root.dataset.theme = v;
  $$('[data-theme-set]').forEach((b) => b.classList.toggle('on', b.dataset.themeSet === th));
  try { localStorage.setItem(KEY, th); } catch { /* blocked */ }
}
let THEME = (() => { try { return localStorage.getItem(KEY) || 'system'; } catch { return 'system'; } })();
applyTheme(THEME);
matchMedia('(prefers-color-scheme: light)').addEventListener?.('change', () => { if (THEME === 'system') applyTheme('system'); });
$$('[data-theme-set]').forEach((b) => b.addEventListener('click', () => { THEME = b.dataset.themeSet; applyTheme(THEME); }));

/* ---------- screens ---------- */
function show(name) {
  $$('.al-scr').forEach((s) => { s.hidden = s.dataset.scr !== name; });
  const first = $(`.al-scr[data-scr="${name}"] input:not([hidden]), .al-scr[data-scr="${name}"] button.al-btn`);
  setTimeout(() => first?.focus(), 30);
  $('#card').classList.remove('al-in'); void $('#card').offsetWidth; $('#card').classList.add('al-in');
}
document.addEventListener('click', (e) => { const g = e.target.closest('[data-go]'); if (g) { e.preventDefault(); if (g.dataset.go === 'forgot') $('#femail').value = $('#email').value; show(g.dataset.go); } });

async function post(path, body) {
  const r = await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Lang': LANG, 'X-WL-Realm': 'admin' }, body: JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.message || data.error || t('Something went wrong. Please try again.')), { status: r.status, details: data.details || {} });
  return data;
}
function busy(form, on) { const b = $('button[type=submit]', form); b.disabled = on; b.classList.toggle('loading', on); }
function msg(id, text, ok) { const m = $(id); m.textContent = text || ''; m.classList.toggle('ok', !!ok); }
const device = (ua = '') => { const b = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : '';
  const o = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : ''; return [b, o].filter(Boolean).join(' · '); };
const fmt = (d) => { try { return new Date(String(d).replace(' ', 'T') + (/[zZ+]/.test(d) ? '' : 'Z')).toLocaleString(LANG === 'hi' ? 'hi-IN' : 'en-IN', { dateStyle: 'medium', timeStyle: 'short' }); } catch { return d; } };
// v1.24: success screen shows the sign-in before this one, so a sign-in that was not yours stands out
function success(r = {}) {
  const box = $('#lastLogin'); const p = r.previous_login;
  box.hidden = false;
  box.innerHTML = p ? `<b>${esc(t('Last sign-in'))}</b><span>${esc(fmt(p.at))}</span><span>${esc([p.location ? t(p.location) : t('Unknown location'), device(p.user_agent || '')].filter(Boolean).join(' · '))}</span>`
    : `<b>${esc(t('This is the first sign-in recorded for this account.'))}</b>`;
  show('ok'); setTimeout(() => { location.href = '/console'; }, p ? 2200 : 1400);
}
const esc = (x) => String(x ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------- sign in ---------- */
$('#loginF').addEventListener('submit', async (e) => {
  e.preventDefault(); msg('#loginMsg', '');
  const email = $('#email').value.trim(), password = $('#password').value;
  $('#email').classList.toggle('bad', !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)); $('#password').classList.toggle('bad', !password);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { msg('#loginMsg', t('Enter a valid email address')); return; }
  if (!password) { msg('#loginMsg', t('Enter your password')); return; }
  busy(e.target, true);
  try {
    const r = await post('/api/auth/login', { email, password, portal: 'admin', remember: $('#remember').checked });
    if (r.twofa_required) { challenge = r.challenge; show('otp'); return; }
    success(r);
  } catch (err) {
    if (err.status === 423 || err.details?.locked) return locked(err.details?.minutes || 15);
    $('#password').value = ''; $('#password').classList.add('bad');
    const left = err.details?.attempts_left;
    msg('#loginMsg', err.status === 401 ? t('Invalid credentials. Check your email and password.') + (left != null ? ' ' + t('{n} attempt(s) left before the account is locked for 15 minutes.', { n: left }) : '') : err.message);
    $('#card').classList.remove('al-shake'); void $('#card').offsetWidth; $('#card').classList.add('al-shake');
  } finally { busy(e.target, false); }
});

function locked(mins) {
  show('locked');
  $('#lockedTxt').textContent = t('Too many failed attempts. For your security this account is locked for 15 minutes. You can try again later or reset your password.');
  const until = Date.now() + mins * 60e3;
  clearInterval(lockTimer);
  const tick = () => { const s = Math.max(0, Math.round((until - Date.now()) / 1000)); $('#lockedCount').textContent = s ? t('Try again in {m}:{s}', { m: Math.floor(s / 60), s: String(s % 60).padStart(2, '0') }) : t('You can try again now.'); if (!s) clearInterval(lockTimer); };
  tick(); lockTimer = setInterval(tick, 1000);
}

/* ---------- two-step code ---------- */
const boxes = $$('#otpBoxes input');
boxes.forEach((b, i) => {
  b.addEventListener('input', () => { b.value = b.value.replace(/\D/g, '').slice(-1); if (b.value && boxes[i + 1]) boxes[i + 1].focus(); if (boxes.every((x) => x.value)) $('#otpF').requestSubmit(); });
  b.addEventListener('keydown', (e) => { if (e.key === 'Backspace' && !b.value && boxes[i - 1]) boxes[i - 1].focus(); });
  b.addEventListener('paste', (e) => { const d = (e.clipboardData.getData('text') || '').replace(/\D/g, '').slice(0, 6); if (d.length) { e.preventDefault(); d.split('').forEach((c, j) => { if (boxes[j]) boxes[j].value = c; }); boxes[Math.min(5, d.length)]?.focus(); if (d.length === 6) $('#otpF').requestSubmit(); } });
});
let otpTimer = null;
function otpTick() { const s = 30 - (Math.floor(Date.now() / 1000) % 30); const el = $('#otpTick'); if (!el) return; el.innerHTML = esc(t('The code in your app changes in {s}s', { s: '§' })).replace('§', `<b>${s}</b>`); }
new MutationObserver(() => { const on = !$('.al-scr[data-scr="otp"]').hidden; clearInterval(otpTimer); if (on) { otpTick(); otpTimer = setInterval(otpTick, 1000); } }).observe($('.al-scr[data-scr="otp"]'), { attributes: true, attributeFilter: ['hidden'] });
$('#useBackup').addEventListener('click', () => { const bk = $('#backup'); bk.hidden = !bk.hidden; $('#otpBoxes').hidden = !bk.hidden; (bk.hidden ? boxes[0] : bk).focus(); });
$('#otpF').addEventListener('submit', async (e) => {
  e.preventDefault(); msg('#otpMsg', '');
  const code = $('#backup').hidden ? boxes.map((b) => b.value).join('') : $('#backup').value.trim();
  if (code.length < 6) { msg('#otpMsg', t('Enter the 6 digits')); return; }
  busy(e.target, true);
  try { success(await post('/api/auth/2fa', { challenge, code })); }
  catch (err) { boxes.forEach((b) => { b.value = ''; }); boxes[0].focus(); msg('#otpMsg', err.status === 401 ? t('The sign-in step expired. Please sign in again.') : t('That code is not correct')); if (err.status === 401) setTimeout(() => show('login'), 1500); }
  finally { busy(e.target, false); }
});

/* ---------- forgot / reset ---------- */
function forgotTexts() {
  $('#forgotSub').textContent = opts.email_codes ? t('Enter your admin email and we will send a 6-digit code to reset your password.') : t('Email is not connected yet, so a code cannot be sent. Your request goes to the other administrators, who can send you a reset link.');
  $('#forgotBtn').textContent = opts.email_codes ? t('Send Reset Code') : t('Ask for a reset link');
  $('#haveCode').hidden = !opts.email_codes;
}
$('#forgotF').addEventListener('submit', async (e) => {
  e.preventDefault(); msg('#forgotMsg', '');
  const email = $('#femail').value.trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { msg('#forgotMsg', t('Enter a valid email address')); return; }
  busy(e.target, true);
  try {
    if (opts.email_codes) { await post('/api/auth/recover/send', { email, channel: 'email' }); msg('#forgotMsg', t('If this email belongs to an active account, a code is on its way.'), true); setTimeout(() => show('reset'), 900); }
    else { const r = await post('/api/auth/forgot', { email }); msg('#forgotMsg', t(r.message), true); }
  } catch (err) { msg('#forgotMsg', err.message); } finally { busy(e.target, false); }
});
const rules = { len: (p) => p.length >= 8, up: (p) => /[A-Z]/.test(p), num: (p) => /\d/.test(p), sp: (p) => /[^A-Za-z0-9]/.test(p) };
$('#npw').addEventListener('input', () => { const p = $('#npw').value; $$('#rules li').forEach((li) => li.classList.toggle('ok', rules[li.dataset.r](p))); });
$('#resetF').addEventListener('submit', async (e) => {
  e.preventDefault(); msg('#resetMsg', '');
  const p = $('#npw').value, c = $('#cpw').value;
  if (!Object.values(rules).every((f) => f(p))) { msg('#resetMsg', t('The new password does not meet all the rules below.')); return; }
  if (p !== c) { msg('#resetMsg', t('The two passwords do not match')); return; }
  busy(e.target, true);
  try {
    if (resetToken) await post('/api/auth/reset', { token: resetToken, password: p });
    else await post('/api/auth/recover/verify', { email: $('#femail').value.trim(), code: $('#rcode').value.trim(), password: p });
    resetToken = null; history.replaceState(null, '', '/admin');
    show('login'); msg('#loginMsg', t('Password updated. You can sign in now.'), true);
  } catch (err) { msg('#resetMsg', err.message); } finally { busy(e.target, false); }
});

/* ---------- language ---------- */
async function setLang(l) {
  LANG = l; $('#langSel').value = l;
  try { localStorage.setItem('wl_admin_lang', l); } catch { /* blocked */ }
  DICT = l === 'en' ? {} : ((await fetch('/api/public/i18n/' + l).then((r) => r.json()).catch(() => ({}))).phrases || {});
  $$('[data-t]').forEach((el) => { el.dataset.src = el.dataset.src || el.textContent; el.textContent = t(el.dataset.src); });
  $$('input[placeholder], [aria-label]').forEach((el) => {
    if (el.placeholder && el.placeholder.trim() && !/^X+-X+$/.test(el.placeholder)) { el.dataset.ph = el.dataset.ph || el.placeholder; el.placeholder = t(el.dataset.ph); }
    const al = el.getAttribute('aria-label'); if (al) { el.dataset.al = el.dataset.al || al; el.setAttribute('aria-label', t(el.dataset.al, { n: '' }).trim()); }
  });
  root.lang = l === 'hinglish' ? 'en' : l;
  forgotTexts();
}
$('#langSel').addEventListener('change', (e) => setLang(e.target.value));

/* ---------- start ---------- */
(async () => {
  try { const r = await fetch('/api/auth/login-options').then((x) => x.json()); opts = r || opts; } catch { /* offline: keep defaults */ }
  $('#googleBox').hidden = !opts.google;
  $('#googleBtn').addEventListener('click', (e) => { e.currentTarget.href = '/api/auth/google/start?portal=admin' + ($('#remember').checked ? '&remember=1' : ''); });
  await setLang(['en', 'hi', 'hinglish'].includes(LANG) ? LANG : 'en');
  const p = new URLSearchParams(location.search);
  if (p.get('challenge')) { challenge = p.get('challenge'); history.replaceState(null, '', '/admin'); show('otp'); return; }
  if (p.get('token')) { resetToken = p.get('token'); $('#codeRow').hidden = true; show('reset'); return; }
  const ge = p.get('error');
  if (ge) { history.replaceState(null, '', '/admin'); msg('#loginMsg', ge === 'google_no_account' ? t('This Google account is not an active administrator here.') : t('Google sign-in did not work. Please try again or use your password.')); }
  // already signed in? go straight to the dashboard
  try { const me = await fetch('/api/auth/me', { credentials: 'same-origin', headers: { 'X-WL-Realm': 'admin' } }); if (me.ok) { location.replace('/console'); return; } } catch { /* not signed in */ }
  show('login');
})();
