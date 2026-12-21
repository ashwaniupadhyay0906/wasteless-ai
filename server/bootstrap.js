// Runs once at start-up: upgrades older databases and fills default website content + release notes.
// Defaults are the real website text (not sample data); the admin can change all of it from the CMS.
import { db, q, tx } from './db.js';
import { SYSTEM_RELEASES } from './releases.js';
import { categoryOf, priorityOf, titleOf } from './lib/notify-meta.js';
import { bootstrapGeo, cityName } from './geo.js';
import { reloadLanguages } from './i18n.js';
import { CONTENT_I18N, FAQ_I18N, SLIDE_I18N } from './content-i18n.js';
import { HELP_EN, HELP_I18N } from './help-content.js';
CONTENT_I18N.hi.help = HELP_I18N.hi; CONTENT_I18N.hinglish.help = HELP_I18N.hinglish;
export const DEFAULT_CONTENT_I18N = CONTENT_I18N;

// ---- 1. Column migrations for databases created by earlier builds
const COLUMNS = [
  ['slides', 'alt', "TEXT NOT NULL DEFAULT ''"],
  ['slides', 'focus', "TEXT NOT NULL DEFAULT 'center'"],
  ['slides', 'original_image', 'TEXT'], // v1.09: the photo before text was removed
  // v1.23
  ['login_events', 'location', 'TEXT'], ['sessions', 'location', 'TEXT'], // v1.24
  ['users', 'city', 'TEXT'], ['users', 'state', 'TEXT'], ['users', 'country', 'TEXT'], ['users', 'date_of_birth', 'TEXT'],
  // v1.22
  ['notifications', 'title', 'TEXT'], ['notifications', 'category', 'TEXT'], ['notifications', 'priority', "TEXT NOT NULL DEFAULT 'normal'"], ['notifications', 'target_url', 'TEXT'],
  ['notifications', 'resource_type', 'TEXT'], ['notifications', 'resource_id', 'INTEGER'], ['notifications', 'dedupe_key', 'TEXT'],
  ['users', 'avatar_media_id', 'INTEGER REFERENCES media(id)'], ['users', 'email_verified_at', 'TEXT'], ['users', 'phone_verified_at', 'TEXT'], ['users', 'profile_updated_at', 'TEXT'],
  ['users', 'address', 'TEXT'], ['users', 'timezone', 'TEXT'], ['users', 'session_timeout_min', 'INTEGER'], ['users', 'recovery_email', 'TEXT'], ['users', 'security_alerts', 'INTEGER NOT NULL DEFAULT 1'],
  ['chat_messages', 'conversation_id', 'INTEGER REFERENCES ai_conversations(id) ON DELETE CASCADE'], ['chat_messages', 'page', 'TEXT'],
  // v1.21
  ['food_items', 'photo_media_id', 'INTEGER REFERENCES media(id)'],
  ['announcements', 'title', 'TEXT'], ['announcements', 'channels', 'TEXT'], ['announcements', 'scheduled_at', 'TEXT'], ['announcements', 'status', "TEXT NOT NULL DEFAULT 'sent'"], ['announcements', 'sent_at', 'TEXT'],
  ['translations', 'reviewed', 'INTEGER NOT NULL DEFAULT 0'], ['translations', 'reviewed_by', 'INTEGER REFERENCES users(id)'], ['translations', 'reviewed_at', 'TEXT'],
  // v1.19
  ['inventory_batches', 'batch_no', 'TEXT'], ['inventory_batches', 'unit_price', 'REAL'], ['inventory_batches', 'supplier_id', 'INTEGER REFERENCES suppliers(id)'],
  ['inventory_batches', 'location', 'TEXT'], ['inventory_batches', 'min_level', 'REAL'],
  ['containers', 'condition', "TEXT NOT NULL DEFAULT 'good'"], ['containers', 'expected_back', 'TEXT'], ['containers', 'cycles', 'INTEGER NOT NULL DEFAULT 0'],
  ['pickup_requests', 'reject_reason', 'TEXT'], ['pickup_requests', 'approved_qty', 'REAL'], ['pickup_requests', 'pickup_at', 'TEXT'],
  ['org_events', 'end_date', 'TEXT'], ['org_events', 'category', "TEXT NOT NULL DEFAULT 'custom'"], ['org_events', 'demand_pct', 'REAL'], ['org_events', 'repeat_yearly', 'INTEGER NOT NULL DEFAULT 0'], ['org_events', 'note', 'TEXT'],
  ['food_items', 'price', 'REAL'], ['food_items', 'serving_size', 'TEXT'], ['food_items', 'description', 'TEXT'],
  ['receipts', 'status', "TEXT NOT NULL DEFAULT 'issued'"], ['receipts', 'cancel_reason', 'TEXT'], ['receipts', 'cancelled_at', 'TEXT'], ['receipts', 'cancelled_by', 'INTEGER REFERENCES users(id)'], ['receipts', 'verify_code', 'TEXT'],
  ['organizations', 'legal_name', 'TEXT'], ['organizations', 'gstin', 'TEXT'], ['organizations', 'fssai_no', 'TEXT'], ['organizations', 'website', 'TEXT'], ['organizations', 'description', 'TEXT'],
  ['organizations', 'service_radius_km', 'REAL'], ['organizations', 'receipt_footer', 'TEXT'], ['organizations', 'receipt_signatory', 'TEXT'], ['organizations', 'billing_address', 'TEXT'], ['organizations', 'pan', 'TEXT'], ['organizations', 'rsvp_cutoff_hour', 'INTEGER'], ['organizations', 'rsvp_buffer_pct', 'REAL'],
  ['recalls', 'severity', "TEXT NOT NULL DEFAULT 'high'"], ['recalls', 'status', "TEXT NOT NULL DEFAULT 'active'"], ['recalls', 'closed_at', 'TEXT'], ['recalls', 'closed_note', 'TEXT'],
  ['stories', 'category', 'TEXT'], ['stories', 'consent', 'TEXT'], ['stories', 'media', 'TEXT'], ['stories', 'review_note', 'TEXT'],
  ['subscriptions', 'promo_code', 'TEXT'], ['subscriptions', 'discount', 'REAL NOT NULL DEFAULT 0'], ['subscriptions', 'gst_amount', 'REAL NOT NULL DEFAULT 0'], ['subscriptions', 'base_amount', 'REAL'], ['subscriptions', 'invoice_no', 'TEXT'],
  ['support_tickets', 'rating', 'INTEGER'], ['support_tickets', 'rating_note', 'TEXT'], ['support_tickets', 'assigned_to', 'INTEGER REFERENCES users(id)'],
  // v1.14
  ['surplus_listings', 'photo', 'TEXT'],
  ['organizations', 'weekly_report', 'INTEGER NOT NULL DEFAULT 0'],
  ['complaints', 'assigned_to', 'INTEGER REFERENCES users(id)'],
  ['org_documents', 'expires_on', 'TEXT'],
  ['volunteers', 'email', 'TEXT'],
  ['users', 'pw_changed_at', 'INTEGER'], // v1.11: API tokens issued before this time (unix ms) stop working
  ['organizations', 'veg_only', 'INTEGER NOT NULL DEFAULT 0'],
  ['organizations', 'fl_opt_in', 'INTEGER NOT NULL DEFAULT 1'],
  ['users', 'org_role', "TEXT NOT NULL DEFAULT 'manager'"],
  ['users', 'admin_role', 'TEXT'],
  ['daily_logs', 'waste_reason', 'TEXT'],
  ['pickup_requests', 'volunteer_id', 'INTEGER REFERENCES volunteers(id)'],
  // v1.01
  ['users', 'lang', "TEXT NOT NULL DEFAULT 'en'"],
  ['users', 'theme', "TEXT NOT NULL DEFAULT 'system'"],
  ['users', 'totp_secret', 'TEXT'],
  ['users', 'totp_enabled', 'INTEGER NOT NULL DEFAULT 0'],
  ['users', 'recovery_codes', 'TEXT'],
  ['users', 'failed_logins', 'INTEGER NOT NULL DEFAULT 0'],
  ['users', 'locked_until', 'TEXT'],
  ['food_items', 'meal_slot', "TEXT NOT NULL DEFAULT 'all_day'"],
  ['daily_logs', 'ran_out', 'INTEGER NOT NULL DEFAULT 0'],
  ['daily_logs', 'unmet', 'REAL NOT NULL DEFAULT 0'],
  ['pickup_requests', 'vol_lat', 'REAL'],
  ['pickup_requests', 'vol_lng', 'REAL'],
  ['pickup_requests', 'vol_loc_at', 'TEXT'],
  ['faqs', 'i18n', 'TEXT'],
  ['slides', 'i18n', 'TEXT'],
  // v1.02
  ['organizations', 'city_id', 'INTEGER REFERENCES cities(id)'],
  ['organizations', 'referral_code', 'TEXT'],
  ['organizations', 'referred_by', 'INTEGER'],
  ['organizations', 'rsvp_code', 'TEXT'],
  ['organizations', 'reg_80g', 'TEXT'],
  ['organizations', 'plan', "TEXT NOT NULL DEFAULT 'free'"],
  ['organizations', 'white_label', 'TEXT'],
  ['users', 'scope_country_id', 'INTEGER'],
  ['users', 'scope_city_id', 'INTEGER'],
  ['users', 'notif_prefs', 'TEXT'],
  ['users', 'text_size', "TEXT NOT NULL DEFAULT 'normal'"],
  ['users', 'onboarded', 'INTEGER NOT NULL DEFAULT 0'],
  ['users', 'phone', 'TEXT'],
  ['users', 'utm_code', 'TEXT'],
  ['food_items', 'tags', 'TEXT'],
  ['food_items', 'kcal', 'REAL'],
  ['food_items', 'protein_g', 'REAL'],
  ['food_items', 'food_type', "TEXT NOT NULL DEFAULT 'cooked_veg'"],
  ['surplus_listings', 'grade', "TEXT NOT NULL DEFAULT 'human'"],
  ['surplus_listings', 'category', "TEXT NOT NULL DEFAULT 'cooked'"],
  ['surplus_listings', 'tags', 'TEXT'],
  ['surplus_listings', 'emergency_id', 'INTEGER'],
  ['surplus_listings', 'otp_hash', 'TEXT'],
  ['surplus_listings', 'otp_plain', 'TEXT'],
  ['surplus_listings', 'temp_c', 'REAL'],
  ['pickup_requests', 'otp_verified_at', 'TEXT'],
  ['pickup_requests', 'proof_photo', 'TEXT'],
  ['pickup_requests', 'proof_lat', 'REAL'],
  ['pickup_requests', 'proof_lng', 'REAL'],
  ['pickup_requests', 'beneficiary_rating', 'INTEGER'],
  ['pickup_requests', 'thanks_note', 'TEXT'],
  ['volunteers', 'user_id', 'INTEGER'],
  ['volunteers', 'availability', 'TEXT'],
  ['volunteers', 'affiliation', 'TEXT'],
  ['volunteers', 'email', 'TEXT'],
  ['org_events', 'attendance', 'INTEGER'],
  ['sessions', 'impersonator_id', 'INTEGER'],
  ['donor_offers', 'status_token', 'TEXT'],
  ['donor_offers', 'otp_plain', 'TEXT'],
  ['donor_offers', 'claimed_at', 'TEXT'],
  ['donor_offers', 'collected_at', 'TEXT'],
  ['receipts', 'ledger_hash', 'TEXT'],
  ['volunteers', 'certificate_hash', 'TEXT'],
];
// v1.02: old databases have CHECK constraints that block new admin roles, volunteer logins and
// admin-added languages. SQLite cannot drop a CHECK, so such a table is rebuilt once (12-step procedure).
function relaxTable(name, test, fix) {
  const row = q.get("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?", name);
  if (!row || !test.test(row.sql)) return;
  const sql = fix(row.sql).replace(new RegExp(`CREATE TABLE "?${name}"?`), `CREATE TABLE ${name}_v102`);
  const cols = q.all(`PRAGMA table_info(${name})`).map((c) => c.name).join(', ');
  const idx = q.all("SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = ? AND sql IS NOT NULL", name).map((r) => r.sql);
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec('BEGIN');
  try {
    db.exec(sql);
    db.exec(`INSERT INTO ${name}_v102 (${cols}) SELECT ${cols} FROM ${name}`);
    db.exec(`DROP TABLE ${name}`);
    db.exec(`ALTER TABLE ${name}_v102 RENAME TO ${name}`);
    for (const s of idx) db.exec(s);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; } finally { db.exec('PRAGMA foreign_keys = ON'); }
}
relaxTable('users', /admin_role IN|lang IN|org_role IN \('manager','staff'\)\)/, (s) => s
  .replace(/CHECK \(admin_role IN \([^)]*\)\)/, '').replace(/CHECK \(lang IN \([^)]*\)\)/, '')
  .replace(/CHECK \(org_role IN \([^)]*\)\)/, "CHECK (org_role IN ('manager','staff','volunteer'))"));
