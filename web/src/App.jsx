import { useEffect, useMemo, useState, useCallback, useRef } from 'react';
import { api, setApiLang, flushQueue, offlineCount } from './lib/api.js';
import { t, tr, LANGS, loadLang, LangContext, clock, longDate, when, langDir } from './lib/i18n.js';
import { applyTheme, THEMES, themeKey } from './lib/theme.js';
import { connectLive, onLive } from './lib/live.js';
import { Toasts, DialogHost, Modal, Btn, toast, ExportMenu } from './ui/kit.jsx';
import { setReportMeta } from './ui/report.js';
import { providerPages } from './pages/provider/index.jsx';
import { ngoPages } from './pages/ngo/index.jsx';
import { sharedPages } from './pages/shared/index.jsx';
import { adminPages } from './pages/admin/index.jsx';
import { mlPages } from './pages/ml/index.jsx';
import { ReleaseCard } from './pages/admin/updates.jsx';
import { PageHero } from './ui/hero.jsx';
import { Ic } from './ui/icons.jsx';
import Assistant from './ui/assistant.jsx';
import { useNotifyEngine, BellMenu, NotifyToasts, SoundPill } from './ui/notify.jsx';
import { studioPage } from './pages/studio/index.jsx';
import { socialPage } from './pages/social/index.jsx';
import { v102AdminPages } from './pages/v102/admin.jsx';
import { v102ProviderPages, v102NgoPages, volunteerPages } from './pages/v102/org.jsx';
import { supportPanelPages } from './pages/support/index.jsx';

export const ADMIN_PERMS = {
  super: ['*'], verifier: ['users', 'orgs', 'documents', 'resets', 'reports', 'map'],
  moderator: ['stories', 'messages', 'complaints', 'support', 'announcements', 'listings'],
  content: ['cms', 'releases', 'stories', 'branding', 'translations', 'holidays', 'studio'], analyst: ['ml', 'reports', 'map', 'listings', 'holidays', 'research'],
  country_admin: ['users', 'orgs', 'documents', 'resets', 'complaints', 'support', 'listings', 'reports', 'map', 'announcements', 'holidays', 'geo', 'emergency', 'impact', 'social', 'studio'],
  city_admin: ['users', 'orgs', 'documents', 'resets', 'complaints', 'support', 'listings', 'reports', 'map', 'announcements', 'emergency', 'impact'],
  inspector: ['inspect', 'map'], marketing: ['social', 'studio', 'cms', 'reports'],
};
export const canDo = (user, perm) => !perm || (ADMIN_PERMS[user.admin_role || 'super'] || []).some((p) => p === '*' || p === perm);
export const ROLE_NAMES = { super: 'Super admin', verifier: 'Verifier', moderator: 'Moderator', content: 'Content manager', analyst: 'Analyst', country_admin: 'Country admin', city_admin: 'City admin', inspector: 'Food Safety Officer', marketing: 'Marketing' };
const PANEL = { provider: 'Food Provider Panel', ngo: 'NGO / Partner Panel', admin: 'Admin Panel' };
const THEME_LABEL = { system: 'System', light: 'Light', dark: 'Dark', night: 'Night', contrast: 'High contrast' };
const THEME_ICON = { system: '🖥', light: '☀', dark: '🌙', night: '🌑', contrast: '◐' };
const HELLO = { admin: "Here's what's happening on {s} today.", provider: "Here's how {o} is doing today: forecast, waste and pickups.", ngo: "Here's what's waiting for {o} today: nearby surplus and pickups.", volunteer: 'Your pickups and deliveries for today.' };

