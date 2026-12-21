// Tamper-evident ledger: every delivery, donor collection, receipt and certificate is chained by SHA-256.
// Changing any old row breaks every hash after it, which /api/public/verify shows.
import crypto from 'node:crypto';
import { q } from '../db.js';

const h = (s) => crypto.createHash('sha256').update(s).digest('hex');
const canon = (o) => JSON.stringify(o, Object.keys(o).sort());

export function appendLedger(kind, entityId, payload) {
  const prev = q.get('SELECT hash FROM ledger ORDER BY id DESC LIMIT 1')?.hash || '0'.repeat(64);
  const at = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const body = canon({ kind, entity_id: entityId ?? null, ...payload, at });
  const hash = h(prev + body);
  q.run('INSERT INTO ledger (kind, entity_id, payload, prev_hash, hash, created_at) VALUES (?,?,?,?,?,?)', kind, entityId ?? null, body, prev, hash, at);
  return hash;
}

export function verifyChain(limit = 100000) {
  let prev = '0'.repeat(64), n = 0;
  for (const r of q.all('SELECT * FROM ledger ORDER BY id LIMIT ?', limit)) {
    if (r.prev_hash !== prev || h(prev + r.payload) !== r.hash) return { ok: false, checked: n, broken_at: r.id };
    prev = r.hash; n++;
  }
  return { ok: true, checked: n, head: prev };
}

export function verifyHash(hash) {
  const r = q.get('SELECT * FROM ledger WHERE hash = ?', hash);
  if (!r) return null;
  const prevOk = r.prev_hash === (q.get('SELECT hash FROM ledger WHERE id < ? ORDER BY id DESC LIMIT 1', r.id)?.hash || '0'.repeat(64));
  return { kind: r.kind, created_at: r.created_at, payload: JSON.parse(r.payload), intact: prevOk && h(r.prev_hash + r.payload) === r.hash, chain: verifyChain() };
}
