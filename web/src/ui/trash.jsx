// v1.04 Trash helpers used by every panel: Delete → Trash (with Undo), bulk delete, and the readable names
// of linked data that goes to the trash together with a record.
import { api } from '../lib/api.js';
import { t, fmt } from '../lib/i18n.js';
import { Btn, ask, toast } from './kit.jsx';

// Names for what is removed together with a record (database table → words people use)
export const linkName = (table) => ({
  users: t('people'), food_items: t('menu items'), daily_logs: t('daily food logs'), forecasts: t('forecasts'),
  surplus_listings: t('listings'), pickup_requests: t('pickups'), notifications: t('notifications'), sessions: t('sign-in sessions'),
  volunteers: t('volunteers'), volunteer_hours: t('volunteer hours'), org_documents: t('documents'), inventory_batches: t('stock batches'),
  distributions: t('distributions'), safety_checks: t('safety checks'), ratings: t('ratings'), complaints: t('complaints'),
  recipe_items: t('recipe ingredients'), org_events: t('events'), listing_notifications: t('listing alerts'), iot_devices: t('sensors'),
  iot_readings: t('sensor readings'), hotspots: t('hunger hotspots'), push_subscriptions: t('push subscriptions'), chat_messages: t('chat messages'),
  studio_assets: t('files'), social_posts: t('social posts'), ad_campaigns: t('ad campaigns'), receipts: t('receipts'), mess_rsvps: t('meal RSVPs'),
  containers: t('containers'), api_keys: t('API keys'), webhooks: t('webhooks'), subscriptions: t('subscriptions'), recalls: t('recalls'),
  messages_log: t('message history'), media: t('files'), city_waitlist: t('waitlist entries'),
}[table] || table.replace(/_/g, ' '));

// Names of the kinds of things that can be in the trash
export const kindName = (k) => ({
  story: t('Story'), message: t('Message'), announcement: t('Announcement'), slide: t('Slide'), faq: t('FAQ'), media: t('Image'),
  sponsor: t('Sponsor'), holiday: t('Holiday'), country_holiday: t('Country holiday'), release: t('Release note'), emergency: t('Emergency'),
  social_post: t('Social post'), user: t('User'), organization: t('Organisation'), food_item: t('Menu item'), recipe: t('Recipe ingredient'),
  org_event: t('Event'), iot_device: t('Sensor'), volunteer: t('Volunteer'), volunteer_hours: t('Volunteer hours'), hotspot: t('Hotspot'),
  fridge: t('Community fridge'), studio_asset: t('File'),
}[k] || k);

const LinkedList = ({ linked }) => {
  const rows = Object.entries(linked || {}).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  if (!rows.length) return null;
  return <div className="trash-linked"><b>{t('These go to the trash with it:')}</b><ul>{rows.map(([k, n]) => <li key={k}><b>{fmt(n)}</b> {linkName(k)}</li>)}</ul></div>;
};

// Ask, move one record to the trash, offer Undo. Returns true when moved.
export async function trashItem(kind, id, { onDone, what } = {}) {
  let pv;
  try { pv = await api(`/api/trash/preview/${kind}/${id}`); } catch (e) { toast(e.message, 'err'); return false; }
  if (pv.blocked) { await ask({ title: t('This cannot be deleted'), info: true, text: t(pv.blocked) }); return false; }
  const ok = await ask({ title: t('Move to trash?'), submit: t('Move to trash'), danger: true,
    render: () => <>
      <p><b>{what || kindName(kind)}:</b> {pv.label}</p>
      <LinkedList linked={pv.linked} />
      <p className="muted small">{t('You can restore it from Trash for {n} days. After that it is deleted for good.', { n: pv.days })}</p>
    </> });
  if (ok === null) return false;
  try {
    const r = await api(`/api/trash/item/${kind}/${id}`, { method: 'DELETE' });
    onDone?.();
    toast(t('Moved to trash'), 'ok', { label: t('Undo'), run: async () => { try { await api(`/api/trash/${r.trash_id}/restore`, { method: 'POST' }); toast(t('Restored')); onDone?.(); } catch (e) { toast(e.message, 'err'); } } });
    return true;
  } catch (e) { toast(e.message, 'err'); return false; }
}

// Move many rows of one kind to the trash
export async function trashMany(kind, rows, { onDone } = {}) {
  const ok = await ask({ title: t('Move {n} items to trash?', { n: rows.length }), submit: t('Move to trash'), danger: true,
    text: t('You can restore them from Trash for 30 days.') });
  if (ok === null) return false;
  try {
    const r = await api('/api/trash/bulk', { method: 'POST', body: { items: rows.map((x) => ({ kind, id: x.id })) } });
    onDone?.();
    if (r.failed.length) toast(t('{a} moved to trash, {b} could not be moved: {why}', { a: r.done, b: r.failed.length, why: t(r.failed[0].error) }), 'err');
    else toast(t('{n} items moved to trash', { n: r.done }));
    return true;
  } catch (e) { toast(e.message, 'err'); return false; }
}

// The standard trash button for a table row
export const TrashBtn = ({ kind, id, onDone, what, label }) => (
  <Btn size="sm" kind="danger" title={t('Move to trash')} aria-label={t('Move to trash')} onClick={() => trashItem(kind, id, { onDone, what })}>🗑{label ? ` ${label}` : ''}</Btn>
);
// Bulk-select config for <Table select={…}>
export const trashSelect = (kind, onDone, extra = [], can) => ({ can, actions: [...extra, { label: `🗑 ${t('Move to trash')}`, kind: 'danger', run: (rows) => trashMany(kind, rows, { onDone }) }] });