const TOURS = {
  provider: [['🍳', 'Log what you cook', 'Each evening enter how much was prepared, sold and wasted. Two weeks of logs unlock the AI forecast.', 'log'],
    ['📈', 'Cook the right amount', 'The AI forecast tells you how much to prepare tomorrow, and the what-if tool shows the waste for any quantity.', 'forecast'],
    ['🍱', 'Share surplus in one tap', 'List extra food and nearby NGOs are told at once. Give the 4-digit handover code to the person who collects it.', 'listings'],
    ['✦', 'Ask the assistant', 'Press ✦ at the bottom right — ask questions, or say “make a thank-you poster in Hindi”.', null]],
  ngo: [['📍', 'Find food near you', 'Nearby surplus shows listings that match your capacity and diet, best first.', 'nearby'],
    ['🚚', 'Collect safely', 'Check the food, enter the kitchen\'s handover code, share live location and add a photo when you deliver.', 'pickups'],
    ['🎉', 'Weddings and homes', 'Families and event hosts can offer food without an account — claim it in Donor offers.', 'donors'],
    ['✦', 'Ask the assistant', 'Press ✦ at the bottom right for help at any time.', null]],
  admin: [['👥', 'Approve organisations', 'New kitchens and NGOs wait for approval and document checks.', 'users'],
    ['🌍', 'Grow city by city', 'Add countries and cities, set local rules and launch when ready.', 'geo'],
    ['🔌', 'Connect services', 'Add keys for AI, SMS, WhatsApp, email, social media and payments in Integrations.', 'integrations'],
    ['✦', 'Ask the assistant', 'Press ✦ to ask about approvals, impact or to make a report.', null]],
  volunteer: [['🚴', 'Your tasks', 'Pickups assigned to you appear here with directions.', 'home'], ['📡', 'Share location', 'Share live location so the kitchen sees when you will arrive.', 'home']],
};

// v1.05: top-bar helpers — find any page by name, theme button with a small menu, account menu
function PageSearch({ groups, onGo }) {
  const [q, setQ] = useState(''); const [open, setOpen] = useState(false); const [hi, setHi] = useState(0);
  const all = groups.flatMap((g) => g.pages.map((p) => ({ ...p, group: g.group })));
  const hits = q.trim() ? all.filter((p) => (t(p.title) + ' ' + p.title + ' ' + t(p.group)).toLowerCase().includes(q.trim().toLowerCase())).slice(0, 8) : [];
  const go = (p) => { if (!p) return; onGo(p.key); setQ(''); setOpen(false); };
  return <div className="tsearch" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
    <span aria-hidden="true">⌕</span>
    <input type="search" value={q} placeholder={t('Search pages…')} aria-label={t('Search pages')} onFocus={() => setOpen(true)}
      onChange={(e) => { setQ(e.target.value); setHi(0); setOpen(true); }}
      onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => Math.min(h + 1, hits.length - 1)); } else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); } else if (e.key === 'Enter') go(hits[hi]); else if (e.key === 'Escape') setOpen(false); }} />
    {open && q.trim() && <div className="tsearch-pop" role="listbox">{hits.length ? hits.map((p, i) => <button key={p.key} role="option" aria-selected={i === hi} className={i === hi ? 'on' : ''} onMouseDown={(e) => e.preventDefault()} onClick={() => go(p)}><span aria-hidden="true">{p.icon}</span><span>{t(p.title)}</span><small>{t(p.group)}</small></button>) : <p className="muted small">{t('No page matches')}</p>}</div>}
  </div>;
}
function Pop({ button, children, label, className = '' }) {
  const [open, setOpen] = useState(false); const ref = useRef(null);
  useEffect(() => { if (!open) return; const off = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); }; const esc = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', off); document.addEventListener('keydown', esc); return () => { document.removeEventListener('mousedown', off); document.removeEventListener('keydown', esc); }; }, [open]);
  return <div className={`pop-wrap ${className}`} ref={ref}><button className="icon-btn" aria-haspopup="true" aria-expanded={open} aria-label={label} title={label} onClick={() => setOpen(!open)}>{button}</button>
    {open && <div className="pop-menu" role="menu" onClick={(e) => { if (e.target.closest('[data-close]')) setOpen(false); }}>{children}</div>}</div>;
}

function greeting(d) { const h = d.getHours(); return h < 12 ? t('Good morning') : h < 17 ? t('Good afternoon') : t('Good evening'); }

