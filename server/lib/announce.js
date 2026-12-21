// v1.21: sending admin announcements now or at a scheduled time
import { q, tx, audit, notify } from '../db.js';

export const CHANNELS = ['push', 'email', 'sms', 'whatsapp', 'telegram'];
/* ---------- scheduled announcements (called every minute from index.js) ---------- */
function audienceUsers(audience) {
  return q.all(`SELECT id FROM users WHERE status = 'active' AND role != 'admin' ${audience === 'all' ? '' : 'AND role = ?'}`, ...(audience === 'all' ? [] : [audience]));
}
export function sendAnnouncement(a) {
  const users = audienceUsers(a.audience);
  const channels = a.channels ? a.channels.split(',').filter((c) => CHANNELS.includes(c)) : null;
  const text = a.title ? `${a.title}: ${a.message}` : a.message;
  tx(() => {
    for (const u of users) notify({ userId: u.id, kind: 'announcement', message: text, channels });
    q.run("UPDATE announcements SET status = 'sent', sent_at = datetime('now'), recipients = ? WHERE id = ?", users.length, a.id);
  });
  return users.length;
}
export function sendDueAnnouncements() {
  const due = q.all("SELECT * FROM announcements WHERE status = 'scheduled' AND scheduled_at <= datetime('now') ORDER BY scheduled_at LIMIT 20");
  for (const a of due) { const n = sendAnnouncement(a); audit(a.sent_by, 'announcement_sent', 'announcement', a.id, { recipients: n, scheduled: true }, null); }
  return due.length;
}

