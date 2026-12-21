// Exports all data from the SQLite database as PostgreSQL INSERT statements.
//   node scripts/pg-schema.mjs                                   (writes db/schema.postgres.sql)
//   DB_FILE=data/wasteless.db node scripts/export-postgres.mjs > data.sql
//   psql "$DATABASE_URL" -f db/schema.postgres.sql && psql "$DATABASE_URL" -f data.sql
// The app itself runs on SQLite (node:sqlite); this is for reporting / migration to PostgreSQL.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const db = new DatabaseSync(process.env.DB_FILE || path.join(root, 'data/wasteless.db'), { readOnly: true });
const pgSchema = fs.readFileSync(path.join(root, 'db/schema.postgres.sql'), 'utf8');
// Insert parents before children: follow REFERENCES in CREATE TABLE and in the later ALTER TABLE lines
const deps = {};
for (const m of pgSchema.matchAll(/CREATE TABLE IF NOT EXISTS (\w+) \(([\s\S]*?)\n\);/g)) deps[m[1]] = new Set([...m[2].matchAll(/REFERENCES (\w+)/g)].map((x) => x[1]));
for (const m of pgSchema.matchAll(/ALTER TABLE (\w+) ADD COLUMN IF NOT EXISTS \w+ [^;]*REFERENCES (\w+)/g)) deps[m[1]]?.add(m[2]);
const order = [], seen = new Set();
const visit = (t) => { if (seen.has(t)) return; seen.add(t); for (const d of deps[t] || []) if (d !== t && deps[d]) visit(d); order.push(t); };
Object.keys(deps).forEach(visit);
const lit = (v) => (v === null || v === undefined ? 'NULL' : typeof v === 'number' || typeof v === 'bigint' ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
const w = (s) => process.stdout.write(s + '\n');
w('-- WasteLess AI data export ' + new Date().toISOString());
w('BEGIN;');
for (const t of order) {
  if (!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(t)) continue;
  const pgCols = new Set([...(pgSchema.match(new RegExp(`CREATE TABLE IF NOT EXISTS ${t} \\(([\\s\\S]*?)\\n\\);`)) || ['', ''])[1].matchAll(/^\s*(\w+)\s/gm)].map((m) => m[1]));
  // columns added by later versions are in the schema as ALTER TABLE … ADD COLUMN (they used to be dropped here)
  for (const m of pgSchema.matchAll(new RegExp(`ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS (\\w+)`, 'g'))) pgCols.add(m[1]);
  const skipped = db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name).filter((c) => !pgCols.has(c));
  if (skipped.length) process.stderr.write(`warning: ${t}: column(s) not in schema.postgres.sql, not exported: ${skipped.join(', ')}\n`);
  const info = db.prepare(`PRAGMA table_info(${t})`).all();
  const cols = info.map((c) => c.name).filter((c) => pgCols.has(c));
  const serialId = info.some((c) => c.name === 'id' && /INT/i.test(c.type));
  if (!cols.length) continue;
  for (const row of db.prepare(`SELECT ${cols.join(', ')} FROM ${t}`).iterate()) w(`INSERT INTO ${t} (${cols.join(', ')}) VALUES (${cols.map((c) => lit(row[c])).join(', ')}) ON CONFLICT DO NOTHING;`);
  if (serialId) w(`SELECT setval(pg_get_serial_sequence('${t}', 'id'), COALESCE((SELECT MAX(id) FROM ${t}), 1));`);
}
w('COMMIT;');
