// Translation of server text (errors, notifications, alerts) — English phrase → Hindi / Hinglish.
// The same phrasebooks (i18n/hi.json, i18n/hinglish.json) are used by the website and dashboards.
// A phrase may contain {placeholders}; e.g. "Listing \"{title}\" expires soon" matches any title.
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { q } from './db.js';

// Built-in languages + languages added by the admin (Admin → Languages → Add a language)
export const BUILTIN_LANGS = [{ code: 'en', label: 'English', dir: 'ltr' }, { code: 'hi', label: 'हिन्दी', dir: 'ltr' }, { code: 'hinglish', label: 'Hinglish', dir: 'ltr' }];
export const LANGS = ['en', 'hi', 'hinglish'];
export function languageList() {
  let extra = [];
  try { extra = JSON.parse(q.get("SELECT value FROM settings WHERE key = 'languages'")?.value || '[]'); } catch { /* ignore */ }
  return [...BUILTIN_LANGS, ...extra.filter((x) => !BUILTIN_LANGS.some((b) => b.code === x.code))];
}
export function reloadLanguages() {
  LANGS.splice(0, LANGS.length, ...languageList().map((l) => l.code));
  cache = null;
}
const base = {};
const baseOf = (l) => {
  if (!(l in base)) { try { base[l] = JSON.parse(fs.readFileSync(path.join(config.root, 'i18n', `${l}.json`), 'utf8')); } catch { base[l] = {}; } }
  return base[l];
};

let cache = null;
function build() {
  const out = {};
  for (const l of LANGS.filter((x) => x !== 'en')) {
    const dict = { ...baseOf(l) };
    for (const row of q.all('SELECT phrase, value FROM translations WHERE lang = ?', l)) dict[row.phrase] = row.value;
    const patterns = [];
    for (const [k, val] of Object.entries(dict)) {
      if (!k.includes('{')) continue;
      const names = [];
      const re = new RegExp('^' + k.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\\?\{(\w+)\\?\}/g, (_, n) => { names.push(n); return '(.+?)'; }) + '$', 's');
      patterns.push({ re, names, val });
    }
    out[l] = { dict, patterns };
  }
  return out;
}
export function invalidate() { cache = null; }
export function dictionary(lang) { cache ||= build(); return cache[lang]?.dict || {}; }

export function translate(lang, text) {
  if (!text || lang === 'en' || !LANGS.includes(lang)) return text;
  cache ||= build();
  const d = cache[lang];
  if (!d) return text;
  if (d.dict[text] !== undefined) return d.dict[text];
  for (const p of d.patterns) {
    const m = String(text).match(p.re);
    if (m) {
      const vals = Object.fromEntries(p.names.map((n, i) => [n, m[i + 1]]));
      // nested values (e.g. a translated reason inside a message) are translated too
      return p.val.replace(/\{(\w+)\}/g, (_, n) => (vals[n] !== undefined ? translate(lang, vals[n]) : `{${n}}`));
    }
  }
  return text;
}

export function langOf(req, user) {
  const h = String(req.headers['x-lang'] || '').toLowerCase();
  if (LANGS.includes(h)) return h;
  if (user?.lang && LANGS.includes(user.lang)) return user.lang;
  const c = String(req.headers.cookie || '').match(/(?:^|;\s*)wl_lang=(\w+)/)?.[1];
  return LANGS.includes(c) ? c : 'en';
}

// All phrases in the code that should exist in the phrasebooks (used by the translation manager)
export function missingPhrases(lang) {
  const d = dictionary(lang);
  const en = JSON.parse(fs.readFileSync(path.join(config.root, 'i18n', 'phrases.json'), 'utf8'));
  return en.filter((p) => d[p] === undefined);
}
