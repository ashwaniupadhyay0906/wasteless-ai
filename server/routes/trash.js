// v1.04 Trash API. Every "Delete" in the panels moves the record to the trash (30 days);
// admins and kitchen / NGO managers restore from there; only a super admin deletes forever.
import { audit } from '../db.js';
import { requireRole } from '../lib/auth.js';
import { moveToTrash, preview, restore, purge, emptyTrash, listTrash, KINDS, TRASH_DAYS } from '../lib/trash.js';

const log = (user, ip) => (action, entity, id, details) => audit(user.id, action, entity, id === null || id === undefined ? null : Number(id) || null, details, ip);
const ANY = requireRole();

// The older delete addresses keep working, but now go to the trash
export const DELETE_ALIASES = {
  '/api/admin/stories/:id': 'story', '/api/admin/messages/:id': 'message', '/api/admin/slides/:id': 'slide', '/api/admin/faqs/:id': 'faq',
  '/api/admin/media/:id': 'media', '/api/admin/country-holidays/:id': 'country_holiday', '/api/admin/holidays/:id': 'holiday',
  '/api/admin/sponsors/:id': 'sponsor', '/api/admin/releases/:id': 'release', '/api/social/posts/:id': 'social_post',
  '/api/studio/assets/:id': 'studio_asset', '/api/fridges/:id': 'fridge', '/api/ngo/hotspots/:id': 'hotspot',
  '/api/ngo/volunteer-hours/:id': 'volunteer_hours', '/api/provider/events/:id': 'org_event', '/api/provider/recipes/:id': 'recipe',
  '/api/iot/devices/:id': 'iot_device',
};

export default function (r) {
  r.get('/api/trash', ANY, ({ user }) => ({ items: listTrash(user), days: TRASH_DAYS, kinds: Object.keys(KINDS) }));
  r.get('/api/trash/preview/:kind/:id', ANY, ({ user, params }) => preview(params.kind, params.id, user));
  r.delete('/api/trash/item/:kind/:id', ANY, ({ user, params, ip }) => moveToTrash(params.kind, params.id, user, { audit: log(user, ip) }));
  r.post('/api/trash/bulk', ANY, ({ user, body, ip }) => {
    const items = Array.isArray(body?.items) ? body.items.slice(0, 200) : [];
    const done = []; const failed = [];
    for (const it of items) {
      try { moveToTrash(String(it.kind), it.id, user, { audit: log(user, ip) }); done.push(it.id); } catch (e) { failed.push({ id: it.id, error: e.message }); }
    }
    return { ok: true, done: done.length, failed };
  });
  r.post('/api/trash/:id/restore', ANY, ({ user, params, ip }) => restore(params.id, user, { audit: log(user, ip) }));
  r.post('/api/trash/restore-many', ANY, ({ user, body, ip }) => {
    const ids = Array.isArray(body?.ids) ? body.ids.slice(0, 200) : [];
    const failed = [];
    for (const id of ids) { try { restore(id, user, { audit: log(user, ip) }); } catch (e) { failed.push({ id, error: e.message }); } }
    return { ok: true, done: ids.length - failed.length, failed };
  });
  r.delete('/api/trash/:id', ANY, ({ user, params, ip }) => purge(params.id, user, { audit: log(user, ip) }));
  r.post('/api/trash/empty', ANY, ({ user, ip }) => emptyTrash(user, { audit: log(user, ip) }));
  for (const [p, kind] of Object.entries(DELETE_ALIASES)) r.delete(p, ANY, ({ user, params, ip }) => moveToTrash(kind, params.id, user, { audit: log(user, ip) }));
}
