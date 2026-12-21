import { createRoot } from 'react-dom/client';
import { api, setCsrf, setApiLang } from './lib/api.js';
import { loadLang, setLangs, langDir } from './lib/i18n.js';
import { applyTheme, themeKey } from './lib/theme.js';
import App from './App.jsx';

(async () => {
  try { applyTheme(localStorage.getItem(themeKey()) || 'system'); } catch { applyTheme('dark'); }
  let me;
  try { me = await api('/api/auth/me'); } catch { location.href = location.pathname.startsWith('/console') ? '/admin' : '/?login=1'; return; }
  setCsrf(me.csrf);
  const [branding, version, langs] = await Promise.all([api('/api/public/branding'), api('/api/public/version'), api('/api/public/languages').catch(() => ({ languages: [] }))]);
  setLangs(langs.languages);
  const lang = me.user.lang || 'en';
  await loadLang(lang); setApiLang(lang);
  document.documentElement.lang = lang === 'hinglish' ? 'en' : lang; document.documentElement.dir = langDir(lang);
  document.documentElement.dataset.text = me.user.text_size || 'normal';
  document.getElementById('boot')?.remove();
  createRoot(document.getElementById('root')).render(<App me={me} branding={branding} version={version} />);
})();
