// v1.09: db/schema.postgres.sql must have every table and column the running SQLite database has.
// (Checked against a real PostgreSQL 16 while building v1.09; this test keeps the two files in step.)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wlpg-'));
process.env.DB_FILE = path.join(tmp, 'test.db');
process.env.UPLOAD_DIR = path.join(tmp, 'uploads');
process.env.AI_SERVICE_URL = 'off';
process.env.QUIET = 'true';
const { q } = await import('../server/db.js');
await import('../server/bootstrap.js');
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('the PostgreSQL schema has every SQLite table and column', () => {
  const sql = fs.readFileSync(new URL('../db/schema.postgres.sql', import.meta.url), 'utf8').replace(/--[^\n]*/g, '');
  const pg = {};
  for (const m of sql.matchAll(/CREATE TABLE IF NOT EXISTS (\w+)\s*\(([\s\S]*?)\n\);/g))
    pg[m[1]] = new Set(m[2].split('\n').map((l) => l.trim().match(/^(\w+)\s/)?.[1]).filter((c) => c && !/^(PRIMARY|UNIQUE|FOREIGN|CHECK|CONSTRAINT)$/i.test(c)));
  for (const m of sql.matchAll(/ALTER TABLE (\w+) ADD COLUMN IF NOT EXISTS (\w+)/g)) pg[m[1]]?.add(m[2]);
  const missing = [];
  for (const { name } of q.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")) {
    if (!pg[name]) { missing.push(name); continue; }
    for (const c of q.all(`PRAGMA table_info("${name}")`)) if (!pg[name].has(c.name)) missing.push(`${name}.${c.name}`);
  }
  assert.deepEqual(missing, []);
});