// v1.22: screen size for this area only (admin or dashboard) — Ctrl + / Ctrl − do the same
// v1.23: account pages use the compact header from the designs (title + line in the top bar, no banner)
const COMPACT = {
  notifications: 'Stay updated with your donations, pickups, approvals and account activity.',
  security: 'Manage your account security, login activity and personal preferences.',
  me: 'Manage your profile, account details, role, activity and preferences.',
};
function ZoomRow() {
  const [z, setZ] = useState(() => window.wlGetZoom?.() ?? 1);
  useEffect(() => { const h = (e) => setZ(e.detail); window.addEventListener('wl-zoom', h); return () => window.removeEventListener('wl-zoom', h); }, []);
  if (!window.wlSetZoom) return null;
  return <div className="zoom-row" role="group" aria-label={t('Screen size')}><span>{t('Screen size')}</span>
    <button type="button" aria-label={t('Smaller')} onClick={() => setZ(window.wlSetZoom('out'))}>−</button>
    <button type="button" className="zr-val" title={t('Reset')} onClick={() => setZ(window.wlSetZoom('reset'))}>{Math.round(z * 100)}%</button>
    <button type="button" aria-label={t('Larger')} onClick={() => setZ(window.wlSetZoom('in'))}>+</button></div>;
}

function Logo({ branding, theme }) {
  const dark = theme !== 'light';
  const src = dark && branding.logo_dark ? branding.logo_dark : branding.logo;
  if (!src) return (
    <span className="brand-default"><svg viewBox="0 0 32 32" aria-hidden="true"><path d="M5 27C5 13 13 5 27 5c0 14-8 22-22 22Z" fill="currentColor" /><path d="M5 27 18 14" stroke="var(--bg)" strokeWidth="2" strokeLinecap="round" /></svg>
      <span>{branding.site_name.replace(/ AI$/, '')} <b>{/ AI$/.test(branding.site_name) ? 'AI' : ''}</b></span></span>
  );
  // a dark logo on a dark theme (or light on light) gets a soft plate so it stays visible
  // the sidebar is always dark, so a dark logo without a separate dark-theme version gets a light plate
  const plate = !branding.logo_dark && (branding.logo_luminance ?? 0) < 0.3;
  // the logo always comes with the site name, so the brand reads as a name, not only a picture
  return <span className="brand-lockup"><span className={`brand-img ${plate ? 'plate' : ''}`}><img src={'/' + src} alt="" /></span><span className="brand-name">{branding.site_name}</span></span>;
}

