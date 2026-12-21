// Outgoing webhooks: POST a signed JSON event to URLs registered by organisations or admins.
// Signature header: X-WasteLess-Signature: sha256=<hex HMAC of the raw body with the webhook secret>
import crypto from 'node:crypto';
import { q } from '../db.js';

export const WEBHOOK_EVENTS = ['listing.created', 'request.created', 'request.accepted', 'request.picked_up', 'request.delivered', 'donor_offer.created', 'emergency.created', 'recall.created', 'iot.alert'];

export function fireWebhooks(event, orgId, data) {
  const hooks = q.all('SELECT * FROM webhooks WHERE active = 1 AND (org_id IS NULL OR org_id = ?)', orgId ?? -1)
    .filter((h) => h.events.split(',').map((x) => x.trim()).some((e) => e === event || e === '*'));
  for (const h of hooks) {
    const body = JSON.stringify({ event, at: new Date().toISOString(), data });
    const sig = crypto.createHmac('sha256', h.secret).update(body).digest('hex');
    fetch(h.url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-WasteLess-Event': event, 'X-WasteLess-Signature': `sha256=${sig}` }, body, signal: AbortSignal.timeout(10000) })
      .then((r) => q.run("UPDATE webhooks SET last_status = ?, last_at = datetime('now') WHERE id = ?", String(r.status), h.id))
      .catch((e) => q.run("UPDATE webhooks SET last_status = ?, last_at = datetime('now') WHERE id = ?", 'error: ' + e.message.slice(0, 80), h.id));
  }
}