// v1.19: containers can also be in cleaning or damaged
relaxTable('containers', /status IN \('home','out','lost','retired'\)\)/, (x) => x.replace("CHECK (status IN ('home','out','lost','retired'))", "CHECK (status IN ('home','out','lost','retired','cleaning','damaged'))"));
relaxTable('translations', /lang IN/, (s) => s.replace(/CHECK \(lang IN \([^)]*\)\)/, "CHECK (lang <> 'en')"));
for (const [table, col, def] of COLUMNS) {
  const has = q.all(`PRAGMA table_info(${table})`).some((c) => c.name === col);
  if (!has) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
}
// v1.22: older notifications get a category, priority and title worked out from their kind (no row is removed)
{
  const old = q.all('SELECT DISTINCT kind FROM notifications WHERE category IS NULL');
  for (const { kind } of old) q.run('UPDATE notifications SET category = ?, priority = ?, title = ? WHERE kind = ? AND category IS NULL', categoryOf(kind), priorityOf(kind), titleOf(kind), kind);
}
bootstrapGeo();
reloadLanguages();
// existing admins without a role become super admins
q.run("UPDATE users SET admin_role = 'super' WHERE role = 'admin' AND admin_role IS NULL");

// ---- 2. Release notes shipped with the code
for (const r of SYSTEM_RELEASES) {
  if (!q.get('SELECT id FROM releases WHERE version = ?', r.version)) {
    q.run("INSERT INTO releases (version, title, items, status, source, released_at) VALUES (?,?,?,'published','system',?)",
      r.version, r.titles ? JSON.stringify({ en: r.title, ...r.titles }) : r.title, JSON.stringify(r.items), r.released_at);
  } else if (r.titles) { // keep translations of built-in notes up to date
    q.run("UPDATE releases SET title = ?, items = ? WHERE version = ? AND source = 'system'", JSON.stringify({ en: r.title, ...r.titles }), JSON.stringify(r.items), r.version);
  }
}

