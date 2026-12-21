// v1.04 Trash: "Delete" moves a record to the trash; "Restore" brings it back with the same id;
// "Delete forever" (super admin) or the 30-day clean-up removes it for good.
//
// It works for any table: before deleting, the record and every record the database would remove with it
// (ON DELETE CASCADE) are saved as JSON, and links that would be cleared (ON DELETE SET NULL) are remembered
// so a restore puts them back. Records whose removal would touch the tamper-proof ledger or audit log are refused.
import fs from 'node:fs';
import path from 'node:path';
import { db, q, tx } from '../db.js';
import { config } from '../config.js';
import { adminCan } from './auth.js';
import { HttpError } from './http.js';

export const TRASH_DAYS = 30;
const MAX_ROWS = 50000;
const PROTECTED = new Set(['ledger', 'audit_logs']);

/* ---------------- schema knowledge (read once from SQLite) ---------------- */
let FK = null; let PK = null;
function schema() {
  if (FK) return;
  FK = new Map(); PK = new Map();
  const tables = q.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").map((r) => r.name);
  for (const t of tables) {
    const info = q.all(`PRAGMA table_info("${t}")`);
    const pk = info.filter((c) => c.pk).sort((a, b) => a.pk - b.pk).map((c) => c.name);
    PK.set(t, pk.length ? pk : ['rowid']);
    for (const f of q.all(`PRAGMA foreign_key_list("${t}")`)) {
      if (!FK.has(f.table)) FK.set(f.table, []);
      FK.get(f.table).push({ table: t, from: f.from, to: f.to || 'id', onDelete: String(f.on_delete || 'NO ACTION').toUpperCase() });
    }
  }
}
const pkOf = (table) => { schema(); return PK.get(table); };

// JSON cannot hold binary columns; keep them as base64
const enc = (row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v instanceof Uint8Array ? { __b64: Buffer.from(v).toString('base64') } : v]));
const dec = (row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v && typeof v === 'object' && v.__b64 ? Buffer.from(v.__b64, 'base64') : v]));

/* ---------------- what gets removed with a record ---------------- */
function collect(table, row, counter, linked) {
  schema();
  counter.seen ||= new Set();
  counter.seen.add(table + ':' + pkOf(table).map((k) => row[k]).join(','));
  const node = { table, row: enc(row), children: [], nulls: [] };
  for (const fk of FK.get(table) || []) {
    const val = row[fk.to];
    if (val === null || val === undefined) continue;
    const rows = q.all(`SELECT ${pkOf(fk.table).includes('rowid') ? 'rowid, ' : ''}* FROM "${fk.table}" WHERE "${fk.from}" = ?`, val);
    if (!rows.length) continue;
    if (fk.table === table && rows.some((r) => pkOf(table).every((k) => r[k] === row[k]))) continue; // self link
    if (fk.onDelete === 'CASCADE') {
      if (PROTECTED.has(fk.table)) throw new HttpError(400, 'This record is part of the tamper-proof history and cannot be deleted');
      for (const r of rows) {
        if (counter.seen.has(fk.table + ':' + pkOf(fk.table).map((k) => r[k]).join(','))) continue; // already saved via another link
        linked[fk.table] = (linked[fk.table] || 0) + 1;
        if (++counter.n > MAX_ROWS) throw new HttpError(400, 'Too much linked data to move to the trash — suspend or archive it instead');
        node.children.push(collect(fk.table, r, counter, linked));
      }
    } else if (fk.onDelete === 'SET NULL') {
      node.nulls.push({ table: fk.table, col: fk.from, value: val, keys: rows.map((r) => Object.fromEntries(pkOf(fk.table).map((k) => [k, r[k]]))) });
    } else if (fk.onDelete !== 'SET DEFAULT') {
      throw new HttpError(400, `This record is still used elsewhere (${rows.length} ${fk.table.replace(/_/g, ' ')}) — remove those first`);
    }
  }
  return node;
}

