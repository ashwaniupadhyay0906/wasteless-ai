// Feature switches: the admin can turn any feature on or off for everyone, a role, or some cities — without code changes.
import { getBlob } from './config-store.js';

export const FEATURES = {
  assistant: 'AI assistant (chatbot)', studio: 'AI Studio', social: 'Social media & ads', donors: 'One-time donors (weddings, homes, events)',
  hostel: 'Hostel / mess RSVP', fridges: 'Community fridges', hotspots: 'Hunger hotspots', emergency: 'Emergency / disaster mode',
  zero_waste: 'Zero-waste chain (animals, compost)', iot: 'IoT devices', pos: 'POS / billing integration', billing: 'Subscriptions & payments',
  volunteers_login: 'Volunteer accounts', leaderboard: 'Badges & leaderboard', receipts: 'Donation receipts (80G)', containers: 'Reusable containers',
  ivr: 'Missed call / IVR / SMS commands', research: 'Research data export',
};
// default: every feature on for everyone
export function flagsFor(user) {
  const saved = getBlob('flags', {});
  const out = {};
  for (const k of Object.keys(FEATURES)) {
    const f = saved[k] || { enabled: true };
    let on = f.enabled !== false;
    if (on && f.roles?.length && user && !f.roles.includes(user.role)) on = false;
    if (on && f.cities?.length && user?.city_id && !f.cities.includes(user.city_id)) on = false;
    out[k] = on;
  }
  return out;
}
export const featureOn = (user, k) => flagsFor(user)[k] !== false;
