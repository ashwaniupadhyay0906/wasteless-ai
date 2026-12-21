// Translation: English phrase → Hindi / Hinglish from the shared phrasebook (/api/public/i18n/:lang).
// Phrases may contain {placeholders}. The same matcher translates text that comes from the server
// (notifications, alerts) so nothing stays in English after switching language.
import { createContext, useContext } from 'react';

export const LANGS = [{ code: 'en', label: 'English', short: 'EN', dir: 'ltr' }, { code: 'hi', label: 'हिन्दी', short: 'हि', dir: 'ltr' }, { code: 'hinglish', label: 'Hinglish', short: 'HG', dir: 'ltr' }];
// languages added by the admin are appended at start-up
export function setLangs(list) { for (const l of list || []) if (!LANGS.some((x) => x.code === l.code)) LANGS.push({ ...l, short: l.code.toUpperCase().slice(0, 2) }); }
export const langDir = (code) => LANGS.find((l) => l.code === code)?.dir || 'ltr';
const state = { lang: 'en', dict: {}, patterns: [] };

export async function loadLang(lang) {
  state.lang = lang;
  if (lang === 'en') { state.dict = {}; state.patterns = []; return; }
  const res = await fetch(`/api/public/i18n/${lang}`, { credentials: 'same-origin' });
  const { phrases } = await res.json();
  state.dict = phrases || {};
  state.patterns = Object.entries(state.dict).filter(([k]) => k.includes('{')).map(([k, v]) => {
    const names = [];
    const re = new RegExp('^' + k.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\\?\{(\w+)\\?\}/g, (_, n) => { names.push(n); return '(.+?)'; }) + '$', 's');
    return { re, names, v };
  });
}
const fill = (s, p) => (p ? s.replace(/\{(\w+)\}/g, (m, n) => (p[n] !== undefined && p[n] !== null ? p[n] : m)) : s);

// t('Daily food log') / t('Welcome, {name}', { name })
export function t(phrase, params) {
  if (state.lang === 'en' || !phrase) return fill(phrase, params);
  const v = state.dict[phrase];
  return fill(v !== undefined ? v : phrase, params);
}
// Translate a finished sentence (e.g. a notification) by matching phrase patterns
export function tr(text) {
  if (state.lang === 'en' || !text) return text;
  if (state.dict[text] !== undefined) return state.dict[text];
  for (const p of state.patterns) {
    const m = String(text).match(p.re);
    if (m) return p.v.replace(/\{(\w+)\}/g, (_, n) => { const i = p.names.indexOf(n); return i >= 0 ? tr(m[i + 1]) : `{${n}}`; });
  }
  return text;
}
export const currentLang = () => state.lang;
const locale = () => (state.lang === 'hi' ? 'hi-IN' : 'en-IN');
export const fmt = (n, d = 0) => (n === null || n === undefined || Number.isNaN(+n) ? '—' : Number(n).toLocaleString(locale(), { maximumFractionDigits: d }));
export const pct = (n) => (n === null || n === undefined ? '—' : `${fmt(n * 100, 1)}%`);
export const utc = (s) => (s ? new Date(String(s).replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? '' : 'Z')) : null);
export const when = (s) => { const d = utc(s); return d && !isNaN(d) ? d.toLocaleString(locale(), { hourCycle: 'h23', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—'; };
export const day = (s) => (s ? new Date(s + 'T00:00:00').toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' }) : '—');
export const shortDate = (s) => new Date(String(s).slice(0, 10) + 'T00:00:00').toLocaleDateString(locale(), { day: 'numeric', month: 'short' });
export const longDate = (d) => d.toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
export const clock = (d) => d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
export function timeLeft(s) {
  const ms = utc(s) - Date.now();
  if (ms <= 0) return t('expired');
  const h = Math.floor(ms / 36e5), m = Math.floor((ms % 36e5) / 6e4);
  return h ? t('{h}h {m}m left', { h, m }) : t('{m}m left', { m });
}
export const LangContext = createContext({ lang: 'en', setLang: () => {} });
export const useLang = () => useContext(LangContext);