// files on disk that belong to rows in a snapshot (removed only on "delete forever")
const FILE_COLS = { media: 'path', studio_assets: 'path', sponsors: 'logo', receipts: 'path' };
function filesOf(node, out = []) {
  const col = FILE_COLS[node.table];
  const p = col && node.row[col];
  if (p && typeof p === 'string' && !/^https?:/.test(p)) {
    const rel = p.replace(/^\/?uploads\//, '');
    out.push(path.join(config.uploadDir, rel));
    if (node.table === 'media') out.push(path.join(config.uploadDir, path.basename(p)), path.join(config.documentDir, path.basename(p)));
  }
  for (const c of node.children) filesOf(c, out);
  return [...new Set(out)];
}

/* ---------------- what can be trashed, and by whom ---------------- */
const orgOfVia = (sql) => (row) => q.get(sql, row.id)?.org_id ?? null;
const label = (r) => r.title || r.name || r.question || r.subject || r.email || (r.message && String(r.message).slice(0, 60)) || r.caption?.slice?.(0, 60) || `#${r.id}`;
// area: admin permission needed; org(row): owning organisation (kitchen / NGO managers may trash their own)
export const KINDS = {
  story: { table: 'stories', area: 'stories' },
  message: { table: 'contact_messages', area: 'messages', label: (r) => `${r.name}: ${r.subject || String(r.message).slice(0, 40)}` },
  announcement: { table: 'announcements', area: 'announcements', label: (r) => String(r.message).slice(0, 70) },
  slide: { table: 'slides', area: 'cms', check: (r) => { if (r.active && q.get('SELECT COUNT(*) AS n FROM slides WHERE active = 1').n <= 1) throw new HttpError(400, 'Keep at least one active slide'); } },
  faq: { table: 'faqs', area: 'cms' },
  media: { table: 'media', area: 'cms', label: (r) => r.filename || path.basename(r.path),
    check: (r) => {
      if (r.purpose !== 'site') throw new HttpError(400, 'Verification documents are managed in Documents');
      const used = q.get('SELECT COUNT(*) AS n FROM slides WHERE image = ?', r.path).n + q.get('SELECT COUNT(*) AS n FROM site_content WHERE value LIKE ?', `%${r.path}%`).n;
      if (used) throw new HttpError(400, 'This image is still used on the website');
    } },
  sponsor: { table: 'sponsors', area: 'cms' },
  holiday: { table: 'holidays', area: 'holidays' },
  country_holiday: { table: 'country_holidays', area: 'holidays' },
  release: { table: 'releases', area: 'releases', label: (r) => `v.${r.version} — ${r.title}`, check: (r) => { if (r.source === 'system' || r.status === 'published') throw new HttpError(400, 'Only draft releases can be deleted'); } },
  emergency: { table: 'emergencies', area: 'emergency', check: (r) => { if (r.status === 'active') throw new HttpError(400, 'Close the emergency before deleting it'); } },
  social_post: { table: 'social_posts', area: 'social', check: (r) => { if (['published', 'partly_published', 'publishing'].includes(r.status)) throw new HttpError(400, 'Published posts stay in the history — delete them on the platform itself'); } },
  user: { table: 'users', area: 'users', label: (r) => `${r.name} <${r.email}>`, org: (r) => r.org_id, adminOnly: true,
    check: (r, user) => {
      if (r.id === user.id) throw new HttpError(400, 'You cannot delete your own account');
      if (r.role === 'admin' && (r.admin_role || 'super') === 'super' && q.get("SELECT COUNT(*) n FROM users WHERE role = 'admin' AND COALESCE(admin_role,'super') = 'super' AND status = 'active' AND id <> ?", r.id).n === 0) throw new HttpError(400, 'The last super admin cannot be deleted');
      if (r.role === 'admin' && !adminCan(user, 'admins')) throw new HttpError(403, 'Only a super admin can delete administrators');
    } },
  organization: { table: 'organizations', area: 'orgs', org: (r) => r.id, adminOnly: true,
    // its people go with it (they would otherwise be left signed up to nothing)
    extra: (r) => q.all('SELECT * FROM users WHERE org_id = ?', r.id).map((u) => ({ table: 'users', row: u })),
    check: (r, user) => { if (user.org_id === r.id) throw new HttpError(400, 'You cannot delete your own organisation'); } },
  // v1.14: a manager removes a staff account of their own organisation (restorable for 30 days)
  staff: { table: 'users', org: (r) => r.org_id, label: (r) => `${r.name} <${r.email}>`,
    check: (r, user) => {
      if (r.id === user.id) throw new HttpError(400, 'You cannot delete your own account');
      if (r.role === 'admin' || r.org_role !== 'staff') throw new HttpError(400, 'Only staff accounts can be removed here. Make a manager staff first.');
    } },
  // kitchen / NGO items
  food_item: { table: 'food_items', org: (r) => r.org_id },
  recipe: { table: 'recipe_items', org: orgOfVia('SELECT f.org_id FROM recipe_items r JOIN food_items f ON f.id = r.item_id WHERE r.id = ?'), label: (r) => `${r.ingredient} · ${r.qty} ${r.unit}` },
  org_event: { table: 'org_events', org: (r) => r.org_id },
  iot_device: { table: 'iot_devices', org: (r) => r.org_id },
  volunteer: { table: 'volunteers', org: (r) => r.org_id },
  volunteer_hours: { table: 'volunteer_hours', org: orgOfVia('SELECT v.org_id FROM volunteer_hours h JOIN volunteers v ON v.id = h.volunteer_id WHERE h.id = ?'), label: (r) => `${r.hours} h · ${r.work_date}`, check: (r) => { if (r.request_id) throw new HttpError(400, 'Hours from a delivery are kept for the record'); } },
  hotspot: { table: 'hotspots', org: (r) => r.org_id },
  fridge: { table: 'fridges', area: 'impact', org: (r) => r.host_org_id },
  studio_asset: { table: 'studio_assets', area: 'studio', org: (r) => r.org_id, own: (r, u) => r.user_id === u.id,
    check: (r) => { if (q.get("SELECT id FROM social_posts WHERE asset_id = ? AND status IN ('scheduled','publishing')", r.id)) throw new HttpError(400, 'This file is used by a scheduled post'); } },
};

function allowed(kind, k, row, user) {
  if (user.role === 'admin') return k.area ? adminCan(user, k.area) : adminCan(user, 'orgs'); // org items: admins who manage organisations can help
  if (k.adminOnly) return false;
  if (k.own?.(row, user)) return true;
  const org = k.org?.(row);
  return !!org && org === user.org_id && user.org_role !== 'staff';
}

function load(kind, id, user) {
  const k = KINDS[kind];
  if (!k) throw new HttpError(404, 'Unknown item type');
  const pk = pkOf(k.table)[0];
  const row = q.get(`SELECT * FROM "${k.table}" WHERE "${pk}" = ?`, id);
  if (!row) throw new HttpError(404, 'Not found');
  if (!allowed(kind, k, row, user)) throw new HttpError(403, 'You cannot delete this');
  return { k, row, pk };
}

/* ---------------- public API ---------------- */
export function preview(kind, id, user) {
  const { k, row } = load(kind, id, user);
  const linked = {};
  let blocked = null;
  try {
    k.check?.(row, user); const counter = { n: 0 };
    collect(k.table, row, counter, linked);
    for (const x of k.extra?.(row) || []) { linked[x.table] = (linked[x.table] || 0) + 1; collect(x.table, x.row, counter, linked); }
  } catch (e) { blocked = e.message; }
  return { label: (k.label || label)(row), linked, blocked, days: TRASH_DAYS };
}

export function moveToTrash(kind, id, user, { audit } = {}) {
  const { k, row, pk } = load(kind, id, user);
  k.check?.(row, user);
  return tx(() => {
    const linked = {}; const counter = { n: 0 };
    const snap = collect(k.table, row, counter, linked);
    snap.extras = (k.extra?.(row) || []).map((x) => { linked[x.table] = (linked[x.table] || 0) + 1; return collect(x.table, x.row, counter, linked); });
    const files = [...filesOf(snap), ...snap.extras.flatMap((x) => filesOf(x))];
    const ownerOrg = user.role === 'admin' && k.adminOnly ? null : (k.org?.(row) ?? null);
    const t = q.run('INSERT INTO trash (kind, table_name, row_id, label, org_id, snapshot, linked, files, deleted_by, purge_after) VALUES (?,?,?,?,?,?,?,?,?, datetime(\'now\', ?))',
      kind, k.table, String(row[pk]), String((k.label || label)(row)).slice(0, 200), ownerOrg, JSON.stringify(snap), JSON.stringify(linked), JSON.stringify(files), user.id, `+${TRASH_DAYS} days`);
    if (kind === 'studio_asset') q.run('UPDATE studio_assets SET parent_id = NULL WHERE parent_id = ?', row.id);
    for (const x of snap.extras) { const xpk = pkOf(x.table)[0]; q.run(`DELETE FROM "${x.table}" WHERE "${xpk}" = ?`, x.row[xpk]); }
    q.run(`DELETE FROM "${k.table}" WHERE "${pk}" = ?`, row[pk]);
    if (kind === 'user' || kind === 'staff') q.run('DELETE FROM sessions WHERE user_id = ?', row.id);
    audit?.('trash', kind, row[pk], { label: (k.label || label)(row), linked });
    return { ok: true, trash_id: t.id, linked };
  });
}

function insertRow(node) {
  const row = dec(node.row);
  const cols = Object.keys(row).filter((c) => c !== 'rowid' || pkOf(node.table).includes('rowid'));
  q.run(`INSERT INTO "${node.table}" (${cols.map((c) => `"${c}"`).join(',')}) VALUES (${cols.map(() => '?').join(',')})`, ...cols.map((c) => row[c]));
}
function insertNode(node) { insertRow(node); for (const c of node.children) insertNode(c); }
function relink(node) {
  for (const n of node.nulls) for (const key of n.keys) {
    const cols = Object.keys(key);
    q.run(`UPDATE "${n.table}" SET "${n.col}" = ? WHERE "${n.col}" IS NULL AND ${cols.map((c) => `"${c}" = ?`).join(' AND ')}`, n.value, ...cols.map((c) => key[c]));
  }
  for (const c of node.children) relink(c);
}

export function canSeeTrash(t, user) {
  if (user.role === 'admin') { const k = KINDS[t.kind]; return !k?.area || adminCan(user, k.area) || adminCan(user, '*'); }
  return t.org_id && t.org_id === user.org_id && user.org_role !== 'staff';
}
function getTrash(id, user) {
  const t = q.get('SELECT * FROM trash WHERE id = ?', id);
  if (!t || !canSeeTrash(t, user)) throw new HttpError(404, 'Not found in the trash');
  return t;
}

export function restore(id, user, { audit } = {}) {
  const t = getTrash(id, user);
  const snap = JSON.parse(t.snapshot);
  try {
    tx(() => {
      db.exec('PRAGMA defer_foreign_keys = ON'); // links are checked once everything is back
      // the record itself, then the people that went with it, then everything that belongs to it
      insertRow(snap); for (const x of snap.extras || []) insertNode(x); for (const c of snap.children) insertNode(c);
      relink(snap); for (const x of snap.extras || []) relink(x);
      q.run('DELETE FROM trash WHERE id = ?', t.id);
    });
  } catch (e) {
    if (e instanceof HttpError) throw e;
    const m = String(e.message || '');
    if (/UNIQUE/.test(m)) throw new HttpError(409, 'Cannot restore: a record with the same details exists now');
    if (/FOREIGN KEY/.test(m)) throw new HttpError(409, 'Cannot restore: something it belongs to was deleted — restore that first');
    throw e;
  }
  audit?.('restore', t.kind, t.row_id, { label: t.label });
  return { ok: true };
}

function removeFiles(t) {
  for (const f of JSON.parse(t.files || '[]')) {
    const ok = [config.uploadDir, config.documentDir].some((d) => path.resolve(f).startsWith(path.resolve(d) + path.sep));
    if (ok) try { fs.rmSync(f, { force: true }); } catch { /* already gone */ }
  }
}
export function purge(id, user, { audit } = {}) {
  if (user.role !== 'admin' || !adminCan(user, '*')) throw new HttpError(403, 'Only a super admin can delete forever');
  const t = getTrash(id, user);
  q.run('DELETE FROM trash WHERE id = ?', t.id); removeFiles(t);
  audit?.('delete_forever', t.kind, t.row_id, { label: t.label });
  return { ok: true };
}
export function emptyTrash(user, { audit } = {}) {
  if (user.role !== 'admin' || !adminCan(user, '*')) throw new HttpError(403, 'Only a super admin can delete forever');
  const all = q.all('SELECT * FROM trash');
  for (const t of all) { q.run('DELETE FROM trash WHERE id = ?', t.id); removeFiles(t); }
  audit?.('empty_trash', 'trash', null, { items: all.length });
  return { ok: true, removed: all.length };
}
export function purgeExpired() {
  const old = q.all("SELECT * FROM trash WHERE purge_after <= datetime('now')");
  for (const t of old) { q.run('DELETE FROM trash WHERE id = ?', t.id); removeFiles(t); }
  return old.length;
}
export function listTrash(user) {
  const rows = q.all('SELECT t.id, t.kind, t.table_name, t.row_id, t.label, t.org_id, t.linked, t.deleted_at, t.purge_after, u.name deleted_by_name, o.name org_name FROM trash t LEFT JOIN users u ON u.id = t.deleted_by LEFT JOIN organizations o ON o.id = t.org_id ORDER BY t.deleted_at DESC, t.id DESC LIMIT 1000');
  return rows.filter((t) => canSeeTrash(t, user)).map((t) => ({ ...t, linked: JSON.parse(t.linked || '{}') }));
}