export default function App({ me, branding: initialBranding, version: initialVersion }) {
  const [user, setUser] = useState({ ...me.user, flags: me.flags || {}, viewed_by_name: me.viewed_by });
  const [lang, setLangState] = useState(me.user.lang || 'en');
  const [theme, setTheme] = useState(me.user.theme && me.user.theme !== 'system' ? me.user.theme : (localStorage.getItem(themeKey()) || initialBranding.default_theme || 'system'));
  const [branding, setBranding] = useState(initialBranding);
  const [version, setVersion] = useState(initialVersion);
  const [route, setRoute] = useState(location.hash.slice(1).split('?')[0]);
  const [emergencies, setEmergencies] = useState([]);
  const [tour, setTour] = useState(!me.user.onboarded && !me.viewed_by ? 0 : null);
  const [now, setNow] = useState(new Date());
  const [sideOpen, setSideOpen] = useState(false);
  const [showNotifs, setShowNotifs] = useState(false);
  const [whatsNew, setWhatsNew] = useState(null);
  const [online, setOnline] = useState(navigator.onLine);
  const [queued, setQueued] = useState(offlineCount());
  const [, force] = useState(0);
  const [mustSetup2fa, setMust] = useState(me.must_setup_2fa);

  // pages for this role
  const modules = useMemo(() => {
    const tools = { group: 'Create & share', pages: [studioPage, ...(user.role === 'admin' ? [socialPage] : [])] };
    if (user.org_role === 'volunteer') return [volunteerPages, { group: 'Account', pages: sharedPages(user).pages.filter((p) => ['notifications', 'security'].includes(p.key)) }];
    if (user.role === 'provider') return [providerPages, v102ProviderPages, tools, supportPanelPages, sharedPages(user)];
    if (user.role === 'ngo') return [ngoPages, v102NgoPages, tools, supportPanelPages, sharedPages(user)];
    return [...adminPages.slice(0, -1), ...v102AdminPages, tools, ...mlPages, adminPages[adminPages.length - 1]];
  }, [user]);
  const flagOk = (p) => !p.flag || user.flags?.[p.flag] !== false;
  const featureFor = { studio: 'studio', social: 'social', donors: 'donors', emergency: 'emergency', research: 'research' };
  const visible = useMemo(() => modules.map((m) => ({ ...m, pages: m.pages.filter((p) => canDo(user, p.perm) && (!p.manager || user.org_role !== 'staff') && flagOk(p) && (!featureFor[p.key] || user.flags?.[featureFor[p.key]] !== false)) })).filter((m) => m.pages.length), [modules, user]); // eslint-disable-line
  const pages = visible.flatMap((m) => m.pages);
  const current = mustSetup2fa ? pages.find((p) => p.key === 'security') || pages[0] : pages.find((p) => p.key === route) || pages[0];

  const setLang = useCallback(async (l) => {
    await loadLang(l); setApiLang(l); setLangState(l);
    document.documentElement.lang = l === 'hinglish' ? 'en' : l; document.documentElement.dir = langDir(l);
    document.cookie = `wl_lang=${l}; path=/; max-age=31536000; SameSite=Lax`;
    api('/api/auth/preferences', { method: 'PATCH', body: { lang: l } }).catch(() => {});
    force((x) => x + 1);
  }, []);
  const changeTheme = (th) => { setTheme(th); applyTheme(th, branding.brand_color); api('/api/auth/preferences', { method: 'PATCH', body: { theme: th } }).catch(() => {}); };

  useEffect(() => { applyTheme(theme, branding.brand_color); }, [theme, branding.brand_color]);
  // v1.03: palette from Admin → Design & theme (same colours as the website)
  useEffect(() => {
    const d = branding.design; let el = document.getElementById('designOverride');
    if (!el) { el = document.createElement('style'); el.id = 'designOverride'; document.head.appendChild(el); }
    const css = d ? ['light', 'dark'].map((m) => {
      const x = d[m]; if (!x) return '';
      const v = [x.bg && `--bg:${x.bg}`, x.card && `--card:${x.card}`, x.ink && `--text:${x.ink}`, x.muted && `--muted:${x.muted}`].filter(Boolean);
      return v.length ? `[data-theme="${m}"]{${v.join(';')}}` : '';
    }).join('') + (d.motion === 'reduced' ? '*,*::before,*::after{animation-duration:.001ms!important;transition-duration:.001ms!important}' : '')
      + (d.radius ? `html.wl-app .card,html.wl-app .kpi.kx{border-radius:${{ none: 0, small: 6, medium: 16, large: 22, full: 28 }[d.radius]}px!important}html.wl-app .btn,html.wl-app .tabs-row button{border-radius:${{ none: 0, small: 6, medium: 12, large: 14, full: 999 }[d.radius]}px!important}` : '')
      + (d.shadow ? `html.wl-app .card{box-shadow:${{ none: 'none', soft: '0 1px 2px rgba(0,0,0,.04),0 8px 24px -18px rgba(0,0,0,.25)', medium: '0 2px 6px rgba(0,0,0,.06),0 14px 30px -18px rgba(0,0,0,.35)', strong: '0 4px 10px rgba(0,0,0,.08),0 20px 40px -16px rgba(0,0,0,.45)' }[d.shadow]}!important}` : '')
      + (d.spacing && d.spacing !== 'default' ? `html.wl-app .view{gap:${d.spacing === 'compact' ? 10 : 22}px}html.wl-app .card{padding:${d.spacing === 'compact' ? 12 : 22}px}` : '') : '';
    el.textContent = css;
  }, [branding.design]);
  useEffect(() => { const i = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(i); }, []);
  useEffect(() => { const h = () => { setRoute(location.hash.slice(1).split('?')[0]); setSideOpen(false); window.scrollTo(0, 0); }; addEventListener('hashchange', h); return () => removeEventListener('hashchange', h); }, []);
  useEffect(() => { document.title = `${t(current?.title || '')} — ${branding.site_name}`; }, [current, lang, branding.site_name]);
  // v1.18: remember the page before Support, so "Report a problem" can say where it happened (page name only, no data)
  useEffect(() => { try { if (current?.key && current.key !== 'helpdesk') sessionStorage.setItem('wl_lastpage', `${current.key}|${current.title}`); } catch { /* storage blocked */ } }, [current?.key]);

  // favicon from branding
  useEffect(() => { const l = document.querySelector('link[rel=icon]'); if (l) l.href = `/api/public/favicon?v=${branding.updated_at || ''}`; }, [branding.updated_at]);

  useEffect(() => {
    connectLive();
    const off = onLive(async (e) => {
      if (e.type === 'branding') setBranding(await api('/api/public/branding'));
    });
    // offline support
    const up = async () => { setOnline(true); const n = await flushQueue(); if (n) toast(t('{n} saved entries were sent', { n })); setQueued(offlineCount()); };
    const down = () => setOnline(false);
    addEventListener('online', up); addEventListener('offline', down);
    const q = setInterval(() => setQueued(offlineCount()), 4000);
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
    return () => { off(); removeEventListener('online', up); removeEventListener('offline', down); clearInterval(q); };
  }, []);

  // version chip + one-time "What's new" after an update
  useEffect(() => {
    const key = 'wl_seen_' + user.id;
    try {
      const seen = localStorage.getItem(key);
      if (seen && seen !== version.version) api('/api/public/changelog').then((d) => setWhatsNew(d.releases));
      localStorage.setItem(key, version.version);
    } catch { /* storage blocked */ }
    const off = onLive(async (e) => { if (e.type === 'version') setVersion(await api('/api/public/version')); });
    return off;
  }, [user.id, version.version]);

  const eng = useNotifyEngine(user, current?.key);
  const unread = eng.counts.unread;
  const openNotifs = () => setShowNotifs((s) => !s);
  const logout = async () => { await api('/api/auth/logout', { method: 'POST' }).catch(() => {}); location.href = user.role === 'admin' ? '/admin' : '/'; };
  const roleLine = user.role === 'admin' ? t(ROLE_NAMES[user.admin_role || 'super']) : `${user.org_name}${user.org_role === 'staff' ? ' · ' + t('staff') : ''}`;
  const ctx = { user, setUser, branding, setBranding, version, lang, theme, setLang, changeTheme, reloadMe: async () => { const d = await api('/api/auth/me'); setUser({ ...d.user, flags: d.flags || {}, viewed_by_name: d.viewed_by }); setMust(d.must_setup_2fa); } };
  useEffect(() => { api('/api/public/emergencies').then((d) => setEmergencies(d.emergencies)).catch(() => {}); }, []);
  useEffect(() => { document.documentElement.dataset.text = user.text_size || 'normal'; }, [user.text_size]);
  const wl = (() => { try { return JSON.parse(user.white_label || 'null'); } catch { return null; } })();
  useEffect(() => { if (wl?.color) document.documentElement.style.setProperty('--brand', wl.color); }, [wl?.color]);
  // v1.11: Admin → Appearance (style, density, preloader) applies at once, also when changed on another device
  useEffect(() => { if (branding?.appearance) window.wlApplyAppearance?.(branding.appearance); }, [branding?.appearance?.updated_at, branding?.appearance?.style, branding?.appearance?.density]);
  const stopViewAs = async () => {
    const r = await api('/api/auth/view-as/stop', { method: 'POST' }).catch(() => null);
    const dest = r?.relogin ? '/?login=1' : '/console#users'; // v1.18: back to the admin app
    // Same URL: changing only the hash does not reload, so force a reload (v1.11)
    if (location.pathname + location.hash === dest) location.reload(); else location.href = dest;
  };
  const finishTour = () => { setTour(null); api('/api/auth/preferences', { method: 'PATCH', body: { onboarded: true } }).catch(() => {}); };
  const TOUR = TOURS[user.org_role === 'volunteer' ? 'volunteer' : user.role] || [];
  const Page = current?.Comp;
  const currentGroup = visible.find((m) => m.pages.some((p) => p.key === current?.key))?.group;
  // v1.11: sidebar groups can be closed; the choice is remembered on this device
  const [closedGroups, setClosed] = useState(() => { try { return JSON.parse(localStorage.getItem('wl_nav_closed') || '[]'); } catch { return []; } });
  const toggleGroup = (g) => setClosed((l) => { const n = l.includes(g) ? l.filter((x) => x !== g) : [...l, g]; try { localStorage.setItem('wl_nav_closed', JSON.stringify(n)); } catch { /* blocked */ } return n; });
  // v1.12: the style chosen in Admin → Appearance sets data-layout on <html> (standard, floating, rail, topnav, twolevel).
  // Top menu and two-level menu need different markup; on phones and small tablets every layout uses the drawer.
  const [layout, setLayout] = useState(() => document.documentElement.dataset.layout || 'standard');
  const [wide, setWide] = useState(() => matchMedia('(min-width: 921px)').matches);
  useEffect(() => {
    const mo = new MutationObserver(() => setLayout(document.documentElement.dataset.layout || 'standard'));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-layout'] });
    const mq = matchMedia('(min-width: 921px)'); const on = () => setWide(mq.matches); mq.addEventListener('change', on);
    return () => { mo.disconnect(); mq.removeEventListener('change', on); };
  }, []);
  const navMode = wide && (layout === 'topnav' || layout === 'twolevel' || layout === 'rail') ? layout : 'list';
  const [drop, setDrop] = useState(null); // open group in the top menu
  const [tlGroup, setTlGroup] = useState(null); // chosen group in the two-level menu
  useEffect(() => { setDrop(null); }, [current?.key]);
  useEffect(() => {
    if (!drop) return undefined;
    const close = (e) => { if (!e.target.closest?.('.grp-box')) setDrop(null); };
    const esc = (e) => { if (e.key === 'Escape') setDrop(null); };
    document.addEventListener('mousedown', close); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [drop]);
  const activeTl = visible.some((m) => m.group === tlGroup) ? tlGroup : currentGroup || visible[0]?.group;
  const pageLink = (p) => <a key={p.key} href={`#${p.key}`} onClick={() => { setSideOpen(false); setDrop(null); }} className={p.key === current?.key ? 'on' : ''} aria-current={p.key === current?.key ? 'page' : undefined} title={navMode === 'rail' ? t(p.title) : undefined}><span className="ic" aria-hidden="true"><Ic i={p.icon} size={19} /></span><span>{t(p.title)}</span>{eng.sections[p.key] > 0 && p.key !== current?.key && <span className="nav-badge" aria-label={t('{n} unread', { n: eng.sections[p.key] })}>{eng.sections[p.key] > 99 ? '99+' : eng.sections[p.key]}</span>}</a>;
  const initials = user.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  const avatarEl = (cls) => (user.avatar_media_id ? <img className={`avatar ${cls || ''}`} src={`/api/profile/avatar/${user.id}?v=${user.avatar_media_id}`} alt="" /> : <span className={`avatar ${cls || ''}`}>{initials}</span>);
  const viewRef = useRef(null);
  useEffect(() => { setReportMeta({ site: wl?.name || branding.site_name, user: user.name, role: roleLine, panel: t(PANEL[user.role]) }); }, [user.name, roleLine, branding.site_name, wl?.name, lang]); // eslint-disable-line

  return (
    <LangContext.Provider value={{ lang, setLang }}>
      <div className="shell">
        <aside className={`side ${sideOpen ? 'open' : ''}`} aria-label={t('Main menu')}>
          <div className="side-head">
            <a className="brand" href={user.role === 'admin' ? '#overview' : '/'} title={user.role === 'admin' ? t('Overview') : t('Back to website')}><Logo branding={branding} theme={document.documentElement.dataset.theme} /></a>
            <div className="panel-tag">{t(PANEL[user.role])}</div>
            <button className="side-x" onClick={() => setSideOpen(false)} aria-label={t('Close menu')}>✕</button>
          </div>
          {navMode === 'twolevel' ? (
            <nav className="menu tl">
              <div className="tl-rail" role="tablist" aria-label={t('Menu groups')}>{visible.map((m) => <button key={m.group} type="button" role="tab" aria-selected={m.group === activeTl} className={m.group === activeTl ? 'on' : ''} title={t(m.group)} onClick={() => setTlGroup(m.group)}><span className="ic" aria-hidden="true"><Ic i={m.pages[0]?.icon} size={19} /></span><small>{t(m.group)}</small></button>)}</div>
              <div className="tl-pages"><div className="grp">{t(activeTl || '')}</div>{visible.find((m) => m.group === activeTl)?.pages.map(pageLink)}</div>
            </nav>
          ) : (
            <nav className="menu">
              {visible.map((m) => {
                const shut = navMode === 'list' && closedGroups.includes(m.group) && m.group !== currentGroup;
                const top = navMode === 'topnav', open = top && drop === m.group;
                return (
                  <div key={m.group} className={`grp-box${shut ? ' shut' : ''}${open ? ' open' : ''}${top && m.group === currentGroup ? ' has-on' : ''}`}>
                    <button type="button" className="grp" aria-expanded={top ? open : !shut} aria-haspopup={top ? 'true' : undefined} onClick={() => (top ? setDrop(open ? null : m.group) : toggleGroup(m.group))}><span>{t(m.group)}</span><span className="grp-chev" aria-hidden="true">▾</span></button>
                    {!shut && <div className="grp-pages">{m.pages.map(pageLink)}</div>}
                  </div>
                );
              })}
            </nav>
          )}
          <div className="side-foot">
            <button className="version-chip" onClick={() => api('/api/public/changelog').then((d) => setWhatsNew(d.releases))}><span>{version.label}</span><small>{t("What's new")}</small></button>
            <div className="me-card">{avatarEl()}<div className="me-txt"><b>{user.name}</b><small>{roleLine}</small></div>
              <button className="me-out" onClick={logout} aria-label={t('Log out')} title={t('Log out')}>⇥</button></div>
          </div>
        </aside>
        {sideOpen && <div className="side-scrim" onClick={() => setSideOpen(false)} />}
        <div className="main">
          <header className="top">
            <button className="icon-btn menu-toggle" onClick={() => setSideOpen(true)} aria-label={t('Open menu')}><Ic i="☰" size={20} /></button>
            {COMPACT[current?.key] ? <div className="crumbs crumbs-x"><span className="cx-ic"><Ic i={current.icon} size={26} /></span><div>
              <small>{wl?.name || branding.site_name} / {t(currentGroup || '')}</small>
              <h1>{t(current?.title || '')}</h1><p>{t(COMPACT[current.key])}</p></div></div>
            : <div className="crumbs">
              <small>{wl?.name || branding.site_name} / {t(currentGroup || '')}</small>
              <h1>{t(current?.title || '')}</h1>
            </div>}
            <PageSearch groups={visible} onGo={(k) => { location.hash = k; }} />
            <div className="top-actions">
              <label className="sel-pill" title={t('Language')}><span aria-hidden="true">🌐</span>
                <select value={lang} onChange={(e) => setLang(e.target.value)} aria-label={t('Language')}>{LANGS.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}</select></label>
              {user.role !== 'admin' && <a className="icon-btn" href="/" title={t('Back to website')} aria-label={t('Back to website')}><Ic i="↗" size={18} /></a>}
              <Pop label={t('Theme')} button={<Ic i={THEME_ICON[theme]} size={19} />}>
                {THEMES.map((th) => <button key={th} role="menuitemradio" aria-checked={theme === th} data-close onClick={() => changeTheme(th)}><span aria-hidden="true">{THEME_ICON[th]}</span> {t(THEME_LABEL[th])}</button>)}
                <ZoomRow />
              </Pop>
              <div className="notif-wrap">
                <button className={`icon-btn bell-btn ${unread ? 'has' : ''} ${eng.counts.critical ? 'crit' : ''}`} onClick={openNotifs} aria-label={`${t('Notifications')}${unread ? ` (${unread})` : ''}`} aria-expanded={showNotifs}><Ic i="🔔" size={19} />{unread > 0 && <span className="dot">{unread > 99 ? '99+' : unread}</span>}</button>
                {showNotifs && <BellMenu eng={eng} onClose={() => setShowNotifs(false)} canSeeAll={pages.some((p) => p.key === 'notifications')} />}
              </div>
              <Pop className="me-pop" label={user.name} button={<>{avatarEl('sm')}<span className="me-chip" title={`${user.name} · ${roleLine}`}><b>{user.name}</b><small>{roleLine}</small></span></>}>
                <div className="pop-head"><b>{user.name}</b><small>{user.email}</small></div>
                {pages.some((p) => p.key === 'me') && <a href="#me" data-close>👤 {t('My profile')}</a>}
                {pages.some((p) => p.key === 'profile') && <a href="#profile" data-close>🏢 {t('Organisation profile')}</a>}
                {pages.some((p) => p.key === 'notifications') && <a href="#notifications" data-close>🔔 {t('Notifications')}</a>}
                {pages.some((p) => p.key === 'security') && <a href="#security" data-close>🔐 {t('Security')}</a>}
                <button data-close onClick={() => api('/api/public/changelog').then((d) => setWhatsNew(d.releases))}>✦ {t("What's new")}</button>
                <button data-close onClick={logout} className="danger">⇥ {t('Log out')}</button>
              </Pop>
            </div>
          </header>
          {(!online || queued > 0) && <div className={`offline-bar ${online ? 'sync' : ''}`}>{online ? t('{n} entries saved offline are waiting to be sent', { n: queued }) : t('You are offline. Daily logs will be saved on this device and sent when you are back online.')}</div>}
          {user.viewed_by_name && <div className="offline-bar viewas">👁 {t('You are viewing as {n} (read-only). Opened by {a}.', { n: user.name, a: user.viewed_by_name })} <Btn size="sm" onClick={stopViewAs}>{t('Back to my admin account')}</Btn></div>}
          {emergencies.length > 0 && <div className="offline-bar emergency">🚨 {emergencies.map((e) => `${e.title}${e.city ? ' · ' + e.city : ''}`).join(' | ')} — {t('mark extra food as “Emergency relief” when you list it')}</div>}
          {mustSetup2fa && <div className="offline-bar">{t('Your organisation requires two-step verification for administrators. Turn it on to continue.')}</div>}
          <main ref={viewRef} className="view" key={current?.key + lang} data-page={current?.key || ''} data-grp={(visible.find((m) => m.pages.some((p) => p.key === current?.key))?.group || '').toLowerCase().replace(/[^a-z]+/g, '-')}>
            {current?.key === 'overview' || (user.org_role === 'volunteer' && current?.key === 'home')
              ? <section className="hello">
                  <div><small className="hello-date">{longDate(now)} · <span className="clock" aria-live="off">{clock(now)}</span></small>
                    <h2>{greeting(now)}, {t('welcome back')} <span className="accent">{user.name.split(' ')[0]}</span> 👋</h2>
                    <p>{t(HELLO[user.org_role === 'volunteer' ? 'volunteer' : user.role] || HELLO.admin, { s: wl?.name || branding.site_name, o: user.org_name || '' })}</p></div>
                  <svg className="hello-art" viewBox="0 0 120 110" aria-hidden="true"><ellipse cx="60" cy="98" rx="44" ry="10" className="ha-soil" /><path d="M60 96V52" className="ha-stem" /><path d="M60 62C40 62 26 50 24 32c20 0 34 12 36 30z" className="ha-leaf" /><path d="M60 54c2-22 18-36 40-36-2 22-18 36-40 36z" className="ha-leaf2" /></svg>
                  <div id="phero-side" className="phero-side hello-side" />
                  {Page && <ExportMenu page target={viewRef} title={t(current?.title || '')} />}
                </section>
              : COMPACT[current?.key] ? null : <PageHero user={user} page={current} actions={Page && <ExportMenu page target={viewRef} title={t(current?.title || '')} />} />}
            {Page ? <Page ctx={ctx} /> : null}
          </main>
        </div>
      </div>
      {whatsNew && <Modal wide title={`${t("What's new")} · ${whatsNew[0]?.label || ''}`} onClose={() => setWhatsNew(null)}>
        <div className="rel-scroll">{whatsNew.map((r, i) => <ReleaseCard key={r.id} r={r} current={i === 0} />)}</div>
      </Modal>}
      {tour !== null && TOUR[tour] && <Modal title={`${t('Welcome to {s}', { s: wl?.name || branding.site_name })} · ${tour + 1}/${TOUR.length}`} onClose={finishTour}
        footer={<>{tour > 0 && <Btn onClick={() => setTour(tour - 1)}>{t('Back')}</Btn>}<Btn onClick={finishTour}>{t('Skip')}</Btn><Btn kind="primary" onClick={() => (tour + 1 < TOUR.length ? setTour(tour + 1) : finishTour())}>{tour + 1 < TOUR.length ? t('Next') : t('Start')}</Btn></>}>
        <div className="tour"><span className="tour-ic">{TOUR[tour][0]}</span><h3>{t(TOUR[tour][1])}</h3><p>{t(TOUR[tour][2])}</p>{TOUR[tour][3] && <a href={`#${TOUR[tour][3]}`} onClick={finishTour}>{t('Open this page')} →</a>}</div>
      </Modal>}
      <Assistant user={user} page={current?.key} onNavigate={(k) => { location.hash = k; }} />
      <Toasts /><DialogHost /><NotifyToasts eng={eng} /><SoundPill eng={eng} />
    </LangContext.Provider>
  );
}