// ---- 3. Default website content (only when the key does not exist yet)
export const DEFAULT_CONTENT = {
  help: HELP_EN,
  hero: {
    badge: 'AI-powered food waste prediction & redistribution',
    line1: 'Predict. Rescue.',
    line2: 'Redistribute.',
    accent: 'Feed more.',
    lead: 'WasteLess AI forecasts how much food will actually be eaten, warns kitchens before they over-prepare, and routes safe surplus to NGOs and shelters nearby.',
    cta_primary: 'Get Started',
    cta_primary_link: 'signup',
    cta_secondary: 'See how it works',
    cta_secondary_link: '#how',
    slide_seconds: 2,
    show_forecast_card: true,
    show_stats: true,
  },
  flow: [
    { title: 'Log', text: 'Kitchens record daily prepared, sold and wasted food' },
    { title: 'Predict', text: 'AI forecasts demand and flags waste risk early' },
    { title: 'Match', text: 'Surplus is matched to the best nearby partner' },
    { title: 'Deliver', text: 'Pickup is tracked until meals reach people' },
  ],
  how: {
    title: 'From surplus to shared',
    lead: "From a kitchen's daily log to a delivered meal — every step is tracked.",
    steps: [
      { image: 'assets/how-it-works-01.webp', title: '1 · Log & list', text: 'Providers record prepared, sold and wasted quantities per item each day. Safe surplus is listed with quantity, best-before and pickup window.' },
      { image: 'assets/how-it-works-02.webp', title: '2 · Predict & match', text: "The model forecasts tomorrow's demand per item and recommends how much to prepare. Surplus is ranked against partners by distance, capacity, urgency and verification." },
      { image: 'assets/how-it-works-03.webp', title: '3 · Pickup & deliver', text: 'The provider accepts the best request, the partner checks the food, marks pickup and delivery, and meals delivered are recorded as verified impact.' },
    ],
    note: "Federated learning: each kitchen\'s records train a separate model, and only the model weights are averaged (FedAvg) into the shared model. Training runs on the WasteLess server, where the daily logs are stored; other organisations never see your logs.",
  },
  orgs: {
    title: 'Join as a provider or a partner',
    provider: { image: 'assets/slide-07.webp', title: 'Food providers', text: 'Restaurants, college canteens, hotels, caterers and vendors.',
      points: ['7-day demand forecast per menu item', 'Recommended preparation quantity', 'Over-preparation & expiry alerts', 'One-click surplus listing'] },
    partner: { image: 'assets/slide-12.webp', title: 'NGOs & shelters', text: 'NGOs, shelters, community kitchens and volunteer groups.',
      points: ['Nearby surplus ranked by match score', 'Instant alerts for new listings', 'Food safety check & delivery tracking', 'Set your daily capacity'] },
    note: 'Every organisation is verified by an administrator before it can log in.',
  },
  impact: { title: 'Real numbers, recorded at delivery', image: 'assets/slide-06.webp',
    points: ['Meals delivered — confirmed by the receiving partner, not estimated', 'Completed rescues — listings that reached people', 'Waste rate per kitchen — wasted ÷ prepared, tracked daily', 'Forecast accuracy — error vs. simple baselines, shown to admins'] },
  stories: { title: 'Rescues that reached people', image: 'assets/slide-09.webp' },
  // v1.07: sections of the new landing page
  features: {
    eyebrow: 'Smart features',
    title: 'Intelligence for every meal.',
    lead: 'From prediction to redistribution, each module supports a practical food-rescue workflow.',
    cards: [
      { icon: '⌁', title: 'AI demand forecast', text: 'Learns from each kitchen\'s daily logs to recommend how much to prepare for the next 7 days.' },
      { icon: '⇄', title: 'Smart redistribution', text: 'Matches safe surplus to NGOs by distance, capacity, urgency and pickup window.' },
      { icon: '◷', title: 'Live tracking', text: 'Every pickup moves from request to delivery with status and arrival time.' },
      { icon: '⚿', title: 'Handover code', text: 'A delivery is confirmed only when the receiving partner enters the code.' },
      { icon: '⛨', title: 'Federated learning', text: 'Each kitchen\'s records train a separate model on the server; only the weights are combined. Other organisations never see your logs.' },
      { icon: '▥', title: 'Verifiable records', text: 'Deliveries are recorded in a tamper-evident ledger anyone can check.' },
    ],
  },
  insights: {
    eyebrow: 'AI insights · forecasting',
    title: 'Predict demand.',
    accent: 'Prevent surplus.',
    lead: 'Tomorrow\'s expected demand across the network, from the forecasting model. It appears once partner kitchens have enough daily logs.',
    note: 'Forecasts come from the active model and are shown only when enough history exists.',
  },
  cta: {
    eyebrow: 'Join the network',
    title: 'Help good food find its next destination.',
    text: 'Food provider, NGO or volunteer: be part of a more connected food-rescue network.',
    button: 'Join the Network',
    link: 'signup',
  },
  about: {
    title: 'Why we built WasteLess AI',
    text: 'WasteLess AI is a final-year MCA project that applies machine learning to two linked problems: kitchens over-preparing food, and surplus food not reaching people who need it.',
    tech: ['HTML5 · CSS3 · JavaScript', 'Node.js REST API', 'SQL database (SQLite / PostgreSQL)', 'Demand forecasting (regression)', 'Federated learning (FedAvg)', 'Geo matching'],
    team: [
      { name: 'Ashwani Upadhyay', role: 'Group leader' },
      { name: 'Harshit Chauhan', role: 'Member' },
      { name: 'Harsh K. Verma', role: 'Member' },
      { name: 'Ms. Kanak Tripathi', role: 'Project supervisor' },
    ],
    group: 'Group A2-G11 · MCA, Section A · GCET',
    values: [
      { icon: '🌱', title: 'Sustainability', text: 'Use resources thoughtfully and reduce preventable food waste.' },
      { icon: '⌂', title: 'Community', text: 'Bring providers, NGOs and volunteers into one coordinated network.' },
      { icon: '◉', title: 'Transparency', text: 'Keep verified results, estimates and previews clearly apart.' },
    ],
  },
  contact: { title: 'Get in touch', lead: 'Want to bring your kitchen or organisation on board, or have a question about the project?', email: '', phone: '', address: '' },
  footer: {
    line1: 'SDG 2 Zero Hunger · SDG 12 Responsible Consumption · SDG 13 Climate Action',
    line2: 'MCA Project · Galgotias College of Engineering & Technology',
    tagline: 'Predict smarter. Rescue surplus. Redistribute with purpose.',
  },
  // v1.07: which landing sections show, in which order, and how they look
  layout: {
    order: ['hero', 'how', 'features', 'insights', 'impact', 'live', 'tryai', 'orgs', 'stories', 'about', 'faq', 'contact', 'cta'],
    sections: {
      hero: { enabled: true, background: 'auto', align: 'left' }, how: { enabled: true, background: 'auto', align: 'left' },
      features: { enabled: true, background: 'alt', align: 'center' }, insights: { enabled: true, background: 'auto', align: 'left' },
      impact: { enabled: true, background: 'alt', align: 'left' }, live: { enabled: true, background: 'auto', align: 'left' },
      tryai: { enabled: true, background: 'alt', align: 'left' }, orgs: { enabled: true, background: 'auto', align: 'center' },
      stories: { enabled: true, background: 'alt', align: 'left' }, about: { enabled: true, background: 'auto', align: 'center' },
      faq: { enabled: true, background: 'alt', align: 'left' }, contact: { enabled: true, background: 'auto', align: 'left' },
      cta: { enabled: true, background: 'glow', align: 'center' },
    },
  },
  nav: { how: true, impact: true, live: true, tryai: true, orgs: true, stories: true, about: true, faq: true, contact: true },
  announcement: { enabled: false, text: '', link_panel: '' },
  maintenance: { enabled: false, message: 'We are making improvements. Please check back shortly.' },
  seo: { title: 'WasteLess AI — Predict. Rescue. Redistribute.', description: 'WasteLess AI predicts food demand, flags waste before it happens and matches surplus food with nearby NGOs and shelters.' },
  page_privacy: { title: 'Privacy policy', body: [
    'We collect only what the platform needs: your name, email, organisation details, location, and the food data you enter.',
    'Daily food logs are stored on the WasteLess server and used to forecast demand for your kitchen. Training is federated: each kitchen\'s records train a separate model on the server and only model weights are combined across kitchens. Other organisations cannot see your logs.',
    'Contact details of a provider are shown to a partner only after a pickup is accepted.',
    'Passwords are stored as one-way hashes. Important actions are recorded in an audit log that only administrators can see.',
    'You can ask the administrator to correct or delete your account and data at any time using the contact form.',
  ] },
  page_terms: { title: 'Terms of use', body: [
    'Accounts are for food providers and redistribution partners approved by an administrator. Information you register must be accurate.',
    'Providers must list only food that is safe to eat, correctly labelled and within its best-before time.',
    'Partners must check food at pickup, store and transport it safely, and deliver it free of charge to people in need.',
    'Misuse, false information or repeated no-shows can lead to suspension.',
    'WasteLess AI connects organisations; each organisation remains responsible for the food it handles.',
  ] },
  page_food_safety: { title: 'Food safety guidelines', body: [
    'Donate only food that has not been served on a plate or left out for long at room temperature.',
    'Keep hot food hot and cold food cold until pickup. Refrigerate cooked food that will not be collected soon.',
    'Pack food in clean, covered, food-grade containers. Keep vegetarian and non-vegetarian food separate.',
    'Label each pack with the dish name, preparation time and any common allergens (nuts, dairy, gluten).',
    'Set a realistic best-before time on every listing. The platform closes listings automatically when it passes.',
    'Partners record a safety check at pickup and may refuse food that looks, smells or feels unsafe.',
    'Follow the food safety rules of your local authority (in India, FSSAI regulations).',
  ] },
};

