// Collects every English phrase shown to users into i18n/phrases.json, so the admin
// translation manager can show what is missing. Run: node scripts/i18n-extract.mjs
// Sources: t('…') calls and label maps in web/src, the landing page, and server messages
// (errors, notifications, alerts). In server template strings, ${…} becomes {x1}, {x2} …
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const walk = (d, ext) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === 'vendor' ? [] : walk(path.join(d, e.name), ext)) : ext.some((x) => e.name.endsWith(x)) ? [path.join(d, e.name)] : []));
const out = new Set();
const add = (s) => { s = s.replace(/\\'/g, "'").replace(/\\"/g, '"').replace(/\\n/g, '\n').trim(); if (s.length > 1 && /[A-Za-z]/.test(s) && !/^[a-z_]+$/.test(s) || /^[a-z]+( [a-z]+)*$/.test(s)) out.add(s); };
const lit = String.raw`'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)"`;
const tmpl = (s) => { let i = 0; return s.replace(/\$\{[^}]*\}/g, () => `{x${++i}}`); };

// ---- web/src and landing: t('…'), page titles/groups, label maps
const UI = [...walk(path.join(root, 'web/src'), ['.js', '.jsx']), ...['landing.js', 'pages.js', 'chat-widget.js'].map((f) => path.join(root, 'public/js', f))];
for (const f of UI) {
  const s = fs.readFileSync(f, 'utf8');
  for (const m of s.matchAll(new RegExp(String.raw`\bt\(\s*(?:${lit})`, 'g'))) add(m[1] ?? m[2]);
  for (const m of s.matchAll(new RegExp(String.raw`\b(?:title|group|label|kicker|area):\s*(?:${lit})`, 'g'))) add(m[1] ?? m[2]);
  for (const m of s.matchAll(new RegExp(String.raw`\b(?:T|TA|STR)\(\s*(?:${lit})`, 'g'))) add(m[1] ?? m[2]);
  // constant label maps: const NAME = { key: 'Label', … };
  for (const m of s.matchAll(/const (?:[A-Z_]+) = \{([^;]*?)\};/gs)) for (const v of m[1].matchAll(/:\s*(?:'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)")/g)) add(v[1] ?? v[2]);
  // any other capitalised human-readable literal (labels in arrays, ternaries, field lists)
  for (const m of s.matchAll(/'([A-Z][^'\\<>=#{}]*[a-z][^'\\<>=#{}]*)'/g)) if (/ |^[A-Z][a-z]+$/.test(m[1]) && !/\.(js|jsx|css|png|webp)$|^[A-Z][a-z]+[A-Z]/.test(m[1])) add(m[1]);
  for (const m of s.matchAll(/\b(?:title|intro)="([^"]+)"/g)) add(m[1]);
  // [['value', 'Label'], …] option lists
  for (const m of s.matchAll(/\[\s*\d+\s*,\s*'([^']+)'\s*\]/g)) add(m[1]); // v1.18: [7, '7 days'] lists
  for (const m of s.matchAll(/\[\s*'[a-z_]+'\s*,\s*'([^']+)'\s*\]/g)) add(m[1]);
  // lists of statuses/units shown through t()
  for (const m of s.matchAll(/\[((?:\s*'[a-z_ ]+'\s*,?)+)\]\.map\(\((?:\w+)\) => <option/g)) for (const v of m[1].matchAll(/'([^']+)'/g)) add(v[1]);
}
// Badge statuses
const kit = fs.readFileSync(path.join(root, 'web/src/ui/kit.jsx'), 'utf8');
const tone = kit.match(/const TONE = \{([\s\S]*?)\};/)[1];
for (const m of tone.matchAll(/'?([a-z_ ]+)'?:\s*'/g)) out.add(m[1].replace(/_/g, ' ').trim());
// index.html data-i18n
const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
for (const m of html.matchAll(/data-i18n(?:-aria="([^"]+)")?[^>]*>([^<]*)</g)) { if (m[1]) add(m[1]); if (m[2].trim()) add(m[2].trim().replace(/&amp;/g, '&')); }

// public pages: <title> and footer links
for (const f of ['verify', 'donate', 'rsvp', 'transparency', 'api-docs']) {
  const h = fs.readFileSync(path.join(root, 'public', f + '.html'), 'utf8');
  add(h.match(/<title>([^·<]+)/)[1].trim());
  for (const m of h.matchAll(/<a href="\/[a-z-]*">([^<]+)<\/a>/g)) add(m[1]);
}
// ---- server messages
for (const f of walk(path.join(root, 'server'), ['.js']).filter((f) => !/content-i18n|bootstrap|releases\.js$|cms\.js$/.test(f) || /routes[\\/]releases/.test(f) || /routes[\\/]cms/.test(f))) {
  const s = fs.readFileSync(f, 'utf8');
  const pat = String.raw`(?:bad|notFound|forbidden|HttpError\(\s*\d+\s*,)\s*\(?\s*(?:'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)"|` + '`((?:\\\\.|[^`\\\\])*)`)';
  for (const m of s.matchAll(new RegExp(pat, 'g'))) add(m[1] ?? m[2] ?? tmpl(m[3]));
  for (const m of s.matchAll(/\bmessage:\s*(?:'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)"|`((?:\\.|[^`\\])*)`)/g)) add(m[1] ?? m[2] ?? tmpl(m[3]));
  for (const m of s.matchAll(/\bnote:\s*'((?:\\.|[^'\\])*)'/g)) add(m[1]);
  // v1.02: L(lang, '…'), say(lang, '…'), translate(lang, '…') and notify messages
  for (const m of s.matchAll(new RegExp(String.raw`\b(?:L|say|translate)\(\s*[\w.?]+\s*,\s*(?:${lit})`, 'g'))) add(m[1] ?? m[2]);
  for (const m of s.matchAll(/\b(?:tip|cause|suggestion|advice|reason|label|text):\s*'((?:\\.|[^'\\])*)'/g)) if (/ /.test(m[1])) add(m[1]);
}
// help articles, release notes and studio labels are translated in their own files
const help = await import('../server/help-content.js'); void help;

// values shown through Badge / t(variable) that no literal t('…') call names
const EXTRA = ['federated', 'centralized', 'provider', 'ngo', 'admin', 'partner', 'all', 'on', 'off', 'food safety', 'no show', 'late', 'behaviour', 'other',
  'announcement', 'approval', 'approved', 'auto retrain', 'complaint', 'complaint update', 'contact', 'document', 'document review', 'expiring', 'food refused', 'inventory',
  'listing cancelled', 'model drift', 'new listing', 'new request', 'no partner', 'over prep', 'password reset', 'request accepted', 'request cancelled', 'request rejected',
  'Website', 'Accounts', 'Provider panel', 'NGO panel', 'Admin panel', 'Platform', 'Dashboards', 'Languages', 'Themes', 'Branding', 'AI forecasting', 'Live updates', 'Offline', 'General', 'ML & Analytics',
  '12A / 80G certificate', 'software update', 'volunteer', 'super', 'verifier', 'moderator', 'content', 'analyst', 'inactive', 'opted out', 'Volunteer group', 'NGO', 'Hotel',
  'country admin', 'city admin', 'inspector', 'marketing', 'research', 'delivery', 'donor offer', 'receipt', 'certificate', 'social', 'thanks', 'recall', 'temperature', 'fridge', 'emergency', 'referral', 'billing', 'monitoring', 'backup', 'donor_offer',
  'Social media', 'Regions', 'Pickups', 'Social impact', 'Trust', 'Federated learning', 'Alerts', 'Integrations', 'Accessibility', 'AI assistant', 'AI Studio',
  'published', 'partly published', 'pending approval', 'scheduled', 'publishing', 'draft', 'failed', 'connected', 'error', 'active', 'paused', 'closed', 'claimed', 'collected', 'cancelled', 'expired', 'open', 'sent', 'received', 'created',
  'kitchen', 'partner', 'breakfast', 'lunch', 'dinner', 'snacks', 'wedding', 'party', 'religious', 'corporate', 'home', 'scale', 'bin', 'spike', 'drop', 'prepared', 'sold', 'wasted', 'impressions', 'clicks', 'spend', 'reach', 'likes', 'comments', 'shares', 'views'];
EXTRA.forEach((x) => out.add(x));
const JUNK = new Set(['Plus Jakarta Sans', 'amber', 'blue', 'green', 'red', 'grey', 'g', 'kg', 'ml', 'image', 'listing', 'notification', 'ids required']);
const list = [...out].filter((p) => !JUNK.has(p)).filter((p) => !p.includes('${') && !/^A\+*$/.test(p)).filter((p) => !/^(https?:|\/|#|var\(|[a-z]+\/[a-z])/.test(p) && !/^[\d\W]+$/.test(p)).sort((a, b) => a.localeCompare(b));
fs.writeFileSync(path.join(root, 'i18n/phrases.json'), JSON.stringify(list, null, 1) + '\n');
console.log(`${list.length} phrases → i18n/phrases.json`);
