// Software updates: current version + changelog (public) and release management (admin)
import { q, audit, notify } from '../db.js';
import { requireAdmin } from '../lib/auth.js';
import { v } from '../lib/validate.js';
import { bad, notFound } from '../lib/http.js';
import { cmpVersion, versionLabel, APP_VERSION } from '../releases.js';

const TYPES = ['new', 'improved', 'fixed', 'security'];
// A title is plain text, or JSON {en, hi, hinglish} when translations were given
export function splitTitle(t) {
  if (typeof t === 'string' && t.startsWith('{')) { try { const o = JSON.parse(t); return { title: o.en, titles: o }; } catch { /* plain */ } }
  return { title: t, titles: null };
}
const parse = (r) => ({ ...r, ...splitTitle(r.title), items: JSON.parse(r.items), label: versionLabel(r.version) });

export function currentRelease() {
  const all = q.all("SELECT * FROM releases WHERE status = 'published'");
  if (!all.length) return { version: APP_VERSION, label: versionLabel(), title: '', released_at: null };
  const r = all.sort((a, b) => cmpVersion(b.version, a.version))[0];
  return { version: r.version, label: versionLabel(r.version), ...splitTitle(r.title), released_at: r.released_at };
}

function cleanItems(items) {
  if (!Array.isArray(items) || !items.length || items.length > 100) throw bad('Add between 1 and 100 changes', { items: 'required' });
  return items.map((it) => {
    const d = v(it, { type: ['string', { oneOf: TYPES }], area: ['string', { optional: true, max: 40, default: 'General' }], text: ['string', { min: 3, max: 300 }],
      text_hi: ['string', { optional: true, max: 300 }], text_hinglish: ['string', { optional: true, max: 300 }] });
    return { type: d.type, area: d.area, text: d.text, ...(d.text_hi ? { text_hi: d.text_hi } : {}), ...(d.text_hinglish ? { text_hinglish: d.text_hinglish } : {}) };
  });
}

export default function (r) {
  r.get('/api/public/version', () => currentRelease());
  r.get('/api/public/changelog', () => ({
    current: currentRelease(),
    releases: q.all("SELECT * FROM releases WHERE status = 'published'").map(parse).sort((a, b) => cmpVersion(b.version, a.version)),
  }));

  const guard = requireAdmin('releases');
  r.get('/api/admin/releases', requireAdmin(), () => ({
    current: currentRelease(),
    releases: q.all('SELECT r.*, u.name AS author FROM releases r LEFT JOIN users u ON u.id = r.created_by').map(parse).sort((a, b) => cmpVersion(b.version, a.version)),
  }));

  r.post('/api/admin/releases', guard, ({ user, body, ip }) => {
    const d = v(body, { version: ['string', { max: 10 }], title: ['string', { min: 3, max: 120 }], status: ['string', { optional: true, oneOf: ['draft', 'published'], default: 'draft' }],
      title_hi: ['string', { optional: true, max: 120 }], title_hinglish: ['string', { optional: true, max: 120 }] });
    if (!/^\d+\.\d{2}$/.test(d.version)) throw bad('Version must look like 1.01 or 1.02', { version: 'format' });
    if (q.get('SELECT id FROM releases WHERE version = ?', d.version)) throw bad('This version already exists', { version: 'duplicate' });
    const latest = q.all('SELECT version FROM releases').map((x) => x.version).sort(cmpVersion).at(-1);
    if (latest && cmpVersion(d.version, latest) <= 0) throw bad(`Version must be higher than ${versionLabel(latest)}`, { version: 'too low' });
    const items = cleanItems(body.items);
    const titles = { ...(d.title_hi ? { hi: d.title_hi } : {}), ...(d.title_hinglish ? { hinglish: d.title_hinglish } : {}) };
    const { id } = q.run("INSERT INTO releases (version, title, items, status, source, created_by) VALUES (?,?,?,?,'admin',?)",
      d.version, Object.keys(titles).length ? JSON.stringify({ en: d.title, ...titles }) : d.title, JSON.stringify(items), d.status, user.id);
    audit(user.id, 'release_create', 'release', id, { version: d.version, status: d.status }, ip);
    if (d.status === 'published') announce(d.version, d.title);
    return { id };
  });

  r.patch('/api/admin/releases/:id', guard, ({ user, params, body, ip }) => {
    const rel = q.get('SELECT * FROM releases WHERE id = ?', params.id);
    if (!rel) throw notFound('Release not found');
    if (rel.source === 'system' && (body.items || body.title)) throw bad('Built-in release notes come with the software and cannot be edited');
    const d = v(body, { title: ['string', { optional: true, min: 3, max: 120 }], status: ['string', { optional: true, oneOf: ['draft', 'published'] }] });
    const items = body.items ? JSON.stringify(cleanItems(body.items)) : rel.items;
    const status = d.status ?? rel.status;
    q.run(`UPDATE releases SET title = ?, items = ?, status = ?, released_at = CASE WHEN ? = 'published' AND status = 'draft' THEN datetime('now') ELSE released_at END WHERE id = ?`,
      d.title ?? rel.title, items, status, status, rel.id);
    audit(user.id, 'release_update', 'release', rel.id, { status }, ip);
    if (status === 'published' && rel.status === 'draft') announce(rel.version, d.title ?? splitTitle(rel.title).title);
    return { ok: true };
  });

  // DELETE /api/admin/releases/:id → moved to the trash (routes/trash.js)
}

function announce(version, title) {
  for (const u of q.all("SELECT id FROM users WHERE status = 'active'")) {
    notify({ userId: u.id, kind: 'software_update', message: `WasteLess AI updated to ${versionLabel(version)} — ${title}` });
  }
}