const DEFAULT_SLIDES = [
  ['assets/slide-chef.webp', 'Good food, prepared with care, deserves to be eaten.', 'A chef plating a fresh dish in a busy kitchen'],
  ['assets/slide-01.webp', 'Surplus food becomes a shared meal, not landfill.'],
  ['assets/slide-13.webp', 'Fresh food that would have been wasted, rescued in time.'],
  ['assets/slide-07.webp', 'Kitchens, volunteers and NGOs working as one network.'],
  ['assets/slide-03.webp', 'Every pickup tracked until it reaches the right hands.'],
  ['assets/slide-05.webp', 'Partners receive meals matched to their capacity.'],
];

const DEFAULT_FAQS = [
  ['Is WasteLess AI free to use?', 'Yes. Food providers and partner organisations can register and use the platform free of charge.'],
  ['Who can register?', 'Restaurants, canteens, hotels, caterers and food vendors as providers; NGOs, shelters, community kitchens and volunteer groups as partners. Every organisation is verified by an administrator.'],
  ['How does the AI forecast work?', 'It learns from each kitchen’s daily log of food prepared, sold and wasted, plus the day of the week and special days, and predicts demand for the next 7 days with a recommended quantity to prepare.'],
  ['How is food safety handled?', 'Providers list only safe food with a best-before time, listings close automatically when that time passes, and partners record a safety check at pickup and can refuse unsafe food. See the Food safety guidelines.'],
  ['Is my kitchen’s data private?', 'Other organisations never see your sales or waste data. Your logs are stored on the WasteLess server; for the shared model each kitchen’s records are trained separately and only the model weights are combined (federated learning, run on the server).'],
  ['How much history is needed for a forecast?', 'About two weeks of daily logs per menu item.'],
];

