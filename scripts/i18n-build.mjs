// Builds i18n/hi.json and i18n/hinglish.json from the translator sheets in i18n/src/*.tsv
// (one phrase per line: English <TAB> Hindi <TAB> Hinglish). Run: node scripts/i18n-build.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'i18n/src');
const hi = {}, hinglish = {};
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.tsv')).sort()) {
  for (const [i, line] of fs.readFileSync(path.join(dir, f), 'utf8').split('\n').entries()) {
    if (!line.trim() || line.startsWith('#')) continue;
    const [en, h, hg] = line.split('\t');
    if (!en || !h || !hg) { console.warn(`${f}:${i + 1} needs 3 columns`); continue; }
    const ph = (s) => (s.match(/\{\w+\}/g) || []).sort().join();
    if (ph(en) !== ph(h) || ph(en) !== ph(hg)) console.warn(`${f}:${i + 1} placeholders differ: ${en}`);
    hi[en] = h; hinglish[en] = hg;
  }
}
const phrases = JSON.parse(fs.readFileSync(path.join(root, 'i18n/phrases.json'), 'utf8'));
const missing = phrases.filter((p) => !(p in hi));
fs.writeFileSync(path.join(root, 'i18n/hi.json'), JSON.stringify(hi, null, 1) + '\n');
fs.writeFileSync(path.join(root, 'i18n/hinglish.json'), JSON.stringify(hinglish, null, 1) + '\n');
console.log(`${Object.keys(hi).length} translations written; ${missing.length} phrase(s) without translation`);
if (missing.length) console.log(missing.slice(0, 80).join('\n'));
