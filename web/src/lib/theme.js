// Themes: system | light | dark | night | contrast — applied as data-theme on <html>
export const THEMES = ['system', 'light', 'dark', 'night', 'contrast'];
let mq = null;
// v1.22: the admin panel and the dashboards each keep their own theme (the website has its own too)
export const themeKey = () => window.wlThemeKey || (location.pathname.startsWith('/console') ? 'wl_theme_admin' : 'wl_theme_panel');
export function applyTheme(theme, brand) {
  const root = document.documentElement;
  const resolve = () => (theme === 'system' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : theme);
  root.dataset.theme = resolve();
  if (brand) root.style.setProperty('--brand', brand);
  try { localStorage.setItem(themeKey(), theme); } catch { /* private mode */ }
  mq?.removeEventListener?.('change', mq._h);
  if (theme === 'system') { mq = matchMedia('(prefers-color-scheme: light)'); mq._h = () => { root.dataset.theme = resolve(); }; mq.addEventListener('change', mq._h); }
}