// v1.08: [old built-in sentence, honest replacement] in English, Hindi and Hinglish (none of them contains a quote or backslash, so they match inside stored JSON as plain text)
export const PRIVACY_FIX = [["Federated learning: each kitchen's model trains on its own data. Only model weights are shared and averaged (FedAvg), so sales data stays private.", "Federated learning: each kitchen's records train a separate model, and only the model weights are averaged (FedAvg) into the shared model. Training runs on the WasteLess server, where the daily logs are stored; other organisations never see your logs."], ["Each kitchen trains on its own data; only model weights are combined.", "Each kitchen's records train a separate model on the server; only the weights are combined. Other organisations never see your logs."], ["Daily food logs are used to forecast demand for your kitchen. With federated learning, model training uses your data locally and only model weights are combined across kitchens.", "Daily food logs are stored on the WasteLess server and used to forecast demand for your kitchen. Training is federated: each kitchen's records train a separate model on the server and only model weights are combined across kitchens. Other organisations cannot see your logs."], ["Yes. With federated learning, each kitchen’s data is used to train locally and only model weights are combined. Other organisations never see your sales or waste data.", "Other organisations never see your sales or waste data. Your logs are stored on the WasteLess server; for the shared model each kitchen’s records are trained separately and only the model weights are combined (federated learning, run on the server)."], ["फ़ेडरेटेड लर्निंग: हर रसोई का मॉडल उसके अपने डेटा पर सीखता है। सिर्फ़ मॉडल के वेट साझा होकर औसत किए जाते हैं (FedAvg), इसलिए बिक्री का डेटा निजी रहता है।", "फ़ेडरेटेड लर्निंग: हर रसोई के रिकॉर्ड से एक अलग मॉडल सीखता है, और साझा मॉडल में सिर्फ़ मॉडल के वेट औसत किए जाते हैं (FedAvg)। यह सीखना WasteLess सर्वर पर होता है, जहाँ रोज़ के रिकॉर्ड रखे जाते हैं; दूसरे संगठन आपके रिकॉर्ड कभी नहीं देखते।"], ["हर रसोई अपने डेटा पर सीखती है; सिर्फ़ मॉडल के वज़न मिलाए जाते हैं।", "हर रसोई के रिकॉर्ड से सर्वर पर एक अलग मॉडल सीखता है; सिर्फ़ वेट मिलाए जाते हैं। दूसरे संगठन आपके रिकॉर्ड कभी नहीं देखते।"], ["रोज़ के भोजन रिकॉर्ड से आपकी रसोई की माँग का अनुमान लगाया जाता है। फ़ेडरेटेड लर्निंग में आपका डेटा वहीं इस्तेमाल होता है और रसोइयों के बीच सिर्फ़ मॉडल वेट जोड़े जाते हैं।", "रोज़ के भोजन रिकॉर्ड WasteLess सर्वर पर रखे जाते हैं और आपकी रसोई की माँग का अनुमान लगाने में इस्तेमाल होते हैं। सीखना फ़ेडरेटेड है: हर रसोई के रिकॉर्ड से सर्वर पर अलग मॉडल सीखता है और रसोइयों के बीच सिर्फ़ मॉडल वेट जोड़े जाते हैं। दूसरे संगठन आपके रिकॉर्ड नहीं देख सकते।"], ["हाँ। फ़ेडरेटेड लर्निंग में हर रसोई का डेटा वहीं सीखने में इस्तेमाल होता है और सिर्फ़ मॉडल वेट जोड़े जाते हैं। दूसरे संगठन आपकी बिक्री या बर्बादी का डेटा कभी नहीं देखते।", "दूसरे संगठन आपकी बिक्री या बर्बादी का डेटा कभी नहीं देखते। आपके रिकॉर्ड WasteLess सर्वर पर रखे जाते हैं; साझा मॉडल के लिए हर रसोई के रिकॉर्ड अलग से सिखाए जाते हैं और सिर्फ़ मॉडल वेट जोड़े जाते हैं (फ़ेडरेटेड लर्निंग, सर्वर पर)।"], ["Federated learning: har kitchen ka model uske apne data par seekhta hai. Sirf model weights share hokar average hote hain (FedAvg), isliye sales data private rehta hai.", "Federated learning: har kitchen ke records se ek alag model seekhta hai, aur shared model mein sirf model weights average hote hain (FedAvg). Ye training WasteLess server par hoti hai, jahan daily logs rakhe jaate hain; doosre organisations aapke logs kabhi nahi dekhte."], ["Har kitchen apne data par train hoti hai; sirf model weights combine hote hain.", "Har kitchen ke records se server par ek alag model train hota hai; sirf weights combine hote hain. Doosre organisations aapke logs kabhi nahi dekhte."], ["Roz ke food logs se aapki kitchen ki demand ka forecast banta hai. Federated learning mein aapka data wahin use hota hai aur kitchens ke beech sirf model weights jode jaate hain.", "Roz ke food logs WasteLess server par rakhe jaate hain aur aapki kitchen ki demand ka forecast banane mein use hote hain. Training federated hai: har kitchen ke records se server par alag model seekhta hai aur kitchens ke beech sirf model weights jode jaate hain. Doosre organisations aapke logs nahi dekh sakte."], ["Haan. Federated learning mein har kitchen ka data wahin training mein use hota hai aur sirf model weights jode jaate hain. Doosre organisations aapka sales ya waste data kabhi nahi dekhte.", "Doosre organisations aapka sales ya waste data kabhi nahi dekhte. Aapke logs WasteLess server par rakhe jaate hain; shared model ke liye har kitchen ke records alag se train hote hain aur sirf model weights jode jaate hain (federated learning, server par)."]];

