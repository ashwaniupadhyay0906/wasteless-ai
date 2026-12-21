// SQLite access through Node's built-in driver (node:sqlite, Node 22.13+).
// No npm install needed. The schema is portable to PostgreSQL (db/schema.postgres.sql).
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

fs.mkdirSync(path.dirname(config.dbFile), { recursive: true });

// v1.14: a restore chosen in Admin → Backups is applied here, before the database opens.
// The current data was already saved as a separate backup when the restore was chosen.
{
  const pending = path.join(path.dirname(config.dbFile), 'restore-pending.json');
  if (fs.existsSync(pending)) {
    try {
      const { name } = JSON.parse(fs.readFileSync(pending, 'utf8'));
      const src = path.join(path.dirname(config.dbFile), 'backups', String(name));
      if (/^wasteless-[\d-]+\.db$/.test(name) && fs.existsSync(src)) {
        for (const ext of ['-wal', '-shm']) fs.rmSync(config.dbFile + ext, { force: true });
        fs.copyFileSync(src, config.dbFile);
        fs.writeFileSync(path.join(path.dirname(config.dbFile), 'restore-done.json'), JSON.stringify({ name, at: new Date().toISOString() }));
        console.log(`  Restored the database from backup ${name}.`);
      } else console.error(`  Restore skipped: backup ${name} not found.`);
    } catch (e) { console.error('  Restore failed:', e.message); }
    fs.rmSync(pending, { force: true });
  }
}

export const db = new DatabaseSync(config.dbFile);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
db.exec(fs.readFileSync(path.join(config.root, 'db', 'schema.sql'), 'utf8'));

const cache = new Map();
function stmt(sql) {
  let s = cache.get(sql);
  if (!s) { s = db.prepare(sql); cache.set(sql, s); }
  return s;
}

const clean = (row) => (row ? { ...row } : null);

export const q = {
  all: (sql, ...p) => stmt(sql).all(...p).map(clean),
  get: (sql, ...p) => clean(stmt(sql).get(...p)),
  run: (sql, ...p) => {
    const r = stmt(sql).run(...p);
    return { changes: Number(r.changes), id: Number(r.lastInsertRowid) };
  },
};

export function tx(fn) {
  db.exec('BEGIN');
  try { const out = fn(); db.exec('COMMIT'); return out; }
  catch (e) { db.exec('ROLLBACK'); throw e; }
}

export function audit(userId, action, entity = null, entityId = null, details = null, ip = null) {
  q.run('INSERT INTO audit_logs (user_id, action, entity, entity_id, details, ip) VALUES (?,?,?,?,?,?)',
    userId ?? null, action, entity, entityId ?? null, details ? JSON.stringify(details) : null, ip);
}

import { categoryOf, priorityOf, titleOf } from './lib/notify-meta.js';
const notifyHooks = [];
export const setNotifyHook = (fn) => { notifyHooks.push(fn); };
export function notify({ userId = null, orgId = null, kind, message, channels = null, title = null, priority = null, target = null, resourceType = null, resourceId = null, dedupe = null }) {
  // v1.22: category, priority and title come from lib/notify-meta.js; the same event is never stored twice
  if (dedupe && q.get("SELECT 1 FROM notifications WHERE dedupe_key = ? AND COALESCE(user_id, -1) = ? AND COALESCE(org_id, -1) = ? AND created_at >= datetime('now','-10 minutes')", dedupe, userId ?? -1, orgId ?? -1)) return null;
  const category = categoryOf(kind), prio = priority || priorityOf(kind), ttl = title || titleOf(kind);
  const { id } = q.run('INSERT INTO notifications (user_id, org_id, kind, message, title, category, priority, target_url, resource_type, resource_id, dedupe_key) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    userId, orgId, kind, message, ttl, category, prio, target, resourceType, resourceId ?? null, dedupe);
  // v1.21: channels (e.g. ['push','email']) limits outside delivery for this message; null = the person's own settings
  for (const fn of notifyHooks) { try { fn({ id, userId, orgId, kind, message, channels, title: ttl, category, priority: prio }); } catch { /* live / external delivery is best-effort */ } }
  return id;
}
