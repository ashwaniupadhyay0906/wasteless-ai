// Loads the Leaflet map library once (v1.14: served from /vendor/leaflet, BSD-2 licence). The map tiles still come from OpenStreetMap, so they need internet.
import { t } from './i18n.js';

export function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  return new Promise((resolve, reject) => {
    const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = '/vendor/leaflet/leaflet.css'; document.head.appendChild(css);
    const s = document.createElement('script'); s.src = '/vendor/leaflet/leaflet.js';
    s.onload = () => resolve(window.L); s.onerror = () => reject(new Error(t('Map library could not load'))); document.head.appendChild(s);
  });
}
export const escHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