export function seedDefaults() {
  tx(() => {
    for (const [key, value] of Object.entries(DEFAULT_CONTENT)) {
      q.run('INSERT OR IGNORE INTO site_content (key, value) VALUES (?, ?)', key, JSON.stringify(value));
    }
    for (const [lang, sections] of Object.entries(CONTENT_I18N)) {
      for (const [key, value] of Object.entries(sections)) q.run('INSERT OR IGNORE INTO site_content (key, value) VALUES (?, ?)', `${key}:${lang}`, JSON.stringify(value));
    }
    if (!q.get('SELECT id FROM slides LIMIT 1')) DEFAULT_SLIDES.forEach(([img, cap, alt], i) => q.run('INSERT INTO slides (image, caption, alt, sort_order) VALUES (?,?,?,?)', img, cap, alt || '', i));
    // v1.08: one request per NGO per listing, enforced by the database too (skipped, with a log line, if old duplicates exist —
    // nothing is deleted); plus indexes for the busiest lookups
    q.run('CREATE INDEX IF NOT EXISTS idx_requests_listing ON pickup_requests(listing_id, status)');
    q.run('CREATE INDEX IF NOT EXISTS idx_listings_org ON surplus_listings(org_id, status)');
    if (!q.get("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'uq_request_listing_partner'")) {
      const dup = q.get('SELECT listing_id FROM pickup_requests GROUP BY listing_id, partner_org_id HAVING COUNT(*) > 1 LIMIT 1');
      if (dup) console.warn('  Note: duplicate pickup requests exist; the one-request-per-NGO index was not added.');
      else q.run('CREATE UNIQUE INDEX uq_request_listing_partner ON pickup_requests(listing_id, partner_org_id)');
    }
    // v1.08 (once): honest privacy wording. Training is federated but runs on the server, where the logs are stored.
    // Only sentences that are still exactly the old built-in text are replaced; anything an admin wrote stays as it is.
    if (!q.get("SELECT key FROM settings WHERE key = 'migr_v108_privacy'")) {
      const swap = (txt) => PRIVACY_FIX.reduce((t, [a, b]) => t.split(a).join(b), txt);
      for (const r of q.all("SELECT key, value FROM site_content")) { const v = swap(r.value); if (v !== r.value) q.run('UPDATE site_content SET value = ? WHERE key = ?', v, r.key); }
      for (const f of q.all('SELECT id, answer, i18n FROM faqs')) { const a = swap(f.answer), i = f.i18n ? swap(f.i18n) : f.i18n; if (a !== f.answer || i !== f.i18n) q.run('UPDATE faqs SET answer = ?, i18n = ? WHERE id = ?', a, i, f.id); }
      q.run("INSERT INTO settings (key, value) VALUES ('migr_v108_privacy', '1')");
    }
    // v1.07 (once): the chef photo becomes the first slide, and slides change every 2 seconds unless the admin chose a time
    if (!q.get("SELECT key FROM settings WHERE key = 'migr_v107_landing'")) {
      if (!q.get("SELECT id FROM slides WHERE image = 'assets/slide-chef.webp'")) {
        const first = q.get('SELECT MIN(sort_order) AS m FROM slides').m ?? 0;
        q.run('INSERT INTO slides (image, caption, alt, sort_order) VALUES (?,?,?,?)', ...DEFAULT_SLIDES[0], first - 1);
      }
      const h = q.get("SELECT value FROM site_content WHERE key = 'hero'");
      if (h) { const v = JSON.parse(h.value); if (v.slide_seconds === 7) { v.slide_seconds = 2; q.run("UPDATE site_content SET value = ? WHERE key = 'hero'", JSON.stringify(v)); } }
      q.run("INSERT INTO settings (key, value) VALUES ('migr_v107_landing', '1')");
    }
    // v1.11 (once): city names typed in lower case ("ghazipur") get a capital first letter. Only the letter case changes.
    if (!q.get("SELECT key FROM settings WHERE key = 'migr_v111_cities'")) {
      for (const c of q.all('SELECT id, name FROM cities')) { const n = cityName(c.name); if (n !== c.name && !q.get('SELECT id FROM cities WHERE name = ? AND country_id = (SELECT country_id FROM cities WHERE id = ?)', n, c.id)) q.run('UPDATE cities SET name = ? WHERE id = ?', n, c.id); } // skipped if the capitalised name already exists
      for (const o of q.all('SELECT id, city FROM organizations WHERE city IS NOT NULL')) { const n = cityName(o.city); if (n !== o.city) q.run('UPDATE organizations SET city = ? WHERE id = ?', n, o.id); }
      q.run("INSERT INTO settings (key, value) VALUES ('migr_v111_cities', '1')");
    }
    if (!q.get('SELECT id FROM faqs LIMIT 1')) DEFAULT_FAQS.forEach(([qq, a], i) => q.run('INSERT INTO faqs (question, answer, sort_order) VALUES (?,?,?)', qq, a, i));
    // add Hindi / Hinglish to the built-in slides and FAQs if they have none yet
    for (const s of q.all('SELECT id, caption, i18n FROM slides WHERE i18n IS NULL')) if (SLIDE_I18N[s.caption]) q.run('UPDATE slides SET i18n = ? WHERE id = ?', JSON.stringify(SLIDE_I18N[s.caption]), s.id);
    for (const f of q.all('SELECT id, question, i18n FROM faqs WHERE i18n IS NULL')) if (FAQ_I18N[f.question]) q.run('UPDATE faqs SET i18n = ? WHERE id = ?', JSON.stringify(FAQ_I18N[f.question]), f.id);
  });
}
seedDefaults();
