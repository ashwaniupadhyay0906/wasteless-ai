// WAI v1.11–1.12: Appearance (style, page layout, density) and the preloader, applied before the page paints.
// Loaded without "defer" in <head>, so the chosen style is on <html> before anything is drawn (no flash).
// The settings come from Admin → Appearance; the last copy is kept in localStorage so the next visit starts right away.
(function () {
  var KEY = 'wl_appearance', SEEN = 'wl_preloader_seen';
  var DEF = { style: 'classic', density: 'dense', preloader: 'leaf', preloader_mode: 'once', preloader_speed: 'normal', preloader_brand: true, brand_name: 'WasteLess AI', brand_short: 'WAI' };
  // v1.12: every style also has its own page layout (sidebar / header shape). Phones always use the drawer.
  var LAYOUT = { classic: 'standard', premium: 'floating', minimal: 'rail', saffron: 'topnav', glass: 'floating', corporate: 'twolevel',
    royal: 'standard', neon: 'rail', earth: 'standard', bento: 'topnav', compact: 'standard', ocean: 'floating' };
  var DENS = ['comfortable', 'compact', 'dense'];
  var SPEED = { slow: 1.5, normal: 1, fast: 0.65 };
  var root = document.documentElement;
  function read() { try { return Object.assign({}, DEF, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) { return Object.assign({}, DEF); } }
  function save(a) { try { localStorage.setItem(KEY, JSON.stringify(a)); } catch (e) { /* storage blocked */ } }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  // v1.12b: drawn after the design reference — gradient leaves, glow, glossy shapes, the name inside the rings.
  // Every shade comes from the style/theme colours (--pl-a, --pl-b, --pl-g in css/preloader.css), so a new theme recolours them all.
  var uid = 0;
  function leaf(cls) { // a two-tone gradient leaf with a vein; ids are unique so many previews can share a page
    var id = 'wlg' + (++uid);
    return '<svg class="pl-lf ' + (cls || '') + '" viewBox="0 0 24 24" aria-hidden="true"><defs><linearGradient id="' + id + '" x1="0" y1="1" x2="1" y2="0">'
      + '<stop offset="0" class="g0"/><stop offset="1" class="g1"/></linearGradient></defs>'
      + '<path fill="url(#' + id + ')" d="M3 21C3 9.5 10 3 21 3c0 11.5-6.5 18-18 18z"/><path class="v" d="M4.5 19.5 15 9"/></svg>';
  }
  function sprout() { return '<span class="sprout">' + leaf('lf-l') + leaf('lf-r') + '</span>'; }
  var STEAM = '<svg class="pl-steam" viewBox="0 0 60 34" aria-hidden="true"><path d="M14 32c-6-7 6-10 0-18s4-11 0-14"/><path d="M30 32c-6-7 6-10 0-18s4-11 0-14"/><path d="M46 32c-6-7 6-10 0-18s4-11 0-14"/></svg>';
  // the name block used inside rings and tiles (only when "show the site name" is on)
  function mark(a, big) { return '<span class="pl-mark' + (big ? ' big' : '') + '">' + leaf() + (a.preloader_brand ? '<b>' + esc(a.brand_short) + '</b><small>' + esc(a.brand_name) + '</small>' : '') + '</span>'; }
  function tile(a) { return '<div class="pl-tile">' + sprout() + (a.preloader_brand ? '<b>' + esc(a.brand_short) + '</b>' : '') + '<i class="pl-smile"></i></div>'; }

  // inside: true = the name is drawn inside the shape, so it is not repeated under it
  var P = {
    leaf: { name: 'Sprouting Leaf', group: 'nature', html: function () { return '<div class="pl-art pl-leaf"><i class="arc"></i><i class="soil"></i><i class="stem"></i><span class="pl-l1">' + leaf() + '</span><span class="pl-l2">' + leaf() + '</span></div>'; } },
    bowl: { name: 'Filling Bowl', group: 'food', html: function () { return '<div class="pl-art pl-bowl">' + STEAM + '<div class="cup"><i class="liq"></i><i class="shine"></i><span class="mk">' + leaf() + '</span></div><i class="plate"></i></div>'; } },
    cloche: { name: 'Lifting Cloche', group: 'food', html: function () { return '<div class="pl-art pl-cloche"><i class="beam"></i><i class="plate"></i><div class="dome"><i class="knob"></i><i class="gloss"></i><span class="mk">' + leaf() + '</span><i class="rim"></i></div><i class="sp s1">✦</i><i class="sp s2">✦</i><i class="sp s3">✦</i></div>'; } },
    pulse: { name: 'Pulse Rings', group: 'brand', inside: true, html: function (a) { return '<div class="pl-art pl-pulse"><i></i><i></i><i></i><div class="core">' + mark(a) + '</div></div>'; } },
    arcs: { name: 'Dual Arcs', group: 'brand', inside: true, html: function (a) { return '<div class="pl-art pl-arcs"><i class="arc a1"></i><i class="arc a2"></i><div class="core">' + mark(a) + '</div></div>'; } },
    dots: { name: 'Three-dot Wave', group: 'brand', html: function () { return '<div class="pl-art pl-dots"><span><i></i><b></b></span><span><i></i><b></b></span><span><i></i><b></b></span></div>'; } },
    orbit: { name: 'Orbit', group: 'brand', inside: true, html: function (a) { return '<div class="pl-art pl-orbit"><i class="path"></i><span class="o o1"><i></i></span><span class="o o2"><i></i></span><span class="o o3"><i></i></span><div class="core">' + mark(a) + '</div></div>'; } },
    breath: { name: 'Breathing Logo', group: 'brand', inside: true, html: function (a) { return '<div class="pl-art pl-breath">' + tile(a) + '</div>'; } },
    blob: { name: 'Soft Blob', group: 'nature', inside: true, html: function (a) { return '<div class="pl-art pl-blob"><i class="b"></i><i class="b b2"></i><div class="core">' + mark(a) + '</div></div>'; } },
    bars: { name: 'Rising Bars', group: 'brand', html: function () { return '<div class="pl-art pl-bars"><i></i><i></i><i></i><i></i><i></i></div>'; } },
    ripple: { name: 'Water Ripple', group: 'nature', html: function () { return '<div class="pl-art pl-ripple"><i class="drop"></i><i class="r"></i><i class="r"></i><i class="r"></i></div>'; } },
    shimmer: { name: 'Shimmer Line', group: 'brand', html: function () { return '<div class="pl-art pl-shimmer"><span class="top">' + leaf() + '</span></div>'; } },
  };
  // Full markup for one preloader, with the site name under it when switched on (unless it is already inside)
  function markup(key, a) {
    a = Object.assign({}, DEF, a || {});
    var p = P[key] || P.leaf;
    var brand = a.preloader_brand && !p.inside ? '<div class="pl-brand"><b>' + esc(a.brand_short) + '</b><small>' + esc(a.brand_name) + '</small></div>' : '';
    var after = key === 'shimmer' ? '<span class="pl-shline"><i></i></span>' : '';
    return '<div class="pl-box pl-k-' + key + '" style="--pl-k:' + (SPEED[a.preloader_speed] || 1) + '">' + p.html(a) + brand + after + '</div>';
  }
  window.WL_PRELOADERS = P;
  window.wlPreloaderMarkup = markup;

  // ---- v1.22: each area keeps its own theme and its own zoom.
  // site = website and small public pages, admin = /admin + /console, panel = /app (food provider, NGO, staff).
  // Changing the theme or zoom in one area never changes another area, and nothing is shared across tabs live.
  var path = location.pathname;
  var REALM = /^\/(console|admin)(\/|$)/.test(path) ? 'admin' : /^\/app(\/|$)/.test(path) ? 'panel' : 'site';
  window.WL_REALM = REALM;
  window.wlThemeKey = 'wl_theme_' + REALM;
  function getLS(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function setLS(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* storage blocked */ } }
  // first visit after the update: the website starts light (as designed); panels keep what they had before
  if (!getLS(window.wlThemeKey)) setLS(window.wlThemeKey, REALM === 'site' ? 'light' : (getLS('wl_theme') || 'system'));
  // zoom: "100%" in the app = the size the designs use (what used to need 80% browser zoom on a laptop)
  var DF = { comfortable: 1, compact: 0.94, dense: 0.88 };
  var ZK = 'wl_zoom_' + REALM, STEPS = [0.7, 0.8, 0.9, 1, 1.1, 1.2, 1.3];
  var dens = 'comfortable';
  function base() { var w = window.innerWidth || 1280; return w >= 1200 ? 0.8 : w >= 760 ? 0.9 : 1; }
  function user() { var z = parseFloat(getLS(ZK)); return STEPS.indexOf(z) >= 0 ? z : 1; }
  function applyZoom() {
    var f = Math.round(base() * user() * (window.innerWidth >= 760 ? (DF[dens] || 1) : 1) * 1000) / 1000;
    root.style.zoom = f === 1 ? '' : String(f);
    root.style.setProperty('--vh', 'calc(100vh / ' + f + ')');
    root.style.setProperty('--svh100', 'calc(100svh / ' + f + ')');
    root.style.setProperty('--wl-zoom', String(f));
  }
  window.wlGetZoom = user;
  window.wlSetZoom = function (z) { if (z === 'in' || z === 'out') { var i = STEPS.indexOf(user()); z = STEPS[Math.max(0, Math.min(STEPS.length - 1, i + (z === 'in' ? 1 : -1)))]; } if (z === 'reset') z = 1; if (STEPS.indexOf(z) < 0) return user(); setLS(ZK, String(z)); applyZoom(); try { window.dispatchEvent(new CustomEvent('wl-zoom', { detail: z })); } catch (e) { /* old browser */ } return z; };
  // Ctrl / Cmd with + - 0 or the mouse wheel: zoom only this area, not every tab of the site
  window.addEventListener('keydown', function (e) {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    var k = e.key;
    if (k === '+' || k === '=' ) { e.preventDefault(); window.wlSetZoom('in'); }
    else if (k === '-' || k === '_') { e.preventDefault(); window.wlSetZoom('out'); }
    else if (k === '0') { e.preventDefault(); window.wlSetZoom('reset'); }
  }, true);
  window.addEventListener('wheel', function (e) { if (!e.ctrlKey) return; e.preventDefault(); window.wlSetZoom(e.deltaY < 0 ? 'in' : 'out'); }, { passive: false });
  window.addEventListener('resize', applyZoom);

  function apply(a) {
    var st = LAYOUT[a.style] ? a.style : 'classic';
    root.dataset.style = st;
    root.dataset.layout = LAYOUT[st];
    root.dataset.density = DENS.indexOf(a.density) >= 0 ? a.density : 'dense';
    dens = REALM === 'site' ? 'comfortable' : root.dataset.density;
    applyZoom();
  }
  // Used by the dashboard (React) after a live change, and by Admin → Appearance for the preview
  window.wlApplyAppearance = function (a, keep) { a = Object.assign({}, DEF, a || {}); apply(a); if (keep !== false) save(a); };
  // Admin → Appearance: show a preloader full screen for a few seconds (click or Esc closes it)
  window.wlPreviewPreloader = function (key, a, ms) {
    var el = document.createElement('div');
    el.className = 'wl-preloader pl-preview-full';
    el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Preloader preview');
    el.innerHTML = markup(key, a) + '<button type="button" class="pl-close" aria-label="Close">✕</button>';
    var done = function () { if (!el.isConnected) return; el.classList.add('pl-out'); setTimeout(function () { el.remove(); }, 420); document.removeEventListener('keydown', k); };
    var k = function (e) { if (e.key === 'Escape') done(); };
    el.addEventListener('click', done); document.addEventListener('keydown', k);
    document.body.appendChild(el); setTimeout(done, ms || 4000);
  };

  var a = read();
  apply(a);
  // the saved theme too, so the preloader and first paint already have the right colours
  try { var th = localStorage.getItem(window.wlThemeKey); if (th === 'system') th = matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'; if (['light', 'dark', 'night', 'contrast'].indexOf(th) >= 0) root.dataset.theme = th; } catch (e) { /* blocked */ }

  // ---- preloader overlay
  var show = a.preloader_mode === 'always' || (a.preloader_mode === 'once' && !sessionStorage.getItem(SEEN));
  var el = null, started = Date.now();
  function hide() {
    if (!el) return;
    var wait = Math.max(0, 650 - (Date.now() - started)); // short minimum so it does not flicker
    setTimeout(function () { if (!el) return; el.classList.add('pl-out'); var e = el; el = null; setTimeout(function () { e.remove(); }, 420); }, wait);
  }
  if (show && P[a.preloader]) {
    try { sessionStorage.setItem(SEEN, '1'); } catch (e) { /* blocked */ }
    el = document.createElement('div');
    el.className = 'wl-preloader';
    el.setAttribute('role', 'progressbar'); el.setAttribute('aria-busy', 'true'); el.setAttribute('aria-label', 'Loading');
    el.innerHTML = markup(a.preloader, a);
    var add = function () { if (el && !el.isConnected) document.body.appendChild(el); };
    if (document.body) add(); else document.addEventListener('DOMContentLoaded', add);
    window.addEventListener('load', hide);
    setTimeout(hide, 3500); // never longer than this, even if something fails to load
  }

  // ---- refresh the settings for next time (and now, if they changed)
  try {
    fetch('/api/public/appearance', { credentials: 'same-origin' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (n) {
      if (!n) return; save(n);
      if (n.style !== a.style || n.density !== a.density) apply(n);
    }).catch(function () {});
  } catch (e) { /* old browser */ }
})();
