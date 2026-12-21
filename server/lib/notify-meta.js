// v1.22: one place that knows, for every kind of notification, its category, priority, short title and
// the sidebar page it belongs to (per role). Used by the bell, the toast, the sidebar badges and the page.

export const CATEGORIES = ['account', 'donation', 'pickup', 'safety', 'billing', 'messages', 'system'];
export const CATEGORY_LABEL = {
  account: 'Account & Verification', donation: 'Food Donation', pickup: 'Pickup & Delivery', safety: 'Food Safety & Recalls',
  billing: 'Payments & Billing', messages: 'Messages & Support', system: 'System Updates',
};
const CAT = {
  account: ['approval', 'approved', 'verified', 'unverified', 'document', 'document_review', 'password_reset', 'security', 'inspection', 'referral'],
  donation: ['new_listing', 'listing_cancelled', 'donor_offer', 'no_partner', 'over_prep', 'thanks', 'city_launch'],
  pickup: ['new_request', 'request_accepted', 'request_rejected', 'request_rescheduled', 'request_cancelled', 'picked_up', 'delivered', 'container', 'volunteer'],
  safety: ['recall', 'temperature', 'food_refused', 'emergency', 'expiring', 'expired', 'inventory', 'fridge', 'fridge_empty', 'fridge_broken'],
  billing: ['billing', 'receipt'],
  messages: ['support', 'complaint', 'complaint_update', 'contact', 'story', 'announcement', 'kitchen_task'],
  system: ['software_update', 'backup', 'monitoring', 'model_drift', 'auto_retrain', 'weekly_coach', 'waste', 'zero_waste', 'system', 'social'],
};
const CAT_OF = Object.fromEntries(Object.entries(CAT).flatMap(([c, ks]) => ks.map((k) => [k, c])));
export const categoryOf = (kind) => CAT_OF[kind] || 'system';

const CRITICAL = new Set(['recall', 'emergency', 'temperature', 'food_refused']);
const HIGH = new Set(['security', 'new_request', 'approval', 'password_reset', 'complaint', 'donor_offer', 'request_cancelled', 'request_rescheduled', 'expired', 'fridge_broken', 'no_partner']);
const LOW = new Set(['announcement', 'story', 'thanks', 'weekly_coach', 'software_update', 'referral', 'social']);
export const priorityOf = (kind) => (CRITICAL.has(kind) ? 'critical' : HIGH.has(kind) ? 'high' : LOW.has(kind) ? 'low' : 'normal');

const TITLE = {
  approval: 'New registration', approved: 'Account approved', verified: 'Organisation verified', unverified: 'Verification removed', document: 'Document update', document_review: 'Document to review',
  password_reset: 'Password reset request', security: 'Security alert', inspection: 'Food-safety inspection', referral: 'Referral',
  new_listing: 'New donation available', listing_cancelled: 'Listing cancelled', donor_offer: 'New donor offer', no_partner: 'No partner yet', over_prep: 'Over-preparation', thanks: 'Thank you', city_launch: 'New city',
  new_request: 'New pickup request', request_accepted: 'Pickup accepted', request_rejected: 'Pickup declined', request_rescheduled: 'Pickup time changed', request_cancelled: 'Pickup cancelled',
  picked_up: 'Food picked up', delivered: 'Delivery confirmed', container: 'Container', volunteer: 'Volunteer update',
  recall: 'Food recall alert', temperature: 'Temperature alert', food_refused: 'Food refused', emergency: 'Emergency', expiring: 'Expiring soon', expired: 'Expired stock', inventory: 'Stock alert',
  fridge: 'Community fridge', fridge_empty: 'Fridge empty', fridge_broken: 'Fridge out of order',
  billing: 'Billing update', receipt: 'Receipt', support: 'Support reply', complaint: 'New complaint', complaint_update: 'Complaint update', contact: 'New message', story: 'Story update',
  announcement: 'Announcement', kitchen_task: 'Kitchen task', software_update: 'Software update', backup: 'Backup', monitoring: 'System alert', model_drift: 'Forecast model', auto_retrain: 'Forecast model',
  weekly_coach: 'Weekly tips', waste: 'Waste insight', zero_waste: 'Zero-waste day', system: 'System update', social: 'Social media',
};
export const titleOf = (kind) => TITLE[kind] || 'Notification';

// sidebar page (hash key) for each kind, per role — only pages that exist in that panel
const SECTION = {
  admin: {
    approval: 'users', approved: 'users', verified: 'orgs', unverified: 'orgs', document: 'documents', document_review: 'documents', password_reset: 'resets', security: 'securitycenter', inspection: 'inspect',
    new_listing: 'listings', listing_cancelled: 'listings', new_request: 'listings', request_accepted: 'listings', request_rejected: 'listings', request_rescheduled: 'listings', request_cancelled: 'listings', picked_up: 'listings', delivered: 'listings', no_partner: 'listings',
    donor_offer: 'donors', emergency: 'emergency', recall: 'listings', fridge_empty: 'municipal', fridge_broken: 'municipal', fridge: 'municipal',
    support: 'support-inbox', complaint: 'complaints', complaint_update: 'complaints', contact: 'messages', story: 'stories', announcement: 'announcements',
    software_update: 'updates', backup: 'backups', monitoring: 'monitoring', model_drift: 'ml', auto_retrain: 'ml', social: 'social',
  },
  provider: {
    approved: 'support', verified: 'support', unverified: 'support', document: 'support', document_review: 'support', inspection: 'support', security: 'security', approval: 'support',
    new_listing: 'listings', listing_cancelled: 'listings', no_partner: 'listings', over_prep: 'insights', thanks: 'impact2',
    new_request: 'requests', request_accepted: 'requests', request_rejected: 'requests', request_rescheduled: 'requests', request_cancelled: 'requests', picked_up: 'requests', delivered: 'requests', container: 'containers',
    recall: 'recalls', temperature: 'recalls', food_refused: 'recalls', expiring: 'inventory', expired: 'inventory', inventory: 'inventory', emergency: 'overview',
    billing: 'billing', receipt: 'receipts', support: 'helpdesk', complaint: 'support', complaint_update: 'support', story: 'stories', kitchen_task: 'today',
    weekly_coach: 'insights', waste: 'insights', zero_waste: 'impact2',
  },
  ngo: {
    approved: 'support', verified: 'support', unverified: 'support', document: 'support', document_review: 'support', security: 'security', approval: 'support',
    new_listing: 'nearby', listing_cancelled: 'pickups', donor_offer: 'donors', thanks: 'impact2',
    new_request: 'pickups', request_accepted: 'pickups', request_rejected: 'pickups', request_rescheduled: 'pickups', request_cancelled: 'pickups', picked_up: 'pickups', delivered: 'pickups', container: 'containers', volunteer: 'volunteers',
    recall: 'recalls', temperature: 'recalls', food_refused: 'recalls', emergency: 'overview', fridge: 'places', fridge_empty: 'places', fridge_broken: 'places',
    billing: 'billing', receipt: 'receipts', support: 'helpdesk', complaint: 'support', complaint_update: 'support', story: 'stories',
  },
};
export const sectionOf = (kind, role) => SECTION[role]?.[kind] || 'notifications';
